import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isAtReportDailyLimit,
  parseReportText,
  REPORT_DUPLICATE_MESSAGE_AR,
  REPORT_INVALID_MESSAGE_AR,
  REPORT_RATE_LIMIT_MESSAGE_AR,
  REPORT_SELF_MESSAGE_AR,
  REPORT_TARGET_NOT_FOUND_MESSAGE_AR,
  reportWindowStart,
} from './report-abuse.policy.js';

@Injectable()
export class TrustService {
  constructor(private prisma: PrismaService) {}

  /**
   * T52 guards: valid bounded text, existing target, no self-report,
   * banned reporter refused, one OPEN report per reporter+target,
   * daily cap. Dedup + cap run under a per-reporter advisory lock so
   * parallel submissions cannot both slip through.
   */
  async report(reporterId: string, body: any, now: Date = new Date()) {
    const text = parseReportText(body);
    const listingId =
      typeof body?.listingId === 'string' && body.listingId
        ? body.listingId
        : null;
    const targetUserId =
      typeof body?.targetUserId === 'string' && body.targetUserId
        ? body.targetUserId
        : typeof body?.reportedUserId === 'string' && body.reportedUserId
          ? body.reportedUserId
          : null;
    // Exactly one target: allowing both would let a reporter bypass
    // the dedup guard by toggling the second field (Codex review).
    if (!text || Boolean(listingId) === Boolean(targetUserId)) {
      throw new BadRequestException(REPORT_INVALID_MESSAGE_AR);
    }

    const reporter = await this.prisma.user.findUnique({
      where: { id: reporterId },
      select: { isActive: true },
    });
    if (!reporter) {
      throw new BadRequestException(REPORT_TARGET_NOT_FOUND_MESSAGE_AR);
    }
    if (!reporter.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    if (targetUserId === reporterId) {
      throw new BadRequestException(REPORT_SELF_MESSAGE_AR);
    }
    if (listingId) {
      const listing = await this.prisma.listing.findUnique({
        where: { id: listingId },
        select: { sellerId: true },
      });
      if (!listing) {
        throw new BadRequestException(REPORT_TARGET_NOT_FOUND_MESSAGE_AR);
      }
      if (listing.sellerId === reporterId) {
        throw new BadRequestException(REPORT_SELF_MESSAGE_AR);
      }
    }
    if (targetUserId) {
      const target = await this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true },
      });
      if (!target) {
        throw new BadRequestException(REPORT_TARGET_NOT_FOUND_MESSAGE_AR);
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'report:' + reporterId}))`;
      const duplicate = await tx.report.findFirst({
        where: { reporterId, listingId, targetUserId, status: 'open' },
        select: { id: true },
      });
      if (duplicate) {
        throw new HttpException(REPORT_DUPLICATE_MESSAGE_AR, 409);
      }
      const reportsToday = await tx.report.count({
        where: { reporterId, createdAt: { gt: reportWindowStart(now) } },
      });
      if (isAtReportDailyLimit(reportsToday)) {
        throw new HttpException(REPORT_RATE_LIMIT_MESSAGE_AR, 429);
      }
      return tx.report.create({
        data: {
          reporterId,
          listingId,
          targetUserId,
          reason: text.reason,
          details: text.details,
          status: 'open',
        },
      });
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
