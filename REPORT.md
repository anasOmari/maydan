DONE taskId=T35
Result: Paid booking cancellation policy (100% >72h, 50% 24-72h, 0% <24h) implemented cleanly on existing Prisma models (`Booking.startDate`, `Payment`, `Refund`, `Payout`) with pure domain calculator (`cancellation.calculator.ts`), `GET /bookings/:id/cancel-preview` + hardened `POST /bookings/:id/cancel` (exact `refund + providerReleased = escrow` invariant, repeat/completed idempotency, strict 401/403), and Flutter `MyBookingsScreen` showing backend refund preview before confirming and recorded refund after cancelling (Feature-First + Riverpod, zero hardcoded policy numbers in presentation). All builds, tests, security audit, and quality gate checks passed. No live deployment or real payment claimed.

## Step 1: Audit of Existing Schema & T18 Path
- **Already existed in `api/prisma/schema.prisma` (reused with zero duplicate models):**
  - `Booking.startDate` (`DateTime? @db.Timestamptz`) — sufficient for remaining-hours calculation.
  - `Payment` (`amount`, `escrowAmount`, `status`), `Refund` (`bookingId`, `amount`, `reason`, `status`), and `Payout` (`userId`, `bookingId`, `amount`, `kind`, `status`) — auditable ledger tables.
- **Gaps fixed from T18:**
  1. T18 computed `refundAmount` from `totalAmount` while `sellerShare` came from `escrowAmount`, breaking the `refund + released = escrow` invariant; fixed in `api/src/bookings/cancellation.calculator.ts` so both derive from `escrowAmount`.
  2. T18 set `status: 'refunded'` on 100% instead of `cancelled`, and threw `400` instead of `403` for non-owners; fixed (`403 ForbiddenException` for non-owner, `404 NotFoundException` if missing, `401 Unauthorized` without token, `status: 'cancelled'` on cancel).
  3. Added `GET /bookings/:id/cancel-preview` and removed hardcoded 100%/50%/72h/24h text from Flutter `MyBookingsScreen` so presentation shows backend-computed preview before confirming and recorded `Refund` sum after cancelling.

## Step 4: Verified Real Numbers & Security Tests (`api/src/bookings/cancellation.spec.ts`)
Tested on **180.00 JOD** held in escrow across all 3 tiers:
- **>72h (96h before start):** `refundPercent = 100`, `refundAmount = 180.00 JOD` (`Refund` row), `providerReleasedAmount = 0.00 JOD`, `180 + 0 = 180`, status = `cancelled`.
- **24–72h (48h before start):** `refundPercent = 50`, `refundAmount = 90.00 JOD` (`Refund` row), `providerReleasedAmount = 90.00 JOD` (`Payout` `cancellation_compensation`), `90 + 90 = 180`, status = `cancelled`.
- **<24h (12h before start):** `refundPercent = 0`, `refundAmount = 0.00 JOD` (0 `Refund` rows), `providerReleasedAmount = 180.00 JOD` (`Payout` `cancellation_compensation`), `0 + 180 = 180`, status = `cancelled`.
- **Idempotency:** Repeat cancel on already-cancelled booking and cancel on `completed` booking both throw `BadRequestException` with **0** duplicate `Refund`/`Payout` rows.
- **Authz:** **401** verified via `supertest` without token on `GET /bookings/:id/cancel-preview` and `POST /bookings/:id/cancel`; **403** verified for non-owner on both.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**6 test files, 15 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**4 tests passed**, including `my_bookings_cancel_test.dart`); `flutter build web` OK (**112.1s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment or real payment executed.** Live deployment waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) in `docs/LAUNCH_AUTOMATION.md`.
