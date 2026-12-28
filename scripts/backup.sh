#!/usr/bin/env bash
# Maydan DB backup (T25). Connection comes from the environment only:
#   DATABASE_URL=postgresql://user:pass@host:5432/db ./scripts/backup.sh
# Or inside staging: docker compose exec -T db pg_dump ... (see docs).
# Dumps land in backups/ which must stay gitignored — never commit a dump.
set -euo pipefail
: "${DATABASE_URL:?DATABASE_URL is required (env only, never hardcode)}"
mkdir -p backups
stamp="$(date +%Y%m%d-%H%M%S)"
out="backups/maydan-${stamp}.sql.gz"

run_pg_dump() {
  if command -v pg_dump >/dev/null 2>&1; then
    pg_dump "${DATABASE_URL}"
  else
    local docker_url
    docker_url="$(printf '%s' "${DATABASE_URL}" | sed -E 's/@(localhost|127\.0\.0\.1)([:/])/@host.docker.internal\2/')"
    docker run --rm --add-host=host.docker.internal:host-gateway postgres:16 pg_dump "${docker_url}"
  fi
}

run_pg_dump | gzip > "${out}"
echo "OK: backup written ${out} ($(du -h "${out}" | cut -f1))"
