import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { BANNED_USER_MESSAGE_AR } from '../admin/user-ban.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  isPaidPlan,
  SUBSCRIPTION_DUPLICATE_MESSAGE_AR,
  SUBSCRIPTION_PAID_NOT_CONNECTED_MESSAGE_AR,
  SUBSCRIPTION_PLAN_NOT_FOUND_MESSAGE_AR,
  SUBSCRIPTION_USER_NOT_FOUND_MESSAGE_AR,
  subscriptionEndsAt,
} from './subscription-activation.policy.js';

@Injectable()
export class SubscriptionsService {
  constructor(private prisma: PrismaService) {}

  async plans() {
    return this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { monthlyPrice: 'asc' },
    });
  }

  /**
   * T54: free plan activates; paid plan never activates and no
   * 'paid' invoice is written without gateway-confirmed payment.
   * Until payment is connected a paid attempt is refused in Arabic
   * with zero rows. Duplicate benefit-active subscriptions are
   * refused under a per-user advisory lock.
   */
  async subscribe(userId: string, planCode: string, now: Date = new Date()) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { isActive: true },
    });
    if (!user) {
      throw new BadRequestException(SUBSCRIPTION_USER_NOT_FOUND_MESSAGE_AR);
    }
    if (!user.isActive) {
      throw new ForbiddenException(BANNED_USER_MESSAGE_AR);
    }
    const plan =
      typeof planCode === 'string' && planCode
        ? await this.prisma.subscriptionPlan.findUnique({
            where: { code: planCode },
          })
        : null;
    if (!plan || !plan.isActive) {
      throw new BadRequestException(SUBSCRIPTION_PLAN_NOT_FOUND_MESSAGE_AR);
    }
    if (isPaidPlan(plan.monthlyPrice)) {
      throw new ForbiddenException(
        SUBSCRIPTION_PAID_NOT_CONNECTED_MESSAGE_AR,
      );
    }
    const subscription = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'subscription:' + userId}))`;
      const existing = await tx.subscription.findFirst({
        where: {
          userId,
          status: 'active',
          startsAt: { lte: now },
          endsAt: { gt: now },
        },
        select: { id: true },
      });
      if (existing) {
        throw new HttpException(SUBSCRIPTION_DUPLICATE_MESSAGE_AR, 409);
      }
      return tx.subscription.create({
        data: {
          userId,
          planId: plan.id,
          status: 'active',
          startsAt: now,
          endsAt: subscriptionEndsAt(now),
        },
      });
    });
    return { subscription, plan };
  }

  /** Only benefit-active subscriptions: expired grants nothing. */
  async mine(userId: string, now: Date = new Date()) {
    return this.prisma.subscription.findMany({
      where: {
        userId,
        status: 'active',
        startsAt: { lte: now },
        endsAt: { gt: now },
      },
      include: { plan: true },
      orderBy: { createdAt: 'desc' },
    });
  }
}
