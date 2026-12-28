DONE taskId=T74
Batch T72+T73+T74 in ONE push (session lifecycle, image content check, audit read). CI before batch: run #33 on b972cf9 (T69-T71) GREEN verified via GitHub Actions API. Gaps verified in code first: CORS production allowlist already existed (cors.config.ts) and upload size/mime allowlist already existed, so those candidates were dropped; the three below were fully open. Backend-only; Riverpod/Feature-First/presentation purity untouched, no setState in batch. No live deployment, real payment, or SMS claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment adapters.

## T72 — refresh-token rotation + logout/revocation
- Gap: access token lives 15m and a refresh token was issued at OTP verify, but NO /auth/refresh and NO logout existed — users logged out every 15 minutes and a stolen refresh token could never be revoked.
- `api/src/auth/session.policy.ts` (new, single source): 30d refresh TTL, sha256 hash, usability (token+session not revoked, not expired), Arabic messages.
- `token.service.ts`: issue() unchanged shape via shared createRefreshToken; refresh() rotates — presented token claimed atomically (updateMany revokedAt:null) inside a transaction, replacement in same session, new access token; already-revoked token presented = reuse/theft -> whole session revoked, Arabic 401; expired/unknown/revoked-session Arabic 401 with zero new tokens; banned user -> session revoked + banned Arabic message. logout() revokes token+session, idempotent and leak-free (unknown token gets same {loggedOut:true}). Missing token = Arabic 400. Global rate-limit guard already covers both routes.
- Controller: POST /auth/refresh, POST /auth/logout.
- Spec `session-refresh.spec.ts` (6 tests): rotation same-session + access verifies, reuse revokes session and kills rotated token, expired/unknown write nothing, banned revokes, logout idempotent/leak-free, Arabic 400. In-memory Prisma mock; real PG concurrency only proven on staging/CI with a DB.

## T73 — image magic bytes always verified
- Gap: listings upload sniffed magic bytes only for application/octet-stream; any file declaring image/jpeg (HTML/script/polyglot) was stored and served as an image.
- `api/src/listings/image-content.policy.ts` (new, single source): sniffImageExt (JPEG/PNG full 8-byte signature/WebP RIFF) + resolveImageExt — declared image MIME must match sniffed content, octet-stream falls back to sniffed, anything else rejected. Wired in listings.service upload before contact-leak/phash/storage writes; 5MB limit and owner/status checks unchanged; dead ALLOWED_MIME_EXT removed.
- Spec `image-content.spec.ts` (4 tests): real signatures, matching + octet-stream accepted, disguised HTML-as-jpeg/png rejected, mismatched image types and text/html declared rejected. Existing stolen-photo upload tests (real JPEG bytes) still pass.

## T74 — admin audit log read endpoint
- Gap: adminAuditLog rows written by every admin action (10 call sites) but no endpoint could read them; moderation history invisible.
- `api/src/admin/audit-log.policy.ts` (new): filter sanitising (entity/action/adminId trimmed, capped length, empties dropped) + page bounds (default 50, max 100, offset >= 0).
- `admin.service.auditLogs`: requireAdmin first (non-admin refused before any audit read), newest first, {items,total,limit,offset}. Controller GET /admin/audit-logs behind existing AuthGuard.
- Spec `audit-log.spec.ts` (3 tests): non-admin refused with zero reads, admin filtered/capped/newest-first with total, policy clamps.

## Evidence (local, real)
- api: npm run build OK; npm test 196/196 (44 files; was 183/183, +13 new).
- mobile: flutter analyze clean; flutter test 14/14; flutter build web OK.
- web: next build OK (/, /_not-found, /admin static).
- Quality gate: no setState in apps/mobile/lib/features; no secrets logged; Arabic user-facing messages; single-source policy files per rule.
- NOT verified: live DB boot, real SMS/payment, deployment, real-PG transaction concurrency. CI for this push verified after push via Actions API.
