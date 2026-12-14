# P0-3. Startup Migration vs. Neon RLS Role Sep...

Approved plan: `docs/features/p0-3-startup-migration-vs-neon-rls-r/00_execution_plan.md`


## Phase 1: Alembic `MIGRATION_DATABASE_URL` Support & Runtime RLS Role Validation

- **`backend/app/core/db_roles.py`**:
  - `resolve_migration_database_url(configured_url=None, env=None, settings_obj=None) -> str`: 5-tier precedence (`configured_url` > `env["MIGRATION_DATABASE_URL"]` > `env["DATABASE_URL"]` > `settings.MIGRATION_DATABASE_URL` > `settings.DATABASE_URL`), whitespace-trimmed with blank fallback.
  - `escape_alembic_config_url(url: str) -> str`: escapes `%` -> `%%` for Alembic `Config.set_main_option()`.
  - `is_neon_pooler_url(url: Optional[str]) -> bool`: returns `True` when parsed URL host contains `-pooler.`.
  - `extract_db_username(url: Optional[str]) -> Optional[str]`: safely extracts decoded username via `make_url`.
  - `validate_postgres_url(url: Optional[str], *, field_name: str) -> str`: parses URL via `make_url`, rejects SQLite (case-insensitive) and non-PostgreSQL or malformed schemes (`parsed.get_backend_name().lower() not in {"postgresql", "postgres"}`) plus empty host/database, and returns the trimmed URL.
  - `verify_runtime_rls_role(engine: Engine, *, allow_bypass: bool = False) -> Optional[dict[str, Any]]`: no-op (`None`) on non-PostgreSQL; on PostgreSQL verifies `NOT (rolsuper OR rolbypassrls)` via `pg_roles` (`RuntimeError` fail-closed if `allow_bypass=False`, `CRITICAL` `runtime_db_role_bypasses_rls` log if `allow_bypass=True`).
- **`backend/app/core/config.py` (`Settings`)**:
  - Added `MIGRATION_DATABASE_URL: Optional[str] = None`, `RUN_MIGRATIONS_ON_STARTUP: bool = False`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE: bool = False`.
  - Normalizes `ENVIRONMENT` with `.strip().lower()` consistently across `is_cookie_secure` and `validate_production_settings()`; in `production`/`staging`, validates both `DATABASE_URL` and `MIGRATION_DATABASE_URL` (if set) symmetrically via `validate_postgres_url()`, and when `RUN_MIGRATIONS_ON_STARTUP=True`, requires non-empty `MIGRATION_DATABASE_URL` with a distinct DB username from `DATABASE_URL`.
- **`backend/alembic/env.py`**:
  - Resolves DB URL via `resolve_migration_database_url()` + `escape_alembic_config_url()`, warns on PostgreSQL `-pooler.` hosts, and wraps SQLSTATE `42501` (`InsufficientPrivilege`) on `alembic_version` DDL into an actionable `RuntimeError` pointing to `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP=false`.
- **`backend/app/main.py` (`lifespan`)**:
  - Enforces `verify_runtime_rls_role(engine, allow_bypass=settings.ALLOW_BYPASSRLS_RUNTIME_ROLE)` at startup when `ENVIRONMENT` (trimmed lowercase) is `"production"` or `"staging"`.
- **Tests (`backend/tests/core/test_rls_role_separation.py`)**: 15 passing test cases (unit, mock, subprocess integration) — Phase 2 should append its container entrypoint/Dockerfile/compose tests to this file.

## Phase 2: Fail-Safe Container Entrypoint, Dockerfile Default & Local Compose Alignment

- **`backend/entrypoint.sh`** (`0755`, POSIX `#!/usr/bin/env sh`, `set -eu`):
  - Normalizes `RUN_MIGRATIONS_ON_STARTUP` (default `false`; blank/whitespace defaults to `false`; case-insensitive `"true"`/`"false"` only — any other value exits `1` on stderr).
  - When `true`, normalizes `ENVIRONMENT` (default `development`): in `production`/`staging`, requires non-empty/non-whitespace `MIGRATION_DATABASE_URL` or exits `1` with actionable stderr before invoking `alembic`.
  - Runs `alembic upgrade head` when opted in (aborting before server launch on failure), normalizes blank/whitespace `PORT`/`UVICORN_WORKERS` to `8000`/`1`, then `exec uvicorn app.main:app --host 0.0.0.0 --port "${port_val}" --workers "${workers_val}" --proxy-headers --forwarded-allow-ips='*'`.
- **`backend/Dockerfile`**:
  - Sets `chmod 755 /app/entrypoint.sh` prior to `USER appuser` and replaces the legacy `RUN_MIGRATIONS_ON_STARTUP:-true` shell command with `CMD ["/app/entrypoint.sh"]`, preserving `EXPOSE 8000` and `/api/v1/health/database` `HEALTHCHECK`.
