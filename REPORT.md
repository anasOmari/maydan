DONE taskId=T38
Result: Admin user ban & reinstate flow implemented cleanly on existing Prisma models (`User.isActive`, `Listing.status`, `AdminAuditLog`) with zero duplicate models: `GET /admin/users/flagged`, `POST /admin/users/:id/ban`, `POST /admin/users/:id/reinstate`, pure domain constants (`user-ban.policy.ts`), 403 blocking on OTP login + listing/booking creation with old tokens, browse filtering via `seller: { isActive: true }` without mutating listing status, idempotency, self-ban prevention, strict 401/403 authz, Admin Web `/admin` flagged users section, and clean Arabic backend ban message surfaced at Flutter login. All builds, tests, security audit, and quality gate checks passed. No live deployment or real payment claimed.

## Step 1: Audit of Existing Schema & Code
- **Already existed in `api/prisma/schema.prisma` (reused with zero schema duplication):**
  - `User.isActive` (`Boolean @default(true)`) — reused for ban (`false`) / active (`true`).
  - `ListingsService.browse` previously filtered only `status: ListingStatus.active`; updated to `{ status: ListingStatus.active, seller: { isActive: true } }` so banning hides a user's listings without deleting or mutating their original `status`, and reinstatement restores them while keeping moderation-suspended (`shadow_hold`) listings hidden.
  - `AdminAuditLog` (`entity: "user"`, `action: "user.ban" | "user.reinstate"`).
- **Implemented in T38:**
  - `api/src/admin/user-ban.policy.ts`: single domain constants (`USER_BAN_STATUS`, `USER_BAN_ACTIONS`, `BANNED_USER_MESSAGE_AR`).
  - `AuthService` (`requestOtp` & `verifyOtp`), `ListingsService.create`, and `BookingsService.create`: reject banned users (`!user.isActive`) with **403 Forbidden** and the clean Arabic message (even with an old valid token).
  - `AdminController` / `AdminService`: `GET /admin/users/flagged`, `POST /admin/users/:id/ban`, `POST /admin/users/:id/reinstate` (403 non-admin, 401 unauthenticated, self-ban rejected, idempotent).
  - Admin Web `/admin` (`admin.domain.ts` + `page.tsx`): flagged/banned users queue with ban/reinstate actions and backend status/result display in Arabic RTL.
  - Flutter (`api.dart` + `auth_providers.dart`): extracts clean backend `message` so `LoginScreen` displays the exact Arabic ban message from the backend with zero status logic in presentation.

## Step 4: Verified Real Numbers & Security Tests (`api/src/admin/user-ban.spec.ts`)
- Provider with **2 active listings** (`l-1`, `l-2`) + **1 moderation-suspended listing** (`l-3`, `shadow_hold`):
  - Before ban: `browse()` returns **2**.
  - Admin self-ban: rejected (`BadRequestException`).
  - Non-admin ban/reinstate: rejected (**403 Forbidden**).
  - After admin bans provider: `browse()` returns **0**; both `l-1` and `l-2` remain in DB with `status === "active"`.
  - Repeat ban: rejected (`BadRequestException`), `AdminAuditLog` has **exactly 1** `user.ban` entry.
  - Banned OTP login (`requestOtp` & `verifyOtp`): rejected **403** with `تم حظر هذا الحساب لمخالفة سياسات المنصة.`.
  - Banned listing creation & booking creation (with old token): rejected **403**.
  - After admin reinstates provider: OTP login succeeds, `browse()` returns **2** (`l-1`, `l-2`), and moderation-suspended `l-3` stays **hidden**.
  - Repeat reinstate: rejected (`BadRequestException`), `AdminAuditLog` has **exactly 1** `user.reinstate` entry.
  - **401 Unauthorized** verified via `supertest` without token on all 3 admin user endpoints.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**9 test files, 21 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**4 tests passed**); `flutter build web` OK (**90.2s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment or real payment executed.** Live deployment waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) in `docs/LAUNCH_AUTOMATION.md`.
