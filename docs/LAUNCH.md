# Maydan Launch Guide

Status: NOT deployed. Deployment starts only after Anas opens the accounts below.
Never put real secrets in this repo. Secrets live in hosting environment variables only.

## Accounts Anas must open (in his name)
1. Hosting + domain + TLS certificate.
2. SMS/OTP provider + Sender ID registered in Anas name.
3. Payment merchant: CliQ + cards.
4. Object storage bucket for listing images + off-server backups.
5. Push notifications: FCM (Android) + APNs (iOS).

## Pre-deploy gate (all must pass, in order)
1. GitHub Actions Maydan CI green on the exact commit to deploy.
2. scripts/security-audit.sh passes (production runtime deps, --omit=dev).
3. Documented exception only: prisma CLI devDependency, Prisma 8 rewrite deferred post-launch.
4. api build + tests pass; web build passes; mobile analyze/test/build pass.
5. Quality gate: no setState in lib/features, only lib/main.dart at lib root,
   no top-level const maps/business logic in presentation folders, flutter analyze clean.
6. No .env, backups, or secret-like patterns tracked in git.

## Deploy order
1. Provision PostgreSQL, set env vars on hosting (names only here, values never in repo):
   DATABASE_URL, JWT_SECRET, API_BASE_URL, SMS provider keys, payment keys, storage keys.
2. Run database migrations, then seed reference data (governorates, roles, plans, rates).
3. Deploy api, verify health + unauthenticated request returns 401.
4. Deploy web admin, verify /admin loads over TLS.
5. Point mobile API_BASE_URL to production, build release, verify OTP login end to end.
6. Smoke test: listings by section cheapest-first, booking, cancellation refund rule,
   image upload owner-only, image with phone number rejected.
7. Enable scheduled backups to object storage and test one restore before announcing launch.

## Rollback
1. Keep previous api/web build deployable; rollback = redeploy previous commit.
2. Database: restore from the pre-deploy backup only if migration corrupted data.
3. Announce downtime in admin before rollback, re-run smoke test after.

## Launch gate
First launch = tourism, farms, market only. No new section before staging gate passes.