- **`docker-compose.yml` & `backend/.env.example`**:
  - `docker-compose.yml` (`services.backend.environment`) explicitly sets `RUN_MIGRATIONS_ON_STARTUP: "${RUN_MIGRATIONS_ON_STARTUP:-true}"` for local development parity.
  - `backend/.env.example` documents `MIGRATION_DATABASE_URL` (direct `neondb_owner`), `DATABASE_URL` (`app_user` via `-pooler`), `RUN_MIGRATIONS_ON_STARTUP=false`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE=false`.
- **Tests (`backend/tests/core/test_rls_role_separation.py`)**: Added 8 Phase 2 test functions (36 parametrized cases; 51 total in file) — Phase 3 should append its provisioning/CI/DR tests as specified in the plan.

## Phase 3: Idempotent Neon `app_user` Provisioning Script, CI & DR Workflow Hardening

- **`scripts/provision_rls_app_user.py`** (`0755`, standalone stdlib + `psycopg.sql`):
  - CLI flags: `--migration-url` (default env `MIGRATION_DATABASE_URL`), `--role` (default `app_user`), `--password` (or env `APP_USER_PASSWORD`, never echoed), `--verify-only`, `--app-url` (optional live fail-closed RLS probe), `--allow-weak-password` (for local/CI `< 16` char passwords).
  - Enforces role identifier regex `^[a-z_][a-z0-9_]{0,62}$`, blocks reserved admin/system roles (`postgres`, `neondb_owner`, `neon_superuser`, `rdsadmin`, `cloudsqlsuperuser`, `pg_*`), normalizes `postgresql+<driver>://` / `postgres://` to `postgresql://`, and warns on `-pooler.` `--migration-url`.
  - Executes preflight (`rolsuper OR rolbypassrls` and `rolsuper OR rolcreaterole`), idempotent `CREATE ROLE`/`ALTER ROLE` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`), `CONNECT`/`USAGE`/DML/sequence/default-privilege grants, `alembic_version` write-revoke (`INSERT, UPDATE, DELETE, TRUNCATE`), and `SECURITY DEFINER` helper `EXECUTE` lockdown (`REVOKE ALL ... FROM PUBLIC`, `GRANT EXECUTE ... TO <role>`), followed by full attribute, `FORCE RLS`, helper, and `--app-url` verification (capturing pre-migration / `psycopg.Error` `--app-url` probe failures without suppressing `verify_rls_setup` diagnostics).
- **`scripts/verify_dr_restore.sh`**:
  - Explicitly sets `MIGRATION_DATABASE_URL="${EPHEMERAL_SA_URL}" DATABASE_URL="${EPHEMERAL_SA_URL}"` when invoking `alembic current` against the restored ephemeral DB.
- **`.github/workflows/ci.yml` & `.github/workflows/dr-backup.yml`**:
  - `ci.yml` provisions and verifies `app_user` using `scripts/provision_rls_app_user.py` and runs `DATABASE_URL="$RLS_APP_DATABASE_URL" MIGRATION_DATABASE_URL="$MIGRATION_DATABASE_URL" alembic check` on PostgreSQL 16.
  - `dr-backup.yml` (`check-secrets` and `dump-db`) accepts `secrets.MIGRATION_DATABASE_URL` alongside `secrets.DATABASE_URL` and resolves `BACKUP_DATABASE_URL="${MIGRATION_DATABASE_URL:-${DATABASE_URL:-}}"` (treating whitespace-only `MIGRATION_DATABASE_URL` as unset).
- **Tests**: Added 4 tests in `backend/tests/core/test_rls_role_separation.py`, 2 tests in `backend/tests/core/test_phase6_ops_and_dr.py`, and `test_postgres_rls_role_separation_e2e` in `backend/tests/test_rls_postgres.py` (Phase 4 docs/runbooks can reference `scripts/provision_rls_app_user.py` CLI flags and `dr-backup.yml` `MIGRATION_DATABASE_URL` secret contract directly).

## Phase 4: Production Cutover Runbook, Deployment Documentation & Final Verification

- **`docs/production/dr_and_cutover_runbook.md`**:
  - Section 2.1 documents the ordered Neon RLS cutover: (1) out-of-band `MIGRATION_DATABASE_URL` (`neondb_owner` direct) `alembic upgrade head`, (2) `scripts/provision_rls_app_user.py --role app_user` + equivalent Neon SQL Editor SQL reference, (3) `--verify-only --app-url` live `-pooler` check, (4) Railway `DATABASE_URL` -> `app_user` `-pooler` & `RUN_MIGRATIONS_ON_STARTUP="false"` (without `MIGRATION_DATABASE_URL`), (5) temporary `ALLOW_BYPASSRLS_RUNTIME_ROLE` staged-rollout guidance, and (6) ongoing release migration workflow.
  - Sections 2.2, 5.1, 8.1, and 8.2 align PITR checks, pre-deploy migrations, `.github/workflows/dr-backup.yml` secrets (`MIGRATION_DATABASE_URL` preferred over `DATABASE_URL`), and post-restore `app_user` provisioning.
- **`docs/production/deployment.md` & `docs/production/pre_prod_audit_and_hardening.md`**:
  - `deployment.md` replaces runtime `neondb_owner` / `DATABASE_URL="<neon-db-url>"` examples with `app_user` (`NOBYPASSRLS`) via `-pooler`, documents `RUN_MIGRATIONS_ON_STARTUP=false` and `ALLOW_BYPASSRLS_RUNTIME_ROLE=false` in the Railway table, and updates CLI commands to `MIGRATION_DATABASE_URL="..." python3 -m alembic upgrade head`.
  - `pre_prod_audit_and_hardening.md` adds Section 2.7 (`P0-3 Update`) and updates Section 2.1 & Section 4 to reflect `backend/entrypoint.sh` defaulting `RUN_MIGRATIONS_ON_STARTUP=false` and role-separated runtime/migration env vars.
- **Tests & Verification**:
  - `backend/tests/core/test_phase6_ops_and_dr.py`: Extended `test_dr_and_cutover_runbook_completeness()` with P0-3 markers + `\bDIRECT_DATABASE_URL\b` absence guard and added `test_deployment_docs_reflect_role_separation()`.
  - Full repository verification passed: `pytest backend/tests` (`541 passed, 3 skipped`), `ruff check backend/ scripts/provision_rls_app_user.py` (`All checks passed!`), `npm test`, `npx tsc --noEmit`, and `npm run lint` (`No ESLint warnings or errors`).
