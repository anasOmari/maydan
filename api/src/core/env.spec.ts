import { validateEnv } from './env.policy.js';
describe('T64 env validation fail-fast', () => {
  it('dev defaults pass; production requires db + strong jwt', () => {
    expect(validateEnv({})).toMatchObject({ port: 3000, rateLimitPerMin: 600 });
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(() => validateEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(validateEnv({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://x', JWT_SECRET: 'x'.repeat(32), PORT: '8080' }).port).toBe(8080);
  });
  it('invalid values refused, secret values never echoed', () => {
    expect(() => validateEnv({ PORT: '99999' })).toThrow(/PORT/);
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
    expect(() => validateEnv({ RATE_LIMIT_PER_MIN: '5' })).toThrow(/RATE_LIMIT_PER_MIN/);
    try {
      validateEnv({ NODE_ENV: 'production', DATABASE_URL: 'mysql://secret-host', JWT_SECRET: 'tinysecret' });
      throw new Error('should have thrown');
    } catch (e: any) {
      expect(e.message).not.toContain('secret-host');
      expect(e.message).not.toContain('tinysecret');
    }
  });
});
