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
import { evaluateContactText } from '../core/contact-leak.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ListingsService } from './listings.service.js';

/**
 * T42: off-platform contact leak in listing title/description.
 * Phones (Jordanian/international, Arabic-Indic digits, spaced/dashed),
 * WhatsApp/Telegram with numbers, URLs/domains and emails hold the
 * listing pending_review, hidden from browse. Legit specs pass.
 * Admin approve/reject with exactly one audit entry, idempotent.
 */
describe('Contact-leak policy (T42)', () => {
  it.each([
    ['للتواصل 0791234567', 'phone'],
    ['اتصل 079 123 4567 الآن', 'phone'],
    ['079-123-4567', 'phone'],
    ['0 7 9 1 2 3 4 5 6 7', 'phone'],
    ['٠٧٩١٢٣٤٥٦٧', 'phone'],
    ['٠٧٩ ١٢٣ ٤٥٦٧', 'phone'],
    ['+962791234567', 'phone'],
    ['+962 79 123 4567', 'phone'],
    ['00962791234567', 'phone'],
    ['+971501234567', 'phone'],
    ['واتساب 0791234567', 'messaging_number'],
    ['WhatsApp: +962 79 123 4567', 'messaging_number'],
    ['تلغرام 0781234567', 'messaging_number'],
    ['زوروا https://example.com/offer', 'url'],
    ['www.example.com', 'url'],
    ['example.com', 'domain'],
    ['بريد seller@example.com', 'email'],
  ])('flags %s as %s', (text, type) => {
    const result = evaluateContactText(text);
    expect(result.flagged).toBe(true);
    expect(result.type).toBe(type);
    expect(result.snippet).toBeTruthy();
  });

  it.each([
    'شقة 3 غرف و2 حمام',
    'موديل 2024 بحالة ممتازة',
    'مساحة 120 متر وسعر 450 دينار',
    'مزرعة 3 غرف، موديل 2024، 120 متر، 5 نجوم',
    'متاح من 2024-12-28 حتى 2025-01-05',
    'السعر 1250.50 دينار فقط',
    'طابق 2 من 5، عمر البناء 10 سنوات',
    'راسلني واتساب عبر المنصة',
    'عندي تلغرام لكن التواصل هنا',
  ])('passes legit text: %s', (text) => {
    expect(evaluateContactText(text).flagged).toBe(false);
  });
});

