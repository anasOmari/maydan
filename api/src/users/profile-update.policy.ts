import { evaluateContactText } from '../core/contact-leak.policy.js';

/**
 * T85 profile update — single source of truth for the fullName
 * rule: a string, trimmed (inner whitespace collapsed), 2-80
 * characters (code points, so Arabic/emoji count fairly), and no
 * off-platform contact data (reuses the T42 contact-leak policy;
 * a phone/email/link in the display name is rejected, never
 * stored). Returns the normalized name or an Arabic error key.
 */
export const FULL_NAME_MIN_LENGTH = 2;
export const FULL_NAME_MAX_LENGTH = 80;

export const FULL_NAME_INVALID_MESSAGE_AR =
  'الاسم الكامل لازم يكون بين حرفين و80 حرفًا.';
export const FULL_NAME_CONTACT_MESSAGE_AR =
  'لا يمكن وضع بيانات تواصل خارج المنصة في الاسم.';

export type FullNameParse =
  | { ok: true; fullName: string }
  | { ok: false; message: string };

export function parseFullName(body: unknown): FullNameParse {
  const raw =
    body && typeof body === 'object'
      ? (body as Record<string, unknown>).fullName
      : undefined;
  if (typeof raw !== 'string') {
    return { ok: false, message: FULL_NAME_INVALID_MESSAGE_AR };
  }
  const fullName = raw.trim().replace(/\s+/g, ' ');
  const length = [...fullName].length;
  if (length < FULL_NAME_MIN_LENGTH || length > FULL_NAME_MAX_LENGTH) {
    return { ok: false, message: FULL_NAME_INVALID_MESSAGE_AR };
  }
  if (evaluateContactText(fullName).flagged) {
    return { ok: false, message: FULL_NAME_CONTACT_MESSAGE_AR };
  }
  return { ok: true, fullName };
}
