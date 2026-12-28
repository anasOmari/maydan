import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { calculateCancellationSettlement } from './cancellation.calculator.js';
import {
  calculateTourismDelegateSplit,
  TourismDelegateSplit,
} from './commission.calculator.js';
import {
  blockingOverlapWhere,
  BOOKING_CONFLICT_MESSAGE_AR,
  parseBookingRequest,
} from './booking-overlap.policy.js';
import { DISPUTE_ALLOWED_BOOKING_STATUSES } from './dispute.policy.js';
import {
  BOOKING_EXPIRED_MESSAGE_AR,
  isStalePending,
  stalePendingWhere,
} from './booking-expiry.policy.js';
import {
  activePendingWhere,
  isAtPendingLimit,
  PENDING_LIMIT_MESSAGE_AR,
} from './booking-pending-limit.policy.js';

@Injectable()
export class BookingsService {
  constructor(private prisma: PrismaService) {}

  async create(customerId: string, body: any, now?: Date) {
    const customer = await this.prisma.user.findUnique({
      where: { id: customerId },
      select: { isActive: true },
    });
    if (customer && !customer.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    // T48: strict dates/quantity/guests/listingId (400 Arabic) before
    // any database write; raw body values never reach Prisma.
    const request = parseBookingRequest(body, now ?? new Date());

    // T48: check + create in ONE transaction holding a row lock on the
    // listing (SELECT ... FOR UPDATE), so two concurrent requests for
    // the same dates cannot both pass the overlap check. The lock is
    // per-listing: other listings book in parallel.
    // T50: the customer row is locked FIRST (consistent lock order:
    // customer, then listing; no other path locks either row), so
    // concurrent creates by the same customer on DIFFERENT listings
    // serialize before the pending-cap count and cannot both pass it.
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${customerId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM listings WHERE id = ${request.listingId}::uuid FOR UPDATE`;
      // T50: expiry/cap decisions use the time AFTER lock waits, so a
      // pending that crossed the TTL while this request queued no
      // longer counts or blocks. An injected `now` (tests) is honored
      // exactly.
      const at = now ?? new Date();
      const listing = await tx.listing.findUnique({
        where: { id: request.listingId },
        include: { seller: { select: { isActive: true } } },
      });
      if (!listing || listing.status !== 'active' || !listing.seller?.isActive) {
        throw new BadRequestException('Listing not available');
      }
      if (listing.sellerId === customerId) {
        throw new BadRequestException('Cannot book your own listing');
      }
      // T49: lazy expiry under the same listing lock — stale unpaid
      // bookings for this listing release their dates before the
      // overlap check, so an abandoned checkout cannot block anyone.
      // Conditional updateMany: only still-pending, older-than-TTL
      // rows move; a concurrently confirmed booking is untouched.
      await tx.booking.updateMany({
        where: stalePendingWhere(at, { listingId: listing.id }),
        data: { status: 'cancelled' },
      });
      // T50: enforce the fresh-pending cap. The count only matches
      // createdAt >= cutoff, so the customer's stale pendings on other
      // listings never eat a slot (they expire via mine()/their own
      // listing path/admin sweep, T49) and confirmed/paid/cancelled
      // never count. Deliberately no customer-wide expiry update here:
      // locking booking rows across listings inside create() could
      // deadlock two customers expiring each other's stale rows under
      // different listing locks (Codex review). Refusal writes no
      // booking (rollback also undoes the listing expiry above — the
      // next attempt re-expires; same as the existing T48 409 path).
      const activePending = await tx.booking.count({
        where: activePendingWhere(customerId, at),
      });
      if (isAtPendingLimit(activePending)) {
        throw new HttpException(
          PENDING_LIMIT_MESSAGE_AR,
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
      if (request.dates) {
        const conflict = await tx.booking.findFirst({
          where: blockingOverlapWhere(listing.id, request.dates),
          select: { id: true },
        });
        if (conflict) {
          throw new ConflictException(BOOKING_CONFLICT_MESSAGE_AR);
        }
      }
      const total = Number(listing.price) * request.quantity;
      return tx.booking.create({
        data: {
          listingId: listing.id,
          customerId,
          startDate: request.dates?.startDate ?? null,
          endDate: request.dates?.endDate ?? null,
          guests: request.guests,
          quantity: request.quantity,
          totalAmount: total,
          status: 'pending_payment',
          priceSnapshot: listing.price,
        },
      });
    });
  }

  /**
   * T49: expire every stale pending_payment booking (optionally
   * scoped). Idempotent: the conditional update only matches rows
   * still pending and older than the TTL, so repeats are no-ops and
   * paid/confirmed/in_progress/disputed rows never move. Returns how
   * many bookings expired. No refund/payout rows: nothing was paid.
   */
  async expireStalePendingBookings(
    now: Date = new Date(),
    scope: Record<string, unknown> = {},
  ): Promise<number> {
    const result = await this.prisma.booking.updateMany({
      where: stalePendingWhere(now, scope),
      data: { status: 'cancelled' },
    });
    return result.count;
  }

  async mine(customerId: string, now: Date = new Date()) {
    // T49: never show the owner a dead checkout as still payable.
    await this.expireStalePendingBookings(now, { customerId });
    return this.prisma.booking.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      include: { listing: true, refunds: true },
    });
  }

  async cancelPreview(customerId: string, bookingId: string, now?: Date) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.customerId !== customerId) {
      throw new ForbiddenException(
        'Only the booking owner can view cancellation details',
      );
    }
    // T49: an expired checkout is already cancelled; say so in Arabic
    // instead of quoting a cancellation settlement for it.
    const at = now ?? new Date();
    if (isStalePending(booking.status, booking.createdAt, at)) {
      const expiredCount = await this.expireStalePendingBookings(at, {
        id: booking.id,
      });
      if (expiredCount === 0) {
        // Confirmed by an in-TTL payment first; not an expiry.
        const current = await this.prisma.booking.findUnique({
          where: { id: booking.id },
          select: { status: true },
        });
        if (current && current.status !== 'cancelled') {
          throw new BadRequestException('Booking cannot be cancelled');
        }
      }
      throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
    }
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new BadRequestException('Booking cannot be cancelled');
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    const paid = booking.status === 'confirmed' && heldPayments.length > 0;
    const settlement = calculateCancellationSettlement({
      paid,
      escrowAmount,
      startDate: booking.startDate,
      now,
    });

    return {
      bookingId: booking.id,
      ...settlement,
      currency: booking.currency,
    };
  }

  // Cancellation policy (approved 2026-12-28):
  // >72h before start -> 100% refund, 24..72h -> 50% refund, <24h -> 0% refund.
  // Refund + providerReleasedAmount === escrowAmount. Idempotent against repeats.
  async cancel(customerId: string, bookingId: string, body: any, now?: Date) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.customerId !== customerId) {
      throw new ForbiddenException(
        'Only the booking owner can cancel this booking',
      );
    }
    // T49: already expired by age — persist the expiry, no settlement.
    const at = now ?? new Date();
    if (isStalePending(booking.status, booking.createdAt, at)) {
      const expiredCount = await this.expireStalePendingBookings(at, {
        id: booking.id,
      });
      if (expiredCount === 0) {
        // Confirmed by an in-TTL payment first; not an expiry.
        const current = await this.prisma.booking.findUnique({
          where: { id: booking.id },
          select: { status: true },
        });
        if (current && current.status !== 'cancelled') {
          throw new BadRequestException('Booking cannot be cancelled');
        }
      }
      throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
    }
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new BadRequestException(
        'Booking is already cancelled or completed',
      );
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    const paid = booking.status === 'confirmed' && heldPayments.length > 0;
    const settlement = calculateCancellationSettlement({
      paid,
      escrowAmount,
      startDate: booking.startDate,
      now,
    });
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 300)
        : 'customer_cancelled';

    if (settlement.refundAmount > 0) {
      await this.prisma.refund.create({
        data: {
          bookingId: booking.id,
          amount: settlement.refundAmount,
          reason,
        },
      });
    }

    if (settlement.providerReleasedAmount > 0) {
      await this.prisma.payout.create({
        data: {
          userId: booking.listing.sellerId,
          bookingId: booking.id,
          amount: settlement.providerReleasedAmount,
          kind: 'cancellation_compensation',
          status: 'pending',
        },
      });
    }

    for (const payment of heldPayments) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: settlement.refundPercent === 100 ? 'refunded' : 'released',
        },
      });
    }

    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'cancelled' },
    });

    return {
      bookingId: booking.id,
      status: 'cancelled',
      escrowAmount: settlement.escrowAmount,
      hoursRemaining: settlement.hoursRemaining,
      refundPercent: settlement.refundPercent,
      refundAmount: settlement.refundAmount,
      providerReleasedAmount: settlement.providerReleasedAmount,
      currency: booking.currency,
    };
  }

  async assignDelegate(
    officeUserId: string,
    bookingId: string,
    delegateUserId: string,
  ) {
    const cleanDelegateId =
      typeof delegateUserId === 'string' ? delegateUserId.trim() : '';
    if (!cleanDelegateId) {
      throw new BadRequestException('delegateId is required');
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.listing.sellerId !== officeUserId) {
      throw new ForbiddenException(
        'Only the tourism office owner can assign a delegate',
      );
    }
    if (booking.listing.section !== 'tourism') {
      throw new BadRequestException(
        'Delegate assignment is only available for tourism bookings',
      );
    }
    if (booking.status !== 'confirmed') {
      throw new BadRequestException(
        'Booking must be confirmed before assigning a delegate',
      );
    }
    if (cleanDelegateId === officeUserId) {
      throw new BadRequestException(
        'Tourism office owner cannot be assigned as delegate',
      );
    }

    const delegateUser = await this.prisma.user.findUnique({
      where: { id: cleanDelegateId },
      include: { delegateProfile: true },
    });
    if (!delegateUser || !delegateUser.isActive) {
      throw new BadRequestException('Delegate user not found or inactive');
    }
    if (delegateUser.delegateProfile && !delegateUser.delegateProfile.isActive) {
      throw new BadRequestException('Delegate profile is inactive');
    }

    return this.prisma.booking.update({
      where: { id: booking.id },
      data: { delegateId: cleanDelegateId },
      include: { listing: true },
    });
  }

  async delegateTasks(delegateUserId: string) {
    const [bookings, payouts] = await Promise.all([
      this.prisma.booking.findMany({
        where: { delegateId: delegateUserId },
        orderBy: { createdAt: 'desc' },
        include: { listing: true },
      }),
      this.prisma.payout.findMany({
        where: { userId: delegateUserId, kind: 'delegate_commission' },
      }),
    ]);

    const payoutByBooking = new Map(
      payouts
        .filter((p) => p.bookingId)
        .map((p) => [p.bookingId as string, Number(p.amount)]),
    );

    return bookings.map((b) => ({
      ...b,
      delegatePayoutAmount: payoutByBooking.get(b.id) ?? null,
    }));
  }

  async acceptDelegateTask(delegateUserId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.delegateId !== delegateUserId) {
      throw new ForbiddenException(
        'Only the assigned delegate can accept this task',
      );
    }
    if (booking.status !== 'confirmed') {
      throw new BadRequestException(
        'Task can only be accepted while confirmed',
      );
    }
    return this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'in_progress' },
      include: { listing: true },
    });
  }

  async completeDelegateTask(delegateUserId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }
    if (booking.delegateId !== delegateUserId) {
      throw new ForbiddenException(
        'Only the assigned delegate can complete this task',
      );
    }
    if (booking.status === 'disputed') {
      throw new BadRequestException(
        'Cannot complete a booking with an open dispute',
      );
    }
    if (!['confirmed', 'in_progress'].includes(booking.status)) {
      throw new BadRequestException(
        'Task cannot be completed in its current status',
      );
    }
    return this.settleCompletedBooking(booking);
  }

  async openDispute(actorId: string, bookingId: string, body: any) {
    const reason =
      typeof body?.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
    if (reason.length < 5) {
      throw new BadRequestException('Dispute reason must be at least 5 characters');
    }

    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true, payments: true },
    });
    if (!booking) {
      throw new NotFoundException('Booking not found');
    }

    const isCustomer = booking.customerId === actorId;
    const isProvider = booking.listing.sellerId === actorId;
    if (!isCustomer && !isProvider) {
      throw new ForbiddenException(
        'Only a booking party can open a dispute',
      );
    }

    if (booking.status === 'disputed') {
      throw new BadRequestException('Dispute already open for this booking');
    }
    if (
      !DISPUTE_ALLOWED_BOOKING_STATUSES.includes(
        booking.status as (typeof DISPUTE_ALLOWED_BOOKING_STATUSES)[number],
      )
    ) {
      throw new BadRequestException(
        'Dispute can only be opened on a paid active booking',
      );
    }

    const heldPayments = booking.payments.filter(
      (p) => p.status === 'held_in_escrow',
    );
    const escrowAmount = heldPayments.reduce(
      (sum, p) => sum + Number(p.escrowAmount ?? p.amount),
      0,
    );
    if (heldPayments.length === 0 || escrowAmount <= 0) {
      throw new BadRequestException('No held escrow found for this booking');
    }

    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'disputed' },
    });

    await this.prisma.adminAuditLog.create({
      data: {
        adminId: actorId,
        action: 'dispute.opened',
        entity: 'booking_dispute',
        entityId: booking.id,
        details: {
          reason,
          openedBy: actorId,
          party: isCustomer ? 'customer' : 'provider',
          escrowAmount,
          openedAt: new Date().toISOString(),
        },
      },
    });

    return {
      bookingId: booking.id,
      status: 'disputed',
      escrowAmount,
      currency: booking.currency,
      reason,
    };
  }

  async complete(customerId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    if (booking.status === 'disputed') {
      throw new BadRequestException(
        'Cannot complete a booking with an open dispute',
      );
    }
    if (!['confirmed', 'in_progress'].includes(booking.status)) {
      throw new BadRequestException('Booking is not confirmed');
    }
    return this.settleCompletedBooking(booking);
  }

  private async settleCompletedBooking(booking: {
    id: string;
    delegateId: string | null;
    currency: string;
    listing: { sellerId: string; section: string };
    payments: Array<{
      id: string;
      status: string;
      amount: any;
      escrowAmount: any;
    }>;
  }) {
    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'completed' },
    });

    let settlement: TourismDelegateSplit | null = null;

    for (const payment of booking.payments) {
      if (payment.status !== 'held_in_escrow') continue;
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'released' },
      });

      const grossAmount = Number(payment.amount);
      const netAmount = Number(payment.escrowAmount ?? payment.amount);

      if (booking.listing.section === 'tourism' && booking.delegateId) {
        settlement = calculateTourismDelegateSplit({ grossAmount, netAmount });
        await this.prisma.payout.create({
          data: {
            userId: booking.delegateId,
            bookingId: booking.id,
            amount: settlement.delegateCommission,
            kind: 'delegate_commission',
            status: 'pending',
          },
        });
        await this.prisma.payout.create({
          data: {
            userId: booking.listing.sellerId,
            bookingId: booking.id,
            amount: settlement.officeRemainder,
            kind: 'tourism_office_net',
            status: 'pending',
          },
        });
      } else {
        await this.prisma.payout.create({
          data: {
            userId: booking.listing.sellerId,
            bookingId: booking.id,
            amount: netAmount,
            kind: 'booking_escrow',
            status: 'pending',
          },
        });
      }
    }

    return {
      bookingId: booking.id,
      status: 'completed',
      escrow: 'released',
      ...(settlement
        ? { settlement: { ...settlement, currency: booking.currency } }
        : {}),
    };
  }

  async review(customerId: string, bookingId: string, body: any) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    if (booking.status !== 'completed') {
      throw new BadRequestException('Review only after completion');
    }
    return this.prisma.review.create({
      data: {
        bookingId,
        customerId,
        rating: body.rating,
        comment: body.comment || null,
      },
    });
  }
}
