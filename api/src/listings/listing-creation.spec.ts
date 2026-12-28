import { HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isAtListingDailyLimit,
  LISTING_RATE_LIMIT_MESSAGE_AR,
  MAX_LISTINGS_PER_DAY,
} from './listing-creation.policy.js';
import { ListingsService } from './listings.service.js';

/** T56: creation cap + bounds. Mock $transaction serialized. */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const seller = '11111111-1111-1111-1111-111111111111';
  const state = {
    listings: [] as Array<Record<string, any>>,
    categories: [] as Array<Record<string, any>>,
  };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();
  const listingClient = {
    count: async ({ where }: any) =>
      state.listings.filter(
        (l) => l.sellerId === where.sellerId && l.createdAt > where.createdAt.gt,
      ).length,
    findMany: async () => [],
    create: async ({ data }: any) => {
      const row = { id: `l-${++seq}`, createdAt: now, ...data };
      state.listings.push(row);
      return row;
    },
  };
  const categoryClient = {
    findFirst: async () => state.categories[0] ?? null,
    create: async ({ data }: any) => {
      const row = { id: 'cat-1', ...data };
      state.categories.push(row);
      return row;
    },
  };
  const prisma: any = {
    user: { findUnique: async () => ({ isActive: true }) },
    governorate: { findUnique: async () => ({ id: 'Amman' }) },
    listing: listingClient,
    category: categoryClient,
    $transaction: (fn: any) => {
      const run = chain.then(() =>
        fn({
          listing: listingClient,
          category: categoryClient,
          $queryRaw: async () => [],
        }),
      );
      chain = run.catch(() => undefined);
      return run;
    },
  };
  const body = (i: number) => ({
    section: 'farm',
    title: `مزرعة رقم ${i} للإيجار`,
    description: 'وصف كافٍ للمزرعة مع مسبح وإطلالة جميلة',
    price: 50 + i,
    governorateId: 'Amman',
  });
  return {
    now,
    seller,
    state,
    body,
    service: new ListingsService(prisma as PrismaService, {} as any),
  };
}

describe('Listing creation flood guard (T56)', () => {
  it('10/day ok, 11th refused 429 Arabic zero rows', async () => {
    const h = makeHarness();
    for (let i = 0; i < MAX_LISTINGS_PER_DAY; i++) {
      await h.service.create(h.seller, h.body(i), h.now);
    }
    expect(h.state.listings).toHaveLength(10);
    await expect(
      h.service.create(h.seller, h.body(99), h.now),
    ).rejects.toThrow(HttpException);
    await expect(
      h.service.create(h.seller, h.body(98), h.now),
    ).rejects.toThrow(LISTING_RATE_LIMIT_MESSAGE_AR);
    expect(h.state.listings).toHaveLength(10);
    expect(isAtListingDailyLimit(10)).toBe(true);
    expect(isAtListingDailyLimit(9)).toBe(false);
  });

  it('oversized title/description/price refused Arabic zero rows', async () => {
    const h = makeHarness();
    await expect(
      h.service.create(
        h.seller,
        { ...h.body(1), title: 'ع'.repeat(121) },
        h.now,
      ),
    ).rejects.toThrow();
    await expect(
      h.service.create(
        h.seller,
        { ...h.body(1), description: 'و'.repeat(2001) },
        h.now,
      ),
    ).rejects.toThrow();
    await expect(
      h.service.create(h.seller, { ...h.body(1), price: 1_000_001 }, h.now),
    ).rejects.toThrow();
    expect(h.state.listings).toHaveLength(0);
    expect(h.state.categories).toHaveLength(0);
  });
});
