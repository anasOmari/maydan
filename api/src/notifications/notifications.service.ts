import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { FcmService } from './fcm.service.js';

const ALLOWED_PLATFORMS = new Set(['android', 'ios', 'web']);

@Injectable()
export class NotificationsService {
  constructor(
    private prisma: PrismaService,
    private fcm: FcmService,
  ) {}

  async create(userId: string, type: string, title: string, body: string) {
    const notification = await this.prisma.notification.create({
      data: { userId, type, title, body },
    });

    if (this.fcm.isConfigured) {
      const tokens = await this.prisma.pushToken.findMany({
        where: { userId },
        select: { token: true },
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

  async registerPushToken(userId: string, token: string, platform: string) {
    const cleanToken = typeof token === 'string' ? token.trim() : '';
    const cleanPlatform =
      typeof platform === 'string' ? platform.trim().toLowerCase() : '';
    if (cleanToken.length < 10) {
      throw new BadRequestException('Invalid push token');
    }
    if (!ALLOWED_PLATFORMS.has(cleanPlatform)) {
      throw new BadRequestException('Platform must be android, ios, or web');
    }
    return this.prisma.pushToken.upsert({
      where: { token: cleanToken },
      update: { userId, platform: cleanPlatform },
      create: { userId, token: cleanToken, platform: cleanPlatform },
    });
  }
}
