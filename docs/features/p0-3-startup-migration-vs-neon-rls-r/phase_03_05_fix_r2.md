# Phase 3 QA Fix Log (Round 2)

**Feature Slug:** `p0-3-startup-migration-vs-neon-rls-r`  
**Phase:** 3 — Idempotent Neon `app_user` Provisioning Script, CI & DR Workflow Hardening  
**Date:** 2026-12-14

---

## Finding Addressed

### `[LOW]` P3-QA-003 — `test_postgres_rls_role_separation_e2e` skipped on local macOS host (`RLS_APP_DATABASE_URL` unset)
- **Root Cause / Environment Verification:**
  - Inspected the local macOS host environment: `postgres`, `initdb`, `pg_ctl`, `psql`, and `docker` are not installed, `/opt/homebrew/opt/postgresql*`, `/usr/local/opt/postgresql*`, and `/Applications/Postgres.app*` are absent, and no PostgreSQL service is listening on port `5432`.
  - Because `backend/tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e` tests real PostgreSQL 16 catalog privileges (`pg_roles`, `public.alembic_version` write denial, `alembic check` with `DATABASE_URL=app_user` + `MIGRATION_DATABASE_URL=admin`, and live `scripts/provision_rls_app_user.py --verify-only`), it cannot and must not be mocked to pass without a live PostgreSQL 16 server.
- **Disposition & Existing Mitigations:**
  - Status remains **`[DEFERRED]`** to CI, matching Phase 2's Docker CLI deferral and the existing `test_postgres_rls_fail_closed_and_cross_tenant_isolation` skip gate in `backend/tests/test_rls_postgres.py`.
  - `.github/workflows/ci.yml` runs a `postgres:16-alpine` service, applies `alembic upgrade head`, provisions and verifies `app_user` via `scripts/provision_rls_app_user.py`, verifies `DATABASE_URL="$RLS_APP_DATABASE_URL" MIGRATION_DATABASE_URL="$MIGRATION_DATABASE_URL" alembic check`, and runs `pytest tests/` with `RLS_APP_DATABASE_URL` and `TEST_DATABASE_URL` configured.
  - Already documented in `docs/features/p0-3-startup-migration-vs-neon-rls-r/issues.md`.
- **Code / Contract Changes:** None required (`p0-3-startup-migration-vs-neon-rls-r_summary.md` contracts unchanged).

---

## Verification Results

| Command | Result | Notes |
| --- | --- | --- |
| `which postgres initdb pg_ctl psql docker; lsof -i :5432` | **not present** | Confirmed no local PostgreSQL 16 binary, Docker daemon, or `:5432` listener exists on host. |
| `../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py` | **PASSED** | 0 errors. |
| `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py -v` | **61 passed, 2 skipped** | `test_postgres_rls_fail_closed_and_cross_tenant_isolation` and `test_postgres_rls_role_separation_e2e` skipped locally due to unset `RLS_APP_DATABASE_URL`. |

---

## Run Telemetry & Verification (`p3_fix_r2`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `355847a5-4aa5-467c-bdf7-8c5d30901f00`
- **Status:** `success`
- **Duration:** `72.68s`
- **Tokens:** input=219254, output=57025, thinking=23410, cache_read=5156189

### Tool Call Timeline

1. `run_command` (0.55s) — `ls -d /opt/homebrew/opt/postgresql* /usr/local/opt/postgresql* /Applications/Postgres.app* 2>/dev/null || true; which postgres initdb pg_ctl psql docker 2>/dev/null || true; lsof -i :5432 2>/dev/null || true`
2. `run_command` (0.23s) — `ls -la docs/features/p0-3-startup-migration-vs-neon-rls-r/`
3. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_04_qa_r2.md`
4. `read_file` (0.21s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/.github/workflows/ci.yml`
5. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/test_rls_postgres.py`
6. `update_steps` (0.87s) — ``
7. `run_command` (20.59s) — `../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py && ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_an...`
8. `update_steps` (3.47s) — ``
9. `write_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_05_fix_r2.md`
10. `update_steps` (0.33s) — ``

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.028 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.028 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 0.964 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_syntax_and_permissions` | Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[None]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.275 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.209 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[   ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.566 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[false]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.612 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[FALSE]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.644 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[  False  ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.566 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[true]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.396 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[TRUE]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.39 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[  True  ]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.351 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  - Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[production]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.389 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[staging]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.379 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[maybe]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[1]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[0]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[on]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[off]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[yes]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[no]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[enabled]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[true\nfalse]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[tru]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback` | Verify exec replaces wrapper shell PID with uvicorn PID and blank PORT/UVICORN_WORKERS fall back cleanly. | `pytest` | `passed` | 0.595 | - |
| `tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` | Verify Dockerfile, .dockerignore, docker-compose.yml, CI build, and .env.example align with P0-3. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_role_validation_and_reserved_names` | Validate safe PostgreSQL role identifier rules and rejection of reserved admin/injection names. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_password_policy_and_url_normalization` | Validate password length policy, --allow-weak-password, and libpq URL normalization. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_generates_idempotent_least_privilege_sql` | Verify provisioning emits idempotent least-privilege SQL and never leaks passwords. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_verify_only_detects_misconfigurations` | Verify --verify-only catches BYPASSRLS, missing FORCE RLS, PUBLIC EXECUTE, and alembic_version write grants. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflows_support_role_separation` | Verify CI provisions app_user via script & checks MIGRATION_DATABASE_URL, and DR backup prefers MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.03 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 4.922 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_isolates_ambient_migration_database_url` | Ensure verify_dr_restore.sh overrides ambient MIGRATION_DATABASE_URL when running alembic current. | `pytest` | `passed` | 1.804 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 4.681 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation` |  | `pytest` | `skipped` | 0.001 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e` | Verify role separation end-to-end on PostgreSQL 16 (runtime guard, alembic_version, alembic check, verify-only). | `pytest` | `skipped` | 0.0 | - |

### Git Diff Stat

```text
.github/workflows/ci.yml                           |  31 +-
 .github/workflows/dr-backup.yml                    |  19 +-
 backend/tests/core/test_phase6_ops_and_dr.py       | 116 +++++
 backend/tests/core/test_rls_role_separation.py     | 486 +++++++++++++++++++++
 backend/tests/test_rls_postgres.py                 |  69 +++
 .../p0-3-startup-migration-vs-neon-rls-r/issues.md |   1 +
 ...p0-3-startup-migration-vs-neon-rls-r_summary.md |  13 +
 .../testing.md                                     |  33 ++
 scripts/verify_dr_restore.sh                       |   2 +-
 9 files changed, 745 insertions(+), 25 deletions(-)
```
