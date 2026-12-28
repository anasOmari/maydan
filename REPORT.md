DONE taskId=T31
Result: Launch automation prepared for Supabase (DB pooler + Storage bucket via env), Firebase (FCM HTTP v1 backend + Flutter Riverpod push token registration), and Railway (railway.toml + api/Dockerfile + apps/web/Dockerfile + GET /health + .env.production.example + docs/LAUNCH_AUTOMATION.md). No live deployment claimed; 3 account-only steps for Anas are documented.

## Build & Test Evidence
- `api`: `npm run build` OK; `npm test` OK (3 test files, 5 tests passed: `app.controller.spec.ts`, `storage.service.spec.ts`, `fcm.service.spec.ts`).
- `apps/web`: `npm run build` OK (Next.js 16.5.3, static routes `/`, `/_not-found`, `/admin`).
- `apps/mobile`: `flutter analyze` OK (`No issues found!`); `flutter test` OK (1 test passed); `flutter build web` OK (`Built build/web`).
- `scripts/security-audit.sh`: OK (0 high/critical runtime vulnerabilities in `api` and `apps/web`, 0 secret-like patterns, `.env`/backups untracked).

## Quality Gate Evidence
- `grep -rn "setState" lib/features`: `OK: no setState`
- `find lib -maxdepth 1 -name "*.dart"`: `lib/main.dart` only
- `grep -rn "^const _" lib/features/*/presentation`: `OK: presentation pure`
- `flutter analyze`: `No issues found!`
- Tracked secrets/env: `OK: none tracked`

## Remaining Account Steps (Anas Only — see `docs/LAUNCH_AUTOMATION.md`)
1. **Supabase**: Create project `maydan`, copy Transaction Pooler `DATABASE_URL` (`:6543?pgbouncer=true&connection_limit=1&sslmode=require`), Direct URL (`:5432`), `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and create public bucket `listing-images`.
2. **Firebase**: Create project `maydan`, generate Service Account private key JSON for `FIREBASE_SERVICE_ACCOUNT_JSON`, and download `google-services.json` / `GoogleService-Info.plist` for mobile release builds.
3. **Railway**: Connect GitHub `anasOmari/maydan` (`main`), create `api` service (Root Directory `api`) and `web` service (Root Directory `apps/web`), paste env vars from `.env.production.example`, run `npx prisma migrate deploy` once against Direct URL, and verify `GET https://<api-domain>/health`.
