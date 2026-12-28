#!/usr/bin/env bash
# Maydan security audit (T27): dependency vulnerabilities + tracked
# secrets. Exits non-zero if anything high/critical or secret-like is
# found. Read-only: it never fixes, deletes, or prints secret values.
set -u
cd "$(dirname "$0")/.." || exit 1
fail=0

echo "== tracked env/backup files =="
if git ls-files | grep -E "(^|/)(\.env(\.staging)?$|backups/)"; then
  echo "FAIL: env/backup tracked"; fail=1
else
  echo "OK: env and backups not tracked"
fi

echo "== secret-like patterns in tracked files (names only) =="
hits="$(git ls-files -z | grep -zvE "package-lock\.json$|security-audit\.sh$|SECURITY_AUDIT\.md$" | xargs -0 grep -lIE "BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{32,}" 2>/dev/null || true)"
if [ -n "$hits" ]; then
  echo "FAIL: secret-like pattern in:"; echo "$hits"; fail=1
else
  echo "OK: no secret-like patterns"
fi

for dir in api apps/web; do
  echo "== npm audit (high+) in $dir =="
  if (cd "$dir" && npm audit --audit-level=high); then
    echo "OK: $dir no high/critical vulnerabilities"
  else
    echo "FAIL: $dir has high/critical vulnerabilities"; fail=1
  fi
done

if [ "$fail" -eq 0 ]; then echo "OK: security audit passed"; else echo "FAIL: security audit"; fi
exit "$fail"
