DONE taskId=T71
Batch T69+T70+T71 in ONE push (launch-readiness guards). Verified current code first: T70's no-prod-logging already existed (shouldLogOtpCode, T51) but production still created OTP rows nobody could receive; T69 mock payment and T71 headers/body-limit were fully open. No Flutter/web change needed (backend-only; Riverpod/Feature-First/presentation purity untouched, no setState in batch). No live deployment, real payment, or SMS claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment adapters — these guards are exactly what makes that wait safe.

## T69 — mock payment impossible in production
- Gap: payments.service.ts wrote gateway:'mock' held_in_escrow — in production that confirms bookings for free and fakes escrow money.
- `api/src/payments/payment-gateway.policy.ts` (new, single source): mock allowed only outside production. Production refuses until a real gateway adapter (CliQ/card) is implemented and wired there; PAYMENT_GATEWAY/PAYMENT_GATEWAY_API_KEY are reserved names — setting them alone does NOT enable prod payments (env vars cannot charge anyone).
- `payBooking` checks the guard before ANY read/write: Arabic 503 «الدفع غير متاح حاليًا، جرّب بعد شوي.» with zero payment rows and zero booking change. Non-production unchanged.
- Spec `payment-gateway.spec.ts` (3 tests): policy matrix incl. env-claims-still-refused, prod 503 with reads=0/writes=0/booking still pending_payment, dev mock held_in_escrow still works.

## T70 — OTP never logged in production, no fake {sent:true}
- Already true: code logged only when NODE_ENV != production. Gap: production created the OTP row and answered {sent:true} although no SMS provider exists — every user locked out, success claimed.
- `otp-abuse.policy.ts`: `resolveOtpDelivery` — dev_log outside production; production refused until a real SMS adapter is wired there; SMS_PROVIDER/SMS_API_KEY reserved, setting them alone does not enable prod OTP.
- `requestOtp` checks after phone-shape validation, before any DB read/write: Arabic 503 «خدمة رمز التحقق غير متاحة حاليًا، جرّب بعد شوي.», no OTP row, no lock, code never logged. Dev unchanged (row + log line).
- Spec: +3 tests in `otp-abuse.spec.ts` (policy matrix, prod 503 with 0 rows/0 locks/console.log never called, dev row+log unchanged).

## T71 — security headers + JSON body size limit
- `api/src/core/security-headers.policy.ts` (new, single source, no new deps): X-Content-Type-Options nosniff, X-Frame-Options DENY, Referrer-Policy no-referrer, CSP default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none', Permissions-Policy camera/mic/geolocation off. Idempotent handler wired in AppModule (all Nest routes, before guards) and in main.ts for static /uploads; x-powered-by disabled in main.ts and stripped by the handler.
- `main.ts`: useBodyParser json+urlencoded limit 256kb (file uploads keep their own 5MB multer limit). Oversized body -> 413 in the T68 contract: code PAYLOAD_TOO_LARGE, Arabic message, requestId. Express error handler extracted to `expressErrorHandler` (error-contract.filter.ts) so main.ts and tests share one implementation; it also sets security headers on parser/static errors.
- Error contract: 413 fallback/code added; the two T69/T70 Arabic 503 messages are the ONLY specific 5xx messages allowed through (exact-string whitelist defined in error-contract.policy.ts, re-exported by feature policies) — any other 5xx stays generic, no internal leak.
- Spec `security-headers.spec.ts` (5 tests): header values, handler once-only + x-powered-by strip, 256kb + 413 contract, safe-503 whitelist vs leak, and HTTP-level supertest with main.ts wiring order: 300KB JSON -> real 413 Arabic contract + headers + no x-powered-by; prod OTP request -> real 503 Arabic + headers.

## Proof (real numbers, this VM)
- api: nest build OK; full vitest 183/183 passed, 41 files (172 before batch + 11 new).
- mobile: flutter analyze "No issues found"; flutter test 14/14; flutter build web OK (Flutter 3.50.4).
- web: next build OK (routes /, /_not-found, /admin static).
- Quality gate greps: no setState in lib/features, only main.dart at lib root, no top-level const maps in presentation, no tracked .env/backups. Only console.log in api/src is the dev-only OTP line behind shouldLogOtpCode.
- NOT verified: live boot against a real database (no Postgres on this VM; boot stops at Prisma $connect — HTTP behavior proven via supertest instead), real SMS/payment (no adapters/accounts yet — by design refused in prod), deployment. CI on this push is the next gate.
