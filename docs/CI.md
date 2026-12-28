# Maydan — CI (T26)

Status: workflow ready; staging/production are NOT deployed yet and CI
does not deploy anything. It only proves every push builds and passes
the quality gate.

## What runs on push to main and on pull requests
- api: npm install, prisma generate (dummy DATABASE_URL), build, tests
  if a test script exists.
- mobile: flutter pub get, analyze, test, build web.
- web: npm install, build (/admin).
- quality-gate: no setState in lib/features, only main.dart at lib
  root, no top-level const maps in presentation folders, no .env /
  .env.staging / backups/ tracked in git.

## Rules
- No real secrets in YAML, ever. Dummy CI values are labelled as such.
  Real deploy secrets go in GitHub Secrets when hosting exists.
- A red CI run blocks merging/deploying. Fix the cause; never delete
  or skip a failing check to go green.
- Keep CI commands identical to the local validation commands so a
  green local run predicts a green CI run.

## Local equivalent (what T26 proved)
Run the same commands from the repo root: api build, mobile
analyze/test/build web, web build, and the four quality-gate greps.
