# Maydan — Staging Deploy Runbook (T24)

Status: package ready, NOT deployed. No hosting/domain/accounts exist yet.

## Prerequisites (Anas only — never buy/invent on his behalf)
- [ ] Hosting (VPS or PaaS) + domain + TLS
- [ ] SMS/OTP provider + Sender ID in Anas name
- [ ] Payment merchant: CliQ + cards
- [ ] Object storage for listing images
- [ ] Push notifications (FCM/APNs)

## Deploy (once prerequisites exist)
1. Copy .env.staging.example to .env.staging on the server, fill real values.
2. docker compose -f docker-compose.staging.yml --env-file .env.staging up -d --build
3. Run Prisma migrations against the staging database.
4. Smoke: GET /auth/me without token = 401; listings sorted cheapest first.
5. Build web with NEXT_PUBLIC_API_URL and Flutter with
   --dart-define=API_BASE_URL pointing at the staging API (https).

## Backup / rollback
- Daily pg_dump of maydan_db volume; test one restore before launch.
- Rollback = previous image tag + restore last good dump; never edit
  production data by hand.

## Go / no-go
GO only when every prerequisite exists AND smoke checks pass on staging.
Until then never claim staging/production is deployed.
