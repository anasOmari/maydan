import { ForbiddenException, HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isBenefitActive,
  SUBSCRIPTION_DUPLICATE_MESSAGE_AR,
  SUBSCRIPTION_PAID_NOT_CONNECTED_MESSAGE_AR,
} from './subscription-activation.policy.js';
import { SubscriptionsService } from './subscriptions.service.js';

/** T54: in-memory Prisma mock; $transaction serialized (lock sim). */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const user = '11111111-1111-1111-1111-111111111111';
  const banned = '33333333-3333-3333-3333-333333333333';
  const plans = [
    { id: 'p-basic', code: 'basic', section: null, monthlyPrice: 0, isActive: true },
    { id: 'p-pro', code: 'pro_farm', section: 'farm', monthlyPrice: 15, isActive: true },
    { id: 'p-off', code: 'old', section: 'farm', monthlyPrice: 0, isActive: false },
  ];
  const state = { subs: [] as Array<Record<string, any>>, invoices: [] as Array<Record<string, any>> };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();
  const subClient = {
    findFirst: async ({ where }: any) =>
      state.subs.find(
        (s) =>
          s.userId === where.userId &&
          s.status === where.status &&
          s.startsAt <= where.startsAt.lte &&
          s.endsAt > where.endsAt.gt,
      ) ?? null,
    findMany: async ({ where }: any) =>
      state.subs.filter(
        (s) =>
          s.userId === where.userId &&
          s.status === where.status &&
          s.startsAt <= where.startsAt.lte &&
          s.endsAt > where.endsAt.gt,
      ),
    create: async ({ data }: any) => {
      const row = { id: `sub-${++seq}`, createdAt: now, ...data };
      state.subs.push(row);
      return row;
    },
  };
  const prisma: any = {
    user: {
      findUnique: async ({ where }: any) =>
        where.id === user
          ? { isActive: true }
          : where.id === banned
            ? { isActive: false }
            : null,
    },
    subscriptionPlan: {
      findUnique: async ({ where }: any) =>
        plans.find((p) => p.code === where.code) ?? null,
      findMany: async ({ where }: any) =>
        plans.filter((p) => p.isActive === where.isActive),
    },
    subscription: subClient,
    subscriptionInvoice: {
      create: async ({ data }: any) => {
        state.invoices.push(data);
        return data;
      },
    },
    $transaction: (fn: any) => {
      const run = chain.then(() =>
        fn({ subscription: subClient, $queryRaw: async () => [] }),
      );
      chain = run.catch(() => undefined);
      return run;
    },
  };
  return { now, user, banned, state, service: new SubscriptionsService(prisma as PrismaService) };
}

describe('No paid activation without payment (T54)', () => {
  it('free activates, paid refused Arabic zero rows, no paid invoice', async () => {
    const h = makeHarness();
    await expect(h.service.subscribe(h.user, 'pro_farm', h.now)).rejects.toThrow(
      SUBSCRIPTION_PAID_NOT_CONNECTED_MESSAGE_AR,
    );
    expect(h.state.subs).toHaveLength(0);
    expect(h.state.invoices).toHaveLength(0);
    const res = await h.service.subscribe(h.user, 'basic', h.now);
    expect(res.subscription.status).toBe('active');
    expect(h.state.subs).toHaveLength(1);
    expect(h.state.invoices).toHaveLength(0);
  });

  it('duplicate benefit-active refused 409; expired grants nothing', async () => {
    const h = makeHarness();
    await h.service.subscribe(h.user, 'basic', h.now);
    await expect(h.service.subscribe(h.user, 'basic', h.now)).rejects.toThrow(
      HttpException,
    );
    await expect(h.service.subscribe(h.user, 'basic', h.now)).rejects.toThrow(
      SUBSCRIPTION_DUPLICATE_MESSAGE_AR,
    );
    expect(h.state.subs).toHaveLength(1);
    const later = new Date(h.now.getTime() + 31 * 24 * 60 * 60 * 1000);
    expect(await h.service.mine(h.user, later)).toHaveLength(0);
    expect(
      isBenefitActive(h.state.subs[0] as any, later),
    ).toBe(false);
    // After expiry a fresh free subscription is allowed again.
    await h.service.subscribe(h.user, 'basic', later);
    expect(h.state.subs).toHaveLength(2);
  });

  it('banned, missing user, missing/inactive plan refused zero rows', async () => {
    const h = makeHarness();
    await expect(h.service.subscribe(h.banned, 'basic', h.now)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(h.service.subscribe('nope', 'basic', h.now)).rejects.toThrow();
    await expect(h.service.subscribe(h.user, 'nope', h.now)).rejects.toThrow();
    await expect(h.service.subscribe(h.user, 'old', h.now)).rejects.toThrow();
    expect(h.state.subs).toHaveLength(0);
    expect(await h.service.plans()).toHaveLength(2);
  });
});
