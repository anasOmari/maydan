import { BadRequestException, Injectable } from '@nestjs/common';
import { ListingStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}

  async requireAdmin(userId: string) {
    const row = await this.prisma.userRole.findFirst({
      where: { userId, role: { code: 'admin' } },
    });
    if (!row) throw new BadRequestException('Admin only');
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
}
