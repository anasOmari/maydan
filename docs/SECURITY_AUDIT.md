# Maydan — Security audit (T27 / T29)

Status: production runtime audit passing; staging/production are NOT
deployed yet.

## What runs
- scripts/security-audit.sh: fails if .env / .env.staging / backups/
  are tracked, if a secret-like pattern (private key, cloud/GitHub/
  API key shapes) appears in tracked files, or if `npm audit --omit=dev
  --audit-level=high` reports high/critical production runtime
  vulnerabilities in `api` or `apps/web`.
- GitHub Actions: the latest run on `main` must be observed with
  conclusion `success` (`gh run list` / `gh run view`).

## Documented devDependency exception (Anas decision 2026-12-28)
- `npm audit --omit=dev` is the launch gate (production Docker image
  runs `npm prune --omit=dev`, so devDependencies never ship to
  production).
- Unused `@nestjs/mau` was removed in T29 (eliminating `tmp`/`inquirer`).
- Remaining dev-only advisories in `prisma@6.19.3` CLI (`@prisma/config`
  -> `deepmerge-ts`/`effect`) appear in `npm audit --omit=dev` solely
  because `@prisma/client@6.19.3` declares `prisma` as an optional peer
  dependency; they are deferred because `prisma@8.0.1` is Prisma Next
  (`@prisma/orm-postgres`), a full ORM rewrite with no
  `@prisma/client@8.0.1`, deferred until post-launch. `scripts/security-audit.sh`
  explicitly fails on any other high/critical runtime vulnerability.

## Final launch accounts checklist (Anas only — never buy/invent/deploy)
- [ ] Hosting (VPS or PaaS) + domain + TLS certificate
- [ ] SMS/OTP provider account + Sender ID in Anas name
- [ ] Payment gateway merchant account: CliQ + cards
- [ ] Object storage bucket for listing images & off-server backups
- [ ] Push notifications credentials (FCM / APNs)
