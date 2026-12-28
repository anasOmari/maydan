import { ListingStatus } from '@prisma/client';
import { createHash } from 'crypto';

/**
 * Single source of truth for stolen/reused listing-photo detection (T43).
 *
 * The fingerprint is the existing ListingImage.phash: an exact content
 * hash (sha256 of the file bytes, truncated), NOT a perceptual hash.
 * The identical file re-uploaded by a different seller matches;
 * recompressed, cropped, resized or screenshotted copies do not.
 * An exact match is a review signal, not proof of theft (legitimate
 * shared manufacturer/stock photos exist), so it holds the listing
 * pending_review for an admin instead of blocking the upload.
 *
 * Risk 78 sits above contact-leak (75) and below suspicious-price
 * (80): price holds are still detected elsewhere by riskScore >= 80,
 * so a stolen-photo-only hold must stay under 80 to avoid being
 * mistaken for a price hold.
 */
export const STOLEN_PHOTO_RISK_SCORE = 78;

export const STOLEN_PHOTO_REVIEW_MESSAGE_AR =
  'إعلانك بانتظار مراجعة الأدمن لأن إحدى صوره مطابقة لصورة إعلان بائع آخر، ولن يظهر بالتصفح حتى تتم مراجعته.';

export function computeImageFingerprint(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex').slice(0, 16);
}

export interface StolenPhotoCandidate {
  listingId: string;
  sellerId: string;
  status: ListingStatus;
  createdAt?: Date | string | null;
}

export interface StolenPhotoEvaluation {
  flagged: boolean;
  /** Original listing owning the matched photo (admin evidence only). */
  originalListingId: string | null;
  riskScore: number;
  nextStatus: ListingStatus;
}

/**
 * Pure decision: flagged only when the fingerprint belongs to an
 * active or pending_review listing of a DIFFERENT seller. The
 * earliest such listing is the original. Same-seller reuse and
 * matches on rejected/archived listings never flag.
 */
export function evaluateStolenPhoto(
  sellerId: string,
  listingId: string,
  candidates: StolenPhotoCandidate[],
): StolenPhotoEvaluation {
  const matches = candidates
    .filter(
      (c) =>
        c.sellerId !== sellerId &&
        c.listingId !== listingId &&
        (c.status === ListingStatus.active ||
          c.status === ListingStatus.pending_review),
    )
    .sort((a, b) => {
      const at = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bt = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return at - bt;
    });
  const original = matches[0];
  return {
    flagged: Boolean(original),
    originalListingId: original?.listingId ?? null,
    riskScore: original ? STOLEN_PHOTO_RISK_SCORE : 0,
    nextStatus: original
      ? ListingStatus.pending_review
      : ListingStatus.active,
  };
}
