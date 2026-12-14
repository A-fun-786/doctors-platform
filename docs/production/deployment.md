# 🚀 Doctors Platform — Production Deployment Guide & History

> **Status:** 🟢 **LIVE IN PRODUCTION**  
> **Frontend / Apex:** [https://gosmartclinic.com](https://gosmartclinic.com) (`*.gosmartclinic.com` wildcard clinic workspaces)  
> **Backend Origin (Internal to Edge):** `https://backend-production-b26c.up.railway.app`  
> **Database:** Neon Serverless PostgreSQL (`aws-us-east-2`, `app_user` `NOBYPASSRLS` + `FORCE ROW LEVEL SECURITY`)

---

## 📑 Table of Contents

1. [Architecture & Topology](#-architecture--topology)
2. [Chronological Execution Record](#-chronological-execution-record)
3. [Deep-Dive Technical Challenges & Resolutions](#-deep-dive-technical-challenges--resolutions)
4. [Live Environment Variables Reference](#-live-environment-variables-reference)
5. [Custom Domain, Wildcard DNS & Edge Routing Setup](#-custom-domain-wildcard-dns--edge-routing-setup)
6. [Operational Runbook & CLI Commands](#-operational-runbook--cli-commands)

---

## 🏛️ Architecture & Topology

The platform separates compute, state, and edge delivery to optimize performance, operational simplicity, and free/low-tier maintenance:

```mermaid
flowchart LR
    subgraph Client["End Users & Doctors"]
        Browser["Desktop & Mobile Browsers<br/><code>gosmartclinic.com</code> / <code>&lt;slug&gt;.gosmartclinic.com</code>"]
    end

    subgraph Edge["Edge Layer (Vercel + KV)"]
        Vercel["Next.js 14 Edge Proxy (<code>middleware.ts</code>)<br/>Same-origin <code>/api/v1/*</code> proxy &amp; <code>308</code> <code>www</code> redirect"]
        KV["Upstash / Vercel KV REST<br/>Global Edge Tenant Cache"]
    end

    subgraph Compute["Application Layer (Railway)"]
        Railway["FastAPI Container (Docker)<br/><code>TRUSTED_PROXY_COUNT=2</code>"]
        Redis["Managed Redis<br/>Rate Limits &amp; Slot Cache"]
    end

    subgraph Persistence["Managed Data Layer (Neon &amp; R2)"]
        Neon["PostgreSQL 16 (<code>-pooler</code>)<br/><code>app_user</code> + <code>FORCE RLS</code>"]
    end

    Browser -->|HTTPS / Static & SSR| Vercel
    Vercel <-->|REST GET/SET/DEL| KV
    Vercel -->|X-GSC-Proxy-Secret + X-GSC-Tenant-Host| Railway
    Railway <-->|TLS rediss://| Redis
    Railway -->|SQLAlchemy / psycopg3| Neon
```

### Component Breakdown

| Layer | Provider | Specification | Rationale |
|---|---|---|---|
| **Frontend** | [Vercel](https://vercel.com) | Next.js 14 (App Router) | Zero-configuration global CDN edge caching, automatic SSL, and instant rollbacks. |
| **Backend API** | [Railway](https://railway.com) | Multi-stage Docker container (Python 3.12-slim) | Container isolation, automatic port binding, unified secret handling, zero cold-starts. |
| **Database** | [Neon](https://neon.tech) | PostgreSQL 16 (Serverless, AWS `us-east-2`) | Automated branching, point-in-time recovery, connection pooling, free tier limits. |
| **Storage** | Railway Volume / Local Disk (R2 Ready) | `/app/uploads` | High speed local buffer with zero egress charges; ready for S3/R2 switch. |

---

## 📜 Chronological Execution Record

### Phase 1: Tooling Installation & Authentication
1. **CLI Setup:** Installed the global deployment toolchain:
   ```bash
   npm install -g vercel @railway/cli neonctl wrangler
   ```
2. **Neon Authentication:** Initialized OAuth session via `neonctl auth`, linking the account to manage serverless PostgreSQL databases.
3. **Cloudflare Authentication:** Authenticated with `wrangler login` to prepare object storage capability.
4. **Railway Authentication:** Authorized CLI access for container deployment and variable provisioning via `railway login`.
5. **Vercel Authentication:** Connected CLI via device authorization code (`TPNN-GDHG`) to link the frontend workspace.

---

### Phase 2: Database Provisioning & Migrations
1. **Neon Project Creation:**
   ```bash
   neonctl projects create --name doctors-platform
   ```
   - **Project ID:** `broad-dew-02890071`
   - **Host:** `ep-cool-dream-b433f1sa.c-6.us-east-2.aws.neon.tech`
   - **Default DB:** `neondb`
2. **Schema Migration Execution (Alembic `001`–`031`):**
   - Run migrations using the **direct owner connection (`MIGRATION_DATABASE_URL`)** (never PgBouncer `-pooler` or `app_user`), because migrations `030_enable_postgres_rls` and `031_rls_cross_tenant_helpers` require `SUPERUSER` / `BYPASSRLS` to enable `FORCE ROW LEVEL SECURITY` and install `SECURITY DEFINER` cross-tenant helper functions (`rls_staff_login_email_exists`, `rls_conflicting_staff_usernames`).
   - `alembic/env.py` automatically creates/widens `alembic_version.version_num` to `VARCHAR(128)` on PostgreSQL to prevent revision ID length truncation.
   - Notable milestone migrations across `001`–`031`:
     - `001`–`013`: Foundation, auth providers, onboarding, appointments & active-slot partial unique index, working hours, email verification, password reset, `token_version`.
     - `014`–`028`: Staff management (`uq_staff_username_lower`, `uq_staff_login_email_lower`), idempotency records, clinic settings, primary doctor removal, `refresh_tokens`.
     - `029_subdomain_workspaces_foundation`: `tenants`, `tenant_domains` (`active`/`redirect`/`hold` lifecycle), `audit_events`.
     - `030_enable_postgres_rls`: Enables `FORCE ROW LEVEL SECURITY` on `staff_members`, `appointments`, `schedules`, `idempotency_records`, and `audit_events`.
     - `031_rls_cross_tenant_helpers`: Creates `SECURITY DEFINER` helpers `public.rls_staff_login_email_exists` and `public.rls_conflicting_staff_usernames` with `GRANT EXECUTE ... TO app_user`.
   - Runtime Railway backend connects as the non-owner `app_user` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) via the Neon `-pooler` endpoint with `RUN_MIGRATIONS_ON_STARTUP=false`.

---

### Phase 3: Backend Packaging & Deployment on Railway
1. **Project Initialization:** Created Railway project `doctors-platform` (`fe822617-6de1-4fc4-b1c3-4acaeca4f8f5`).
2. **Service Provisioning:** Added service `backend` (`677669c4-59cf-48e8-9ac3-271c656e5bfe`).
3. **Environment Injection:** Configured runtime variables (JWT secret, Neon DB string with psycopg driver, PORT=8000, CORS restrictions).
4. **Docker Packaging:** Built runtime image from `backend/Dockerfile` using multi-stage compilation:
   ```bash
   railway up ./backend --path-as-root --service backend --detach
   ```
5. **Domain Binding:** Assigned public endpoint:
   ```
   https://backend-production-b26c.up.railway.app
   ```

---

### Phase 4: Frontend Packaging & Deployment on Vercel
1. **Project Linking:** Linked repository under team `doctor-platform1` as `doctors-platform`.
2. **Decoupling Architecture:** Removed auto-generated multi-service `vercel.json` to prevent Vercel from deploying FastAPI serverless handlers, restricting Vercel strictly to Next.js.
3. **Archive Optimization:** Created `.vercelignore` to bypass uploading local build artifacts (`.next/`, `node_modules/`, `android-template/`, `backend/`), packaging the app cleanly via `--archive=tgz`.
4. **Environment Injection:** Keep `NEXT_PUBLIC_API_URL=""` (empty/unset) in staging and production so `next.config.mjs` passes its production build guard and all browser traffic flows through the same-origin Vercel Edge `/api/v1/*` proxy (`BACKEND_INTERNAL_URL` + `PROXY_SHARED_SECRET`).
5. **Production Build:**
   ```bash
   vercel --prod --archive=tgz --yes
   ```
   - **Production Apex URL:** `https://gosmartclinic.com` (with `www.gosmartclinic.com` canonicalized via `308` redirect and `*.gosmartclinic.com` wildcard routing)

---

### Phase 5: Security Lock & Verification
1. **CORS & Domain Hardening:** Updated Railway's `CORS_ORIGINS`, `FRONTEND_URL`, and `TENANT_BASE_DOMAIN` for `gosmartclinic.com` + wildcard clinic subdomains:
   ```bash
   railway variable set \
     CORS_ORIGINS='["https://gosmartclinic.com"]' \
     FRONTEND_URL='https://gosmartclinic.com' \
     TENANT_BASE_DOMAIN='gosmartclinic.com' \
     COOKIE_DOMAIN='' \
     --service backend
   ```
2. **Smoke & Proxy Hop Verification:**
   - Apex & Subdomain Edge Health: `curl -i https://staging.gosmartclinic.com/api/v1/health` → `HTTP 200 OK`
   - Verify `xff_hop_count` in `railway logs --service backend` confirms `TRUSTED_PROXY_COUNT=2` (`Browser → Vercel Edge → Railway → FastAPI`) strips only the 2 trusted Edge/Railway hops and isolates real client IPs.
   - Backend Direct Health: `{"status":"healthy","service":"doctor-platform-api","environment":"production","rate_limiting_enabled":true}`

---

## 🔍 Deep-Dive Technical Challenges & Resolutions

### 1. Alembic Version Table Column Truncation
* **Problem:** In PostgreSQL, the default `alembic_version` table defines `version_num VARCHAR(32)`. Revision `003_add_doctor_onboarding_and_services` is 40 characters long. Migration failed with:
  ```
  psycopg.errors.StringDataRightTruncation: value too long for type character varying(32)
  ```
* **Reasoning:** SQLite dynamically typings strings and ignores length limits, masking this bug during development. PostgreSQL strictly rejects truncation.
* **Resolution:** Before running migrations, created the table with expanded capacity:
  ```sql
  CREATE TABLE IF NOT EXISTS alembic_version (
      version_num character varying(128) NOT NULL PRIMARY KEY
  );
  ```

### 2. SQLAlchemy Dialect Driver Matching
* **Problem:** Standard `postgresql://` URIs cause SQLAlchemy to invoke `psycopg2`. The codebase uses the modern `psycopg` (v3).
* **Resolution:** Formatted the connection URI to explicitly specify the driver dialect (using the least-privilege `app_user` role via `-pooler` for runtime traffic, and `neondb_owner` strictly for out-of-band `MIGRATION_DATABASE_URL`):
  ```
  postgresql+psycopg://app_user:...@ep-cool-dream-b433f1sa-pooler.c-6.us-east-2.aws.neon.tech/neondb?sslmode=require
  ```

### 3. Pydantic Production Validation Enforcement
* **Problem:** `app/core/config.py` runs a strict validator in `ENVIRONMENT=production`:
  ```python
  if not self.GOOGLE_CLIENT_ID or not self.GOOGLE_CLIENT_ID.strip():
      raise ValueError("GOOGLE_CLIENT_ID must be set in production.")
  ```
  The container crashed with exit code 1 upon boot.
* **Resolution:** Provisioned a placeholder client ID in Railway environment variables to unblock backend boot without disabling validation logic.

### 4. Vercel Monorepo Service Conflicts & Upload Limits
* **Problem 1:** Vercel auto-detected both FastAPI (`backend/`) and Next.js, attempting to compile Python serverless functions with incompatible Linux binaries.
* **Problem 2:** Upload exceeded file thresholds due to unignored `android-template/` and `.next/` directories.
* **Resolution:** 
  1. Set `vercel.json` to `{ "framework": "nextjs" }`.
  2. Created `.vercelignore` excluding non-frontend code and binaries.
  3. Deployed with `--archive=tgz`.

---

## ⚙️ Live Environment Variables Reference

### Backend (Railway)
| Variable | Value / Format | Purpose |
|---|---|---|
| `ENVIRONMENT` | `production` (or `staging`) | Enables production security policies, strict validation, and `TRUSTED_PROXY_COUNT=2` default |
| `DATABASE_URL` | `postgresql+psycopg://app_user:<redacted>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=require` | Runtime connection to Neon PostgreSQL using least-privilege `app_user` (`NOBYPASSRLS`) via PgBouncer `-pooler` (never use `neondb_owner` at runtime) |
| `MIGRATION_DATABASE_URL` | `postgresql+psycopg://neondb_owner:<redacted>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require` | Direct non-pooler owner URI used only in CI/CD / operator migrations (`alembic upgrade head` `001`–`031`); never attach to runtime Railway containers |
| `RUN_MIGRATIONS_ON_STARTUP` | `false` | Disables container-boot `alembic upgrade head` (matches `backend/Dockerfile` default); prevents multi-replica races and `app_user` DDL failures |
| `ALLOW_BYPASSRLS_RUNTIME_ROLE` | `false` | Fail-closed startup guard (`app/main.py`) rejecting `SUPERUSER`/`BYPASSRLS` runtime roles; set `true` only temporarily during staged cutover |
| `DB_POOL_SIZE` | `10` | SQLAlchemy persistent pool size per worker (recommended with Neon `-pooler`) |
| `DB_MAX_OVERFLOW` | `10` | SQLAlchemy burst overflow connections per worker (recommended with Neon `-pooler`) |
| `DB_POOL_TIMEOUT` | `10` | Fail-fast pool checkout timeout (seconds) to avoid worker stalls |
| `DB_CONNECT_TIMEOUT` | `5` | PostgreSQL TCP/handshake connect timeout (seconds) for Neon cold-start/network resilience |
| `REDIS_URL` | `rediss://default:<redacted>@<host>:<port>` | Required in `production`/`staging` for shared SlowAPI moving-window rate limiting & slot/slug caches |
| `UVICORN_WORKERS` | `2` | Multi-worker Uvicorn concurrency (requires `REDIS_URL` and `STORAGE_BACKEND=s3`) |
| `JWT_SECRET_KEY` | `<64-hex-char-secret>` (`openssl rand -hex 32`) | HS256 JWT signature generation |
| `ALLOW_MOCK_AUTH` | `false` | Disables developer backdoors |
| `COOKIE_DOMAIN` | `""` (empty/unset) | Enforced empty in `production`/`staging` so auth cookies remain host-only (`__Host-access_token`, `__Host-refresh_token`) |
| `CORS_ORIGINS` | `["https://gosmartclinic.com"]` | Strict CORS whitelist (subdomain requests flow same-origin through Vercel Edge) |
| `FRONTEND_URL` | `https://gosmartclinic.com` | Base URL for verification & password-reset links |
| `TENANT_BASE_DOMAIN` | `gosmartclinic.com` (or `staging.gosmartclinic.com`) | Base domain for clinic subdomain resolution & canonical URLs |
| `PROXY_SHARED_SECRET` | `<64-hex-char-secret>` (`openssl rand -hex 32`) | Shared secret validating `X-GSC-Proxy-Secret` from Vercel Edge middleware |
| `REVALIDATE_URL` | `https://gosmartclinic.com/api/revalidate` | Vercel ISR & KV Edge cache purge endpoint (`FRONTEND_REVALIDATE_URL` alias also supported) |
| `REVALIDATE_SECRET` | `<64-hex-char-secret>` (`openssl rand -hex 32`) | Shared secret authenticating `POST /api/revalidate` (`x-revalidate-secret`) |
| `INTERNAL_MAINTENANCE_SECRET` | `<64-hex-char-secret>` (`openssl rand -hex 32`) | Authenticates daily cron `POST /api/v1/internal/maintenance/cleanup` (`X-GSC-Internal-Secret`) |
| `GOOGLE_CLIENT_ID` | `<google-oauth-client-id>.apps.googleusercontent.com` | Google OAuth client ID |
| `EMAIL_BACKEND` | `resend` | Transactional email provider (`resend` / `smtp` / `ses`) |
| `RESEND_API_KEY` | `re_<redacted>` | Resend API key for verification & password-reset delivery |
| `EMAIL_FROM` | `noreply@gosmartclinic.com` | Verified sender address |
| `REQUIRE_EMAIL_VERIFICATION` | `true` | Enforces email verification before login |
| `STORAGE_BACKEND` | `s3` | Persistent cloud storage (`s3` for Cloudflare R2 / AWS S3) |
| `S3_BUCKET_NAME` | `gosmartclinic-uploads` | Cloudflare R2 / S3 bucket name |
| `S3_ENDPOINT_URL` | `https://<account-id>.r2.cloudflarestorage.com` | Cloudflare R2 S3-compatible endpoint |
| `S3_ACCESS_KEY_ID` | `<redacted>` | R2 / S3 access key ID |
| `S3_SECRET_ACCESS_KEY` | `<redacted>` | R2 / S3 secret access key |
| `S3_PUBLIC_CUSTOM_DOMAIN` | `https://uploads.gosmartclinic.com` | Public CDN domain for avatars & clinic icons |
| `TRUSTED_PROXY_COUNT` | `2` | Rightmost untrusted `X-Forwarded-For` proxy depth for `Browser → Vercel Edge → Railway → FastAPI` (use `1` for single-proxy Nginx/Caddy) |
| `ENABLE_EXPERIMENTAL_CLINICAL_SERVICES` | `false` | Gates unimplemented lab-report & medicine-order stubs (`501`) |
| `ENABLE_ANDROID_APK_BUILDS` | `false` | Disables in-container Gradle compilation (`503`) |
| `PORT` | `8000` | Container listener port (dynamically honored via `${PORT:-8000}`) |
| `SENTRY_DSN` | `https://<redacted>@<org>.ingest.us.sentry.io/<project>` | Sentry crash reporting & performance monitoring |

### Frontend (Vercel Edge & Next.js)
| Variable | Value | Purpose |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `""` *(MUST be empty/unset in staging & production)* | `next.config.mjs` throws on production build if non-empty; browser requests must use same-origin `/api/v1/*` Edge proxy |
| `BACKEND_INTERNAL_URL` | `https://backend-production-b26c.up.railway.app` | Server/Edge proxy target for `/api/v1/*` and `/api/v1/internal/tenant-resolve` (never exposed to browser) |
| `PROXY_SHARED_SECRET` | `<64-hex-char-secret>` | Must match Railway `PROXY_SHARED_SECRET`; injected by `middleware.ts` as `X-GSC-Proxy-Secret` |
| `TENANT_BASE_DOMAIN` | `gosmartclinic.com` (or `staging.gosmartclinic.com`) | Edge host classifier base domain (takes precedence over `NEXT_PUBLIC_TENANT_BASE_DOMAIN`) |
| `NEXT_PUBLIC_TENANT_BASE_DOMAIN` | `gosmartclinic.com` (or `staging.gosmartclinic.com`) | Client-side clinic subdomain URL builder base domain |
| `REVALIDATE_SECRET` | `<64-hex-char-secret>` | Must match Railway `REVALIDATE_SECRET` for `POST /api/revalidate` |
| `KV_REST_API_URL` | `https://<upstash-endpoint>.upstash.io` | Upstash / Vercel KV REST URL for global Edge tenant cache & multi-PoP purge (`1000ms` bounded timeout) |
| `KV_REST_API_TOKEN` | `<redacted>` | Upstash / Vercel KV REST bearer token |
| `NEXT_PUBLIC_SENTRY_DSN` | `https://<redacted>@<org>.ingest.us.sentry.io/<project>` | Frontend Sentry error & performance tracking (`sendDefaultPii: false`) |
| `NEXT_PUBLIC_STORAGE_DOMAIN` | `https://uploads.gosmartclinic.com` | Optional R2 CDN origin whitelisted in CSP `img-src` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | `<google-oauth-client-id>.apps.googleusercontent.com` | Google Sign-In client ID |

---

## 🌐 Custom Domain, Wildcard DNS & Edge Routing Setup

### 1. Root, `www` Canonical Redirect & Wildcard Clinic Domains (`*.gosmartclinic.com`)
1. In Vercel CLI / Dashboard:
   ```bash
   vercel domains add gosmartclinic.com
   vercel domains add www.gosmartclinic.com
   vercel domains add '*.gosmartclinic.com'
   ```
2. In your DNS provider (Cloudflare, Namecheap, GoDaddy):
   - **Type `A`**: `@` &rarr; `76.76.21.21`
   - **Type `CNAME`**: `www` &rarr; `cname.vercel-dns.com`
   - **Type `CNAME`**: `*` &rarr; `cname.vercel-dns.com`
3. **Edge Canonicalization & Blip Resilience (`lib/tenant-edge.ts`):**
   - `www.gosmartclinic.com` (and `www.staging.gosmartclinic.com`) automatically redirects to `https://gosmartclinic.com` (or `https://staging.gosmartclinic.com`) with HTTP `308` Permanent Redirect before any `__Host-` session cookies are set.
   - External requests to `/api/v1/internal/*` or `/service-unavailable` are blocked at Edge with `404`.
   - Non-404 backend errors or `4000ms` resolve timeouts render `/service-unavailable` with HTTP `503`, `Retry-After: 15`, and `Cache-Control: no-store` without poisoning the KV Edge cache.

### 2. Synchronize & Verify Edge Variables
```bash
# 1. Verify NEXT_PUBLIC_API_URL is unset/empty on Vercel before production deploy
vercel env rm NEXT_PUBLIC_API_URL production --yes || true
vercel env add BACKEND_INTERNAL_URL production --value "https://backend-production-b26c.up.railway.app" --force --yes
vercel env add TENANT_BASE_DOMAIN production --value "gosmartclinic.com" --force --yes
vercel env add NEXT_PUBLIC_TENANT_BASE_DOMAIN production --value "gosmartclinic.com" --force --yes
vercel --prod --archive=tgz --yes

# 2. Keep Railway aligned with apex domain and host-only cookies
railway variable set \
  CORS_ORIGINS='["https://gosmartclinic.com"]' \
  FRONTEND_URL='https://gosmartclinic.com' \
  TENANT_BASE_DOMAIN='gosmartclinic.com' \
  COOKIE_DOMAIN='' \
  TRUSTED_PROXY_COUNT='2' \
  --service backend
```

### 3. Staging Proxy Hop (`xff_hop_count`) & Daily Maintenance Cron
1. **Verify `TRUSTED_PROXY_COUNT=2` on Staging:**
   ```bash
   curl -i https://staging.gosmartclinic.com/api/v1/health
   railway logs --service backend | grep xff_hop_count
   ```
   Confirm `xff_hop_count` matches the `Browser → Vercel Edge → Railway → FastAPI` hop chain (`2` trusted hops) and distinct users behind Vercel Edge receive independent auth rate-limit buckets.
2. **Daily Maintenance Cleanup (`.github/workflows/maintenance-cleanup.yml`):**
   - Scheduled daily at `03:00 UTC` (staggered 1 hour after `02:00 UTC` `dr-backup.yml`).
   - Configure GitHub Secrets `MAINTENANCE_BACKEND_URL` (direct Railway origin, e.g. `https://backend-production-b26c.up.railway.app`, because Vercel Edge blocks `/api/v1/internal/*` with `404`) and `INTERNAL_MAINTENANCE_SECRET`.
   - Calls `POST /api/v1/internal/maintenance/cleanup` with `X-GSC-Internal-Secret`, verifies HTTP `200`, and fails the workflow if `failed_tenants > 0`.

---

## 🛠️ Operational Runbook & CLI Commands

```bash
# View backend live logs
railway logs --service backend

# Check backend health through Vercel Edge
curl -s https://gosmartclinic.com/api/v1/health

# Run migrations out-of-band before deploying new replicas (uses direct neondb_owner role via MIGRATION_DATABASE_URL, never runtime app_user)
(cd backend && MIGRATION_DATABASE_URL="postgresql+psycopg://neondb_owner:<password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=require" python3 -m alembic upgrade head)

# Verify release branch alignment (develop -> main -> production)
./scripts/check_release_branches.sh --verify-reconciled

# Deploy frontend updates
vercel --prod --archive=tgz --yes

# Deploy backend updates (or push to main / production for GHCR multi-tag CI push)
railway up ./backend --path-as-root --service backend --detach
```
