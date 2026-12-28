/**
 * T54: no paid-plan activation without confirmed real payment —
 * single source of truth.
 *
 * Before T54 subscribe() activated ANY plan instantly and wrote a
 * 'paid' invoice for paid plans with no gateway behind it: pro
 * benefits / lower commission for free, plus a fake paid record.
 * Policy until a real gateway is connected: a free plan
 * (monthlyPrice = 0) activates; a paid plan is refused in Arabic
 * writing ZERO rows (no subscription, no invoice). When payment
 * lands, activation must happen only on gateway confirmation and
 * only then may a 'paid' invoice be written. One benefit-active
 * subscription per user; an expired/future subscription grants
 * nothing (mine() and commission resolution share this window).
 */
export const SUBSCRIPTION_PLAN_NOT_FOUND_MESSAGE_AR =
  'هذه الباقة غير متاحة حاليًا';
export const SUBSCRIPTION_PAID_NOT_CONNECTED_MESSAGE_AR =
  'الدفع الإلكتروني للباقات المدفوعة لسا ما اتربط، ما بنقدر نفعّل الباقة قبل تأكيد دفع حقيقي';
export const SUBSCRIPTION_DUPLICATE_MESSAGE_AR =
  'عندك اشتراك فعّال حاليًا، ما بنقدر نفعّل اشتراك ثاني بنفس الوقت';
export const SUBSCRIPTION_USER_NOT_FOUND_MESSAGE_AR = 'الحساب غير موجود';
export const SUBSCRIPTION_DAYS = 30;

export function isPaidPlan(monthlyPrice: unknown): boolean {
  return Number(monthlyPrice) > 0;
}

/** Benefit window: active status AND started AND not yet ended. */
export function isBenefitActive(
  sub: { status: string; startsAt: Date; endsAt: Date },
  now: Date,
): boolean {
  return (
    sub.status === 'active' &&
    sub.startsAt.getTime() <= now.getTime() &&
    sub.endsAt.getTime() > now.getTime()
  );
}

export function subscriptionEndsAt(startsAt: Date): Date {
  return new Date(
    startsAt.getTime() + SUBSCRIPTION_DAYS * 24 * 60 * 60 * 1000,
  );
}
