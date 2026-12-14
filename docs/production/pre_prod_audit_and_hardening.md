# Pre-Production Audit & Hardening Log (`develop`)

**Date:** December 6, 2026  
**Branch:** `develop` (`e289337..699e119`)  
**Scope:** Backend, Database, Authentication, Security Headers, Storage, and Sentry Observability

---

## 1. Summary of Commits

| Commit | Scope | Summary |
|---|---|---|
| `fad8f91` | Database & Container Startup | Auto-run `alembic upgrade head` on container boot (`RUN_MIGRATIONS_ON_STARTUP=true`) and parameterize `DB_POOL_SIZE` / `DB_MAX_OVERFLOW`. |
| `19a2ea9` | Distributed Cache & Runtime Warnings | Add optional Redis backend for public slot caching (`REDIS_URL`) with memory fallback, add `redis` dependency, and log production startup warnings. |
| `3942f24` | Object Storage (S3 / R2) | Persist canonical storage keys (`avatars/...`, `icons/...`) in DB instead of expiring presigned URLs and resolve URLs dynamically on read. |
| `c1fc0d6` | Authentication & Lockout | Default `REQUIRE_EMAIL_VERIFICATION=True` in production and add per-account staff login lockout (`STAFF_LOGIN_MAX_FAILS=5/15 minutes`). |
| `5f4d112` | Reverse Proxy Security | Remove `'unsafe-eval'` from `script-src` CSP headers in Nginx and Caddy production configurations. |
| `699e119` | Sentry & PHI Scrubbing | Validate Sentry sample rates (`0.0..1.0`), share PHI-scrubbing Sentry configuration across client/server/edge, and scrub patient/credential keys from telemetry. |

---

## 2. Detailed Changes

### 2.1 Database & Container Migrations (`fad8f91`)
- **[`backend/Dockerfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/Dockerfile):** Originally updated `CMD` to run `alembic upgrade head` whenever `RUN_MIGRATIONS_ON_STARTUP` was `"true"`. *(Superseded by P0-3 — see [Section 2.7](#27-p0-3-update-startup-migration-vs-neon-rls-role-separation) below: `backend/Dockerfile` via `backend/entrypoint.sh` now defaults `RUN_MIGRATIONS_ON_STARTUP=false`.)*
- **[`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py) & [`backend/app/core/database.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/database.py):** Added `DB_POOL_SIZE` (default `3`) and `DB_MAX_OVERFLOW` (default `5`) so SQLAlchemy connection pooling can be tuned via environment variables without code edits.
- **Alembic State:** Verified single migration head at `025_staff_phone_optional`.

### 2.2 Distributed Slot Cache & Production Startup Warnings (`19a2ea9`)
- **[`backend/requirements.txt`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/requirements.txt):** Added `redis>=5.0.0,<6.0.0` so `REDIS_URL` works out of the box for both SlowAPI rate limiting and slot caching.
- **[`backend/app/core/cache.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/cache.py):** Added lazy Redis support (`slot_cache:<doctor_id>:<date>`) when `REDIS_URL` is configured, with automatic fallback to the in-memory `TTLCache` if Redis is unconfigured or unreachable.
- **[`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py):** Added structured startup warnings in `lifespan` when `ENVIRONMENT=production` runs with `STORAGE_BACKEND="local"`, empty `REDIS_URL`, or empty `SENTRY_DSN`.
- **Tests:** Added `test_slot_cache_uses_redis_when_configured_and_falls_back` in [`backend/tests/core/test_productionization.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/core/test_productionization.py).

