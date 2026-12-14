# P0-3 Execution Plan: Startup Migration vs. Neon RLS Role Separation Conflict

**Feature Slug:** `p0-3-startup-migration-vs-neon-rls-r`  
**Status:** Planned  
**Target Area:** Backend Database Roles, Alembic Migrations, Container Entrypoint, CI/DR Automation, Production Runbooks

---

## Problem Summary & Architectural Overview

`backend/Dockerfile` currently defaults to `RUN_MIGRATIONS_ON_STARTUP=true` and executes `alembic upgrade head` using the runtime `DATABASE_URL` (`backend/alembic/env.py`). This creates an irreconcilable conflict with PostgreSQL Row-Level Security (`030_enable_postgres_rls.py`, `031_rls_cross_tenant_helpers.py`):

1. **If Railway sets `DATABASE_URL` to `app_user` (`NOBYPASSRLS`)** — required for PostgreSQL `FORCE ROW LEVEL SECURITY` enforcement — container startup crashes because `app_user` lacks DDL ownership (`ALTER TABLE alembic_version`) and fails `031_rls_cross_tenant_helpers.py`'s `rolsuper OR rolbypassrls` gate.
2. **If Railway keeps `DATABASE_URL` on `neondb_owner`** — `neondb_owner` has `BYPASSRLS`, which silently disables every PostgreSQL RLS policy on `staff_members`, `appointments`, `schedules`, `idempotency_records`, and `audit_events`.
3. **Multi-replica startup races** — running `alembic upgrade head` inside container boot races when Railway runs `>= 2` replicas.

### Target Architecture (Role Separation)

| Concern | Database Role | Connection Endpoint | Env Var | Where Used |
| --- | --- | --- | --- | --- |
| **Runtime API traffic** | `app_user` (`NOBYPASSRLS`, non-owner, DML-only + RLS helper `EXECUTE`) | Neon PgBouncer (`-pooler`) | `DATABASE_URL` | Railway `backend` service |
| **Schema migrations & DR dumps** | `neondb_owner` (table owner + `BYPASSRLS`) | Neon Direct (non-pooler) | `MIGRATION_DATABASE_URL` | Out-of-band CI/CD release step, operator CLI, `dr-backup.yml` |
| **Container boot** | `RUN_MIGRATIONS_ON_STARTUP=false` by default | N/A (skips `alembic`) | `RUN_MIGRATIONS_ON_STARTUP` | `backend/Dockerfile` (`backend/entrypoint.sh`); overridden to `true` only in local `docker-compose.yml` |
| **Runtime fail-closed guard** | Verifies `NOT (rolsuper OR rolbypassrls)` on startup in `production`/`staging` | Runtime `engine` | `ALLOW_BYPASSRLS_RUNTIME_ROLE=false` | `backend/app/main.py` (`lifespan`) |

---

## Phase 1: Alembic `MIGRATION_DATABASE_URL` Support & Runtime RLS Role Validation

### Goal & Architectural Choices
Decouple Alembic's migration database connection from the runtime `DATABASE_URL`, add symmetric startup configuration validation, and enforce fail-closed PostgreSQL runtime role verification so a `BYPASSRLS`/`SUPERUSER` role can never silently serve production or staging traffic.

