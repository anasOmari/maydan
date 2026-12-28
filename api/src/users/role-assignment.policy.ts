/**
 * T58: self-service role assignment guard — single source of truth.
 * Onboarding may add any of these roles (never admin), but only for an
 * existing, active account: a banned account must not be able to arm
 * itself with seller/delegate roles while banned.
 */
export const ALLOWED_SELF_ROLES = [
  'customer',
  'tourism_office',
  'delegate',
  'merchant',
  'farm_owner',
] as const;

export type SelfRoleCode = (typeof ALLOWED_SELF_ROLES)[number];

export const ROLE_INVALID_MESSAGE_AR = 'الدور غير صالح.';
export const ROLE_UNAVAILABLE_MESSAGE_AR = 'الدور غير متاح حاليًا.';
export const ROLE_USER_NOT_FOUND_MESSAGE_AR = 'المستخدم غير موجود.';

/** Normalizes a requested role code, or null when not self-assignable. */
export function parseSelfRoleCode(value: unknown): SelfRoleCode | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return (ALLOWED_SELF_ROLES as readonly string[]).includes(normalized)
    ? (normalized as SelfRoleCode)
    : null;
}
