/**
 * T55: commission rate follows the seller's REAL plan — single
 * source of truth.
 *
 * Before T55 payBooking always charged the 'basic' rate (a paying
 * pro seller never got the lower commission he paid for) and a
 * missing commission_rates row silently meant 0% commission.
 * Policy: 'pro' only for a benefit-active (active, started, not
 * expired) paid subscription in the SAME non-null section as the
 * listing, carrying its own paid invoice for at least the plan
 * price paid inside that subscription's window (a renewal is a new
 * subscription and needs its own invoice). Everything else —
 * free, expired, future, wrong section, unpaid — is 'basic'.
 * NOTE: pre-T54 dev rows could carry fake 'paid' invoices; there
 * is no live deployment yet, and any such rows must be purged
 * before launch (T54 stops new ones being written).
 */
export const COMMISSION_RATE_MISSING_MESSAGE_AR =
  'إعدادات العمولة غير مكتملة حاليًا، ما بنقدر نكمل الدفع. تواصل مع الدعم';

export type CommissionPlan = 'basic' | 'pro';

export interface CommissionSubscription {
  status: string;
  startsAt: Date;
  endsAt: Date;
  plan: { section: string | null; monthlyPrice: unknown };
  invoices: { status: string; amount: unknown; paidAt: Date | null }[];
}

export function resolveCommissionPlan(
  sub: CommissionSubscription | null | undefined,
  listingSection: string,
  now: Date,
): CommissionPlan {
  if (!sub || !listingSection) return 'basic';
  if (sub.status !== 'active') return 'basic';
  if (sub.startsAt.getTime() > now.getTime()) return 'basic';
  if (sub.endsAt.getTime() <= now.getTime()) return 'basic';
  if (!sub.plan.section || sub.plan.section !== listingSection) {
    return 'basic';
  }
  const price = Number(sub.plan.monthlyPrice);
  if (!(price > 0)) return 'basic';
  const paid = sub.invoices.some(
    (inv) =>
      inv.status === 'paid' &&
      Number(inv.amount) >= price &&
      inv.paidAt !== null &&
      inv.paidAt.getTime() >= sub.startsAt.getTime() &&
      inv.paidAt.getTime() < sub.endsAt.getTime() &&
      inv.paidAt.getTime() <= now.getTime(),
  );
  return paid ? 'pro' : 'basic';
}
