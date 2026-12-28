import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { createHash, randomInt } from 'crypto';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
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

  private async assertPhoneNotBanned(phone: string) {
    const existing = await this.prisma.user.findUnique({
      where: { phone },
      select: { isActive: true },
    });
    if (existing && !existing.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
  }

  async requestOtp(phone: string) {
    await this.assertPhoneNotBanned(phone);
    const code = String(randomInt(100000, 1000000));
    await this.prisma.otpCode.create({
      data: {
        phone,
        codeHash: this.hash(code),
        purpose: 'login',
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      },
    });
    console.log(`OTP for ${phone}: ${code}`);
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
    if (!user.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const issued = await this.tokens.issue(user.id);
    return { userId: user.id, phone: user.phone, ...issued };
  }
}
