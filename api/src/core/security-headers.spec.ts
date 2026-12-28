import { APP_FILTER } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from '../auth/auth.controller.js';
import { AuthService } from '../auth/auth.service.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ErrorContractFilter, expressErrorHandler } from './error-contract.filter.js';
import { normalizeError } from './error-contract.policy.js';
import {
  JSON_BODY_LIMIT,
  JSON_BODY_LIMIT_BYTES,
  SECURITY_HEADERS,
  securityHeadersHandler,
} from './security-headers.policy.js';

/** T71: security headers + body limit policy + 413 contract. */
describe('T71 security headers and body limit', () => {
  it('header values are the strict API set', () => {
    expect(SECURITY_HEADERS['x-content-type-options']).toBe('nosniff');
    expect(SECURITY_HEADERS['x-frame-options']).toBe('DENY');
    expect(SECURITY_HEADERS['referrer-policy']).toBe('no-referrer');
    expect(SECURITY_HEADERS['content-security-policy']).toContain("default-src 'none'");
    expect(SECURITY_HEADERS['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('handler sets every header once and strips x-powered-by', () => {
    const set: Record<string, string> = {};
    const removed: string[] = [];
    const req: any = {};
    const res: any = {
      setHeader: (k: string, v: string) => { set[k] = v; },
      removeHeader: (k: string) => { removed.push(k); },
    };
    let nexts = 0;
    securityHeadersHandler(req, res, () => { nexts += 1; });
    securityHeadersHandler(req, res, () => { nexts += 1; });
    expect(nexts).toBe(2);
    expect(set).toEqual({ ...SECURITY_HEADERS });
    expect(removed).toEqual(['x-powered-by']);
  });

  it('body limit is 256kb and 413 leaves in the T68 Arabic contract', () => {
    expect(JSON_BODY_LIMIT).toBe('256kb');
    expect(JSON_BODY_LIMIT_BYTES).toBe(256 * 1024);
    const body = normalizeError(413, undefined, {
      requestId: 'trace-12345678', path: '/auth/otp/request',
      timestamp: '2026-12-28T00:00:00.000Z',
    });
    expect(body.statusCode).toBe(413);
    expect(body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(body.message).toMatch(/[\u0600-\u06FF]/);
    expect(body.requestId).toBe('trace-12345678');
  });

  it('only the exact safe 503 messages pass; other 5xx stays generic', () => {
    const ctx = { requestId: 'trace-12345678', path: '/payments' };
    expect(normalizeError(503, 'الدفع غير متاح حاليًا، جرّب بعد شوي.', ctx).message)
      .toBe('الدفع غير متاح حاليًا، جرّب بعد شوي.');
    const leak = normalizeError(503, 'بوابة الدفع hunter2 عند 10.0.0.1', ctx);
    expect(JSON.stringify(leak)).not.toContain('hunter2');
  });
});

describe('T71 HTTP level (Express, main.ts wiring order)', () => {
  it('oversized JSON -> 413 Arabic contract + security headers; normal OTP prod -> 503', async () => {
    const original = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    const mod = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        AuthService,
        { provide: TokenService, useValue: {} },
        { provide: PrismaService, useValue: { user: { findUnique: async () => null } } },
        { provide: APP_FILTER, useClass: ErrorContractFilter },
      ],
    }).compile();
    const app = mod.createNestApplication<NestExpressApplication>();
    // Same order as main.ts: disable fingerprint, body limit,
    // security headers, contract error handler, then init/listen.
    app.disable('x-powered-by');
    app.useBodyParser('json', { limit: JSON_BODY_LIMIT });
    app.useBodyParser('urlencoded', { limit: JSON_BODY_LIMIT, extended: true });
    app.use(securityHeadersHandler);
    app.use(expressErrorHandler);
    await app.init();
    try {
      const big = await request(app.getHttpServer())
        .post('/auth/otp/request')
        .send({ phone: '+962791234567', pad: 'x'.repeat(300_000) })
        .expect(413);
      expect(big.body.code).toBe('PAYLOAD_TOO_LARGE');
      expect(big.body.message).toMatch(/[\u0600-\u06FF]/);
      expect(big.body.requestId).toBeTruthy();
      expect(big.headers['x-content-type-options']).toBe('nosniff');
      expect(big.headers['x-frame-options']).toBe('DENY');
      expect(big.headers['content-security-policy']).toContain("default-src 'none'");
      expect(big.headers['x-powered-by']).toBeUndefined();

      const otp = await request(app.getHttpServer())
        .post('/auth/otp/request')
        .send({ phone: '+962791234567' })
        .expect(503);
      expect(otp.body.code).toBe('SERVICE_UNAVAILABLE');
      expect(otp.body.message).toBe('خدمة رمز التحقق غير متاحة حاليًا، جرّب بعد شوي.');
      expect(otp.headers['referrer-policy']).toBe('no-referrer');
    } finally {
      await app.close();
      if (original === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = original;
    }
  });
});
