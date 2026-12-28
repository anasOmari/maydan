import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { ListingsService } from '../listings/listings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

describe('Admin Report Moderation & 3-Report Auto-Suspend (T36)', () => {
  it('keeps listing visible after 2 confirmed + 1 dismissed, auto-suspends & hides on 3rd confirmed, rejects repeat confirm, logs audit trail, and enforces 403 for non-admin', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const normalUserId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const listingId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

    const state = {
      listing: {
        id: listingId,
        sellerId: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
        section: 'farm',
        title: 'مزرعة جرش',
        status: 'active',
        price: 150,
      },
      reports: [
        { id: 'r-1', reporterId: 'u-1', listingId, targetUserId: null, reason: 'احتيال', details: null, status: 'open' },
        { id: 'r-2', reporterId: 'u-2', listingId, targetUserId: null, reason: 'صور وهمية', details: null, status: 'open' },
        { id: 'r-3', reporterId: 'u-3', listingId, targetUserId: null, reason: 'سعر مضلل', details: null, status: 'open' },
        { id: 'r-4', reporterId: 'u-4', listingId, targetUserId: null, reason: 'بلاغ كيدي', details: null, status: 'open' },
      ],
      auditLogs: [] as Array<Record<string, unknown>>,
    };

    const prismaMock = {
      userRole: {
        findFirst: async ({ where }: any) =>
          where.userId === adminId ? { userId: adminId, role: { code: 'admin' } } : null,
      },
      report: {
        findMany: async ({ where }: any) =>
          state.reports
            .filter((r) => r.status === where.status)
            .map((r) => ({
              ...r,
              listing: state.listing,
              reporter: { id: r.reporterId, phone: '+962790000000', fullName: 'مستخدم' },
            })),
        findUnique: async ({ where }: any) => {
          const r = state.reports.find((item) => item.id === where.id);
          return r ? { ...r, listing: state.listing } : null;
        },
        update: async ({ where, data }: any) => {
          const r = state.reports.find((item) => item.id === where.id)!;
          r.status = data.status;
          return r;
        },
        count: async ({ where }: any) =>
          state.reports.filter(
            (r) => r.listingId === where.listingId && r.status === where.status,
          ).length,
      },
      listing: {
        update: async ({ data }: any) => {
          state.listing.status = data.status;
          return state.listing;
        },
        count: async ({ where }: any) =>
          state.listing.status === where.status ? 1 : 0,
        findMany: async ({ where, skip = 0, take }: any) =>
          (state.listing.status === where.status ? [state.listing] : []).slice(
            skip,
            take === undefined ? undefined : skip + take,
          ),
      },
      adminAuditLog: {
        create: async ({ data }: any) => {
          state.auditLogs.push(data);
          return { id: `audit-${state.auditLogs.length}`, ...data };
        },
      },
    };

    const adminService = new AdminService(prismaMock as unknown as PrismaService);
    const listingsService = new ListingsService(
      prismaMock as unknown as PrismaService,
      new StorageService(),
    );

    // 403 for non-admin
    await expect(adminService.openReports(normalUserId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      adminService.resolveReport(normalUserId, 'r-1', 'confirm'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Dismissed report is NOT counted toward suspension
    const dismissed = await adminService.resolveReport(adminId, 'r-4', 'dismiss');
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.confirmedReportsCount).toBe(0);
    expect(dismissed.autoSuspended).toBe(false);
    expect((await listingsService.browse({})).items).toHaveLength(1);

    // Confirm #1 -> still visible
    const c1 = await adminService.resolveReport(adminId, 'r-1', 'confirm');
    expect(c1.confirmedReportsCount).toBe(1);
    expect(c1.autoSuspended).toBe(false);
    expect((await listingsService.browse({})).items).toHaveLength(1);

    // Confirm #2 -> still visible
    const c2 = await adminService.resolveReport(adminId, 'r-2', 'confirm');
    expect(c2.confirmedReportsCount).toBe(2);
    expect(c2.autoSuspended).toBe(false);
    expect((await listingsService.browse({})).items).toHaveLength(1);

    // Repeat confirm on already-resolved report -> rejected, no double count, no extra audit entry
    const auditBeforeRepeat = state.auditLogs.length;
    await expect(
      adminService.resolveReport(adminId, 'r-1', 'confirm'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(state.auditLogs).toHaveLength(auditBeforeRepeat);

    // Confirm #3 -> auto-suspended & hidden from browse (without deletion)
    const c3 = await adminService.resolveReport(adminId, 'r-3', 'confirm');
    expect(c3.confirmedReportsCount).toBe(3);
    expect(c3.autoSuspended).toBe(true);
    expect(c3.listingStatus).toBe('shadow_hold');
    expect((await listingsService.browse({})).items).toHaveLength(0);
    expect(state.listing.id).toBe(listingId); // still exists, not deleted

    // Audit log has at least the 3 confirm actions (plus dismiss + auto_suspended)
    const confirmLogs = state.auditLogs.filter(
      (l) => l.action === 'report.confirm',
    );
    expect(confirmLogs).toHaveLength(3);
    expect(
      state.auditLogs.some((l) => l.action === 'listing.auto_suspended'),
    ).toBe(true);
  });

  it('rejects unauthenticated requests with 401 on admin report endpoints', async () => {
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
        .get('/admin/reports/open')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/reports/r-1/resolve')
        .send({ decision: 'confirm' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
