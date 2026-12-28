# Maydan — Launch Gate (T23)

## Production config rules (must pass, with evidence in REPORT.md)
- [x] No hardcoded localhost / 127.0.0.1 in production code paths
      (api/src, apps/mobile/lib, apps/web app source).
      Allowed only as an explicit dev default behind environment config,
      or in docs/tests — every remaining match listed in REPORT.md.
- [x] Flutter API base URL comes from --dart-define=API_BASE_URL
- [x] Web API base URL comes from NEXT_PUBLIC_API_URL
- [x] API port / database / secrets come from environment only
- [x] No secret values anywhere in the repo; .env not tracked by git
- [x] api build, flutter analyze/test/build web, web build all pass
- [x] Quality gate: no setState in lib/features, lib root = main.dart only,
      no top-level const maps / business logic in presentation
- [x] Security smoke: protected route without token = 401

## External accounts — Anas only (list, never buy/invent/deploy)
- [ ] SMS/OTP provider account + Sender ID in Anas name
- [ ] Payment merchant account: CliQ + cards
- [ ] Hosting + domain + TLS
- [ ] Object storage for listing images
- [ ] Push notifications (FCM/APNs)

## Go / no-go
GO to staging deployment only after every config check above passes AND
the external accounts exist. Until then staging/production is NOT deployed
and must never be claimed as deployed.
