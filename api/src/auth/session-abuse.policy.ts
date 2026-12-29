import { createHash } from 'crypto';
import { FixedWindowRateLimiter } from '../core/rate-limit.policy.js';

/**
 * T78: strict abuse cap for POST /auth/refresh and /auth/logout.
 *
 * Before T78 both endpoints were only under the global 600/min per-IP
 * flood guard: a stolen/old refresh token could be probed hundreds of
 * times a minute (each probe is a DB lookup, and reuse probes trigger
 * session revocation), and logout could be hammered the same way.
 *
 * Two fixed windows (60s), both must allow:
 * - per IP, shared across refresh+logout: 30/min. A legitimate client
 *   refreshes at most once per 15-minute access-token lifetime (plus
 *   retries); 30/min still leaves room for shared mobile NAT in Jordan
 *   while cutting probing 20x vs the global guard.
 * - per hashed token fingerprint, per endpoint: 10/min. The raw token
 *   is NEVER stored or logged — only its SHA-256 fingerprint is a map
 *   key. One legitimate refresh (or a few retries after a network drop)
 *   is far below this; hammering one token is cut off.
 *
 * In-memory = per instance, same documented limitation as T65; move to
 * Redis when scaling past one instance.
 */
export const SESSION_ABUSE_WINDOW_MS = 60_000;
export const SESSION_ABUSE_PER_IP_PER_MIN = 30;
export const SESSION_ABUSE_PER_TOKEN_PER_MIN = 10;
export const SESSION_RATE_LIMIT_MESSAGE_AR =
  'محاولات كثيرة على الجلسة، انتظر قليلًا ثم حاول مجددًا.';

export type SessionEndpoint = 'refresh' | 'logout';

/** SHA-256 fingerprint of the presented token; raw token never kept. */
export function sessionTokenFingerprint(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : '';
  return createHash('sha256').update(value || 'missing').digest('hex');
}

export interface SessionAbuseDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export class SessionAbuseLimiter {
  private readonly byIp = new FixedWindowRateLimiter(
    SESSION_ABUSE_PER_IP_PER_MIN,
    SESSION_ABUSE_WINDOW_MS,
  );
  private readonly byToken = new FixedWindowRateLimiter(
    SESSION_ABUSE_PER_TOKEN_PER_MIN,
    SESSION_ABUSE_WINDOW_MS,
  );

  hit(
    endpoint: SessionEndpoint,
    ip: string,
    rawToken: unknown,
    now = Date.now(),
  ): SessionAbuseDecision {
    const ipHit = this.byIp.hit(`ip:${ip}`, now);
    if (!ipHit.allowed) {
      return { allowed: false, retryAfterSec: ipHit.retryAfterSec };
    }
    const tokenHit = this.byToken.hit(
      `fp:${endpoint}:${sessionTokenFingerprint(rawToken)}`,
      now,
    );
    if (!tokenHit.allowed) {
      return { allowed: false, retryAfterSec: tokenHit.retryAfterSec };
    }
    return { allowed: true, retryAfterSec: 0 };
  }
}
