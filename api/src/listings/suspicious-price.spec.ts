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

describe('Suspiciously Cheap Listing Hold & Admin Review (T39)', () => {
  it('holds <40% of median (100/110/120 -> median 110, threshold 44), lets 90 pass, admin approves 30 to top comparison, rejects 20, enforces idempotency, skips hold when <3 comparables, and enforces 403', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const sellerId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const normalUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

    let nextId = 10;
    const listings: any[] = [
      { id: 'l-1', sellerId, section: 'farm', categoryId: 'cat-farm', governorateId: 'gov-1', title: 'مزرعة 100', price: 100, currency: 'JOD', status: 'active', riskScore: 0 },
      { id: 'l-2', sellerId, section: 'farm', categoryId: 'cat-farm', governorateId: 'gov-1', title: 'مزرعة 110', price: 110, currency: 'JOD', status: 'active', riskScore: 0 },
      { id: 'l-3', sellerId, section: 'farm', categoryId: 'cat-farm', governorateId: 'gov-1', title: 'مزرعة 120', price: 120, currency: 'JOD', status: 'active', riskScore: 0 },
      // Only 2 comparables in market section (< 3)
      { id: 'm-1', sellerId, section: 'market', categoryId: 'cat-market', governorateId: 'gov-1', title: 'منتج 100', price: 100, currency: 'JOD', status: 'active', riskScore: 0 },
      { id: 'm-2', sellerId, section: 'market', categoryId: 'cat-market', governorateId: 'gov-1', title: 'منتج 120', price: 120, currency: 'JOD', status: 'active', riskScore: 0 },
    ];
    const auditLogs: any[] = [];

    const prismaMock = {
      // CI fix: later tasks wrapped writes in $transaction with advisory
      // locks; run the callback against this same mock.
      $transaction: async (fn: any) => fn(prismaMock),
      $queryRaw: async () => [],
      userRole: {
        findFirst: async ({ where }: any) =>
          where.userId === adminId ? { userId: adminId, role: { code: 'admin' } } : null,
      },
      user: {
        findUnique: async () => ({ id: sellerId, isActive: true }),
      },
      governorate: {
        findUnique: async ({ where }: any) => ({ id: where.id, nameAr: 'عمان' }),
      },
      category: {
        findFirst: async ({ where }: any) => ({
          id: where.section === 'farm' ? 'cat-farm' : 'cat-market',
          section: where.section,
        }),
      },
      listing: {
        count: async ({ where }: any) =>
          listings.filter((l) => {
            if (where?.section && l.section !== where.section) return false;
            if (where?.status && l.status !== where.status) return false;
            return true;
          }).length,
        findMany: async ({ where, orderBy, skip = 0, take }: any) => {
          let rows = listings.filter((l) => {
            if (where?.section && l.section !== where.section) return false;
            if (where?.categoryId && l.categoryId !== where.categoryId) return false;
            if (where?.status && l.status !== where.status) return false;
            if (where?.riskScore?.gte !== undefined && l.riskScore < where.riskScore.gte) return false;
            return true;
          });
          const priceOrder = Array.isArray(orderBy)
            ? orderBy.find((o: any) => o?.price)
            : orderBy;
          if (priceOrder?.price === 'asc') {
            rows = [...rows].sort((a, b) => a.price - b.price);
          }
          return rows.slice(skip, take === undefined ? undefined : skip + take);
        },
        findUnique: async ({ where }: any) =>
          listings.find((l) => l.id === where.id) ?? null,
        create: async ({ data }: any) => {
          const row = { id: `l-${nextId++}`, currency: 'JOD', ...data };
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
    const adminService = new AdminService(prismaMock as unknown as PrismaService);

    // 403 for non-admin
    await expect(adminService.suspiciousPriceListings(normalUserId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      adminService.resolveSuspiciousPriceListing(normalUserId, 'l-1', 'approve'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // 1) New listing at 30 (< 44 threshold of median 110) -> held in pending_review, browse stays 3
    const held30 = await listingsService.create(sellerId, {
      section: 'farm',
      categoryId: 'cat-farm',
      governorateId: 'gov-1',
      title: 'مزرعة رخيصة 30',
      description: 'وصف كامل للمزرعة التجريبية',
      price: 30,
    });
    expect(held30.status).toBe('pending_review');
    expect(held30.priceCheck.flagged).toBe(true);
    expect(held30.priceCheck.median).toBe(110);
    expect(held30.priceCheck.threshold).toBe(44);
    const browseAfter30 = (await listingsService.browse({ section: 'farm' })).items;
    expect(browseAfter30).toHaveLength(3);
    expect(browseAfter30[0].price).toBe(100); // 30 does NOT top comparison

    // 2) Normal listing at 90 (>= 44) -> passes as active, browse becomes 4
    const normal90 = await listingsService.create(sellerId, {
      section: 'farm',
      categoryId: 'cat-farm',
      governorateId: 'gov-1',
      title: 'مزرعة طبيعية 90',
      description: 'وصف كامل للمزرعة الطبيعية',
      price: 90,
    });
    expect(normal90.status).toBe('active');
    expect(normal90.priceCheck.flagged).toBe(false);
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(4);

    // 3) Admin approves held 30 -> browse becomes 5, and 30 legitimately tops comparison
    const approved30 = await adminService.resolveSuspiciousPriceListing(
      adminId,
      held30.id,
      'approve',
    );
    expect(approved30.status).toBe('active');
    expect(approved30.price).toBe(30);
    const browseAfterApprove = (await listingsService.browse({ section: 'farm' })).items;
    expect(browseAfterApprove).toHaveLength(5);
    expect(browseAfterApprove[0].price).toBe(30);

    // Repeat decision on already-approved listing -> rejected, exactly 1 audit log
    await expect(
      adminService.resolveSuspiciousPriceListing(adminId, held30.id, 'approve'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.entityId === held30.id)).toHaveLength(1);

    // 4) Another listing at 20 -> held, admin rejects -> stays hidden, browse stays 5
    const held20 = await listingsService.create(sellerId, {
      section: 'farm',
      categoryId: 'cat-farm',
      governorateId: 'gov-1',
      title: 'مزرعة وهمية 20',
      description: 'وصف كامل للمزرعة الوهمية',
      price: 20,
    });
    expect(held20.status).toBe('pending_review');
    const rejected20 = await adminService.resolveSuspiciousPriceListing(
      adminId,
      held20.id,
      'reject',
    );
    expect(rejected20.status).toBe('rejected');
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(5);

    // Repeat decision on rejected listing -> rejected, exactly 1 audit log
    await expect(
      adminService.resolveSuspiciousPriceListing(adminId, held20.id, 'reject'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.entityId === held20.id)).toHaveLength(1);

    // 5) Cheap listing in section with <3 comparables (market has only 2) -> NOT held
    const earlyMarket = await listingsService.create(sellerId, {
      section: 'market',
      categoryId: 'cat-market',
      governorateId: 'gov-1',
      title: 'منتج رخيص بقسم جديد',
      description: 'وصف كامل للمنتج في قسم جديد',
      price: 5,
    });
    expect(earlyMarket.status).toBe('active');
    expect(earlyMarket.priceCheck.flagged).toBe(false);
    expect(earlyMarket.priceCheck.comparablesCount).toBe(2);
  });

  it('rejects unauthenticated requests with 401 on suspicious-price admin endpoints', async () => {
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
        .get('/admin/listings/suspicious-price')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/listings/l-10/suspicious-price/resolve')
        .send({ decision: 'approve' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
