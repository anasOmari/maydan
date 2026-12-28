import { ForbiddenException, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard.js';
import { TokenService } from '../auth/token.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BookingsController } from './bookings.controller.js';
import { BookingsService } from './bookings.service.js';
import { calculateTourismDelegateSplit } from './commission.calculator.js';

describe('Tourism Delegate Flow & 15% Commission Split (T34)', () => {
  it('computes exact tourism split: 200 JOD gross, 10% platform (20), 180 net, 15% delegate (27), 153 office remainder', () => {
    const split = calculateTourismDelegateSplit({
      grossAmount: 200,
      netAmount: 180,
    });
    expect(split).toEqual({
      grossAmount: 200,
      platformCommission: 20,
      netAmount: 180,
      delegateCommissionPercent: 15,
      delegateCommission: 27,
      officeRemainder: 153,
    });
    expect(
      split.platformCommission + split.delegateCommission + split.officeRemainder,
    ).toBe(split.grossAmount);
  });

  it('assigns, accepts, completes tourism booking and records auditable 15% delegate + office remainder payouts', async () => {
    const officeId = '11111111-1111-1111-1111-111111111111';
    const delegateId = '22222222-2222-2222-2222-222222222222';
    const strangerId = '33333333-3333-3333-3333-333333333333';
    const bookingId = '44444444-4444-4444-4444-444444444444';

    const state = {
      booking: {
        id: bookingId,
        customerId: '55555555-5555-5555-5555-555555555555',
        delegateId: null as string | null,
        status: 'confirmed',
        currency: 'JOD',
        totalAmount: 200,
        listing: {
          id: '66666666-6666-6666-6666-666666666666',
          sellerId: officeId,
          section: 'tourism',
          title: 'رحلة وادي رم',
        },
        payments: [
          {
            id: '77777777-7777-7777-7777-777777777777',
            amount: 200,
            escrowAmount: 180, // after 10% tourism basic platform commission
            status: 'held_in_escrow',
          },
        ],
      },
      payouts: [] as Array<Record<string, unknown>>,
    };

    const prismaMock = {
      // CI fix: later tasks wrapped writes in $transaction with advisory
      // locks; run the callback against this same mock.
      $transaction: async (fn: any) => fn(prismaMock),
      $queryRaw: async () => [],
      booking: {
        findUnique: async ({ where }: any) =>
          where.id === bookingId ? state.booking : null,
        update: async ({ data }: any) => {
          Object.assign(state.booking, data);
          return state.booking;
        },
        // T63: atomic delegate-accept claim via conditional updateMany.
        updateMany: async ({ where, data }: any) => {
          if (
            where.id !== bookingId ||
            (where.status !== undefined && state.booking.status !== where.status)
          ) {
            return { count: 0 };
          }
          Object.assign(state.booking, data);
          return { count: 1 };
        },
      },
      user: {
        findUnique: async ({ where }: any) =>
          where.id === delegateId
            ? {
                id: delegateId,
                isActive: true,
                deletedAt: null,
                delegateProfile: { isActive: true },
              }
            : null,
      },
      payment: {
        update: async ({ data }: any) => {
          state.booking.payments[0].status = data.status;
          return state.booking.payments[0];
        },
        // T62: escrow release claims each held payment conditionally.
        updateMany: async ({ where, data }: any) => {
          const row = state.booking.payments.find(
            (p: any) => p.id === where.id,
          );
          if (!row || (where.status && row.status !== where.status)) {
            return { count: 0 };
          }
          Object.assign(row, data);
          return { count: 1 };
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

    // 403: non-owner cannot assign delegate
    await expect(
      service.assignDelegate(strangerId, bookingId, delegateId),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Office assigns delegate
    const assigned = await service.assignDelegate(officeId, bookingId, delegateId);
    expect(assigned.delegateId).toBe(delegateId);

    // 403: non-assigned user cannot accept or complete
    await expect(
      service.acceptDelegateTask(strangerId, bookingId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.completeDelegateTask(strangerId, bookingId),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Delegate accepts -> in_progress
    const accepted = await service.acceptDelegateTask(delegateId, bookingId);
    expect(accepted.status).toBe('in_progress');

    // Delegate completes -> completed + released + 2 auditable payouts
    const completed = await service.completeDelegateTask(delegateId, bookingId);
    expect(completed.status).toBe('completed');
    expect(completed.escrow).toBe('released');
    expect(completed.settlement).toEqual({
      grossAmount: 200,
      platformCommission: 20,
      netAmount: 180,
      delegateCommissionPercent: 15,
      delegateCommission: 27,
      officeRemainder: 153,
      currency: 'JOD',
    });
    expect(state.payouts).toEqual([
      {
        userId: delegateId,
        bookingId,
        amount: 27,
        kind: 'delegate_commission',
        status: 'pending',
      },
      {
        userId: officeId,
        bookingId,
        amount: 153,
        kind: 'tourism_office_net',
        status: 'pending',
      },
    ]);
  });

  it('rejects unauthenticated requests with 401 on delegate endpoints', async () => {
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
        .get('/bookings/delegate/tasks')
        .expect(401);
      await request(app.getHttpServer())
        .post('/bookings/44444444-4444-4444-4444-444444444444/assign-delegate')
        .send({ delegateId: '22222222-2222-2222-2222-222222222222' })
        .expect(401);
      await request(app.getHttpServer())
        .post('/bookings/44444444-4444-4444-4444-444444444444/delegate/accept')
        .expect(401);
      await request(app.getHttpServer())
        .post('/bookings/44444444-4444-4444-4444-444444444444/delegate/complete')
        .expect(401);
    } finally {
      await app.close();
    }
  });
});
