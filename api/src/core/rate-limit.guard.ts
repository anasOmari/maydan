import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { validateEnv } from './env.policy.js';
import { FixedWindowRateLimiter, isRateLimitExempt, RATE_LIMIT_MESSAGE_AR } from './rate-limit.policy.js';

/** T65: global per-IP flood guard (APP_GUARD). Arabic 429 + Retry-After. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly limiter = getGlobalRateLimiter();
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const path = String(req.path ?? req.url ?? '').split('?')[0];
    if (isRateLimitExempt(path)) return true;
    const key = String(req.ip ?? req.socket?.remoteAddress ?? 'unknown');
    const r = this.limiter.hit(key);
    res.setHeader?.('X-RateLimit-Remaining', String(r.remaining));
    if (!r.allowed) {
      res.setHeader?.('Retry-After', String(r.retryAfterSec));
      throw new HttpException(RATE_LIMIT_MESSAGE_AR, HttpStatus.TOO_MANY_REQUESTS);
    }
    return true;
  }
}

let shared: FixedWindowRateLimiter | undefined;
/** One limiter for the guard AND static /uploads middleware (main.ts),
 *  so static downloads cannot bypass the global limit. */
export function getGlobalRateLimiter(): FixedWindowRateLimiter {
  shared ??= new FixedWindowRateLimiter(validateEnv(process.env).rateLimitPerMin);
  return shared;
}
