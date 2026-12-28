import { buildReadiness, checkWithTimeout } from './health.policy.js';

describe('T67 deep readiness', () => {
  it('hung database check times out instead of hanging /ready', async () => {
    const hung = await checkWithTimeout(() => new Promise<boolean>(() => {}), 20);
    expect(hung).toMatchObject({ ok: false, timedOut: true });
    const fast = await checkWithTimeout(async () => true, 1000);
    expect(fast.ok).toBe(true);
    const thrown = await checkWithTimeout(async () => { throw new Error('down'); }, 1000);
    expect(thrown).toMatchObject({ ok: false, timedOut: false });
  });
  it('ready only when DB up; degraded optional services reported, not blocking', () => {
    const degraded = {
      storage: { provider: 'supabase', status: 'degraded' },
      push: { provider: 'fcm', status: 'degraded' },
      uptimeSec: 61.9, timestamp: '2026-12-28T00:00:00.000Z',
    };
    const up = buildReadiness({ db: { ok: true, latencyMs: 3, timedOut: false }, ...degraded });
    expect(up.ready).toBe(true);
    expect(up.body).toMatchObject({ status: 'ready', database: 'up', uptimeSec: 61 });
    const down = buildReadiness({ db: { ok: false, latencyMs: 2000, timedOut: true }, ...degraded });
    expect(down.ready).toBe(false);
    expect(down.body).toMatchObject({ status: 'not_ready', database: 'down', dbTimedOut: true });
  });
});
