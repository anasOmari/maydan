import { BookingsService } from './bookings.service.js';
/** T62 atomic completion. Serialized transactions simulate row lock. */
function harness(status = 'confirmed') {
  const users = new Map<string, any>([
    ['c1', { id: 'c1', isActive: true, deletedAt: null }],
    ['s1', { id: 's1', isActive: true, deletedAt: null }],
    ['d1', { id: 'd1', isActive: true, deletedAt: null }],
    ['banned', { id: 'banned', isActive: false, deletedAt: null }],
  ]);
  const booking: any = {
    id: 'b1', customerId: 'c1', delegateId: 'd1', status, currency: 'JOD',
    listing: { sellerId: 's1', section: 'farm' },
    payments: [{ id: 'p1', status: 'held_in_escrow', amount: 200, escrowAmount: 186 }],
  };
  const state = { payouts: [] as any[] };
  let chain: Promise<any> = Promise.resolve();
  const prisma: any = {
    user: { findUnique: async ({ where }: any) => users.get(where.id) ?? null },
    booking: {
      findUnique: async () => booking,
      updateMany: async ({ where, data }: any) => {
        if (booking.status !== where.status) return { count: 0 };
        booking.status = data.status; return { count: 1 };
      },
    },
    payment: {
      updateMany: async ({ where, data }: any) => {
        const p = booking.payments.find((x: any) => x.id === where.id);
        if (!p || p.status !== where.status) return { count: 0 };
        p.status = data.status; return { count: 1 };
      },
    },
    payout: { create: async ({ data }: any) => { state.payouts.push(data); return data; } },
    $queryRaw: async () => [],
    $transaction: (fn: any) => { const run = chain.then(() => fn(prisma)); chain = run.catch(() => undefined); return run; },
  };
  return { svc: new BookingsService(prisma), state, booking };
}
describe('T62 atomic completion', () => {
  it('concurrent customer+delegate complete settles exactly once', async () => {
    const { svc, state, booking } = harness();
    const results = await Promise.allSettled([svc.complete('c1', 'b1'), svc.completeDelegateTask('d1', 'b1')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(booking.status).toBe('completed');
    expect(state.payouts).toHaveLength(1);
    expect(state.payouts[0].amount).toBe(186);
    await expect(svc.complete('c1', 'b1')).rejects.toMatchObject({ status: 409 });
    expect(state.payouts).toHaveLength(1);
  });
  it('disputed/pending/banned/stranger write zero payouts', async () => {
    for (const status of ['disputed', 'pending_payment', 'cancelled']) {
      const { svc, state } = harness(status);
      await expect(svc.complete('c1', 'b1')).rejects.toMatchObject({ status: 409 });
      expect(state.payouts).toHaveLength(0);
    }
    const { svc, state } = harness();
    await expect(svc.complete('stranger', 'b1')).rejects.toMatchObject({ status: 404 });
    await expect(svc.completeDelegateTask('stranger', 'b1')).rejects.toMatchObject({ status: 403 });
    expect(state.payouts).toHaveLength(0);
  });
});
