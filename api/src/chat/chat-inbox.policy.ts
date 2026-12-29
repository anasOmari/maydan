/**
 * T82 chat inbox — single source of truth.
 *
 * GET /chat lists only conversations the caller is a member of,
 * newest activity first (conversations.updated_at, touched on
 * creation and on every sent message; id tie-break for stability),
 * paginated with the same bounded parser as browse (page/limit,
 * limit capped at BROWSE_MAX_LIMIT=50 — an over-cap limit is a 400,
 * never silently widened).
 *
 * Unread for a member = messages from the OTHER party, not blocked,
 * created after that member's last_read_at (all of them when
 * last_read_at is null). Own messages never count; a blocked
 * message never badges the recipient and its body is never shown
 * as the last message. POST /chat/:id/read moves only the caller's
 * cursor forward (never backwards) and is idempotent.
 */
export interface InboxMessageSnapshot {
  id: string;
  senderId: string;
  body: string | null;
  isBlocked: boolean;
  createdAt: Date;
}

export function unreadMessageWhere(
  conversationId: string,
  userId: string,
  lastReadAt: Date | null,
) {
  return {
    conversationId,
    senderId: { not: userId },
    isBlocked: false,
    ...(lastReadAt ? { createdAt: { gt: lastReadAt } } : {}),
  };
}

/** Last-message preview: blocked bodies are hidden, never leaked. */
export function inboxLastMessage(
  message: InboxMessageSnapshot | null | undefined,
  userId: string,
) {
  if (!message) return null;
  return {
    id: message.id,
    body: message.isBlocked ? null : message.body,
    senderId: message.senderId,
    mine: message.senderId === userId,
    createdAt: message.createdAt,
  };
}

/** Read cursor only ever moves forward. */
export function nextLastReadAt(
  current: Date | null,
  now: Date,
): Date {
  return current && current > now ? current : now;
}
