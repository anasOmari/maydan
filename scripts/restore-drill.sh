#!/usr/bin/env bash
# Maydan restore drill (T25): restore the newest dump into a SCRATCH
# database, count tables/rows, then drop the scratch DB. The source
# database is never touched. A backup that was never restored is not
# a backup — this drill must pass before launch and monthly after.
#   ADMIN_DATABASE_URL=postgresql://user:pass@host:5432/postgres ./scripts/restore-drill.sh [dump.sql.gz]
set -euo pipefail
: "${ADMIN_DATABASE_URL:?ADMIN_DATABASE_URL is required (env only)}"
dump="${1:-$(ls -t backups/maydan-*.sql.gz | head -1)}"
scratch="maydan_restore_drill"
base="${ADMIN_DATABASE_URL%/*}"

run_psql() {
  local url="$1"
  shift
  if command -v psql >/dev/null 2>&1; then
    psql "${url}" "$@"
  else
    local docker_url
    docker_url="$(printf '%s' "${url}" | sed -E 's/@(localhost|127\.0\.0\.1)([:/])/@host.docker.internal\2/')"
    docker run --rm -i --add-host=host.docker.internal:host-gateway postgres:16 psql "${docker_url}" "$@"
  fi
}

run_psql "${ADMIN_DATABASE_URL}" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS ${scratch};"
run_psql "${ADMIN_DATABASE_URL}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE ${scratch};"
gunzip -c "${dump}" | run_psql "${base}/${scratch}" -v ON_ERROR_STOP=1 >/dev/null
run_psql "${base}/${scratch}" -Atc "SELECT 'tables=' || count(*) FROM information_schema.tables WHERE table_schema='public';"
run_psql "${base}/${scratch}" -Atc "SELECT 'listings=' || count(*) FROM listings;" || echo "listings table not present"
run_psql "${ADMIN_DATABASE_URL}" -v ON_ERROR_STOP=1 -c "DROP DATABASE ${scratch};"
echo "OK: restore drill passed from ${dump}"
