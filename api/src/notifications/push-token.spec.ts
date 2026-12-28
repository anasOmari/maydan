import { NotificationsService } from './notifications.service.js';
/** T60 push-token guard. In-memory mock; transactions serialized. */
function harness() {
  const users = new Map<string, any>([
    ['u1', { id: 'u1', isActive: true, deletedAt: null }],
    ['u2', { id: 'u2', isActive: true, deletedAt: null }],
    ['banned', { id: 'banned', isActive: false, deletedAt: null }],
  ]);
  const state = { tokens: [] as any[], notifications: [] as any[], sent: 0 };
  let chain: Promise<any> = Promise.resolve();
  const prisma: any = {
    user: { findUnique: async ({ where }: any) => users.get(where.id) ?? null },
    notification: { create: async ({ data }: any) => { const n = { id: 'n1', ...data }; state.notifications.push(n); return n; } },
    pushToken: {
      findUnique: async ({ where }: any) => state.tokens.find((t) => t.token === where.token) ?? null,
      findMany: async ({ where, take }: any) => state.tokens.filter((t) => t.userId === where.userId).slice(0, take),
      count: async ({ where }: any) => state.tokens.filter((t) => t.userId === where.userId).length,
      create: async ({ data }: any) => { state.tokens.push(data); return data; },
      update: async ({ where, data }: any) => { const t = state.tokens.find((x) => x.token === where.token); Object.assign(t, data); return t; },
    },
    $queryRaw: async () => [],
    $transaction: (fn: any) => { const run = chain.then(() => fn(prisma)); chain = run.catch(() => undefined); return run; },
  };
  const fcm: any = { isConfigured: true, send: async () => { state.sent++; } };
  return { svc: new NotificationsService(prisma, fcm), state };
}
const tok = (n: number) => `fcm-token-${n}-abcdefghij`;
describe('T60 push-token guard', () => {
  it('registers, caps at 5, refuses steal/banned/oversize with zero rows', async () => {
    const { svc, state } = harness();
    for (let i = 1; i <= 5; i++) await svc.registerPushToken('u1', tok(i), 'android');
    expect(state.tokens).toHaveLength(5);
    await svc.registerPushToken('u1', tok(1), 'ios'); // own repeat idempotent
    expect(state.tokens).toHaveLength(5);
    await expect(svc.registerPushToken('u1', tok(6), 'android')).rejects.toMatchObject({ status: 429 });
    await expect(svc.registerPushToken('u2', tok(1), 'android')).rejects.toMatchObject({ status: 403 });
    expect(state.tokens.find((t) => t.token === tok(1)).userId).toBe('u1');
    await expect(svc.registerPushToken('banned', tok(9), 'android')).rejects.toMatchObject({ status: 403 });
    await expect(svc.registerPushToken('ghost', tok(9), 'android')).rejects.toMatchObject({ status: 404 });
    await expect(svc.registerPushToken('u2', 'x'.repeat(1025), 'android')).rejects.toMatchObject({ status: 400 });
    await expect(svc.registerPushToken('u2', tok(9), 'windows')).rejects.toMatchObject({ status: 400 });
    expect(state.tokens).toHaveLength(5);
  });
  it('create() skips banned/missing recipients and caps fan-out', async () => {
    const { svc, state } = harness();
    for (let i = 1; i <= 5; i++) await svc.registerPushToken('u1', tok(i), 'android');
    await svc.create('u1', 't', 'عنوان', 'نص');
    expect(state.sent).toBe(5);
    expect(await svc.create('banned', 't', 'x', 'y')).toBeNull();
    expect(await svc.create('ghost', 't', 'x', 'y')).toBeNull();
    expect(state.notifications).toHaveLength(1);
    expect(state.sent).toBe(5);
  });
});
