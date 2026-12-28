import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD,
  REPORT_STATUS,
  shouldAutoSuspendListing,
} from './moderation.policy.js';

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}

  async requireAdmin(userId: string) {
    const row = await this.prisma.userRole.findFirst({
      where: { userId, role: { code: 'admin' } },
    });
    if (!row) throw new ForbiddenException('Admin only');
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
        const count = await this.prisma.report.count({
          where: { listingId, status: REPORT_STATUS.confirmed },
        });
        confirmedCounts.set(listingId, count);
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
      confirmedReportsCount = await this.prisma.report.count({
        where: {
          listingId: report.listingId,
          status: REPORT_STATUS.confirmed,
        },
      });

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
}
