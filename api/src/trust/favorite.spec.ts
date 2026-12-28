import { ForbiddenException, HttpException } from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  FAVORITE_LISTING_INVALID_MESSAGE_AR,
  FAVORITE_LISTING_UNAVAILABLE_MESSAGE_AR,
  isFavoriteEligibleListing,
} from './favorite.policy.js';
import { TrustService } from './trust.service.js';

/**
 * T57 favorites guard. In-memory Prisma mock; $transaction callbacks
 * serialized to simulate row locks. Real PostgreSQL locking is only
 * proven on staging/CI with a DB. The mock's favorites findMany
 * interprets the listing predicate the way Postgres would.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const user = '11111111-1111-1111-1111-111111111111';
  const seller = '22222222-2222-2222-2222-222222222222';
  const banned = '33333333-3333-3333-3333-333333333333';
  const bannedSeller = '44444444-4444-4444-4444-444444444444';
  const users = new Map<string, any>([
    [user, { id: user, isActive: true, deletedAt: null }],
    [seller, { id: seller, isActive: true, deletedAt: null }],
    [banned, { id: banned, isActive: false, deletedAt: null }],
    [bannedSeller, { id: bannedSeller, isActive: false, deletedAt: null }],
  ]);
  const listing = (n: number, over: Record<string, any> = {}) => ({
    id: `55555555-5555-5555-5555-55555555555${n}`,
    sellerId: seller,
    status: 'active',
    deletedAt: null,
    expiresAt: null,
    ...over,
  });
  const listings = new Map<string, any>(
    [
      listing(1),
      listing(2, { status: 'shadow_hold' }),
      listing(3, { status: 'rejected' }),
      listing(4, { expiresAt: new Date('2026-12-31T00:00:00.000Z') }),
      listing(5, { deletedAt: now }),
      listing(6, { sellerId: bannedSeller }),
      listing(7, { status: 'pending_review' }),
    ].map((l) => [l.id, l]),
  );
  const state = {
    favorites: [] as Array<Record<string, any>>,
    lastListWhere: null as any,
  };
  let chain: Promise<unknown> = Promise.resolve();

  const withSeller = (l: any) => ({ ...l, seller: users.get(l.sellerId) });
  const matchesListingWhere = (l: any, where: any) => {
    const sellerRow = users.get(l.sellerId);
    if (where.status && l.status !== where.status) return false;
    if (where.deletedAt === null && l.deletedAt !== null) return false;
    if (where.OR) {
      const ok = where.OR.some(
        (c: any) =>
          (c.expiresAt === null && l.expiresAt === null) ||
          (c.expiresAt?.gt && l.expiresAt !== null && l.expiresAt > c.expiresAt.gt),
      );
      if (!ok) return false;
    }
    if (where.seller) {
      if (sellerRow.isActive !== where.seller.isActive) return false;
      if (where.seller.deletedAt === null && sellerRow.deletedAt !== null)
        return false;
    }
    return true;
  };

  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    listing: {
      findUnique: async ({ where }: any) => {
        const l = listings.get(where.id);
        return l ? withSeller(l) : null;
      },
    },
    favorite: {
      upsert: async ({ where, create }: any) => {
        const key = where.userId_listingId;
        const existing = state.favorites.find(
          (f) => f.userId === key.userId && f.listingId === key.listingId,
        );
        if (existing) return existing;
        const row = { ...create, createdAt: now };
        state.favorites.push(row);
        return row;
      },
      findMany: async ({ where }: any) => {
        state.lastListWhere = where;
        return state.favorites
          .filter((f) => f.userId === where.userId)
          .filter((f) =>
            matchesListingWhere(listings.get(f.listingId), where.listing),
          )
          .map((f) => ({ ...f, listing: listings.get(f.listingId) }));
      },
    },
    $queryRaw: async () => [],
    $transaction: (fn: any) => {
      const run = chain.then(() => fn(prisma));
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return {
    now,
    user,
    seller,
    banned,
    listings,
    users,
    state,
    service: new TrustService(prisma as PrismaService),
  };
}

describe('Favorites guard (T57)', () => {
  it('policy: only active, undeleted, unexpired, active-seller is eligible', () => {
    const h = makeHarness();
    const base = {
      status: 'active',
      deletedAt: null,
      expiresAt: null,
      seller: { isActive: true, deletedAt: null },
    };
    expect(isFavoriteEligibleListing(base, h.now)).toBe(true);
    expect(
      isFavoriteEligibleListing({ ...base, status: 'archived' }, h.now),
    ).toBe(false);
    expect(
      isFavoriteEligibleListing({ ...base, expiresAt: h.now }, h.now),
    ).toBe(false);
    expect(isFavoriteEligibleListing(null, h.now)).toBe(false);
  });

  it('active listing favorites once; repeat is idempotent (1 row)', async () => {
    const h = makeHarness();
    const id = [...h.listings.keys()][0];
    await h.service.favorite(h.user, id, h.now);
    await h.service.favorite(h.user, id, h.now);
    expect(h.state.favorites).toHaveLength(1);
  });

  it('suspended/rejected/expired/deleted/banned-seller/pending/missing refused Arabic 404, zero rows', async () => {
    const h = makeHarness();
    const ids = [...h.listings.keys()].slice(1);
    ids.push('99999999-9999-9999-9999-999999999999');
    for (const id of ids) {
      const err: any = await h.service
        .favorite(h.user, id, h.now)
        .catch((e) => e);
      expect(err).toBeInstanceOf(HttpException);
      expect(err.getStatus()).toBe(404);
      expect(err.message).toBe(FAVORITE_LISTING_UNAVAILABLE_MESSAGE_AR);
    }
    expect(ids).toHaveLength(7);
    expect(h.state.favorites).toHaveLength(0);
  });

  it('malformed listing id refused Arabic 400, zero rows', async () => {
    const h = makeHarness();
    for (const bad of ['x', '', null, undefined, 42]) {
      const err: any = await h.service
        .favorite(h.user, bad, h.now)
        .catch((e) => e);
      expect(err.getStatus()).toBe(400);
      expect(err.message).toBe(FAVORITE_LISTING_INVALID_MESSAGE_AR);
    }
    expect(h.state.favorites).toHaveLength(0);
  });

  it('banned caller 403 Arabic and missing caller 404, zero rows', async () => {
    const h = makeHarness();
    const id = [...h.listings.keys()][0];
    const errBanned: any = await h.service
      .favorite(h.banned, id, h.now)
      .catch((e) => e);
    expect(errBanned).toBeInstanceOf(ForbiddenException);
    expect(errBanned.message).toBe(BANNED_USER_MESSAGE_AR);
    const errMissing: any = await h.service
      .favorite('88888888-8888-8888-8888-888888888888', id, h.now)
      .catch((e) => e);
    expect(errMissing.getStatus()).toBe(404);
    expect(h.state.favorites).toHaveLength(0);
  });

  it('list hides suspended and banned-seller listings, reappears when restored', async () => {
    const h = makeHarness();
    const id = [...h.listings.keys()][0];
    await h.service.favorite(h.user, id, h.now);
    expect(await h.service.favorites(h.user, h.now)).toHaveLength(1);
    expect(h.state.lastListWhere.listing.status).toBe('active');
    expect(h.state.lastListWhere.listing.seller.isActive).toBe(true);

    h.listings.get(id).status = 'shadow_hold';
    expect(await h.service.favorites(h.user, h.now)).toHaveLength(0);

    h.listings.get(id).status = 'active';
    expect(await h.service.favorites(h.user, h.now)).toHaveLength(1);

    h.users.get(h.seller).isActive = false; // seller banned afterwards
    expect(await h.service.favorites(h.user, h.now)).toHaveLength(0);
    expect(h.state.favorites).toHaveLength(1); // row kept, only hidden

    h.users.get(h.seller).isActive = true; // reinstated: reappears
    expect(await h.service.favorites(h.user, h.now)).toHaveLength(1);
  });

  it('banned caller cannot list favorites (403 Arabic)', async () => {
    const h = makeHarness();
    const err: any = await h.service
      .favorites(h.banned, h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.message).toBe(BANNED_USER_MESSAGE_AR);
  });
});