describe('Contact-leak listing hold (T42)', () => {
  it('holds leaks, passes clean/specs, admin resolves idempotently', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const sellerId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const bannedId = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    let seq = 0;
    const listings: any[] = [];
    const auditLogs: any[] = [];

    const matches = (l: any, where: any) => {
      if (!where) return true;
      if (where.id?.not && l.id === where.id.not) return false;
      if (typeof where.id === 'string' && l.id !== where.id) return false;
      if (where.sellerId && l.sellerId !== where.sellerId) return false;
      if (where.section && l.section !== where.section) return false;
      if (where.categoryId && l.categoryId !== where.categoryId) return false;
      if (where.status?.in && !where.status.in.includes(l.status)) return false;
      if (typeof where.status === 'string' && l.status !== where.status)
        return false;
      if (where.contactLeakType?.not === null && !l.contactLeakType)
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
        updateMany: async ({ where, data }: any) => {
          const rows = listings.filter((l) => matches(l, where));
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

    // Clean listing with legit specs passes and is visible.
    const clean = await listingsService.create(
      sellerId,
      body(
        'مزرعة النخيل 3 غرف',
        'مزرعة واسعة 120 متر، موديل 2024، مسبح خاص وجلسات خارجية للعائلات',
      ),
    );
    expect(clean.status).toBe('active');
    expect(clean.contactCheck.flagged).toBe(false);
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(1);

    // Phone in description (Arabic-Indic digits): held, hidden.
    const leak = await listingsService.create(
      sellerId,
      body(
        'شاليه الغروب الجميل',
        'شاليه مطل على الوادي، للتواصل واتساب ٠٧٩١٢٣٤٥٦٧ في أي وقت',
      ),
    );
    expect(leak.status).toBe('pending_review');
    expect(leak.contactCheck.flagged).toBe(true);
    expect(leak.contactCheck.type).toBe('messaging_number');
    expect(leak.contactCheck.field).toBe('description');
    expect(leak.riskScore).toBe(75);
    expect(leak.reviewMessage).toContain('بيانات تواصل خارج المنصة');
    expect((await listingsService.browse({ section: 'farm' })).items).toHaveLength(1);

    // Email in title: held.
    const emailLeak = await listingsService.create(
      sellerId,
      body(
        'فيلا seller@example.com',
        'فيلا حديثة مع حديقة واسعة وموقف خاص ومدخل مستقل تماما',
      ),
    );
    expect(emailLeak.status).toBe('pending_review');
    expect(emailLeak.contactCheck.type).toBe('email');
    expect(emailLeak.contactCheck.field).toBe('title');

    // Banned seller still 403; non-admin cannot use the queue.
    await expect(
      listingsService.create(
        bannedId,
        body('عنوان جديد كليا', 'وصف طويل بما يكفي لتجاوز الحد الادنى المطلوب للنشر'),
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(adminService.contactLeakListings(sellerId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Admin queue shows pattern type + snippet.
    const queue = await adminService.contactLeakListings(adminId);
    expect(queue.map((q: any) => q.id).sort()).toEqual(
      [leak.id, emailLeak.id].sort(),
    );
    const queued = queue.find((q: any) => q.id === leak.id);
    expect(queued.contactLeakType).toBe('messaging_number');
    expect(queued.contactLeakSnippet).toContain('٠٧٩١٢٣٤٥٦٧');

    // Approve -> visible; exactly 1 audit; repeat rejected, still 1.
    const approved = await adminService.resolveContactLeakListing(
      adminId,
      leak.id,
      'approve',
    );
    expect(approved.status).toBe('active');
    expect(
      ((await listingsService.browse({ section: 'farm' })).items).some(
        (l: any) => l.id === leak.id,
      ),
    ).toBe(true);
    expect(auditLogs.filter((l) => l.entityId === leak.id)).toHaveLength(1);
    expect(auditLogs[0].action).toBe('listing.contact_leak.approve');
    await expect(
      adminService.resolveContactLeakListing(adminId, leak.id, 'approve'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auditLogs.filter((l) => l.entityId === leak.id)).toHaveLength(1);

    // Approved contact text does not re-hold on a later price change.
    const repriced = await listingsService.updatePrice(sellerId, leak.id, {
      price: 95,
    });
    expect(repriced.status).toBe('active');
    expect(repriced.contactCheck.flagged).toBe(false);

    // Reject the other -> stays hidden.
    const rejected = await adminService.resolveContactLeakListing(
      adminId,
      emailLeak.id,
      'reject',
    );
    expect(rejected.status).toBe('rejected');
    expect(
      ((await listingsService.browse({ section: 'farm' })).items).some(
        (l: any) => l.id === emailLeak.id,
      ),
    ).toBe(false);

    // Price edit re-evaluates stored text: legacy active listing with a
    // leak (seeded directly, as pre-T42 data) is held on price change.
    listings.push({
      id: 'legacy-1',
      sellerId,
      section: 'farm',
      categoryId: 'cat-farm',
      title: 'مزرعة قديمة',
      description: 'للتواصل المباشر 079 123 4567 خارج المنصة',
      price: 100,
      previousPrice: null,
      status: 'active',
      riskScore: 0,
      currency: 'JOD',
    });
    const edited = await listingsService.updatePrice(sellerId, 'legacy-1', {
      price: 90,
    });
    expect(edited.status).toBe('pending_review');
    expect(edited.contactCheck.flagged).toBe(true);
    expect(edited.reviewMessage).toContain('بيانات تواصل خارج المنصة');
    expect(
      ((await listingsService.browse({ section: 'farm' })).items).some(
        (l: any) => l.id === 'legacy-1',
      ),
    ).toBe(false);
  });

  it('rejects unauthenticated contact-leak admin endpoints with 401', async () => {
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
        .get('/admin/listings/contact-leaks')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/listings/l-1/contact-leak/resolve')
        .send({ decision: 'approve' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
