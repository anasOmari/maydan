import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { BookingsService } from './bookings.service.js';

/**
 * T84 seller bookings inbox. In-memory Prisma mock interpreting
 * the seller scope/order/pagination the way Postgres would; the
 * customer rows carry a phone so the test proves it never leaks.
 */
function makeHarness() {
  const t = (min: number) => new Date(Date.UTC(2027, 0, 1, 12, min));
  const seller = '11111111-1111-1111-1111-111111111111';
  const otherSeller = '22222222-2222-2222-2222-222222222222';
  const banned = '33333333-3333-3333-3333-333333333333';
  const deleted = '44444444-4444-4444-4444-444444444444';
  const customer = '55555555-5555-5555-5555-555555555555';
  const users = new Map<string, any>([
    [seller, { id: seller, isActive: true, deletedAt: null }],
    [otherSeller, { id: otherSeller, isActive: true, deletedAt: null }],
    [banned, { id: banned, isActive: false, deletedAt: null }],
    [deleted, { id: deleted, isActive: false, deletedAt: t(0) }],
    [
      customer,
      {
        id: customer,
        fullName: 'عميل',
        phone: '+962790000000',
        isActive: true,
        deletedAt: null,
      },
    ],
  ]);
  const listings = new Map<string, any>([
    [
      'l-mine-1',
      { id: 'l-mine-1', sellerId: seller, title: 'مزرعة', status: 'active', section: 'farm' },
    ],
    [
      'l-mine-2',
      { id: 'l-mine-2', sellerId: seller, title: 'رحلة', status: 'deactivated', section: 'tourism' },
    ],
    [
      'l-other',
      { id: 'l-other', sellerId: otherSeller, title: 'غيري', status: 'active', section: 'market' },
    ],
  ]);
  const booking = (id: string, listingId: string, min: number, extra: any = {}) => ({
    id,
    listingId,
    customerId: customer,
    delegateId: null,
    status: 'confirmed',
    startDate: t(100),
    endDate: t(200),
    guests: 4,
    quantity: 2,
    delivery: false,
    priceSnapshot: '50.00',
    totalAmount: '100.00',
    currency: 'JOD',
    createdAt: t(min),
    updatedAt: t(min),
    ...extra,
  });
  const bookings: any[] = [
    booking('b-old', 'l-mine-1', 10),
    booking('b-new', 'l-mine-2', 30, { status: 'pending_payment', totalAmount: '75.00' }),
    booking('b-mid', 'l-mine-1', 20),
    // Another seller's booking, newest of all: must never appear.
    booking('b-other', 'l-other', 59),
  ];
  let lastSelect: any = null;
  const scoped = (where: any) =>
    bookings.filter(
      (b) => listings.get(b.listingId)?.sellerId === where.listing.sellerId,
    );
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    booking: {
      count: async ({ where }: any) => scoped(where).length,
      findMany: async ({ where, skip = 0, take = 50, select }: any) => {
        lastSelect = select;
        return scoped(where)
          .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1))
          .slice(skip, skip + take)
          .map((b) => ({
            ...b,
            listing: listings.get(b.listingId),
            customer: users.get(b.customerId),
          }));
      },
    },
  };
  const svc = new BookingsService(prisma as PrismaService);
  return { svc, seller, otherSeller, banned, deleted, getSelect: () => lastSelect };
}

describe('T84 seller bookings inbox', () => {
  it('lists only bookings on my listings, newest first, with listing/dates/amounts', async () => {
    const h = makeHarness();
    const inbox = await h.svc.sellerInbox(h.seller, {});
    expect(inbox.total).toBe(3);
    expect(inbox.items.map((i: any) => i.id)).toEqual(['b-new', 'b-mid', 'b-old']);
    const [first] = inbox.items;
    expect(first.listing).toEqual({
      id: 'l-mine-2',
      title: 'رحلة',
      status: 'deactivated',
      section: 'tourism',
    });
    expect(first.status).toBe('pending_payment');
    expect(first.startDate).toEqual(new Date(Date.UTC(2027, 0, 1, 13, 40)));
    expect(first.totalAmount).toBe('75.00');
    expect(first.priceSnapshot).toBe('50.00');
    expect(first.customer).toEqual({
      id: '55555555-5555-5555-5555-555555555555',
      name: 'عميل',
    });
  });

  it('customer phone is neither selected nor present anywhere in the response', async () => {
    const h = makeHarness();
    const inbox = await h.svc.sellerInbox(h.seller, {});
    expect(JSON.stringify(inbox)).not.toContain('+962790000000');
    expect(JSON.stringify(inbox)).not.toContain('phone');
    expect(h.getSelect().customer.select).toEqual({ id: true, fullName: true });
  });

  it('pagination windows the order and the limit cap is enforced (51 -> 400)', async () => {
    const h = makeHarness();
    const page1 = await h.svc.sellerInbox(h.seller, { page: 1, limit: 2 });
    expect(page1.items.map((i: any) => i.id)).toEqual(['b-new', 'b-mid']);
    expect(page1).toMatchObject({ total: 3, totalPages: 2, hasMore: true });
    const page2 = await h.svc.sellerInbox(h.seller, { page: 2, limit: 2 });
    expect(page2.items.map((i: any) => i.id)).toEqual(['b-old']);
    expect(page2.hasMore).toBe(false);
    await expect(h.svc.sellerInbox(h.seller, { limit: 51 })).rejects.toMatchObject({
      status: 400,
    });
    const capped = await h.svc.sellerInbox(h.seller, { limit: 50 });
    expect(capped.items).toHaveLength(3);
  });

  it('banned seller 403 Arabic, deleted seller 403 deleted message, empty inbox is fine', async () => {
    const h = makeHarness();
    await expect(h.svc.sellerInbox(h.banned, {})).rejects.toMatchObject({
      status: 403,
      message: BANNED_USER_MESSAGE_AR,
    });
    await expect(h.svc.sellerInbox(h.deleted, {})).rejects.toMatchObject({
      status: 403,
      message: DELETED_USER_MESSAGE_AR,
    });
    const empty = await h.svc.sellerInbox(h.otherSeller, { page: 5, limit: 10 });
    // otherSeller has exactly b-other; page 5 windows past it.
    expect(empty).toMatchObject({ total: 1, items: [], hasMore: false });
  });
});
