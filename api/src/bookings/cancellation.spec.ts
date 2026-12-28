import {
  BadRequestException,
  ForbiddenException,
  INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';

function makePaidBookingHarness(hoursBeforeStart: number, escrowAmount = 180) {
  const now = new Date('2026-12-28T12:00:00.000Z');
  const startDate = new Date(now.getTime() + hoursBeforeStart * 3_600_000);
  const customerId = '11111111-1111-1111-1111-111111111111';
  const sellerId = '22222222-2222-2222-2222-222222222222';
  const strangerId = '33333333-3333-3333-3333-333333333333';
  const bookingId = '44444444-4444-4444-4444-444444444444';

  const state = {
    booking: {
      id: bookingId,
      customerId,
      status: 'confirmed',
      startDate,
      totalAmount: 200,
      currency: 'JOD',
      listing: { id: 'listing-1', sellerId, section: 'tourism' },
      payments: [
        {
          id: 'pay-1',
          amount: 200,
          escrowAmount,
          status: 'held_in_escrow',
        },
      ],
    },
    refunds: [] as Array<Record<string, unknown>>,
    payouts: [] as Array<Record<string, unknown>>,
  };

  const prismaMock = {
    booking: {
      findUnique: async ({ where }: any) =>
        where.id === bookingId ? state.booking : null,
      update: async ({ data }: any) => {
        Object.assign(state.booking, data);
        return state.booking;
      },
    },
    payment: {
      update: async ({ data }: any) => {
        state.booking.payments[0].status = data.status;
        return state.booking.payments[0];
      },
    },
    refund: {
      create: async ({ data }: any) => {
        state.refunds.push(data);
        return { id: `ref-${state.refunds.length}`, ...data };
      },
    },
    payout: {
      create: async ({ data }: any) => {
        state.payouts.push(data);
        return { id: `payout-${state.payouts.length}`, ...data };
      },
    },
  };

  const service = new BookingsService(prismaMock as unknown as PrismaService);
  return { service, state, now, customerId, sellerId, strangerId, bookingId };
}

describe('Paid Booking Cancellation Policy 100%/50%/0% (T35)', () => {
  it('>72h (96h) on 180 JOD escrow: 100% refund (180), 0 released, invariant holds, repeat cancel rejected with no duplicate ledger', async () => {
    const h = makePaidBookingHarness(96, 180);

    const preview = await h.service.cancelPreview(
      h.customerId,
      h.bookingId,
      h.now,
    );
    expect(preview.refundPercent).toBe(100);
    expect(preview.refundAmount).toBe(180);
    expect(preview.providerReleasedAmount).toBe(0);
    expect(preview.refundAmount + preview.providerReleasedAmount).toBe(
      preview.escrowAmount,
    );

    const result = await h.service.cancel(
      h.customerId,
      h.bookingId,
      { reason: 'plans_changed' },
      h.now,
    );
    expect(result.status).toBe('cancelled');
    expect(result.refundPercent).toBe(100);
    expect(result.refundAmount).toBe(180);
    expect(result.providerReleasedAmount).toBe(0);
    expect(result.refundAmount + result.providerReleasedAmount).toBe(180);
    expect(h.state.refunds).toEqual([
      { bookingId: h.bookingId, amount: 180, reason: 'plans_changed' },
    ]);
    expect(h.state.payouts).toEqual([]);

    // Repeat cancel must fail cleanly without creating duplicate ledger rows
    await expect(
      h.service.cancel(h.customerId, h.bookingId, {}, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.state.refunds).toHaveLength(1);
    expect(h.state.payouts).toHaveLength(0);
  });

  it('24-72h (48h) on 180 JOD escrow: 50% refund (90), 50% released to provider (90), 90+90=180', async () => {
    const h = makePaidBookingHarness(48, 180);

    const result = await h.service.cancel(
      h.customerId,
      h.bookingId,
      { reason: 'schedule_conflict' },
      h.now,
    );
    expect(result.status).toBe('cancelled');
    expect(result.refundPercent).toBe(50);
    expect(result.refundAmount).toBe(90);
    expect(result.providerReleasedAmount).toBe(90);
    expect(result.refundAmount + result.providerReleasedAmount).toBe(180);
    expect(h.state.refunds).toEqual([
      { bookingId: h.bookingId, amount: 90, reason: 'schedule_conflict' },
    ]);
    expect(h.state.payouts).toEqual([
      {
        userId: h.sellerId,
        bookingId: h.bookingId,
        amount: 90,
        kind: 'cancellation_compensation',
        status: 'pending',
      },
    ]);
  });

  it('<24h (12h) on 180 JOD escrow: 0% refund (0), 100% released to provider (180), 0+180=180', async () => {
    const h = makePaidBookingHarness(12, 180);

    const result = await h.service.cancel(
      h.customerId,
      h.bookingId,
      { reason: 'last_minute' },
      h.now,
    );
    expect(result.status).toBe('cancelled');
    expect(result.refundPercent).toBe(0);
    expect(result.refundAmount).toBe(0);
    expect(result.providerReleasedAmount).toBe(180);
    expect(result.refundAmount + result.providerReleasedAmount).toBe(180);
    expect(h.state.refunds).toEqual([]);
    expect(h.state.payouts).toEqual([
      {
        userId: h.sellerId,
        bookingId: h.bookingId,
        amount: 180,
        kind: 'cancellation_compensation',
        status: 'pending',
      },
    ]);
  });

  it('rejects cancelling a completed booking and enforces 403 for non-owner', async () => {
    const h = makePaidBookingHarness(96, 180);

    // 403 for non-owner on preview and cancel
    await expect(
      h.service.cancelPreview(h.strangerId, h.bookingId, h.now),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      h.service.cancel(h.strangerId, h.bookingId, {}, h.now),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Completed booking cannot be cancelled
    h.state.booking.status = 'completed';
    await expect(
      h.service.cancel(h.customerId, h.bookingId, {}, h.now),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(h.state.refunds).toHaveLength(0);
    expect(h.state.payouts).toHaveLength(0);
  });

  it('rejects unauthenticated requests with 401 on cancel-preview and cancel endpoints', async () => {
    const mod = await Test.createTestingModule({
      controllers: [BookingsController],
      providers: [
        BookingsService,
        AuthGuard,
        TokenService,
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();

    const app: INestApplication = mod.createNestApplication();
    await app.init();

    try {
      await request(app.getHttpServer())
        .get('/bookings/44444444-4444-4444-4444-444444444444/cancel-preview')
        .expect(401);
      await request(app.getHttpServer())
        .post('/bookings/44444444-4444-4444-4444-444444444444/cancel')
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
