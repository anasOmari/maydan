import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { KycStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

const DOC_TYPES = ['national_id', 'commercial_register', 'license'];

@Injectable()
export class KycService {
  constructor(private prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, phone: true, fullName: true, kycStatus: true },
    });
    if (!user) throw new NotFoundException('User not found');
    const documents = await this.prisma.kycDocument.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        docType: true,
        fileUrl: true,
        status: true,
        reviewedAt: true,
        createdAt: true,
      },
    });
    return { ...user, documents };
  }

  async submit(userId: string, body: any) {
    const docType = typeof body?.docType === 'string' ? body.docType.trim() : '';
    const fileUrl = typeof body?.fileUrl === 'string' ? body.fileUrl.trim() : '';
    if (!DOC_TYPES.includes(docType)) {
      throw new BadRequestException('Unknown document type');
    }
    if (!/^https?:\/\/\S+$/.test(fileUrl) || fileUrl.length > 500) {
      throw new BadRequestException('A valid document link is required');
    }
    const document = await this.prisma.kycDocument.create({
      data: { userId, docType, fileUrl, status: KycStatus.pending },
    });
    // A new document goes back to review unless already verified.
    await this.prisma.user.updateMany({
      where: { id: userId, kycStatus: { not: KycStatus.verified } },
      data: { kycStatus: KycStatus.pending },
    });
    return document;
  }

  private async requireAdmin(userId: string) {
    const row = await this.prisma.userRole.findFirst({
      where: { userId, role: { code: 'admin' } },
    });
    if (!row) throw new BadRequestException('Admin only');
  }

  async adminPending(adminId: string) {
    await this.requireAdmin(adminId);
    return this.prisma.kycDocument.findMany({
      where: { status: KycStatus.pending },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, phone: true, fullName: true } } },
    });
  }

  async adminReview(adminId: string, documentId: string, status: string) {
    await this.requireAdmin(adminId);
    if (!['verified', 'rejected'].includes(status)) {
      throw new BadRequestException('Bad status');
    }
    const document = await this.prisma.kycDocument.findUnique({
      where: { id: documentId },
    });
    if (!document) throw new NotFoundException('Document not found');
    const reviewed = await this.prisma.kycDocument.update({
      where: { id: documentId },
      data: {
        status: status as KycStatus,
        reviewedBy: adminId,
        reviewedAt: new Date(),
      },
    });
    await this.prisma.user.update({
      where: { id: document.userId },
      data: { kycStatus: status as KycStatus },
    });
    if (status === 'verified') {
      // Verified badge on the seller's listings.
      await this.prisma.listing.updateMany({
        where: { sellerId: document.userId },
        data: { isVerified: true },
      });
    }
    await this.prisma.adminAuditLog.create({
      data: {
        adminId,
        action: `kyc.${status}`,
        entity: 'kyc_document',
        entityId: documentId,
      },
    });
    return reviewed;
  }
}
