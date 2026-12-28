/**
 * T57: favorites guard — single source of truth.
 * A listing can be favorited (and shown in favorites) only while it is
 * active, not deleted, not past its expiry, and owned by an active
 * (not banned, not deleted) seller. Every other state is reported as
 * one Arabic "unavailable" message so suspended/held listings are not
 * distinguishable from missing ones.
 */
export const FAVORITE_LISTING_UNAVAILABLE_MESSAGE_AR =
  'هذا الإعلان غير متاح حاليًا.';
export const FAVORITE_LISTING_INVALID_MESSAGE_AR = 'الإعلان غير صالح.';
export const FAVORITE_USER_NOT_FOUND_MESSAGE_AR = 'المستخدم غير موجود.';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Returns the trimmed listing id, or null when it cannot be a UUID. */
export function parseFavoriteListingId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return UUID_PATTERN.test(trimmed) ? trimmed : null;
}

export interface FavoriteListingSnapshot {
  status: string;
  deletedAt: Date | null;
  expiresAt: Date | null;
  seller: { isActive: boolean; deletedAt: Date | null } | null;
}

export function isFavoriteEligibleListing(
  listing: FavoriteListingSnapshot | null | undefined,
  now: Date,
): boolean {
  if (!listing || !listing.seller) return false;
  if (listing.status !== 'active') return false;
  if (listing.deletedAt !== null) return false;
  if (listing.expiresAt !== null && listing.expiresAt <= now) return false;
  if (!listing.seller.isActive) return false;
  if (listing.seller.deletedAt !== null) return false;
  return true;
}

/**
 * Prisma where-fragment mirroring isFavoriteEligibleListing, so the
 * favorites list hides exactly what favorite() refuses to add.
 */
export function favoriteListingWhere(now: Date) {
  return {
    status: 'active' as const,
    deletedAt: null,
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    seller: { isActive: true, deletedAt: null },
  };
}