1. **Dedicated Pure Helper Module (`backend/app/core/db_roles.py`):**
   - Extracting URL resolution and role-verification logic into a standalone module avoids importing `alembic/env.py` (which evaluates `alembic.context.config` at import time) in unit tests.
   - `resolve_migration_database_url(configured_url, env, settings_obj)` implements deterministic 5-tier precedence:
     1. Explicit programmatic `configured_url` (`config.get_main_option("sqlalchemy.url")`) — preserves full test isolation.
     2. `env.get("MIGRATION_DATABASE_URL")` (trimmed, non-empty) — dedicated owner/DDL direct connection.
     3. `env.get("DATABASE_URL")` (trimmed, non-empty) — preserves explicit CLI overrides (`DATABASE_URL=... alembic ...`) without being hijacked by a local `.env` `MIGRATION_DATABASE_URL`.
     4. `settings.MIGRATION_DATABASE_URL` (trimmed, non-empty) — supports `.env`-based local role separation when no env vars are passed on the command line.
     5. `settings.DATABASE_URL` — final default fallback.
   - `escape_alembic_config_url(url)` escapes `%` as `%%` before `config.set_main_option("sqlalchemy.url", ...)` so percent-encoded passwords never trigger `configparser` interpolation errors.
   - `is_neon_pooler_url(url)` and `extract_db_username(url)` parse SQLAlchemy URLs safely via `sqlalchemy.engine.url.make_url`.
   - `verify_runtime_rls_role(engine, *, allow_bypass=False)` is a no-op on non-PostgreSQL dialects; on PostgreSQL it queries `SELECT current_user, r.rolsuper, r.rolbypassrls FROM pg_roles AS r WHERE r.rolname = current_user`. When `rolsuper OR rolbypassrls` is true, it raises `RuntimeError` by default (`allow_bypass=False`) or emits a `CRITICAL` structured log when explicitly overridden (`allow_bypass=True`).
