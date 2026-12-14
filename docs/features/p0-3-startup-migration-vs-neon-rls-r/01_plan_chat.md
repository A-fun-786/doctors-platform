# P0-3 Exploration & Planning Log

**Feature Title:** P0-3. Startup Migration vs. Neon RLS Role Separation Conflict  
**Feature Slug:** `p0-3-startup-migration-vs-neon-rls-r`  
**Role:** Chat 0 (Technical Architect & Planner)

---

## 1. Codebase Exploration Summary

### Files & Symbols Inspected
1. **`backend/Dockerfile`** (lines 1–46)
   - Line 45: `CMD ["sh", "-c", "if [ \"${RUN_MIGRATIONS_ON_STARTUP:-true}\" = \"true\" ]; then alembic upgrade head; fi && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers ${UVICORN_WORKERS:-1} --proxy-headers --forwarded-allow-ips=*"]`
   - Confirmed default `RUN_MIGRATIONS_ON_STARTUP=true` runs `alembic upgrade head` against runtime `DATABASE_URL` on every container boot.
   - `HEALTHCHECK` probes `/api/v1/health/database` every 30s (`timeout=4`).
2. **`backend/alembic/env.py`** (lines 1–97) & **`backend/alembic.ini`** (lines 1–39)
   - Lines 24–29: resolves `database_url` from `config.get_main_option("sqlalchemy.url") or os.environ.get("DATABASE_URL") or get_settings().DATABASE_URL` — has no `MIGRATION_DATABASE_URL` support and calls `config.set_main_option("sqlalchemy.url", database_url)` without escaping `%` (risking `configparser` interpolation crashes on percent-encoded passwords).
   - Lines 71–82: on PostgreSQL, `run_migrations_online()` unconditionally executes `CREATE TABLE IF NOT EXISTS alembic_version (...)` and `ALTER TABLE alembic_version ALTER COLUMN version_num TYPE VARCHAR(128)`, which fails with `InsufficientPrivilege` under `app_user` even before migrations begin.
   - `backend/alembic.ini` intentionally omits `sqlalchemy.url`.
3. **`backend/alembic/versions/030_enable_postgres_rls.py`** (lines 1–70)
   - Enables & `FORCE`s PostgreSQL RLS on 5 tables: `staff_members`, `appointments`, `schedules`, `idempotency_records`, `audit_events`.
   - Docstring documents the baseline `app_user` role-separation SQL (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, schema `USAGE`, DML on tables, `EXECUTE` on functions, `ALTER DEFAULT PRIVILEGES` on tables).
4. **`backend/alembic/versions/031_rls_cross_tenant_helpers.py`** (lines 1–130)
   - Lines 36–61: explicitly raises a PL/pgSQL exception if `staff_members` has `FORCE ROW LEVEL SECURITY` and `current_user` lacks `rolsuper OR rolbypassrls`.
   - Creates `SECURITY DEFINER` helpers `public.rls_staff_login_email_exists(TEXT, UUID)` and `public.rls_conflicting_staff_usernames(UUID, TEXT)`, revokes `PUBLIC` execute, and grants `EXECUTE` to `app_user` only if `app_user` already exists at migration time.
5. **`backend/app/core/config.py`** (lines 25–65, 218–364)
   - `Settings.validate_production_settings()` validates production/staging invariants (`DATABASE_URL`, `REDIS_URL`, `PROXY_SHARED_SECRET`, `COOKIE_DOMAIN`, etc.) but currently has no `MIGRATION_DATABASE_URL`, `RUN_MIGRATIONS_ON_STARTUP`, or `ALLOW_BYPASSRLS_RUNTIME_ROLE` settings/guards.
6. **`backend/app/core/database.py`** (lines 1–65) & **`backend/app/main.py`** (lines 35–95)
   - `database.py` creates the SQLAlchemy `engine` from `settings.DATABASE_URL` with `pool_pre_ping=True` and exposes `set_db_tenant_context`, `staff_login_email_exists`, and `get_conflicting_staff_usernames_for_host`.
   - `main.py` `lifespan` emits warnings for missing storage/Redis/Sentry in production, prunes APK artifacts, and drains pools on shutdown — currently has no runtime PostgreSQL `NOBYPASSRLS` verification.
7. **`backend/app/api/routes/health.py`** (lines 1–45)
   - `/api/v1/health/database` runs `SELECT 1`, which works identically under `app_user`.
8. **`docker-compose.yml`** (lines 1–73) & **`backend/.env.example`** (lines 1–93)
   - `docker-compose.yml` builds `./backend/Dockerfile` with `DATABASE_URL` pointing to local `postgres` superuser and relies implicitly on the Dockerfile's `RUN_MIGRATIONS_ON_STARTUP` default.
   - `backend/.env.example` documents `DATABASE_URL` and pool settings but omits `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP`.
