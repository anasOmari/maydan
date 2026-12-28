DONE taskId=T34
Result: Tourism delegate journey & 15% net commission split implemented cleanly on existing Prisma models (no duplicate models/endpoints): office assigns confirmed tourism booking to delegate, delegate accepts/completes, completion settles escrow into auditable `Payout` rows (15% delegate + remainder tourism office) with strict 401/403 enforcement, plus Flutter Feature-First + Riverpod `DelegateTasksScreen` in Arabic RTL. All builds, tests, security audit, and quality gate checks passed. No live deployment claimed.

## Step 1: Audit of Existing Schema & Code
- **Already existed in `api/prisma/schema.prisma` (reused with zero schema duplication):**
  - `TourismOfficeProfile`, `DelegateProfile`, `Booking` (already had `delegateId` and `BookingStatus.in_progress`), `Payment` (already had `amount` gross and `escrowAmount` net after platform commission), `CommissionRate` (seeded `tourism` `basic` = 10%, `pro` = 8%), and `Payout` (`userId`, `bookingId`, `amount`, `kind`, `status`).
- **What was missing (implemented in T34):**
  - Pure domain calculator (`api/src/bookings/commission.calculator.ts`) for 15% delegate split on net after platform commission.
  - Endpoints on `BookingsController` (`GET /bookings/delegate/tasks`, `POST /bookings/:id/assign-delegate`, `POST /bookings/:id/delegate/accept`, `POST /bookings/:id/delegate/complete`) with strict ownership checks (403 non-owner/non-assignee, 401 unauthenticated).
  - Shared `settleCompletedBooking` in `BookingsService` recording both `delegate_commission` and `tourism_office_net` `Payout` rows.
  - Flutter Feature-First + Riverpod `delegate_tasks` feature (`domain/`, `data/`, `application/`, `presentation/`) + navigation button in `HomeScreen`.

## Step 4: Verified Real Numbers & Security Tests (`api/src/bookings/delegate.spec.ts`)
- **Full money example (real test output):**
  - Gross booking total: **200.00 JOD**
  - Tourism platform commission (10% `basic`): **20.00 JOD**
  - Net held in escrow (`escrowAmount`): **180.00 JOD**
  - Delegate commission (15% of net → `Payout` `kind: "delegate_commission"`): **27.00 JOD**
  - Tourism office remainder (`Payout` `kind: "tourism_office_net"`): **153.00 JOD**
  - Audit invariant: `20 + 27 + 153 = 200` JOD.
- **401 Unauthorized:** verified via HTTP `supertest` without Bearer token on all 4 delegate endpoints (`GET /bookings/delegate/tasks`, `POST /bookings/:id/assign-delegate`, `POST /bookings/:id/delegate/accept`, `POST /bookings/:id/delegate/complete`).
- **403 Forbidden:** verified via `ForbiddenException` for non-owner calling `assignDelegate` and non-assigned user calling `acceptDelegateTask` or `completeDelegateTask`.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**5 test files, 10 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**3 tests passed**, including `delegate_tasks_test.dart` empty + task card RTL tests); `flutter build web` OK (**63.6s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure` (zero business constants/commission numbers in presentation)
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment performed.** Live deployment remains waiting on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) documented in `docs/LAUNCH_AUTOMATION.md`.
