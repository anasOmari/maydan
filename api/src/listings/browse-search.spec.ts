import { BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { normalizeArabicText } from '../core/arabic-text.policy.js';
import { ListingsService } from './listings.service.js';
import {
  BROWSE_MAX_PRICE,
  BROWSE_Q_MAX_LENGTH,
  escapeBrowseSearchText,
  parseBrowseFilters,
} from './browse-filters.policy.js';

/**
 * T45 browse search + price range over the T44 paginated browse.
 * 7 active farm listings (gov-1 x6, gov-2 x1) + tourism/market rows +
 * held/banned rows that must never appear in items or total.
 */
describe('Browse search + price filter (T45)', () => {
  const sellerId = 'seller-1';
  const bannedSellerId = 'seller-banned';
  const users: Record<string, { isActive: boolean }> = {
    [sellerId]: { isActive: true },
    [bannedSellerId]: { isActive: false },
  };
  const base = 1_700_000_000_000;
  const row = (
    id: string,
    section: string,
    governorateId: string,
    title: string,
    description: string,
    price: number,
    minute: number,
    extra: any = {},
  ) => ({
    id,
    sellerId,
    section,
    governorateId,
    title,
    description,
    // T46: columns create() writes; browse matches q against these.
    titleNormalized: normalizeArabicText(title),
    descriptionNormalized: normalizeArabicText(description),
    price,
    status: 'active',
    createdAt: new Date(base + minute * 60_000),
    ...extra,
  });
  const listings: any[] = [
    row('f1', 'farm', 'gov-1', 'مزرعة المسبح الكبير', 'مكان هادئ للعائلة', 300, 1),
    row('f2', 'farm', 'gov-1', 'مزرعة الزيتون', 'فيها مسبح خاص وإطلالة', 150, 2),
    row('f3', 'farm', 'gov-1', 'Pool Villa Farm', 'nice garden', 200, 3),
    row('f4', 'farm', 'gov-1', 'مزرعة عادية', 'pool داخلي مدفأ', 100, 4),
    row('f5', 'farm', 'gov-1', 'مزرعة النخيل', 'جلسات خارجية فقط', 50, 5),
    row('f6', 'farm', 'gov-1', 'مزرعة المسبح الصغير', 'مناسبة للأطفال', 150, 6),
    row('f7', 'farm', 'gov-2', 'مزرعة مسبح بعيدة', 'في محافظة ثانية', 80, 7),
    row('t1', 'tourism', 'gov-1', 'رحلة مسبح', 'رحلة يوم واحد', 60, 8),
    row('m1', 'market', 'gov-1', 'منتج مسبح بلاستيك', 'للبيع', 30, 9),
    row('held-1', 'farm', 'gov-1', 'مسبح موقوف', 'قيد المراجعة', 10, 10, {
      status: 'pending_review',
    }),
    row('banned-1', 'farm', 'gov-1', 'مسبح محظور', 'بائع محظور', 20, 11, {
      sellerId: bannedSellerId,
    }),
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
  const ids = (page: any) => page.items.map((l: any) => l.id);
  const prices = (page: any) => page.items.map((l: any) => l.price);

  it('q matches title and description, cheapest first, total after filter', async () => {
    // مسبح in f1/f6/f7 titles + f2 description; held/banned/tourism/market out.
    const page = await service.browse({ section: 'farm', q: 'مسبح' });
    expect(page.total).toBe(4);
    expect(ids(page)).toEqual(['f7', 'f2', 'f6', 'f1']);
    expect(prices(page)).toEqual([80, 150, 150, 300]);
    expect(page.totalPages).toBe(1);
    expect(page.hasMore).toBe(false);
  });

  it('q is case-insensitive and trimmed; empty q means no search', async () => {
    const pool = await service.browse({ section: 'farm', q: 'POOL' });
    expect(pool.total).toBe(2); // f3 title "Pool", f4 description "pool"
    expect(ids(pool)).toEqual(['f4', 'f3']);
    expect(prices(pool)).toEqual([100, 200]);

    const trimmed = await service.browse({ section: 'farm', q: '  مسبح  ' });
    expect(trimmed.total).toBe(4);

    for (const q of ['', '   ']) {
      const all = await service.browse({ section: 'farm', q });
      expect(all.total).toBe(7); // f1..f7, held/banned still excluded
    }
    const none = await service.browse({ section: 'farm', q: 'غيرموجود' });
    expect(none.total).toBe(0);
    expect(none.items).toEqual([]);
    expect(none.totalPages).toBe(0);
    expect(none.hasMore).toBe(false);
  });

  it('price range bounds results and total, bounds inclusive', async () => {
    const range = await service.browse({
      section: 'farm',
      minPrice: '100',
      maxPrice: '200',
    });
    expect(range.total).toBe(4);
    expect(ids(range)).toEqual(['f4', 'f2', 'f6', 'f3']);
    expect(prices(range)).toEqual([100, 150, 150, 200]);

    const exact = await service.browse({
      section: 'farm',
      minPrice: 150,
      maxPrice: 150,
    });
    expect(exact.total).toBe(2);
    expect(ids(exact)).toEqual(['f2', 'f6']);

    const minOnly = await service.browse({ section: 'farm', minPrice: '250' });
    expect(minOnly.total).toBe(1);
    expect(ids(minOnly)).toEqual(['f1']);

    const maxOnly = await service.browse({ section: 'farm', maxPrice: '80' });
    expect(maxOnly.total).toBe(2);
    expect(ids(maxOnly)).toEqual(['f5', 'f7']);
    expect(prices(maxOnly)).toEqual([50, 80]);

    const decimal = await service.browse({
      section: 'farm',
      minPrice: '149.99',
      maxPrice: '150.01',
    });
    expect(decimal.total).toBe(2);
    const zero = await service.browse({ section: 'farm', minPrice: '0' });
    expect(zero.total).toBe(7);
  });

  it('q + price + section + governorate + pagination compose', async () => {
    const query = {
      section: 'farm',
      governorateId: 'gov-1',
      q: 'مسبح',
      minPrice: '100',
      maxPrice: '300',
      limit: 2,
    };
    const first = await service.browse({ ...query, page: 1 });
    expect(first.total).toBe(3); // f2, f6 (150), f1 (300); f7 is gov-2
    expect(ids(first)).toEqual(['f2', 'f6']);
    expect(first.totalPages).toBe(2);
    expect(first.hasMore).toBe(true);

    const second = await service.browse({ ...query, page: 2 });
    expect(second.total).toBe(3);
    expect(ids(second)).toEqual(['f1']);
    expect(second.hasMore).toBe(false);
  });

  it('rejects invalid q/minPrice/maxPrice with Arabic 400', async () => {
    const invalid: any[] = [
      { q: ['مسبح'] },
      { q: { contains: 'مسبح' } },
      { q: 123 },
      { q: 'ا'.repeat(BROWSE_Q_MAX_LENGTH + 1) },
      { minPrice: -1 },
      { minPrice: '-1' },
      { minPrice: 'abc' },
      { minPrice: '' },
      { minPrice: ' 10' },
      { minPrice: '10 ' },
      { minPrice: '1e2' },
      { minPrice: '10.999' },
      { minPrice: 10.999 },
      { minPrice: 0.000000001 },
      { minPrice: 'Infinity' },
      { minPrice: Number.NaN },
      { minPrice: [10] },
      { minPrice: { gte: 10 } },
      { minPrice: String(BROWSE_MAX_PRICE + 0.01) },
      { maxPrice: -5 },
      { maxPrice: 'x' },
      { maxPrice: ['100'] },
      { minPrice: '200', maxPrice: '100' }, // min > max
      { minPrice: 200.01, maxPrice: 200 },
    ];
    for (const query of invalid) {
      await expect(
        service.browse({ section: 'farm', ...query }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(
      service.browse({ section: 'farm', minPrice: '200', maxPrice: '100' }),
    ).rejects.toThrow(/الحد الأدنى أكبر من الحد الأقصى/);
    expect(parseBrowseFilters({ q: '  مسبح ', minPrice: '10.5' })).toEqual({
      q: 'مسبح',
      minPrice: 10.5,
      maxPrice: undefined,
      sort: 'cheapest',
      verifiedOnly: false,
    });
    expect(parseBrowseFilters({})).toEqual({
      q: undefined,
      minPrice: undefined,
      maxPrice: undefined,
      sort: 'cheapest',
      verifiedOnly: false,
    });
    expect(
      parseBrowseFilters({ q: 'ا'.repeat(BROWSE_Q_MAX_LENGTH) }).q,
    ).toHaveLength(BROWSE_Q_MAX_LENGTH);
    // LIKE wildcards are escaped to a literal substring search.
    expect(escapeBrowseSearchText('%_\\')).toBe('\\%\\_\\\\');
    const wildcard = await service.browse({ section: 'farm', q: '%' });
    expect(wildcard.total).toBe(0);
  });
});
