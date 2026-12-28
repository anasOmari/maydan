/** T62: booking completion guard — single source of truth. */
export const COMPLETABLE_BOOKING_STATUSES = ['confirmed', 'in_progress'] as const;
export const COMPLETION_NOT_FOUND_MESSAGE_AR = 'الحجز غير موجود.';
export const COMPLETION_DISPUTED_MESSAGE_AR = 'ما بينكمل حجز عليه نزاع مفتوح.';
export const COMPLETION_STATE_MESSAGE_AR = 'الحجز مو بحالة بتسمح بالإكمال.';
export const COMPLETION_FORBIDDEN_MESSAGE_AR = 'ما عندك صلاحية إكمال هذا الحجز.';
export function isCompletableStatus(s: string) { return (COMPLETABLE_BOOKING_STATUSES as readonly string[]).includes(s); }
