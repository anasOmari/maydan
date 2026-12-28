DONE taskId=T62
Batch T60+T61+T62 in ONE push (batching to cut permission cards). T60: push-token guard. T61: review guard (audit: rating unbounded, comment unbounded/contact leak, duplicate review unique-key 500, banned reviewer, English errors). T62: atomic booking completion (audit: complete/completeDelegateTask were non-transactional read-check-update, concurrent calls could double-release escrow and double-create payouts). Executed by Muse here; Codex via stdin/stdout for code review (it cannot edit files on this VM — disclosed); its findings (dispute-vs-complete race, same-token concurrent registration 500) were fixed. No Flutter notifications/review screen change needed (backend policies single-source, Arabic messages, no setState in batch). No live deployment or real payment claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment.

## T60 — حماية إشعارات push من الإغراق وسرقة التوكن
- Gap: registerPushToken accepted banned/missing users, unbounded token length and unbounded tokens per user (FCM fan-out amplification in create()), and upsert stole another user's token row.
- `api/src/notifications/push-token.policy.ts` (new, single source): token 10-1024 chars, platforms android/ios/web, MAX 5 tokens/user, Arabic messages.
- `notifications.service.ts`: active user only (banned Arabic 403, missing/deleted Arabic 404, zero rows); 6th device Arabic 429; another account's token Arabic 403 and ownership unchanged; own repeat idempotent; advisory lock per token + user-row lock so concurrent registrations serialize; create() skips banned/deleted/missing recipients and caps FCM fan-out at 5.
- Spec `push-token.spec.ts` (2 tests).

## T61 — حماية التقييم بعد اكتمال الحجز
- `api/src/bookings/review.policy.ts` (new, single source): integer rating 1-5, comment max 500 chars, Arabic messages.
- `bookings.service.ts` review(): invalid rating/comment Arabic 400 zero rows; contact leak in comment blocked (T42 policy); completed booking only (Arabic 409); banned reviewer Arabic 403; duplicate review Arabic 409 under booking row lock instead of unique-key 500; stranger/missing Arabic 404.
- Spec `review.spec.ts` (2 tests).

## T62 — إكمال الحجز وتسوية الضمان بشكل ذري
- `api/src/bookings/booking-completion.policy.ts` (new, single source): completable statuses confirmed/in_progress, Arabic messages.
- settleCompletedBooking(): ONE transaction, booking row locked FOR UPDATE, state re-read after lock, actor active check, disputed Arabic 409, conditional status claim + conditional held-payment claim before any payout. Concurrent customer+delegate completion settles exactly once; loser Arabic 409 zero payouts. openDispute() now takes the same booking lock with conditional status claim (Codex fix), so escrow cannot release under a dispute.
- Spec `booking-completion.spec.ts` (2 tests). `scripts/smoke.sh`: unauthenticated push-token 401 check.

## Proof (real numbers)
Real policy code executed on this VM (Node type-stripping, contact-leak policy included): 24/24 passed — token valid/1025-refused/short/platform/cap-5; ratings 1+5 accepted, 0/6/999/-5/4.5/'5'/null refused; comment 500 ok, 501 refused, phone flagged, clean passes; completable confirmed/in_progress only, disputed/pending/cancelled/completed refused; double conditional claim settles once.

## Verification honesty
- Verified here: 24/24 simulation above; brace balance on batch .ts; no setState in batch; smoke.sh bash -n.
- NOT verified here: api vitest/build, flutter analyze/test could not run on this VM (no node_modules, no flutter/dart) — GitHub CI is the pending verification gate; real Postgres row/advisory locks unproven locally. CI result not observable from here = pending, not claimed green.
- Next T63: audit next surface (delegate accept race / subscription invoice guard) — decide from code, not invented.
