import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { normalizeArabicText } from '../core/arabic-text.policy.js';
import { ListingsService } from './listings.service.js';
import {
  browseOrderBy,
  parseBrowseFilters,
} from './browse-filters.policy.js';

/**
 * T47 sort + trust filter over T44 pagination / T45 search+price /
 * T46 Arabic normalization. Default stays cheapest-first (comparison
 * hub); explicit newest / price_desc reorder; verifiedOnly keeps only
 * KYC-verified sellers. 12 active farm listings (verified x7, pending
 * x3, rejected x2) with price ties and a createdAt tie, plus held and
 * banned-verified rows that would top every sort if they leaked.
 */
describe('Browse sort + verified-seller filter (T47)', () => {
  const users: Record<string, { isActive: boolean; kycStatus: string }> = {
    'v-1': { isActive: true, kycStatus: 'verified' },
    'v-2': { isActive: true, kycStatus: 'verified' },
    'p-1': { isActive: true, kycStatus: 'pending' },
    'r-1': { isActive: true, kycStatus: 'rejected' },
    banned: { isActive: false, kycStatus: 'verified' },
  };
  const base = 1_700_000_000_000;
  const row = (
    id: string,
    sellerId: string,
    price: number,
    minute: number,
    extra: any = {},
  ) => ({
    id,
    sellerId,
    section: 'farm',
    governorateId: 'gov-1',
    title: `إعلان ${id}`,
    description: 'وصف',
    titleNormalized: normalizeArabicText(`إعلان ${id}`),
    descriptionNormalized: normalizeArabicText('وصف'),
    price,
    status: 'active',
    createdAt: new Date(base + minute * 60_000),
    ...extra,
  });
  const titled = (id: string, title: string) => ({
    title,
    titleNormalized: normalizeArabicText(title),
  });
  const listings: any[] = [
    row('a1', 'v-1', 100, 10, titled('a1', 'مزرعة أحمد')),
    row('a2', 'p-1', 50, 20),
    row('a3', 'v-2', 100, 30),
    row('a4', 'r-1', 200, 40),
    row('a5', 'v-1', 300, 50, titled('a5', 'أحمد الكبير')),
    row('a6', 'p-1', 300, 60),
    row('a7', 'v-2', 150, 70, { governorateId: 'gov-2' }),
    row('a8', 'v-1', 150, 70, titled('a8', 'مزرعة أحمد الصغيرة')),
    row('a9', 'v-2', 180, 80, titled('a9', 'بيت أحمد')),
    row('a10', 'p-1', 80, 90),
    row('a11', 'v-1', 500, 5),
    row('a12', 'r-1', 60, 100),
    // Would be cheapest AND newest if held/banned leaked into any mode.
    row('held-1', 'v-1', 10, 110, { status: 'pending_review' }),
    row('banned-1', 'banned', 20, 120),
    row('t1', 'v-1', 40, 130, { section: 'tourism' }),
  ];

  const matches = (l: any, where: any) => {
    if (Array.isArray(where?.id?.in) && !where.id.in.includes(l.id))
      return false;
    if (where?.status && l.status !== where.status) return false;
    if (where?.section && l.section !== where.section) return false;
    if (where?.governorateId && l.governorateId !== where.governorateId)
      return false;
    if (where?.seller?.isActive !== undefined) {
      if (users[l.sellerId]?.isActive !== where.seller.isActive) return false;
    }
    if (where?.seller?.kycStatus !== undefined) {
      if (users[l.sellerId]?.kycStatus !== where.seller.kycStatus)
        return false;
    }
    if (Array.isArray(where?.OR)) {
      const hit = where.OR.some((cond: any) => {
        const field = Object.keys(cond)[0];
        const needle = String(cond[field].contains).toLowerCase();
        return String(l[field] ?? '').toLowerCase().includes(needle);
      });
      if (!hit) return false;
    }
    if (where?.price?.gte !== undefined && l.price < where.price.gte)
      return false;
    if (where?.price?.lte !== undefined && l.price > where.price.lte)
      return false;
    return true;
  };

  const prismaMock = {
    listing: {
      count: async ({ where }: any) =>
        listings.filter((l) => matches(l, where)).length,
      findMany: async ({ where, orderBy, skip = 0, take }: any) => {
        const rows = listings.filter((l) => matches(l, where));
        const keys = Array.isArray(orderBy) ? orderBy : [orderBy];
        rows.sort((a, b) => {
          for (const key of keys) {
            const field = Object.keys(key ?? {})[0];
            if (!field) continue;
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            if (av < bv) return key[field] === 'desc' ? 1 : -1;
            if (av > bv) return key[field] === 'desc' ? -1 : 1;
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
  const ids = (page: any) => page.items.map((l: any) => l.id);
  const prices = (page: any) => page.items.map((l: any) => l.price);
  const farm = { section: 'farm', limit: 50 };

  it('default is cheapest-first with exact sequence and total', async () => {
    const page = await service.browse({ ...farm });
    expect(page.total).toBe(12);
    expect(ids(page)).toEqual([
      'a2', 'a12', 'a10', 'a1', 'a3', 'a7',
      'a8', 'a9', 'a4', 'a5', 'a6', 'a11',
    ]);
    expect(prices(page)).toEqual([
      50, 60, 80, 100, 100, 150, 150, 180, 200, 300, 300, 500,
    ]);
    // Explicit cheapest is identical to the default.
    const explicit = await service.browse({ ...farm, sort: 'cheapest' });
    expect(ids(explicit)).toEqual(ids(page));
    expect(browseOrderBy('cheapest')).toEqual([
      { price: 'asc' },
      { createdAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('newest orders by createdAt desc with id-desc tie-break', async () => {
    const page = await service.browse({ ...farm, sort: 'newest' });
    expect(page.total).toBe(12);
    // a8 before a7: same createdAt minute, id desc decides.
    expect(ids(page)).toEqual([
      'a12', 'a10', 'a9', 'a8', 'a7', 'a6',
      'a5', 'a4', 'a3', 'a2', 'a1', 'a11',
    ]);
  });

  it('price_desc orders highest first with stable ties', async () => {
    const page = await service.browse({ ...farm, sort: 'price_desc' });
    expect(page.total).toBe(12);
    expect(ids(page)).toEqual([
      'a11', 'a5', 'a6', 'a4', 'a9', 'a7',
      'a8', 'a1', 'a3', 'a10', 'a12', 'a2',
    ]);
    expect(prices(page)).toEqual([
      500, 300, 300, 200, 180, 150, 150, 100, 100, 80, 60, 50,
    ]);
  });

  it('verifiedOnly keeps only KYC-verified sellers, total after filter', async () => {
    for (const verifiedOnly of [true, 'true']) {
      const page = await service.browse({ ...farm, verifiedOnly });
      expect(page.total).toBe(7);
      expect(ids(page)).toEqual(['a1', 'a3', 'a7', 'a8', 'a9', 'a5', 'a11']);
    }
    for (const verifiedOnly of [false, 'false', undefined]) {
      const page = await service.browse({ ...farm, verifiedOnly });
      expect(page.total).toBe(12);
    }
    const newest = await service.browse({
      ...farm,
      verifiedOnly: 'true',
      sort: 'newest',
    });
    expect(newest.total).toBe(7);
    expect(ids(newest)).toEqual(['a9', 'a8', 'a7', 'a5', 'a3', 'a1', 'a11']);
  });

  it('composes verifiedOnly + normalized q + price + governorate + pagination', async () => {
    // q=احمد matches أحمد titles a1/a5/a8/a9; price<=200 drops a5 (300);
    // gov-1 keeps all three; verifiedOnly already excludes none of them,
    // pending/rejected أحمد rows do not exist, held/banned never count.
    const query = {
      section: 'farm',
      q: 'احمد',
      maxPrice: 200,
      governorateId: 'gov-1',
      verifiedOnly: 'true',
      limit: 2,
    };
    const p1 = await service.browse({ ...query, page: 1 });
    const p2 = await service.browse({ ...query, page: 2 });
    expect(p1.total).toBe(3);
    expect(p1.totalPages).toBe(2);
    expect(p1.hasMore).toBe(true);
    expect(ids(p1)).toEqual(['a1', 'a8']);
    expect(ids(p2)).toEqual(['a9']);
    expect(p2.hasMore).toBe(false);
    expect(new Set([...ids(p1), ...ids(p2)]).size).toBe(3);
    // Same composition under price_desc flips page contents, same total.
    const desc = await service.browse({ ...query, sort: 'price_desc', page: 1 });
    expect(desc.total).toBe(3);
    expect(ids(desc)).toEqual(['a9', 'a8']);
  });

  it('held and banned rows are absent from items and total in every mode', async () => {
    for (const sort of [undefined, 'cheapest', 'newest', 'price_desc']) {
      for (const verifiedOnly of [undefined, 'true']) {
        const page = await service.browse({ ...farm, sort, verifiedOnly });
        expect(ids(page)).not.toContain('held-1');
        expect(ids(page)).not.toContain('banned-1');
        expect(page.total).toBe(verifiedOnly ? 7 : 12);
      }
    }
  });

  it('rejects invalid sort and verifiedOnly values with Arabic 400', async () => {
    const badSorts: any[] = [
      'price_asc', 'NEWEST', '', ' newest', 'newest ',
      ['newest'], { sort: 'newest' }, 1, null, true,
    ];
    for (const sort of badSorts) {
      await expect(service.browse({ ...farm, sort })).rejects.toThrow(
        BadRequestException,
      );
      expect(() => parseBrowseFilters({ sort })).toThrow(/الفرز/);
    }
    const badVerified: any[] = [
      '1', 'yes', 'TRUE', '', 1, 0, ['true'], { v: true }, null,
    ];
    for (const verifiedOnly of badVerified) {
      await expect(
        service.browse({ ...farm, verifiedOnly }),
      ).rejects.toThrow(BadRequestException);
      expect(() => parseBrowseFilters({ verifiedOnly })).toThrow(/الموثّق/);
    }
    // 19 invalid values total, all rejected before any query runs.
    expect(badSorts.length + badVerified.length).toBe(19);
  });
});
