import { BookingsService } from './bookings.service.js';
/** T61 review guard. In-memory mock; transactions serialized. */
function harness() {
  const users = new Map<string, any>([
    ['c1', { id: 'c1', isActive: true, deletedAt: null }],
    ['banned', { id: 'banned', isActive: false, deletedAt: null }],
  ]);
  const bookings = new Map<string, any>([
    ['b1', { id: 'b1', customerId: 'c1', status: 'completed' }],
    ['b2', { id: 'b2', customerId: 'c1', status: 'confirmed' }],
    ['b3', { id: 'b3', customerId: 'banned', status: 'completed' }],
  ]);
  const state = { reviews: [] as any[] };
  let chain: Promise<any> = Promise.resolve();
  const prisma: any = {
    user: { findUnique: async ({ where }: any) => users.get(where.id) ?? null },
    booking: { findUnique: async ({ where }: any) => bookings.get(where.id) ?? null },
    review: {
      findUnique: async ({ where }: any) => state.reviews.find((r) => r.bookingId === where.bookingId) ?? null,
      create: async ({ data }: any) => { state.reviews.push(data); return data; },
    },
    $queryRaw: async () => [],
    $transaction: (fn: any) => { const run = chain.then(() => fn(prisma)); chain = run.catch(() => undefined); return run; },
  };
  return { svc: new BookingsService(prisma), state };
}
describe('T61 review guard', () => {
  it('valid review once; duplicate 409; invalid ratings zero rows', async () => {
    const { svc, state } = harness();
    await svc.review('c1', 'b1', { rating: 5, comment: 'ممتاز' });
    expect(state.reviews).toHaveLength(1);
    await expect(svc.review('c1', 'b1', { rating: 1 })).rejects.toMatchObject({ status: 409 });
    for (const rating of [0, 6, 999, -5, 4.5, '5', null]) {
      await expect(svc.review('c1', 'b1', { rating })).rejects.toMatchObject({ status: 400 });
    }
    expect(state.reviews).toHaveLength(1);
  });
  it('not-completed 409, banned 403, contact leak and long comment 400', async () => {
    const { svc, state } = harness();
    await expect(svc.review('c1', 'b2', { rating: 5 })).rejects.toMatchObject({ status: 409 });
    await expect(svc.review('banned', 'b3', { rating: 5 })).rejects.toMatchObject({ status: 403 });
    await expect(svc.review('c1', 'b1', { rating: 5, comment: 'اتصل 0791234567' })).rejects.toMatchObject({ status: 400 });
    await expect(svc.review('c1', 'b1', { rating: 5, comment: 'ا'.repeat(501) })).rejects.toMatchObject({ status: 400 });
    await expect(svc.review('c1', 'nope', { rating: 5 })).rejects.toMatchObject({ status: 404 });
    expect(state.reviews).toHaveLength(0);
  });
});
