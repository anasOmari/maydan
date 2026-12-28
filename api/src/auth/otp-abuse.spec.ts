import { BadRequestException, HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';
import {
  isAtOtpRequestLimit,
  isValidJordanPhone,
  MAX_OTP_REQUESTS_PER_WINDOW,
  OTP_RATE_LIMIT_MESSAGE_AR,
  OTP_SMS_UNAVAILABLE_MESSAGE_AR,
  resolveOtpDelivery,
  shouldLogOtpCode,
} from './otp-abuse.policy.js';

/**
 * T51 OTP request cap. In-memory Prisma mock honoring phone/purpose/
 * createdAt-gt counting and serializing $transaction callbacks to
 * simulate the per-phone advisory lock. Real PostgreSQL advisory-lock
 * behavior is only proven on staging/CI with a DB.
 */
function makeHarness() {
  const now = new Date('2027-01-01T12:00:00.000Z');
  const phone = '+962791234567';
  const state = { otps: [] as Array<Record<string, any>>, locks: 0 };
  let seq = 0;
  let chain: Promise<unknown> = Promise.resolve();

  const otpClient = {
    count: async ({ where }: any) =>
      state.otps.filter(
        (o) =>
          o.phone === where.phone &&
          o.purpose === where.purpose &&
          o.createdAt > where.createdAt.gt,
      ).length,
    create: async ({ data }: any) => {
      const row = { id: `otp-${++seq}`, attempts: 0, consumedAt: null, createdAt: now, ...data };
      state.otps.push(row);
      return row;
    },
  };
  const prisma: any = {
    user: { findUnique: async () => null },
    otpCode: otpClient,
    $transaction: (fn: any) => {
      const run = chain.then(() =>
        fn({
          otpCode: otpClient,
          $queryRaw: async () => {
            state.locks += 1;
            return [];
          },
        }),
      );
      chain = run.catch(() => undefined);
      return run;
    },
  };
  const service = new AuthService(
    prisma as PrismaService,
    {} as never,
  );
  return { now, phone, state, service };
}

describe('OTP request abuse cap (T51)', () => {
  it('policy: cap 3 per 10 minutes, Jordan phone shape, no prod logging', () => {
    expect(MAX_OTP_REQUESTS_PER_WINDOW).toBe(3);
    expect(isAtOtpRequestLimit(2)).toBe(false);
    expect(isAtOtpRequestLimit(3)).toBe(true);
    expect(isValidJordanPhone('+962791234567')).toBe(true);
    expect(isValidJordanPhone('0791234567')).toBe(false);
    expect(isValidJordanPhone('+96279123456')).toBe(false);
    expect(isValidJordanPhone(123 as never)).toBe(false);
    expect(shouldLogOtpCode('production')).toBe(false);
    expect(shouldLogOtpCode('development')).toBe(true);
    expect(shouldLogOtpCode(undefined)).toBe(true);
  });

  it('3 requests succeed, the 4th is refused 429 Arabic and writes nothing', async () => {
    const h = makeHarness();
    for (let i = 0; i < 3; i++) {
      await expect(h.service.requestOtp(h.phone, h.now)).resolves.toEqual({
        sent: true,
      });
    }
    expect(h.state.otps).toHaveLength(3);
    const err: any = await h.service
      .requestOtp(h.phone, h.now)
      .catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(429);
    expect(err.message).toBe(OTP_RATE_LIMIT_MESSAGE_AR);
    expect(h.state.otps).toHaveLength(3);
  });

  it('consumed/expired rows still count; a code exactly 10 minutes old does not', async () => {
    const h = makeHarness();
    h.state.otps.push(
      { phone: h.phone, purpose: 'login', createdAt: new Date(h.now.getTime() - 9 * 60000), consumedAt: h.now },
      { phone: h.phone, purpose: 'login', createdAt: new Date(h.now.getTime() - 5 * 60000), consumedAt: null },
      { phone: h.phone, purpose: 'login', createdAt: new Date(h.now.getTime() - 10 * 60000), consumedAt: null },
    );
    // Only 2 inside the window -> one more allowed, then capped.
    await h.service.requestOtp(h.phone, h.now);
    expect(h.state.otps).toHaveLength(4);
    await expect(h.service.requestOtp(h.phone, h.now)).rejects.toBeInstanceOf(
      HttpException,
    );
    expect(h.state.otps).toHaveLength(4);
  });

  it('another phone is unaffected; invalid phone refused Arabic 400 with no row', async () => {
    const h = makeHarness();
    for (let i = 0; i < 3; i++) await h.service.requestOtp(h.phone, h.now);
    await expect(
      h.service.requestOtp('+962788765432', h.now),
    ).resolves.toEqual({ sent: true });
    await expect(h.service.requestOtp('0791234567', h.now)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(h.state.otps).toHaveLength(4);
  });

  it('two concurrent requests at the cap edge: exactly one succeeds', async () => {
    const h = makeHarness();
    await h.service.requestOtp(h.phone, h.now);
    await h.service.requestOtp(h.phone, h.now);
    const results = await Promise.allSettled([
      h.service.requestOtp(h.phone, h.now),
      h.service.requestOtp(h.phone, h.now),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(h.state.otps).toHaveLength(3);
  });
});

describe('T70 production OTP guard', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
    vi.restoreAllMocks();
  });

  it('policy: dev log outside production; env claims do not enable prod', () => {
    expect(resolveOtpDelivery({ NODE_ENV: 'development' })).toEqual({
      allowed: true, channel: 'dev_log', reason: 'dev_log_non_production',
    });
    expect(resolveOtpDelivery({ NODE_ENV: 'production' })).toEqual({
      allowed: false, channel: null, reason: 'no_sms_adapter',
    });
    expect(
      resolveOtpDelivery({
        NODE_ENV: 'production', SMS_PROVIDER: 'x', SMS_API_KEY: 'y',
      }).allowed,
    ).toBe(false);
    expect(shouldLogOtpCode('production')).toBe(false);
  });

  it('production requestOtp: Arabic 503, no OTP row, code never logged', async () => {
    process.env.NODE_ENV = 'production';
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const h = makeHarness();
    const err: any = await h.service.requestOtp(h.phone, h.now).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(503);
    expect(err.message).toBe(OTP_SMS_UNAVAILABLE_MESSAGE_AR);
    expect(h.state.otps).toHaveLength(0);
    expect(h.state.locks).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  it('non-production unchanged: row created and code logged for dev', async () => {
    process.env.NODE_ENV = 'test';
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const h = makeHarness();
    await expect(h.service.requestOtp(h.phone, h.now)).resolves.toEqual({ sent: true });
    expect(h.state.otps).toHaveLength(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toMatch(/OTP for \+962791234567: \d{6}/);
  });
});