9. **CI, DR & Test Files**
   - `.github/workflows/ci.yml` (lines 55–130): runs `alembic upgrade head` & `alembic check` as `postgres`, then provisions `app_user` via an inline Python heredoc, then runs `pytest` with `RLS_APP_DATABASE_URL`.
   - `.github/workflows/dr-backup.yml` (lines 25–140): runs `pg_dump` using `secrets.DATABASE_URL` — discovered a critical latent risk: if `secrets.DATABASE_URL` is switched to `app_user`, `pg_dump` fails under `FORCE ROW LEVEL SECURITY` (`row_security = off`).
   - `scripts/verify_dr_restore.sh` (lines 26, 265): invokes `DATABASE_URL="${EPHEMERAL_SA_URL}" "${ALEMBIC_BIN}" current` — discovered a second latent hazard: once `alembic/env.py` prefers `MIGRATION_DATABASE_URL`, an ambient `MIGRATION_DATABASE_URL` in the shell would hijack `verify_dr_restore.sh` unless explicitly overridden.
   - `backend/tests/test_rls_postgres.py` (lines 1–65, 165–272): comprehensive PostgreSQL 16 RLS suite verifying `app_user` fail-closed isolation and `SECURITY DEFINER` helpers.
   - `backend/tests/core/test_phase6_ops_and_dr.py` (lines 1–255, 325–430): validates `ci.yml`, `dr-backup.yml`, `dr_and_cutover_runbook.md` markers, and `scripts/verify_dr_restore.sh` with stubbed binaries.
   - `backend/tests/core/test_health_and_models.py` (lines 115–200) & `backend/tests/test_migrations_populated.py` (lines 1–45, 560–580): isolated `Settings(_env_file=None, ...)` validation patterns and `%`-escaping test for Alembic URLs.
10. **Production Docs**
    - `docs/production/dr_and_cutover_runbook.md` (lines 20–145): already mentions `DIRECT_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP="false"`, but lacks the Neon `app_user` provisioning/verification steps, `MIGRATION_DATABASE_URL` naming alignment, and DR backup role guidance.
    - `docs/production/deployment.md` & `docs/production/pre_prod_audit_and_hardening.md`: still reference `neondb_owner` and `RUN_MIGRATIONS_ON_STARTUP=true` as default.

---

## 2. Key Architectural Tradeoffs & Design Decisions

### Decision 1: Flip `backend/Dockerfile` default `RUN_MIGRATIONS_ON_STARTUP` to `false` (keep `true` only in `docker-compose.yml`)
- **Tradeoff:** Keeping the default `true` in `Dockerfile` and relying purely on Railway env var discipline leaves a fatal footgun: any newly provisioned staging/production Railway service using `app_user` crashes on boot, and multi-replica deploys race on `alembic upgrade head`.
- **Choice:** Change `backend/Dockerfile` to use a dedicated POSIX `backend/entrypoint.sh` defaulting `RUN_MIGRATIONS_ON_STARTUP=false`, add a fail-fast guard if `RUN_MIGRATIONS_ON_STARTUP=true` is enabled in `production`/`staging` without `MIGRATION_DATABASE_URL`, and explicitly set `RUN_MIGRATIONS_ON_STARTUP: "${RUN_MIGRATIONS_ON_STARTUP:-true}"` in `docker-compose.yml` so local Docker DX is preserved.

### Decision 2: 5-Tier URL Precedence in `backend/alembic/env.py` via `backend/app/core/db_roles.py`
- **Tradeoff:** Naively doing `os.environ.get("MIGRATION_DATABASE_URL") or get_settings().MIGRATION_DATABASE_URL or os.environ.get("DATABASE_URL")` would cause a local `.env` `MIGRATION_DATABASE_URL` to silently override an operator's explicit CLI `DATABASE_URL=<branch-db> alembic current`!
- **Choice:** Enforce strict 5-tier precedence in `resolve_migration_database_url()`:
  1. Programmatic `config.get_main_option("sqlalchemy.url")` (tests/custom ini)
  2. `os.environ.get("MIGRATION_DATABASE_URL")`
  3. `os.environ.get("DATABASE_URL")`
  4. `settings.MIGRATION_DATABASE_URL`
  5. `settings.DATABASE_URL`
- Also escape `%` -> `%%` via `escape_alembic_config_url()` so percent-encoded passwords never crash `configparser`.
- Putting these pure helpers in `backend/app/core/db_roles.py` makes them directly unit-testable without mocking Alembic's module-global `context.config`.

