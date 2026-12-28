import { HttpException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PAYMENT_UNAVAILABLE_MESSAGE_AR,
  resolvePaymentGateway,
} from './payment-gateway.policy.js';
import { PaymentsService } from './payments.service.js';

/** T69: mock payment impossible in production, zero state change. */
const now = new Date('2027-01-01T12:00:00.000Z');

function makeHarness() {
  const calls = { reads: 0, writes: 0 };
  const state = { payments: [] as Array<Record<string, any>>, bookingStatus: 'pending_payment' };
  const prisma: any = {
    booking: {
      findUnique: async () => {
        calls.reads += 1;
        return {
          id: 'b1', customerId: 'c1', status: state.bookingStatus,
          createdAt: now, totalAmount: 200,
          listing: { section: 'farm', sellerId: 's1' },
        };
      },
      updateMany: async () => {
        calls.writes += 1;
        state.bookingStatus = 'confirmed';
        return { count: 1 };
      },
    },
    subscription: { findMany: async () => [] },
    commissionRate: { findUnique: async () => ({ percent: 7 }) },
    $transaction: async (fn: any) =>
      fn({
        booking: prisma.booking,
        payment: {
          create: async ({ data }: any) => {
            calls.writes += 1;
            state.payments.push(data);
            return { id: 'p1', ...data };
          },
        },
      }),
  };
  return { calls, state, service: new PaymentsService(prisma as PrismaService) };
}

describe('T69 production payment guard', () => {
  const original = process.env.NODE_ENV;
  afterEach(() => {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  });

  it('policy: mock only outside production; env claims do not enable prod', () => {
    expect(resolvePaymentGateway({ NODE_ENV: 'development' })).toEqual({
      allowed: true, gateway: 'mock', reason: 'mock_non_production',
    });
    expect(resolvePaymentGateway({ NODE_ENV: 'test' }).allowed).toBe(true);
    expect(resolvePaymentGateway({}).allowed).toBe(true);
    expect(resolvePaymentGateway({ NODE_ENV: 'production' })).toEqual({
      allowed: false, gateway: null, reason: 'no_real_gateway_adapter',
    });
    // Reserved env names alone cannot charge anyone: still refused.
    expect(
      resolvePaymentGateway({
        NODE_ENV: 'production',
        PAYMENT_GATEWAY: 'cliq',
        PAYMENT_GATEWAY_API_KEY: 'x',
      }).allowed,
    ).toBe(false);
  });

  it('production payBooking: Arabic 503, zero reads/writes, booking untouched', async () => {
    process.env.NODE_ENV = 'production';
    const h = makeHarness();
    const err: any = await h.service.payBooking('c1', 'b1', now).catch((e) => e);
    expect(err).toBeInstanceOf(HttpException);
    expect(err.getStatus()).toBe(503);
    expect(err.message).toBe(PAYMENT_UNAVAILABLE_MESSAGE_AR);
    expect(h.calls).toEqual({ reads: 0, writes: 0 });
    expect(h.state.payments).toHaveLength(0);
    expect(h.state.bookingStatus).toBe('pending_payment');
  });

  it('non-production unchanged: mock held_in_escrow still works', async () => {
    process.env.NODE_ENV = 'test';
    const h = makeHarness();
    const result: any = await h.service.payBooking('c1', 'b1', now);
    expect(result.payment.gateway).toBe('mock');
    expect(result.payment.status).toBe('held_in_escrow');
    expect(h.state.bookingStatus).toBe('confirmed');
  });
});
