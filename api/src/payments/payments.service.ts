import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class PaymentsService {
  constructor(private prisma: PrismaService) {}

  async payBooking(customerId: string, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { listing: true },
    });
    if (!booking || booking.customerId !== customerId) {
      throw new BadRequestException('Booking not found');
    }
    if (booking.status !== 'pending_payment') {
      throw new BadRequestException('Booking already paid');
    }
    const rate = await this.prisma.commissionRate.findUnique({
      where: {
        section_plan: { section: booking.listing.section, plan: 'basic' },
      },
    });
    const percent = Number(rate?.percent ?? 0);
    const amount = Number(booking.totalAmount);
    const commission = Math.round(amount * percent) / 100;
    const sellerNet = amount - commission;

    const payment = await this.prisma.payment.create({
      data: {
        bookingId: booking.id,
        amount,
        escrowAmount: sellerNet,
        status: 'held_in_escrow',
        gateway: 'mock',
      },
    });
    await this.prisma.booking.update({
      where: { id: booking.id },
      data: { status: 'confirmed' },
    });
    return {
      payment,
      commissionPercent: percent,
      commissionAmount: commission,
      sellerNetAmount: sellerNet,
    };
  }
}