### Decision 3: Fail-Closed Runtime `NOBYPASSRLS` Guard in FastAPI `lifespan`
- **Tradeoff:** Without an application-level guard, an operator who forgets to switch Railway `DATABASE_URL` from `neondb_owner` to `app_user` (or rolls back to `neondb_owner`) would silently disable all PostgreSQL RLS across every tenant without a single error.
- **Choice:** Verify `SELECT current_user, r.rolsuper, r.rolbypassrls FROM pg_roles WHERE r.rolname = current_user` in `lifespan` when `ENVIRONMENT in {"production", "staging"}` and dialect is PostgreSQL. Fail closed (`RuntimeError`) by default if `rolsuper OR rolbypassrls` is true, with an explicit opt-in escape hatch `ALLOW_BYPASSRLS_RUNTIME_ROLE=true` (emitting a `CRITICAL` structured log) for controlled staged cutovers.

### Decision 4: Python `psycopg` Provisioning CLI (`scripts/provision_rls_app_user.py`) Used by Both Neon Operators and CI
- **Tradeoff:** Copy-pasting raw SQL into Neon SQL Editor risks forgetting `REVOKE INSERT/UPDATE/DELETE ON alembic_version`, sequence grants, `ALTER DEFAULT PRIVILEGES` under the exact migration role (`neondb_owner`), or `EXECUTE` grants on `031` helpers when `app_user` is created after `031`. Meanwhile, a bash/psql script requires `psql` installed locally and careful password quoting.
- **Choice:** Build an idempotent, `psycopg.sql`-parameterized Python CLI (`scripts/provision_rls_app_user.py`) with `--verify-only` and `--app-url` live fail-closed verification, and invoke it directly in `.github/workflows/ci.yml` so CI continuously tests the exact provisioning workflow used on Neon. Keep raw SQL documented in the runbook as an auditable reference.

### Decision 5: Harden DR Backup & Restore Tooling Alongside Migration Changes
- **Choice:** Proactively patch two adjacent failure modes discovered during exploration:
  - `scripts/verify_dr_restore.sh` sets `MIGRATION_DATABASE_URL="${EPHEMERAL_SA_URL}"` alongside `DATABASE_URL` before `alembic current`.
  - `.github/workflows/dr-backup.yml` prefers `secrets.MIGRATION_DATABASE_URL` (falling back to `secrets.DATABASE_URL`) so `pg_dump` uses `neondb_owner` (`BYPASSRLS`) rather than failing under `app_user`.

### Why This 4-Phase Breakdown?
1. **Phase 1 (Core Python & Alembic):** Self-contained backend config, URL resolution, and fail-closed runtime role verification — testable immediately with unit/mock/SQLite tests.
2. **Phase 2 (Container & Local Env):** Self-contained container startup contract (`entrypoint.sh`, `Dockerfile`, `docker-compose.yml`, `.env.example`) — testable via hermetic shell subprocess tests without needing PostgreSQL.
3. **Phase 3 (Provisioning CLI, CI & DR):** Operationalizes Neon `app_user` creation/verification and wires CI + DR scripts — testable via mock `psycopg` tests locally and real PostgreSQL 16 E2E tests in CI.
4. **Phase 4 (Docs & Final Verification):** Aligns production runbooks/deployment docs after all code/CLI flags are finalized, adds doc-marker assertions, and runs the full repo verification suite.

---

## 3. Execution Plan & Verification Strategy

The full phase-by-phase specification, file list, edge cases, and test matrices live in [`00_execution_plan.md`](./00_execution_plan.md).

### Verification Strategy & Commands
Note on worktree Python environment: in this git worktree, the backend virtualenv resides at `../../backend/.venv/bin/` (with fallback to `./backend/.venv/bin/` if created locally).

- **Targeted P0-3 Backend Tests (Phases 1–4):**
  ```bash
  ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/core/test_health_and_models.py -v
  ```
- **Full Backend Test Suite:**
  ```bash
  ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests
  ```
- **PostgreSQL 16 RLS E2E Suite (CI or local Postgres 16):**
  ```bash
  DATABASE_URL="postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform_ci" \
  TEST_DATABASE_URL="postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform_ci" \
  RLS_APP_DATABASE_URL="postgresql+psycopg://app_user:app_user_ci@localhost:5432/doctor_platform_ci" \
  ../../backend/.venv/bin/pytest backend/tests/test_rls_postgres.py -v
  ```
- **Backend Linting & Shell Syntax Checks:**
  ```bash
  ../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py
  sh -n backend/entrypoint.sh
  bash -n scripts/verify_dr_restore.sh
  ```
- **Frontend Regression Gate (Phase 4 final verification):**
  ```bash
  npm test && npx tsc --noEmit && npm run lint
  ```

---

## Run Telemetry & Verification (`plan_draft`)

