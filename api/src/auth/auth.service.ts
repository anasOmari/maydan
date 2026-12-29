import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isAtOtpRequestLimit,
  isValidJordanPhone,
  OTP_INVALID_PHONE_MESSAGE_AR,
  OTP_RATE_LIMIT_MESSAGE_AR,
  OTP_SMS_UNAVAILABLE_MESSAGE_AR,
  otpRequestWindowStart,
  resolveOtpDelivery,
  shouldLogOtpCode,
} from './otp-abuse.policy.js';
import { TokenService } from './token.service.js';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private tokens: TokenService,
  ) {}

  private hash(code: string) {
    return createHash('sha256').update(code).digest('hex');
  }

  /**
   * T83: a deleted account's phone is refused Arabic at OTP request
   * and verify — never a fresh account, never resurrection (the
   * row/phone are retained). Deleted is checked before banned
   * because deletion also flips isActive false.
   */
  private async assertPhoneNotBanned(phone: string) {
    const existing = await this.prisma.user.findUnique({
      where: { phone },
      select: { isActive: true, deletedAt: true },
    });
    if (existing?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (existing && !existing.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
  }

  async requestOtp(phone: string, now: Date = new Date()) {
    if (!isValidJordanPhone(phone)) {
      throw new BadRequestException(OTP_INVALID_PHONE_MESSAGE_AR);
    }
    const normalized = phone.trim();
    // T70: production has no SMS adapter yet — refuse Arabic 503
    // before any DB read/write: no OTP row, no code in any log,
    // no false {sent:true}.
    if (!resolveOtpDelivery().allowed) {
      throw new HttpException(OTP_SMS_UNAVAILABLE_MESSAGE_AR, 503);
    }
    await this.assertPhoneNotBanned(normalized);
    const code = String(randomInt(100000, 1000000));
    // T51: count + create under a per-phone advisory lock so parallel
    // requests cannot both pass the cap; every row in the window
    // counts (consumed/expired too), bounding SMS cost and guessing.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'otp:' + normalized}))`;
      const requestsInWindow = await tx.otpCode.count({
        where: {
          phone: normalized,
          purpose: 'login',
          createdAt: { gt: otpRequestWindowStart(now) },
        },
      });
      if (isAtOtpRequestLimit(requestsInWindow)) {
        throw new HttpException(OTP_RATE_LIMIT_MESSAGE_AR, 429);
      }
      await tx.otpCode.create({
        data: {
          phone: normalized,
          codeHash: this.hash(code),
          purpose: 'login',
          expiresAt: new Date(now.getTime() + 5 * 60 * 1000),
        },
      });
    });
    if (shouldLogOtpCode(process.env.NODE_ENV)) {
      console.log(`OTP for ${normalized}: ${code}`);
    }
    return { sent: true };
  }

  async verifyOtp(phone: string, code: string) {
    await this.assertPhoneNotBanned(phone);
    const otp = await this.prisma.otpCode.findFirst({
      where: { phone, purpose: 'login', consumedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (!otp || otp.expiresAt < new Date()) {
      throw new BadRequestException('Code expired');
    }
    if (otp.attempts >= 5) throw new BadRequestException('Too many attempts');
    if (otp.codeHash !== this.hash(code)) {
      await this.prisma.otpCode.update({
        where: { id: otp.id },
        data: { attempts: { increment: 1 } },
      });
      throw new BadRequestException('Wrong code');
    }
    await this.prisma.otpCode.update({
      where: { id: otp.id },
      data: { consumedAt: new Date() },
    });
    const user = await this.prisma.user.upsert({
      where: { phone },
      update: {},
      create: { phone },
    });
    if (user.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!user.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const issued = await this.tokens.issue(user.id);
    return { userId: user.id, phone: user.phone, ...issued };
  }
}
