import { createHash } from 'crypto';

/**
 * T72 session policy: single source for refresh-token lifetime, hashing
 * and usability. Access tokens live 15 minutes; without a refresh path
 * users were logged out every 15 minutes and a stolen refresh token
 * could never be revoked (no logout existed).
 */
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const SESSION_INVALID_MESSAGE_AR =
  'انتهت الجلسة أو أُلغيت، سجّل الدخول من جديد';
export const SESSION_TOKEN_REQUIRED_MESSAGE_AR = 'رمز الجلسة مطلوب';

export function hashRefreshToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

export interface RefreshTokenRow {
  expiresAt: Date;
  revokedAt: Date | null;
}

export interface UserSessionRow {
  revokedAt: Date | null;
}

export function isRefreshTokenUsable(
  token: RefreshTokenRow | null | undefined,
  session: UserSessionRow | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!token || !session) return false;
  if (token.revokedAt || session.revokedAt) return false;
  return token.expiresAt > now;
}
