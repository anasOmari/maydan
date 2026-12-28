import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { ListingsService } from './listings.service.js';
import {
  BROWSE_DEFAULT_LIMIT,
  BROWSE_MAX_LIMIT,
  BROWSE_MAX_PAGE,
  parseBrowsePagination,
} from './browse-pagination.policy.js';

/**
 * T44 browse pagination: 120 active farm listings (prices 100..490 with
 * ties), plus held/banned/other-section rows that must never be counted.
 * Pages must window the cheapest-first comparison with no repeats or gaps.
 */
describe('Browse pagination (T44)', () => {
  const sellerId = 'seller-1';
  const bannedSellerId = 'seller-banned';
  const users: Record<string, { isActive: boolean }> = {
    [sellerId]: { isActive: true },
    [bannedSellerId]: { isActive: false },
  };

  const listings: any[] = [];
  // Insert in reverse price order so sorting is actually exercised.
  for (let i = 119; i >= 0; i--) {
    listings.push({
      id: `l-${String(i).padStart(3, '0')}`,
      sellerId,
      section: 'farm',
      governorateId: i < 70 ? 'gov-1' : 'gov-2',
      title: `مزرعة ${i}`,
      price: 100 + (i % 40) * 10, // 100..490, each price tied 3 times
      status: 'active',
      createdAt: new Date(1_700_000_000_000 + i * 1000),
    });
  }
  // 5 held (pending_review) cheap listings: hidden and uncounted.
  for (let i = 0; i < 5; i++) {
    listings.push({
      id: `held-${i}`,
      sellerId,
      section: 'farm',
      governorateId: 'gov-1',
      title: `موقوف ${i}`,
      price: 10 + i,
      status: 'pending_review',
      createdAt: new Date(1_700_000_000_000),
    });
  }
  // 3 active listings of a banned seller: hidden and uncounted.
  for (let i = 0; i < 3; i++) {
    listings.push({
      id: `banned-${i}`,
      sellerId: bannedSellerId,
      section: 'farm',
      governorateId: 'gov-1',
      title: `محظور ${i}`,
      price: 20 + i,
      status: 'active',
      createdAt: new Date(1_700_000_000_000),
    });
  }
  // 4 active tourism listings: only counted under their own section.
  for (let i = 0; i < 4; i++) {
    listings.push({
      id: `tour-${i}`,
      sellerId,
      section: 'tourism',
      governorateId: 'gov-1',
      title: `رحلة ${i}`,
      price: 300 + i * 10,
      status: 'active',
      createdAt: new Date(1_700_000_000_000 + i * 1000),
    });
  }

  const matches = (l: any, where: any) => {
    if (where?.status && l.status !== where.status) return false;
    if (where?.section && l.section !== where.section) return false;
    if (where?.governorateId && l.governorateId !== where.governorateId)
      return false;
    if (where?.seller?.isActive !== undefined) {
      if (users[l.sellerId]?.isActive !== where.seller.isActive) return false;
    }
    return true;
  };

  const prismaMock = {
    listing: {
      count: async ({ where }: any) =>
        listings.filter((l) => matches(l, where)).length,
      findMany: async ({ where, orderBy, skip = 0, take }: any) => {
        let rows = listings.filter((l) => matches(l, where));
        const keys = Array.isArray(orderBy) ? orderBy : [orderBy];
        rows = [...rows].sort((a, b) => {
          for (const key of keys) {
            const field = Object.keys(key ?? {})[0];
            if (!field) continue;
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            if (av < bv) return -1;
            if (av > bv) return 1;
          }
          return 0;
        });
        return rows.slice(skip, take === undefined ? undefined : skip + take);
      },
    },
  };

  const service = new ListingsService(
    prismaMock as unknown as PrismaService,
    new StorageService(),
  );

  it('windows 120 listings into 50/50/20, cheapest first, no repeats or gaps', async () => {
    const pages = await Promise.all(
      [1, 2, 3].map((page) =>
        service.browse({ section: 'farm', page, limit: 50 }),
      ),
    );
    expect(pages.map((p) => p.items.length)).toEqual([50, 50, 20]);
    expect(pages.map((p) => p.total)).toEqual([120, 120, 120]);
    expect(pages.map((p) => p.totalPages)).toEqual([3, 3, 3]);
    expect(pages.map((p) => p.hasMore)).toEqual([true, true, false]);
    expect(pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(pages.map((p) => p.limit)).toEqual([50, 50, 50]);

    const all = pages.flatMap((p) => p.items);
    expect(new Set(all.map((l: any) => l.id)).size).toBe(120);
    const prices = all.map((l: any) => l.price);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    expect(prices[0]).toBe(100); // held 10 / banned 20 never top comparison
    expect(prices[119]).toBe(490);
    expect(all.some((l: any) => l.id.startsWith('held-'))).toBe(false);
    expect(all.some((l: any) => l.id.startsWith('banned-'))).toBe(false);
  });

  it('defaults to page 1 / limit 20 and accepts numeric strings', async () => {
    const def = await service.browse({ section: 'farm' });
    expect(def.page).toBe(1);
    expect(def.limit).toBe(BROWSE_DEFAULT_LIMIT);
    expect(def.items).toHaveLength(20);
    expect(def.total).toBe(120);
    expect(def.totalPages).toBe(6);
    expect(def.hasMore).toBe(true);

    const str = await service.browse({ section: 'farm', page: '2', limit: '50' });
    expect(str.items).toHaveLength(50);
    expect(str.items[0].id).not.toBe(def.items[0].id);
  });

  it('page beyond last is empty with the correct total; empty section totals 0', async () => {
    const beyond = await service.browse({ section: 'farm', page: 4, limit: 50 });
    expect(beyond.items).toEqual([]);
    expect(beyond.total).toBe(120);
    expect(beyond.totalPages).toBe(3);
    expect(beyond.hasMore).toBe(false);

    const empty = await service.browse({ section: 'market' });
    expect(empty.items).toEqual([]);
    expect(empty.total).toBe(0);
    expect(empty.totalPages).toBe(0);
    expect(empty.hasMore).toBe(false);
  });

  it('section and governorate filters compose with pagination', async () => {
    const tourism = await service.browse({ section: 'tourism', limit: 50 });
    expect(tourism.total).toBe(4);
    expect(tourism.items).toHaveLength(4);

    const gov2 = await service.browse({
      section: 'farm',
      governorateId: 'gov-2',
      limit: 50,
    });
    expect(gov2.total).toBe(50);
    expect(gov2.items).toHaveLength(50);
    expect(gov2.hasMore).toBe(false);
    expect(gov2.items.every((l: any) => l.governorateId === 'gov-2')).toBe(true);
  });

  it('rejects invalid page/limit/section/governorate with 400', async () => {
    const invalid: any[] = [
      { page: 0 },
      { page: -1 },
      { page: 1.5 },
      { page: 'abc' },
      { page: '' },
      { page: ' 2' },
      { page: '2e3' },
      { page: [1, 2] },
      { page: { gt: 0 } },
      { page: BROWSE_MAX_PAGE + 1 },
      { limit: 0 },
      { limit: -5 },
      { limit: 2.5 },
      { limit: 'x' },
      { limit: BROWSE_MAX_LIMIT + 1 },
      { section: 'jobs' },
      { section: ['farm'] },
      { governorateId: ['gov-1'] },
      { governorateId: '' },
    ];
    for (const query of invalid) {
      await expect(service.browse(query)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
    expect(() => parseBrowsePagination({ limit: '51' })).toThrow(
      BadRequestException,
    );
    expect(parseBrowsePagination({})).toEqual({
      page: 1,
      limit: 20,
      skip: 0,
    });
    expect(parseBrowsePagination({ page: 3, limit: 50 })).toEqual({
      page: 3,
      limit: 50,
      skip: 100,
    });
  });
});
