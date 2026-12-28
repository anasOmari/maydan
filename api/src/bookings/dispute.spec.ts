import {
  BadRequestException,
  ConflictException,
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
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';

describe('Paid Booking Disputes & Admin Resolution (T37)', () => {
  it('resolves two 180 JOD farm/market bookings (refund 180/0 and release 0/180), freezes completion, enforces idempotency & audit log, and enforces 403', async () => {
    const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
    const customerId = '11111111-1111-1111-1111-111111111111';
    const providerId = '22222222-2222-2222-2222-222222222222';
    const strangerId = '33333333-3333-3333-3333-333333333333';

    const bookings: Record<string, any> = {
      'b-farm-1': {
        id: 'b-farm-1',
        customerId,
        delegateId: null,
        status: 'confirmed',
        currency: 'JOD',
        totalAmount: 193.55,
        updatedAt: new Date(),
        customer: { id: customerId, phone: '+962790000002', fullName: 'عميل' },
        listing: {
          id: 'l-1',
          sellerId: providerId,
          section: 'farm',
          title: 'مزرعة عجلون',
          seller: { id: providerId, phone: '+962790000001', fullName: 'مزود' },
        },
        payments: [
          { id: 'p-1', amount: 193.55, escrowAmount: 180, status: 'held_in_escrow' },
        ],
      },
      'b-market-2': {
        id: 'b-market-2',
        customerId,
        delegateId: null,
        status: 'confirmed',
        currency: 'JOD',
        totalAmount: 193.55,
        updatedAt: new Date(),
        customer: { id: customerId, phone: '+962790000002', fullName: 'عميل' },
        listing: {
          id: 'l-2',
          sellerId: providerId,
          section: 'market',
          title: 'منتج سوق محلي',
          seller: { id: providerId, phone: '+962790000001', fullName: 'تاجر' },
        },
        payments: [
          { id: 'p-2', amount: 193.55, escrowAmount: 180, status: 'held_in_escrow' },
        ],
      },
      'b-cancelled': {
        id: 'b-cancelled',
        customerId,
        status: 'cancelled',
        currency: 'JOD',
        listing: { id: 'l-3', sellerId: providerId, section: 'farm' },
        payments: [],
      },
      'b-completed': {
        id: 'b-completed',
        customerId,
        status: 'completed',
        currency: 'JOD',
        listing: { id: 'l-4', sellerId: providerId, section: 'market' },
        payments: [],
      },
    };

    const refunds: Array<Record<string, unknown>> = [];
    const payouts: Array<Record<string, unknown>> = [];
    const auditLogs: Array<Record<string, unknown>> = [];

    const prismaMock = {
      // CI fix: later tasks wrapped writes in $transaction with advisory
      // locks; run the callback against this same mock.
      $transaction: async (fn: any) => fn(prismaMock),
      $queryRaw: async () => [],
      userRole: {
        findFirst: async ({ where }: any) =>
          where.userId === adminId ? { userId: adminId, role: { code: 'admin' } } : null,
      },
      // T62: completion re-reads the actor inside the transaction.
      user: {
        findUnique: async ({ where }: any) => ({
          id: where.id,
          isActive: true,
          deletedAt: null,
        }),
      },
      booking: {
        findUnique: async ({ where }: any) => bookings[where.id] ?? null,
        findMany: async ({ where }: any) =>
          Object.values(bookings).filter((b) => b.status === where.status),
        update: async ({ where, data }: any) => {
          Object.assign(bookings[where.id], data);
          return bookings[where.id];
        },
        // T62: atomic status claim via conditional updateMany.
        updateMany: async ({ where, data }: any) => {
          const row = bookings[where.id];
          if (!row || (where.status !== undefined && row.status !== where.status)) {
            return { count: 0 };
          }
          Object.assign(row, data);
          return { count: 1 };
        },
      },
      payment: {
        update: async ({ where, data }: any) => {
          for (const b of Object.values(bookings)) {
            const found = b.payments.find((p: any) => p.id === where.id);
            if (found) {
              found.status = data.status;
              return found;
            }
          }
          return null;
        },
        // T62: escrow release claims each held payment conditionally.
        updateMany: async ({ where, data }: any) => {
          for (const b of Object.values(bookings)) {
            const found = b.payments.find((p: any) => p.id === where.id);
            if (found) {
              if (where.status && found.status !== where.status) {
                return { count: 0 };
              }
              Object.assign(found, data);
              return { count: 1 };
            }
          }
          return { count: 0 };
        },
      },
      refund: {
        create: async ({ data }: any) => {
          refunds.push(data);
          return { id: `ref-${refunds.length}`, ...data };
        },
      },
      payout: {
        create: async ({ data }: any) => {
          payouts.push(data);
          return { id: `pay-${payouts.length}`, ...data };
        },
      },
      adminAuditLog: {
        create: async ({ data }: any) => {
          const row = { id: `log-${auditLogs.length + 1}`, createdAt: new Date(), ...data };
          auditLogs.push(row);
          return row;
        },
        findMany: async ({ where }: any) =>
          auditLogs.filter(
            (l) =>
              l.entity === where.entity &&
              l.action === where.action &&
              where.entityId.in.includes(l.entityId),
          ),
      },
    };

    const bookingsService = new BookingsService(prismaMock as unknown as PrismaService);
    const adminService = new AdminService(prismaMock as unknown as PrismaService);

    // 403: non-party cannot open dispute; non-admin cannot list/resolve
    await expect(
      bookingsService.openDispute(strangerId, 'b-farm-1', { reason: 'محاولة غير مصرح بها' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(adminService.openDisputes(customerId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      adminService.resolveDispute(customerId, 'b-farm-1', 'refund_customer'),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Cancelled / completed bookings cannot open disputes
    await expect(
      bookingsService.openDispute(customerId, 'b-cancelled', { reason: 'مشكلة بعد الإلغاء' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      bookingsService.openDispute(customerId, 'b-completed', { reason: 'مشكلة بعد الإكمال' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Booking 1 (180 JOD escrow): customer opens dispute
    const d1 = await bookingsService.openDispute(customerId, 'b-farm-1', {
      reason: 'المزرعة غير مطابقة للوصف',
    });
    expect(d1.status).toBe('disputed');

    // Opening a 2nd dispute on the same booking is rejected
    await expect(
      bookingsService.openDispute(providerId, 'b-farm-1', { reason: 'نزاع ثاني مكرر' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Completing a booking with an open dispute is frozen/rejected
    // (T62: disputed completion is Arabic 409 Conflict, not 400).
    await expect(
      bookingsService.complete(customerId, 'b-farm-1'),
    ).rejects.toBeInstanceOf(ConflictException);

    // Admin resolves Booking 1 -> refund_customer (Refund 180, Payout 0)
    const r1 = await adminService.resolveDispute(adminId, 'b-farm-1', 'refund_customer');
    expect(r1.refundAmount).toBe(180);
    expect(r1.providerReleasedAmount).toBe(0);
    expect(r1.refundAmount + r1.providerReleasedAmount).toBe(180);
    expect(r1.status).toBe('refunded');

    // Repeat resolve rejected with 0 duplicate ledger rows
    await expect(
      adminService.resolveDispute(adminId, 'b-farm-1', 'refund_customer'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(refunds).toHaveLength(1);
    expect(payouts).toHaveLength(0);

    // Booking 2 (180 JOD escrow): provider opens dispute, admin resolves -> release_provider (Refund 0, Payout 180)
    await bookingsService.openDispute(providerId, 'b-market-2', {
      reason: 'المنتج سُلّم بالكامل والعميل لم يؤكد',
    });
    const r2 = await adminService.resolveDispute(adminId, 'b-market-2', 'release_provider');
    expect(r2.refundAmount).toBe(0);
    expect(r2.providerReleasedAmount).toBe(180);
    expect(r2.refundAmount + r2.providerReleasedAmount).toBe(180);
    expect(r2.status).toBe('completed');

    // Repeat resolve rejected with 0 duplicate ledger rows
    await expect(
      adminService.resolveDispute(adminId, 'b-market-2', 'release_provider'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(refunds).toEqual([
      { bookingId: 'b-farm-1', amount: 180, reason: 'dispute_resolved_refund' },
    ]);
    expect(payouts).toEqual([
      {
        userId: providerId,
        bookingId: 'b-market-2',
        amount: 180,
        kind: 'dispute_release',
        status: 'pending',
      },
    ]);

    // Audit log holds both resolution decisions
    const resolvedLogs = auditLogs.filter((l) => l.action === 'dispute.resolved');
    expect(resolvedLogs).toHaveLength(2);
  });

  it('rejects unauthenticated requests with 401 on dispute endpoints', async () => {
    const mod = await Test.createTestingModule({
      controllers: [BookingsController, AdminController],
      providers: [
        BookingsService,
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
        .post('/bookings/b-farm-1/dispute')
        .send({ reason: 'مشكلة بالخدمة' })
        .expect(401);
      await request(app.getHttpServer())
        .get('/admin/disputes/open')
        .expect(401);
      await request(app.getHttpServer())
        .post('/admin/disputes/b-farm-1/resolve')
        .send({ decision: 'refund_customer' })
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
