# Staging & Prod-Testing Pipeline Setup

This guide wires up an internet-accessible **staging environment** (`staging.<domain>` + `*.staging.<domain>`) on **Vercel + Railway/Render/Fly + Neon + Cloudflare Access**, isolated from live production users and search engines.

## Built-in Repo Guardrails (Already Active)
- **Crawler & SEO isolation:** [`lib/tenant-edge.ts`](../../lib/tenant-edge.ts), [`app/robots.ts`](../../app/robots.ts), and [`app/sitemap.ts`](../../app/sitemap.ts) automatically detect `TENANT_BASE_DOMAIN` containing `staging.` (or `VERCEL_ENV=preview`) and emit `X-Robots-Tag: noindex, nofollow`, `Disallow: /`, and an empty sitemap.
- **Database & RLS safety:** With `ENVIRONMENT=staging`, FastAPI enforces PostgreSQL Row-Level Security (`app_user` non-owner role), requires `REDIS_URL`, and keeps `RUN_MIGRATIONS_ON_STARTUP=false` so migrations run once in CI before container replicas boot.
- **CI/CD workflows:**
  - [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) runs backend/frontend checks on `staging` PRs and pushes, and publishes `ghcr.io/<org>/<repo>/backend:staging`.
  - [`.github/workflows/staging-deploy.yml`](../../.github/workflows/staging-deploy.yml) runs after `CI/CD Pipeline` succeeds on `staging` to apply Alembic migrations, verify `app_user` RLS, trigger backend deployment, and run staging smoke checks.

---

## 1. Git Branching Workflow
1. Create the `staging` branch from `main` (one-time):
   ```bash
   git checkout main && git pull
   git checkout -b staging && git push -u origin staging
   ```
2. Developers open PRs from `feature/*` → `staging` to test changes over the internet.
3. Once verified on staging, open a PR from `staging` → `main` (or `production`) to ship live.

---

## 2. Neon PostgreSQL (`staging` Branch)
1. In Neon Console, create a persistent branch named `staging` from your `main` branch.
2. Copy the **owner connection string** as `STAGING_MIGRATION_DATABASE_URL` (used only by CI for Alembic).
3. Provision the non-owner runtime RLS role (`app_user`) once against the Neon `staging` branch:
   ```bash
   MIGRATION_DATABASE_URL="<neon-staging-owner-url>" \
   APP_USER_PASSWORD="<strong-staging-app-user-password>" \
   python scripts/provision_rls_app_user.py --role app_user
   ```
4. Save the resulting `app_user` connection string as `STAGING_DATABASE_URL` (used by the staging backend runtime).

---

## 3. Backend Host (Railway / Render / Fly)
Create a `staging` service/environment tracking the `staging` branch (or `ghcr.io/<org>/<repo>/backend:staging`) at `https://api-staging.<domain>` with:

```env
ENVIRONMENT=staging
DATABASE_URL=<neon-staging-app_user-url>
RUN_MIGRATIONS_ON_STARTUP=false
ALLOW_BYPASSRLS_RUNTIME_ROLE=false
REDIS_URL=<upstash-or-hosted-staging-redis-url>

JWT_SECRET_KEY=<unique-staging-secret-32+-chars>
PROXY_SHARED_SECRET=<unique-staging-proxy-secret>
REVALIDATE_SECRET=<unique-staging-revalidate-secret>
INTERNAL_MAINTENANCE_SECRET=<unique-staging-maintenance-secret>

TENANT_BASE_DOMAIN=staging.<domain>
FRONTEND_URL=https://staging.<domain>
REVALIDATE_URL=https://staging.<domain>/api/revalidate
CORS_ORIGINS=https://staging.<domain>

ALLOW_MOCK_AUTH=false
EMAIL_BACKEND=console
```

> **Note:** Never reuse production `JWT_SECRET_KEY`, `PROXY_SHARED_SECRET`, or database credentials in staging.

---

## 4. Frontend Host (Vercel)
1. In Vercel Project Settings → **Domains**, assign the `staging` Git branch to:
   - `staging.<domain>`
   - `*.staging.<domain>` (for testing multi-tenant clinic subdomains)
2. Add **Preview / `staging` branch** environment variables in Vercel:

```env
# Must stay empty so browser requests use same-origin /api/v1/* Edge proxy
NEXT_PUBLIC_API_URL=
BACKEND_INTERNAL_URL=https://api-staging.<domain>
TENANT_BASE_DOMAIN=staging.<domain>
NEXT_PUBLIC_TENANT_BASE_DOMAIN=staging.<domain>
PROXY_SHARED_SECRET=<same-staging-proxy-secret-as-backend>
REVALIDATE_URL=https://staging.<domain>/api/revalidate
REVALIDATE_SECRET=<same-staging-revalidate-secret-as-backend>
KV_REST_API_URL=<upstash-staging-kv-url>
KV_REST_API_TOKEN=<upstash-staging-kv-token>
```

---

## 5. Edge Auth Gate (Keep Devs In, Users Out)
Choose one (Cloudflare Access is recommended for wildcard subdomains):

- **Option A — Cloudflare Access (Zero Trust):**
  1. Create a Self-Hosted Application covering `staging.<domain>` and `*.staging.<domain>`.
  2. Add an **Allow** policy restricted to your dev team's email addresses or GitHub organization.
  3. Create a **Service Token** (`CF-Access-Client-Id` / `CF-Access-Client-Secret`) with a **Service Auth** policy so GitHub Actions smoke tests can pass through.
- **Option B — Vercel Deployment Protection:**
  1. Enable **Vercel Authentication** or **Password Protection** for Preview deployments in Project Settings → Deployment Protection.

---

## 6. GitHub Environment (`staging`) Secrets & Variables
In GitHub Repo Settings → **Environments** → create `staging`:

| Type | Name | Required | Purpose |
| :--- | :--- | :---: | :--- |
| Secret | `STAGING_MIGRATION_DATABASE_URL` | Yes | Neon `staging` owner URL for `alembic upgrade head` |
| Secret | `STAGING_DATABASE_URL` | Recommended | Neon `staging` `app_user` URL for RLS verification |
| Secret | `STAGING_BACKEND_DEPLOY_HOOK_URL` | Optional | Railway/Render/Fly deploy webhook (omit if host auto-deploys on branch push) |
| Secret | `CF_ACCESS_CLIENT_ID` | If gated | Cloudflare Access service token ID for CI smoke checks |
| Secret | `CF_ACCESS_CLIENT_SECRET` | If gated | Cloudflare Access service token secret for CI smoke checks |
| Variable | `STAGING_FRONTEND_URL` | Recommended | e.g. `https://staging.<domain>` (verifies `noindex` + `/robots.txt`) |
| Variable | `STAGING_BACKEND_URL` | Recommended | e.g. `https://api-staging.<domain>` (verifies `/health`) |