2. **Symmetric Startup Validation (`backend/app/core/config.py`):**
   - Add `MIGRATION_DATABASE_URL: Optional[str] = None`, `RUN_MIGRATIONS_ON_STARTUP: bool = False`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE: bool = False` to `Settings`.
   - In `validate_production_settings()` for `ENVIRONMENT in {"production", "staging"}`:
     - Reject SQLite `MIGRATION_DATABASE_URL` if set.
     - If `RUN_MIGRATIONS_ON_STARTUP=True`, require a non-empty PostgreSQL `MIGRATION_DATABASE_URL` whose DB username differs from `DATABASE_URL`'s username (preventing both runtime `app_user` DDL crashes and runtime `neondb_owner` RLS bypass).
3. **Alembic Environment Hardening (`backend/alembic/env.py`):**
   - Use `resolve_migration_database_url()` and `escape_alembic_config_url()`.
   - Emit a clear warning if `run_migrations_online()` runs on PostgreSQL against a `-pooler.` host.
   - Catch PostgreSQL `InsufficientPrivilege` (`pgcode == "42501"`) during `alembic_version` DDL and re-raise an actionable `RuntimeError` instructing the operator to set `MIGRATION_DATABASE_URL` (direct `neondb_owner`) and `RUN_MIGRATIONS_ON_STARTUP=false`.
4. **FastAPI Lifespan Guard (`backend/app/main.py`):**
   - During `lifespan` startup, when `settings.ENVIRONMENT.lower().strip() in {"production", "staging"}`, invoke `verify_runtime_rls_role(engine, allow_bypass=settings.ALLOW_BYPASSRLS_RUNTIME_ROLE)`.

### Files
- **Create:** `backend/app/core/db_roles.py`
- **Modify:** `backend/app/core/config.py`
- **Modify:** `backend/alembic/env.py`
- **Modify:** `backend/app/main.py`
- **Create:** `backend/tests/core/test_rls_role_separation.py`

### Edge Cases
- **Percent-encoded passwords in `MIGRATION_DATABASE_URL` or `DATABASE_URL`** (e.g., `p%40ss%25word`): `config.set_main_option()` crashes with `ValueError` unless `%` is escaped to `%%`.
- **Whitespace-only `MIGRATION_DATABASE_URL="   "`**: must be treated as unset so it falls through rather than passing a blank URL to SQLAlchemy.
- **Explicit CLI override `DATABASE_URL=... alembic current` while `.env` defines `MIGRATION_DATABASE_URL`**: Tier 3 (`os.environ["DATABASE_URL"]`) must beat Tier 4 (`settings.MIGRATION_DATABASE_URL`) so one-off commands against a branch/ephemeral DB do not silently hit production.
- **SQLite and local development (`ENVIRONMENT=development` or `test`)**: `verify_runtime_rls_role` must be a clean no-op on SQLite, and `lifespan` must not run the production role guard in `development`/`test` so existing tests and local dev remain unaffected.
- **Same username on pooled vs direct URL**: e.g., `neondb_owner` on both `-pooler` (`DATABASE_URL`) and direct (`MIGRATION_DATABASE_URL`) must be rejected when `RUN_MIGRATIONS_ON_STARTUP=True` in `production`/`staging`.
- **DB unreachable during production startup**: `verify_runtime_rls_role` propagates the connection failure (fail-closed) rather than silently allowing an unverified DB role to serve traffic.
- **Staged rollout escape hatch**: `ALLOW_BYPASSRLS_RUNTIME_ROLE=true` logs a `CRITICAL` event (`runtime_db_role_bypasses_rls`) instead of crashing so operators can deploy code before switching Railway `DATABASE_URL` if needed, then unset it post-cutover.

### Planned Test Cases & Methods
| Test Case | Description | Method |
| --- | --- | --- |
| `test_resolve_migration_url_precedence_all_tiers` | Verifies all 5 precedence tiers (`configured_url` > env `MIGRATION_DATABASE_URL` > env `DATABASE_URL` > settings `MIGRATION_DATABASE_URL` > settings `DATABASE_URL`) and whitespace trimming. | `unit` |
| `test_escape_alembic_config_url_percent_encoding` | Verifies passwords containing `%40` and `%25` round-trip cleanly through Alembic `Config.set_main_option`/`get_main_option`. | `unit` |
| `test_is_neon_pooler_url_and_extract_db_username` | Verifies `-pooler.` host detection (Neon pooled vs direct vs localhost vs SQLite) and username extraction with special characters. | `unit` |
| `test_settings_production_migration_validation` | Isolated (`_env_file=None`, `monkeypatch.delenv`) validation of `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP` across `development`, `staging`, and `production`: rejects SQLite `MIGRATION_DATABASE_URL`, rejects `RUN_MIGRATIONS_ON_STARTUP=True` without `MIGRATION_DATABASE_URL` or with identical username, accepts distinct PostgreSQL owner/app usernames. | `unit` |
| `test_verify_runtime_rls_role_sqlite_noop` | Confirms SQLite engine returns `None` without executing PostgreSQL catalog queries. | `unit` |
| `test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Mocks PostgreSQL `pg_roles` result with `rolbypassrls=True` (Neon `neondb_owner`) and `rolsuper=True` (`postgres`): raises `RuntimeError` when `allow_bypass=False`, logs `CRITICAL` and returns metadata when `allow_bypass=True`, succeeds cleanly for `app_user` (`rolsuper=False, rolbypassrls=False`). | `mock` |
| `test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verifies `lifespan` invokes `verify_runtime_rls_role` in `production`/`staging` (propagating `RuntimeError` on `BYPASSRLS`) and skips it in `development`/`test`. | `mock` |
| `test_alembic_env_uses_migration_database_url_over_database_url` | Runs `alembic` via subprocess/CLI against an isolated temp SQLite `MIGRATION_DATABASE_URL` while `DATABASE_URL` points to an invalid/unwritable path, proving `env.py` connects to `MIGRATION_DATABASE_URL`. | `integration` |
| `test_alembic_env_insufficient_privilege_actionable_error` | Mocks PostgreSQL `ProgrammingError` (`pgcode="42501"`) during `alembic_version` DDL and asserts an actionable `RuntimeError` mentioning `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP=false`. | `mock` |

---

## Phase 2: Fail-Safe Container Entrypoint, Dockerfile Default & Local Compose Alignment

### Goal & Architectural Choices
Eliminate the container-boot crash and multi-replica migration race by flipping `RUN_MIGRATIONS_ON_STARTUP` to default `false` in the production container image via a dedicated, testable shell entrypoint, while preserving automatic migrations in local `docker-compose.yml` development.

1. **Dedicated Entrypoint Script (`backend/entrypoint.sh`):**
   - POSIX `#!/usr/bin/env sh` with `set -eu` (works cleanly on `python:3.12-slim` without bash dependency).
   - Defaults `RUN_MIGRATIONS_ON_STARTUP="${RUN_MIGRATIONS_ON_STARTUP:-false}"` (normalized to lowercase).
   - Validates boolean value (`true` or `false`; exits non-zero with clear message on typos like `yes`/`enabled` so misconfiguration never silently skips or triggers migrations).
   - When `RUN_MIGRATIONS_ON_STARTUP=true`:
     - Checks `ENVIRONMENT` (lowercased). If `production` or `staging` and `MIGRATION_DATABASE_URL` is unset or whitespace-only, prints a clear diagnostic to stderr and exits `1` *before* calling `alembic`.
     - Executes `alembic upgrade head`.
   - Replaces shell process (`exec`) with `uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers "${UVICORN_WORKERS:-1}" --proxy-headers --forwarded-allow-ips='*'` so `SIGTERM` reaches Uvicorn directly for graceful shutdown.
