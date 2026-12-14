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
