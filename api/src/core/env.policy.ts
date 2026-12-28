/**
 * T64: environment validation — fail fast at boot, single source.
 * Errors name variables only, never echo values (secrets stay secret).
 * Optional integrations (SMS/payment/storage/push) stay optional by
 * design: they degrade cleanly and launch waits on account setup.
 */
export interface ValidatedEnv {
  nodeEnv: string;
  port: number;
  rateLimitPerMin: number;
  trustProxy: boolean;
}
const NODE_ENVS = ['development', 'test', 'production'];
export function validateEnv(env: Record<string, string | undefined>): ValidatedEnv {
  const problems: string[] = [];
  const nodeEnv = (env.NODE_ENV ?? 'development').trim();
  if (!NODE_ENVS.includes(nodeEnv)) problems.push('NODE_ENV must be development|test|production');
  const prod = nodeEnv === 'production';
  let port = 3000;
  if (env.PORT !== undefined && env.PORT.trim() !== '') {
    port = Number(env.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('PORT must be an integer 1-65535');
  }
  let rateLimitPerMin = 600;
  if (env.RATE_LIMIT_PER_MIN !== undefined && env.RATE_LIMIT_PER_MIN.trim() !== '') {
    rateLimitPerMin = Number(env.RATE_LIMIT_PER_MIN);
    if (!Number.isInteger(rateLimitPerMin) || rateLimitPerMin < 10 || rateLimitPerMin > 100000)
      problems.push('RATE_LIMIT_PER_MIN must be an integer 10-100000');
  }
  const trustProxyRaw = (env.TRUST_PROXY ?? '0').trim();
  if (!['0', '1'].includes(trustProxyRaw)) problems.push('TRUST_PROXY must be 0 or 1');
  if (prod) {
    const db = (env.DATABASE_URL ?? '').trim();
    if (!/^postgres(ql)?:\/\//.test(db)) problems.push('DATABASE_URL is required in production (postgres://...)');
    if ((env.JWT_SECRET ?? '').trim().length < 32) problems.push('JWT_SECRET is required in production (min 32 chars)');
    for (const name of ['API_BASE_URL'] as const) {
      const v = (env[name] ?? '').trim();
      if (v && !v.startsWith('https://')) problems.push(`${name} must be https:// in production`);
    }
    const cors = (env.CORS_ORIGINS ?? '').trim();
    if (cors && cors.split(',').some((o) => !o.trim().startsWith('https://')))
      problems.push('CORS_ORIGINS entries must all be https:// in production');
  }
  if (problems.length) throw new Error(`Invalid environment: ${problems.join('; ')}`);
  return { nodeEnv, port, rateLimitPerMin, trustProxy: trustProxyRaw === '1' };
}
