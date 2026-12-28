DONE taskId=T37
Result: Paid booking disputes & admin full-resolution flow implemented cleanly on existing Prisma models (`BookingStatus.disputed`, `Payment`, `Refund`, `Payout`, `AdminAuditLog`) with zero duplicate models: `POST /bookings/:id/dispute`, `GET /admin/disputes/open`, `POST /admin/disputes/:id/resolve` (`refund_customer` / `release_provider`), pure domain policy (`dispute.policy.ts`), completion freeze while disputed, idempotency, strict 401/403 authz, Flutter `MyBookingsScreen` open-dispute action, and Admin Web `/admin` open disputes queue. All builds, tests, security audit, and quality gate checks passed. No live deployment or real payment claimed.

## Step 1: Audit of Existing Schema & Code
- **Already existed in `api/prisma/schema.prisma` (reused with zero schema duplication):**
  - `BookingStatus.disputed` (already in enum alongside `confirmed`, `in_progress`, `completed`, `cancelled`, `refunded`).
  - Escrow-held booking states: `confirmed` and `in_progress` with `Payment.status = held_in_escrow`.
  - No separate `Dispute` model existed; reusing `BookingStatus.disputed` atomically guarantees one open dispute per booking and freezes completion/escrow release, while `AdminAuditLog` (`entity: "booking_dispute"`) stores dispute opening reason/party and admin resolution audit entries, and `Refund`/`Payout` record the single financial settlement entry.
- **Implemented in T37:**
  - `api/src/bookings/dispute.policy.ts`: single domain enum/constants (`DISPUTE_DECISIONS`, `DISPUTE_ALLOWED_BOOKING_STATUSES`, `resolveDisputeSettlement`).
  - `POST /bookings/:id/dispute` (booking party only, 403 for non-party, 401 unauthenticated), explicit `disputed` freeze guard in `complete` & `completeDelegateTask`.
  - `GET /admin/disputes/open` and `POST /admin/disputes/:id/resolve` (admin only, 403 non-admin, 401 unauthenticated).
  - Flutter `MyBookingsScreen`: `فتح نزاع` button driven by `BookingStatus.disputableFromApi` (`domain/booking_status.dart`), zero status/money logic in presentation.
  - Admin Web `/admin`: `النزاعات المفتوحة` section with `استرداد كامل للزبون` / `تحرير كامل لمقدم الخدمة` actions and backend resolution feedback in Arabic RTL (`admin.domain.ts` + `page.tsx`).

## Step 4: Verified Real Numbers & Security Tests (`api/src/bookings/dispute.spec.ts`)
Tested on **two farm/market bookings (no delegate)** with **180.00 JOD** held in escrow each:
- **Booking 1 (`b-farm-1`, 180.00 JOD escrow):**
  - Customer opens dispute → status = `disputed`.
  - Opening 2nd dispute on same booking → rejected (`BadRequestException`).
  - Completing booking while disputed → rejected (`BadRequestException`).
  - Admin resolves `refund_customer` → **`Refund = 180.00 JOD`**, **`Payout = 0.00 JOD`**, sum = **180.00 JOD**, status = `refunded`.
  - Repeat resolve → rejected (`BadRequestException`), **0** duplicate ledger rows.
- **Booking 2 (`b-market-2`, 180.00 JOD escrow):**
  - Provider opens dispute → admin resolves `release_provider` → **`Refund = 0.00 JOD`**, **`Payout = 180.00 JOD`** (`kind: "dispute_release"`), sum = **180.00 JOD**, status = `completed`.
  - Repeat resolve → rejected (`BadRequestException`), **0** duplicate ledger rows.
- Opening dispute on `cancelled` or `completed` booking → rejected (`BadRequestException`).
- `AdminAuditLog` holds both `dispute.resolved` entries (**2**).
- **403 Forbidden** verified for non-party opening dispute and non-admin listing/resolving disputes; **401 Unauthorized** verified via `supertest` without token on all 3 dispute endpoints.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (**8 test files, 19 tests passed**).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (**4 tests passed**); `flutter build web` OK (**115.6s**).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- `scripts/security-audit.sh`: `OK: security audit passed` (0 high/critical runtime vulns in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Deployment Status
- **No live deployment or real payment executed.** Live deployment waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare) in `docs/LAUNCH_AUTOMATION.md`.
