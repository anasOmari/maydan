import { BookingsService } from './bookings.service.js';
/** T63 atomic delegate accept. Serialized transactions simulate row lock. */
function harness(status = 'confirmed', delegateActive = true) {
  const users = new Map<string, any>([
    ['00000000-0000-4000-8000-000000000002', { id: '00000000-0000-4000-8000-000000000002', isActive: delegateActive, deletedAt: null }],
  ]);
  const booking: any = { id: '00000000-0000-4000-8000-000000000001', customerId: 'c1', delegateId: '00000000-0000-4000-8000-000000000002', status, listing: { sellerId: 's1' } };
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
    $queryRaw: async () => [],
    $transaction: (fn: any) => { const run = chain.then(() => fn(prisma)); chain = run.catch(() => undefined); return run; },
  };
  return { svc: new BookingsService(prisma), booking };
}
describe('T63 delegate accept guard', () => {
  it('concurrent double accept succeeds exactly once', async () => {
    const { svc, booking } = harness();
    const r = await Promise.allSettled([svc.acceptDelegateTask('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001'), svc.acceptDelegateTask('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001')]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(r.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(booking.status).toBe('in_progress');
  });
  it('banned delegate, stranger and wrong state change nothing', async () => {
    const banned = harness('confirmed', false);
    await expect(banned.svc.acceptDelegateTask('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 403 });
    expect(banned.booking.status).toBe('confirmed');
    const { svc, booking } = harness();
    await expect(svc.acceptDelegateTask('stranger', '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 403 });
    expect(booking.status).toBe('confirmed');
    for (const st of ['pending_payment', 'disputed', 'cancelled', 'completed']) {
      const h = harness(st);
      await expect(h.svc.acceptDelegateTask('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001')).rejects.toMatchObject({ status: 409 });
      expect(h.booking.status).toBe(st);
    }
  });
});
