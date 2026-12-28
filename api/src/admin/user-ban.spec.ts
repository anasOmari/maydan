import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash } from 'crypto';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { AuthService } from '../auth/auth.service.js';
import { TokenService } from '../auth/token.service.js';
import { BookingsService } from '../bookings/bookings.service.js';
import { ListingsService } from '../listings/listings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { BANNED_USER_MESSAGE_AR, USER_BAN_ACTIONS } from './user-ban.policy.js';

describe('Admin User Ban & Reinstate (T38)', () => {
  it('bans offending provider, hides active listings without mutating status, blocks OTP/listing/booking 403, prevents self-ban/duplicates, and reinstates cleanly while keeping moderation-suspended listing hidden', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const providerId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const normalUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
    const providerPhone = '+962790000777';

    const users: Record<string, any> = {
      [adminId]: { id: adminId, phone: '+962790000099', isActive: true },
      [providerId]: { id: providerId, phone: providerPhone, isActive: true },
      [normalUserId]: { id: normalUserId, phone: '+962790000002', isActive: true },
    };

    const listings = [
      { id: 'l-1', sellerId: providerId, title: 'مزرعة 1', status: 'active', price: 150 },
      { id: 'l-2', sellerId: providerId, title: 'مزرعة 2', status: 'active', price: 180 },
      { id: 'l-3', sellerId: providerId, title: 'مزرعة موقوفة بالإشراف', status: 'shadow_hold', price: 200 },
    ];

    const otps: any[] = [];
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
        findUnique: async ({ where }: any) => {
          if (where.id) return users[where.id] ?? null;
          if (where.phone) {
            return Object.values(users).find((u) => u.phone === where.phone) ?? null;
          }
          return null;
        },
        update: async ({ where, data }: any) => {
          Object.assign(users[where.id], data);
          return users[where.id];
        },
        upsert: async ({ where }: any) =>
          Object.values(users).find((u) => u.phone === where.phone) ?? null,
      },
      listing: {
        count: async ({ where }: any) =>
          listings.filter((l) => {
            if (where.status && l.status !== where.status) return false;
            if (where.seller?.isActive !== undefined) {
              const owner = users[l.sellerId];
              if (!owner || owner.isActive !== where.seller.isActive) return false;
            }
            return true;
          }).length,
        findMany: async ({ where, skip = 0, take }: any) =>
          listings
            .filter((l) => {
              if (where.status && l.status !== where.status) return false;
              if (where.seller?.isActive !== undefined) {
                const owner = users[l.sellerId];
                if (!owner || owner.isActive !== where.seller.isActive) return false;
              }
              return true;
            })
            .slice(skip, take === undefined ? undefined : skip + take),
        findUnique: async ({ where }: any) =>
          listings.find((l) => l.id === where.id) ?? null,
      },
      otpCode: {
        // T51: OTP request cap counts rows in the window.
        count: async ({ where }: any) =>
          otps.filter(
            (o) =>
              o.phone === where.phone &&
              o.purpose === where.purpose &&
              (!o.createdAt || o.createdAt > where.createdAt.gt),
          ).length,
        create: async ({ data }: any) => {
          const row = { id: `otp-${otps.length + 1}`, attempts: 0, consumedAt: null, ...data };
          otps.push(row);
          return row;
        },
        findFirst: async ({ where }: any) =>
          [...otps]
            .reverse()
            .find(
              (o) =>
                o.phone === where.phone &&
                o.purpose === where.purpose &&
                o.consumedAt === null,
            ) ?? null,
        update: async ({ where, data }: any) => {
          const row = otps.find((o) => o.id === where.id);
          if (row) Object.assign(row, data);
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

    const tokenMock = {
      issue: async (userId: string) => ({ accessToken: `tok-${userId}` }),
    };

    const adminService = new AdminService(prismaMock as unknown as PrismaService);
    const listingsService = new ListingsService(
      prismaMock as unknown as PrismaService,
      new StorageService(),
    );
    const bookingsService = new BookingsService(prismaMock as unknown as PrismaService);
    const authService = new AuthService(
      prismaMock as unknown as PrismaService,
      tokenMock as unknown as TokenService,
    );

    // Before ban: 2 active listings visible (l-3 is shadow_hold so already hidden)
    expect((await listingsService.browse({})).items).toHaveLength(2);

    // 403 for non-admin ban / reinstate
    await expect(
      adminService.banUser(normalUserId, providerId, 'مخالفة متكررة'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      adminService.reinstateUser(normalUserId, providerId),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Admin cannot ban themselves
    await expect(
      adminService.banUser(adminId, adminId, 'تجربة حظر الذات'),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Admin bans provider
    const banned = await adminService.banUser(adminId, providerId, 'احتيال متكرر على العملاء');
    expect(banned.banStatus).toBe('banned');
    expect(banned.isActive).toBe(false);

    // Browse count drops to 0, while both active listings stay in DB with original status 'active'
    expect((await listingsService.browse({})).items).toHaveLength(0);
    expect(listings.find((l) => l.id === 'l-1')?.status).toBe('active');
    expect(listings.find((l) => l.id === 'l-2')?.status).toBe('active');

    // Repeat ban rejected with exactly 1 ban audit entry
    await expect(
      adminService.banUser(adminId, providerId, 'محاولة حظر ثانية'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.action === USER_BAN_ACTIONS.ban)).toHaveLength(1);

    // Banned user OTP login rejected 403 with clear Arabic message
    await expect(authService.requestOtp(providerPhone)).rejects.toThrow(
      BANNED_USER_MESSAGE_AR,
    );
    await expect(authService.requestOtp(providerPhone)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(authService.verifyOtp(providerPhone, '123456')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Banned user creating listing or booking with old token rejected 403
    await expect(
      listingsService.create(providerId, {
        section: 'farm',
        title: 'محاولة نشر',
        description: 'وصف طويل كفاية للاختبار',
        price: 100,
        governorateId: 'gov-1',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      bookingsService.create(providerId, { listingId: 'l-1', quantity: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Admin reinstates provider
    const reinstated = await adminService.reinstateUser(adminId, providerId, 'انتهاء المراجعة');
    expect(reinstated.banStatus).toBe('active');
    expect(reinstated.isActive).toBe(true);

    // Browse count returns to 2; moderation-suspended listing (l-3) stays hidden
    const visibleAfter = (await listingsService.browse({})).items;
    expect(visibleAfter).toHaveLength(2);
    expect(visibleAfter.map((l: any) => l.id)).toEqual(['l-1', 'l-2']);

    // OTP login succeeds after reinstatement
    await authService.requestOtp(providerPhone);
    otps[otps.length - 1].codeHash = createHash('sha256').update('654321').digest('hex');
    const login = await authService.verifyOtp(providerPhone, '654321');
    expect(login.userId).toBe(providerId);
    expect(login.accessToken).toBe(`tok-${providerId}`);

    // Repeat reinstate rejected with no duplicate audit row
    await expect(
      adminService.reinstateUser(adminId, providerId),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      auditLogs.filter((l) => l.action === USER_BAN_ACTIONS.reinstate),
    ).toHaveLength(1);
  });

  it('rejects unauthenticated requests with 401 on admin user ban/reinstate endpoints', async () => {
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
        .get('/admin/users/flagged')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/users/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/ban')
        .send({ reason: 'مخالفة' })
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/users/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/reinstate')
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
