# Production Cutover, Branch Governance & Disaster Recovery Runbook

> **Applies to:** GoSmartClinic / Doctors Platform (`#87`, `#88`, `#89`, `#90`, `#91`, `#93`, `#94`, `#95`, `#101`)  
> **Related Docs:** [`deployment.md`](./deployment.md) · [`architecture_hardening_log.md`](./architecture_hardening_log.md)

This runbook documents the exact operator procedures required to complete the production infrastructure cutover across **Neon PostgreSQL**, **Managed Redis**, **Cloudflare R2**, **Railway**, **Vercel**, and **GitHub Actions**, as well as ongoing **Disaster Recovery (DR)** backup/restore drills (`RPO <= 24h` logical / `PITR` continuous, `RTO < 15m`).

---

## 1. Pre-Cutover Checklist

Before modifying production services, confirm all code and CI gates are green:

1. **CI Pipeline (`ci.yml`)**: `backend-checks` (`ruff`, `pip-audit`, `alembic upgrade head`, `alembic check`, `pytest`) and `frontend-checks` (`npm audit`, `tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`) pass on the target release commit.
2. **Pre-Cutover Manual Backup**: Capture an on-demand logical backup from the current production database before changing any connection string or scaling replicas:
   ```bash
   ./scripts/verify_dr_restore.sh --source-url "$PROD_DIRECT_DATABASE_URL" --keep-dump
   ```
3. **Production Env Guardrails (`app/core/config.py`)**: Confirm `ENVIRONMENT=production`, `ALLOW_MOCK_AUTH=false`, `JWT_SECRET_KEY` (>= 32 random chars), `REQUIRE_EMAIL_VERIFICATION=true`, `TRUSTED_PROXY_COUNT=2` (`Browser → Vercel Edge → Railway → FastAPI`), `COOKIE_DOMAIN=""` (host-only `__Host-` cookies), `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN=gosmartclinic.com`, and `ENABLE_ANDROID_APK_BUILDS=false` (or `APK_BUILD_MODE=webhook` with `APK_BUILD_WEBHOOK_URL` and `APK_BUILD_WEBHOOK_SECRET`).

---

## 2. Neon `-pooler` URL Cutover & PITR Verification (`#87`, `#90`)

### 2.1 Switch Runtime Traffic to Neon PgBouncer (`-pooler`) & Role Separation (`app_user` vs. `neondb_owner`)

PostgreSQL Row-Level Security (`FORCE ROW LEVEL SECURITY` on `staff_members`, `appointments`, `schedules`, `idempotency_records`, and `audit_events`) is bypassed whenever the runtime connection uses `neondb_owner` (`BYPASSRLS`). Meanwhile, `app_user` (`NOBYPASSRLS`) cannot execute DDL or `alembic_version` writes on startup. Resolve this cleanly by separating runtime traffic from schema migrations:

1. **Run Out-of-Band Migrations First (Direct `neondb_owner`):**
   Keep the **direct (non-pooler)** `neondb_owner` connection string in CI/operator secrets as `MIGRATION_DATABASE_URL` (never attach `MIGRATION_DATABASE_URL` to runtime Railway containers), because PostgreSQL transactional DDL and advisory locks require a direct connection and table ownership:
   ```bash
   (cd backend && MIGRATION_DATABASE_URL="postgresql+psycopg://neondb_owner:<owner-password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require" \
     alembic upgrade head)
   ```
