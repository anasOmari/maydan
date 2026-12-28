DONE taskId=T40
Result: Price-cut evasion after approval closed by reusing the exact T39 suspicious-price policy/queue/resolve. No price-edit path existed, so the narrowest owner-only `PATCH /listings/:id/price` was added. Executed by Muse here with Codex review (Antigravity quota exhausted, Anas chose this route 2026-12-28). No live deployment or real payment claimed; launch still waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com).

## What changed
- `api/src/listings/listings.service.ts`: `updatePrice` — banned seller 403 (T38), non-owner 403, only active listings, price>0 validation, no-change no-op with no audit row, comparables = other active listings same section+category excluding self with active seller, same `evaluateListingPrice` policy (min 3 comparables, <40% of median holds). Suspicious cut: price=new, previousPrice=old, status=pending_review, riskScore=80, Arabic reviewMessage from backend. Normal cut/increase: stays active (increases never hold).
- `api/src/listings/listings.controller.ts`: `PATCH /listings/:id/price` behind AuthGuard (401 without token).
- `api/prisma/schema.prisma` + migration `20261228170000_listing_previous_price`: nullable `previous_price` so the admin queue/audit carry old vs new price.
- `api/src/admin/admin.service.ts`: same suspicious-price queue now returns oldPrice/newPrice/median/ratio; resolve audit details carry oldPrice, newPrice, median, threshold, ratio; clears previousPrice; repeat decision rejected by status check with exactly 1 audit entry.
- Flutter: `Api.updateListingPrice`, repository interface+impl (DIP), Riverpod `PriceEditNotifier` in publish_listing application, edit-price section in listing details presentation showing backend message only (no ratio/threshold/status logic in presentation).
- Admin web: queue shows old price, new price, median, ratio from backend.

## Median rule (documented)
Comparables exclude self. Listings 100/110/120/130: comparables of the 100 listing are 110/120/130, median = 120, threshold = 48, ratio at 30 = 0.25. Verified by `api/src/listings/price-edit.spec.ts` (100->30 held + hidden + not topping comparison, 100->90 stays active, increase stays active, admin approve restores visible at 30, another held edit 110->20 admin-rejected stays hidden, non-owner 403, banned 403, no-token 401, repeat decision rejected with exactly 1 audit entry).

## Verification honesty
- Verified here: Codex design + code review (fixed increase-hold and return-shape findings), median/threshold arithmetic, no setState in touched Flutter files, presentation purity of touched files.
- NOT verified here: flutter analyze/test/build and api test/build could not run on this VM (no Flutter SDK, partial repo checkout via connector). GitHub Actions CI on push is the verification gate; result to be checked after push and reported to Anas. If CI fails, this DONE must be corrected.
