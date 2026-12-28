import { BadRequestException, HttpException, Injectable } from '@nestjs/common';
import {
  BOOKING_EXPIRED_MESSAGE_AR,
  isStalePending,
  pendingPaymentCutoff,
  stalePendingWhere,
} from '../bookings/booking-expiry.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  PAYMENT_UNAVAILABLE_MESSAGE_AR,
  resolvePaymentGateway,
} from './payment-gateway.policy.js';
import {
  COMMISSION_RATE_MISSING_MESSAGE_AR,
  resolveCommissionPlan,
} from './commission-plan.policy.js';

@Injectable()
export class PaymentsService {
  constructor(private prisma: PrismaService) {}

  async payBooking(customerId: string, bookingId: string, now: Date = new Date()) {
    // T69: production has no real gateway adapter yet — refuse
    // Arabic 503 before ANY read/write, so no payment row is
    // created and the booking is untouched (zero state change).
    if (!resolvePaymentGateway().allowed) {
      throw new HttpException(PAYMENT_UNAVAILABLE_MESSAGE_AR, 503);
    }
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    // T49: a checkout older than the payment TTL has expired. Persist
    // the expiry (conditional, idempotent) and refuse the late payment
    // in Arabic instead of confirming a booking whose dates may
    // already have been rebooked by someone else.
    if (isStalePending(booking.status, booking.createdAt, now)) {
      const expired = await this.prisma.booking.updateMany({
        where: stalePendingWhere(now, { id: booking.id }),
        data: { status: 'cancelled' },
      });
      if (expired.count === 0) {
        // A payment that started inside the TTL confirmed it first;
        // do not claim this booking was cancelled/expired.
        const current = await this.prisma.booking.findUnique({
          where: { id: booking.id },
          select: { status: true },
        });
        if (current && current.status !== 'cancelled') {
          throw new BadRequestException('Booking already paid');
        }
      }
      throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
    }
    if (booking.status !== 'pending_payment') {
      throw new BadRequestException('Booking already paid');
    }
    // T55: commission follows the seller's real plan. 'pro' only
    // for a benefit-active paid subscription in this section with
    // its own paid invoice; expired/unpaid/wrong-section = basic.
    const sellerSubs = await this.prisma.subscription.findMany({
      where: {
        userId: booking.listing.sellerId,
        status: 'active',
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      include: { plan: true, invoices: true },
      orderBy: { endsAt: 'desc' },
    });
    // Evaluate ALL benefit-active subs (Codex review): picking the
    // latest-ending one first could hide a valid in-section pro.
    const commissionPlan = sellerSubs.some(
      (sub) =>
        resolveCommissionPlan(sub, booking.listing.section, now) === 'pro',
    )
      ? 'pro'
      : 'basic';
    const rate = await this.prisma.commissionRate.findUnique({
      where: {
        section_plan: {
          section: booking.listing.section,
          plan: commissionPlan,
        },
      },
    });
    // T55: a missing rate row must never silently mean 0% — refuse
    // before claiming the booking or writing any payment row.
    if (!rate) {
      throw new BadRequestException(COMMISSION_RATE_MISSING_MESSAGE_AR);
    }
    const percent = Number(rate.percent);
    const amount = Number(booking.totalAmount);
    const commission = Math.round(amount * percent) / 100;
    const sellerNet = amount - commission;

    // T49: claim + payment row in ONE transaction. The claim is a
    // conditional update (still pending AND within TTL), the mirror
    // image of the expiry predicate, so payment confirmation and
    // expiry can never both win on the same row: whichever commits
    // first makes the other's update match zero rows. A zero-row
    // claim creates no payment row and charges nothing.
    const payment = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.booking.updateMany({
        where: {
          id: booking.id,
          customerId,
          status: 'pending_payment',
          createdAt: { gte: pendingPaymentCutoff(now) },
        },
        data: { status: 'confirmed' },
      });
      if (claimed.count === 0) {
        const current = await tx.booking.findUnique({
          where: { id: booking.id },
          select: { status: true, createdAt: true },
        });
        if (
          current &&
          (current.status === 'cancelled' ||
            isStalePending(current.status, current.createdAt, now))
        ) {
          throw new BadRequestException(BOOKING_EXPIRED_MESSAGE_AR);
        }
        throw new BadRequestException('Booking already paid');
      }
      return tx.payment.create({
        data: {
          bookingId: booking.id,
          amount,
          escrowAmount: sellerNet,
          status: 'held_in_escrow',
          gateway: 'mock',
        },
      });
    });
    return {
      payment,
      commissionPlan,
      commissionPercent: percent,
      commissionAmount: commission,
      sellerNetAmount: sellerNet,
    };
  }
}
