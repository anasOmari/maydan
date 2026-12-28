import {
  DEFAULT_PRODUCTION_CORS_ORIGINS,
  isOriginAllowedInProduction,
  parseProductionCorsOrigins,
} from './cors.config.js';

describe('cors.config', () => {
  it('defaults production origins strictly to sooqflare.com domains', () => {
    const allowed = parseProductionCorsOrigins('');
    expect(allowed).toEqual([...DEFAULT_PRODUCTION_CORS_ORIGINS]);
    expect(isOriginAllowedInProduction('https://sooqflare.com', allowed)).toBe(
      true,
    );
    expect(
      isOriginAllowedInProduction('https://admin.sooqflare.com', allowed),
    ).toBe(true);
    expect(
      isOriginAllowedInProduction('https://www.sooqflare.com', allowed),
    ).toBe(true);
    expect(isOriginAllowedInProduction(undefined, allowed)).toBe(true);
    expect(isOriginAllowedInProduction('https://evil.example.com', allowed)).toBe(
      false,
    );
    expect(
      isOriginAllowedInProduction('https://sooqflare.com.evil.com', allowed),
    ).toBe(false);
  });
});
