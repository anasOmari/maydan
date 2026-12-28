import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class TrustService {
  constructor(private prisma: PrismaService) {}

  async report(reporterId: string, body: any) {
    const targetUserId = body.targetUserId || body.reportedUserId || null;
    if (!body.listingId && !targetUserId) {
      throw new BadRequestException('Nothing to report');
    }
    return this.prisma.report.create({
      data: {
        reporterId,
        listingId: body.listingId || null,
        targetUserId,
        reason: body.reason,
        details: body.details || null,
        status: 'open',
      },
    });
  }

  async favorite(userId: string, listingId: string) {
    return this.prisma.favorite.upsert({
      where: { userId_listingId: { userId, listingId } },
      update: {},
      create: { userId, listingId },
    });
  }

  async favorites(userId: string) {
    return this.prisma.favorite.findMany({
      where: { userId },
      include: { listing: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