2. **Dockerfile Update (`backend/Dockerfile`):**
   - `COPY --chown=appuser:appuser . /app` already copies `entrypoint.sh`; ensure `chmod 755 /app/entrypoint.sh` before switching to `USER appuser`.
   - Replace inline `CMD ["sh", "-c", ...]` with `CMD ["/app/entrypoint.sh"]`.
   - Preserve existing multi-stage build, non-root `appuser`, `EXPOSE 8000`, and `HEALTHCHECK` on `/api/v1/health/database`.
3. **Local Dev Continuity (`docker-compose.yml`, `backend/.env.example`):**
   - In `docker-compose.yml` (`services.backend.environment`), explicitly set `RUN_MIGRATIONS_ON_STARTUP: "${RUN_MIGRATIONS_ON_STARTUP:-true}"` so local Docker Compose continues auto-migrating against the local `postgres` superuser container.
   - Update `backend/.env.example` to document `MIGRATION_DATABASE_URL`, `RUN_MIGRATIONS_ON_STARTUP`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE`, clearly explaining the Neon `-pooler` (`app_user`) vs direct (`neondb_owner`) split.

### Files
- **Create:** `backend/entrypoint.sh`
- **Modify:** `backend/Dockerfile`
- **Modify:** `docker-compose.yml`
- **Modify:** `backend/.env.example`
- **Modify:** `backend/tests/core/test_rls_role_separation.py`

### Edge Cases
- **Unset `RUN_MIGRATIONS_ON_STARTUP` in Railway**: must default to `false` and start `uvicorn` immediately without touching `alembic`.
- **Uppercase/mixed-case `RUN_MIGRATIONS_ON_STARTUP="TRUE"` or `"False"`**: case-insensitive normalization prevents subtle env-var casing bugs.
- **Invalid `RUN_MIGRATIONS_ON_STARTUP="1"` or `"on"`**: fails fast with exit code `1` and clear error message.
- **`RUN_MIGRATIONS_ON_STARTUP=true` in `production`/`staging` without `MIGRATION_DATABASE_URL`**: fails fast before invoking `alembic` so container logs explain the exact fix instead of a cryptic `InsufficientPrivilege` or `031` PL/pgSQL exception.
- **Signal propagation (`SIGTERM`)**: using `exec uvicorn ...` ensures PID 1 is Uvicorn, preserving graceful connection pool draining on Railway redeploys.
- **Windows CRLF line endings**: ensure `backend/entrypoint.sh` uses LF line endings and executable bit (`0755`).

### Planned Test Cases & Methods
| Test Case | Description | Method |
| --- | --- | --- |
| `test_entrypoint_syntax_and_permissions` | Verifies `backend/entrypoint.sh` exists, is executable (`0o100`), has LF line endings, and passes `sh -n`. | `unit` |
| `test_entrypoint_defaults_to_no_migrations` | Executes `backend/entrypoint.sh` with stub `alembic` and `uvicorn` on `PATH` and unset `RUN_MIGRATIONS_ON_STARTUP`; asserts `alembic` is NOT invoked and `uvicorn` receives expected host/port/workers/proxy flags. | `integration` |
| `test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn` | Executes `backend/entrypoint.sh` with `ENVIRONMENT=development` and `RUN_MIGRATIONS_ON_STARTUP=true`; asserts `alembic upgrade head` runs before `uvicorn`, and failing `alembic` aborts before launching `uvicorn`. | `integration` |
| `test_entrypoint_production_blocks_startup_migrations_without_migration_url` | Executes `backend/entrypoint.sh` with `ENVIRONMENT=production` (and `staging`), `RUN_MIGRATIONS_ON_STARTUP=true`, and unset/blank `MIGRATION_DATABASE_URL`; asserts non-zero exit, actionable stderr message, and neither `alembic` nor `uvicorn` invoked. | `integration` |
| `test_entrypoint_production_allows_startup_migrations_with_migration_url` | Executes `backend/entrypoint.sh` with `ENVIRONMENT=production`, `RUN_MIGRATIONS_ON_STARTUP=true`, and `MIGRATION_DATABASE_URL` set; asserts `alembic upgrade head` then `uvicorn` execute in order. | `integration` |
| `test_entrypoint_rejects_invalid_boolean_flag` | Executes `backend/entrypoint.sh` with `RUN_MIGRATIONS_ON_STARTUP=maybe`; asserts non-zero exit and diagnostic stderr. | `integration` |
| `test_dockerfile_compose_and_env_example_alignment` | Verifies `backend/Dockerfile` invokes `/app/entrypoint.sh` (and no longer defaults `RUN_MIGRATIONS_ON_STARTUP:-true`), `docker-compose.yml` preserves local dev `RUN_MIGRATIONS_ON_STARTUP`, and `backend/.env.example` documents `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP`. | `unit` |

---

## Phase 3: Idempotent Neon `app_user` Provisioning Script, CI & DR Workflow Hardening

### Goal & Architectural Choices
Provide a safe, idempotent, zero-secret-leakage provisioning & verification CLI (`scripts/provision_rls_app_user.py`) that operators run against Neon (and CI runs against PostgreSQL 16), and harden DR backup/restore scripts so switching runtime `DATABASE_URL` to `app_user` cannot break backups or restore verification.

1. **Idempotent Provisioning & Verification Tool (`scripts/provision_rls_app_user.py`):**
   - Accepts `--migration-url` (default: `MIGRATION_DATABASE_URL`), `--role` (default: `app_user`), `--password` (or `APP_USER_PASSWORD` env var), `--verify-only`, `--app-url` (optional live check as `app_user`), and `--allow-weak-password` (for local/CI test passwords only; production default enforces length `>= 16`).
   - Strict input validation:
     - Role name must match `^[a-z_][a-z0-9_]{0,62}$` and must NOT be a reserved admin/owner role (`postgres`, `neondb_owner`, `neon_superuser`, `rdsadmin`, `cloudsqlsuperuser`).
     - Normalizes `postgresql+psycopg://` / `postgres://` URLs to `postgresql://` for `psycopg.connect`.
     - Warns if `--migration-url` targets a Neon `-pooler.` host.
     - Uses `psycopg.sql.Identifier` and `psycopg.sql.Literal` exclusively (no raw string interpolation of identifiers/passwords) and never echoes passwords to stdout/stderr.
   - Provisioning operations (executed as `neondb_owner` / migration role):
     1. Preflight check: verify connecting role has `rolsuper OR rolbypassrls` and `rolsuper OR rolcreaterole`.
     2. Create role if absent (`CREATE ROLE <role> LOGIN PASSWORD <pw> NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) or enforce least-privilege attributes + update password if present (`ALTER ROLE ...`).
     3. `GRANT CONNECT ON DATABASE <current_database> TO <role>;`
     4. `REVOKE CREATE ON SCHEMA public FROM <role>;`
     5. `GRANT USAGE ON SCHEMA public TO <role>;`
     6. `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO <role>;`
     7. `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO <role>;`
     8. If `public.alembic_version` exists: `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.alembic_version FROM <role>;`
     9. `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO <role>;` (and explicitly verify/grant `EXECUTE` on `public.rls_staff_login_email_exists(TEXT, UUID)` and `public.rls_conflicting_staff_usernames(UUID, TEXT)` while ensuring `PUBLIC` does NOT hold `EXECUTE`).
     10. `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO <role>;`
     11. `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO <role>;`
   - Verification checks (run automatically after provisioning and in `--verify-only` mode):
     - Role attributes: `rolcanlogin=True`, `rolsuper=False`, `rolbypassrls=False`, `rolcreatedb=False`, `rolcreaterole=False`.
     - All 5 RLS tables (`staff_members`, `appointments`, `schedules`, `idempotency_records`, `audit_events`) have `relrowsecurity=True` and `relforcerowsecurity=True`.
     - Both `SECURITY DEFINER` RLS helper functions exist, are owned by a `rolsuper OR rolbypassrls` role, grant `EXECUTE` to `<role>`, and revoke `EXECUTE` from `PUBLIC`.
     - `<role>` has no `INSERT`/`UPDATE`/`DELETE` privilege on `public.alembic_version`.
     - When `--app-url` is provided: connects as `<role>`, confirms `current_user == role`, and verifies fail-closed RLS (`SELECT COUNT(*) FROM public.appointments` without `app.tenant_id` returns `0` without error).
2. **DR Restore Script Isolation (`scripts/verify_dr_restore.sh`):**
   - When running `"${ALEMBIC_BIN}" current` against the restored ephemeral DB, explicitly pass `MIGRATION_DATABASE_URL="${EPHEMERAL_SA_URL}" DATABASE_URL="${EPHEMERAL_SA_URL}"` so an ambient `MIGRATION_DATABASE_URL` in the operator/CI shell cannot hijack the restore check.
3. **CI Pipeline Alignment (`.github/workflows/ci.yml`):**
   - Replace the inline Python heredoc in `Provision Non-Owner PostgreSQL Role for RLS Verification` with `scripts/provision_rls_app_user.py --role app_user --allow-weak-password` followed by `--verify-only --app-url "$RLS_APP_DATABASE_URL"`.
   - Add a CI check running `DATABASE_URL="$RLS_APP_DATABASE_URL" MIGRATION_DATABASE_URL="$MIGRATION_DATABASE_URL" alembic check` to verify end-to-end on real PostgreSQL 16 that Alembic uses `MIGRATION_DATABASE_URL` even when `DATABASE_URL` is `app_user`.
4. **DR Backup Workflow Role Safety (`.github/workflows/dr-backup.yml`):**
   - Accept `MIGRATION_DATABASE_URL: ${{ secrets.MIGRATION_DATABASE_URL }}` alongside `DATABASE_URL: ${{ secrets.DATABASE_URL }}` and resolve `BACKUP_DATABASE_URL="${MIGRATION_DATABASE_URL:-${DATABASE_URL:-}}"` so `pg_dump` uses the direct `neondb_owner` role even after runtime `DATABASE_URL` moves to `app_user` (without breaking existing deployments that only define `secrets.DATABASE_URL`).

### Files
- **Create:** `scripts/provision_rls_app_user.py`
- **Modify:** `scripts/verify_dr_restore.sh`
- **Modify:** `.github/workflows/ci.yml`
- **Modify:** `.github/workflows/dr-backup.yml`
- **Modify:** `backend/tests/test_rls_postgres.py`
- **Modify:** `backend/tests/core/test_phase6_ops_and_dr.py`
- **Modify:** `backend/tests/core/test_rls_role_separation.py`

### Edge Cases
- **Re-running provisioning after new migrations or password rotation**: script must be idempotent (`CREATE ROLE` vs `ALTER ROLE`), re-strip any accidentally granted `BYPASSRLS`/`SUPERUSER`, and re-apply grants cleanly.
- **Passwords containing quotes, backslashes, `%`, `$`, or `@`**: `psycopg.sql.Literal` prevents SQL injection and quoting corruption; URL normalization preserves percent-encoded credentials.
- **Running `provision_rls_app_user.py` before `030`/`031` migrations have been applied**: verification step clearly reports missing RLS enforcement or missing helper functions and exits non-zero rather than silently succeeding.
- **Running `provision_rls_app_user.py` as `app_user` (non-owner) by mistake**: preflight check fails immediately with an actionable message requiring the direct owner `MIGRATION_DATABASE_URL`.
- **Ambient `MIGRATION_DATABASE_URL` set during `scripts/verify_dr_restore.sh`**: without explicit override, `alembic current` would query the live production DB instead of `dr_verify_*`; explicitly setting `MIGRATION_DATABASE_URL="${EPHEMERAL_SA_URL}"` eliminates this hazard.
- **`pg_dump` under `app_user` with `FORCE ROW LEVEL SECURITY`**: PostgreSQL `pg_dump` sets `row_security = off` and fails with `ERROR: query would be affected by row-level security policy`; preferring `MIGRATION_DATABASE_URL` in `dr-backup.yml` avoids broken backups.
- **Connection cleanup on failure**: `provision_rls_app_user.py` uses context-managed connections (`with psycopg.connect(...)`) so connections always close on exception.

### Planned Test Cases & Methods
| Test Case | Description | Method |
| --- | --- | --- |
| `test_provision_script_role_validation_and_reserved_names` | Verifies valid role names pass, invalid SQL-injection strings fail, and reserved admin names (`postgres`, `neondb_owner`, `neon_superuser`) are rejected. | `unit` |
| `test_provision_script_password_policy_and_url_normalization` | Verifies empty/short (`< 16` char) passwords are rejected by default, `--allow-weak-password` permits CI passwords, and `postgresql+psycopg://` normalizes to `postgresql://`. | `unit` |
| `test_provision_script_generates_idempotent_least_privilege_sql` | Runs provisioning logic against a fake/mock `psycopg` connection recording executed SQL statements; verifies `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, `REVOKE CREATE ON SCHEMA public`, `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.alembic_version`, `GRANT USAGE, SELECT ON ALL SEQUENCES`, `ALTER DEFAULT PRIVILEGES`, and zero password leakage in stdout/stderr. | `mock` |
| `test_provision_script_verify_only_detects_misconfigurations` | Mocks verification queries for (a) `rolbypassrls=True`, (b) missing `FORCE RLS` on a tenant table, (c) `PUBLIC` having `EXECUTE` on helper function, and (d) `app_user` having `DELETE` on `alembic_version`; verifies each fails cleanly with diagnostic output. | `mock` |
| `test_verify_dr_restore_isolates_ambient_migration_database_url` | Extends `test_verify_dr_restore_script_dry_check` with an ambient `MIGRATION_DATABASE_URL=postgresql://wrong-prod-host/prod` in env and asserts the stub `alembic` receives `MIGRATION_DATABASE_URL=postgresql+psycopg://.../dr_verify_*`. | `integration` |
| `test_ci_and_dr_workflows_support_role_separation` | Extends `test_ci_and_dr_workflow_yaml_validation` to verify `ci.yml` invokes `scripts/provision_rls_app_user.py` and tests `MIGRATION_DATABASE_URL` precedence, and `dr-backup.yml` supports `MIGRATION_DATABASE_URL` fallback cleanly while keeping existing assertions green. | `unit` |
| `test_postgres_rls_role_separation_e2e` | Extends `backend/tests/test_rls_postgres.py` (runs on real PostgreSQL 16 in CI): verifies `verify_runtime_rls_role(app_engine)` passes, `verify_runtime_rls_role(admin_engine)` raises `RuntimeError`, `app_user` cannot write to `alembic_version`, `alembic check` passes with `DATABASE_URL=app_user` + `MIGRATION_DATABASE_URL=admin`, and `provision_rls_app_user.py --verify-only` exits `0`. | `e2e` |

---

## Phase 4: Production Cutover Runbook, Deployment Documentation & Final Verification

### Goal & Architectural Choices
Update production operational documentation so operators have an unambiguous, copy-paste-safe runbook for executing the Neon `app_user` cutover, running out-of-band migrations via `MIGRATION_DATABASE_URL`, and keeping Railway, GitHub Actions, and DR backups aligned—followed by full repository verification.

1. **Production Cutover & DR Runbook (`docs/production/dr_and_cutover_runbook.md`):**
   - Expand Section 2 (Neon `-pooler` Cutover) with a dedicated **Neon RLS Role Separation (`app_user` vs. `neondb_owner`)** procedure:
     1. Run out-of-band migrations first using direct `neondb_owner` (`MIGRATION_DATABASE_URL="..." alembic upgrade head`).
     2. Provision `app_user` (`NOBYPASSRLS`) via `scripts/provision_rls_app_user.py` (and include the equivalent raw SQL reference for Neon SQL Editor).
     3. Verify via `scripts/provision_rls_app_user.py --verify-only --app-url "<app_user-pooler-url>"`.
     4. Update Railway `backend` variables: `DATABASE_URL` -> `app_user` via `-pooler`, `RUN_MIGRATIONS_ON_STARTUP="false"`, and explicitly do **not** attach `neondb_owner` (`MIGRATION_DATABASE_URL`) to the runtime Railway container.
     5. Document the emergency staged-rollout flag (`ALLOW_BYPASSRLS_RUNTIME_ROLE`) and mandate unsetting it immediately after `app_user` cutover.
     6. Document the ongoing release migration workflow (run `MIGRATION_DATABASE_URL="<direct-neondb_owner>" alembic upgrade head` out-of-band before deploying new Railway replicas) and GitHub Actions DR secret (`MIGRATION_DATABASE_URL` using direct `neondb_owner`, never `app_user`).
2. **Deployment Guide & Audit Log (`docs/production/deployment.md`, `docs/production/pre_prod_audit_and_hardening.md`):**
   - Update `docs/production/deployment.md` env-var tables and operational commands to replace `neondb_owner` runtime examples with `app_user` (`-pooler`), add `RUN_MIGRATIONS_ON_STARTUP=false`, and show `MIGRATION_DATABASE_URL="<direct-neondb_owner>" python3 -m alembic upgrade head`.
   - Add a P0-3 update note in `docs/production/pre_prod_audit_and_hardening.md` documenting that `backend/Dockerfile` now defaults `RUN_MIGRATIONS_ON_STARTUP=false`.
3. **Documentation Regression Markers & Full Verification:**
   - Extend `test_dr_and_cutover_runbook_completeness()` in `backend/tests/core/test_phase6_ops_and_dr.py` to assert the runbook retains `MIGRATION_DATABASE_URL`, `app_user`, `NOBYPASSRLS`, `provision_rls_app_user.py`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE`.
   - Run full verification commands: backend `pytest`, `ruff`, frontend `npm test`, `npx tsc --noEmit`, `npm run lint`.

### Files
- **Modify:** `docs/production/dr_and_cutover_runbook.md`
- **Modify:** `docs/production/deployment.md`
- **Modify:** `docs/production/pre_prod_audit_and_hardening.md`
- **Modify:** `backend/tests/core/test_phase6_ops_and_dr.py`

### Edge Cases
- **Stale doc drift**: `docs/production/deployment.md` currently shows `neondb_owner` as a generic example and `DATABASE_URL="<neon-db-url>" python3 -m alembic upgrade head`; leaving contradictory examples risks an operator pasting `neondb_owner` back into Railway `DATABASE_URL`.
- **Preserving existing runbook test markers**: `test_dr_and_cutover_runbook_completeness()` checks 21 required markers and 3 forbidden stale markers; edits must preserve all existing required markers.

### Planned Test Cases & Methods
| Test Case | Description | Method |
| --- | --- | --- |
| `test_dr_and_cutover_runbook_completeness` | Verifies `docs/production/dr_and_cutover_runbook.md` includes all prior markers plus `MIGRATION_DATABASE_URL`, `app_user`, `NOBYPASSRLS`, `provision_rls_app_user.py`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE`. | `unit` |
| `test_deployment_docs_reflect_role_separation` | Verifies `docs/production/deployment.md` documents `app_user` for runtime `DATABASE_URL`, `RUN_MIGRATIONS_ON_STARTUP=false`, and `MIGRATION_DATABASE_URL` for out-of-band migrations. | `unit` |
| Full backend + frontend verification suite | Runs `ALLOW_MOCK_AUTH=true <venv>/pytest backend/tests`, `ruff check backend/`, `npm test`, `npx tsc --noEmit`, `npm run lint` to confirm zero regressions across the entire repository. | `integration` |
