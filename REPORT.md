DONE taskId=T56
Batch T54+T55+T56 in ONE push (batching to cut permission cards). T54: no paid-plan activation without confirmed real payment. T55: commission follows the seller's real paid plan + missing rate never 0%. T56: listing-creation flood cap. Executed by Muse here; Codex via stdin/stdout for design + code review (it cannot edit files on this VM — disclosed); its findings (legacy fake invoices, null-section, category side-effect, wrong-subscription selection, future-dated invoice) were fixed. No Flutter plans/favorites screen exists, so no presentation change was needed (rules pack: policies are single-source domain logic, Arabic RTL messages, no setState anywhere in batch). No live deployment or real payment claimed; launch waits Anas's 4 account steps (Supabase, Firebase, Railway, Cloudflare/sooqflare.com) + SMS/payment.

## T54 — منع تفعيل باقة مدفوعة بدون دفع حقيقي
- Gap: subscribe() activated any plan instantly and wrote a 'paid' invoice for paid plans with no gateway — pro benefits/lower commission free, fake paid record, unlimited duplicate active subscriptions, expired still listed in mine().
- `api/src/subscriptions/subscription-activation.policy.ts` (new, single source): paid = monthlyPrice>0, benefit window (active + started + not ended), Arabic messages.
- `subscriptions.service.ts`: paid plan refused Arabic 403 with ZERO rows (no subscription, no invoice) until gateway-confirmed payment exists; free plan activates under per-user advisory lock, duplicate benefit-active refused 409 Arabic; banned 403, missing user/plan/inactive plan refused Arabic; plans() only isActive; mine() only benefit-active (expired grants nothing).
- Spec `subscription-activation.spec.ts`.

## T55 — العمولة حسب الباقة المدفوعة فعليًا
- Gap: payBooking always charged 'basic' (paying pro never got 5%/8%) and a missing commission_rates row silently meant 0% commission.
- `api/src/payments/commission-plan.policy.ts` (new, single source): 'pro' only for benefit-active paid subscription in the SAME non-null section with its own paid invoice >= plan price, paidAt inside the subscription window and not future-dated; free/expired/future/wrong-section/unpaid = 'basic'. Pre-T54 dev rows with fake 'paid' invoices must be purged before launch (no live deployment yet; T54 stops new ones).
- `payments.service.ts`: evaluates ALL benefit-active seller subscriptions (Codex fix), charges that plan's rate, returns commissionPlan; missing rate row refused Arabic before claiming the booking or writing any payment row.
- Spec `commission-plan.spec.ts`.

## T56 — حد إغراق نشر الإعلانات
- Gap: unlimited listing creation per seller (distinct spam stayed active; T41 only held near-duplicates), unbounded title/description/price.
- `api/src/listings/listing-creation.policy.ts` (new, single source): max 10 listings/24h/seller counting every status, title <=120, description <=2000 code points, price <=1,000,000, Arabic messages.
- `listings.service.ts` create(): bounds refused Arabic 400 zero rows; count + category + duplicate/contact/price checks + create in ONE transaction under per-seller advisory lock — 11th refused Arabic 429, no orphan category, parallel creates cannot slip past.
- Spec `listing-creation.spec.ts`. `scripts/smoke.sh`: unauthenticated subscribe/create-listing 401 checks.

## Proof (real numbers)
Real service+policy code executed on this VM (Node type-stripping, in-memory Prisma mocks shaped like the specs, only constructor parameter-properties/decorators adapted in scratch, unrelated listing policies stubbed): 16/16 passed.
- T54: paid refused 403 Arabic (subs=0, invoices=0), free active (subs=1, invoices=0), duplicate 409 (subs=1), expired mine=0, banned 403 (subs=1).
- T55: pro commission 10/net 190 on 200 (5%), basic 14 (7%), expired->basic, unpaid->basic, future-dated invoice->basic, valid pro not hidden by later-ending wrong-section sub, missing rate refused (payments=0, claimed=0).
- T56: 10 created, 11th 429 Arabic (listings=10), title 121 chars 400, price 1,000,001 400 (listings still 10).

## Verification honesty
- Verified here: 16/16 simulation above; brace/paren balance 0/0 on all batch .ts; grep: no 'paid' invoice write in services, no setState in batch; smoke.sh bash -n OK.
- NOT verified here: api vitest/build, flutter analyze/test, admin build could not run on this VM (no node_modules/deps) — GitHub CI is the pending verification gate; real Postgres advisory locks unproven locally. CI result not observable from here = pending, not claimed green.
- Next T57: favorites guard (favorite() accepts nonexistent/suspended listings and banned users; favorites() leaks suspended/banned-seller listings).
