/**
 * T56: listing-creation flood guard — single source of truth.
 *
 * Before T56 a seller could create unlimited listings (spam /
 * comparison flooding, DB bloat; T41 only held near-duplicates of
 * his own listings for review, distinct spam stayed active) and
 * title/description/price were unbounded above. Policy: at most
 * MAX_LISTINGS_PER_DAY listings per seller per rolling 24 hours
 * counting every status (held spam still counts), title at most
 * 120 and description at most 2000 code points, price at most
 * 1,000,000 JOD. Refusals are Arabic and write zero rows.
 */
export const MAX_LISTINGS_PER_DAY = 10;
export const MAX_TITLE_LENGTH = 120;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MAX_LISTING_PRICE = 1_000_000;

export const LISTING_RATE_LIMIT_MESSAGE_AR =
  'وصلت للحد اليومي لنشر الإعلانات (10 إعلانات). جرّب بكرا';
export const LISTING_TITLE_TOO_LONG_MESSAGE_AR =
  'عنوان الإعلان طويل جدًا، الحد الأقصى 120 حرف';
export const LISTING_DESCRIPTION_TOO_LONG_MESSAGE_AR =
  'وصف الإعلان طويل جدًا، الحد الأقصى 2000 حرف';
export const LISTING_PRICE_TOO_HIGH_MESSAGE_AR =
  'سعر الإعلان أعلى من الحد المسموح';

export function listingWindowStart(now: Date): Date {
  return new Date(now.getTime() - 24 * 60 * 60 * 1000);
}

export function isAtListingDailyLimit(listingsInWindow: number): boolean {
  return listingsInWindow >= MAX_LISTINGS_PER_DAY;
}

/** Code points, so Arabic text and emoji count as users see them. */
export function textLength(text: string): number {
  return [...text].length;
}
