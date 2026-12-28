import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FcmService } from './fcm.service.js';
import {
  isAtPushTokenLimit,
  MAX_PUSH_TOKENS_PER_USER,
  parsePushToken,
  PUSH_TOKEN_INVALID_MESSAGE_AR,
  PUSH_TOKEN_LIMIT_MESSAGE_AR,
  PUSH_TOKEN_OWNED_MESSAGE_AR,
  PUSH_USER_NOT_FOUND_MESSAGE_AR,
} from './push-token.policy.js';

@Injectable()
export class NotificationsService {
  constructor(
    private prisma: PrismaService,
    private fcm: FcmService,
  ) {}

  async create(userId: string, type: string, title: string, body: string) {
    const recipient = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deletedAt: true },
    });
    // T60: never notify (or fan out FCM to) banned/deleted/missing users.
    if (!recipient || !recipient.isActive || recipient.deletedAt !== null) {
      return null;
    }
    const notification = await this.prisma.notification.create({
      data: { userId, type, title, body },
    });
    if (this.fcm.isConfigured) {
      const tokens = await this.prisma.pushToken.findMany({
        where: { userId },
        select: { token: true },
        take: MAX_PUSH_TOKENS_PER_USER,
      });
      await Promise.allSettled(
        tokens.map((t) =>
          this.fcm.send({
            token: t.token,
            title,
            body,
            data: { type, notificationId: notification.id },
          }),
        ),
      );
    }
    return notification;
  }

  async mine(userId: string) {
    return this.prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async markRead(userId: string, id: string) {
    return this.prisma.notification.updateMany({
      where: { id, userId },
      data: { readAt: new Date() },
    });
  }

  /**
   * T60 guards: active user only, bounded token, per-user device cap,
   * and a token registered to another account is never stolen by
   * upsert. User row locked so concurrent registrations cannot both
   * pass the cap.
   */
  async registerPushToken(userId: string, token: unknown, platform: unknown) {
    const parsed = parsePushToken(token, platform);
    if (!parsed) throw new BadRequestException(PUSH_TOKEN_INVALID_MESSAGE_AR);
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'push-token:' + parsed.token}))`;
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (!user || user.deletedAt !== null) {
        throw new NotFoundException(PUSH_USER_NOT_FOUND_MESSAGE_AR);
      }
      if (!user.isActive) throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      const existing = await tx.pushToken.findUnique({
        where: { token: parsed.token },
      });
      if (existing) {
        if (existing.userId !== userId) {
          throw new ForbiddenException(PUSH_TOKEN_OWNED_MESSAGE_AR);
        }
        return tx.pushToken.update({
          where: { token: parsed.token },
          data: { platform: parsed.platform },
        });
      }
      const count = await tx.pushToken.count({ where: { userId } });
      if (isAtPushTokenLimit(count)) {
        throw new HttpException(PUSH_TOKEN_LIMIT_MESSAGE_AR, 429);
      }
      return tx.pushToken.create({
        data: { userId, token: parsed.token, platform: parsed.platform },
      });
    });
  }
}