2. **Provision Least-Privilege `app_user` (`NOBYPASSRLS`):**
   Run the idempotent provisioning CLI against the direct `neondb_owner` `MIGRATION_DATABASE_URL` (requires password length `>= 16` in production):
   ```bash
   export MIGRATION_DATABASE_URL="postgresql+psycopg://neondb_owner:<owner-password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require"
   export APP_USER_PASSWORD="<strong-random-password-at-least-16-chars>"

   python3 scripts/provision_rls_app_user.py --role app_user
   ```
   <details>
   <summary>Equivalent Raw SQL Reference (Neon SQL Editor — run as <code>neondb_owner</code>)</summary>

   ```sql
   CREATE ROLE app_user LOGIN PASSWORD '<strong-random-password>'
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

   GRANT CONNECT ON DATABASE neondb TO app_user;
   REVOKE CREATE ON SCHEMA public FROM app_user;
   GRANT USAGE ON SCHEMA public TO app_user;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
   GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;
   REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.alembic_version FROM app_user;

   GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_user;
   REVOKE ALL ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) TO app_user;
   REVOKE ALL ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) FROM PUBLIC;
   GRANT EXECUTE ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) TO app_user;

   ALTER DEFAULT PRIVILEGES IN SCHEMA public
     GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
   ALTER DEFAULT PRIVILEGES IN SCHEMA public
     GRANT USAGE, SELECT ON SEQUENCES TO app_user;
   ```

   </details>
3. **Verify `app_user` Isolation & `FORCE RLS` Enforcement Live:**
   Construct the **pooled** `-pooler` connection string for `app_user` and verify both catalog privileges and fail-closed runtime RLS:
   ```bash
   python3 scripts/provision_rls_app_user.py \
     --verify-only \
     --role app_user \
     --migration-url "$MIGRATION_DATABASE_URL" \
     --app-url "postgresql+psycopg://app_user:${APP_USER_PASSWORD}@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require"
   ```
4. **Update Railway `backend` Variables (`app_user` `-pooler` + `RUN_MIGRATIONS_ON_STARTUP=false`):**
   Point runtime `DATABASE_URL` to `app_user` via Neon `-pooler`, keep `RUN_MIGRATIONS_ON_STARTUP="false"`, and explicitly **do not** set `MIGRATION_DATABASE_URL` on the runtime Railway container:
   ```bash
   railway variable set \
     DATABASE_URL="postgresql+psycopg://app_user:<app-user-password>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require" \
     RUN_MIGRATIONS_ON_STARTUP="false" \
     DB_POOL_SIZE="10" \
     DB_MAX_OVERFLOW="10" \
     DB_POOL_TIMEOUT="10" \
     DB_CONNECT_TIMEOUT="5" \
     --service backend
   ```
   > **Fail-Closed Startup Guard (`app/main.py`):** In `ENVIRONMENT=production` or `staging`, backend startup runs `verify_runtime_rls_role()` against `DATABASE_URL` and refuses to boot if `current_user` has `rolsuper` or `rolbypassrls`.
   >
   > **Emergency Staged-Rollout Escape Hatch (`ALLOW_BYPASSRLS_RUNTIME_ROLE`):** Only if you must deploy application code *before* switching Railway `DATABASE_URL` from `neondb_owner` to `app_user`, temporarily set `ALLOW_BYPASSRLS_RUNTIME_ROLE="true"` (logs a `CRITICAL` `runtime_db_role_bypasses_rls` event instead of crashing). Immediately unset `ALLOW_BYPASSRLS_RUNTIME_ROLE` (or set it to `"false"`) as soon as `DATABASE_URL` is switched to `app_user`.
5. **Ongoing Release Migration Workflow:**
   Before rolling out new Railway replicas for any release containing schema changes, execute Alembic migrations out-of-band from CI/CD or an operator shell using `MIGRATION_DATABASE_URL` (direct `neondb_owner`):
   ```bash
   (cd backend && MIGRATION_DATABASE_URL="postgresql+psycopg://neondb_owner:<owner-password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require" \
     alembic upgrade head)
   ```
   *(If a migration creates new tables or sequences, re-run `python3 scripts/provision_rls_app_user.py --verify-only`—or full provisioning if new `SECURITY DEFINER` helpers were added—before deploying app containers.)*