### 2.3 Canonical Storage Keys for Avatars & App Icons (`3942f24`)
- **Problem:** `save_user_avatar` and `upload_app_icon` previously saved `storage.get_url(...)` directly into the database. With `STORAGE_BACKEND=s3` and no `S3_PUBLIC_CUSTOM_DOMAIN`, `get_url()` returns a 1-hour presigned URL that would break once expired.
- **Fix:**
  - [`backend/app/api/routes/auth.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/auth.py) (`save_user_avatar`) and [`backend/app/api/routes/app_build.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/app_build.py) (`upload_app_icon`) now persist canonical storage keys (`avatars/...`, `icons/...`) while returning the resolved URL in the upload response.
  - [`backend/app/api/routes/doctor.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/doctor.py) normalizes `avatar_url` and `app_icon_url` on profile updates via `normalize_storage_key`.
  - [`backend/app/schemas/auth.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/schemas/auth.py), [`backend/app/schemas/profile.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/schemas/profile.py), [`backend/app/schemas/staff.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/schemas/staff.py), [`backend/app/api/routes/app_build.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/app_build.py) (`get_app_preview`), and [`backend/app/services/app_build_service.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/services/app_build_service.py) resolve stored keys dynamically using `resolve_storage_url`.
- **Tests:** Added `test_avatar_and_icon_persist_canonical_storage_keys_for_s3` in [`backend/tests/core/test_storage_and_containers.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/core/test_storage_and_containers.py).

### 2.4 Email Verification Default & Per-Account Staff Login Lockout (`c1fc0d6`)
- **[`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py):** In `ENVIRONMENT=production`, `REQUIRE_EMAIL_VERIFICATION` now defaults to `True` unless explicitly overridden, and `STAFF_LOGIN_MAX_FAILS` defaults to `"5/15 minutes"`.
- **[`backend/app/services/auth_service.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/services/auth_service.py) & [`backend/app/api/routes/staff.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/api/routes/staff.py):** Added per-User-ID failed login tracking (`staff-login-fail:<username>`) in `_create_staff_auth_session` (returning `403` when locked, regardless of source IP), cleared on successful login, password reset via code, or owner reset-code issuance.
- **Tests:** Updated [`backend/tests/core/test_health_and_models.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/core/test_health_and_models.py) and added `test_staff_login_per_account_lockout_and_reset_unlock` in [`backend/tests/test_staff_auth.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/test_staff_auth.py).

### 2.5 Reverse Proxy CSP Hardening (`5f4d112`)
- **[`nginx/conf.d/default.conf`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/nginx/conf.d/default.conf) & [`proxy/Caddyfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/proxy/Caddyfile):** Removed `'unsafe-eval'` from `script-src` to align with Next.js production CSP in [`next.config.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/next.config.mjs).
- **Tests:** Added `'unsafe-eval'` absence assertions in [`backend/tests/core/test_proxy_and_security_headers.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/core/test_proxy_and_security_headers.py).

### 2.6 Sentry Configuration, Sample-Rate Validation & PHI Scrubbing (`699e119`)
- **[`backend/app/core/config.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/config.py):** Added validator enforcing `0.0 <= rate <= 1.0` for `SENTRY_TRACES_SAMPLE_RATE` and `SENTRY_PROFILES_SAMPLE_RATE`.
- **[`backend/app/core/sentry.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/sentry.py):** Added `_scrub_event` (`before_send`) and `_scrub_breadcrumb` (`before_breadcrumb`) to strip `event.user` and recursively redact credentials (`password`, `token`, `authorization`, `cookie`, `otp`, `code`) and PHI fields (`patient_name`, `patient_contact`, `patient_phone`, `patient_email`, `patient_address`, `phone`, `email`, `emergency_contact`, `full_name`).
- **[`lib/sentryConfig.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/lib/sentryConfig.ts), [`sentry.client.config.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/sentry.client.config.ts), [`sentry.server.config.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/sentry.server.config.ts), [`sentry.edge.config.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/sentry.edge.config.ts):** Consolidated frontend Sentry options into `buildSentryOptions()` with `sendDefaultPii: false`, JWT masking, and `beforeSend` / `beforeBreadcrumb` PHI scrubbing, paired with [`instrumentation.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/instrumentation.ts).
- **[`lib/logger.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/lib/logger.ts) & [`.env.example`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.env.example):** Expanded `SENSITIVE_KEYS` to redact PHI/OTP fields before logging or forwarding breadcrumbs/errors to Sentry, and documented `NEXT_PUBLIC_SENTRY_DSN`.
- **Tests:** Added `test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` in [`backend/tests/core/test_rate_limit_and_logging.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/tests/core/test_rate_limit_and_logging.py).

