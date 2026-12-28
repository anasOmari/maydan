import { ListingStatus } from '@prisma/client';
import { normalizeArabicText } from '../core/arabic-text.policy.js';

/**
 * Single domain policy for duplicate listings (anti-fraud T41).
 * All tunable thresholds live here — never in presentation files.
 */
export const DUPLICATE_RISK_SCORE = 70;
export const DUPLICATE_DESCRIPTION_SIMILARITY_THRESHOLD = 0.9;

export const DUPLICATE_REVIEW_MESSAGE_AR =
  'إعلانك بانتظار مراجعة الأدمن لأنه يشبه إعلانًا موجودًا عندك بنفس القسم، ولن يظهر بالتصفح حتى يتم اعتماده.';

export type DuplicateMatchReason = 'same_title' | 'near_identical_description';

export interface DuplicateCandidate {
  id: string;
  title: string;
  description: string;
}

export interface DuplicateEvaluation {
  flagged: boolean;
  matchedListingId: string | null;
  reason: DuplicateMatchReason | null;
  descriptionSimilarity: number | null;
  riskScore: number;
  nextStatus: ListingStatus;
}

/**
 * Whitespace/case/punctuation-insensitive normalization (Arabic + Latin).
 * Arabic folding is the shared T46 primitive (core/arabic-text.policy:
 * أإآٱ->ا, ة->ه, ى->ي, diacritics/tatweel stripped) so duplicate
 * detection and browse search fold identically; NFKD and
 * punctuation-to-space stay duplicate-specific layers on top. Titles
 * differing only by ة/ه, ى/ي or hamza form now count as the same title.
 */
export function normalizeListingText(value: string): string {
  return normalizeArabicText(value.normalize('NFKD'))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenSet(value: string): Set<string> {
  const normalized = normalizeListingText(value);
  return new Set(normalized ? normalized.split(' ') : []);
}

/** Jaccard similarity of normalized description tokens, 0..1. */
export function descriptionSimilarity(a: string, b: string): number {
  const left = tokenSet(a);
  const right = tokenSet(b);
  if (left.size === 0 || right.size === 0) return 0;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  const union = left.size + right.size - intersection;
  return intersection / union; // unrounded: threshold compare must be exact
}

/**
 * Flags a new listing when the same seller already has a candidate (caller
 * scopes candidates to same seller + section + category, active or
 * pending_review) with a normalized-equal title or a near-identical
 * description (>= 0.9 token similarity).
 */
export function evaluateDuplicateListing(
  title: string,
  description: string,
  candidates: readonly DuplicateCandidate[],
): DuplicateEvaluation {
  const normalizedTitle = normalizeListingText(title);
  for (const candidate of candidates) {
    if (normalizedTitle && normalizedTitle === normalizeListingText(candidate.title)) {
      return {
        flagged: true,
        matchedListingId: candidate.id,
        reason: 'same_title',
        descriptionSimilarity: Math.round(descriptionSimilarity(description, candidate.description) * 100) / 100,
        riskScore: DUPLICATE_RISK_SCORE,
        nextStatus: ListingStatus.pending_review,
      };
    }
    const similarity = descriptionSimilarity(description, candidate.description);
    if (similarity >= DUPLICATE_DESCRIPTION_SIMILARITY_THRESHOLD) {
      return {
        flagged: true,
        matchedListingId: candidate.id,
        reason: 'near_identical_description',
        descriptionSimilarity: Math.round(similarity * 100) / 100,
        riskScore: DUPLICATE_RISK_SCORE,
        nextStatus: ListingStatus.pending_review,
      };
    }
  }
  return {
    flagged: false,
    matchedListingId: null,
    reason: null,
    descriptionSimilarity: null,
    riskScore: 0,
    nextStatus: ListingStatus.active,
  };
}
