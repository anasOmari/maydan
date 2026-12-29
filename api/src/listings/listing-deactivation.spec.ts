import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import {
  favoriteListingWhere,
  isFavoriteEligibleListing,
} from '../trust/favorite.policy.js';
import {
  LISTING_DEACTIVATE_BLOCKED_BOOKING_MESSAGE_AR,
  LISTING_DEACTIVATE_BLOCKED_DISPUTE_MESSAGE_AR,
  LISTING_DEACTIVATE_NOT_OWNER_MESSAGE_AR,
} from './listing-deactivation.policy.js';
import { ListingsService } from './listings.service.js';

/**
 * T81 owner deactivation. In-memory Prisma mock interpreting the
 * where clauses the way Postgres would; real row locking is only
 * proven with a DB on staging/CI.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const owner = '11111111-1111-1111-1111-111111111111';
  const other = '22222222-2222-2222-2222-222222222222';
  const bannedOwner = '33333333-3333-3333-3333-333333333333';
  const users = new Map<string, any>([
    [owner, { id: owner, isActive: true, deletedAt: null }],
    [other, { id: other, isActive: true, deletedAt: null }],
    [bannedOwner, { id: bannedOwner, isActive: false, deletedAt: null }],
  ]);
  const listing = (n: number, over: Record<string, any> = {}) => ({
    id: `55555555-5555-5555-5555-55555555555${n}`,
    sellerId: owner,
    section: 'farm',
    status: 'active',
    title: `إعلان ${n}`,
    description: 'وصف كافٍ للإعلان',
    price: 100,
    deletedAt: null,
    expiresAt: null,
    titleNormalized: `اعلان ${n}`,
    descriptionNormalized: 'وصف',
    ...over,
  });
  const listings = new Map<string, any>(
    [
      listing(1),
      listing(2),
      listing(3),
      listing(4),
      listing(5),
      listing(6, { sellerId: bannedOwner }),
    ].map((l) => [l.id, l]),
  );
  const bookings: any[] = [];
  const matchesBrowse = (l: any, where: any) => {
    const seller = users.get(l.sellerId);
    if (where.status && l.status !== where.status) return false;
    if (where.deletedAt === null && l.deletedAt !== null) return false;
    if (where.seller) {
      if (seller.isActive !== where.seller.isActive) return false;
      if (where.seller.deletedAt === null && seller.deletedAt !== null)
        return false;
    }
    if (where.OR) {
      const ok = where.OR.some((c: any) =>
        c.titleNormalized
          ? l.titleNormalized.includes('اعلان')
          : l.descriptionNormalized.includes('اعلان'),
      );
      if (!ok) return false;
    }
    return true;
  };
  const prisma: any = {
    $queryRaw: async () => [],
    $transaction: async (cb: any) => cb(prisma),
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    listing: {
      findUnique: async ({ where }: any) => listings.get(where.id) ?? null,
      update: async ({ where, data }: any) => {
        Object.assign(listings.get(where.id), data);
        return listings.get(where.id);
      },
      count: async ({ where }: any) =>
        [...listings.values()].filter((l) => matchesBrowse(l, where)).length,
      findMany: async ({ where, skip = 0, take = 50 }: any) =>
        [...listings.values()]
          .filter((l) => matchesBrowse(l, where))
          .slice(skip, skip + take)
          .map((l) => ({ ...l, governorate: null, images: [] })),
    },
    booking: {
      findMany: async ({ where }: any) =>
        bookings.filter(
          (b) =>
            b.listingId === where.listingId &&
            where.status.in.includes(b.status),
        ),
    },
  };
  const svc = new ListingsService(
    prisma as PrismaService,
    {} as StorageService,
  );
  const id = (n: number) => `55555555-5555-5555-5555-55555555555${n}`;
  return { svc, listings, bookings, users, owner, other, bannedOwner, id, now };
}

describe('T81 owner listing deactivation', () => {
  it('owner deactivates: status deactivated + deletedAt, hidden from browse/search/favorites', async () => {
    const h = makeHarness();
    const before = await h.svc.browse({});
    expect(before.total).toBe(5); // banned seller's listing already hidden
    const result = await h.svc.deactivate(h.owner, h.id(1), h.now);
    expect(result).toMatchObject({
      id: h.id(1),
      status: 'deactivated',
      deactivated: true,
      alreadyDeactivated: false,
      deletedAt: h.now,
    });
    const after = await h.svc.browse({});
    expect(after.total).toBe(4);
    expect(after.items.map((i: any) => i.id)).not.toContain(h.id(1));
    const search = await h.svc.browse({ q: 'إعلان' });
    expect(search.items.map((i: any) => i.id)).not.toContain(h.id(1));
    const row = h.listings.get(h.id(1));
    expect(
      isFavoriteEligibleListing(
        { ...row, seller: h.users.get(h.owner) },
        h.now,
      ),
    ).toBe(false);
    expect(favoriteListingWhere(h.now).status).toBe('active');
  });

  it('repeat is idempotent and keeps the original deletedAt', async () => {
    const h = makeHarness();
    await h.svc.deactivate(h.owner, h.id(1), h.now);
    const later = new Date(h.now.getTime() + 60_000);
    const again = await h.svc.deactivate(h.owner, h.id(1), later);
    expect(again.alreadyDeactivated).toBe(true);
    expect(again.deletedAt).toEqual(h.now);
    expect(h.listings.get(h.id(1)).deletedAt).toEqual(h.now);
  });

  it('non-owner gets Arabic 403 and the listing is untouched', async () => {
    const h = makeHarness();
    await expect(h.svc.deactivate(h.other, h.id(1), h.now)).rejects.toMatchObject({
      status: 403,
      message: LISTING_DEACTIVATE_NOT_OWNER_MESSAGE_AR,
    });
    expect(h.listings.get(h.id(1)).status).toBe('active');
    expect(h.listings.get(h.id(1)).deletedAt).toBeNull();
  });

  it('banned owner gets 403; unknown listing gets 404', async () => {
    const h = makeHarness();
    await expect(
      h.svc.deactivate(h.bannedOwner, h.id(6), h.now),
    ).rejects.toMatchObject({ status: 403, message: BANNED_USER_MESSAGE_AR });
    expect(h.listings.get(h.id(6)).status).toBe('active');
    await expect(
      h.svc.deactivate(h.owner, '99999999-9999-9999-9999-999999999999', h.now),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('confirmed and in_progress paid bookings block with Arabic 409', async () => {
    const h = makeHarness();
    h.bookings.push(
      { listingId: h.id(2), status: 'confirmed', payments: [{ status: 'held_in_escrow' }] },
      { listingId: h.id(3), status: 'in_progress', payments: [{ status: 'held_in_escrow' }] },
    );
    for (const n of [2, 3]) {
      await expect(h.svc.deactivate(h.owner, h.id(n), h.now)).rejects.toMatchObject({
        status: 409,
        message: LISTING_DEACTIVATE_BLOCKED_BOOKING_MESSAGE_AR,
      });
      expect(h.listings.get(h.id(n)).status).toBe('active');
      expect(h.listings.get(h.id(n)).deletedAt).toBeNull();
    }
  });

  it('pending_payment with an in-flight payment blocks; bare pending_payment does not', async () => {
    const h = makeHarness();
    h.bookings.push(
      { listingId: h.id(2), status: 'pending_payment', payments: [{ status: 'pending' }] },
      { listingId: h.id(3), status: 'pending_payment', payments: [] },
      { listingId: h.id(4), status: 'completed', payments: [{ status: 'released' }] },
      { listingId: h.id(5), status: 'cancelled', payments: [] },
    );
    await expect(h.svc.deactivate(h.owner, h.id(2), h.now)).rejects.toMatchObject({
      status: 409,
      message: LISTING_DEACTIVATE_BLOCKED_BOOKING_MESSAGE_AR,
    });
    for (const n of [3, 4, 5]) {
      const r = await h.svc.deactivate(h.owner, h.id(n), h.now);
      expect(r.status).toBe('deactivated');
    }
  });

  it('open dispute blocks with its own Arabic 409, ahead of booking blockers', async () => {
    const h = makeHarness();
    h.bookings.push(
      { listingId: h.id(2), status: 'confirmed', payments: [{ status: 'held_in_escrow' }] },
      { listingId: h.id(2), status: 'disputed', payments: [{ status: 'held_in_escrow' }] },
    );
    await expect(h.svc.deactivate(h.owner, h.id(2), h.now)).rejects.toMatchObject({
      status: 409,
      message: LISTING_DEACTIVATE_BLOCKED_DISPUTE_MESSAGE_AR,
    });
    expect(h.listings.get(h.id(2)).status).toBe('active');
  });
});
