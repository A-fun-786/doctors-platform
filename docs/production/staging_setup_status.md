# Staging Environment Setup Log & Remaining Checklist

*Date: December 22, 2026*  
*Related guides:* [`staging_pipeline.md`](./staging_pipeline.md) · [`staging_testing_guide.md`](./staging_testing_guide.md)

## Goal & Architecture
Stand up an internet-accessible **staging environment** isolated from production users, production data, and search engines:
- **Frontend:** Vercel Preview (`staging` branch) at `https://staging.gosmartclinic.com` and `*.staging.gosmartclinic.com`, protected by **Vercel Authentication**.
- **Backend:** Railway `staging` environment (`backend` + `Redis`) at `https://api-staging.gosmartclinic.com` (`ENVIRONMENT=staging`).
- **Database:** Neon PostgreSQL `staging` branch isolated from `main`, enforcing non-owner PostgreSQL RLS (`app_user`).
- **CI/CD:** GitHub Actions (`CI/CD Pipeline` → `Staging Deploy & Verification`) with isolated GitHub `staging` Environment secrets.

---

## 1. Completed Work

### A. Repository & GitHub Actions (Branch: `staging`)
Commits created and pushed to `origin/staging` (starting from `develop`):
- `8ff05b1` — `ci: add staging deployment and verification pipeline`
  - Updated [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml): added `staging` to `push`/`pull_request` triggers and enabled GHCR `:staging` backend image tagging/pushing on `staging` pushes.
  - Added [`.github/workflows/staging-deploy.yml`](../../.github/workflows/staging-deploy.yml): triggers automatically after `CI/CD Pipeline` succeeds on `staging` (or manually via `workflow_dispatch`) to run Alembic migrations on Neon `staging`, verify the non-owner `app_user` RLS role, optionally trigger a backend deploy webhook, and run staging smoke checks (`/health`, `X-Robots-Tag: noindex`, `/robots.txt`).
  - Created [`docs/production/staging_pipeline.md`](./staging_pipeline.md) with full env var and setup instructions.
- `6eed8c0` — `fix(tests): remove unused import and variable for ruff lint`
  - Removed unused `datetime.date` import (`F401`) in [`backend/tests/test_inventory_concurrency_and_expiry.py`](../../backend/tests/test_inventory_concurrency_and_expiry.py) and unused `b1` assignment (`F841`) in [`backend/tests/test_inventory_dispatch_and_reversals.py`](../../backend/tests/test_inventory_dispatch_and_reversals.py).
  - Verified locally with `ruff check backend/` and `pytest` (`14 passed`).
- `ebe1d0c` — `ci: temporarily ignore unpatched pillow CVE-2026-137940 in pip-audit`
  - Added temporary `--ignore-vuln CVE-2026-137940` to `pip-audit -r backend/requirements.txt` in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) because `pillow 13.0.0` currently has no upstream fix version.
- **Built-in SEO / Edge Guardrails Verified:**
  - Confirmed [`lib/tenant-edge.ts`](../../lib/tenant-edge.ts), [`app/robots.ts`](../../app/robots.ts), and [`app/sitemap.ts`](../../app/sitemap.ts) already emit `X-Robots-Tag: noindex, nofollow`, `Disallow: /`, and an empty sitemap whenever `TENANT_BASE_DOMAIN` includes `staging.` or `VERCEL_ENV=preview`.
  - Passed YAML validation, `npm run test:subdomains` (52/52 checks), `npx tsc --noEmit`, and `npm run lint`.

### B. Neon PostgreSQL (`doctors-platform`, Project `broad-dew-02890071`)
- Created persistent `staging` branch (`br-red-term-b4tbjn99`, endpoint `ep-nameless-flower-b4vmoakn`) branched from `main`.
- Ran `alembic upgrade head` against Neon `staging` (applied `032_inventory_management` and `033_inventory_dispatch_and_reversals`) and `alembic check` (`No new upgrade operations detected`).
- Revoked disallowed write privileges (`INSERT, UPDATE, DELETE`) on `public.alembic_version` from `app_user` on the `staging` branch.
- Verified `scripts/provision_rls_app_user.py --role app_user --verify-only` → **PASS** (all least-privilege and RLS enforcement checks passed).