### 2.7 P0-3 Update: Startup Migration vs. Neon RLS Role Separation
- **[`backend/Dockerfile`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/Dockerfile) & [`backend/entrypoint.sh`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/entrypoint.sh):** `backend/Dockerfile` now invokes `/app/entrypoint.sh` and defaults `RUN_MIGRATIONS_ON_STARTUP=false` (while `docker-compose.yml` preserves `RUN_MIGRATIONS_ON_STARTUP=${RUN_MIGRATIONS_ON_STARTUP:-true}` for local dev). Setting `RUN_MIGRATIONS_ON_STARTUP=true` in `production`/`staging` requires a distinct `MIGRATION_DATABASE_URL` and fails fast if omitted.
- **[`backend/app/core/db_roles.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/core/db_roles.py), [`backend/alembic/env.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/alembic/env.py) & [`backend/app/main.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/backend/app/main.py):** Alembic now prioritizes `MIGRATION_DATABASE_URL` (direct `neondb_owner` role for out-of-band DDL and `dr-backup.yml`), while `lifespan` enforces `verify_runtime_rls_role()` in `production`/`staging` to fail closed if runtime `DATABASE_URL` uses a `SUPERUSER`/`BYPASSRLS` role instead of `app_user` (`NOBYPASSRLS`), unless `ALLOW_BYPASSRLS_RUNTIME_ROLE=true` is temporarily set for staged rollout.
- **[`scripts/provision_rls_app_user.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/scripts/provision_rls_app_user.py):** Added idempotent least-privilege provisioning and `--verify-only` RLS checks for `app_user`.

---

## 3. Verification Results (Post-Final Commit)

| Check | Command | Outcome |
|---|---|---|
| Backend Lint | `./backend/.venv/bin/ruff check backend/` | Passed (`All checks passed!`) |
| Backend Tests | `ALLOW_MOCK_AUTH=true PYTHONDONTWRITEBYTECODE=1 ./backend/.venv/bin/pytest backend/tests -q` | **404 passed** |
| Frontend Tests | `npm test` | Passed (all suites) |
| TypeScript Check | `npx tsc --noEmit` | Passed |
| Frontend Lint | `npm run lint` | Passed (2 pre-existing `react-hooks/exhaustive-deps` warnings) |
| Production Build | `npm run build` | Passed |
| Pre-Push AI Review | `git push origin develop` (`.githooks/pre-push`) | **PASS** (`CRITICAL=0 \| HIGH=0 \| MEDIUM=0 \| LOW=1`) |

---

## 4. Production Deployment Checklist (Environment Variables)

Ensure these variables are set in your production environment (Railway / Vercel):
- **Backend:** `ENVIRONMENT=production`, `ALLOW_MOCK_AUTH=false`, strong `JWT_SECRET_KEY` (>= 32 chars), `GOOGLE_CLIENT_ID`, PostgreSQL `DATABASE_URL` (`app_user` `NOBYPASSRLS` via `-pooler`), `RUN_MIGRATIONS_ON_STARTUP=false`, `ALLOW_BYPASSRLS_RUNTIME_ROLE=false`, `CORS_ORIGINS`, `FRONTEND_URL`, live `EMAIL_BACKEND` (`resend`/`smtp`/`ses`) + credentials, `STORAGE_BACKEND=s3` (+ R2/S3 credentials & `S3_PUBLIC_CUSTOM_DOMAIN`), `SENTRY_DSN`, and `REDIS_URL` (required when scaling past 1 worker/replica). *(Keep direct `neondb_owner` `MIGRATION_DATABASE_URL` exclusively in CI/CD, operator release shells, and GitHub Actions DR secrets—never on runtime backend containers.)*
- **Frontend:** `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_SENTRY_DSN`, plus `SENTRY_ORG` / `SENTRY_PROJECT` / `SENTRY_AUTH_TOKEN` if uploading source maps during build.
