# Maydan — Backup, Restore & Smoke (T25)

Status: scripts ready and drill-tested locally. Staging/production are
NOT deployed yet; no hosting/domain/accounts exist.

## Rules
- Connection strings come from the environment only. Never hardcode a
  password in a script, never commit a dump (backups/ is gitignored).
- Daily backup on staging/production once they exist; keep 7 daily +
  4 weekly copies off-server (object storage, Anas account).
- Restore drill (scripts/restore-drill.sh) before launch, then monthly.
  It restores into a scratch database only and drops it after counting.
- After every deploy: BASE_URL=<api> ./scripts/smoke.sh must pass
  (401 without token, three launch sections public).

## Local drill (what T25 proved)
1. DATABASE_URL=<local dev db> ./scripts/backup.sh
2. ADMIN_DATABASE_URL=<local postgres> ./scripts/restore-drill.sh
3. BASE_URL=http://localhost:3000 ./scripts/smoke.sh (api running)

## Real incident restore (later, on staging/production)
Stop writes, restore the newest good dump into a fresh database,
run smoke against it, then switch DATABASE_URL. Never edit production
data by hand to "fix" a bad restore.
