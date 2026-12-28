import { FixedWindowRateLimiter, isRateLimitExempt } from './rate-limit.policy.js';
describe('T65 global rate limit', () => {
  it('allows up to limit, then refuses with retry-after, resets next window', () => {
    const rl = new FixedWindowRateLimiter(3, 60_000);
    expect(rl.hit('1.1.1.1', 0).allowed).toBe(true);
    expect(rl.hit('1.1.1.1', 1000).remaining).toBe(1);
    expect(rl.hit('1.1.1.1', 2000).remaining).toBe(0);
    const blocked = rl.hit('1.1.1.1', 3000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(57);
    expect(rl.hit('2.2.2.2', 3000).allowed).toBe(true);
    expect(rl.hit('1.1.1.1', 60_000).allowed).toBe(true);
  });
  it('health exempt and key store capped', () => {
    expect(isRateLimitExempt('/health')).toBe(true);
    expect(isRateLimitExempt('/bookings')).toBe(false);
    const rl = new FixedWindowRateLimiter(600, 60_000, 5);
    for (let i = 0; i < 50; i++) rl.hit(`10.0.0.${i}`, i);
    expect(rl.size).toBeLessThanOrEqual(5);
  });
});
