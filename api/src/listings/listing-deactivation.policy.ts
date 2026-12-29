/**
 * T81 owner listing deactivation/deletion — single source of truth.
 *
 * Deactivating sets status='deactivated' AND deleted_at (soft
 * delete; the row stays for bookings/audit). Browse/search only
 * show status='active' with deleted_at null and an active,
 * non-deleted seller; favorites mirror the same predicate
 * (favorite.policy), so a deactivated listing disappears from all
 * three at once. Repeat calls are idempotent: the original
 * deleted_at is kept and the same success shape returns.
 *
 * Blockers (409 Arabic, listing untouched): a booking on the
 * listing that is confirmed/in_progress (paid and active), a
 * pending_payment booking that already has a pending or
 * held-in-escrow payment (pending AND paid/in-flight), or an open
 * dispute (status disputed). A bare pending_payment booking with
 * no payment row does not block: it is unpaid, cannot be paid once
 * the listing leaves 'active' (payments require a bookable
 * listing), and expires by the T49 sweep.
 */
export const LISTING_DEACTIVATE_NOT_OWNER_MESSAGE_AR =
  'يمكن لصاحب الإعلان فقط إيقافه أو حذفه.';
export const LISTING_DEACTIVATE_NOT_FOUND_MESSAGE_AR = 'الإعلان غير موجود.';
export const LISTING_DEACTIVATE_BLOCKED_BOOKING_MESSAGE_AR =
  'لا يمكن إيقاف الإعلان لوجود حجوزات مدفوعة نشطة عليه. انتظر انتهاءها أولًا.';
export const LISTING_DEACTIVATE_BLOCKED_DISPUTE_MESSAGE_AR =
  'لا يمكن إيقاف الإعلان لوجود نزاع مفتوح عليه. انتظر حسم النزاع أولًا.';

export const LISTING_DEACTIVATED_STATUS = 'deactivated';

export interface DeactivationBookingSnapshot {
  status: string;
  payments?: Array<{ status: string }> | null;
}

export function isAlreadyDeactivated(listing: {
  status: string;
  deletedAt: Date | null;
}): boolean {
  return (
    listing.status === LISTING_DEACTIVATED_STATUS ||
    listing.deletedAt !== null
  );
}

/** 'dispute' | 'booking' when this booking blocks deactivation. */
export function deactivationBlockReason(
  booking: DeactivationBookingSnapshot,
): 'dispute' | 'booking' | null {
  if (booking.status === 'disputed') return 'dispute';
  if (booking.status === 'confirmed' || booking.status === 'in_progress') {
    return 'booking';
  }
  if (booking.status === 'pending_payment') {
    const paidOrInFlight = (booking.payments ?? []).some(
      (p) => p.status === 'pending' || p.status === 'held_in_escrow',
    );
    return paidOrInFlight ? 'booking' : null;
  }
  return null;
}

/** Arabic 409 message for the strongest blocker, or null if clear. */
export function listingDeactivationBlockMessage(
  bookings: DeactivationBookingSnapshot[],
): string | null {
  let blockedByBooking = false;
  for (const booking of bookings) {
    const reason = deactivationBlockReason(booking);
    if (reason === 'dispute') {
      return LISTING_DEACTIVATE_BLOCKED_DISPUTE_MESSAGE_AR;
    }
    if (reason === 'booking') blockedByBooking = true;
  }
  return blockedByBooking
    ? LISTING_DEACTIVATE_BLOCKED_BOOKING_MESSAGE_AR
    : null;
}
