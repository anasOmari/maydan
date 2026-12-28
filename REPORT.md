DONE taskId=T68
Batch T66+T67+T68 in ONE push (batching to cut permission cards). T67/T68 chosen as launch-readiness gaps after repo audit (no /ready, /health DB check had no timeout, no ExceptionFilter/unified error contract in api/src — only in skill docs): T67 deep readiness, T68 unified API error contract. Executed by Muse here; Codex via stdin/stdout for code review (it cannot edit files on this VM — disclosed); its 5 findings were fixed (5xx Arabic-message/whitelist leak, token-in-path log redaction + exception-name whitelist, double log/id on /uploads fallthrough, single-flight DB check so hung probes cannot pile up queries, Express-level error handler for static/body-parser errors). No Flutter change needed (backend-only batch; Riverpod/Feature-First/presentation purity untouched, no setState in batch). No live deployment or real payment claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment.

## T66 — سجلات منظمة ومعرّف طلب لكل استدعاء
- Gap: no request-id or structured logging; tracing a launch error would be guesswork.
- `api/src/core/request-log.policy.ts` (new, single source): valid incoming `x-request-id` respected (8-128 safe chars), otherwise UUID generated; path sanitized (query stripped, token/JWT-like segments redacted, UUIDs kept); one JSON log line per request {ts,level,msg,requestId,method,path,status,durationMs} — never headers/bodies/query/tokens.
- `request-log.middleware.ts`: runs before guards (401/429 also carry id + log line), sets `x-request-id` response header, idempotent so /uploads fallthrough to Nest never double-logs or re-ids; same handler wired in main.ts for static /uploads, whose 429 body now carries requestId.
- Spec `request-log.spec.ts` (2 tests).

## T67 — فحص جاهزية عميق /ready
- Gap: /health awaited the DB with no timeout (a hung DB hangs the probe), no readiness gate, no latency/uptime.
- `api/src/core/health.policy.ts` (new, single source): DB check raced against 2000ms timeout with latency; single-flight wrapper bounds concurrent probes to ONE underlying query even while hung (Prisma query itself cannot be cancelled — disclosed); readiness = DB up, optional storage/push degraded reported without secrets and never blocking.
- `app.controller.ts`: /health shape backward compatible + dbLatencyMs/uptimeSec, timeout-bounded; new GET /ready returns ready/not_ready body, 503 when DB down/timed out. /ready rate-limit exempt like /health.
- Spec `health.spec.ts` (2 tests) + ready up/down test in `app.controller.spec.ts`.

## T68 — عقد أخطاء API موحد
- Gap: error shapes varied (string vs object vs Nest default English); no requestId in error bodies.
- `api/src/core/error-contract.policy.ts` (new, single source): every error {statusCode, code, message (Arabic), requestId, timestamp, path}; Arabic 4xx messages pass through, framework English becomes Arabic fallback (original in details, 4xx only), validation arrays become Arabic message + details; every 5xx is generic Arabic — internal messages/stacks dropped, health fields whitelisted AND value-validated (nested secrets cannot smuggle through).
- `error-contract.filter.ts` APP_FILTER in app.module; 5xx logs server-side JSON {requestId,status,errorName-whitelisted} only. Express error handler in main.ts covers static/body-parser errors outside Nest's filter.
- Spec `error-contract.spec.ts` (2 tests). `scripts/smoke.sh`: /ready 200, x-request-id header, 404 contract body with requestId.

## Proof (real numbers)
Real policy code executed on this VM (Node type-stripping): 30/30 passed (23 + 7 Codex-finding regressions) — valid id kept, space/newline/200-char ids regenerated, UUID generated, query token stripped, JWT/long path segments redacted while UUID kept, log levels info/warn/error, hung DB check timed out at 30ms (test timeout), 5 concurrent hung probes = 1 underlying query, ready with degraded optional services, not_ready on DB down, /ready rate-exempt, Arabic 409/429 passthrough with code+requestId, English 404 -> Arabic fallback, 500/503 no secret/stack leak, nested services secret dropped, invalid health values dropped, validation array -> Arabic + 2 details, unknown error -> 500 generic. smoke.sh bash syntax OK.
NOT verified here: Nest build/unit tests/CI (no node_modules on this VM; CI is the pending gate), live /ready against a real database, deployment, SMS, payment. Quality gate: rules pack respected (backend-only; no Flutter/setState change), single-source policies, Arabic RTL-facing messages, no secrets logged or returned.
