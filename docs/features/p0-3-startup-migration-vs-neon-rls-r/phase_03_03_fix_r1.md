# Phase 3 QA Fix Log (Round 1)

**Feature Slug:** `p0-3-startup-migration-vs-neon-rls-r`  
**Phase:** 3 — Idempotent Neon `app_user` Provisioning Script, CI & DR Workflow Hardening  
**Date:** 2026-12-14

---

## Findings Addressed

### 1. `[LOW]` P3-QA-001 — Pre-migration `--verify-only --app-url` masked `verify_rls_setup` diagnostics
- **Root Cause:** `verify_app_connection()` in `scripts/provision_rls_app_user.py` executed `SELECT COUNT(*) FROM public.appointments` unconditionally. When run with `--verify-only --app-url` against a database before Alembic migrations (`030`/`031`) were applied (or when `app_user` lacked `SELECT`), `psycopg` raised `psycopg.Error` (`UndefinedTable` / `InsufficientPrivilege`) directly into `main()`'s `except` handler, aborting before the previously accumulated `verify_rls_setup` diagnostics were printed.
- **Code Changes (`scripts/provision_rls_app_user.py`):**
  - Updated `verify_app_connection()` to check `SELECT to_regclass('public.appointments') IS NOT NULL` first and wrap the live `appointments` probe in `try ... except psycopg.Error`, appending clear diagnostic messages to `errors` instead of aborting.
  - Updated `main()` to isolate `--app-url` connection/probe `psycopg.Error` exceptions into `errors` and ensure any accumulated `errors` from `verify_rls_setup` are printed to stderr even if an unexpected exception occurs later.
- **Testing Method & Outcome:** `mock` — Added assertions in `backend/tests/core/test_rls_role_separation.py::test_provision_script_verify_only_detects_misconfigurations` covering both pre-migration `public.appointments` absence (`to_regclass` false) and `psycopg.errors.InsufficientPrivilege` during `SELECT COUNT(*)`. **PASSED**.

### 2. `[LOW]` P3-QA-002 — Missing explicit unit/mock coverage for self-provisioning, missing role, and `--app-url` wrong-user mismatch
- **Root Cause:** `provision_app_user`, `verify_rls_setup`, and `verify_app_connection` implemented guards for `current_user == role`, `role_row is None` (`role_exists` guard preventing `UndefinedObject` in privilege checks), and `actual_user != role`, but those branches were only verified by code inspection.
- **Code Changes (`backend/tests/core/test_rls_role_separation.py`):**
  - Added self-provisioning refusal test (`current_user == "custom_runtime"` with `rolbypassrls=True, rolcreaterole=True` -> fails with `"Refusing to provision target role 'custom_runtime'"`) in `test_provision_script_generates_idempotent_least_privilege_sql`.
  - Added missing role test (`SELECT rolcanlogin, rolsuper ...` returning `[]` -> reports `"Role 'app_user' does not exist."` and asserts zero `has_function_privilege` / `has_table_privilege` calls) and `--app-url` wrong-user mismatch test (`current_user == "postgres"` -> reports `"--app-url connected as 'postgres' instead of expected role 'app_user'."`) in `test_provision_script_verify_only_detects_misconfigurations`.
- **Testing Method & Outcome:** `mock` — Verified in `backend/tests/core/test_rls_role_separation.py`. **PASSED**.

### 3. `[LOW]` P3-QA-003 — `test_postgres_rls_role_separation_e2e` skipped on local macOS host
- **Disposition:** `[DEFERRED]` to CI (`postgres:16-alpine` service in `.github/workflows/ci.yml`), matching the existing `test_postgres_rls_fail_closed_and_cross_tenant_isolation` skip gate when `RLS_APP_DATABASE_URL` is not configured locally. Recorded in `docs/features/p0-3-startup-migration-vs-neon-rls-r/issues.md`.

---

## Verification Summary (Post-Fix)

