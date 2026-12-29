import { describe, expect, it } from 'vitest';
import {
  SESSION_ABUSE_PER_IP_PER_MIN,
  SESSION_ABUSE_PER_TOKEN_PER_MIN,
  SESSION_RATE_LIMIT_MESSAGE_AR,
  SessionAbuseLimiter,
  sessionTokenFingerprint,
} from './session-abuse.policy.js';

/** T78: strict refresh/logout abuse cap (unit level; HTTP in contract). */
describe('T78 session abuse limiter', () => {
  it('legitimate single refresh and a few retries pass', () => {
    const limiter = new SessionAbuseLimiter();
    for (let i = 0; i < 3; i++) {
      expect(limiter.hit('refresh', '1.2.3.4', 'real-token', i * 1000).allowed).toBe(true);
    }
    expect(limiter.hit('logout', '1.2.3.4', 'real-token', 4000).allowed).toBe(true);
  });

  it('hammering one token fingerprint is cut off, other tokens unaffected', () => {
    const limiter = new SessionAbuseLimiter();
    for (let i = 0; i < SESSION_ABUSE_PER_TOKEN_PER_MIN; i++) {
      expect(limiter.hit('refresh', '1.2.3.4', 'victim-token', i).allowed).toBe(true);
    }
    const blocked = limiter.hit('refresh', '5.6.7.8', 'victim-token', 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    // Same IP, different token: still allowed (fingerprint bucket).
    expect(limiter.hit('refresh', '1.2.3.4', 'other-token', 1000).allowed).toBe(true);
    // Logout bucket is separate from refresh for the same token.
    expect(limiter.hit('logout', '1.2.3.4', 'victim-token', 1000).allowed).toBe(true);
    // Window resets.
    expect(limiter.hit('refresh', '1.2.3.4', 'victim-token', 60_000).allowed).toBe(true);
  });

  it('per-IP cap is shared across refresh+logout and distinct tokens', () => {
    const limiter = new SessionAbuseLimiter();
    for (let i = 0; i < SESSION_ABUSE_PER_IP_PER_MIN; i++) {
      const endpoint = i % 2 === 0 ? 'refresh' : 'logout';
      expect(limiter.hit(endpoint, '9.9.9.9', `token-${i}`, i).allowed).toBe(true);
    }
    expect(limiter.hit('refresh', '9.9.9.9', 'fresh-token', 1000).allowed).toBe(false);
    expect(limiter.hit('refresh', '8.8.8.8', 'fresh-token', 1000).allowed).toBe(true);
  });

  it('fingerprint is a hash, never the raw token; message is Arabic', () => {
    const fp = sessionTokenFingerprint('super-secret-refresh-token');
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(fp).not.toContain('super-secret');
    expect(sessionTokenFingerprint('super-secret-refresh-token')).toBe(fp);
    expect(sessionTokenFingerprint(undefined)).toBe(sessionTokenFingerprint(''));
    expect(SESSION_RATE_LIMIT_MESSAGE_AR).toMatch(/[؀-ۿ]/);
  });
});
