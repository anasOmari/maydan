/**
 * T83 account deletion — single source of truth.
 *
 * Deletion is a soft delete: users.deleted_at is set and is_active
 * flips false (so every existing isActive gate — listings, chat,
 * browse seller filter, refresh — refuses the account immediately,
 * even with a still-valid 15-minute access JWT). The row and phone
 * are kept for audit/fraud history, therefore OTP login with the
 * same number afterwards is REFUSED with DELETED_USER_MESSAGE_AR
 * (request + verify + refresh); it never silently creates a fresh
 * account and never resurrects the deleted one. A banned user may
 * still delete (the retained phone means deletion is not a ban
 * escape). An admin account can never be deleted through this
 * self-service path, so admin access is unaffected.
 *
 * Blockers (409 Arabic, nothing written): any booking involving the
 * user (as customer, delegate, or listing seller) that is still
 * active (pending_payment / confirmed / in_progress), any open
 * dispute (status disputed), or any unsettled escrow
 * (payment held_in_escrow on an involved booking, even if that
 * booking already completed).
 */
export const DELETED_USER_MESSAGE_AR =
  'تم حذف هذا الحساب، ولا يمكن تسجيل الدخول به من جديد.';
export const ACCOUNT_DELETE_BLOCKED_BOOKING_MESSAGE_AR =
  'لا يمكن حذف الحساب لوجود حجوزات نشطة لم تنتهِ بعد. أكملها أو ألغها أولًا.';
export const ACCOUNT_DELETE_BLOCKED_DISPUTE_MESSAGE_AR =
  'لا يمكن حذف الحساب لوجود نزاع مفتوح. انتظر حسم النزاع أولًا.';
export const ACCOUNT_DELETE_BLOCKED_ESCROW_MESSAGE_AR =
  'لا يمكن حذف الحساب لوجود مبلغ محتجَز في الضمان لم يُسوَّ بعد.';
export const ACCOUNT_DELETE_ADMIN_MESSAGE_AR =
  'لا يمكن حذف حساب الإدارة من هنا.';
export const ACCOUNT_NOT_FOUND_MESSAGE_AR = 'المستخدم غير موجود.';

export const ACCOUNT_ACTIVE_BOOKING_STATUSES = [
  'pending_payment',
  'confirmed',
  'in_progress',
] as const;

export interface AccountDeletionBlockers {
  activeBookings: number;
  openDisputes: number;
  unsettledEscrowPayments: number;
}

/** Arabic 409 message for the first blocker found, or null if clear. */
export function accountDeletionBlockMessage(
  blockers: AccountDeletionBlockers,
): string | null {
  if (blockers.openDisputes > 0) {
    return ACCOUNT_DELETE_BLOCKED_DISPUTE_MESSAGE_AR;
  }
  if (blockers.unsettledEscrowPayments > 0) {
    return ACCOUNT_DELETE_BLOCKED_ESCROW_MESSAGE_AR;
  }
  if (blockers.activeBookings > 0) {
    return ACCOUNT_DELETE_BLOCKED_BOOKING_MESSAGE_AR;
  }
  return null;
}
