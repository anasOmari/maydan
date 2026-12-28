import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { AdminService } from '../admin/admin.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BOOKING_EXPIRED_MESSAGE_AR,
  isStalePending,
  PENDING_PAYMENT_TTL_MINUTES,
  stalePendingWhere,
} from './booking-expiry.policy.js';
import { BookingsService } from './bookings.service.js';

/**
 * T49 stale pending_payment expiry. In-memory Prisma mock honoring the
 * real where shapes (status equality/in, createdAt lt/gte, overlap
 * startDate lt + endDate gt, null dates never match) and serializing
 * $transaction callbacks to simulate row-level atomicity of the
 * conditional updates. Real PostgreSQL behavior is only proven on
 * staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const adminId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const sellerId = '22222222-2222-2222-2222-222222222222';
  const listingId = '55555555-5555-5555-5555-555555555555';
  const customerA = '11111111-1111-1111-1111-111111111111';
  const customerB = '33333333-3333-3333-3333-333333333333';
  const listing = {
    id: listingId,
    sellerId,
    section: 'farm',
    status: 'active',
    price: 150,
    seller: { isActive: true },
  };

  const state = {
    bookings: [] as Array<Record<string, any>>,
    payments: [] as Array<Record<string, any>>,
    refunds: [] as Array<Record<string, any>>,
    payouts: [] as Array<Record<string, any>>,
    auditLogs: [] as Array<Record<string, any>>,
  };

  const matches = (b: Record<string, any>, where: any): boolean => {
    if (where.id !== undefined && b.id !== where.id) return false;
    if (where.listingId !== undefined && b.listingId !== where.listingId)
      return false;
    if (where.customerId !== undefined && b.customerId !== where.customerId)
      return false;
    if (where.status !== undefined) {
      const ok =
        typeof where.status === 'string'
          ? b.status === where.status
          : where.status.in.includes(b.status);
      if (!ok) return false;
    }
    if (where.createdAt?.lt !== undefined) {
      if (!(b.createdAt instanceof Date) || !(b.createdAt < where.createdAt.lt))
        return false;
    }
    if (where.createdAt?.gte !== undefined) {
      if (
        !(b.createdAt instanceof Date) ||
        !(b.createdAt >= where.createdAt.gte)
      )
        return false;
    }
    if (where.startDate?.lt !== undefined) {
      if (b.startDate === null || !(b.startDate < where.startDate.lt))
        return false;
    }
    if (where.endDate?.gt !== undefined) {
      if (b.endDate === null || !(b.endDate > where.endDate.gt)) return false;
    }
    return true;
  };

  const bookingClient = {
    findUnique: async ({ where, include }: any) => {
      const b = state.bookings.find((x) => x.id === where.id) ?? null;
      if (!b) return null;
      return include?.listing ? { ...b, listing } : b;
    },
    findFirst: async ({ where }: any) =>
      state.bookings.find((b) => matches(b, where)) ?? null,
    findMany: async ({ where }: any) =>
      state.bookings.filter((b) => matches(b, where)),
    // T50 pending-cap count inside create(): same where matching.
    count: async ({ where }: any) =>
      state.bookings.filter((b) => matches(b, where)).length,
    create: async ({ data }: any) => {
      const booking = {
        id: `b-${state.bookings.length + 1}`,
        createdAt: now,
        ...data,
      };
      state.bookings.push(booking);
      return booking;
    },
    update: async ({ where, data }: any) => {
      const b = state.bookings.find((x) => x.id === where.id);
      if (b) Object.assign(b, data);
      return b;
    },
    updateMany: async ({ where, data }: any) => {
      let count = 0;
      for (const b of state.bookings) {
        if (matches(b, where)) {
          Object.assign(b, data);
          count += 1;
        }
      }
      return { count };
    },
  };

  let chain: Promise<unknown> = Promise.resolve();
  const txClient = {
    $queryRaw: async () => [{ id: listingId }],
    listing: {
      findUnique: async ({ where }: any) =>
        where.id === listingId ? listing : null,
    },
    booking: bookingClient,
    payment: {
      create: async ({ data }: any) => {
        const payment = { id: `pay-${state.payments.length + 1}`, ...data };
        state.payments.push(payment);
        return payment;
      },
    },
    adminAuditLog: {
      create: async ({ data }: any) => {
        state.auditLogs.push(data);
        return { id: `audit-${state.auditLogs.length}`, ...data };
      },
    },
  };

  const prismaMock = {
    user: { findUnique: async () => ({ isActive: true }) },
    userRole: {
      findFirst: async ({ where }: any) =>
        where.userId === adminId
          ? { userId: adminId, role: { code: 'admin' } }
          : null,
    },
    commissionRate: { findUnique: async () => ({ percent: 10 }) },
    // T55: commission by actually-paid plan; no subscription = basic.
    subscription: { findMany: async () => [] },
    booking: bookingClient,
    payment: txClient.payment,
    refund: {
      create: async ({ data }: any) => {
        state.refunds.push(data);
        return data;
      },
    },
    payout: {
      create: async ({ data }: any) => {
        state.payouts.push(data);
        return data;
      },
    },
    adminAuditLog: txClient.adminAuditLog,
    $transaction: (fn: (tx: typeof txClient) => Promise<unknown>) => {
      const run = chain.then(() => fn(txClient));
      chain = run.catch(() => undefined);
      return run;
    },
  };

  const prisma = prismaMock as unknown as PrismaService;
  const bookings = new BookingsService(prisma);
  const payments = new PaymentsService(prisma);
  const admin = new AdminService(prisma);

  const seed = (over: Record<string, any>) => {
    const b = {
      id: `seed-${state.bookings.length + 1}`,
      listingId,
      customerId: customerA,
      status: 'pending_payment',
      startDate: new Date('2027-02-10T12:00:00.000Z'),
      endDate: new Date('2027-02-12T12:00:00.000Z'),
      quantity: 1,
      totalAmount: 150,
      currency: 'JOD',
      createdAt: now,
      payments: [],
      listing,
      ...over,
    };
    state.bookings.push(b);
    return b;
  };
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const bookSameDates = (customerId: string) =>
    bookings.create(
      customerId,
      {
        listingId,
        startDate: '2027-02-10T12:00:00.000Z',
        endDate: '2027-02-12T12:00:00.000Z',
        guests: 4,
        quantity: 1,
      },
      now,
    );

  return {
    now,
    adminId,
    sellerId,
    listingId,
    customerA,
    customerB,
    state,
    bookings,
    payments,
    admin,
    seed,
    minutesAgo,
    bookSameDates,
  };
}

describe('Stale pending_payment expiry (T49)', () => {
  it('policy: TTL is 30m, boundary age == TTL payable, scope cannot override predicates', () => {
    const h = makeHarness();
    expect(PENDING_PAYMENT_TTL_MINUTES).toBe(30);
    expect(isStalePending('pending_payment', h.minutesAgo(31), h.now)).toBe(true);
    expect(isStalePending('pending_payment', h.minutesAgo(30), h.now)).toBe(false);
    expect(isStalePending('pending_payment', h.minutesAgo(10), h.now)).toBe(false);
    for (const status of ['confirmed', 'in_progress', 'disputed', 'completed', 'cancelled', 'refunded']) {
      expect(isStalePending(status, h.minutesAgo(600), h.now)).toBe(false);
    }
    const where = stalePendingWhere(h.now, {
      status: 'confirmed',
      createdAt: { gte: h.now },
      listingId: h.listingId,
    } as any);
    expect(where.status).toBe('pending_payment');
    expect(where.createdAt.lt.getTime()).toBe(h.minutesAgo(30).getTime());
    expect((where as any).listingId).toBe(h.listingId);
  });

  it('stale pending (31m) expires on create, dates freed, rebook same dates succeeds at 150', async () => {
    const h = makeHarness();
    const stale = h.seed({ createdAt: h.minutesAgo(31) });
    const created = await h.bookSameDates(h.customerB);
    expect(stale.status).toBe('cancelled');
    expect(created.status).toBe('pending_payment');
    expect(created.totalAmount).toBe(150);
    expect(h.state.bookings).toHaveLength(2);
  });

  it('fresh pending (10m) and boundary pending (exactly 30m) still block with 409', async () => {
    for (const age of [10, 30]) {
      const h = makeHarness();
      const pending = h.seed({ createdAt: h.minutesAgo(age) });
      await expect(h.bookSameDates(h.customerB)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(pending.status).toBe('pending_payment');
      expect(h.state.bookings).toHaveLength(1);
    }
  });

  it('sweep expires only stale pending; old confirmed/in_progress/disputed/completed/refunded untouched; repeat is no-op with no ledger rows', async () => {
    const h = makeHarness();
    const stale = h.seed({ createdAt: h.minutesAgo(120) });
    const others = ['confirmed', 'in_progress', 'disputed', 'completed', 'refunded'].map(
      (status) => h.seed({ status, createdAt: h.minutesAgo(120) }),
    );
    const fresh = h.seed({ createdAt: h.minutesAgo(5) });

    expect(await h.bookings.expireStalePendingBookings(h.now)).toBe(1);
    expect(stale.status).toBe('cancelled');
    expect(others.map((b) => b.status)).toEqual([
      'confirmed',
      'in_progress',
      'disputed',
      'completed',
      'refunded',
    ]);
    expect(fresh.status).toBe('pending_payment');

    expect(await h.bookings.expireStalePendingBookings(h.now)).toBe(0);
    expect(h.state.payments).toHaveLength(0);
    expect(h.state.refunds).toHaveLength(0);
    expect(h.state.payouts).toHaveLength(0);
  });

  it('mine() lazily expires the owner stale booking and shows cancelled', async () => {
    const h = makeHarness();
    const stale = h.seed({ createdAt: h.minutesAgo(45) });
    const otherStale = h.seed({
      customerId: h.customerB,
      createdAt: h.minutesAgo(45),
    });
    const mine = await h.bookings.mine(h.customerA, h.now);
    expect(mine).toHaveLength(1);
    expect(mine[0].status).toBe('cancelled');
    expect(stale.status).toBe('cancelled');
    // Scoped to the owner: the other customer's row waits for its own path.
    expect(otherStale.status).toBe('pending_payment');
  });

  it('late payment on stale pending is refused in Arabic, booking cancelled, zero payment rows', async () => {
    const h = makeHarness();
    const stale = h.seed({ createdAt: h.minutesAgo(31) });
    const err = await h.payments
      .payBooking(h.customerA, stale.id, h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(BOOKING_EXPIRED_MESSAGE_AR);
    expect(stale.status).toBe('cancelled');
    expect(h.state.payments).toHaveLength(0);
  });

  it('fresh payment confirms with real numbers: 150 total, 10% commission = 15, seller net 135, one payment row; repeat pay rejected, still one row', async () => {
    const h = makeHarness();
    const fresh = h.seed({ createdAt: h.minutesAgo(10) });
    const result = await h.payments.payBooking(h.customerA, fresh.id, h.now);
    expect(fresh.status).toBe('confirmed');
    expect(result.commissionPercent).toBe(10);
    expect(result.commissionAmount).toBe(15);
    expect(result.sellerNetAmount).toBe(135);
    expect(result.payment.amount).toBe(150);
    expect(result.payment.escrowAmount).toBe(135);
    expect(h.state.payments).toHaveLength(1);

    await expect(
      h.payments.payBooking(h.customerA, fresh.id, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.state.payments).toHaveLength(1);
    // And expiry can never kill the confirmed booking afterwards.
    expect(
      await h.bookings.expireStalePendingBookings(
        new Date(h.now.getTime() + 3_600_000),
      ),
    ).toBe(0);
    expect(fresh.status).toBe('confirmed');
  });

  it('pay vs expiry race: exactly one wins, never confirmed-without-payment or paid-and-cancelled', async () => {
    const h = makeHarness();
    const booking = h.seed({ createdAt: h.minutesAgo(29) });
    const later = new Date(h.now.getTime() + 2 * 60_000); // age 31m
    const [payResult, expiredCount] = await Promise.allSettled([
      h.payments.payBooking(h.customerA, booking.id, h.now),
      h.bookings.expireStalePendingBookings(later),
    ]).then((r) => [
      r[0],
      r[1].status === 'fulfilled' ? (r[1] as PromiseFulfilledResult<number>).value : -1,
    ] as const);
    if (booking.status === 'confirmed') {
      expect(payResult.status).toBe('fulfilled');
      expect(expiredCount).toBe(0);
      expect(h.state.payments).toHaveLength(1);
    } else {
      expect(booking.status).toBe('cancelled');
      expect(payResult.status).toBe('rejected');
      expect(expiredCount).toBe(1);
      expect(h.state.payments).toHaveLength(0);
    }
  });

  it('cancel/cancel-preview on stale pending: Arabic expired message, cancelled, no refund/payout rows', async () => {
    const h = makeHarness();
    const stale = h.seed({ createdAt: h.minutesAgo(90) });
    const err = await h.bookings
      .cancelPreview(h.customerA, stale.id, h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.message).toBe(BOOKING_EXPIRED_MESSAGE_AR);
    expect(stale.status).toBe('cancelled');
    expect(h.state.refunds).toHaveLength(0);
    expect(h.state.payouts).toHaveLength(0);
  });

  it('admin sweep: non-admin 403; admin expires 2 stale, audits count, repeat expires 0', async () => {
    const h = makeHarness();
    h.seed({ createdAt: h.minutesAgo(60) });
    h.seed({ customerId: h.customerB, createdAt: h.minutesAgo(60) });
    h.seed({ status: 'confirmed', createdAt: h.minutesAgo(60) });

    await expect(
      h.admin.expireStalePendingBookings(h.customerA, h.now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      h.state.bookings.filter((b) => b.status === 'pending_payment'),
    ).toHaveLength(2);

    const result = await h.admin.expireStalePendingBookings(h.adminId, h.now);
    expect(result.expiredCount).toBe(2);
    expect(h.state.auditLogs).toHaveLength(1);
    expect(h.state.auditLogs[0].action).toBe('booking.expire_stale_pending');
    expect(h.state.auditLogs[0].details.expiredCount).toBe(2);

    const again = await h.admin.expireStalePendingBookings(h.adminId, h.now);
    expect(again.expiredCount).toBe(0);
  });
});
