import { PrismaService } from '../prisma/prisma.service.js';
import {
  COMMISSION_RATE_MISSING_MESSAGE_AR,
  resolveCommissionPlan,
} from './commission-plan.policy.js';
import { PaymentsService } from './payments.service.js';

/** T55: commission follows the seller's real, paid, in-section plan. */
const now = new Date('2027-01-01T12:00:00.000Z');
const day = 24 * 60 * 60 * 1000;
function sub(over: Record<string, any> = {}) {
  return {
    status: 'active',
    startsAt: new Date(now.getTime() - day),
    endsAt: new Date(now.getTime() + 29 * day),
    plan: { section: 'farm', monthlyPrice: 15 },
    invoices: [
      { status: 'paid', amount: 15, paidAt: new Date(now.getTime() - day) },
    ],
    ...over,
  } as any;
}

describe('Commission by real plan (T55)', () => {
  it('pro only when active, in-section, paid in window', () => {
    expect(resolveCommissionPlan(sub(), 'farm', now)).toBe('pro');
    expect(resolveCommissionPlan(null, 'farm', now)).toBe('basic');
    expect(
      resolveCommissionPlan(
        sub({ endsAt: new Date(now.getTime() - 1) }),
        'farm',
        now,
      ),
    ).toBe('basic');
    expect(
      resolveCommissionPlan(sub({ invoices: [] }), 'farm', now),
    ).toBe('basic');
    expect(resolveCommissionPlan(sub(), 'tourism', now)).toBe('basic');
    expect(
      resolveCommissionPlan(
        sub({ plan: { section: null, monthlyPrice: 15 } }),
        'farm',
        now,
      ),
    ).toBe('basic');
    expect(
      resolveCommissionPlan(
        sub({
          invoices: [
            { status: 'paid', amount: 1, paidAt: new Date(now.getTime() - day) },
          ],
        }),
        'farm',
        now,
      ),
    ).toBe('basic');
  });

  it('payBooking charges pro 5% vs basic 7%; missing rate refuses', async () => {
    async function run(sellerSub: any, rates: Record<string, number>) {
      const state = { payments: [] as Array<Record<string, any>>, claimed: 0 };
      const prisma: any = {
        booking: {
          findUnique: async () => ({
            id: 'b1',
            customerId: 'c1',
            status: 'pending_payment',
            createdAt: now,
            totalAmount: 200,
            listing: { section: 'farm', sellerId: 's1' },
          }),
          updateMany: async () => {
            state.claimed += 1;
            return { count: 1 };
          },
        },
        subscription: { findMany: async () => (sellerSub ? [sellerSub] : []) },
        commissionRate: {
          findUnique: async ({ where }: any) => {
            const pct = rates[where.section_plan.plan];
            return pct === undefined ? null : { percent: pct };
          },
        },
        $transaction: async (fn: any) =>
          fn({
            booking: {
              updateMany: async () => {
                state.claimed += 1;
                return { count: 1 };
              },
              findUnique: async () => null,
            },
            payment: {
              create: async ({ data }: any) => {
                state.payments.push(data);
                return data;
              },
            },
          }),
      };
      const service = new PaymentsService(prisma as PrismaService);
      return { state, result: await service.payBooking('c1', 'b1', now) };
    }
    const pro = await run(sub(), { basic: 7, pro: 5 });
    expect(pro.result.commissionPlan).toBe('pro');
    expect(pro.result.commissionAmount).toBe(10);
    expect(pro.result.sellerNetAmount).toBe(190);
    const basic = await run(null, { basic: 7, pro: 5 });
    expect(basic.result.commissionPlan).toBe('basic');
    expect(basic.result.commissionAmount).toBe(14);
    await expect(run(null, {})).rejects.toThrow(
      COMMISSION_RATE_MISSING_MESSAGE_AR,
    );
  });
});
