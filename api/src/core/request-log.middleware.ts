import { Injectable, NestMiddleware } from '@nestjs/common';
import {
  buildRequestLogLine,
  REQUEST_ID_HEADER,
  resolveRequestId,
} from './request-log.policy.js';

/**
 * T66: earliest hook (middleware runs before guards), so even guard
 * rejections (401/429) carry a request-id and one JSON log line.
 * Also used directly in main.ts for static /uploads, which bypasses
 * Nest middleware.
 */
export function requestLogHandler(req: any, res: any, next: any): void {
  // Static /uploads falls through to Nest when a file is missing:
  // never assign a second id or register a second log line.
  if (req.__maydanRequestLog) return next();
  req.__maydanRequestLog = true;
  const startedAt = Date.now();
  const requestId = resolveRequestId(req.headers?.[REQUEST_ID_HEADER]);
  req.requestId = requestId;
  res.setHeader?.(REQUEST_ID_HEADER, requestId);
  let logged = false;
  const logOnce = () => {
    if (logged) return;
    logged = true;
    process.stdout.write(
      buildRequestLogLine({
        requestId,
        method: req.method,
        path: req.originalUrl ?? req.url ?? req.path ?? '/',
        status: res.statusCode ?? 0,
        durationMs: Date.now() - startedAt,
      }) + '\n',
    );
  };
  res.once?.('finish', logOnce);
  res.once?.('close', logOnce);
  next();
}

@Injectable()
export class RequestLogMiddleware implements NestMiddleware {
  use(req: any, res: any, next: any): void {
    requestLogHandler(req, res, next);
  }
}
