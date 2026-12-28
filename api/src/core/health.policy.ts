/**
 * T67: deep readiness — single source. /health stays the public
 * liveness+summary shape; /ready is for hosting/load-balancer gates:
 * database must answer inside a timeout, optional integrations
 * (storage/push, waiting on Anas's accounts) are reported degraded
 * without blocking readiness and without leaking any secret/config.
 */
export const HEALTH_DB_TIMEOUT_MS = 2_000;

export interface DbCheck {
  ok: boolean;
  latencyMs: number;
  timedOut: boolean;
}

/** Race a check against a deadline so a hung DB cannot hang /ready. */
export async function checkWithTimeout(
  run: () => Promise<boolean>,
  timeoutMs: number = HEALTH_DB_TIMEOUT_MS,
  now: () => number = Date.now,
): Promise<DbCheck> {
  const startedAt = now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      run().then((ok) => ({ ok, timedOut: false })),
      new Promise<{ ok: boolean; timedOut: boolean }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, timedOut: true }), timeoutMs);
      }),
    ]);
    return { ...result, latencyMs: Math.max(0, now() - startedAt) };
  } catch {
    return { ok: false, timedOut: false, latencyMs: Math.max(0, now() - startedAt) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface ReadinessInput {
  db: DbCheck;
  storage: { provider: string; status: string };
  push: { provider: string; status: string };
  uptimeSec: number;
  timestamp?: string;
}

export function buildReadiness(input: ReadinessInput) {
  const ready = input.db.ok;
  return {
    ready,
    body: {
      status: ready ? 'ready' : 'not_ready',
      database: input.db.ok ? 'up' : 'down',
      dbLatencyMs: input.db.latencyMs,
      dbTimedOut: input.db.timedOut,
      services: { storage: input.storage, push: input.push },
      uptimeSec: Math.max(0, Math.floor(input.uptimeSec)),
      timestamp: input.timestamp ?? new Date().toISOString(),
    },
  };
}

/**
 * Single-flight wrapper: while one DB check is in flight (including
 * hung past its timeout), concurrent /health+/ready probes share it
 * instead of piling up queries against a struggling database. The
 * underlying Prisma query cannot be cancelled; this bounds it to one.
 */
export function createSharedDbCheck(timeoutMs: number = HEALTH_DB_TIMEOUT_MS) {
  let inFlight: Promise<boolean> | null = null;
  return (run: () => Promise<boolean>): Promise<DbCheck> => {
    if (!inFlight) {
      inFlight = run().finally(() => {
        inFlight = null;
      });
    }
    const shared = inFlight;
    return checkWithTimeout(() => shared, timeoutMs);
  };
}
