import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  calculateTourismDelegateSplit,
  TourismDelegateSplit,
} from './commission.calculator.js';

@Injectable()
export class BookingsService {
  constructor(private prisma: PrismaService) {}

  async create(customerId: string, body: any) {
    const listing = await this.prisma.listing.findUnique({
      where: { id: body.listingId },
    });
    if (!listing || listing.status !== 'active') {
      throw new BadRequestException('Listing not available');
    }
    if (listing.sellerId === customerId) {
      throw new BadRequestException('Cannot book your own listing');
    }
    const total = Number(listing.price) * (body.quantity || 1);
    return this.prisma.booking.create({
      data: {
        listingId: listing.id,
        customerId,
        startDate: body.startDate ? new Date(body.startDate) : null,
        endDate: body.endDate ? new Date(body.endDate) : null,
        guests: body.guests || null,
        quantity: body.quantity || 1,
        totalAmount: total,
        status: 'pending_payment',
        priceSnapshot: listing.price,
      },
    });
  }

  async mine(customerId: string) {
    return this.prisma.booking.findMany({
      where: { customerId },
      orderBy: { createdAt: 'desc' },
      include: { listing: true, refunds: true },
    });
  }

  // Cancellation policy (approved 2026-12-28): refund 100% when cancelling
  // 72+ hours before start, 50% between 24 and 72 hours, 0% under 24 hours.
  // Unpaid bookings (pending_payment) cancel with no refund record.
  async cancel(customerId: string, bookingId: string, body: any) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    if (!['pending_payment', 'confirmed'].includes(booking.status)) {
      throw new BadRequestException('Booking cannot be cancelled');
    }
    const paid = booking.status === 'confirmed';
    const hoursToStart = booking.startDate
      ? (booking.startDate.getTime() - Date.now()) / 3_600_000
      : Number.POSITIVE_INFINITY;
    const refundPercent = !paid
      ? 0
      : hoursToStart >= 72
        ? 100
        : hoursToStart >= 24
          ? 50
          : 0;
    const total = Number(booking.totalAmount);
    const refundAmount = Math.round(total * refundPercent) / 100;
    const reason =
      typeof body?.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 300)
        : 'customer_cancelled';

    if (refundAmount > 0) {
      await this.prisma.refund.create({
        data: { bookingId: booking.id, amount: refundAmount, reason },
      });
    }
    for (const payment of booking.payments) {
      if (payment.status !== 'held_in_escrow') continue;
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { status: 'refunded' },
      });
      // The non-refunded share of the escrow compensates the seller.
      const sellerShare =
        Math.round(Number(payment.escrowAmount) * (100 - refundPercent)) / 100;
      if (sellerShare > 0) {
        await this.prisma.payout.create({
          data: {
            userId: booking.listing.sellerId,
            bookingId: booking.id,
            amount: sellerShare,
            kind: 'cancellation_compensation',
            status: 'pending',
          },
        });
      }
    }
    const status = refundPercent === 100 ? 'refunded' : 'cancelled';
    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status },
    });
    return {
      bookingId: booking.id,
      status,
      refundPercent,
      refundAmount,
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
    if (!['confirmed', 'in_progress'].includes(booking.status)) {
      throw new BadRequestException(
        'Task cannot be completed in its current status',
      );
    }
    return this.settleCompletedBooking(booking);
  }

  async complete(customerId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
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
