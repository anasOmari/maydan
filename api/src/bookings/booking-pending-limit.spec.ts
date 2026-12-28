import { HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  activePendingWhere,
  isAtPendingLimit,
  MAX_ACTIVE_PENDING_BOOKINGS,
  PENDING_LIMIT_MESSAGE_AR,
} from './booking-pending-limit.policy.js';
import { BookingsService } from './bookings.service.js';

/**
 * T50 cap on fresh pending_payment bookings per customer. In-memory
 * Prisma mock honoring the real where shapes (customerId, status,
 * createdAt lt/gte, overlap startDate lt + endDate gt) and serializing
 * $transaction callbacks to simulate the customer+listing row locks.
 * Real PostgreSQL locking is only proven on staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const sellerId = '22222222-2222-2222-2222-222222222222';
  const customerA = '11111111-1111-1111-1111-111111111111';
  const customerB = '33333333-3333-3333-3333-333333333333';
  const listingIds = [1, 2, 3, 4, 5].map(
    (n) => `55555555-5555-5555-5555-55555555555${n}`,
  );
  const listings = new Map(
    listingIds.map((id) => [
      id,
      {
        id,
        sellerId,
        section: 'farm',
        status: 'active',
        price: 150,
        seller: { isActive: true },
      },
    ]),
  );

  const state = {
    bookings: [] as Array<Record<string, any>>,
    lockCalls: 0,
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
    findUnique: async ({ where }: any) => {
      const b = state.bookings.find((x) => x.id === where.id) ?? null;
      return b
        ? { ...b, payments: [], listing: listings.get(b.listingId) }
        : null;
    },
    findFirst: async ({ where }: any) =>
      state.bookings.find((b) => matches(b, where)) ?? null,
    count: async ({ where }: any) =>
      state.bookings.filter((b) => matches(b, where)).length,
    create: async ({ data }: any) => {
      const booking = {
        id: `b-${state.bookings.length + 1}`,
        createdAt: now,
        currency: 'JOD',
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
    $queryRaw: async () => {
      state.lockCalls += 1;
      return [{ id: listingIds[0] }];
    },
    listing: {
      findUnique: async ({ where }: any) => listings.get(where.id) ?? null,
    },
    booking: bookingClient,
  };

  const prismaMock = {
    user: { findUnique: async () => ({ isActive: true }) },
    booking: bookingClient,
    refund: { create: async ({ data }: any) => data },
    payout: { create: async ({ data }: any) => data },
    payment: { update: async ({ data }: any) => data },
    // Serialize transactions like the customer row lock does in Postgres.
    $transaction: (fn: (tx: typeof txClient) => Promise<unknown>) => {
      const run = chain.then(() => fn(txClient));
      chain = run.catch(() => undefined);
      return run;
    },
  };

  const bookings = new BookingsService(
    prismaMock as unknown as PrismaService,
  );
  const minutesAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  const seed = (over: Record<string, any>) => {
    const b = {
      id: `seed-${state.bookings.length + 1}`,
      listingId: listingIds[0],
      customerId: customerA,
      status: 'pending_payment',
      startDate: new Date('2027-02-10T12:00:00.000Z'),
      endDate: new Date('2027-02-12T12:00:00.000Z'),
      quantity: 1,
      totalAmount: 150,
      currency: 'JOD',
      createdAt: now,
      ...over,
    };
    state.bookings.push(b);
    return b;
  };
  // Distinct listing + distinct dates per call, so only the cap can refuse.
  const book = (customerId: string, n: number) =>
    bookings.create(
      customerId,
      {
        listingId: listingIds[n % listingIds.length],
        startDate: `2027-03-${String(1 + n * 3).padStart(2, '0')}T12:00:00.000Z`,
        endDate: `2027-03-${String(3 + n * 3).padStart(2, '0')}T12:00:00.000Z`,
        guests: 4,
        quantity: 1,
      },
      now,
    );

  return {
    now,
    customerA,
    customerB,
    listingIds,
    state,
    bookings,
    minutesAgo,
    seed,
    book,
  };
}

describe('Pending-payment cap per customer (T50)', () => {
  it('policy: cap is 3, boundary age == TTL counts, stale does not', () => {
    const h = makeHarness();
    expect(MAX_ACTIVE_PENDING_BOOKINGS).toBe(3);
    expect(isAtPendingLimit(2)).toBe(false);
    expect(isAtPendingLimit(3)).toBe(true);
    const where = activePendingWhere(h.customerA, h.now);
    expect(where.customerId).toBe(h.customerA);
    expect(where.status).toBe('pending_payment');
    // Cutoff = now - 30m (T49 TTL): exactly-30m-old still counts.
    expect(where.createdAt.gte.getTime()).toBe(h.minutesAgo(30).getTime());
  });

  it('creates up to the cap succeed at 150 each; the 4th is refused 429 Arabic and writes nothing', async () => {
    const h = makeHarness();
    for (const n of [0, 1, 2]) {
      const created = await h.book(h.customerA, n);
      expect(created.status).toBe('pending_payment');
      expect(created.totalAmount).toBe(150);
    }
    expect(h.state.bookings).toHaveLength(3);

    const err = await h.book(h.customerA, 3).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.message).toBe(PENDING_LIMIT_MESSAGE_AR);
    expect(h.state.bookings).toHaveLength(3);
  });

  it('a second customer is unaffected by the first customer cap', async () => {
    const h = makeHarness();
    for (const n of [0, 1, 2]) await h.book(h.customerA, n);
    await expect(h.book(h.customerA, 3)).rejects.toBeInstanceOf(HttpException);

    const created = await h.book(h.customerB, 3);
    expect(created.status).toBe('pending_payment');
    expect(h.state.bookings).toHaveLength(4);
  });

  it('stale pendings do not count: 3 stale (31m) on other listings, new booking still succeeds', async () => {
    const h = makeHarness();
    const stale = [0, 1, 2].map((n) =>
      h.seed({ listingId: h.listingIds[n], createdAt: h.minutesAgo(31) }),
    );
    const created = await h.book(h.customerA, 3);
    expect(created.status).toBe('pending_payment');
    // Not expired here: create() deliberately does no customer-wide
    // expiry update (cross-listing deadlock risk); the count's cutoff
    // predicate alone excludes them, T49 paths cancel them later.
    expect(stale.map((b) => b.status)).toEqual([
      'pending_payment',
      'pending_payment',
      'pending_payment',
    ]);
    expect(h.state.bookings).toHaveLength(4);
  });

  it('boundary pendings (exactly 30m) still count toward the cap', async () => {
    const h = makeHarness();
    for (const n of [0, 1, 2]) {
      h.seed({ listingId: h.listingIds[n], createdAt: h.minutesAgo(30) });
    }
    const err = await h.book(h.customerA, 3).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(h.state.bookings).toHaveLength(3);
  });

  it('cancelling a pending frees a slot', async () => {
    const h = makeHarness();
    const created = [];
    for (const n of [0, 1, 2]) created.push(await h.book(h.customerA, n));
    await expect(h.book(h.customerA, 3)).rejects.toBeInstanceOf(HttpException);

    const cancelled = await h.bookings.cancel(
      h.customerA,
      created[0].id,
      {},
      h.now,
    );
    expect(cancelled.status).toBe('cancelled');

    const after = await h.book(h.customerA, 3);
    expect(after.status).toBe('pending_payment');
    expect(
      h.state.bookings.filter((b) => b.status === 'pending_payment'),
    ).toHaveLength(3);
  });

  it('confirmed/cancelled/completed/disputed/refunded never count', async () => {
    const h = makeHarness();
    for (const status of [
      'confirmed',
      'cancelled',
      'completed',
      'disputed',
      'refunded',
    ]) {
      h.seed({ status, createdAt: h.minutesAgo(5) });
    }
    for (const n of [0, 1, 2]) {
      const created = await h.book(h.customerA, n);
      expect(created.status).toBe('pending_payment');
    }
    await expect(h.book(h.customerA, 3)).rejects.toBeInstanceOf(HttpException);
    expect(h.state.bookings).toHaveLength(8);
  });

  it('two concurrent creates at the cap edge: exactly one succeeds, one 429, 3 pendings total', async () => {
    const h = makeHarness();
    for (const n of [0, 1]) await h.book(h.customerA, n);

    const results = await Promise.allSettled([
      h.book(h.customerA, 2),
      h.book(h.customerA, 3),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason;
    expect(reason).toBeInstanceOf(HttpException);
    expect(reason.getStatus()).toBe(429);
    expect(
      h.state.bookings.filter((b) => b.status === 'pending_payment'),
    ).toHaveLength(3);
  });
});
