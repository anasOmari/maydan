DONE taskId=T59
Batch T57+T58+T59 in ONE push (batching to cut permission cards). T57: favorites guard. T58: role-assignment guard (chosen from code audit: addRole had no user/active check). T59: KYC submission/review guard (audit: unlimited pending flood, banned submit, re-review flip, aggregate/badge bugs, banned admin). Executed by Muse here; Codex via stdin/stdout for design + code review (it cannot edit files on this VM — disclosed); its findings (stale seller read after lock, favorite/KYC deadlock lock order, KYC submit ban race, stale admin authorization) were fixed. No Flutter favorites screen exists (search: 0 hits under apps/), so no presentation change was needed (rules pack: policies are single-source domain logic, Arabic RTL messages, no setState anywhere in batch). No live deployment or real payment claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment.

## T57 — حماية المفضلة من الإعلانات الموقوفة والمحظورين
- Gap: favorite() upserted any listingId (suspended/nonexistent — FK 500) for banned users; favorites() leaked suspended/banned-seller listings.
- `api/src/trust/favorite.policy.ts` (new, single source): eligible = status active + not deleted + not past expiresAt + seller active/not deleted; UUID parse; Arabic messages; Prisma where-fragment mirroring the predicate.
- `trust.service.ts`: malformed id Arabic 400; banned caller Arabic 403; missing/deleted caller Arabic 404; missing/suspended/rejected/pending/expired/deleted/banned-seller listing one Arabic 404 with ZERO rows (no leak of which state); listing+user rows locked FOR UPDATE (users in id order, eligibility re-read after locks — Codex fix); repeat favorite idempotent. favorites() applies the same predicate: suspended/banned-seller rows hidden but kept, reappear when eligible again; banned caller 403.
- Spec `favorite.spec.ts` (7 tests).

## T58 — منع المحظور من منح نفسه أدوار بائع/مندوب
- Gap: addRole() never checked the user exists or is active — a banned account could arm merchant/delegate/tourism_office/farm_owner roles while banned; errors were English.
- `api/src/users/role-assignment.policy.ts` (new, single source): self-assignable whitelist (admin never), normalization, Arabic messages. No KYC requirement or role-count cap invented (onboarding stays as designed).
- `users.service.ts`: invalid/admin role Arabic 400 zero rows; missing/deleted user Arabic 404; banned Arabic 403 zero rows; unseeded role Arabic 400; user row locked FOR UPDATE against a concurrent ban; repeat idempotent. me() Arabic 404 and now returns isActive so clients can show the ban state.
- Spec `role-assignment.spec.ts` (6 tests).

## T59 — حماية تقديم ومراجعة KYC
- Gap: submit() accepted unlimited pending documents from banned/missing users (review-queue flood, non-transactional); adminReview() could re-review/flip any document repeatedly, set account status from the last document only (rejecting one stripped verification from another), never cleared a stale verified badge, was non-transactional, and requireAdmin ignored a banned admin.
- `api/src/kyc/kyc-guard.policy.ts` (new, single source): doc types, MAX_PENDING_KYC_DOCUMENTS=5 (pending cap, not lifetime — resubmission after rejection stays allowed), submission parse with Arabic messages, aggregate status verified > pending > rejected.
- `kyc.service.ts` submit(): banned Arabic 403 / missing Arabic 404 zero rows; identical still-pending document returned instead of duplicated; 6th pending Arabic 429 zero rows; advisory lock + user-row lock (Codex fix); verified account never downgraded. adminReview(): active admin only (banned admin Arabic 403, re-checked under row lock inside the transaction — Codex fix); one-shot review, replay Arabic 409 zero changes; document + aggregate account status + listing badge (set AND cleared) + audit log in ONE transaction; lock order listings-then-users matching favorite() (Codex deadlock fix). Arbitrary http(s) fileUrl kept as-is (no host restriction invented; authorized upload reference is a future task once storage accounts exist).
- Spec `kyc-guard.spec.ts` (9 tests). `scripts/smoke.sh`: unauthenticated favorite/add-role/KYC-submit 401 checks.

## Proof (real numbers)
Real spec+service+policy code executed on this VM (Node type-stripping, in-memory Prisma mocks shaped like the specs, only constructor parameter-properties/decorators/imports adapted in scratch): 22/22 passed.
- T57: active favorite 1 row, repeat still 1; 7 unavailable variants (shadow_hold/rejected/expired-date/deleted/banned-seller/pending_review/missing) Arabic 404 rows=0; malformed Arabic 400 rows=0; banned 403 rows=0; list 1 -> suspended 0 -> restored 1 -> seller banned 0 (row kept=1) -> reinstated 1.
- T58: merchant added roles=[merchant], repeat rows=1; admin/ADMIN/invalid Arabic 400 rows=0; banned x3 roles 403 rows=0; missing 404, unseeded role 400 rows=0.
- T59: duplicate pending same id rows=1; banned/missing/invalid rows=0; 5 pending accepted, 6th 429 rows=5, after 1 rejection resubmit rows=6; verify -> kycStatus verified, badge true, audit=1; replay flip 409, still verified/badge true/audit=1; reject 2nd doc keeps verified+badge; reject only doc -> rejected + stale badge cleared false; non-admin/banned-admin 403, audit=0.

## Verification honesty
- Verified here: 22/22 simulation above; brace/paren balance 0/0 on all batch .ts; grep: no setState in batch; smoke.sh bash -n OK.
- NOT verified here: api vitest/build, flutter analyze/test, admin build could not run on this VM (no node_modules, no flutter/dart) — GitHub CI is the pending verification gate; real Postgres row/advisory locks unproven locally. CI result not observable from here = pending, not claimed green.
- Next T60: notifications guard (registerPushToken: banned/missing user can register, unbounded token length and unbounded tokens per user = FCM fan-out amplification in create(), token upsert steals another user's token row).
