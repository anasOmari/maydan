import { pendingPaymentCutoff } from './booking-expiry.policy.js';

/**
 * T50: cap on fresh pending_payment bookings per customer — single
 * source of truth.
 *
 * Since T48 a pending_payment booking blocks its dates, and since T49
 * it only frees them after the 30-minute payment window. Without a
 * cap, one account could create unlimited fresh pendings across many
 * farms/trips and renew them as they expire, locking competitors'
 * dates without ever paying. Policy: at most
 * MAX_ACTIVE_PENDING_BOOKINGS fresh pendings per customer; the next
 * create is refused (429, Arabic) and writes nothing. A slot frees
 * when a pending is paid, cancelled, or expires under T49.
 *
 * All sections count toward the same cap, including dateless market
 * orders: they are also unpaid pending_payment rows and abusable the
 * same way. Confirmed/paid/cancelled/completed/disputed/refunded
 * never count. Stale pendings never count either: the count only
 * matches createdAt >= cutoff (the mirror of the T49 expiry
 * predicate), so a stale row cannot eat a slot even before any lazy
 * expiry path (mine()/listing create/admin sweep) cancels it.
 * Boundary:
 * age exactly == TTL is still payable (T49) and therefore counts.
 */
export const MAX_ACTIVE_PENDING_BOOKINGS = 3;

export const PENDING_LIMIT_MESSAGE_AR =
  'وصلت إلى الحد الأقصى للحجوزات بانتظار الدفع (3 حجوزات). ادفع أحدها أو ألغه، أو انتظر انتهاء مهلة الدفع، ثم حاول مجددًا';

/**
 * Prisma where for counting a customer's fresh pendings. The status
 * and age predicates are fixed here so no caller can widen the count
 * (or narrow it to dodge the cap).
 */
export function activePendingWhere(customerId: string, now: Date) {
  return {
    customerId,
    status: 'pending_payment' as const,
    createdAt: { gte: pendingPaymentCutoff(now) },
  };
}

export function isAtPendingLimit(activePendingCount: number): boolean {
  return activePendingCount >= MAX_ACTIVE_PENDING_BOOKINGS;
}
