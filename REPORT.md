DONE taskId=T86
Batch T84+T85+T86 (seller bookings inbox, profile fullName update, public listing detail). Audit first: no `GET /bookings/seller`, no `PATCH /users/me`, and no `GET /listings/:id` existed (grep: no matches); only those gaps were built. T44 bounded pagination, T42 contact-leak policy, banned/deleted Arabic gates and the T81/T83 visibility predicate were reused, not duplicated. Backend only: no mobile/web UI added (Riverpod/Feature-First/presentation-purity/RTL rules untouched, verified by greps below). No live deployment, real payment, or SMS claimed; launch still waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment adapters. No schema change, no migration. CI note: no failure emails for ed6ce11/d2ba9e6 (last failure a0ca04f, pre-fix); treated as green but not directly verified from GitHub Actions in this batch.

## T84 — seller bookings inbox
- `GET /bookings/seller?page&limit` (AuthGuard): bookings on MY listings only (`listing.sellerId = me`), newest first (`createdAt` desc, id tie-break), bounded pagination reusing the T44 parser (default 20, cap 50, over-cap Arabic 400). Same `{items,page,limit,total,totalPages,hasMore}` shape as browse/chat inbox.
- Privacy: customer phone is never selected (Prisma `select` is `{id, fullName}`) and the response is an explicit allowlist map (`seller-bookings.policy.ts`), so no phone can leak through a spread. Included: listing id/title/status/section, booking status, start/end dates, guests, quantity, delivery, priceSnapshot, totalAmount, currency, delegateId, timestamps, customer id+name.
- Banned seller Arabic 403; deleted seller gets the deleted-account Arabic 403.

## T85 — profile update
- `PATCH /users/me` (AuthGuard) with `{fullName}`: trimmed, inner whitespace collapsed, 2-80 characters (code points). Non-string/missing/out-of-range -> Arabic 400, nothing stored.
- Contact-leak policy reused (`evaluateContactText`, T42): a phone/email/link in the display name -> Arabic 400, never stored.
- User row locked FOR UPDATE so a concurrent ban/delete is seen: banned/deleted -> Arabic 403. Returns the updated `me()` (now also carries `fullName` alongside the existing `name`, additive only).

## T86 — public listing detail
- `GET /listings/:id` (public, no guard): visible only when active + `deletedAt` null + seller active/not deleted (same predicate as browse). Unknown, pending_review/rejected/deactivated, soft-deleted, banned/deleted seller, and malformed (non-UUID) ids all return the same Arabic 404 — hidden-listing existence is never leaked and a bad id never 500s.
- Included: section, title/description, price/previousPrice/priceUnit/currency, status, isVerified, location, expiry/timestamps, governorate (id/nameAr/nameEn), category, images sorted by `sort` (id/url/sort only), seller `{id, name, verified}` where verified = KYC verified. Seller phone and internal columns (normalized search text, contact-leak/duplicate/risk fields, image phash/ocr) are never mapped (`listing-detail.policy.ts` allowlist). Route declared after `GET /listings/governorates` so it cannot capture it.

## Evidence (local, real)
- New spec tests 13/13: `seller-bookings.spec.ts` 4 (only-mine newest-first order b-new/b-mid/b-old with another seller's newer booking excluded, listing/dates/amounts, phone absent from JSON and from the Prisma select, pagination + limit 51 -> 400, banned/deleted 403), `profile-update.spec.ts` 5 (trim/collapse + updated me, 2/80 boundaries accepted and 1/81 rejected, non-string/missing Arabic 400, phone/WhatsApp/email/URL names rejected and never stored, banned/deleted 403), `listing-detail.spec.ts` 4 (images sorted, governorate/section, seller verified true/false, no phone/internal columns, pending/deactivated/deleted/banned-seller/deleted-seller/rejected all Arabic 404, unknown/malformed id Arabic 404). In-memory Prisma mocks in the existing spec style; real PostgreSQL not proven (no DB here).
- API: `npm run build` exit 0; full `npm test` 241/241 passed (52 files; was 228, +13 new).
- Flutter (apps/mobile): analyze "No issues found", test 20/20, `flutter build web` succeeded. Next (apps/web): `npm run build` exit 0 (/, /admin static).
- Quality greps: setState in lib/features = 0; lib root = main.dart (+ core/, features/ dirs); const maps in presentation dirs = 0; `phone` appears in the new policy files only in comments (never selected/mapped).
- Push contains only the 12 files changed for T84-T86 plus this REPORT.md (13 files total); T81-T83 files already on remote (d2ba9e6) were not re-pushed unchanged.
