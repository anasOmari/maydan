/**
 * T49: stale pending_payment expiry — single source of truth.
 *
 * A booking is created as `pending_payment` and (since T48) blocks its
 * dates until it is paid or cancelled. Without expiry, an abandoned
 * checkout would lock a farm/trip forever. Policy: a pending_payment
 * booking older than PENDING_PAYMENT_TTL_MINUTES expires to
 * `cancelled`, which frees its dates under the T48 overlap rules
 * (cancelled is non-blocking). No refund/payout rows are created:
 * nothing was paid and no escrow is held.
 *
 * Boundary: age exactly == TTL is still payable; expiry applies only
 * when createdAt < now - TTL. Payment confirmation uses the mirror
 * predicate createdAt >= cutoff, so the two conditional updates can
 * never both win on the same row.
 *
 * `cancelled` is reused instead of a new `expired` enum value so no
 * DB migration is needed; the trade-off is that the cancellation
 * reason is not stored (flagged in REPORT.md).
 */
export const PENDING_PAYMENT_TTL_MINUTES = 30;

export const BOOKING_EXPIRED_MESSAGE_AR =
  'انتهت مهلة دفع هذا الحجز وتم إلغاؤه وتحرير التواريخ، يمكنك إنشاء حجز جديد';

export function pendingPaymentCutoff(now: Date): Date {
  return new Date(now.getTime() - PENDING_PAYMENT_TTL_MINUTES * 60_000);
}

export function isStalePending(
  status: string,
  createdAt: Date | null | undefined,
  now: Date,
): boolean {
  return (
    status === 'pending_payment' &&
    createdAt instanceof Date &&
    !Number.isNaN(createdAt.getTime()) &&
    createdAt.getTime() < pendingPaymentCutoff(now).getTime()
  );
}

/**
 * Prisma where for the conditional expiry update. Scope (listingId,
 * customerId, id) narrows the sweep but can never override the
 * status/age predicates: they are applied after the scope spread.
 */
export function stalePendingWhere(
  now: Date,
  scope: Record<string, unknown> = {},
) {
  return {
    ...scope,
    status: 'pending_payment' as const,
    createdAt: { lt: pendingPaymentCutoff(now) },
  };
}
