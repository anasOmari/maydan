/** T61: review guard — single source of truth. */
export const MAX_REVIEW_COMMENT_LENGTH = 500;
export const REVIEW_RATING_MESSAGE_AR = 'التقييم لازم يكون عدد صحيح من 1 إلى 5.';
export const REVIEW_COMMENT_MESSAGE_AR = 'تعليق التقييم طويل جدًا.';
export const REVIEW_CONTACT_MESSAGE_AR = 'ممنوع وضع رقم تواصل أو رابط في التعليق.';
export const REVIEW_DUPLICATE_MESSAGE_AR = 'قيّمت هذا الحجز من قبل.';
export const REVIEW_NOT_COMPLETED_MESSAGE_AR = 'التقييم بعد اكتمال الحجز فقط.';
export const REVIEW_BOOKING_NOT_FOUND_MESSAGE_AR = 'الحجز غير موجود.';
export function parseReview(body: any) {
  const rating = body?.rating;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  const raw = body?.comment;
  if (raw !== undefined && raw !== null && typeof raw !== 'string') return null;
  const comment = typeof raw === 'string' ? raw.trim() : '';
  if ([...comment].length > MAX_REVIEW_COMMENT_LENGTH) return null;
  return { rating, comment: comment || null };
}
