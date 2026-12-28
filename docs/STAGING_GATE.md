# Maydan — Staging Gate (T22)

## Local readiness checks (all must pass, with evidence in REPORT.md)
- [x] api: npm run build
- [x] mobile: flutter analyze (No issues found)
- [x] mobile: flutter test (All tests passed)
- [x] mobile: flutter build web
- [x] web admin: npm run build
- [x] Quality gate: grep setState in lib/features = none
- [x] Quality gate: lib root dart files = main.dart only
- [x] Quality gate: no top-level const maps/business logic in presentation
- [x] Security: .env not tracked by git, no secret values in repo
- [x] Security smoke: protected route without token = 401
- [x] Security smoke: non-owner listing image upload = 403
- [x] Anti-fraud smoke: image containing a phone number = 400 blocked
- [x] Functional smoke: GET /listings?section=farm returns active listings, cheapest first

## Launch blockers (list only — do not buy, invent, or deploy production)
- [ ] SMS/OTP provider account + Sender ID (in Anas name)
- [ ] Payment gateway: CliQ/cards merchant account
- [ ] Hosting, domain, object storage for listing images, push notifications

## Verdict rule
DONE taskId=T22 only if every local readiness check passes with evidence.
If any code/security check fails: first line BLOCKED taskId=T22 + the failing evidence.
Never claim staging/production is deployed unless it actually is.
