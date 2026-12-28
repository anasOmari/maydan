DONE taskId=T65
Batch T63+T64+T65 in ONE push (batching to cut permission cards). T63: delegate accept guard. T64/T65 chosen as launch-readiness gaps after repo audit (no env validation, no shutdown hooks, no global rate limit in api/src — only in skill docs): T64 env fail-fast + graceful shutdown, T65 global rate limiting. Executed by Muse here; Codex via stdin/stdout for code review (it cannot edit files on this VM — disclosed); its 5 findings were fixed (active-quota eviction, delegate ban race via user row lock, trust-proxy spoofing gated behind TRUST_PROXY=1, /uploads static bypass via shared limiter, malformed UUID Arabic 404). No Flutter change needed (backend-only batch; Riverpod/Feature-First/presentation purity untouched, no setState in batch). No live deployment or real payment claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment. At deploy: set TRUST_PROXY=1 only if exactly one trusted proxy fronts the API.

## T63 — حماية قبول مهمة المندوب من السباق والمحظور
- Gap: acceptDelegateTask was read-check-update without lock, banned delegate could accept, English errors.
- `api/src/bookings/delegate-accept.policy.ts` (new, single source): acceptable confirmed -> in_progress, Arabic messages.
- `bookings.service.ts`: ONE transaction, booking row locked FOR UPDATE (same lock as complete/dispute) + delegate user row locked (ban/delete serializes), active delegate only (banned Arabic 403, deleted/missing Arabic 404, stranger Arabic 403), conditional status claim; loser Arabic 409 zero state change; malformed UUID Arabic 404 before any query.
- Spec `delegate-accept.spec.ts` (2 tests).

## T64 — التحقق من البيئة عند الإقلاع والإغلاق الآمن
- Gap: env read scattered, production could boot half-configured and fail per-request; no shutdown hooks, deploy/restart dropped in-flight requests and Prisma connections.
- `api/src/core/env.policy.ts` (new, single source): production requires DATABASE_URL postgres:// and JWT_SECRET >=32 chars, https API_BASE_URL/CORS_ORIGINS; PORT/RATE_LIMIT_PER_MIN/TRUST_PROXY/NODE_ENV validated everywhere; errors name variables only, never echo secret values. Optional SMS/payment/storage/push stay optional (clean degraded mode by design).
- `main.ts`: validateEnv before NestFactory/listen (fail fast), enableShutdownHooks (Prisma onModuleDestroy disconnect runs on SIGTERM/SIGINT), listen on validated port.
- Spec `env.spec.ts` (2 tests).

## T65 — تحديد معدل الطلبات عالميًا
- Gap: no global rate limit; per-endpoint caps only (OTP/chat/report). Listing search/flood unbounded.
- `api/src/core/rate-limit.policy.ts` (new, single source, no new dependency): fixed window per IP, default 600/min (shared mobile NAT; RATE_LIMIT_PER_MIN overrides), /health and / exempt, key store capped at 10000 with expired-only eviction (active quotas never evicted; full-of-active allows untracked, bounded memory). In-memory = per instance; Redis when scaling past one instance.
- `rate-limit.guard.ts` APP_GUARD in app.module: Arabic 429 + Retry-After + X-RateLimit-Remaining; same shared limiter guards static /uploads in main.ts (static bypasses Nest guards). TRUST_PROXY=1 opt-in for real client IP behind one trusted proxy.
- Spec `rate-limit.spec.ts` (2 tests). `scripts/smoke.sh`: delegate-accept 401, /health 200, rate-limit header present.

## Proof (real numbers)
Real policy code executed on this VM (Node type-stripping): 19/19 passed — dev defaults port 3000/rate 600; prod missing db+jwt refused, jwt 31 refused/32 accepted, port 99999/abc refused, NODE_ENV staging refused, rate 5 refused, http API URL in prod refused, secret values not echoed; limiter remaining 2->0, 4th hit blocked retryAfter 57s, other IP allowed, next window allowed, health exempt, 50 keys capped at 5 (test cap); accept only confirmed; double conditional claim settles once.

## Verification honesty
- Verified here: 19/19 simulation above; brace/paren balance on batch .ts; no setState in batch; smoke.sh bash -n.
- NOT verified here: api vitest/build, flutter analyze/test could not run on this VM (no node_modules, no flutter/dart) — GitHub CI is the pending verification gate; real Postgres row locks, shutdown-hook behavior and proxy IP handling unproven locally. CI result not observable from here = pending, not claimed green.
- Next T66: structured logging + request-id (audit confirmed absent in api/src) or health/readiness depth — decide from code, not invented.