| Command | Result | Notes |
| --- | --- | --- |
| `../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py` | **PASSED** | 0 errors. |
| `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py -v` | **61 passed, 2 skipped** | All unit, mock, and integration checks passed; 2 PG-only e2e tests in `test_rls_postgres.py` skipped locally (`RLS_APP_DATABASE_URL` unset). |

---

## Run Telemetry & Verification (`p3_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `355847a5-4aa5-467c-bdf7-8c5d30901f00`
- **Status:** `success`
- **Duration:** `90.16s`
- **Tokens:** input=188474, output=52951, thinking=21668, cache_read=3623045

### Tool Call Timeline

1. `read_file` (0.75s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/scripts/provision_rls_app_user.py`
2. `read_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
3. `update_steps` (0.22s) — ``
4. `edit_file` (7.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/scripts/provision_rls_app_user.py`
5. `edit_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
6. `edit_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
7. `update_steps` (0.82s) — ``
8. `run_command` (20.83s) — `../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py && ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_an...`
9. `update_steps` (7.32s) — ``
10. `write_file` (2.99s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_03_fix_r1.md`
11. `edit_file` (1.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md`
12. `edit_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/issues.md`
13. `update_steps` (0.44s) — ``
14. `run_command` (0.42s) — `git status -s`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 0.824 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_syntax_and_permissions` | Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[None]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.619 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.192 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[   ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.198 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[false]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.224 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[FALSE]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.2 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[  False  ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.201 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[true]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.679 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[TRUE]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.754 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[  True  ]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.638 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.025 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  - Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[production]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.402 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[staging]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.336 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[maybe]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[1]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[0]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[on]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[off]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[yes]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[no]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[enabled]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[true\nfalse]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[tru]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback` | Verify exec replaces wrapper shell PID with uvicorn PID and blank PORT/UVICORN_WORKERS fall back cleanly. | `pytest` | `passed` | 0.849 | - |
| `tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` | Verify Dockerfile, .dockerignore, docker-compose.yml, CI build, and .env.example align with P0-3. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_role_validation_and_reserved_names` | Validate safe PostgreSQL role identifier rules and rejection of reserved admin/injection names. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_password_policy_and_url_normalization` | Validate password length policy, --allow-weak-password, and libpq URL normalization. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_generates_idempotent_least_privilege_sql` | Verify provisioning emits idempotent least-privilege SQL and never leaks passwords. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_provision_script_verify_only_detects_misconfigurations` | Verify --verify-only catches BYPASSRLS, missing FORCE RLS, PUBLIC EXECUTE, and alembic_version write grants. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflows_support_role_separation` | Verify CI provisions app_user via script & checks MIGRATION_DATABASE_URL, and DR backup prefers MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 4.401 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_isolates_ambient_migration_database_url` | Ensure verify_dr_restore.sh overrides ambient MIGRATION_DATABASE_URL when running alembic current. | `pytest` | `passed` | 1.916 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 5.218 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation` |  | `pytest` | `skipped` | 0.002 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e` | Verify role separation end-to-end on PostgreSQL 16 (runtime guard, alembic_version, alembic check, verify-only). | `pytest` | `skipped` | 0.001 | - |

### Git Diff Stat

```text
.github/workflows/ci.yml                           |  31 +-
 .github/workflows/dr-backup.yml                    |  19 +-
 backend/tests/core/test_phase6_ops_and_dr.py       | 116 +++++
 backend/tests/core/test_rls_role_separation.py     | 486 +++++++++++++++++++++
 backend/tests/test_rls_postgres.py                 |  69 +++
 .../p0-3-startup-migration-vs-neon-rls-r/issues.md |   1 +
 ...p0-3-startup-migration-vs-neon-rls-r_summary.md |  13 +
 .../testing.md                                     |  18 +
 scripts/verify_dr_restore.sh                       |   2 +-
 9 files changed, 730 insertions(+), 25 deletions(-)
```
