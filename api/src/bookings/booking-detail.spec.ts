import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR } from './booking-detail.policy.js';
import { BookingsService } from './bookings.service.js';

/**
 * T88 booking detail. In-memory Prisma mock; participant rows
 * carry phones and payments carry gateway refs to prove neither
 * leaks. Booking 2 is a stale pending_payment (created >30min
 * before `now`) so the lazy expiry path is exercised; the mock
 * interprets the conditional expiry updateMany like Postgres.
 */
function makeHarness() {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const now = new Date('2027-01-01T12:00:00.000Z');
  const customer = id(101);
  const seller = id(102);
  const delegate = id(103);
  const stranger = id(104);
  const banned = id(105);
  const deleted = id(106);
  const users = new Map<string, any>([
    [customer, { id: customer, fullName: 'عميل', phone: '+962790000001', isActive: true, deletedAt: null }],
    [seller, { id: seller, fullName: 'بائع', phone: '+962790000002', isActive: true, deletedAt: null }],
    [delegate, { id: delegate, fullName: 'مندوب', phone: '+962790000003', isActive: true, deletedAt: null }],
    [stranger, { id: stranger, fullName: 'غريب', phone: '+962790000004', isActive: true, deletedAt: null }],
    [banned, { id: banned, fullName: 'محظور', isActive: false, deletedAt: null }],
    [deleted, { id: deleted, fullName: 'محذوف', isActive: false, deletedAt: now }],
  ]);
  const booking = (n: number, over: any = {}) => ({
    id: id(n),
    customerId: customer,
    listingId: id(500),
    delegateId: delegate,
    status: 'confirmed',
    startDate: new Date('2027-01-10T00:00:00.000Z'),
    endDate: new Date('2027-01-12T00:00:00.000Z'),
    guests: 4,
    quantity: 2,
    delivery: false,
    priceSnapshot: '50.00',
    totalAmount: '100.00',
    currency: 'JOD',
    createdAt: new Date('2027-01-01T11:50:00.000Z'),
    updatedAt: new Date('2027-01-01T11:55:00.000Z'),
    listing: {
      id: id(500),
      sellerId: seller,
      title: 'مزرعة',
      status: 'active',
      section: 'farm',
      price: '50.00',
      priceUnit: 'night',
      currency: 'JOD',
      deletedAt: null,
      seller: users.get(seller),
    },
    customer: users.get(customer),
    payments: [
      {
        id: id(601),
        status: 'held_in_escrow',
        amount: '100.00',
        escrowAmount: '93.00',
        gateway: 'cliq',
        gatewayRef: 'gw-secret-ref',
        createdAt: new Date('2027-01-01T11:51:00.000Z'),
        updatedAt: new Date('2027-01-01T11:52:00.000Z'),
      },
    ],
    refunds: [
      {
        id: id(701),
        status: 'pending',
        amount: '10.00',
        reason: 'internal-reason',
        createdAt: new Date('2027-01-01T11:53:00.000Z'),
      },
    ],
    ...over,
  });
  const bookings: any[] = [
    booking(1),
    // Stale pending: created 60 minutes before now (TTL is 30).
    booking(2, {
      status: 'pending_payment',
      delegateId: null,
      payments: [],
      refunds: [],
      createdAt: new Date('2027-01-01T11:00:00.000Z'),
    }),
    // Fresh pending: inside the TTL, must stay payable.
    booking(3, {
      status: 'pending_payment',
      delegateId: null,
      payments: [],
      refunds: [],
      createdAt: new Date('2027-01-01T11:45:00.000Z'),
    }),
  ];
  let lastSelect: any = null;
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    booking: {
      findUnique: async ({ where, select }: any) => {
        lastSelect = select;
        const found = bookings.find((b) => b.id === where.id);
        return found ? { ...found } : null;
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const b of bookings) {
          if (
            (where.id === undefined || b.id === where.id) &&
            b.status === where.status &&
            b.createdAt < where.createdAt.lt
          ) {
            b.status = data.status;
            count += 1;
          }
        }
        return { count };
      },
    },
  };
  const svc = new BookingsService(prisma as PrismaService);
  return {
    svc,
    id,
    now,
    customer,
    seller,
    delegate,
    stranger,
    banned,
    deleted,
    bookings,
    getSelect: () => lastSelect,
  };
}

