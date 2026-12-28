import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { KycStatus } from '@prisma/client';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  aggregateKycStatus,
  KYC_ADMIN_ONLY_MESSAGE_AR,
  KYC_ALREADY_REVIEWED_MESSAGE_AR,
  KYC_DOCUMENT_NOT_FOUND_MESSAGE_AR,
  KYC_PENDING_LIMIT_MESSAGE_AR,
  KYC_REVIEW_STATUS_INVALID_MESSAGE_AR,
  KYC_USER_NOT_FOUND_MESSAGE_AR,
  MAX_PENDING_KYC_DOCUMENTS,
  parseKycSubmission,
} from './kyc-guard.policy.js';

@Injectable()
export class KycService {
  constructor(private prisma: PrismaService) {}

  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        phone: true,
        fullName: true,
        kycStatus: true,
        deletedAt: true,
      },
    });
    if (!user || user.deletedAt !== null) {
      throw new NotFoundException(KYC_USER_NOT_FOUND_MESSAGE_AR);
    }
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
    return {
      id: user.id,
      phone: user.phone,
      fullName: user.fullName,
      kycStatus: user.kycStatus,
      documents,
    };
  }

  /**
   * T59 guards: existing active account only (banned 403 Arabic,
   * zero rows), at most MAX_PENDING_KYC_DOCUMENTS pending documents
   * (429 Arabic, zero rows) so one account cannot flood the review
   * queue, and an identical still-pending document is returned
   * instead of duplicated. Count + create run under a per-user
   * advisory lock; a verified account is never downgraded by a new
   * submission, and resubmission after rejection stays allowed.
   */
  async submit(userId: string, body: any) {
    const parsed = parseKycSubmission(body);
    if (!parsed.ok) {
      throw new BadRequestException(parsed.message);
    }
    const { docType, fileUrl } = parsed.value;
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'kyc:' + userId}))`;
      // Lock the user row so a concurrent ban either commits first
      // and is seen below, or waits until the submission is written.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { isActive: true, deletedAt: true },
      });
      if (!user || user.deletedAt !== null) {
        throw new NotFoundException(KYC_USER_NOT_FOUND_MESSAGE_AR);
      }
      if (!user.isActive) {
        throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
      }
      const duplicate = await tx.kycDocument.findFirst({
        where: { userId, docType, fileUrl, status: KycStatus.pending },
      });
      if (duplicate) return duplicate;
      const pending = await tx.kycDocument.count({
        where: { userId, status: KycStatus.pending },
      });
      if (pending >= MAX_PENDING_KYC_DOCUMENTS) {
        throw new HttpException(KYC_PENDING_LIMIT_MESSAGE_AR, 429);
      }
      const document = await tx.kycDocument.create({
        data: { userId, docType, fileUrl, status: KycStatus.pending },
      });
      // A new document goes back to review unless already verified.
      await tx.user.updateMany({
        where: { id: userId, kycStatus: { not: KycStatus.verified } },
        data: { kycStatus: KycStatus.pending },
      });
      return document;
    });
  }

  private async requireAdmin(userId: string, client: any = this.prisma) {
    const row = await client.userRole.findFirst({
      where: {
        userId,
        role: { code: 'admin' },
        user: { isActive: true, deletedAt: null },
      },
    });
    if (!row) throw new ForbiddenException(KYC_ADMIN_ONLY_MESSAGE_AR);
  }

  async adminPending(adminId: string) {
    await this.requireAdmin(adminId);
    return this.prisma.kycDocument.findMany({
      where: { status: KycStatus.pending },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, phone: true, fullName: true } } },
    });
  }

  /**
   * T59 guards: active admin only, one-shot review (an already
   * reviewed document is 409 Arabic with zero changes, so a verified
   * document cannot be flipped by replaying the endpoint), and the
   * account status + listing verified badge are recomputed from ALL
   * documents in the same transaction as the review and audit log —
   * rejecting one document never strips verification earned by
   * another, and a stale badge is cleared when none is verified.
   */
  async adminReview(adminId: string, documentId: string, status: string) {
    await this.requireAdmin(adminId);
    if (!['verified', 'rejected'].includes(status)) {
      throw new BadRequestException(KYC_REVIEW_STATUS_INVALID_MESSAGE_AR);
    }
    const existing = await this.prisma.kycDocument.findUnique({
      where: { id: documentId },
      select: { userId: true },
    });
    if (!existing) {
      throw new NotFoundException(KYC_DOCUMENT_NOT_FOUND_MESSAGE_AR);
    }
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'kyc:' + existing.userId}))`;
      const document = await tx.kycDocument.findUnique({
        where: { id: documentId },
      });
      if (!document) {
        throw new NotFoundException(KYC_DOCUMENT_NOT_FOUND_MESSAGE_AR);
      }
      if (document.status !== KycStatus.pending) {
        throw new HttpException(KYC_ALREADY_REVIEWED_MESSAGE_AR, 409);
      }
      // Lock order matches favorite() (listings, then users in id
      // order) so a review and a favorite on the same seller cannot
      // deadlock; the admin check is then re-run under the admin's
      // row lock so a concurrent ban/role removal cannot slip past.
      await tx.$queryRaw`SELECT id FROM listings WHERE seller_id = ${document.userId}::uuid ORDER BY id FOR UPDATE`;
      const userIds = [...new Set([adminId, document.userId])].sort();
      for (const id of userIds) {
        await tx.$queryRaw`SELECT id FROM users WHERE id = ${id}::uuid FOR UPDATE`;
      }
      await this.requireAdmin(adminId, tx);
      const reviewed = await tx.kycDocument.update({
        where: { id: documentId },
        data: {
          status: status as KycStatus,
          reviewedBy: adminId,
          reviewedAt: new Date(),
        },
      });
      const documents = await tx.kycDocument.findMany({
        where: { userId: document.userId },
        select: { status: true },
      });
      const aggregate = aggregateKycStatus(
        documents.map((d) => d.status),
      ) as KycStatus;
      await tx.user.update({
        where: { id: document.userId },
        data: { kycStatus: aggregate },
      });
      await tx.listing.updateMany({
        where: { sellerId: document.userId },
        data: { isVerified: aggregate === KycStatus.verified },
      });
      await tx.adminAuditLog.create({
        data: {
          adminId,
          action: `kyc.${status}`,
          entity: 'kyc_document',
          entityId: documentId,
        },
      });
      return reviewed;
    });
  }
}
