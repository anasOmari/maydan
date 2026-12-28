import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class SubscriptionsService {
  constructor(private prisma: PrismaService) {}

  async plans() {
    return this.prisma.subscriptionPlan.findMany({
      orderBy: { monthlyPrice: 'asc' },
    });
  }

  async subscribe(userId: string, planCode: string) {
    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: planCode },
    });
    if (!plan) throw new BadRequestException('Plan not found');
    const startsAt = new Date();
    const endsAt = new Date(startsAt.getTime() + 30 * 24 * 60 * 60 * 1000);
    const sub = await this.prisma.subscription.create({
      data: { userId, planId: plan.id, status: 'active', startsAt, endsAt },
    });
    if (Number(plan.monthlyPrice) > 0) {
      await this.prisma.subscriptionInvoice.create({
        data: {
          subscriptionId: sub.id,
          amount: plan.monthlyPrice,
          status: 'paid',
          paidAt: startsAt,
        },
      });
    }
    return { subscription: sub, plan };
  }

  async mine(userId: string) {
    return this.prisma.subscription.findMany({
      where: { userId, status: 'active' },
      include: { plan: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
