DONE taskId=T53
Batch T51+T52+T53 in ONE push (Anas asked to batch tasks to cut permission cards). T51: OTP request abuse cap. T52: report abuse guards + distinct-reporter auto-suspend. T53: chat abuse guards. Executed by Muse here; Codex was used via stdin/stdout for design and code review because it cannot edit files on this VM (disclosed, not hidden); its one major finding (report dedup bypass by toggling the second target field) was fixed by requiring exactly one target per report. No live deployment or real payment claimed; launch still waits on Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment.

## T51 — حد طلبات رمز التحقق ومنع إغراق SMS والتخمين
- Gap: `requestOtp` created unlimited codes — SMS bombing once SMS is connected, and each fresh code reset the 5-attempt guessing budget (verify checks only the latest code), so brute force was unbounded; the code was also logged unconditionally.
- `api/src/auth/otp-abuse.policy.ts` (new, single source): max 3 requests per phone per 10 minutes counting every row in the window (consumed/expired included), Jordan phone shape `+9627xxxxxxxx`, Arabic messages, `shouldLogOtpCode` false in production. Guessing bound: 3 codes x 5 attempts = 15 tries per 10 minutes.
- `auth.service.ts`: phone validated (Arabic 400, zero rows), count+create under a per-phone Postgres advisory lock inside one transaction, excess refused Arabic 429 writing nothing, code logged only outside production (dev has no SMS provider yet).
- Flutter: `features/auth/domain/auth_errors.dart` (labels/logic in domain, presentation purity) maps the 429/Arabic server message to clear Arabic guidance; `AuthNotifier` (Riverpod) uses it for request+verify; Arabic RTL unchanged. Test `auth_errors_test.dart`.
- Spec `otp-abuse.spec.ts`: cap/boundary/consumed-counts/other-phone/invalid/concurrent-edge.

## T52 — منع البلاغات المكررة والكيدية وحماية الإيقاف التلقائي
- Gap: `TrustService.report` accepted anything — unlimited duplicates from one reporter flooded the admin queue and 3 confirmed duplicates from ONE person auto-suspended a listing (T36 counted raw rows); self-reports, nonexistent targets, and banned reporters with a valid JWT all passed.
- `api/src/trust/report-abuse.policy.ts` (new, single source): one OPEN report per reporter+target, max 10 reports per reporter per 24 hours, reason 3-200 chars, details max 1000, Arabic messages.
- `trust.service.ts`: exactly one target (listing XOR user — Codex-review fix), target must exist, no self-report/own-listing, banned reporter 403 Arabic, dedup (409 Arabic) + daily cap (429 Arabic) under a per-reporter advisory lock; after dismissal the same target can be reported again.
- `admin/moderation.policy.ts` + `admin.service.ts`: auto-suspend and the admin queue count DISTINCT confirmed reporters (`countDistinctReporters`), so duplicates/history can never suspend; threshold stays 3. Existing T36 spec semantics preserved (reporters were already distinct there).
- Spec `report-abuse.spec.ts`: distinct counting, duplicate 409, re-report after dismissal, self/own/banned/missing/bad-text/both-targets refused with zero rows, daily cap + window aging, concurrent duplicates = one row.

## T53 — حد إغراق المحادثات ومنع المحظور من المراسلة
- Gap: `ChatService.send` checked membership + contact leak only — banned accounts with a valid JWT could keep messaging, flooding was unlimited, length unbounded; `start()` opened chats on suspended listings / banned sellers.
- `api/src/chat/chat-abuse.policy.ts` (new, single source): max 20 messages/minute per sender across ALL conversations, max 1000 code points, Arabic messages.
- `chat.service.ts`: trimmed bounded text, contact-leak block kept (T42 policy), membership, banned sender 403 Arabic, flood cap (429 Arabic) under a per-sender advisory lock; new chats only on active listings of active sellers (existing conversations stay readable), self-chat refused Arabic.
- Spec `chat-abuse.spec.ts`: trim/empty/1001/contact-leak/non-member, banned sender, 20-across-conversations then 21st 429, window moves, concurrent edge = one succeeds.
- `scripts/smoke.sh`: unauthenticated report/chat creation rejected 401 checks.

## Proof (real numbers)
Real service+policy code executed on this VM (Node type-transform, in-memory Prisma mocks identical in shape to the specs, only constructor parameter-properties adapted in the scratch copy; contact-leak stubbed to its phone rule): 19/19 checks passed.
- T51: 3 requests ok (rows=3), 4th refused 429 Arabic (rows still 3), other phone unaffected (rows=4), invalid phone 400 (rows=4), concurrent at cap edge exactly 1 succeeds (rows=3), guessing bound 15/10min, no production code logging.
- T52: first report stored trimmed, duplicate open 409 Arabic (rows=1), self/own-listing/missing-target/bad-text/both-targets refused 5/5 (rows=1), banned reporter 403 (rows=1), distinct counting 3-confirmed-same-reporter=1 (no suspend) vs 3 reporters=3 (suspend), 11th report in 24h refused 429 Arabic (rows=10).
- T53: normal message trimmed/stored, empty/1001-chars/contact-leak/non-member refused 4/4 (rows=1), banned sender 403 (rows=1), 20 messages/minute across 2 conversations ok, 21st refused 429 Arabic (rows=20), after the window moves sending works (rows=21).

## Verification honesty
- Verified here: the 19/19 real-code simulation above; Dart brace/paren balance 0/0 on fetched .dart files; grep: no setState in fetched auth/home features; smoke.sh `bash -n` OK; spec/admin files parse under Node type-stripping.
- NOT verified here: api vitest/build, flutter analyze/test/build, admin web build could not run on this VM (no Flutter SDK, partial repo checkout via connector, no node_modules); real PostgreSQL advisory-lock behavior not exercised (mocks serialize transactions). GitHub Actions CI on push is the verification gate; CI result was not observable from here at report time = pending verification gate. If CI fails, this DONE must be corrected.
- Known limits, not hidden: OTP cap is per phone, not per IP (distributed SMS bombing across many numbers needs a gateway/IP limiter at launch); caps (3/10min OTP, 10/day reports, 20/min chat) are initial policy without usage data; multi-account abuse is out of scope.
- Quality gate: RULES PACK applied — Riverpod only/no setState for app state, Feature-First (auth domain layer added), SOLID/DIP (single-source policies, repository interface untouched), Clean Architecture layers, presentation purity (error labels in domain, no logic in presentation), backend+frontend security (advisory-lock race safety, bounded inputs, no secret logging), Arabic RTL UI with existing loading/error states. Real numbers only; no deployment/payment claimed.
