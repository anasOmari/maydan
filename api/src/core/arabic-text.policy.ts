/**
 * T46 Arabic search normalization — the single source of truth for how
 * Arabic text is folded before matching. Applied to the browse query
 * (q) and, at listing creation, to the stored titleNormalized /
 * descriptionNormalized columns, so both sides compare in the same
 * folded space. Duplicate detection (duplicate.policy) builds on this
 * same primitive instead of keeping its own Arabic rules.
 *
 * Folding, exactly:
 * - أ إ آ ٱ -> ا, ة -> ه, ى -> ي
 * - Arabic diacritics/tatweel stripped: U+0640 (tatweel),
 *   U+064B-U+065F, U+0670, U+06D6-U+06DC, U+06DF-U+06E4,
 *   U+06E7-U+06E8, U+06EA-U+06ED
 * - lowercased (Latin case-insensitivity, T45), whitespace collapsed
 *   to single spaces and trimmed.
 *
 * Deliberately NOT folded (documented limitation): ؤ / ئ stay distinct
 * from و / ي, punctuation is retained (search stays a literal
 * substring match, LIKE wildcards escaped by the caller), and there is
 * no NFKD decomposition, so presentation forms / Latin accents are not
 * folded either.
 */
const ARABIC_MARKS =
  /[\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED]/g;

export function normalizeArabicText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(ARABIC_MARKS, '')
    .replace(/\s+/g, ' ')
    .trim();
}
