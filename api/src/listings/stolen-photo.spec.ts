import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AdminController } from '../admin/admin.controller.js';
import { AdminService } from '../admin/admin.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ListingsService } from './listings.service.js';
import {
  computeImageFingerprint,
  evaluateStolenPhoto,
} from './stolen-photo.policy.js';

/**
 * T43: stolen/reused listing photos across different sellers.
 * Exact fingerprint (ListingImage.phash) of another seller's active or
 * pending_review listing holds the uploading listing pending_review,
 * hidden from browse. Same-seller reuse and new photos pass. Admin
 * approve/reject with exactly one audit entry, idempotent, multi-hold
 * safe.
 */
describe('Stolen-photo policy (T43)', () => {
  it('flags only other-seller active/pending originals, earliest first', () => {
    const sellerA = 'seller-a';
    const sellerB = 'seller-b';
    expect(
      evaluateStolenPhoto(sellerA, 'l-2', [
        { listingId: 'l-1', sellerId: sellerA, status: 'active' as never },
      ]).flagged,
    ).toBe(false);
    expect(
      evaluateStolenPhoto(sellerB, 'l-2', [
        { listingId: 'l-1', sellerId: sellerA, status: 'rejected' as never },
      ]).flagged,
    ).toBe(false);
    const pending = evaluateStolenPhoto(sellerB, 'l-2', [
      {
        listingId: 'l-9',
        sellerId: sellerA,
        status: 'pending_review' as never,
        createdAt: new Date('2026-12-28T10:00:00Z'),
      },
      {
        listingId: 'l-1',
        sellerId: sellerA,
        status: 'active' as never,
        createdAt: new Date('2026-12-28T09:00:00Z'),
      },
    ]);
    expect(pending.flagged).toBe(true);
    expect(pending.originalListingId).toBe('l-1');
    expect(pending.riskScore).toBe(78);
    expect(computeImageFingerprint(Buffer.from('same'))).toBe(
      computeImageFingerprint(Buffer.from('same')),
    );
    expect(computeImageFingerprint(Buffer.from('same'))).not.toBe(
      computeImageFingerprint(Buffer.from('different')),
    );
  });
});