describe('T88 GET /bookings/:id', () => {
  it('customer, seller and delegate can each read it; shape is allowlisted', async () => {
    const h = makeHarness();
    for (const who of [h.customer, h.seller, h.delegate]) {
      const detail = await h.svc.detail(who, h.id(1), h.now);
      expect(detail.id).toBe(h.id(1));
      expect(detail.status).toBe('confirmed');
      expect(detail.totalAmount).toBe('100.00');
      expect(detail.listing).toMatchObject({
        id: h.id(500),
        title: 'مزرعة',
        section: 'farm',
      });
      expect(detail.customer).toEqual({ id: h.customer, name: 'عميل' });
      expect(detail.seller).toEqual({ id: h.seller, name: 'بائع' });
      expect(detail.delegate).toEqual({ id: h.delegate, name: 'مندوب' });
      expect(detail.payments).toEqual([
        {
          id: h.id(601),
          status: 'held_in_escrow',
          amount: '100.00',
          escrowAmount: '93.00',
          currency: 'JOD',
          createdAt: new Date('2027-01-01T11:51:00.000Z'),
          updatedAt: new Date('2027-01-01T11:52:00.000Z'),
        },
      ]);
      expect(detail.refunds).toEqual([
        {
          id: h.id(701),
          status: 'pending',
          amount: '10.00',
          currency: 'JOD',
          createdAt: new Date('2027-01-01T11:53:00.000Z'),
        },
      ]);
    }
  });

  it('phones, gateway refs and refund reasons are neither selected nor present', async () => {
    const h = makeHarness();
    const detail = await h.svc.detail(h.customer, h.id(1), h.now);
    const json = JSON.stringify(detail);
    for (const secret of [
      '+962790000001',
      '+962790000002',
      '+962790000003',
      'phone',
      'gw-secret-ref',
      'gateway',
      'internal-reason',
    ]) {
      expect(json).not.toContain(secret);
    }
    const select = h.getSelect();
    expect(select.customer.select).toEqual({ id: true, fullName: true });
    expect(select.listing.select.seller.select).toEqual({
      id: true,
      fullName: true,
    });
    expect(select.payments.select.gatewayRef).toBeUndefined();
    expect(select.refunds.select.reason).toBeUndefined();
  });

  it('stranger, unknown and malformed ids are the same Arabic 404', async () => {
    const h = makeHarness();
    for (const [who, bookingId] of [
      [h.stranger, h.id(1)],
      [h.customer, h.id(999)],
      [h.customer, 'not-a-uuid'],
      [h.customer, 'mine'],
      [h.customer, ''],
    ] as const) {
      await expect(h.svc.detail(who, bookingId, h.now)).rejects.toMatchObject({
        status: 404,
        message: BOOKING_DETAIL_NOT_FOUND_MESSAGE_AR,
      });
    }
  });

  it('banned/deleted requester Arabic 403, even for a real booking', async () => {
    const h = makeHarness();
    await expect(h.svc.detail(h.banned, h.id(1), h.now)).rejects.toMatchObject({
      status: 403,
      message: BANNED_USER_MESSAGE_AR,
    });
    await expect(h.svc.detail(h.deleted, h.id(1), h.now)).rejects.toMatchObject({
      status: 403,
      message: DELETED_USER_MESSAGE_AR,
    });
  });

  it('stale pending expires to cancelled on read; fresh pending stays; stranger cannot trigger expiry', async () => {
    const h = makeHarness();
    // Stranger read attempt first: 404 and no state change.
    await expect(h.svc.detail(h.stranger, h.id(2), h.now)).rejects.toMatchObject({
      status: 404,
    });
    expect(h.bookings[1].status).toBe('pending_payment');
    const stale = await h.svc.detail(h.customer, h.id(2), h.now);
    expect(stale.status).toBe('cancelled');
    expect(stale.delegate).toBeNull();
    expect(h.bookings[1].status).toBe('cancelled');
    const fresh = await h.svc.detail(h.seller, h.id(3), h.now);
    expect(fresh.status).toBe('pending_payment');
  });
});
