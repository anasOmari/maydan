import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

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

  async complete(customerId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { payments: true, listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    if (booking.status !== 'confirmed') {
      throw new BadRequestException('Booking is not confirmed');
    }
    await this.prisma.booking.update({
      where: { id: bookingId },
      data: { status: 'completed' },
    });
    for (const payment of booking.payments) {
      if (payment.status === 'held_in_escrow') {
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: { status: 'released' },
        });
        await this.prisma.payout.create({
          data: {
            userId: booking.listing.sellerId,
            bookingId: booking.id,
            amount: payment.escrowAmount ?? payment.amount,
            kind: 'booking_escrow',
            status: 'pending',
          },
        });
      }
    }
    return { bookingId, status: 'completed', escrow: 'released' };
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
