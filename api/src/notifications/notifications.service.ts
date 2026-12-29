import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import {
  browsePageMeta,
  parseBrowsePagination,
} from '../listings/browse-pagination.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import {
  isNotificationId,
  myNotificationsWhere,
  myUnreadNotificationsWhere,
  NOTIFICATION_NOT_FOUND_MESSAGE_AR,
  notificationItem,
} from './notifications-inbox.policy.js';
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

  /** T89: banned/deleted callers get Arabic 403 on every inbox op. */
  private async assertActiveUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deletedAt: true },
    });
    if (user?.deletedAt) {
      throw new ForbiddenException(DELETED_USER_MESSAGE_AR);
    }
    if (!user || !user.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
  }

  /**
   * T89 paginated inbox: my notifications only, newest first (id
   * tie-break), bounded pagination reusing the T44 parser, plus
   * unreadCount for the badge. Same {items,page,limit,total,
   * totalPages,hasMore} shape as browse/chat/seller-bookings.
   */
  async mine(userId: string, query: any = {}) {
    await this.assertActiveUser(userId);
    const pagination = parseBrowsePagination(query);
    const where = myNotificationsWhere(userId);
    const [total, unreadCount, rows] = await Promise.all([
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({
        where: myUnreadNotificationsWhere(userId),
      }),
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: pagination.skip,
        take: pagination.limit,
        select: {
          id: true,
          type: true,
          title: true,
          body: true,
          readAt: true,
          createdAt: true,
        },
      }),
    ]);
    return {
      items: rows.map((row: any) => notificationItem(row)),
      unreadCount,
      ...browsePageMeta(pagination, total),
    };
  }

  /** T89: mark only MY unread notifications read; others untouched. */
  async markAllRead(userId: string, now: Date = new Date()) {
    await this.assertActiveUser(userId);
    const result = await this.prisma.notification.updateMany({
      where: myUnreadNotificationsWhere(userId),
      data: { readAt: now },
    });
    return { count: result.count, unreadCount: 0 };
  }

  /**
   * T89 owner-only mark-read: unknown, someone else's, or
   * malformed id is the same Arabic 404. Idempotent — the
   * conditional update only matches still-unread rows, so the
   * original readAt is preserved on repeats.
   */
  async markRead(userId: string, id: string, now: Date = new Date()) {
    await this.assertActiveUser(userId);
    if (!isNotificationId(id)) {
      throw new NotFoundException(NOTIFICATION_NOT_FOUND_MESSAGE_AR);
    }
    await this.prisma.notification.updateMany({
      where: { id, userId, readAt: null },
      data: { readAt: now },
    });
    const row = await this.prisma.notification.findFirst({
      where: { id, userId },
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        readAt: true,
        createdAt: true,
      },
    });
    if (!row) {
      throw new NotFoundException(NOTIFICATION_NOT_FOUND_MESSAGE_AR);
    }
    const unreadCount = await this.prisma.notification.count({
      where: myUnreadNotificationsWhere(userId),
    });
    return { ...notificationItem(row), unreadCount };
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
