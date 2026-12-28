import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { mkdirSync } from 'fs';
import { join } from 'path';
import { AppModule } from './app.module.js';
import { resolveCorsOptions } from './core/cors.config.js';
import { validateEnv } from './core/env.policy.js';
import { getGlobalRateLimiter } from './core/rate-limit.guard.js';
import { RATE_LIMIT_MESSAGE_AR } from './core/rate-limit.policy.js';
import { requestLogHandler } from './core/request-log.middleware.js';
import { expressErrorHandler } from './core/error-contract.filter.js';
import {
  JSON_BODY_LIMIT,
  securityHeadersHandler,
} from './core/security-headers.policy.js';

async function bootstrap() {
  // T64: fail fast on bad/missing production env (names only, no
  // secret values in the error) before opening any port.
  const env = validateEnv(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // T71: no framework fingerprint; JSON/urlencoded bodies capped
  // (file uploads keep their own 5MB multer limit). Oversized
  // bodies surface as 413 through the T68 error handler below.
  app.disable('x-powered-by');
  app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: JSON_BODY_LIMIT, extended: true });
  // T64: SIGTERM/SIGINT run module destroy hooks (Prisma disconnect)
  // instead of dropping in-flight requests on deploy/restart.
  app.enableShutdownHooks();
  if (env.trustProxy) {
    // Only when TRUST_PROXY=1 (exactly one trusted hosting proxy in
    // front): req.ip = real client for the T65 rate limit. Default
    // off so a directly-reachable app cannot be IP-spoofed via XFF.
    app.set('trust proxy', 1);
  }
  app.enableCors(resolveCorsOptions());
  const uploadsDir = join(process.cwd(), 'uploads');
  mkdirSync(uploadsDir, { recursive: true });
  // Static files bypass Nest guards, so rate-limit /uploads with the
  // same shared limiter before serving them.
  const limiter = getGlobalRateLimiter();
  app.use('/uploads', securityHeadersHandler, requestLogHandler, (req: any, res: any, next: any) => {
    const r = limiter.hit(String(req.ip ?? req.socket?.remoteAddress ?? 'unknown'));
    if (!r.allowed) {
      res.setHeader('Retry-After', String(r.retryAfterSec));
      return res.status(429).json({ statusCode: 429, code: 'TOO_MANY_REQUESTS', message: RATE_LIMIT_MESSAGE_AR, requestId: req.requestId, timestamp: new Date().toISOString(), path: '/uploads' });
    }
    return next();
  });
  app.useStaticAssets(uploadsDir, { prefix: '/uploads/' });
  // T68/T71: static/body-parser errors (incl. 413) in contract shape.
  app.use(expressErrorHandler);
  await app.listen(env.port);
}
await bootstrap();
