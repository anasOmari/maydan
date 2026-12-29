/**
 * T89 notifications inbox — single source of truth for scope and
 * shape. GET /notifications/mine is paginated like the other
 * inboxes (browse/chat/seller-bookings) and always carries the
 * caller's unreadCount; read-all and per-item read only ever touch
 * rows owned by the caller. The free-form `data` JSON column is
 * never mapped: nothing writes it today, and an allowlist keeps a
 * future internal payload from leaking by accident.
 */
export const NOTIFICATION_NOT_FOUND_MESSAGE_AR = 'الإشعار غير موجود.';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isNotificationId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function myNotificationsWhere(userId: string) {
  return { userId };
}

export function myUnreadNotificationsWhere(userId: string) {
  return { userId, readAt: null };
}

/** Explicit allowlist mapping. */
export function notificationItem(row: any) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    readAt: row.readAt ?? null,
    createdAt: row.createdAt,
  };
}
