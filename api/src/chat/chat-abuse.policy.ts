/**
 * T53: chat abuse guards — single source of truth.
 *
 * Before T53 ChatService.send checked membership + contact leak only:
 * a banned account with a still-valid JWT could keep messaging, one
 * account could flood unlimited messages (spam/harassment, DB bloat),
 * and message length was unbounded. start() also opened chats on
 * suspended listings / banned sellers. Policy: sender must be active,
 * text trimmed 1..MAX_MESSAGE_LENGTH code points, at most
 * MAX_MESSAGES_PER_MINUTE per sender across ALL conversations
 * (switching conversations does not reset the budget), new chats
 * only on active listings of active sellers. Contact-leak blocking
 * (T42 policy) is unchanged.
 */
export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_MESSAGES_PER_MINUTE = 20;

export const CHAT_RATE_LIMIT_MESSAGE_AR =
  'أرسلت رسائل كثيرة بسرعة. انتظر دقيقة ثم تابع المحادثة';
export const CHAT_EMPTY_MESSAGE_AR = 'اكتب رسالة أولًا';
export const CHAT_TOO_LONG_MESSAGE_AR =
  'الرسالة طويلة جدًا، الحد الأقصى 1000 حرف';
export const CHAT_LISTING_UNAVAILABLE_MESSAGE_AR =
  'هذا الإعلان غير متاح للمحادثة حاليًا';
export const CHAT_SELF_MESSAGE_AR = 'لا يمكنك محادثة نفسك';
export const CHAT_NOT_MEMBER_MESSAGE_AR = 'لست طرفًا في هذه المحادثة';
export const CHAT_CONTACT_LEAK_MESSAGE_AR =
  'أرقام الهواتف والروابط محظورة داخل المحادثة، تواصل داخل المنصة';

export function chatWindowStart(now: Date): Date {
  return new Date(now.getTime() - 60 * 1000);
}

export function isAtChatRateLimit(messagesInWindow: number): boolean {
  return messagesInWindow >= MAX_MESSAGES_PER_MINUTE;
}

/** Code points, so Arabic text and emoji count the way users see them. */
export function messageLength(text: string): number {
  return [...text].length;
}
