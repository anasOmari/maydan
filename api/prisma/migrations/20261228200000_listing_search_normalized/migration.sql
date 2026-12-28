-- T46: Arabic-normalized search columns (browse q matching).
-- New rows are written by the API with normalizeArabicText
-- (api/src/core/arabic-text.policy.ts, the single source of truth).
-- The UPDATE below is a one-time backfill mirror of that function for
-- rows that already exist: strip tatweel/diacritics
-- (U+0640, U+064B-U+065F, U+0670, U+06D6-U+06DC, U+06DF-U+06E4,
-- U+06E7-U+06E8, U+06EA-U+06ED), fold أإآٱ->ا ة->ه ى->ي, lower,
-- collapse whitespace, trim. It is a second implementation by
-- necessity; parity with the JS function on real PostgreSQL is NOT
-- verified yet (no database at this stage) and must be checked with
-- the fixture pairs in arabic-search.spec.ts before launch.
-- No index: contains is a leading-wildcard scan; at launch scale the
-- section/status/price index narrows first. Add pg_trgm GIN indexes
-- on both columns when measured latency warrants it.
ALTER TABLE "listings" ADD COLUMN "title_normalized" TEXT NOT NULL DEFAULT '';
ALTER TABLE "listings" ADD COLUMN "description_normalized" TEXT NOT NULL DEFAULT '';
UPDATE "listings" SET
  "title_normalized" = btrim(regexp_replace(lower(translate(regexp_replace("title", '[ـً-ٰٟۖ-ۜ۟-۪ۤۧۨ-ۭ]', '', 'g'), 'أإآٱةى', 'ااااهي')), '\s+', ' ', 'g')),
  "description_normalized" = btrim(regexp_replace(lower(translate(regexp_replace("description", '[ـً-ٰٟۖ-ۜ۟-۪ۤۧۨ-ۭ]', '', 'g'), 'أإآٱةى', 'ااااهي')), '\s+', ' ', 'g'));