### C. GitHub Environment (`staging` on `A-fun-786/doctors-platform`)
- Created GitHub Environment `staging`.
- Set Variables:
  - `STAGING_FRONTEND_URL=https://staging.gosmartclinic.com`
  - `STAGING_BACKEND_URL=https://api-staging.gosmartclinic.com`
- Set Secrets:
  - `STAGING_MIGRATION_DATABASE_URL` (Neon `staging` `neondb_owner` URL)
  - `STAGING_DATABASE_URL` (Neon `staging` `app_user` URL)

### D. Railway (`doctors-platform-prod`, Project `798b6084-b5bb-4270-839f-11f1553845da`)
- Created `staging` environment duplicated from `production` (local CLI link remains safely on `production`).
- Set isolated staging environment variables on `backend` (`-e staging -s backend`):
  - `ENVIRONMENT=staging`
  - `DATABASE_URL` (Neon `staging` `app_user` `postgresql+psycopg://` URL)
  - `RUN_MIGRATIONS_ON_STARTUP=false`, `ALLOW_BYPASSRLS_RUNTIME_ROLE=false`
  - Unique staging `JWT_SECRET_KEY`, `PROXY_SHARED_SECRET`, `REVALIDATE_SECRET`, `INTERNAL_MAINTENANCE_SECRET`
  - `TENANT_BASE_DOMAIN=staging.gosmartclinic.com`
  - `FRONTEND_URL=https://staging.gosmartclinic.com`
  - `REVALIDATE_URL=https://staging.gosmartclinic.com/api/revalidate`
  - `CORS_ORIGINS=https://staging.gosmartclinic.com`
  - `ALLOW_MOCK_AUTH=false`, `EMAIL_BACKEND=console`

### E. Vercel (`doctor-platform1/doctors-platform`, Project `prj_RwfXAjjWi5itSRrgRzxu2YLnUptP`) & DNS
- Added Vercel DNS record: `api-staging.gosmartclinic.com` → `CNAME h1eyz6bt.up.railway.app` (`rec_617b586c98f5b40afb01cd80`).
- Connected GitHub repo and configured staging domains + **Vercel Authentication** (completed in Vercel dashboard).
- Pushed all 8 `staging`-branch Preview env vars via Vercel CLI (`--git-branch staging`):
  - `NEXT_PUBLIC_API_URL=""` (empty, enforcing same-origin `/api/v1/*` proxy)
  - `BACKEND_INTERNAL_URL=https://api-staging.gosmartclinic.com`
  - `TENANT_BASE_DOMAIN=staging.gosmartclinic.com`
  - `NEXT_PUBLIC_TENANT_BASE_DOMAIN=staging.gosmartclinic.com`
  - `NEXT_PUBLIC_SITE_URL=https://staging.gosmartclinic.com`
  - `REVALIDATE_URL=https://staging.gosmartclinic.com/api/revalidate`
  - `PROXY_SHARED_SECRET` & `REVALIDATE_SECRET` (synced with Railway `staging`)
