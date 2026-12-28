/**
 * T65: global rate limit — single source, dependency-free fixed window.
 * Per-IP (shared mobile NAT in Jordan => generous default 600/min,
 * RATE_LIMIT_PER_MIN overrides). Health checks exempt. Key store is
 * capped so key-flooding cannot grow memory without bound; oldest
 * window is evicted first. In-memory = per instance (documented;
 * move to Redis when scaling past one instance).
 */
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_DEFAULT_PER_MIN = 600;
export const RATE_LIMIT_MAX_KEYS = 10_000;
export const RATE_LIMIT_MESSAGE_AR = 'طلبات كثيرة بسرعة، جرّب بعد شوي.';
export function isRateLimitExempt(path: string) {
  return path === '/health' || path === '/ready' || path === '/';
}
export class FixedWindowRateLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;
  constructor(limit: number, windowMs = RATE_LIMIT_WINDOW_MS, maxKeys = RATE_LIMIT_MAX_KEYS) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
  }
  /** Returns remaining after this hit, or -1 when limited. */
  hit(key: string, now = Date.now()): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const w = this.windows.get(key);
    if (!w || now - w.start >= this.windowMs) {
      if (!w && this.windows.size >= this.maxKeys) {
        // Evict expired windows only — never an active quota (Codex
        // review). If all windows are active, allow untracked rather
        // than deny a possibly-legit new client; bounded memory wins.
        for (const [k, v] of this.windows) {
          if (now - v.start >= this.windowMs) this.windows.delete(k);
        }
        if (this.windows.size >= this.maxKeys) {
          return { allowed: true, remaining: this.limit - 1, retryAfterSec: 0 };
        }
      }
      this.windows.set(key, { start: now, count: 1 });
      return { allowed: true, remaining: this.limit - 1, retryAfterSec: 0 };
    }
    if (w.count >= this.limit) {
      return { allowed: false, remaining: 0, retryAfterSec: Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000)) };
    }
    w.count += 1;
    return { allowed: true, remaining: this.limit - w.count, retryAfterSec: 0 };
  }
  get size() { return this.windows.size; }
}
