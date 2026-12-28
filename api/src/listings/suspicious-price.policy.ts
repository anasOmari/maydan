import { ListingStatus } from '@prisma/client';

/**
 * Single domain policy for suspiciously cheap listings (anti-fraud T39).
 * All tunable thresholds live here — never in presentation files.
 */
export const SUSPICIOUS_PRICE_MIN_COMPARABLES = 3;
export const SUSPICIOUS_PRICE_RATIO_THRESHOLD = 0.4; // 40% of median
export const SUSPICIOUS_PRICE_RISK_SCORE = 80;

export const SUSPICIOUS_PRICE_REVIEW_MESSAGE_AR =
  'إعلانك بانتظار مراجعة الأدمن بسبب انخفاض السعر مقارنة بأسعار القسم، ولن يظهر بالتصفح حتى يتم اعتماده.';
export const PUBLISHED_LISTING_MESSAGE_AR = 'تم نشر إعلانك بنجاح.';

export interface PriceEvaluation {
  flagged: boolean;
  comparablesCount: number;
  median: number | null;
  threshold: number | null;
  ratio: number | null;
  riskScore: number;
  nextStatus: ListingStatus;
  reviewMessageAr: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return round2(sorted[mid]);
  }
  return round2((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Evaluates a listing price against active approved comparables in the same
 * section + category:
 * - Fewer than 3 comparables: do NOT hold (avoid blocking first listings in a new section).
 * - At least 3 comparables and price < 40% of median: hold in pending_review.
 * - Otherwise (price >= 40% of median): active immediately.
 */
export function evaluateListingPrice(
  price: number,
  comparablePrices: readonly number[],
): PriceEvaluation {
  const comparablesCount = comparablePrices.length;
  const median = computeMedian(comparablePrices);

  if (
    comparablesCount < SUSPICIOUS_PRICE_MIN_COMPARABLES ||
    median === null ||
    median <= 0
  ) {
    return {
      flagged: false,
      comparablesCount,
      median,
      threshold: null,
      ratio: median && median > 0 ? round2(price / median) : null,
      riskScore: 0,
      nextStatus: ListingStatus.active,
      reviewMessageAr: PUBLISHED_LISTING_MESSAGE_AR,
    };
  }

  const threshold = round2(median * SUSPICIOUS_PRICE_RATIO_THRESHOLD);
  const ratio = round2(price / median);
  const flagged = price < threshold;

  return {
    flagged,
    comparablesCount,
    median,
    threshold,
    ratio,
    riskScore: flagged ? SUSPICIOUS_PRICE_RISK_SCORE : 0,
    nextStatus: flagged ? ListingStatus.pending_review : ListingStatus.active,
    reviewMessageAr: flagged
      ? SUSPICIOUS_PRICE_REVIEW_MESSAGE_AR
      : PUBLISHED_LISTING_MESSAGE_AR,
  };
}
