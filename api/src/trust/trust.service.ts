import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  FAVORITE_LISTING_INVALID_MESSAGE_AR,
  FAVORITE_LISTING_UNAVAILABLE_MESSAGE_AR,
  FAVORITE_USER_NOT_FOUND_MESSAGE_AR,
  favoriteListingWhere,
  isFavoriteEligibleListing,
  parseFavoriteListingId,
} from './favorite.policy.js';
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

  /**
   * T57 guards: only an active listing of an active seller can be
   * favorited; banned callers get 403 Arabic, missing/suspended/
   * expired/banned-seller listings get one Arabic 404 and zero rows.
   * Listing + user rows are locked FOR UPDATE inside the transaction
   * (users in id order) so a concurrent suspension/ban either commits
   * first and is seen here, or waits until the favorite is written.
   * Re-favoriting stays idempotent.
   */
  async favorite(
    userId: string,
    listingIdRaw: unknown,
    now: Date = new Date(),
  ) {
    const listingId = parseFavoriteListingId(listingIdRaw);
    if (!listingId) {
      throw new BadRequestException(FAVORITE_LISTING_INVALID_MESSAGE_AR);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM listings WHERE id = ${listingId}::uuid FOR UPDATE`;
      const listing = await tx.listing.findUnique({
        where: { id: listingId },
        select: {
          status: true,
          deletedAt: true,
          expiresAt: true,
          sellerId: true,
          seller: { select: { isActive: true, deletedAt: true } },
        },
      });
      const userIds = [
        ...new Set(listing ? [userId, listing.sellerId] : [userId]),
      ].sort();
      for (const id of userIds) {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
      }
      const caller = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (!caller || caller.deletedAt !== null) {
        throw new NotFoundException(FAVORITE_USER_NOT_FOUND_MESSAGE_AR);
      }
      if (!caller.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      // Re-read after the user locks: the first read only supplied the
      // seller id, and a ban committed before the lock must be seen.
      const lockedListing = listing
        ? await tx.listing.findUnique({
            where: { id: listingId },
            select: {
              status: true,
              deletedAt: true,
              expiresAt: true,
              seller: { select: { isActive: true, deletedAt: true } },
            },
          })
        : null;
      if (!isFavoriteEligibleListing(lockedListing, now)) {
        throw new NotFoundException(
          FAVORITE_LISTING_UNAVAILABLE_MESSAGE_AR,
        );
      }
      return tx.favorite.upsert({
        where: { userId_listingId: { userId, listingId } },
        update: {},
        create: { userId, listingId },
      });
    });
  }

  /**
   * T57: the list applies the same eligibility predicate as
   * favorite(), so a listing suspended (or whose seller was banned)
   * after being favorited disappears instead of leaking; the row is
   * kept and reappears if the listing becomes eligible again.
   */
  async favorites(userId: string, now: Date = new Date()) {
    const caller = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true, deletedAt: true },
    });
    if (!caller || caller.deletedAt !== null) {
      throw new NotFoundException(FAVORITE_USER_NOT_FOUND_MESSAGE_AR);
    }
    if (!caller.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    return this.prisma.favorite.findMany({
      where: { userId, listing: favoriteListingWhere(now) },
      include: { listing: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
