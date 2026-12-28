DONE taskId=T39
Result: Suspiciously cheap listing hold & admin review queue implemented cleanly on existing Prisma models (`Listing.status = pending_review`, `Listing.riskScore`, `AdminAuditLog`) with zero duplicate models: single domain policy (`suspicious-price.policy.ts`, `minComparables = 3`, `ratioThreshold = 40%`), automatic hold when `price < 40%` of section+category median (skipping hold when `< 3` comparables so first legitimate listings in new sections are never blocked), `GET /admin/listings/suspicious-price` + `POST /admin/listings/:id/suspicious-price/resolve` (`approve`/`reject`) with audit logging (price, median, ratio), idempotency, strict 401/403 authz, Admin Web `/admin` suspicious-price queue, and Flutter backend status/message display. All builds, tests, security audit, and quality gate checks passed. No live deployment or real payment claimed.

## Step 1: Audit of Existing Schema & Code
- **Already existed in `api/prisma/schema.prisma` (reused with zero schema duplication):**
  - `Listing`: `section`, `categoryId`, `price`, `status` (`pending_review`, `active`, `rejected`, `shadow_hold`), `riskScore` (`Int @default(0)`).
  - `ListingsService.browse()`: sorts lowest-price-first (`orderBy: { price: 'asc' }`) and shows only `{ status: active, seller: { isActive: true } }`.
  - `AdminAuditLog`: records admin decisions with `details` JSON.
- **Gaps fixed:**
  - `ListingsService.create` previously had no price anomaly check against active section+category comparables.
  - Added single domain policy (`api/src/listings/suspicious-price.policy.ts`): holds listings priced below `40%` of the active median when at least `3` active comparables exist (`status: pending_review`, `riskScore: 80`); with fewer than `3` comparables, does NOT hold so early legitimate listings in a new section are not blocked.
  - Added `GET /admin/listings/suspicious-price` and `POST /admin/listings/:id/suspicious-price/resolve` (`approve`/`reject`, idempotent, 401/403, audit log with `price`, `median`, `threshold`, `ratio`).
  - Added `طابور الأسعار المشبوهة` in `apps/web/src/app/admin/page.tsx` (`admin.domain.ts`) and backend `reviewMessage` display in Flutter `PublishListingScreen` (`publish_providers.dart`).

## Step 4: Verified Real Numbers & Security Tests (`api/src/listings/suspicious-price.spec.ts`)
- 3 approved active listings in `farm` + `cat-farm` priced **100, 110, 120** → **median = 110**, **40% threshold = 44**:
  - New listing at **30** (`< 44`): held in `pending_review`, `flagged = true`, `browse()` stays **3**, lowest price stays **100** (does NOT top comparison).
  - New listing at **90** (`>= 44`): passes as `active`, `flagged = false`, `browse()` becomes **4**.
  - Admin approves held **30** listing: becomes `active`, `browse()` becomes **5**, and **30** legitimately tops lowest-first comparison.
  - New listing at **20**: held in `pending_review`; admin rejects → `rejected`, stays hidden, `browse()` stays **5**.
  - Repeat approve/reject on either listing: rejected (`BadRequestException`), **exactly 1** audit entry per listing in `AdminAuditLog` (containing `price`, `median`, `ratio`).
  - Cheap listing (**5**) in `market` with only **2** active comparables (`< 3`): NOT held (`status = active`, `flagged = false`).
  - **403 Forbidden** verified for non-admin; **401 Unauthorized** verified via `supertest` without token on both endpoints.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**10 test files, 23 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**4 tests passed**); `flutter build web` OK (**50.4s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment or real payment executed.** Live deployment waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) in `docs/LAUNCH_AUTOMATION.md`.
