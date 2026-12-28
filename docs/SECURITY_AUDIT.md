# Maydan — Security audit (T27)

Status: audit script ready; staging/production are NOT deployed yet.
This gate proves the pushed code carries no tracked secrets and no
known high/critical dependency vulnerabilities, and that the T26 CI
workflow actually ran green on GitHub Actions (not only locally).

## What runs
- scripts/security-audit.sh: fails if .env / .env.staging / backups/
  are tracked, if a secret-like pattern (private key, cloud/GitHub/
  API key shapes) appears in tracked files, or if npm audit reports
  high/critical vulnerabilities in api or apps/web.
- GitHub Actions: the latest run on main must be observed with
  conclusion success (gh run list / gh run view). A workflow that was
  only validated locally is not proof.

## Rules
- Fix vulnerabilities with npm audit fix only (never --force, never a
  breaking major upgrade inside this gate); re-run builds and tests
  after any fix and record before/after counts.
- If a secret-like hit is a false positive, record the file and why;
  never print the value. If it is real, stop: rotate it and report
  BLOCKED — deleting the line does not un-leak a pushed secret.
- A red Actions run is fixed at the root cause; never delete or skip
  a failing CI check to go green.
