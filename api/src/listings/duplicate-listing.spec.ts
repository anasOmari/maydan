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

/**
 * T41: duplicate listing flood guard. Same seller + section + category,
 * normalized-equal title or near-identical description -> pending_review,
 * hidden from browse, original untouched. Different title / other seller
 * passes. Admin approve/reject with exactly one audit entry, idempotent.
 */
describe('Duplicate listing hold (T41)', () => {
  it('holds duplicates, passes genuine/other-seller, admin resolves idempotently', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const sellerId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const otherId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const bannedId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    let seq = 0;
    const listings: any[] = [];
    const auditLogs: any[] = [];

    const matches = (l: any, where: any) => {
      if (!where) return true;
      if (where.id?.not && l.id === where.id.not) return false;
      if (where.sellerId && l.sellerId !== where.sellerId) return false;
      if (where.section && l.section !== where.section) return false;
      if (where.categoryId && l.categoryId !== where.categoryId) return false;
      if (where.status?.in && !where.status.in.includes(l.status)) return false;
      if (typeof where.status === 'string' && l.status !== where.status)
        return false;
      if (where.duplicateOfId?.not === null && !l.duplicateOfId) return false;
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
          listings.filter((l) => matches(l, where)).length,
        findMany: async ({ where, orderBy, skip = 0, take }: any) => {
          let rows = listings.filter((l) => matches(l, where));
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
          const row = { id: `l-${++seq}`, currency: 'JOD', ...data };
          listings.push(row);
          return row;
        },
        update: async ({ where, data }: any) => {
          const row = listings.find((l) => l.id === where.id)!;
          Object.assign(row, data);
          return row;
        },
      },
      adminAuditLog: {
        create: async ({ data }: any) => {
          auditLogs.push(data);
          return { id: `audit-${auditLogs.length}`, ...data };
        },
      },
    };

    const listingsService = new ListingsService(
      prismaMock as unknown as PrismaService,
      new StorageService(),
    );
    const adminService = new AdminService(
      prismaMock as unknown as PrismaService,
    );
    const body = (title: string, description: string, price = 100) => ({
      section: 'farm',
      title,
      description,
      price,
      governorateId: 'gov-1',
      categoryId: 'cat-farm',
    });

    // Original: 1 active, browse = 1.
    const original = await listingsService.create(
      sellerId,
      body('مزرعة النخيل في الغور', 'مزرعة واسعة مع مسبح خاص وجلسات خارجية ومطبخ مجهز بالكامل للعائلات'),
    );
    expect(original.status).toBe('active');
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(1);

    // Same title republished: held, browse stays 1, original visible.
    const dup = await listingsService.create(
      sellerId,
      body('مزرعة النخيل في الغور', 'وصف مختلف تماما عن الاول يتحدث عن حديقة وملعب اطفال ومنطقة شواء'),
    );
    expect(dup.status).toBe('pending_review');
    expect(dup.duplicateCheck.flagged).toBe(true);
    expect(dup.duplicateCheck.reason).toBe('same_title');
    expect(dup.duplicateCheck.matchedListingId).toBe(original.id);
    expect(dup.reviewMessage).toContain('مراجعة الأدمن');
    const browse1 = (await listingsService.browse({ section: 'farm' })).items;
    expect(browse1).toHaveLength(1);
    expect(browse1[0].id).toBe(original.id);

    // Same title, different spacing/punctuation: held.
    const dup2 = await listingsService.create(
      sellerId,
      body('  مزرعة   النخيل، في الغور!  ', 'نص آخر مختلف كليا عن كل ما سبق من اوصاف للمزارع والشاليهات'),
    );
    expect(dup2.status).toBe('pending_review');
    expect(dup2.duplicateCheck.reason).toBe('same_title');
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(1);

    // Genuinely different title + description: passes, count 2.
    const genuine = await listingsService.create(
      sellerId,
      body('شاليه البحر الميت الفاخر', 'اطلالة مباشرة على البحر مع تراس كبير وغرفتين نوم وحمامين حديثين'),
    );
    expect(genuine.status).toBe('active');
    expect(genuine.duplicateCheck.flagged).toBe(false);
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(2);

    // Same title from another seller: passes.
    const otherSeller = await listingsService.create(
      otherId,
      body('مزرعة النخيل في الغور', 'اعلان من بائع آخر بوصف مستقل تماما عن اعلانات البائع الاول كلها'),
    );
    expect(otherSeller.status).toBe('active');
    expect(otherSeller.duplicateCheck.flagged).toBe(false);

    // Banned seller cannot publish; non-admin cannot use duplicate queue.
    await expect(
      listingsService.create(bannedId, body('عنوان جديد كليا', 'وصف طويل بما يكفي لتجاوز الحد الادنى المطلوب للنشر هنا')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(adminService.duplicateListings(sellerId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Admin queue shows held + original + reason.
    const queue = await adminService.duplicateListings(adminId);
    expect(queue.map((q) => q.id).sort()).toEqual([dup.id, dup2.id].sort());
    expect(queue[0].original?.id).toBe(original.id);
    expect(queue[0].matchReason).toBe('same_title');

    // Approve held -> visible; exactly 1 audit; repeat rejected.
    const approved = await adminService.resolveDuplicateListing(
      adminId,
      dup.id,
      'approve',
    );
    expect(approved.status).toBe('active');
    expect(
      ((await listingsService.browse({ section: 'farm' })).items).some(
        (l: any) => l.id === dup.id,
      ),
    ).toBe(true);
    expect(auditLogs.filter((l) => l.entityId === dup.id)).toHaveLength(1);
    await expect(
      adminService.resolveDuplicateListing(adminId, dup.id, 'approve'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.entityId === dup.id)).toHaveLength(1);

    // Reject the other held -> stays hidden.
    const rejected = await adminService.resolveDuplicateListing(
      adminId,
      dup2.id,
      'reject',
    );
    expect(rejected.status).toBe('rejected');
    expect(
      ((await listingsService.browse({ section: 'farm' })).items).some(
        (l: any) => l.id === dup2.id,
      ),
    ).toBe(false);
  });

  it('rejects unauthenticated duplicate admin endpoints with 401', async () => {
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
        .get('/admin/listings/duplicates')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/listings/l-1/duplicate/resolve')
        .send({ decision: 'approve' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
