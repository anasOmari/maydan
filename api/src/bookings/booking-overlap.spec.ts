import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BOOKING_CONFLICT_MESSAGE_AR,
  datesOverlap,
} from './booking-overlap.policy.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';

/**
 * T48 double-booking prevention. In-memory Prisma mock honoring the
 * real where shape (status in, startDate lt, endDate gt, null dates
 * never match) and serializing $transaction callbacks through a mutex
 * to simulate the per-listing SELECT ... FOR UPDATE row lock. Real
 * PostgreSQL locking itself is only proven on staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const sellerId = '22222222-2222-2222-2222-222222222222';
  const listingId = '55555555-5555-5555-5555-555555555555';
  const customerA = '11111111-1111-1111-1111-111111111111';
  const customerB = '33333333-3333-3333-3333-333333333333';

  const state = {
    users: new Map<string, { isActive: boolean }>([
      [customerA, { isActive: true }],
      [customerB, { isActive: true }],
      [sellerId, { isActive: true }],
    ]),
    listing: {
      id: listingId,
      sellerId,
      section: 'farm',
      status: 'active',
      price: 150,
      seller: { isActive: true },
    },
    bookings: [] as Array<Record<string, any>>,
    lockCalls: 0,
  };

  let chain: Promise<unknown> = Promise.resolve();
  const txClient = {
    $queryRaw: async () => {
      state.lockCalls += 1;
      return [{ id: listingId }];
    },
    listing: {
      findUnique: async ({ where }: any) =>
        where.id === listingId ? state.listing : null,
    },
    booking: {
      findFirst: async ({ where }: any) =>
        state.bookings.find(
          (b) =>
            b.listingId === where.listingId &&
            where.status.in.includes(b.status) &&
            b.startDate !== null &&
            b.endDate !== null &&
            b.startDate < where.startDate.lt &&
            b.endDate > where.endDate.gt,
        ) ?? null,
      create: async ({ data }: any) => {
        const booking = {
          id: `b-${state.bookings.length + 1}`,
          createdAt: now,
          ...data,
        };
        state.bookings.push(booking);
        return booking;
      },
      // T49 lazy expiry inside create(): honor status + createdAt lt,
      // scoped by listingId or (T50) customerId.
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const b of state.bookings) {
          if (
            (where.listingId === undefined ||
              b.listingId === where.listingId) &&
            (where.customerId === undefined ||
              b.customerId === where.customerId) &&
            b.status === where.status &&
            b.createdAt instanceof Date &&
            b.createdAt < where.createdAt.lt
          ) {
            Object.assign(b, data);
            count += 1;
          }
        }
        return { count };
      },
      // T50 pending-cap count inside create(): customer + status +
      // createdAt gte cutoff.
      count: async ({ where }: any) =>
        state.bookings.filter(
          (b) =>
            b.customerId === where.customerId &&
            b.status === where.status &&
            b.createdAt instanceof Date &&
            b.createdAt >= where.createdAt.gte,
        ).length,
    },
  };

  const prismaMock = {
    user: {
      findUnique: async ({ where }: any) => state.users.get(where.id) ?? null,
    },
    // Serialize transactions like the listing row lock does in Postgres.
    $transaction: (fn: (tx: typeof txClient) => Promise<unknown>) => {
      const run = chain.then(() => fn(txClient));
      chain = run.catch(() => undefined);
      return run;
    },
  };

  const service = new BookingsService(prismaMock as unknown as PrismaService);
  const book = (
    customerId: string,
    start: string,
    end: string,
    extra: Record<string, unknown> = {},
  ) =>
    service.create(
      customerId,
      { listingId, startDate: start, endDate: end, guests: 4, quantity: 1, ...extra },
      now,
    );
  return { service, state, now, sellerId, listingId, customerA, customerB, book };
}

const D = (day: number) => `2027-02-${String(day).padStart(2, '0')}T12:00:00.000Z`;

describe('Double-booking prevention (T48)', () => {
  it('half-open overlap: 10->12 blocks 11->13, 9->11, 10->12, 10->11; allows 12->14 and 8->10', async () => {
    const h = makeHarness();
    const first = await h.book(h.customerA, D(10), D(12));
    expect(first.status).toBe('pending_payment');
    expect(first.totalAmount).toBe(150);

    for (const [start, end] of [
      [11, 13],
      [9, 11],
      [10, 12],
      [10, 11],
      [11, 12],
    ] as const) {
      await expect(h.book(h.customerB, D(start), D(end))).rejects.toBeInstanceOf(
        ConflictException,
      );
    }
    expect(h.state.bookings).toHaveLength(1);

    // Checkout day = next check-in, and ending on check-in day: allowed.
    const after = await h.book(h.customerB, D(12), D(14));
    const before = await h.book(h.customerB, D(8), D(10));
    expect(after.id).toBe('b-2');
    expect(before.id).toBe('b-3');
    expect(h.state.bookings).toHaveLength(3);
    expect(datesOverlap(new Date(D(10)), new Date(D(12)), new Date(D(12)), new Date(D(14)))).toBe(false);
    expect(datesOverlap(new Date(D(10)), new Date(D(12)), new Date(D(11)), new Date(D(13)))).toBe(true);
  });

  it('conflict is 409 with the Arabic message', async () => {
    const h = makeHarness();
    await h.book(h.customerA, D(10), D(12));
    const err = await h.book(h.customerB, D(11), D(13)).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.message).toBe(BOOKING_CONFLICT_MESSAGE_AR);
  });

  it('cancelled/refunded/completed free dates; pending/confirmed/in_progress/disputed block', async () => {
    for (const status of ['cancelled', 'refunded', 'completed']) {
      const h = makeHarness();
      h.state.bookings.push({
        id: 'old', listingId: h.listingId, customerId: h.customerA,
        status, startDate: new Date(D(10)), endDate: new Date(D(12)),
      });
      const created = await h.book(h.customerB, D(10), D(12));
      expect(created.status).toBe('pending_payment');
    }
    for (const status of ['pending_payment', 'confirmed', 'in_progress', 'disputed']) {
      const h = makeHarness();
      h.state.bookings.push({
        id: 'old', listingId: h.listingId, customerId: h.customerA,
        status, startDate: new Date(D(10)), endDate: new Date(D(12)),
      });
      await expect(h.book(h.customerB, D(10), D(12))).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(h.state.bookings).toHaveLength(1);
    }
  });

  it('two concurrent same-date requests: exactly one succeeds, one 409, one row, customer+listing locks taken per request', async () => {
    const h = makeHarness();
    const results = await Promise.allSettled([
      h.book(h.customerA, D(10), D(12)),
      h.book(h.customerB, D(10), D(12)),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(h.state.bookings).toHaveLength(1);
    // T50: each create locks the customer row, then the listing row.
    expect(h.state.lockCalls).toBe(4);
  });

  it('invalid dates/quantity/guests/listingId are 400 Arabic and create nothing', async () => {
    const h = makeHarness();
    const invalid: Array<Record<string, unknown>> = [
      { listingId: h.listingId, startDate: D(10) }, // missing end
      { listingId: h.listingId, endDate: D(12) }, // missing start
      { listingId: h.listingId, startDate: D(12), endDate: D(10) }, // inverted
      { listingId: h.listingId, startDate: D(10), endDate: D(10) }, // zero length
      { listingId: h.listingId, startDate: 'not-a-date', endDate: D(12) },
      { listingId: h.listingId, startDate: 123, endDate: D(12) },
      { listingId: h.listingId, startDate: ['2027-02-10'], endDate: D(12) },
      { listingId: h.listingId, startDate: '2026-12-20T12:00:00.000Z', endDate: '2026-12-22T12:00:00.000Z' }, // past
      { listingId: h.listingId, startDate: D(10), endDate: '2028-03-01T12:00:00.000Z' }, // >365 days
      { listingId: h.listingId, startDate: D(10), endDate: D(12), quantity: 0 },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), quantity: -2 },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), quantity: 1.5 },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), quantity: '2' },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), quantity: 101 },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), guests: 0 },
      { listingId: h.listingId, startDate: D(10), endDate: D(12), guests: 101 },
      { listingId: h.listingId, startDate: '2027-02-30T12:00:00.000Z', endDate: D(12) }, // impossible date
      { listingId: h.listingId, startDate: '02/10/2027', endDate: D(12) }, // non-ISO
      { listingId: h.listingId, startDate: 'Feb 10 2027', endDate: D(12) }, // non-ISO
      { listingId: 'not-a-uuid', startDate: D(10), endDate: D(12) },
      { startDate: D(10), endDate: D(12) }, // missing listingId
    ];
    for (const body of invalid) {
      const err = await h.service.create(h.customerA, body, h.now).catch((e) => e);
      expect(err).toBeInstanceOf(BadRequestException);
      expect(err.getStatus()).toBe(400);
    }
    expect(h.state.bookings).toHaveLength(0);
    expect(h.state.lockCalls).toBe(0);
  });

  it('dateless market booking still works, quantity pricing unchanged, and does not block dates', async () => {
    const h = makeHarness();
    const order = await h.service.create(
      h.customerA,
      { listingId: h.listingId, quantity: 3 },
      h.now,
    );
    expect(order.startDate).toBeNull();
    expect(order.endDate).toBeNull();
    expect(order.guests).toBeNull();
    expect(order.quantity).toBe(3);
    expect(order.totalAmount).toBe(450); // 150 x 3, unchanged
    const dated = await h.book(h.customerB, D(10), D(12), { quantity: 2 });
    expect(dated.totalAmount).toBe(300); // 150 x 2, unchanged
    expect(h.state.bookings).toHaveLength(2);
  });

  it('own listing, held listing, banned seller and banned customer stay rejected', async () => {
    const h = makeHarness();
    await expect(h.book(h.sellerId, D(10), D(12))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    h.state.listing.status = 'pending_review';
    await expect(h.book(h.customerA, D(10), D(12))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    h.state.listing.status = 'active';
    h.state.listing.seller.isActive = false;
    await expect(h.book(h.customerA, D(10), D(12))).rejects.toBeInstanceOf(
      BadRequestException,
    );
    h.state.listing.seller.isActive = true;
    h.state.users.set(h.customerA, { isActive: false });
    await expect(h.book(h.customerA, D(10), D(12))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(h.state.bookings).toHaveLength(0);
  });

  it('rejects unauthenticated create with 401', async () => {
    const mod = await Test.createTestingModule({
      controllers: [BookingsController],
      providers: [
        BookingsService,
        AuthGuard,
        TokenService,
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();
    const app: INestApplication = mod.createNestApplication();
    await app.init();
    try {
      await request(app.getHttpServer()).post('/bookings').expect(401);
    } finally {
      await app.close();
    }
  });
});
