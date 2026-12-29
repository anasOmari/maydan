import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import {
  SESSION_RATE_LIMIT_MESSAGE_AR,
  SessionAbuseLimiter,
  type SessionEndpoint,
} from './session-abuse.policy.js';

/**
 * T78: strict per-IP + per-token-fingerprint cap on the session
 * endpoints (refresh/logout). One guard instance per application, so
 * its windows are the app's windows. The raw token is only hashed
 * inside the policy — never logged, never echoed in the 429 body.
 * Arabic 429 in the error contract + Retry-After header.
 */
@Injectable()
export class SessionRateLimitGuard implements CanActivate {
  private readonly limiter = new SessionAbuseLimiter();

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const path = String(req.path ?? req.url ?? '').split('?')[0];
    const endpoint: SessionEndpoint = path.endsWith('/logout')
      ? 'logout'
      : 'refresh';
    const ip = String(req.ip ?? req.socket?.remoteAddress ?? 'unknown');
    const decision = this.limiter.hit(endpoint, ip, req.body?.refreshToken);
    if (!decision.allowed) {
      res.setHeader?.('Retry-After', String(decision.retryAfterSec));
      throw new HttpException(
        {
          message: SESSION_RATE_LIMIT_MESSAGE_AR,
          retryAfterSec: decision.retryAfterSec,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return true;
  }
}