- **Model:** `gemini-4-neon-high`
- **Conversation ID:** `48a067ca-09d3-461e-878a-192964be9235`
- **Status:** `success`
- **Duration:** `347.29s`
- **Tokens:** input=122677, output=34594, thinking=18454, cache_read=1623317

### Tool Call Timeline

1. `run_command` (0.71s) — `ls -la backend/ backend/alembic/ backend/alembic/versions/ docs/production/ .github/workflows/ 2>/dev/null || true`
2. `run_command` (0.15s) — `grep -rnE "RUN_MIGRATIONS_ON_STARTUP|MIGRATION_DATABASE_URL|app_user|neondb_owner|BYPASSRLS|rolbypassrls|rolsuper" backend/ docs/ .github/ railway* scripts/ 2>/dev/null || true`
3. `run_command` (0.85s) — `ls -la && grep -rnE "RUN_MIGRATIONS_ON_STARTUP|MIGRATION_DATABASE_URL|app_user|neondb_owner|BYPASSRLS|rolbypassrls|rolsuper" backend/ docs/ .github/ scripts/ 2>/dev/null || true`
4. `run_command` (0.40s) — `wc -l backend/Dockerfile backend/alembic/env.py backend/alembic/versions/030_enable_postgres_rls.py backend/alembic/versions/031_rls_cross_tenant_helpers.py backend/app/core/config.py backend/app/core/database.py back...`
5. `read_file` (1.76s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/Dockerfile`
6. `read_file` (1.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/alembic/env.py`
7. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/alembic/versions/030_enable_postgres_rls.py`
8. `read_file` (0.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/alembic/versions/031_rls_cross_tenant_helpers.py`
9. `run_command` (0.41s) — `grep -nE "DATABASE_URL|validate|def |class |startup|lifespan|pool|rls|RLS" backend/app/core/config.py backend/app/core/database.py backend/app/main.py`
10. `read_file` (1.43s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/core/config.py`
11. `read_file` (1.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/core/config.py`
12. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/.env.example`
13. `read_file` (0.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docker-compose.yml`
14. `read_file` (1.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/core/config.py`
15. `read_file` (1.16s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/main.py`
16. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/.github/workflows/ci.yml`
17. `read_file` (0.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_phase6_ops_and_dr.py`
18. `run_command` (0.46s) — `ls -la scripts/ && grep -nE "alembic|migration|app_user|neondb_owner|RUN_MIGRATIONS|pooler|RLS|railway" docs/production/dr_and_cutover_runbook.md docs/production/deployment.md`
19. `run_command` (0.05s) — `grep -rnE "alembic|Dockerfile|validate_production_settings|DATABASE_URL" backend/tests/`
20. `read_file` (1.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/alembic.ini`
21. `read_file` (1.26s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/test_migrations_populated.py`
22. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/production/dr_and_cutover_runbook.md`
23. `read_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/test_rls_postgres.py`
24. `run_command` (0.30s) — `grep -rnE "health/database|alembic|DATABASE_URL|MIGRATION" backend/app/api/ scripts/verify_dr_restore.sh .github/workflows/dr-backup.yml`
25. `run_command` (0.13s) — `ls backend/app/api/routes/ && grep -n "def " backend/app/api/routes/health.py 2>/dev/null || true`
26. `read_file` (0.78s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/api/routes/health.py`
27. `read_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/core/database.py`
28. `read_file` (0.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_health_and_models.py`
29. `run_command` (0.12s) — `ls -la docs/features/ 2>/dev/null || true`
30. `read_file` (0.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/test_rls_postgres.py`
31. `read_file` (0.12s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_phase6_ops_and_dr.py`
32. `read_file` (0.13s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/test_migrations_populated.py`
33. `run_command` (0.13s) — `grep -rn "RUN_MIGRATIONS_ON_STARTUP" backend/ docs/ scripts/ .github/ docker-compose.yml`
34. `run_command` (0.05s) — `grep -rn 'ENVIRONMENT.*"production"' backend/tests/`
35. `read_file` (0.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_phase6_ops_and_dr.py`
36. `run_command` (0.50s) — `grep -rn "ci\.yml" backend/tests/ scripts/`
37. `read_file` (0.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/.github/workflows/dr-backup.yml`
38. `read_file` (0.40s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_phase6_ops_and_dr.py`
39. `run_command` (0.30s) — `ls -la backend/.venv/bin/pytest backend/.venv/bin/alembic 2>/dev/null || which pytest alembic python3`
40. `run_command` (0.04s) — `ls -la "../../backend/.venv/bin/pytest" "../../backend/.venv/bin/alembic" 2>/dev/null || true`
41. `write_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/00_execution_plan.md`
42. `write_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/01_plan_chat.md`
43. `run_command` (0.18s) — `git status --short`

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```
