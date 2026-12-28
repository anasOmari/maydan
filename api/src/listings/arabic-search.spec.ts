import { normalizeArabicText } from '../core/arabic-text.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { normalizeListingText } from './duplicate.policy.js';
import { ListingsService } from './listings.service.js';

/**
 * T46 Arabic search normalization, end to end through create() ->
 * stored normalized columns -> browse(q). Rows are created via the
 * real service so the columns under test are the ones create() writes.
 *
 * Farm/gov-1 active rows (price): a4 شاليه النهر/على ضفاف (100),
 * a6 مــزرعة التطويل (110), a5 مزرعة الإيمان (120), a8 مؤسسة النور
 * (130), a9 بيت أح/مدينة (140), a2 مزرعه احمد الصغيره (150),
 * a10 مزرعة   أحمد   الجديدة (160), a3 مَزْرَعَةُ النَّخِيل (200),
 * a1 مزرعة أحمد الكبيرة/على الطريق (300). Plus a7 farm/gov-2
 * مزرعة أحمد البعيدة (80), t1 tourism رحلة أحمد (60), a held duplicate
 * of a2 (90) and a banned-seller مزرعة أحمد المحظورة (85): the last
 * two must never appear in items or total.
 */
describe('Arabic search normalization (T46)', () => {
  const sellerId = 'seller-1';
  const bannedSellerId = 'seller-banned';
  const users: Record<string, { isActive: boolean }> = {
    [sellerId]: { isActive: true },
    [bannedSellerId]: { isActive: true }, // banned after creating
  };
  const listings: any[] = [];
  let seq = 0;

  const matches = (l: any, where: any) => {
    if (!where) return true;
    if (Array.isArray(where.id?.in) && !where.id.in.includes(l.id))
      return false;
    if (where.id?.not && l.id === where.id.not) return false;
    if (where.sellerId && l.sellerId !== where.sellerId) return false;
    if (where.status?.in && !where.status.in.includes(l.status))
      return false;
    if (typeof where.status === 'string' && l.status !== where.status)
      return false;
    if (where.section && l.section !== where.section) return false;
    if (where.categoryId && l.categoryId !== where.categoryId) return false;
    if (where.governorateId && l.governorateId !== where.governorateId)
      return false;
    if (where.seller?.isActive !== undefined) {
      if (users[l.sellerId]?.isActive !== where.seller.isActive) return false;
    }
    if (Array.isArray(where.OR)) {
      const hit = where.OR.some((cond: any) => {
        const field = Object.keys(cond)[0];
        // Needle arrives LIKE-escaped; these queries have no wildcards.
        const needle = String(cond[field].contains).toLowerCase();
        return String(l[field] ?? '').toLowerCase().includes(needle);
      });
      if (!hit) return false;
    }
    // T56: daily-cap count filters createdAt > window start; seeded rows
    // carry old timestamps, so they must not count against the cap.
    if (
      where.createdAt?.gt !== undefined &&
      !(l.createdAt > where.createdAt.gt)
    )
      return false;
    if (where.price?.gte !== undefined && l.price < where.price.gte)
      return false;
    if (where.price?.lte !== undefined && l.price > where.price.lte)
      return false;
    return true;
  };

  const prismaMock = {
    // CI fix: later tasks wrapped writes in $transaction with advisory
    // locks; run the callback against this same mock.
    $transaction: async (fn: any) => fn(prismaMock),
    $queryRaw: async () => [],
    user: {
      findUnique: async ({ where }: any) => ({
        id: where.id,
        isActive: users[where.id]?.isActive ?? true,
      }),
    },
    governorate: { findUnique: async ({ where }: any) => ({ id: where.id }) },
    category: {
      findFirst: async () => ({ id: 'cat-1' }),
      create: async ({ data }: any) => ({ id: 'cat-1', ...data }),
    },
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
      create: async ({ data }: any) => {
        const row = {
          id: `l-${++seq}`,
          currency: 'JOD',
          createdAt: new Date(1_700_000_000_000 + seq * 60_000),
          ...data,
        };
        listings.push(row);
        return row;
      },
    },
  };

  const service = new ListingsService(
    prismaMock as unknown as PrismaService,
    new StorageService(),
  );
  const byTitle = new Map<string, string>();
  const create = async (
    key: string,
    seller: string,
    section: string,
    governorateId: string,
    title: string,
    description: string,
    price: number,
  ) => {
    const created = await service.create(seller, {
      section,
      title,
      description,
      price,
      governorateId,
      categoryId: 'cat-1',
    });
    byTitle.set(key, created.id);
    return created;
  };
  const ids = (page: any) => page.items.map((l: any) => l.id);
  const keyIds = (...keys: string[]) => keys.map((k) => byTitle.get(k));

  beforeAll(async () => {
    await create('a1', sellerId, 'farm', 'gov-1', 'مزرعة أحمد الكبيرة', 'مكان هادئ على الطريق الرئيسي', 300);
    await create('a2', sellerId, 'farm', 'gov-1', 'مزرعه احمد الصغيره', 'جلسات خارجية ومظلات', 150);
    await create('a3', sellerId, 'farm', 'gov-1', 'مَزْرَعَةُ النَّخِيل', 'إطلالة جميلة وهدوء تام', 200);
    await create('a4', sellerId, 'farm', 'gov-1', 'شاليه النهر', 'إقامة على ضفاف النهر', 100);
    await create('a5', sellerId, 'farm', 'gov-1', 'مزرعة الإيمان', 'أجواء عائلية مريحة', 120);
    await create('a6', sellerId, 'farm', 'gov-1', 'مــزرعة التطويل', 'مساحات خضراء واسعة', 110);
    await create('a7', sellerId, 'farm', 'gov-2', 'مزرعة أحمد البعيدة', 'بعيدة عن المدينة', 80);
    await create('a8', sellerId, 'farm', 'gov-1', 'مؤسسة النور', 'منتجات طبيعية محلية', 130);
    await create('a9', sellerId, 'farm', 'gov-1', 'بيت أح', 'مدينة جميلة وهادئة', 140);
    await create('a10', sellerId, 'farm', 'gov-1', 'مزرعة   أحمد    الجديدة', 'افتتحت حديثا للزوار', 160);
    await create('t1', sellerId, 'tourism', 'gov-1', 'رحلة أحمد', 'رحلة يوم واحد', 60);
    // Held: exact duplicate of a2 (same seller) -> pending_review.
    const held = await create('held', sellerId, 'farm', 'gov-1', 'مزرعه احمد الصغيره', 'جلسات خارجية ومظلات', 90);
    expect(held.status).toBe('pending_review');
    // Banned seller row: created active, seller banned afterwards.
    await create('banned', bannedSellerId, 'farm', 'gov-1', 'مزرعة أحمد المحظورة', 'وصف البائع المحظور', 85);
    users[bannedSellerId].isActive = false;
  });

  it('normalizeArabicText folds exactly the specified forms', () => {
    expect(normalizeArabicText('أإآٱ ة ى')).toBe('اااا ه ي');
    expect(normalizeArabicText('مَزْرَعَةٌ')).toBe('مزرعه');
    expect(normalizeArabicText('مــزرعة')).toBe('مزرعه');
    expect(normalizeArabicText('على')).toBe('علي');
    expect(normalizeArabicText('  POOL   Villa ')).toBe('pool villa');
    // Punctuation retained: search stays a literal substring match.
    expect(normalizeArabicText('Pool-Villa %_')).toBe('pool-villa %_');
    // ؤ is deliberately not folded to و.
    expect(normalizeArabicText('مؤسسة')).toBe('مؤسسه');
    // Duplicate detection shares the same Arabic folding.
    expect(normalizeListingText('مزرعة أحمد!')).toBe('مزرعه احمد');
  });

  it('create stores normalized columns but never returns them', async () => {
    const a1 = listings.find((l) => l.id === byTitle.get('a1'));
    expect(a1.titleNormalized).toBe('مزرعه احمد الكبيره');
    expect(a1.descriptionNormalized).toBe('مكان هادئ علي الطريق الرئيسي');
    const page = await service.browse({ section: 'farm', q: 'احمد' });
    for (const item of page.items) {
      expect(item).not.toHaveProperty('titleNormalized');
      expect(item).not.toHaveProperty('descriptionNormalized');
    }
  });

  it('احمد matches أحمد both ways, held/banned excluded from items and total', async () => {
    for (const q of ['احمد', 'أحمد']) {
      const page = await service.browse({ section: 'farm', q });
      // a7 (80), a2 (150), a10 (160), a1 (300); held 90 / banned 85 /
      // tourism t1 / cross-boundary a9 all out.
      expect(page.total).toBe(4);
      expect(ids(page)).toEqual(keyIds('a7', 'a2', 'a10', 'a1'));
      expect(page.items.map((l: any) => l.price)).toEqual([80, 150, 160, 300]);
    }
  });

  it('مزرعه matches مزرعة, diacritics and tatweel ignored', async () => {
    for (const q of ['مزرعه', 'مزرعة', 'مَزْرَعَة']) {
      const page = await service.browse({ section: 'farm', q });
      // a7 80, a6 110, a5 120, a2 150, a10 160, a3 200, a1 300.
      expect(page.total).toBe(7);
      expect(ids(page)).toEqual(keyIds('a7', 'a6', 'a5', 'a2', 'a10', 'a3', 'a1'));
    }
    const plain = await service.browse({ section: 'farm', q: 'النخيل' });
    expect(plain.total).toBe(1); // a3 title carries full diacritics
    expect(ids(plain)).toEqual(keyIds('a3'));
    const tatweel = await service.browse({ section: 'farm', q: 'التطويل' });
    expect(tatweel.total).toBe(1); // a6 title is مــزرعة التطويل
    expect(ids(tatweel)).toEqual(keyIds('a6'));
  });

  it('علي matches على and الإيمان folds hamza form', async () => {
    for (const q of ['علي', 'على']) {
      const page = await service.browse({ section: 'farm', q });
      expect(page.total).toBe(2); // a4 + a1 descriptions (على)
      expect(ids(page)).toEqual(keyIds('a4', 'a1'));
    }
    for (const q of ['الايمان', 'الإيمان']) {
      const page = await service.browse({ section: 'farm', q });
      expect(page.total).toBe(1);
      expect(ids(page)).toEqual(keyIds('a5'));
    }
  });

  it('no false matches: ؤ not folded, no cross-boundary, empty-folded q', async () => {
    const waw = await service.browse({ section: 'farm', q: 'موسسه' });
    expect(waw.total).toBe(0); // مؤسسة (a8) is not موسسه
    const hamza = await service.browse({ section: 'farm', q: 'مؤسسه' });
    expect(hamza.total).toBe(1);
    expect(ids(hamza)).toEqual(keyIds('a8'));
    // a9 title ends أح, description starts مدينة: no spanning match.
    const span = await service.browse({ section: 'farm', q: 'أح مدينة' });
    expect(span.total).toBe(0);
    // q of only tatweel/diacritics: supplied search, zero results.
    for (const q of ['ـــ', 'ًٌٍ']) {
      const page = await service.browse({ section: 'farm', q });
      expect(page.total).toBe(0);
      expect(page.items).toEqual([]);
    }
  });

  it('whitespace collapses on both sides', async () => {
    const page = await service.browse({
      section: 'farm',
      q: '  مزرعة   أحمد  ',
    });
    expect(page.total).toBe(4); // a7, a2, a10 (multi-space title), a1
    expect(ids(page)).toEqual(keyIds('a7', 'a2', 'a10', 'a1'));
  });

  it('normalized q composes with price + governorate + pagination', async () => {
    const query = {
      section: 'farm',
      governorateId: 'gov-1',
      q: 'احمد',
      minPrice: '100',
      maxPrice: '300',
      limit: 2,
    };
    const first = await service.browse({ ...query, page: 1 });
    expect(first.total).toBe(3); // a2 150, a10 160, a1 300; a7 is gov-2
    expect(ids(first)).toEqual(keyIds('a2', 'a10'));
    expect(first.totalPages).toBe(2);
    expect(first.hasMore).toBe(true);
    const second = await service.browse({ ...query, page: 2 });
    expect(second.total).toBe(3);
    expect(ids(second)).toEqual(keyIds('a1'));
    expect(second.hasMore).toBe(false);
  });
});
