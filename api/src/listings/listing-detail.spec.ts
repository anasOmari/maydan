import { describe, expect, it } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { LISTING_DETAIL_NOT_FOUND_MESSAGE_AR } from './listing-detail.policy.js';
import { ListingsService } from './listings.service.js';

/**
 * T86 public listing detail. In-memory Prisma mock interpreting
 * the visibility predicate the way Postgres would; rows carry
 * seller phone + internal columns to prove they never leak.
 */
function makeHarness() {
  const id = (n: number) =>
    `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const seller = (over: any = {}) => ({
    id: id(900),
    fullName: 'بائع',
    phone: '+962790000000',
    kycStatus: 'verified',
    isActive: true,
    deletedAt: null,
    ...over,
  });
  const row = (n: number, over: any = {}) => ({
    id: id(n),
    sellerId: id(900),
    section: 'farm',
    categoryId: id(800),
    governorateId: id(700),
    title: 'مزرعة في جرش',
    description: 'وصف الإعلان',
    titleNormalized: 'مزرعه في جرش',
    descriptionNormalized: 'وصف الاعلان',
    price: '80.00',
    previousPrice: '100.00',
    duplicateOfId: null,
    contactLeakSnippet: 'secret-snippet',
    riskScore: 10,
    priceUnit: 'night',
    currency: 'JOD',
    status: 'active',
    isVerified: true,
    locationText: 'جرش',
    latitude: null,
    longitude: null,
    expiresAt: null,
    createdAt: new Date('2027-01-01T00:00:00.000Z'),
    updatedAt: new Date('2027-01-02T00:00:00.000Z'),
    deletedAt: null,
    governorate: { id: id(700), nameAr: 'جرش', nameEn: 'Jerash', sort: 3 },
    category: { id: id(800), section: 'farm', nameAr: 'مزارع', sort: 1 },
    images: [
      { id: id(602), url: 'https://cdn.example/2.jpg', sort: 2, phash: 'p2', ocrText: 'x' },
      { id: id(601), url: 'https://cdn.example/1.jpg', sort: 1, phash: 'p1', ocrText: 'y' },
    ],
    seller: seller(),
    ...over,
  });
  const rows: any[] = [
    row(1),
    row(2, { seller: seller({ kycStatus: 'pending' }) }),
    row(3, { status: 'pending_review' }),
    row(4, { status: 'deactivated', deletedAt: new Date() }),
    row(5, { deletedAt: new Date() }),
    row(6, { seller: seller({ isActive: false }) }),
    row(7, { seller: seller({ isActive: false, deletedAt: new Date() }) }),
    row(8, { status: 'rejected' }),
  ];
  const prisma: any = {
    listing: {
      findFirst: async ({ where }: any) => {
        const found = rows.find(
          (r) =>
            r.id === where.id &&
            r.status === where.status &&
            r.deletedAt === where.deletedAt &&
            r.seller.isActive === where.seller.isActive &&
            r.seller.deletedAt === where.seller.deletedAt,
        );
        if (!found) return null;
        return {
          ...found,
          images: [...found.images].sort((a: any, b: any) => a.sort - b.sort),
        };
      },
    },
  };
  const svc = new ListingsService(
    prisma as PrismaService,
    {} as StorageService,
  );
  return { svc, id };
}

describe('T86 public listing detail', () => {
  it('active listing: images sorted, governorate/section, seller verified, no phone/internal', async () => {
    const h = makeHarness();
    const detail = await h.svc.detail(h.id(1));
    expect(detail).toMatchObject({
      id: h.id(1),
      section: 'farm',
      title: 'مزرعة في جرش',
      price: '80.00',
      status: 'active',
    });
    expect(detail.governorate).toEqual({
      id: h.id(700),
      nameAr: 'جرش',
      nameEn: 'Jerash',
    });
    expect(detail.images.map((i: any) => i.sort)).toEqual([1, 2]);
    expect(detail.images[0]).toEqual({
      id: h.id(601),
      url: 'https://cdn.example/1.jpg',
      sort: 1,
    });
    expect(detail.seller).toEqual({ id: h.id(900), name: 'بائع', verified: true });
    const json = JSON.stringify(detail);
    expect(json).not.toContain('+962790000000');
    expect(json).not.toContain('phone');
    expect(json).not.toContain('titleNormalized');
    expect(json).not.toContain('secret-snippet');
    expect(json).not.toContain('phash');
  });

  it('unverified seller flag is false, listing still public', async () => {
    const h = makeHarness();
    const detail = await h.svc.detail(h.id(2));
    expect(detail.seller.verified).toBe(false);
  });

  it('hidden listings are the same Arabic 404: pending/deactivated/deleted/banned/deleted-seller/rejected', async () => {
    const h = makeHarness();
    for (const n of [3, 4, 5, 6, 7, 8]) {
      await expect(h.svc.detail(h.id(n))).rejects.toMatchObject({
        status: 404,
        message: LISTING_DETAIL_NOT_FOUND_MESSAGE_AR,
      });
    }
  });

  it('unknown uuid and malformed id are Arabic 404, never 500', async () => {
    const h = makeHarness();
    for (const bad of [h.id(999), 'not-a-uuid', '', 'governorates', 42 as any]) {
      await expect(h.svc.detail(bad)).rejects.toMatchObject({
        status: 404,
        message: LISTING_DETAIL_NOT_FOUND_MESSAGE_AR,
      });
    }
  });
});
