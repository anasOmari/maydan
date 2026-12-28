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
      include: { listing: true },
    });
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
