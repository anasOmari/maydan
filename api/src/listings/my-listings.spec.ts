import { describe, expect, it } from 'vitest';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { DELETED_USER_MESSAGE_AR } from '../users/account-deletion.policy.js';
import { ListingsService } from './listings.service.js';
import { MY_LISTINGS_STATUS_MESSAGE_AR } from './my-listings.policy.js';

/**
 * T87 owner listings inbox. In-memory Prisma mock interpreting
 * the seller scope/status filter/order/pagination the way
 * Postgres would; rows carry internal moderation columns and
 * image phash/ocr to prove they never leak.
 */
function makeHarness() {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const t = (min: number) => new Date(Date.UTC(2027, 0, 1, 12, min));
  const me = id(100);
  const other = id(200);
  const banned = id(300);
  const deleted = id(400);
  const users = new Map<string, any>([
    [me, { id: me, isActive: true, deletedAt: null }],
    [other, { id: other, isActive: true, deletedAt: null }],
    [banned, { id: banned, isActive: false, deletedAt: null }],
    [deleted, { id: deleted, isActive: false, deletedAt: t(0) }],
  ]);
  const row = (n: number, over: any = {}) => ({
    id: id(n),
    sellerId: me,
    section: 'farm',
    title: `إعلان ${n}`,
    description: 'وصف',
    titleNormalized: 'normalized-secret',
    descriptionNormalized: 'normalized-secret',
    price: '80.00',
    previousPrice: null,
    duplicateOfId: id(999),
    duplicateReason: 'dup-secret',
    contactLeakType: 'phone',
    contactLeakSnippet: 'leak-secret',
    stolenPhotoPhash: 'stolen-secret',
    riskScore: 42,
    priceUnit: 'night',
    currency: 'JOD',
    status: 'active',
    isVerified: false,
    locationText: 'جرش',
    latitude: null,
    longitude: null,
    expiresAt: null,
    createdAt: t(n),
    updatedAt: t(n),
    deletedAt: null,
    governorate: { id: id(700), nameAr: 'جرش', nameEn: 'Jerash', sort: 3 },
    category: { id: id(800), section: 'farm', nameAr: 'مزارع', sort: 1 },
    images: [
      { id: id(602), url: 'https://cdn.example/2.jpg', sort: 2, phash: 'p2', ocrText: 'x' },
      { id: id(601), url: 'https://cdn.example/1.jpg', sort: 1, phash: 'p1', ocrText: 'y' },
    ],
    ...over,
  });
  const rows: any[] = [
    row(1, { createdAt: t(10) }),
    row(2, { status: 'pending_review', createdAt: t(20) }),
    // Same createdAt as row 2: larger id must win the tie-break.
    row(3, { status: 'rejected', createdAt: t(20) }),
    row(4, { status: 'deactivated', createdAt: t(30), deletedAt: t(35) }),
    // Another seller's listing, newest of all: must never appear.
    row(5, { sellerId: other, createdAt: t(59) }),
  ];
  let lastSelect: any = null;
  const scoped = (where: any) =>
    rows.filter(
      (r) =>
        r.sellerId === where.sellerId &&
        (where.status === undefined || r.status === where.status),
    );
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) => users.get(where.id) ?? null,
    },
    listing: {
      count: async ({ where }: any) => scoped(where).length,
      findMany: async ({ where, skip = 0, take = 50, select }: any) => {
        lastSelect = select;
        return scoped(where)
          .sort(
            (a, b) =>
              b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1),
          )
          .slice(skip, skip + take);
      },
    },
  };
  const svc = new ListingsService(
    prisma as PrismaService,
    {} as StorageService,
  );
  return { svc, id, me, other, banned, deleted, t, getSelect: () => lastSelect };
}

describe('T87 GET /listings/mine', () => {
  it('all my statuses incl deactivated+deletedAt, newest first id tie, other seller excluded', async () => {
    const h = makeHarness();
    const inbox = await h.svc.mine(h.me, {});
    expect(inbox.total).toBe(4);
    expect(inbox.items.map((i: any) => i.id)).toEqual([
      h.id(4),
      h.id(3),
      h.id(2),
      h.id(1),
    ]);
    expect(inbox.items.map((i: any) => i.status)).toEqual([
      'deactivated',
      'rejected',
      'pending_review',
      'active',
    ]);
    expect(inbox.items[0].deletedAt).toEqual(h.t(35));
    expect(inbox.items[3].deletedAt).toBeNull();
    expect(inbox.items[0].governorate).toEqual({
      id: h.id(700),
      nameAr: 'جرش',
      nameEn: 'Jerash',
    });
    expect(inbox.items[0].category).toEqual({
      id: h.id(800),
      section: 'farm',
      nameAr: 'مزارع',
    });
    expect(inbox.items[0].images).toEqual([
      { id: h.id(601), url: 'https://cdn.example/1.jpg', sort: 1 },
      { id: h.id(602), url: 'https://cdn.example/2.jpg', sort: 2 },
    ]);
  });

  it('internal moderation/search columns are neither selected nor present', async () => {
    const h = makeHarness();
    const inbox = await h.svc.mine(h.me, {});
    const json = JSON.stringify(inbox);
    for (const secret of [
      'normalized-secret',
      'dup-secret',
      'leak-secret',
      'stolen-secret',
      'titleNormalized',
      'riskScore',
      'phash',
      'ocrText',
      'phone',
    ]) {
      expect(json).not.toContain(secret);
    }
    const select = h.getSelect();
    expect(select.titleNormalized).toBeUndefined();
    expect(select.riskScore).toBeUndefined();
    expect(select.images.select).toEqual({ id: true, url: true, sort: true });
  });

  it('status filter narrows; invalid status is Arabic 400; pagination bounded', async () => {
    const h = makeHarness();
    const deactivated = await h.svc.mine(h.me, { status: 'deactivated' });
    expect(deactivated.total).toBe(1);
    expect(deactivated.items[0].id).toBe(h.id(4));
    const active = await h.svc.mine(h.me, { status: 'active' });
    expect(active.items.map((i: any) => i.id)).toEqual([h.id(1)]);
    for (const bad of ['bogus', '', ['active'], 42]) {
      await expect(h.svc.mine(h.me, { status: bad })).rejects.toMatchObject({
        status: 400,
        message: MY_LISTINGS_STATUS_MESSAGE_AR,
      });
    }
    const page1 = await h.svc.mine(h.me, { page: 1, limit: 3 });
    expect(page1.items).toHaveLength(3);
    expect(page1).toMatchObject({ total: 4, totalPages: 2, hasMore: true });
    const page2 = await h.svc.mine(h.me, { page: 2, limit: 3 });
    expect(page2.items.map((i: any) => i.id)).toEqual([h.id(1)]);
    expect(page2.hasMore).toBe(false);
    await expect(h.svc.mine(h.me, { limit: 51 })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('banned/deleted seller Arabic 403', async () => {
    const h = makeHarness();
    await expect(h.svc.mine(h.banned, {})).rejects.toMatchObject({
      status: 403,
      message: BANNED_USER_MESSAGE_AR,
    });
    await expect(h.svc.mine(h.deleted, {})).rejects.toMatchObject({
      status: 403,
      message: DELETED_USER_MESSAGE_AR,
    });
  });
});
