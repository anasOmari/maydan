import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AdminService } from '../admin/admin.service.js';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ListingsController } from './listings.controller.js';
import { ListingsService } from './listings.service.js';

/**
 * T40: price-cut evasion after approval.
 * Median rule (documented): comparables are the OTHER active listings in the
 * same section+category (self excluded), seller active. For listings priced
 * 100/110/120/130, comparables of the 100 listing are 110/120/130, median =
 * middle value 120, threshold = 40% of 120 = 48.
 */
describe('Price edit after approval reuses T39 suspicious-price policy (T40)', () => {
  it('holds 100->30, lets 90 and increases stay active, approve restores 30, reject stays hidden, 403s, idempotent audit', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const sellerId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const otherId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const bannedId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

    const listings: any[] = [100, 110, 120, 130].map((price, i) => ({
      id: `l-${i + 1}`,
      sellerId: i === 0 ? sellerId : otherId,
      section: 'farm',
      categoryId: 'cat-farm',
      governorateId: 'gov-1',
      title: `مزرعة ${price}`,
      price,
      previousPrice: null,
      currency: 'JOD',
      status: 'active',
      riskScore: 0,
    }));
    const auditLogs: any[] = [];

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
      listing: {
        // T44: browse returns total via count with the same where.
        count: async ({ where }: any) =>
          listings.filter((l) => {
            if (where?.section && l.section !== where.section) return false;
            if (where?.categoryId && l.categoryId !== where.categoryId)
              return false;
            if (typeof where?.status === 'string' && l.status !== where.status)
              return false;
            if (
              where?.seller?.isActive !== undefined &&
              (l.sellerId !== bannedId) !== where.seller.isActive
            )
              return false;
            return true;
          }).length,
        findMany: async ({ where, orderBy }: any) => {
          let rows = listings.filter((l) => {
            if (where?.id?.not && l.id === where.id.not) return false;
            if (where?.section && l.section !== where.section) return false;
            if (where?.categoryId && l.categoryId !== where.categoryId)
              return false;
            if (where?.status && l.status !== where.status) return false;
            if (
              where?.riskScore?.gte !== undefined &&
              l.riskScore < where.riskScore.gte
            )
              return false;
            return true;
          });
          const priceOrder = Array.isArray(orderBy)
            ? orderBy.find((o: any) => o?.price)
            : orderBy;
          if (priceOrder?.price === 'asc') {
            rows = [...rows].sort((a, b) => a.price - b.price);
          }
          return rows;
        },
        findUnique: async ({ where }: any) =>
          listings.find((l) => l.id === where.id) ?? null,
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

    // Non-owner 403, banned owner 403 (banned check precedes ownership).
    await expect(
      listingsService.updatePrice(otherId, 'l-1', { price: 30 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    listings[0].sellerId = bannedId;
    await expect(
      listingsService.updatePrice(bannedId, 'l-1', { price: 30 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    listings[0].sellerId = sellerId;

    // No-change edit: no state move, no audit row.
    const unchanged = await listingsService.updatePrice(sellerId, 'l-1', {
      price: 100,
    });
    expect(unchanged.status).toBe('active');
    expect(unchanged.priceCheck.unchanged).toBe(true);
    expect(auditLogs).toHaveLength(0);

    // Normal cut 100 -> 90 (>= threshold 48): stays active and visible.
    const normal = await listingsService.updatePrice(sellerId, 'l-1', {
      price: 90,
    });
    expect(normal.status).toBe('active');
    expect(normal.priceCheck.flagged).toBe(false);
    expect(normal.priceCheck.median).toBe(120);
    expect(normal.priceCheck.threshold).toBe(48);
    expect((await listingsService.browse({ section: 'farm' })).total).toBe(4);

    // Increase 90 -> 100: stays active.
    const increased = await listingsService.updatePrice(sellerId, 'l-1', {
      price: 100,
    });
    expect(increased.status).toBe('active');

    // Suspicious cut 100 -> 30 (< 48): held, hidden, does not top comparison.
    const held = await listingsService.updatePrice(sellerId, 'l-1', {
      price: 30,
    });
    expect(held.status).toBe('pending_review');
    expect(held.priceCheck.flagged).toBe(true);
    expect(held.priceCheck.oldPrice).toBe(100);
    expect(held.priceCheck.newPrice).toBe(30);
    expect(held.reviewMessage).toContain('مراجعة الأدمن');
    const browseHeld = await listingsService.browse({ section: 'farm' });
    expect(browseHeld.total).toBe(3);
    expect(browseHeld.items[0].price).toBe(110);

    // Admin queue shows old/new/median/ratio.
    const queue = await adminService.suspiciousPriceListings(adminId);
    expect(queue).toHaveLength(1);
    expect(queue[0].oldPrice).toBe(100);
    expect(queue[0].newPrice).toBe(30);
    expect(queue[0].median).toBe(120);
    expect(queue[0].ratio).toBe(0.25);

    // Admin approves: visible again at 30, exactly one audit entry.
    const approved = await adminService.resolveSuspiciousPriceListing(
      adminId,
      'l-1',
      'approve',
    );
    expect(approved.status).toBe('active');
    expect(approved.oldPrice).toBe(100);
    expect(approved.newPrice).toBe(30);
    const browseApproved = await listingsService.browse({ section: 'farm' });
    expect(browseApproved.total).toBe(4);
    expect(browseApproved.items[0].price).toBe(30);
    expect(auditLogs.filter((l) => l.entityId === 'l-1')).toHaveLength(1);
    expect(auditLogs[0].details.oldPrice).toBe(100);
    expect(auditLogs[0].details.newPrice).toBe(30);
    expect(auditLogs[0].details.median).toBe(120);
    expect(auditLogs[0].details.ratio).toBe(0.25);

    // Repeat decision rejected, still exactly 1 audit entry.
    await expect(
      adminService.resolveSuspiciousPriceListing(adminId, 'l-1', 'approve'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.entityId === 'l-1')).toHaveLength(1);

    // Another held edit (110 -> 20, comparables 30/120/130 median 120,
    // threshold 48) admin-rejected: stays hidden.
    listings[1].sellerId = sellerId;
    const held2 = await listingsService.updatePrice(sellerId, 'l-2', {
      price: 20,
    });
    expect(held2.status).toBe('pending_review');
    const rejected = await adminService.resolveSuspiciousPriceListing(
      adminId,
      'l-2',
      'reject',
    );
    expect(rejected.status).toBe('rejected');
    const browseFinal = await listingsService.browse({ section: 'farm' });
    expect(browseFinal.items.map((l: any) => l.price)).toEqual([30, 120, 130]);
  });

  it('rejects unauthenticated price edit with 401', async () => {
    const mod = await Test.createTestingModule({
      controllers: [ListingsController],
      providers: [
        ListingsService,
        AuthGuard,
        TokenService,
        { provide: PrismaService, useValue: {} },
        { provide: StorageService, useValue: {} },
      ],
    }).compile();
    const app: INestApplication = mod.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer())
        .patch('/listings/l-1/price')
        .send({ price: 30 })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
