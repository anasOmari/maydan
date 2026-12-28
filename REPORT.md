DONE taskId=T77
Batch T75+T76+T77 in ONE push (mobile session wiring, admin audit-log page, HTTP contract tests). CI before batch: df8f066 GREEN (Actions run 34 success, verified by parent). Gaps verified in code first: mobile never stored the refresh token, never refreshed on 401, logout was local-only; admin web had no audit-log section; supertest was installed but no contract tests existed. No live deployment, real payment, or SMS claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment adapters.

## T75 — mobile session wiring
- `core/storage/token_storage.dart`: refresh token added to the TokenStorage interface + SecureTokenStorage (Keychain/Keystore, cleared with the session).
- `core/session/session_policy.dart` (new, single source): expired/banned Arabic messages, SessionExpiredException, server-message mapping (banned wording wins, Arabic passes, else expired).
- `core/api.dart`: verifyOtp stores access+refresh; every authenticated call (me, listings create/price/image upload, bookings, KYC, cancel/dispute, push token, delegate) goes through one `_authed` wrapper — 401 triggers a single-flight POST /auth/refresh (concurrent 401s share one in-flight future), original request retried exactly once with rotated tokens (multipart rebuilt per attempt); refresh rejection or a second 401 clears secure storage, notifies the auth layer, throws Arabic SessionExpiredException; refresh itself bypasses the wrapper (no loops); network failure during refresh keeps tokens (not proof of death). Logout POSTs /auth/logout and clears local storage in `finally`, even when the network fails.
- Auth application state carries `sessionMessage`; home listens and returns to login with Arabic snackbar (only when home is the current route); login screen shows the reason banner. Riverpod only, no setState added.
- Tests `test/session_wiring_test.dart` (6): 401→refresh→retry with rotated tokens stored, concurrent 401s = 1 refresh, banned refresh clears+notifies+no retry, second 401 expires without loop, logout clears on network failure, verifyOtp stores refresh token.

## T76 — admin web audit-log section
- `admin.domain.ts`: AuditLogItem/Page/Filters types, entity labels, `auditLogQuery` (entity/action/adminId + limit/offset), `auditLogPageInfo` pagination math — no business logic in presentation.
- `admin/audit-log-section.tsx` (new): GET /admin/audit-logs with entity/action/adminId filters, prev/next pagination (20/page, from–to of total), Arabic RTL, loading/empty/error states.
- `admin/page.tsx`: section rendered only after an admin-only endpoint succeeds with the token (`isAdmin`); non-admin/anon never sees it, and the API still enforces admin itself (proven in T77: 401/403).

## T77 — HTTP contract tests (supertest)
- `api/test/http-contract.spec.ts` (5 tests, included in `npm test`): real Nest routing + AuthGuard + RateLimitGuard + ErrorContractFilter over supertest, only Prisma/storage faked in memory.
- Refresh rotates; reuse of the old token = Arabic 401 contract and revokes the session (rotated token dies too); missing token = Arabic 400 with requestId. Logout revokes (refresh after = 401), unknown token = same {loggedOut:true}, missing = 400. Audit-logs: anon 401, non-admin 403, admin filtered page {items,total,limit,offset}. Image upload: anon 401, HTML disguised as image/jpeg = 400, real JPEG bytes = 201 with stored URL.

## Evidence (local, real)
- api: npm run build OK; npm test 201/201 (45 files; was 196/196, +5 contract).
- mobile: flutter analyze clean; flutter test 20/20 (was 14/14, +6 session); flutter build web OK.
- web: next build OK (/, /_not-found, /admin static).
- Quality gate: grep setState in apps/mobile/lib/features = none; lib root = main.dart only; grep ^const _ in presentation = none; no secrets logged; Arabic user-facing messages; single-source policy/domain files per rule.
- NOT verified: live DB boot, real SMS/payment, deployment, real-PG transaction concurrency, real object storage. CI for this push verified after push via Actions/Gmail.