- **Verified Live:**
  - Deployment `doctors-platform-9t04nqphx-doctor-platform1.vercel.app` built cleanly (`● Ready`, Preview).
  - Unauthenticated `GET https://staging.gosmartclinic.com/` returns `302` → `vercel.com/sso-api` (Vercel Authentication active).
  - Authenticated `vercel curl /robots.txt` returns `User-Agent: *` / `Disallow: /`.
  - Edge proxy forwards `/api/v1/health` to Railway (currently returning Railway's `404 Application not found` until Railway `staging` is deployed).

### F. Local IDE / MCP Note
- Added `chrome_devtools` MCP server config (`npx -y chrome-devtools-mcp@latest --autoConnect`) to `~/.gemini/config/mcp_config.json` and `~/.gemini/antigravity/mcp_config.json`. Browser automation remained unavailable because `~/.gemini/config/plugins/chrome-devtools-plugin.disabled` is still disabled and Chrome has no active `DevToolsActivePort`.

---

## 2. Completed Remaining Steps (December 22, 2026)

### 1. Railway `staging` Backend & Custom Domain TLS (Completed)
- Provisioned `redis-staging` (`0172696b-53ac-46da-b414-d11dc41c8038`, `redis:8.2`) in Railway `staging`.
- Synced staging environment variables to the Railway `staging` `doctors-platform` service (`dcbe072d-dce1-4146-9612-93dbadd056c6`) with `REDIS_URL=redis://redis-staging.railway.internal:6379`, `PORT=8000`, `TRUSTED_PROXY_COUNT=2`, `UVICORN_WORKERS=1`.
- Configured `rootDirectory: "/backend"`, `dockerfilePath: "Dockerfile"`, `healthcheckPath: "/api/v1/health/database"`, and deployed (`83e6785c-956a-4bb5-a03e-b9a59078d2b2`, `SUCCESS`, `runtime_rls_role_verified` for `app_user`).
- Recreated `api-staging.gosmartclinic.com` custom domain (`1aa8cee5-f90b-4c42-b68f-0f101505ef48`) and updated Vercel DNS CNAME (`rec_fb144805b21321b3b39af7da`) to `kcua3wu4.up.railway.app`.

### 2. Fixed 3 Failing Backend Pytest Tests on `staging` (Completed)
Commit `5ad6610` pushed to `origin/staging` (`CI/CD Pipeline` run `51123305557` **passed**):
1. [`backend/tests/core/test_phase6_ops_and_dr.py`](../../backend/tests/core/test_phase6_ops_and_dr.py): updated `ci.yml` branch assertions in `test_ci_and_dr_workflow_yaml_validation` and `test_ci_workflow_pushes_docker_on_main_and_production` to include `'staging'`.
2. [`backend/tests/test_inventory_stock_ledger.py`](../../backend/tests/test_inventory_stock_ledger.py): updated `test_patch_batch_expiry_control_and_dynamic_aggregation_recalculation` to assert `float(d_soon["item"]["expired_quantity"]) == 0.0` (compatible with both SQLite and PostgreSQL `Numeric` formatting).

### 3. Added Vercel Protection Bypass to CI Smoke Tests (Completed)
- Added `VERCEL_AUTOMATION_BYPASS_SECRET` to GitHub Environment `staging` and updated [`.github/workflows/staging-deploy.yml`](../../.github/workflows/staging-deploy.yml) to pass `-H "x-vercel-protection-bypass: $VERCEL_AUTOMATION_BYPASS_SECRET"` on staging frontend smoke checks.

### 4. Post-Deploy End-to-End Verification & Auto-Trigger CI (Completed)
- Converted [`.github/workflows/staging-deploy.yml`](../../.github/workflows/staging-deploy.yml) to `workflow_call` + `workflow_dispatch` and wired `staging-deploy` into [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml) (`needs: [backend-checks, frontend-checks, docker-build-push]`, `if: github.event_name == 'push' && github.ref == 'refs/heads/staging'`).
- Verified end-to-end auto-trigger on `staging` (`CI/CD Pipeline` run `51127674850` — all 6 jobs passed; latest commit `531d9bd` pushed).
- `GET https://api-staging.gosmartclinic.com/health` → `HTTP/2 200 {"status":"healthy"}` (valid TLS).
- `GET https://staging.gosmartclinic.com/api/v1/health` (with Vercel bypass header) → `HTTP/2 200 {"status":"healthy","service":"doctor-platform-api","environment":"staging",...}` + `x-robots-tag: noindex, nofollow`.
- `GET https://staging.gosmartclinic.com/robots.txt` (with Vercel bypass header) → `User-Agent: *` / `Disallow: /`.
- Created [`docs/production/staging_testing_guide.md`](./staging_testing_guide.md) with staging test instructions and Dev/QA best practices.

### 5. Follow-up Housekeeping
- Sync the `staging` CI, test, and workflow changes into `develop` and `main` when ready.
- Optional for staging: add `GOOGLE_CLIENT_ID`, `RESEND_API_KEY`, or `S3_*` variables to Railway `staging` (`doctors-platform`) if testing Google OAuth, real emails (currently `console`), or R2 uploads (currently `local`).
- Once Pillow releases a version patching `CVE-2026-137940`, upgrade `pillow` in [`backend/requirements.txt`](../../backend/requirements.txt) and remove `--ignore-vuln CVE-2026-137940` from [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).
