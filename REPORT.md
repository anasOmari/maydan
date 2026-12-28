DONE taskId=T36
Result: Admin reports moderation queue & 3-confirmed-report auto-suspend implemented cleanly on existing Prisma models (`Report`, `ListingStatus.shadow_hold`, `AdminAuditLog`) with zero duplicate models: `GET /admin/reports/open`, `POST /admin/reports/:id/resolve` (`confirm`/`dismiss`), pure domain threshold (`AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD = 3` in `moderation.policy.ts`), strict 401/403 authz, idempotency on already-resolved reports, and Arabic RTL open reports queue in `apps/web/src/app/admin/page.tsx`. All builds, tests, security audit, and quality gate checks passed. No live deployment or real payment claimed.

## Step 1: Audit of Existing Schema & Code
- **Already existed in `api/prisma/schema.prisma` (reused with zero schema duplication):**
  - `Report` (`id`, `reporterId`, `listingId`, `targetUserId`, `reason`, `details`, `status` default `"open"`, `createdAt`).
  - `ListingStatus.shadow_hold` (used for suspension; `ListingsService.browse` filters `status: active`, so `shadow_hold` hides the listing from browse/comparison without deleting it).
  - `AdminAuditLog` (`adminId`, `action`, `entity`, `entityId`, `details`, `createdAt`).
- **Gaps fixed:**
  1. `AdminService.requireAdmin` previously threw `400 BadRequestException`; upgraded to **`403 ForbiddenException`** for strict authz.
  2. Added `api/src/admin/moderation.policy.ts` (single domain constant `AUTO_SUSPEND_CONFIRMED_REPORTS_THRESHOLD = 3`, never in presentation), `GET /admin/reports/open`, and `POST /admin/reports/:id/resolve`.
  3. Extended `apps/web/src/app/admin/page.tsx` (with domain types/labels in `apps/web/src/app/admin/admin.domain.ts`) to show the open reports queue, backend `confirmedReportsCount`, confirm/dismiss actions, and auto-suspend feedback in Arabic RTL with loading/empty/error states.

## Step 4: Verified Real Numbers & Security Tests (`api/src/admin/moderation.spec.ts`)
- One active listing reported by 4 users (`r-1`, `r-2`, `r-3`, `r-4`):
  - `r-4` dismissed → `confirmedReportsCount = 0`, `autoSuspended = false`, `ListingsService.browse()` returns **1** listing.
  - `r-1` confirmed → `confirmedReportsCount = 1`, `autoSuspended = false`, `browse()` returns **1** listing.
  - `r-2` confirmed → `confirmedReportsCount = 2`, `autoSuspended = false`, `browse()` returns **1** listing.
  - Repeat confirm on `r-1` → rejected (`BadRequestException`), `confirmedReportsCount` stays **2**, **0** duplicate audit log entries.
  - `r-3` confirmed → `confirmedReportsCount = 3`, `autoSuspended = true`, `listingStatus = "shadow_hold"`, `browse()` returns **0** listings (listing remains in DB, not deleted).
  - `AdminAuditLog` holds **3** `report.confirm` entries (+ `report.dismiss` + `listing.auto_suspended`).
- **403 Forbidden** verified for non-admin on `openReports` and `resolveReport`; **401 Unauthorized** verified via HTTP `supertest` without Bearer token on `GET /admin/reports/open` and `POST /admin/reports/:id/resolve`.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**7 test files, 17 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**4 tests passed**); `flutter build web` OK (**56.1s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment or real payment executed.** Live deployment waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) in `docs/LAUNCH_AUTOMATION.md`.
