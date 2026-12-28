/** T60: push-token guard — single source of truth. */
export const MAX_PUSH_TOKEN_LENGTH = 1024;
export const MIN_PUSH_TOKEN_LENGTH = 10;
export const MAX_PUSH_TOKENS_PER_USER = 5;
export const PUSH_TOKEN_INVALID_MESSAGE_AR = 'رمز الإشعارات غير صالح.';
export const PUSH_TOKEN_PLATFORM_MESSAGE_AR = 'منصة الجهاز غير مدعومة.';
export const PUSH_TOKEN_LIMIT_MESSAGE_AR = 'وصلت لحد الأجهزة المسجلة للإشعارات.';
export const PUSH_TOKEN_OWNED_MESSAGE_AR = 'هذا الجهاز مسجل لحساب آخر.';
export const PUSH_USER_NOT_FOUND_MESSAGE_AR = 'المستخدم غير موجود.';
const PLATFORMS = new Set(['android', 'ios', 'web']);
export function parsePushToken(token: unknown, platform: unknown) {
  const cleanToken = typeof token === 'string' ? token.trim() : '';
  const cleanPlatform = typeof platform === 'string' ? platform.trim().toLowerCase() : '';
  if (cleanToken.length < MIN_PUSH_TOKEN_LENGTH || cleanToken.length > MAX_PUSH_TOKEN_LENGTH) return null;
  if (!PLATFORMS.has(cleanPlatform)) return null;
  return { token: cleanToken, platform: cleanPlatform };
}
export function isAtPushTokenLimit(count: number) { return count >= MAX_PUSH_TOKENS_PER_USER; }
