import type { CorsOptions } from '@nestjs/common/interfaces/external/cors-options.interface.js';

export const DEFAULT_PRODUCTION_CORS_ORIGINS = [
  'https://sooqflare.com',
  'https://www.sooqflare.com',
  'https://admin.sooqflare.com',
  'https://api.sooqflare.com',
] as const;

export function parseProductionCorsOrigins(raw?: string): string[] {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return [...DEFAULT_PRODUCTION_CORS_ORIGINS];
  }
  const list = trimmed
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => o.length > 0);
  return list.length > 0 ? list : [...DEFAULT_PRODUCTION_CORS_ORIGINS];
}

export function isOriginAllowedInProduction(
  origin: string | undefined,
  allowedOrigins: readonly string[],
): boolean {
  // Non-browser clients (mobile apps, curl, Railway healthchecks) send no Origin.
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  return allowedOrigins.includes(normalized);
}

/**
 * Production CORS restricts browser origins strictly to sooqflare.com domains
 * (or the explicit CORS_ORIGINS allowlist). Non-production allows local dev.
 */
export function resolveCorsOptions(
  nodeEnv = process.env.NODE_ENV,
  corsOriginsEnv = process.env.CORS_ORIGINS,
): CorsOptions {
  if (nodeEnv !== 'production') {
    return { origin: true, credentials: true };
  }

  const allowedOrigins = parseProductionCorsOrigins(corsOriginsEnv);
  return {
    credentials: true,
    origin: (origin, callback) => {
      if (isOriginAllowedInProduction(origin, allowedOrigins)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
  };
}
