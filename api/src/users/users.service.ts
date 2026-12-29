import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ACCOUNT_ACTIVE_BOOKING_STATUSES,
  ACCOUNT_DELETE_ADMIN_MESSAGE_AR,
  ACCOUNT_NOT_FOUND_MESSAGE_AR,
  DELETED_USER_MESSAGE_AR,
  accountDeletionBlockMessage,
} from './account-deletion.policy.js';
import { parseFullName } from './profile-update.policy.js';
import {
  parseSelfRoleCode,
  ROLE_INVALID_MESSAGE_AR,
  ROLE_UNAVAILABLE_MESSAGE_AR,
  ROLE_USER_NOT_FOUND_MESSAGE_AR,
} from './role-assignment.policy.js';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: true } } },
    });
    if (!user || user.deletedAt !== null) {
      throw new NotFoundException(ROLE_USER_NOT_FOUND_MESSAGE_AR);
    }
    return {
      id: user.id,
      phone: user.phone,
      name: user.fullName,
      fullName: user.fullName,
      isActive: user.isActive,
      roles: user.roles.map((r) => r.role.code),
    };
  }

  /**
   * T85: update my fullName. Trimmed, 2-80 chars, contact-leak
   * policy applied (phone/email/link in the name -> Arabic 400,
   * nothing stored). The user row is locked FOR UPDATE so a
   * concurrent ban/delete either commits first and is seen here
   * (Arabic 403), or waits. Returns the updated me().
   */
  async updateMe(userId: string, body: unknown) {
    const parsed = parseFullName(body);
    if (!parsed.ok) {
      throw new BadRequestException(parsed.message);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (user?.deletedAt) {
        throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
      }
      if (!user || !user.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      await tx.user.update({
        where: { id: userId },
        data: { fullName: parsed.fullName },
      });
    });
    return this.me(userId);
  }

  /**
   * T58 guards: self-service roles only (admin is never assignable
   * here), and only for an existing active account — a banned user
   * gets 403 Arabic and zero rows instead of arming seller/delegate
   * roles while banned. The user row is locked FOR UPDATE so a
   * concurrent ban either commits first and is seen here, or waits.
   * Re-adding a role stays idempotent.
   */
  async addRole(userId: string, codeRaw: unknown) {
    const code = parseSelfRoleCode(codeRaw);
    if (!code) {
      throw new BadRequestException(ROLE_INVALID_MESSAGE_AR);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (!user || user.deletedAt !== null) {
        throw new NotFoundException(ROLE_USER_NOT_FOUND_MESSAGE_AR);
      }
      if (!user.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      const role = await tx.role.findUnique({ where: { code } });
      if (!role) {
        throw new BadRequestException(ROLE_UNAVAILABLE_MESSAGE_AR);
      }
      await tx.userRole.upsert({
        where: { userId_roleId: { userId, roleId: role.id } },
        update: {},
        create: { userId, roleId: role.id },
      });
    });
    return this.me(userId);
  }

  /**
   * T83: delete my account (soft delete). One transaction under the
   * user row lock: blockers first (active bookings / open disputes
   * / unsettled escrow involving me as customer, delegate or
   * seller -> Arabic 409, nothing written; admin accounts -> 409,
   * admin unaffected), then hide my listings (deactivated +
   * deletedAt, original deletedAt kept on already-deactivated
   * rows), revoke ALL sessions + refresh tokens, remove push
   * tokens and pending OTP codes, and set deletedAt + isActive
   * false. OTP login with the same phone afterwards is refused
   * Arabic (auth policy), never a fresh/resurrected account.
   * Repeat with a still-valid access JWT is idempotent. A banned
   * user may delete; the retained phone blocks ban escape.
   */
  async deleteMe(userId: string, now: Date = new Date()) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { phone: true, deletedAt: true },
      });
      if (!user) {
        throw new NotFoundException(ACCOUNT_NOT_FOUND_MESSAGE_AR);
      }
      if (user.deletedAt) {
        return {
          deleted: true,
          alreadyDeleted: true,
          deletedAt: user.deletedAt,
          listingsHidden: 0,
          sessionsRevoked: 0,
          refreshTokensRevoked: 0,
          pushTokensRemoved: 0,
        };
      }
      const adminRole = await tx.userRole.findFirst({
        where: { userId, role: { code: 'admin' } },
      });
      if (adminRole) {
        throw new ConflictException(ACCOUNT_DELETE_ADMIN_MESSAGE_AR);
      }
      const involved = {
        OR: [
          { customerId: userId },
          { delegateId: userId },
          { listing: { sellerId: userId } },
        ],
      };
      const [activeBookings, openDisputes, unsettledEscrowPayments] =
        await Promise.all([
          tx.booking.count({
            where: {
              ...involved,
              status: { in: [...ACCOUNT_ACTIVE_BOOKING_STATUSES] },
            },
          }),
          tx.booking.count({ where: { ...involved, status: 'disputed' } }),
          tx.payment.count({
            where: { status: 'held_in_escrow', booking: involved },
          }),
        ]);
      const blockMessage = accountDeletionBlockMessage({
        activeBookings,
        openDisputes,
        unsettledEscrowPayments,
      });
      if (blockMessage) {
        throw new ConflictException(blockMessage);
      }
      const listings = await tx.listing.updateMany({
        where: { sellerId: userId, deletedAt: null },
        data: { status: 'deactivated', deletedAt: now },
      });
      const sessions = await tx.userSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      const refreshTokens = await tx.refreshToken.updateMany({
        where: { session: { userId }, revokedAt: null },
        data: { revokedAt: now },
      });
      const pushTokens = await tx.pushToken.deleteMany({
        where: { userId },
      });
      await tx.otpCode.deleteMany({
        where: { phone: user.phone, consumedAt: null },
      });
      await tx.user.update({
        where: { id: userId },
        data: { deletedAt: now, isActive: false },
      });
      return {
        deleted: true,
        alreadyDeleted: false,
        deletedAt: now,
        listingsHidden: listings.count,
        sessionsRevoked: sessions.count,
        refreshTokensRevoked: refreshTokens.count,
        pushTokensRemoved: pushTokens.count,
      };
    });
  }
}