6. **Connection Budget Formula** (verify against Neon plan's `max_connections`):
   $$\text{Max App Connections} = \text{Railway Replicas} \times \text{UVICORN\_WORKERS} \times (\text{DB\_POOL\_SIZE} + \text{DB\_MAX\_OVERFLOW})$$
   With `2` replicas × `2` workers × `(10 + 10)` = `80` worst-case SQLAlchemy connections multiplexed cleanly through Neon's `-pooler` (PgBouncer supports up to `10,000` client connections).

### 2.2 Verify Neon Point-In-Time Recovery (PITR)

1. Confirm Neon project PITR history retention (minimum 7 days on Launch/Scale plans, 24h on Free tier) via Neon Console -> **Settings -> Restore / History** or `neonctl`.
2. Perform a non-destructive branch-restore drill to a point-in-time timestamp:
   ```bash
   neonctl branches create \
     --project-id broad-dew-02890071 \
     --name dr-pitr-check-$(date -u +%Y%m%d) \
     --parent main
   ```
3. Verify schema revision against the branched DB (`(cd backend && MIGRATION_DATABASE_URL=... alembic current)`), then delete the temporary branch (`neonctl branches delete ...`).

### 2.3 Non-Owner `app_user` PostgreSQL RLS Role Provisioning (`030` / `031`)

Migrations `030_enable_postgres_rls` and `031_rls_cross_tenant_helpers` enable `FORCE ROW LEVEL SECURITY` on `staff_members`, `appointments`, `schedules`, `idempotency_records`, and `audit_events` and install `SECURITY DEFINER` cross-tenant helpers. Runtime traffic must connect via `-pooler` as a **non-owner** role (`app_user`) with `NOBYPASSRLS`, while `MIGRATION_DATABASE_URL` retains the owner role (`neondb_owner`) strictly for `alembic upgrade head`:

```sql
-- Run as superuser / neondb_owner on MIGRATION_DATABASE_URL after `alembic upgrade head`:
CREATE ROLE app_user LOGIN PASSWORD '<strong-random-password>'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;

GRANT USAGE ON SCHEMA public TO app_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;

GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists(TEXT, UUID) TO app_user;
GRANT EXECUTE ON FUNCTION public.rls_conflicting_staff_usernames(UUID, TEXT) TO app_user;
```

Verify `rolsuper = false` and `rolbypassrls = false` for `app_user` in `pg_roles` before switching Railway `DATABASE_URL` to `postgresql+psycopg://app_user:...@<endpoint>-pooler...`.

---

## 3. Managed Redis Attachment (`REDIS_URL`) (`#87`, `#89`, `#101`)

Attaching managed Redis is a **hard prerequisite** before scaling `UVICORN_WORKERS > 1` or Railway replicas `>= 2`. Without `REDIS_URL`:
- `app/core/cache.py` falls back to per-process in-memory TTLCache (`slot_ver:*`, `slug_ver:global`), meaning slot invalidations on Worker A will not invalidate Worker B.
- `app/core/rate_limit.py` falls back to SlowAPI `memory://` storage, splitting moving-window counters across workers/replicas.

### Cutover Steps

1. Provision a managed Redis instance (Railway Redis plugin in the same project/region, or Upstash Redis with TLS `rediss://...`).
2. Set `REDIS_URL` on the Railway `backend` service:
   ```bash
   # Railway private network Redis or Upstash TLS Redis
   railway variable set REDIS_URL="rediss://default:<password>@<host>:<port>" --service backend
   ```
3. Restart/redeploy backend and verify startup logs show no `redis_cache_unavailable` (or `redis_cache_*_failed`) warnings and `GET /api/v1/health/database` returns `200 OK`.
4. Confirm cross-request slot caching and rate limiting:
   - Hit `GET /api/v1/public/tenants/<slug>/available-slots?date=<YYYY-MM-DD>` twice and verify `REDIS_URL` keys (`slot_ver:*`, `slot_cache:*`, `slug_cache:*`, `slug_ver:global`) populate in Redis (`redis-cli --tls -u "$REDIS_URL" --scan --pattern "slot_*"` and `--pattern "slug_*"`).

---

## 4. Cloudflare R2 Storage Activation & Custom Domain (`#94`)

Local `/app/uploads` storage on Railway containers is ephemeral across redeploys and isolated across replicas. Activate `STORAGE_BACKEND=s3` before multi-replica scaling.

### 4.1 Bucket, Lifecycle & Custom Domain Setup

1. In Cloudflare Dashboard -> **R2 Object Storage**, create bucket `gosmartclinic-uploads` (or your environment bucket).
2. Configure **two R2 Object Lifecycle rules**:
   - Prefix `dr-backups/`: expire objects after **30 days** (backup retention belt-and-suspenders alongside `.github/workflows/dr-backup.yml`).
   - Prefix `apks/`: optional expiry after **7 days** (or rely on `prune_old_build_artifacts` retention).
3. Attach a custom domain (e.g., `https://uploads.gosmartclinic.com`) to the R2 bucket in Cloudflare R2 Settings -> **Custom Domains** for zero-egress CDN reads on avatars and clinic logos.
4. Create an R2 API Token with **Object Read & Write** permissions scoped to `gosmartclinic-uploads`.

### 4.2 Environment Variable Wiring & Asset Migration

1. If any doctor avatars or clinic logos currently exist on a local Railway volume (`/app/uploads`), sync them to R2 first before switching `STORAGE_BACKEND=s3`.
2. Update Railway `backend` variables:
   ```bash
   railway variable set \
     STORAGE_BACKEND="s3" \
     S3_BUCKET_NAME="gosmartclinic-uploads" \
     S3_ENDPOINT_URL="https://<account-id>.r2.cloudflarestorage.com" \
     S3_ACCESS_KEY_ID="<r2-access-key-id>" \
     S3_SECRET_ACCESS_KEY="<r2-secret-access-key>" \
     S3_REGION_NAME="auto" \
     S3_PUBLIC_CUSTOM_DOMAIN="https://uploads.gosmartclinic.com" \
     ENABLE_ANDROID_APK_BUILDS="false" \
     --service backend
   ```
3. Update Vercel production env so Next.js Content-Security-Policy (`next.config.mjs` `img-src`) allows the R2 custom domain:
   ```bash
   vercel env add NEXT_PUBLIC_STORAGE_DOMAIN production --value "https://uploads.gosmartclinic.com" --force --yes
   ```

---

## 5. Multi-Worker & Multi-Replica Scaling (`#88`, `#91`)

> **Gate:** Do NOT raise `UVICORN_WORKERS` or Railway replicas until Sections 2, 3, and 4 are complete (`-pooler` DB, `REDIS_URL`, and `STORAGE_BACKEND=s3`).

1. **Prevent Startup Migration Races:** Set `RUN_MIGRATIONS_ON_STARTUP=false` in Railway `backend` env so multiple booting replicas do not execute `alembic upgrade head` concurrently:
   ```bash
   railway variable set \
     RUN_MIGRATIONS_ON_STARTUP="false" \
     UVICORN_WORKERS="2" \
     TRUSTED_PROXY_COUNT="2" \
     --service backend
   ```
   Run `alembic upgrade head` out-of-band against `MIGRATION_DATABASE_URL` (direct `neondb_owner`) during CD/deploy before rolling out new replicas.
2. **Verify Edge Proxy Hop Count (`xff_hop_count`) on Staging:**
   - Send a request through Vercel Edge (`curl -i https://staging.gosmartclinic.com/api/v1/health`) and inspect `railway logs --service backend` for `xff_hop_count` (integer hop count) and accurate `client_ip` isolation under `TRUSTED_PROXY_COUNT=2`.
   - Confirm two separate users behind the same Vercel Edge egress IP receive independent `5/minute` auth rate-limit buckets.
3. **Scale Railway Replicas (`>= 2`):** In Railway Dashboard -> **backend -> Settings -> Deploy -> Replicas**, set replicas to `2` (or `railway up` with replica count `2` in `railway.toml` / service settings).
4. **Verify Docker Healthcheck (`backend/Dockerfile`):** Railway probes `/api/v1/health/database` (`timeout=4`, interval `30s`). Verify all replicas report **Healthy** before draining old containers.

---

## 6. Vercel Edge Proxy, KV Tenant Cache, ISR Revalidation & Host-Only Cookies

### 6.1 Wire `REVALIDATE_SECRET`, `FRONTEND_REVALIDATE_URL`, and KV REST (`KV_REST_API_URL` / `KV_REST_API_TOKEN`)

1. Generate a shared 256-bit secret:
   ```bash
   openssl rand -hex 32
   ```
2. Provision Upstash / Vercel KV REST and set Edge variables on **Vercel**:
   ```bash
   vercel env add REVALIDATE_SECRET production --value "<generated-secret>" --force --yes
   vercel env add KV_REST_API_URL production --value "https://<upstash-endpoint>.upstash.io" --force --yes
   vercel env add KV_REST_API_TOKEN production --value "<upstash-rest-token>" --force --yes
   ```
   `lib/tenant-edge.ts` uses `KV_REST_API_URL` + `KV_REST_API_TOKEN` with a bounded `1000ms` timeout (failing open to backend resolution on KV outage) so tenant renames/suspensions purge globally across all Edge PoPs.
3. Set both `REVALIDATE_SECRET` and `FRONTEND_REVALIDATE_URL` (or `REVALIDATE_URL`) on **Railway** (`backend`):
   ```bash
   railway variable set \
     REVALIDATE_SECRET="<generated-secret>" \
     FRONTEND_REVALIDATE_URL="https://gosmartclinic.com/api/revalidate" \
     --service backend
   ```
4. Redeploy Vercel (`vercel --prod --archive=tgz --yes`) so `REVALIDATE_SECRET`, `KV_REST_API_*`, and `NEXT_PUBLIC_STORAGE_DOMAIN` are active in production builds.
5. Verify on-demand revalidation returns `200 OK` with `"edge_cache_backend": "kv"` (and rejects missing/invalid secrets with `401`):
   ```bash
   curl -i -X POST "https://gosmartclinic.com/api/revalidate" \
     -H "Content-Type: application/json" \
     -H "x-revalidate-secret: <generated-secret>" \
     -d '{"slug":"dr-smith"}'
   ```

### 6.2 Edge Proxy (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`), Host-Only `__Host-` Cookies & Wildcard Domains

1. **Enforce Same-Origin Edge Proxy (`NEXT_PUBLIC_API_URL=""`):**
   - `NEXT_PUBLIC_API_URL` **must** remain empty/unset in staging and production (`next.config.mjs` throws on production build if non-empty).
   - Configure Vercel Edge env vars:
     ```bash
     vercel env rm NEXT_PUBLIC_API_URL production --yes || true
     vercel env add BACKEND_INTERNAL_URL production --value "https://backend-production-b26c.up.railway.app" --force --yes
     vercel env add PROXY_SHARED_SECRET production --value "<shared-256-bit-proxy-secret>" --force --yes
     vercel env add TENANT_BASE_DOMAIN production --value "gosmartclinic.com" --force --yes
     vercel env add NEXT_PUBLIC_TENANT_BASE_DOMAIN production --value "gosmartclinic.com" --force --yes
     ```
   - Configure matching `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN="gosmartclinic.com"`, and empty `COOKIE_DOMAIN=""` on Railway (`backend`).
2. **Host-Only `__Host-` Cookie Isolation:**
   - Leaving `COOKIE_DOMAIN` empty in `production`/`staging` ensures `app/core/config.py` sets host-only `__Host-access_token` (`Path=/; HttpOnly; Secure; SameSite=Lax`) and `__Host-refresh_token` (`Path=/api/v1/auth; HttpOnly; Secure; SameSite=Lax`) per subdomain/apex host, preventing cross-subdomain session leakage.
   - `POST /api/v1/auth/refresh` still requires `X-Requested-With: XMLHttpRequest` (or valid `Origin`/`Referer`).
3. **Wildcard DNS, `www` → Apex `308` Canonical Redirect & `503` Blip Resilience:**
   - Register `gosmartclinic.com`, `www.gosmartclinic.com`, and wildcard `*.gosmartclinic.com` in Vercel Domains (`CNAME * -> cname.vercel-dns.com`, `CNAME www -> cname.vercel-dns.com`).
   - Verify `https://www.gosmartclinic.com/login` returns HTTP `308` to `https://gosmartclinic.com/login` (preventing split `__Host-` cookies).
   - Verify external requests to `/api/v1/internal/*` and `/service-unavailable` return `404` at Edge, and transient non-404 backend errors/timeouts render HTTP `503` (`/service-unavailable`, `Retry-After: 15`, `Cache-Control: no-store`) without poisoning KV cache.

---

## 7. Branch Governance & Reconciliation (`main` / `develop` / `production`) (`#93`)

CI (`.github/workflows/ci.yml`) runs on `push` and `pull_request` targeting `[main, develop, production]` and pushes backend GHCR images (`ghcr.io/<org>/doctors-platform/backend`) on both `refs/heads/main` (`latest`, `sha-<short>`) and `refs/heads/production` (`latest`, `production`, `sha-<short>`). Maintain strict linear promotion:

```text
feature/*  --PR-->  develop  --PR-->  main  --PR/FF-->  production
```

### Reconciling Divergent / Disjoint Branches (`main` / `develop` / `production`)

When `origin/main` (`9295f0c`, root `6289be4`), local `main` (`fix/ai-reviewer-hardening` `973b84a`), `origin/develop` (`5133b2b`, root `9ee4bb2`), and `origin/production` (`a090a3d`) diverge or have disjoint root histories:

1. Fetch latest refs and run the branch drift diagnostic script:
   ```bash
   git fetch origin --prune
   ./scripts/check_release_branches.sh
   ```
2. **Create immutable archive tags** before moving any branch pointer (never rewrite release history without an archive backup):
   ```bash
   git tag archive/main-pre-reconcile origin/main
   git tag archive/production-pre-reconcile origin/production
   git push origin archive/main-pre-reconcile archive/production-pre-reconcile
   ```
3. **Port any missing commits into `develop`:** Inspect `git log --oneline origin/develop..main` (e.g., `fix/ai-reviewer-hardening` `973b84a`) and `git log --oneline origin/develop..origin/production` (`a090a3d`), cherry-pick any desired fixes onto a feature branch targeting `develop`, and merge via PR once CI passes.
4. **Re-anchor `main` onto reconciled `develop` and re-align `production`:**
   - Because `origin/main` (`9295f0c`, root `6289be4`) has a disjoint history from `origin/develop` (`5133b2b`, root `9ee4bb2`) and `origin/production` (`a090a3d`) is diverged ahead of `origin/develop`, a fast-forward merge (`git merge --ff-only origin/main`) on `production` will fail until both pointers are re-anchored onto reconciled `origin/develop` (with `archive/*` tags preserving prior tips):
   ```bash
   # Re-anchor main onto reconciled origin/develop (requires archive/main-pre-reconcile pushed)
   git checkout -B main origin/develop
   git push --force-with-lease origin main

   # Re-anchor production onto reconciled origin/main (requires archive/production-pre-reconcile pushed)
   git checkout -B production origin/main
   git push --force-with-lease origin production
   ```
   - For all **subsequent normal releases** once linear history is established, promote `main` → `production` via fast-forward or protected release PR:
   ```bash
   git checkout production
   git pull --ff-only origin production
   git merge --ff-only origin/main
   git push origin production
   ```
5. **Verify linear reconciliation gate** (must exit `0` before release):
   ```bash
   ./scripts/check_release_branches.sh --verify-reconciled
   ```
6. Protect `main` and `production` in GitHub Repository Settings -> **Branches**: require PRs, require `Backend Lint & Tests` + `Frontend Lint & Build` status checks, and disallow force-pushes.

---

## 8. Automated DR Backup & Restore Verification (`#93` R6)

### 8.1 Nightly GitHub Actions Workflow (`.github/workflows/dr-backup.yml`)

Configure the following GitHub Repository / Environment Secrets:
- `MIGRATION_DATABASE_URL` *(recommended for RLS-enabled Neon)*: Direct Neon PostgreSQL URI using the `neondb_owner` (`BYPASSRLS`) role (`postgresql://...` or `postgresql+psycopg://...`) for `pg_dump`. `.github/workflows/dr-backup.yml` prefers `MIGRATION_DATABASE_URL` over `DATABASE_URL` because `pg_dump` sets `row_security = off` and fails under `app_user` (`NOBYPASSRLS`) on `FORCE ROW LEVEL SECURITY` tables. Never store `app_user` in `MIGRATION_DATABASE_URL`.
- `DATABASE_URL`: Fallback Neon PostgreSQL URI when `MIGRATION_DATABASE_URL` is unset (if runtime `DATABASE_URL` uses `app_user`, `MIGRATION_DATABASE_URL` **must** be configured for DR backups).
- `R2_BUCKET_NAME`: Cloudflare R2 bucket name (e.g. `gosmartclinic-uploads`).
- `R2_ENDPOINT_URL`: `https://<account-id>.r2.cloudflarestorage.com`.
- `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY`: R2 API credentials.
- `DR_BACKUP_ENCRYPTION_KEY` *(recommended)*: OpenSSL AES-256-CBC PBKDF2 passphrase used to encrypt `.dump` -> `.dump.enc` prior to R2 upload.

Schedule & Behavior:
- Runs nightly at `02:00 UTC` (`cron: "0 2 * * *"`) and manually via `workflow_dispatch`.
- Uploads compressed custom-format dump (`pg_dump --format=custom --compress=9 --no-owner`) + `.sha256` checksum to `s3://<R2_BUCKET_NAME>/dr-backups/YYYY/MM/DD/...`.
- Prunes R2 objects under `dr-backups/` older than `30` days.
- Spins up an ephemeral `postgres:16-alpine` container and runs `./scripts/verify_dr_restore.sh` to enforce `RTO <= 900s` (15 minutes).
- **Fork Safety:** Non-production branches/forks without DR secrets exit gracefully (`0`) with a notice; missing secrets on `refs/heads/production` fail loudly (`1`).

### 8.2 Manual Disaster Recovery Restore Procedure (`RTO < 15m`)

1. Download the latest backup and checksum from Cloudflare R2 and verify the SHA-256 digest explicitly (comparing the hash field so verification works regardless of the downloaded local filename):
   ```bash
   aws s3 cp "s3://${R2_BUCKET_NAME}/dr-backups/<YYYY>/<MM>/<DD>/<backup>.dump.enc" /tmp/restore.dump.enc \
     --endpoint-url "${R2_ENDPOINT_URL}"
   aws s3 cp "s3://${R2_BUCKET_NAME}/dr-backups/<YYYY>/<MM>/<DD>/<backup>.dump.enc.sha256" /tmp/restore.dump.enc.sha256 \
     --endpoint-url "${R2_ENDPOINT_URL}"
   EXPECTED_SHA="$(awk '{print $1}' /tmp/restore.dump.enc.sha256)"
   ACTUAL_SHA="$(sha256sum /tmp/restore.dump.enc | awk '{print $1}')"
   [ "${EXPECTED_SHA}" = "${ACTUAL_SHA}" ] || { echo "Checksum mismatch!" >&2; exit 1; }
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -in /tmp/restore.dump.enc -out /tmp/restore.dump -pass env:DR_BACKUP_ENCRYPTION_KEY
   ```
2. Verify restore first against a staging/ephemeral DB using `./scripts/verify_dr_restore.sh`:
   ```bash
   ./scripts/verify_dr_restore.sh \
     --dump-file /tmp/restore.dump \
     --target-admin-url "$RECOVERY_ADMIN_URL" \
     --rto-threshold-seconds 900
   ```
3. Restore into a fresh target Neon branch/database (`pg_restore --no-owner --no-privileges --exit-on-error --dbname="$NEW_DIRECT_DB_URL" /tmp/restore.dump`), run `(cd backend && MIGRATION_DATABASE_URL="$NEW_DIRECT_DB_URL" alembic current)`, provision/verify `app_user` (`NOBYPASSRLS`), `FORCE ROW LEVEL SECURITY` policies, and `EXECUTE` grants on `public.rls_staff_login_email_exists` and `public.rls_conflicting_staff_usernames` (Section 2.3) on the recovered database (`python3 scripts/provision_rls_app_user.py --migration-url "$NEW_DIRECT_DB_URL" --role app_user`), update Railway `DATABASE_URL` to the recovered `app_user` `-pooler` endpoint, and re-run `./scripts/smoke-test.sh`.

---

## 9. Daily Scheduled Maintenance Cleanup Cron (`.github/workflows/maintenance-cleanup.yml`)

- Runs daily at `03:00 UTC` (`cron: "0 3 * * *"`, staggered 1 hour after `02:00 UTC` `dr-backup.yml`) and manually via `workflow_dispatch`.
- Configure GitHub Repository / Environment Secrets:
  - `MAINTENANCE_BACKEND_URL`: Direct Railway backend origin (e.g. `https://backend-production-b26c.up.railway.app`) — required because Vercel Edge intentionally blocks `/api/v1/internal/*` with `404`.
  - `INTERNAL_MAINTENANCE_SECRET`: Shared secret matching Railway `INTERNAL_MAINTENANCE_SECRET` (`X-GSC-Internal-Secret` header).
- Invokes `POST ${MAINTENANCE_BACKEND_URL}/api/v1/internal/maintenance/cleanup`, which deletes expired `tenant_domains` (`redirect`/`hold`) rows and iterates tenants under PostgreSQL `FORCE RLS` (`set_db_tenant_context(db, tid)`) to prune `>365`-day `audit_events`.
- Fails non-zero (`exit 1`) on missing secrets on `refs/heads/production`, HTTP status `!= 200`, or `failed_tenants > 0`.

---

## 10. Post-Cutover Verification & Load Testing (`#87` S5)

1. **Smoke Suite:**
   ```bash
   ./scripts/smoke-test.sh https://api.gosmartclinic.com
   ```
2. **Multi-Scenario k6 Smoke & Load Test (`scripts/load-test.js`):**
   - Quick smoke validation (`1` VU / `1` iteration per scenario):
     ```bash
     k6 run -e K6_MODE=smoke \
       -e TARGET_URL=https://api.gosmartclinic.com \
       -e TENANT_SLUG=dr-smith \
       scripts/load-test.js
     ```
   - Full staged multi-scenario load test (against staging or dedicated test clinic):
     ```bash
     k6 run -e K6_MODE=load \
       -e TARGET_URL=https://staging-api.gosmartclinic.com \
       -e TENANT_SLUG=dr-smith \
       -e DOCTOR_EMAIL=dr-smith@example.com \
       -e DOCTOR_PASSWORD="$LOADTEST_DOCTOR_PASSWORD" \
       -e STAFF_ID="$LOADTEST_STAFF_UUID" \
       -e STRICT_CONTENTION=true \
       scripts/load-test.js
     ```
   - Confirm SLA thresholds pass: `p(95) < 300ms` for `public_profile_and_slots`, `p(95) < 800ms` for `authenticated_calendar_month`, `server_errors == 0`, and `booking_contention_5xx == 0` (only `201` winner and `409` conflicts).