describe('Stolen-photo listing hold (T43)', () => {
  it('holds cross-seller reuse, passes own/new photos, admin resolves', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const sellerA = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const sellerB = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const bannedId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    let seq = 0;
    const listings: any[] = [];
    const images: any[] = [];
    const auditLogs: any[] = [];

    const matchesListing = (l: any, where: any) => {
      if (!where) return true;
      if (where.id?.not && l.id === where.id.not) return false;
      if (typeof where.id === 'string' && l.id !== where.id) return false;
      if (where.sellerId?.not && l.sellerId === where.sellerId.not)
        return false;
      if (typeof where.sellerId === 'string' && l.sellerId !== where.sellerId)
        return false;
      if (where.section && l.section !== where.section) return false;
      if (where.categoryId && l.categoryId !== where.categoryId) return false;
      if (where.status?.in && !where.status.in.includes(l.status))
        return false;
      if (typeof where.status === 'string' && l.status !== where.status)
        return false;
      if (where.contactLeakType?.not === null && !l.contactLeakType)
        return false;
      if (where.duplicateOfId?.not === null && !l.duplicateOfId) return false;
      if (where.stolenPhotoOfId?.not === null && !l.stolenPhotoOfId)
        return false;
      if (
        where.riskScore?.gte !== undefined &&
        l.riskScore < where.riskScore.gte
      )
        return false;
      return true;
    };

    const prismaMock = {
      // CI fix: later tasks wrapped writes in $transaction with advisory
      // locks; run the callback against this same mock.
      $transaction: async (fn: any) => fn(prismaMock),
      $queryRaw: async () => [],
      userRole: {
        findFirst: async ({ where }: any) =>
          where.userId === adminId
            ? { userId: adminId, role: { code: 'admin' } }
            : null,
      },
      user: {
        findUnique: async ({ where }: any) => ({
          id: where.id,
          isActive: where.id !== bannedId,
        }),
      },
      governorate: { findUnique: async () => ({ id: 'gov-1' }) },
      category: {
        findFirst: async () => ({ id: 'cat-farm', section: 'farm' }),
        create: async ({ data }: any) => ({ id: 'cat-farm', ...data }),
      },
      listing: {
        count: async ({ where }: any) =>
          listings.filter((l) => matchesListing(l, where)).length,
        findMany: async ({ where, orderBy, skip = 0, take }: any) => {
          let rows = listings.filter((l) => matchesListing(l, where));
          const priceOrder = Array.isArray(orderBy)
            ? orderBy.find((o: any) => o?.price)
            : orderBy;
          if (priceOrder?.price === 'asc')
            rows = [...rows].sort((a, b) => a.price - b.price);
          return rows.slice(skip, take === undefined ? undefined : skip + take);
        },
        findUnique: async ({ where }: any) =>
          listings.find((l) => l.id === where.id) ?? null,
        create: async ({ data }: any) => {
          const row = {
            id: `l-${++seq}`,
            currency: 'JOD',
            createdAt: new Date(Date.now() + seq * 1000),
            stolenPhotoOfId: null,
            stolenPhotoPhash: null,
            ...data,
          };
          listings.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = listings.find((l) => l.id === where.id)!;
          Object.assign(row, data);
          return row;
        },
        updateMany: async ({ where, data }: any) => {
          const rows = listings.filter((l) => matchesListing(l, where));
          rows.forEach((row) => Object.assign(row, data));
          return { count: rows.length };
        },
      },
      listingImage: {
        findMany: async ({ where, include }: any) => {
          let rows = images.filter((img) => {
            if (where?.phash && img.phash !== where.phash) return false;
            if (where?.listingId && img.listingId !== where.listingId)
              return false;
            if (where?.stolenOfId?.not === null && !img.stolenOfId)
              return false;
            if (where?.stolenOfId === null && img.stolenOfId) return false;
            if (
              where?.stolenApproved !== undefined &&
              img.stolenApproved !== where.stolenApproved
            )
              return false;
            if (where?.listing) {
              const owner = listings.find((l) => l.id === img.listingId);
              if (!owner || !matchesListing(owner, where.listing))
                return false;
            }
            return true;
          });
          if (include?.listing) {
            rows = rows.map((img) => ({
              ...img,
              listing: listings.find((l) => l.id === img.listingId),
            }));
          }
          return rows;
        },
        findFirst: async ({ where }: any) =>
          images.find(
            (img) =>
              img.listingId === where.listingId &&
              img.phash === where.phash &&
              img.stolenApproved === where.stolenApproved,
          ) ?? null,
        count: async ({ where }: any) =>
          images.filter((img) => img.listingId === where.listingId).length,
        create: async ({ data }: any) => {
          const row = {
            id: `img-${++seq}`,
            createdAt: new Date(Date.now() + seq * 1000),
            stolenApproved: false,
            ...data,
          };
          images.push(row);
          return row;
        },
        updateMany: async ({ where, data }: any) => {
          const rows = images.filter((img) => {
            if (where.id?.in) return where.id.in.includes(img.id);
            return (
              img.listingId === where.listingId &&
              (where.stolenOfId?.not !== null || img.stolenOfId)
            );
          });
          rows.forEach((row) => Object.assign(row, data));
          return { count: rows.length };
        },
      },
      adminAuditLog: {
        create: async ({ data }: any) => {
          auditLogs.push(data);
          return { id: `audit-${auditLogs.length}`, ...data };
        },
      },
    };

    const storageMock = {
      uploadListingImage: async ({ filename }: any) => ({
        url: `https://storage.test/${filename}`,
        provider: 'supabase',
      }),
    };
    const listingsService = new ListingsService(
      prismaMock as unknown as PrismaService,
      storageMock as unknown as StorageService,
    );
    const adminService = new AdminService(
      prismaMock as unknown as PrismaService,
    );
    const body = (title: string, description: string) => ({
      section: 'farm',
      title,
      description,
      price: 100,
      governorateId: 'gov-1',
      categoryId: 'cat-farm',
    });
    const photo = (label: string) => ({
      mimetype: 'image/jpeg',
      size: 64,
      originalname: `${label}.jpg`,
      buffer: Buffer.concat([
        // SOI + SOF0 declaring 800x600 (T79 header gate), then label
        // bytes keep fingerprints distinct per photo.
        Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03]),
        Buffer.alloc(9),
        Buffer.from(label.repeat(8)),
      ]),
    });
    const browseIds = async () =>
      ((await listingsService.browse({ section: 'farm' })).items).map(
        (l: any) => l.id,
      );

    // Seller A: active listing with photo, visible.
    const original = await listingsService.create(
      sellerA,
      body('مزرعة النخيل الاصلية', 'مزرعة واسعة مع مسبح خاص وجلسات خارجية للعائلات الكبيرة'),
    );
    expect(original.status).toBe('active');
    const upA = await listingsService.uploadImage(
      sellerA,
      original.id,
      photo('originalphoto'),
    );
    expect(upA.stolenPhotoCheck.flagged).toBe(false);
    expect(upA.reviewMessage).toBeNull();
    expect(await browseIds()).toContain(original.id);

    // Seller B uploads the SAME photo: held, hidden; original visible.
    const stolen = await listingsService.create(
      sellerB,
      body('شاليه فاخر بسعر مميز', 'شاليه مطل على الوادي مع حديقة واسعة وموقف خاص للسيارات'),
    );
    const upB = await listingsService.uploadImage(
      sellerB,
      stolen.id,
      photo('originalphoto'),
    );
    expect(upB.stolenPhotoCheck.flagged).toBe(true);
    expect(upB.listingStatus).toBe('pending_review');
    expect(upB.reviewMessage).toContain('بائع آخر');
    const heldRow = listings.find((l) => l.id === stolen.id);
    expect(heldRow.riskScore).toBe(78);
    expect(heldRow.stolenPhotoOfId).toBe(original.id);
    expect(await browseIds()).toContain(original.id);
    expect(await browseIds()).not.toContain(stolen.id);

    // Same seller reusing own photo passes.
    const ownReuse = await listingsService.create(
      sellerA,
      body('استراحة الزيتون الهادئة', 'استراحة ريفية بين اشجار الزيتون مع تراس واسع واطلالة جبلية'),
    );
    const upOwn = await listingsService.uploadImage(
      sellerA,
      ownReuse.id,
      photo('originalphoto'),
    );
    expect(upOwn.stolenPhotoCheck.flagged).toBe(false);
    expect(await browseIds()).toContain(ownReuse.id);

    // Different photo passes.
    const fresh = await listingsService.create(
      sellerB,
      body('فيلا الحديقة الحديثة', 'فيلا حديثة مع حديقة واسعة ومدخل مستقل ومسبح داخلي مدفأ'),
    );
    const upFresh = await listingsService.uploadImage(
      sellerB,
      fresh.id,
      photo('brandnewphoto'),
    );
    expect(upFresh.stolenPhotoCheck.flagged).toBe(false);
    expect(await browseIds()).toContain(fresh.id);

    // Non-admin cannot use the queue; admin queue shows held + original.
    await expect(adminService.stolenPhotoListings(sellerB)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const queue = await adminService.stolenPhotoListings(adminId);
    const queued = queue.find((q: any) => q.id === stolen.id);
    expect(queued).toBeTruthy();
    expect(queued.originals.map((o: any) => o.id)).toEqual([original.id]);
    expect(queued.flaggedImages).toHaveLength(1);

    // Multi-hold: contact leak + stolen photo on one listing. Approving
    // the photo alone must not activate it.
    const multi = await listingsService.create(
      sellerB,
      body('كوخ الغابة الخشبي', 'كوخ خشبي دافئ للتواصل المباشر 0791234567 في اي وقت متاح'),
    );
    expect(multi.status).toBe('pending_review');
    const upMulti = await listingsService.uploadImage(
      sellerB,
      multi.id,
      photo('originalphoto'),
    );
    expect(upMulti.stolenPhotoCheck.flagged).toBe(true);
    const multiApproved = await adminService.resolveStolenPhotoListing(
      adminId,
      multi.id,
      'approve',
    );
    expect(multiApproved.status).toBe('pending_review');
    expect(await browseIds()).not.toContain(multi.id);
    const contactApproved = await adminService.resolveContactLeakListing(
      adminId,
      multi.id,
      'approve',
    );
    expect(contactApproved.status).toBe('active');
    expect(await browseIds()).toContain(multi.id);

    // Approve the stolen hold -> visible, exactly 1 audit, repeat rejected.
    const approved = await adminService.resolveStolenPhotoListing(
      adminId,
      stolen.id,
      'approve',
    );
    expect(approved.status).toBe('active');
    expect(await browseIds()).toContain(stolen.id);
    const stolenAudits = auditLogs.filter(
      (l) => l.entityId === stolen.id && l.action.startsWith('listing.stolen_photo'),
    );
    expect(stolenAudits).toHaveLength(1);
    expect(stolenAudits[0].action).toBe('listing.stolen_photo.approve');
    await expect(
      adminService.resolveStolenPhotoListing(adminId, stolen.id, 'approve'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      auditLogs.filter((l) => l.entityId === stolen.id),
    ).toHaveLength(1);

    // Admin-approved fingerprint re-uploaded to the same listing passes.
    const upAgain = await listingsService.uploadImage(
      sellerB,
      stolen.id,
      photo('originalphoto'),
    );
    expect(upAgain.stolenPhotoCheck.flagged).toBe(false);
    expect(await browseIds()).toContain(stolen.id);

    // Reject path: another seller, same photo, rejected stays hidden.
    const sellerC = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
    const rejectedListing = await listingsService.create(
      sellerC,
      body('بيت ريفي بسيط', 'بيت ريفي بسيط قرب النهر مع ساحة خارجية واسعة للشواء'),
    );
    const upC = await listingsService.uploadImage(
      sellerC,
      rejectedListing.id,
      photo('originalphoto'),
    );
    expect(upC.stolenPhotoCheck.flagged).toBe(true);
    const rejected = await adminService.resolveStolenPhotoListing(
      adminId,
      rejectedListing.id,
      'reject',
    );
    expect(rejected.status).toBe('rejected');
    expect(await browseIds()).not.toContain(rejectedListing.id);
    await expect(
      adminService.resolveStolenPhotoListing(
        adminId,
        rejectedListing.id,
        'reject',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      auditLogs.filter((l) => l.entityId === rejectedListing.id),
    ).toHaveLength(1);

    // Banned seller cannot upload.
    listings.push({
      id: 'banned-listing',
      sellerId: bannedId,
      section: 'farm',
      categoryId: 'cat-farm',
      title: 'اعلان محظور',
      description: 'وصف طويل بما يكفي لتجاوز الحد الادنى المطلوب للنشر هنا',
      price: 100,
      status: 'active',
      riskScore: 0,
      currency: 'JOD',
    });
    await expect(
      listingsService.uploadImage(bannedId, 'banned-listing', photo('xphoto')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects unauthenticated stolen-photo admin endpoints with 401', async () => {
    const mod = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        AdminService,
        AuthGuard,
        TokenService,
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    const app: INestApplication = mod.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer())
        .get('/admin/listings/stolen-photos')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/listings/l-1/stolen-photo/resolve')
        .send({ decision: 'approve' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
