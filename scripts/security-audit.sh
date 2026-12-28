#!/usr/bin/env bash
# Maydan security audit (T27/T29): production runtime dependency
# vulnerabilities (--omit=dev, per Anas decision 2026-12-28) + tracked
# secrets. Exits non-zero if any non-excepted high/critical production
# runtime vulnerability or secret-like pattern is found. Read-only.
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

# Approved devDependency exception (Anas 2026-12-28): prisma@6.19.3 CLI is a
# devDependency pulled into --omit=dev audit only via @prisma/client's optional
# peerDependency; Prisma 8 rewrite is explicitly deferred post-launch.
for dir in api apps/web; do
  echo "== npm audit --omit=dev (high+) in $dir =="
  if (cd "$dir" && node -e "
    const { spawnSync } = require('child_process');
    const r = spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8' });
    const data = JSON.parse(r.stdout || '{}');
    const vulns = data.vulnerabilities || {};
    const excepted = new Set(['prisma', '@prisma/config', 'deepmerge-ts', 'effect']);
    const unexpected = [];
    const skipped = [];
    for (const [name, v] of Object.entries(vulns)) {
      if (v.severity !== 'high' && v.severity !== 'critical') continue;
      if (excepted.has(name)) skipped.push(name + '(' + v.severity + ')');
      else unexpected.push(name + '(' + v.severity + ')');
    }
    if (skipped.length) console.log('Documented devDep exception (Anas 2026-12-28): ' + skipped.join(', '));
    if (unexpected.length) {
      console.error('FAIL: unexpected high/critical runtime vulns: ' + unexpected.join(', '));
      process.exit(1);
    }
    console.log('OK: 0 non-excepted high/critical runtime vulnerabilities in $dir');
  "); then
    true
  else
    fail=1
  fi
done

if [ "$fail" -eq 0 ]; then echo "OK: security audit passed"; else echo "FAIL: security audit"; fi
exit "$fail"
