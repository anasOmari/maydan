import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
import {
  PENDING_PAYMENT_TTL_MINUTES,
  stalePendingWhere,
} from '../bookings/booking-expiry.policy.js';
import {
  isValidDisputeDecision,
  resolveDisputeSettlement,
} from '../bookings/dispute.policy.js';
import { CONTACT_LEAK_RISK_SCORE } from '../core/contact-leak.policy.js';
import { DUPLICATE_RISK_SCORE } from '../listings/duplicate.policy.js';
import { STOLEN_PHOTO_RISK_SCORE } from '../listings/stolen-photo.policy.js';
import {
  evaluateListingPrice,
  SUSPICIOUS_PRICE_RISK_SCORE,
} from '../listings/suspicious-price.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  auditLogPage,
  auditLogWhere,
  type AuditLogQuery,
} from './audit-log.policy.js';
import {
  AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD,
  countDistinctReporters,
  REPORT_STATUS,
  shouldAutoSuspendListing,
} from './moderation.policy.js';
import {
  USER_BAN_ACTIONS,
  userBanStatusFromActive,
} from './user-ban.policy.js';

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}

  async requireAdmin(userId: string) {
    const row = await this.prisma.userRole.findFirst({
      where: { userId, role: { code: 'admin' } },
    });
    if (!row) throw new ForbiddenException('Admin only');
  }

  /**
   * T49: manual sweep for stale pending_payment bookings, for when no
   * lazy path (create/mine/pay) has touched them. Same conditional
   * policy as everywhere else; idempotent, audited with the count.
   */
  async expireStalePendingBookings(adminId: string, now: Date = new Date()) {
    await this.requireAdmin(adminId);
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.booking.updateMany({
        where: stalePendingWhere(now),
        data: { status: 'cancelled' },
      });
      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: 'booking.expire_stale_pending',
          entity: 'booking',
          details: {
            expiredCount: result.count,
            ttlMinutes: PENDING_PAYMENT_TTL_MINUTES,
          },
        },
      });
      return { expiredCount: result.count };
    });
  }

  async pendingListings(adminId: string) {
    await this.requireAdmin(adminId);
    return this.prisma.listing.findMany({
      where: { status: ListingStatus.pending_review },
      orderBy: { createdAt: 'asc' },
    });
  }

  async setListingStatus(adminId: string, listingId: string, status: string) {
    await this.requireAdmin(adminId);
    const normalized = status === 'suspended' ? 'shadow_hold' : status;
    if (!['active', 'rejected', 'shadow_hold', 'archived'].includes(normalized)) {
      throw new BadRequestException('Bad status');
    }
    const listing = await this.prisma.listing.update({
      where: { id: listingId },
      data: { status: normalized as ListingStatus },
    });
    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `listing.${status}`,
        entity: 'listing',
        entityId: listingId,
      },
    });
    return listing;
  }

  async openReports(adminId: string) {
    await this.requireAdmin(adminId);
    const reports = await this.prisma.report.findMany({
      where: { status: REPORT_STATUS.open },
      orderBy: { createdAt: 'asc' },
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            section: true,
            status: true,
            sellerId: true,
          },
        },
        reporter: {
          select: {
            id: true,
            phone: true,
            fullName: true,
          },
        },
      },
    });

    const listingIds = Array.from(
      new Set(reports.map((r) => r.listingId).filter((id): id is string => Boolean(id))),
    );
    const confirmedCounts = new Map<string, number>();
    await Promise.all(
      listingIds.map(async (listingId) => {
        // T52: distinct confirmed reporters, not raw report rows.
        const rows = await this.prisma.report.findMany({
          where: { listingId, status: REPORT_STATUS.confirmed },
          select: { reporterId: true },
        });
        confirmedCounts.set(listingId, countDistinctReporters(rows));
      }),
    );

    return reports.map((r) => ({
      ...r,
      confirmedReportsCount: r.listingId
        ? (confirmedCounts.get(r.listingId) ?? 0)
        : 0,
    }));
  }

  async resolveReport(adminId: string, reportId: string, decision: string) {
    await this.requireAdmin(adminId);
    if (decision !== 'confirm' && decision !== 'dismiss') {
      throw new BadRequestException('Decision must be confirm or dismiss');
    }

    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
      include: { listing: true },
    });
    if (!report) {
      throw new NotFoundException('Report not found');
    }
    if (report.status !== REPORT_STATUS.open) {
      throw new BadRequestException('Report is already resolved');
    }

    const nextStatus =
      decision === 'confirm'
        ? REPORT_STATUS.confirmed
        : REPORT_STATUS.dismissed;

    await this.prisma.report.update({
      where: { id: report.id },
      data: { status: nextStatus },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `report.${decision}`,
        entity: 'report',
        entityId: report.id,
        details: {
          decision,
          listingId: report.listingId,
          targetUserId: report.targetUserId,
          decidedAt: new Date().toISOString(),
        },
      },
    });

    let confirmedReportsCount = 0;
    let autoSuspended = false;
    let listingStatus: ListingStatus | null = report.listing?.status ?? null;

    if (report.listingId) {
      // T52: distinct confirmed reporters, not raw report rows.
      const confirmedRows = await this.prisma.report.findMany({
        where: {
          listingId: report.listingId,
          status: REPORT_STATUS.confirmed,
        },
        select: { reporterId: true },
      });
      confirmedReportsCount = countDistinctReporters(confirmedRows);

      if (
        decision === 'confirm' &&
        shouldAutoSuspendListing(confirmedReportsCount)
      ) {
        autoSuspended = true;
        if (listingStatus !== ListingStatus.shadow_hold) {
          const updated = await this.prisma.listing.update({
            where: { id: report.listingId },
            data: { status: ListingStatus.shadow_hold },
          });
          listingStatus = updated.status;
          await this.prisma.adminAuditLog.create({
            data: {
              adminId,
              action: 'listing.auto_suspended',
              entity: 'listing',
              entityId: report.listingId,
              details: {
                reason: 'confirmed_reports_threshold',
                confirmedReportsCount,
                threshold: AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD,
              },
            },
          });
        }
      }
    }

    return {
      reportId: report.id,
      status: nextStatus,
      listingId: report.listingId,
      confirmedReportsCount,
      autoSuspended,
      listingStatus,
    };
  }

  async openDisputes(adminId: string) {
    await this.requireAdmin(adminId);
    const bookings = await this.prisma.booking.findMany({
      where: { status: 'disputed' },
      orderBy: { updatedAt: 'asc' },
      include: {
        customer: { select: { id: true, phone: true, fullName: true } },
        listing: {
          select: {
            id: true,
            title: true,
            section: true,
            sellerId: true,
            seller: { select: { id: true, phone: true, fullName: true } },
          },
        },
        payments: true,
      },
    });

    const disputeLogs = await this.prisma.adminAuditLog.findMany({
      where: {
        entity: 'booking_dispute',
        action: 'dispute.opened',
        entityId: { in: bookings.map((b) => b.id) },
      },
      orderBy: { createdAt: 'desc' },
    });

    const reasonByBooking = new Map<string, { reason: string; openedAt: string }>();
    for (const log of disputeLogs) {
      if (!log.entityId || reasonByBooking.has(log.entityId)) continue;
      const details = (log.details ?? {}) as Record<string, unknown>;
      reasonByBooking.set(log.entityId, {
        reason: String(details.reason ?? ''),
        openedAt: String(details.openedAt ?? log.createdAt.toISOString()),
      });
    }

    return bookings.map((b) => {
      const escrowAmount = b.payments
        .filter((p) => p.status === 'held_in_escrow')
        .reduce((sum, p) => sum + Number(p.escrowAmount ?? p.amount), 0);
      const meta = reasonByBooking.get(b.id);
      return {
        bookingId: b.id,
        status: b.status,
        listingTitle: b.listing.title,
        section: b.listing.section,
        customer: b.customer,
        provider: b.listing.seller,
        escrowAmount,
        currency: b.currency,
        reason: meta?.reason ?? '',
        openedAt: meta?.openedAt ?? b.updatedAt.toISOString(),
      };
    });
  }

  async resolveDispute(adminId: string, bookingId: string, decision: string) {
    await this.requireAdmin(adminId);
    if (!isValidDisputeDecision(decision)) {
      throw new BadRequestException(
        'Decision must be refund_customer or release_provider',
      );
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true, payments: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.status !== 'disputed') {
      throw new BadRequestException('Dispute is already resolved or not open');
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    const settlement = resolveDisputeSettlement(escrowAmount, decision);

    if (settlement.refundAmount > 0) {
      await this.prisma.refund.create({
        data: {
          bookingId: booking.id,
          amount: settlement.refundAmount,
          reason: 'dispute_resolved_refund',
        },
      });
    }

    if (settlement.providerReleasedAmount > 0) {
      await this.prisma.payout.create({
        data: {
          userId: booking.listing.sellerId,
          bookingId: booking.id,
          amount: settlement.providerReleasedAmount,
          kind: 'dispute_release',
          status: 'pending',
        },
      });
    }

    for (const payment of heldPayments) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: settlement.nextPaymentStatus },
      });
    }

    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: settlement.nextBookingStatus },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: 'dispute.resolved',
        entity: 'booking_dispute',
        entityId: booking.id,
        details: {
          decision: settlement.decision,
          escrowAmount: settlement.escrowAmount,
          refundAmount: settlement.refundAmount,
          providerReleasedAmount: settlement.providerReleasedAmount,
          resolvedAt: new Date().toISOString(),
        },
      },
    });

    return {
      bookingId: booking.id,
      decision: settlement.decision,
      status: settlement.nextBookingStatus,
      escrowAmount: settlement.escrowAmount,
      refundAmount: settlement.refundAmount,
      providerReleasedAmount: settlement.providerReleasedAmount,
      currency: booking.currency,
    };
  }

  async flaggedUsers(adminId: string) {
    await this.requireAdmin(adminId);
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { isActive: false },
          { listings: { some: { status: ListingStatus.shadow_hold } } },
          { listings: { some: { reports: { some: {} } } } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        phone: true,
        fullName: true,
        isActive: true,
        listings: {
          select: {
            status: true,
            _count: { select: { reports: true } },
          },
        },
      },
    });

    return users.map((u) => {
      const suspendedListingsCount = u.listings.filter(
        (l) => l.status === ListingStatus.shadow_hold,
      ).length;
      const reportsCount = u.listings.reduce(
        (sum, l) => sum + (l._count?.reports ?? 0),
        0,
      );
      return {
        id: u.id,
        phone: u.phone,
        fullName: u.fullName,
        isActive: u.isActive,
        banStatus: userBanStatusFromActive(u.isActive),
        suspendedListingsCount,
        reportsCount,
      };
    });
  }

  async banUser(adminId: string, userId: string, reason: string) {
    await this.requireAdmin(adminId);
    if (adminId === userId) {
      throw new BadRequestException('Admin cannot ban themselves');
    }
    const cleanReason =
      typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
    if (cleanReason.length < 5) {
      throw new BadRequestException('Ban reason must be at least 5 characters');
    }

    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (!user.isActive) {
      throw new BadRequestException('User is already banned');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { isActive: false },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: USER_BAN_ACTIONS.ban,
        entity: 'user',
        entityId: user.id,
        details: {
          reason: cleanReason,
          decidedAt: new Date().toISOString(),
        },
      },
    });

    return {
      userId: user.id,
      isActive: false,
      banStatus: userBanStatusFromActive(false),
      reason: cleanReason,
    };
  }

  async reinstateUser(adminId: string, userId: string, reason?: string) {
    await this.requireAdmin(adminId);
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    if (user.isActive) {
      throw new BadRequestException('User is not banned');
    }

    const cleanReason =
      typeof reason === 'string' && reason.trim()
        ? reason.trim().slice(0, 500)
        : 'admin_reinstated';

    await this.prisma.user.update({
      where: { id: user.id },
      data: { isActive: true },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: USER_BAN_ACTIONS.reinstate,
        entity: 'user',
        entityId: user.id,
        details: {
          reason: cleanReason,
          decidedAt: new Date().toISOString(),
        },
      },
    });

    return {
      userId: user.id,
      isActive: true,
      banStatus: userBanStatusFromActive(true),
      reason: cleanReason,
    };
  }

  async suspiciousPriceListings(adminId: string) {
    await this.requireAdmin(adminId);
    const held = await this.prisma.listing.findMany({
      where: {
        status: ListingStatus.pending_review,
        riskScore: { gte: SUSPICIOUS_PRICE_RISK_SCORE },
      },
      orderBy: { createdAt: 'asc' },
    });

    const results = [];
    for (const listing of held) {
      const comparables = await this.prisma.listing.findMany({
        where: {
          id: { not: listing.id },
          section: listing.section,
          categoryId: listing.categoryId,
          status: ListingStatus.active,
          seller: { isActive: true },
        },
        select: { price: true },
      });
      const evalResult = evaluateListingPrice(
        Number(listing.price),
        comparables.map((c) => Number(c.price)),
      );
      results.push({
        id: listing.id,
        title: listing.title,
        section: listing.section,
        categoryId: listing.categoryId,
        price: Number(listing.price),
        oldPrice:
          listing.previousPrice == null ? null : Number(listing.previousPrice),
        newPrice: Number(listing.price),
        currency: listing.currency,
        status: listing.status,
        median: evalResult.median,
        threshold: evalResult.threshold,
        ratio: evalResult.ratio,
        comparablesCount: evalResult.comparablesCount,
      });
    }
    return results;
  }

  async resolveSuspiciousPriceListing(
    adminId: string,
    listingId: string,
    decision: string,
  ) {
    await this.requireAdmin(adminId);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new BadRequestException('Decision must be approve or reject');
    }

    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) {
      throw new NotFoundException('Listing not found');
    }
    if (
      listing.status !== ListingStatus.pending_review ||
      listing.riskScore < SUSPICIOUS_PRICE_RISK_SCORE
    ) {
      throw new BadRequestException(
        'Listing is not held for suspicious price review',
      );
    }

    const comparables = await this.prisma.listing.findMany({
      where: {
        section: listing.section,
        categoryId: listing.categoryId,
        status: ListingStatus.active,
        seller: { isActive: true },
      },
      select: { price: true },
    });
    const evalResult = evaluateListingPrice(
      Number(listing.price),
      comparables.map((c) => Number(c.price)),
    );

    // Multi-hold guard: approving this hold must not activate a listing
    // still held for contact leak (T42) or duplication (T41).
    const otherHoldRisk = Math.max(
      listing.contactLeakType ? CONTACT_LEAK_RISK_SCORE : 0,
      listing.duplicateOfId ? DUPLICATE_RISK_SCORE : 0,
      listing.stolenPhotoOfId ? STOLEN_PHOTO_RISK_SCORE : 0,
    );
    const nextStatus =
      decision === 'reject'
        ? ListingStatus.rejected
        : otherHoldRisk > 0
          ? ListingStatus.pending_review
          : ListingStatus.active;

    const oldPrice =
      listing.previousPrice == null ? null : Number(listing.previousPrice);
    await this.prisma.listing.update({
      where: { id: listing.id },
      data: {
        status: nextStatus,
        riskScore: decision === 'approve' ? otherHoldRisk : 0,
        previousPrice: null,
      },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `listing.suspicious_price.${decision}`,
        entity: 'listing',
        entityId: listing.id,
        details: {
          decision,
          price: Number(listing.price),
          oldPrice,
          newPrice: Number(listing.price),
          median: evalResult.median,
          threshold: evalResult.threshold,
          ratio: evalResult.ratio,
          decidedAt: new Date().toISOString(),
        },
      },
    });

    return {
      listingId: listing.id,
      decision,
      status: nextStatus,
      price: Number(listing.price),
      oldPrice,
      newPrice: Number(listing.price),
      median: evalResult.median,
      threshold: evalResult.threshold,
      ratio: evalResult.ratio,
    };
  }

  async duplicateListings(adminId: string) {
    await this.requireAdmin(adminId);
    const held = await this.prisma.listing.findMany({
      where: {
        status: ListingStatus.pending_review,
        duplicateOfId: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    const results = [];
    for (const listing of held) {
      const original = listing.duplicateOfId
        ? await this.prisma.listing.findUnique({
            where: { id: listing.duplicateOfId },
          })
        : null;
      results.push({
        id: listing.id,
        title: listing.title,
        description: listing.description,
        section: listing.section,
        categoryId: listing.categoryId,
        price: Number(listing.price),
        currency: listing.currency,
        status: listing.status,
        matchReason: listing.duplicateReason,
        original: original
          ? {
              id: original.id,
              title: original.title,
              description: original.description,
              price: Number(original.price),
              status: original.status,
            }
          : null,
      });
    }
    return results;
  }

  async resolveDuplicateListing(
    adminId: string,
    listingId: string,
    decision: string,
  ) {
    await this.requireAdmin(adminId);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new BadRequestException('Decision must be approve or reject');
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (
      listing.status !== ListingStatus.pending_review ||
      !listing.duplicateOfId
    ) {
      throw new BadRequestException(
        'Listing is not held for duplicate review',
      );
    }
    // Multi-hold guard: approving duplication must not activate a
    // listing still held for contact leak (T42) or suspicious price.
    const otherHoldRisk = Math.max(
      listing.contactLeakType ? CONTACT_LEAK_RISK_SCORE : 0,
      listing.stolenPhotoOfId ? STOLEN_PHOTO_RISK_SCORE : 0,
      listing.riskScore >= SUSPICIOUS_PRICE_RISK_SCORE
        ? SUSPICIOUS_PRICE_RISK_SCORE
        : 0,
    );
    const nextStatus =
      decision === 'reject'
        ? ListingStatus.rejected
        : otherHoldRisk > 0
          ? ListingStatus.pending_review
          : ListingStatus.active;
    await this.prisma.listing.update({
      where: { id: listing.id },
      data: {
        status: nextStatus,
        riskScore: decision === 'approve' ? otherHoldRisk : 0,
        duplicateOfId: null,
        duplicateReason: null,
      },
    });
    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `listing.duplicate.${decision}`,
        entity: 'listing',
        entityId: listing.id,
        details: {
          decision,
          matchedListingId: listing.duplicateOfId,
          matchReason: listing.duplicateReason,
          title: listing.title,
          decidedAt: new Date().toISOString(),
        },
      },
    });
    return {
      listingId: listing.id,
      decision,
      status: nextStatus,
      matchedListingId: listing.duplicateOfId,
      matchReason: listing.duplicateReason,
    };
  }

  async contactLeakListings(adminId: string) {
    await this.requireAdmin(adminId);
    const held = await this.prisma.listing.findMany({
      where: {
        status: ListingStatus.pending_review,
        contactLeakType: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    return held.map((listing: any) => ({
      id: listing.id,
      title: listing.title,
      description: listing.description,
      section: listing.section,
      categoryId: listing.categoryId,
      price: Number(listing.price),
      currency: listing.currency,
      status: listing.status,
      contactLeakType: listing.contactLeakType,
      contactLeakSnippet: listing.contactLeakSnippet,
    }));
  }

  async resolveContactLeakListing(
    adminId: string,
    listingId: string,
    decision: string,
  ) {
    await this.requireAdmin(adminId);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new BadRequestException('Decision must be approve or reject');
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (
      listing.status !== ListingStatus.pending_review ||
      !listing.contactLeakType
    ) {
      throw new BadRequestException(
        'Listing is not held for contact-leak review',
      );
    }
    // Multi-hold guard: approving contact leak must not activate a
    // listing still held for duplication (T41) or suspicious price (T39).
    const otherHoldRisk = Math.max(
      listing.duplicateOfId ? DUPLICATE_RISK_SCORE : 0,
      listing.stolenPhotoOfId ? STOLEN_PHOTO_RISK_SCORE : 0,
      listing.riskScore >= SUSPICIOUS_PRICE_RISK_SCORE
        ? SUSPICIOUS_PRICE_RISK_SCORE
        : 0,
    );
    const nextStatus =
      decision === 'reject'
        ? ListingStatus.rejected
        : otherHoldRisk > 0
          ? ListingStatus.pending_review
          : ListingStatus.active;
    // Conditional transition: a concurrent/repeat decision updates 0
    // rows and writes no second audit entry (idempotent).
    const transitioned = await this.prisma.listing.updateMany({
      where: {
        id: listing.id,
        status: ListingStatus.pending_review,
        contactLeakType: { not: null },
      },
      data: {
        status: nextStatus,
        riskScore: decision === 'approve' ? otherHoldRisk : 0,
        contactLeakType: null,
        contactLeakSnippet: null,
        contactLeakApproved: decision === 'approve',
      },
    });
    if (transitioned.count === 0) {
      throw new BadRequestException(
        'Listing is not held for contact-leak review',
      );
    }
    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `listing.contact_leak.${decision}`,
        entity: 'listing',
        entityId: listing.id,
        details: {
          decision,
          contactLeakType: listing.contactLeakType,
          contactLeakSnippet: listing.contactLeakSnippet,
          title: listing.title,
          decidedAt: new Date().toISOString(),
        },
      },
    });
    return {
      listingId: listing.id,
      decision,
      status: nextStatus,
      contactLeakType: listing.contactLeakType,
      contactLeakSnippet: listing.contactLeakSnippet,
    };
  }

  async stolenPhotoListings(adminId: string) {
    await this.requireAdmin(adminId);
    const held = await this.prisma.listing.findMany({
      where: {
        status: ListingStatus.pending_review,
        stolenPhotoOfId: { not: null },
      },
      orderBy: { createdAt: 'asc' },
    });
    const results = [];
    for (const listing of held) {
      const flaggedImages = await this.prisma.listingImage.findMany({
        where: { listingId: listing.id, stolenOfId: { not: null } },
        orderBy: { createdAt: 'asc' },
      });
      const originalIds = [
        ...new Set(flaggedImages.map((i: any) => i.stolenOfId as string)),
      ];
      const originals = [];
      for (const originalId of originalIds) {
        const original = await this.prisma.listing.findUnique({
          where: { id: originalId },
        });
        if (original) {
          originals.push({
            id: original.id,
            title: original.title,
            description: original.description,
            price: Number(original.price),
            status: original.status,
            sellerId: original.sellerId,
          });
        }
      }
      results.push({
        id: listing.id,
        title: listing.title,
        description: listing.description,
        section: listing.section,
        categoryId: listing.categoryId,
        price: Number(listing.price),
        currency: listing.currency,
        status: listing.status,
        sellerId: listing.sellerId,
        stolenPhotoPhash: listing.stolenPhotoPhash,
        flaggedImages: flaggedImages.map((i: any) => ({
          id: i.id,
          url: i.url,
          phash: i.phash,
          stolenOfId: i.stolenOfId,
        })),
        originals,
      });
    }
    return results;
  }

  async resolveStolenPhotoListing(
    adminId: string,
    listingId: string,
    decision: string,
  ) {
    await this.requireAdmin(adminId);
    if (decision !== 'approve' && decision !== 'reject') {
      throw new BadRequestException('Decision must be approve or reject');
    }
    const listing = await this.prisma.listing.findUnique({
      where: { id: listingId },
    });
    if (!listing) throw new NotFoundException('Listing not found');
    if (
      listing.status !== ListingStatus.pending_review ||
      !listing.stolenPhotoOfId
    ) {
      throw new BadRequestException(
        'Listing is not held for stolen-photo review',
      );
    }
    // Multi-hold guard: approving the photo must not activate a listing
    // still held for contact leak (T42), duplication (T41) or price (T39).
    const otherHoldRisk = Math.max(
      listing.contactLeakType ? CONTACT_LEAK_RISK_SCORE : 0,
      listing.duplicateOfId ? DUPLICATE_RISK_SCORE : 0,
      listing.riskScore >= SUSPICIOUS_PRICE_RISK_SCORE
        ? SUSPICIOUS_PRICE_RISK_SCORE
        : 0,
    );
    const nextStatus =
      decision === 'reject'
        ? ListingStatus.rejected
        : otherHoldRisk > 0
          ? ListingStatus.pending_review
          : ListingStatus.active;
    const flaggedImages = await this.prisma.listingImage.findMany({
      where: { listingId: listing.id, stolenOfId: { not: null } },
      select: { id: true, phash: true, stolenOfId: true },
    });
    // Conditional transition: a concurrent/repeat decision updates 0
    // rows and writes no second audit entry (idempotent).
    const transitioned = await this.prisma.listing.updateMany({
      where: {
        id: listing.id,
        status: ListingStatus.pending_review,
        stolenPhotoOfId: { not: null },
      },
      data: {
        status: nextStatus,
        riskScore: decision === 'approve' ? otherHoldRisk : 0,
        stolenPhotoOfId: null,
        stolenPhotoPhash:
          decision === 'approve' ? listing.stolenPhotoPhash : null,
      },
    });
    if (transitioned.count === 0) {
      throw new BadRequestException(
        'Listing is not held for stolen-photo review',
      );
    }
    let finalStatus = nextStatus;
    if (decision === 'approve') {
      // Approve only the flagged images the admin actually saw;
      // approved fingerprints pass on re-upload to this listing, a
      // different stolen photo still holds (per-image evidence).
      await this.prisma.listingImage.updateMany({
        where: { id: { in: flaggedImages.map((i: any) => i.id) } },
        data: { stolenOfId: null, stolenApproved: true },
      });
      // A stolen photo uploaded during resolution was not reviewed:
      // keep the listing held for it instead of releasing it unseen.
      const remaining = await this.prisma.listingImage.findMany({
        where: { listingId: listing.id, stolenOfId: { not: null } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, phash: true, stolenOfId: true },
      });
      if (remaining.length > 0) {
        await this.prisma.listing.update({
          where: { id: listing.id },
          data: {
            status: ListingStatus.pending_review,
            riskScore: Math.max(otherHoldRisk, STOLEN_PHOTO_RISK_SCORE),
            stolenPhotoOfId: remaining[0].stolenOfId,
            stolenPhotoPhash: remaining[0].phash,
          },
        });
        finalStatus = ListingStatus.pending_review;
      }
    }
    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `listing.stolen_photo.${decision}`,
        entity: 'listing',
        entityId: listing.id,
        details: {
          decision,
          stolenPhotoOfId: listing.stolenPhotoOfId,
          stolenPhotoPhash: listing.stolenPhotoPhash,
          flaggedImages,
          title: listing.title,
          decidedAt: new Date().toISOString(),
        },
      },
    });
    return {
      listingId: listing.id,
      decision,
      status: finalStatus,
      stolenPhotoOfId: listing.stolenPhotoOfId,
      flaggedCount: flaggedImages.length,
    };
  }

  /**
   * T74: read the admin audit trail. Rows were written by every admin
   * action but unreadable; admin-only, filtered, newest first, page
   * capped by policy so one call cannot dump the whole table.
   */
  async auditLogs(adminId: string, query: AuditLogQuery = {}) {
    await this.requireAdmin(adminId);
    const where = auditLogWhere(query);
    const { limit, offset } = auditLogPage(query);
    const [items, total] = await Promise.all([
      this.prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      this.prisma.adminAuditLog.count({ where }),
    ]);
    return { items, total, limit, offset };
  }
}
