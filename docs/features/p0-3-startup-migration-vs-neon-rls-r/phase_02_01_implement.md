# Phase 2: Fail-Safe Container Entrypoint, Dockerfile Default & Local Compose Alignment

## Execution Plan

1. Create a POSIX-compliant `backend/entrypoint.sh` (`#!/usr/bin/env sh`, `set -eu`) that defaults `RUN_MIGRATIONS_ON_STARTUP` to `"false"`, validates boolean values strictly (`"true"` / `"false"`), blocks startup migrations in `production`/`staging` when `MIGRATION_DATABASE_URL` is unset or blank, runs `alembic upgrade head` only when opted in, and replaces the shell process via `exec uvicorn ...` so `SIGTERM` reaches Uvicorn directly.
2. Update `backend/Dockerfile` to set `chmod 755 /app/entrypoint.sh` before switching to `USER appuser` and replace the inline `CMD ["sh", "-c", ...]` (which previously defaulted `RUN_MIGRATIONS_ON_STARTUP:-true`) with `CMD ["/app/entrypoint.sh"]`, preserving the multi-stage build, `EXPOSE 8000`, and `/api/v1/health/database` `HEALTHCHECK`.
3. Update `docker-compose.yml` (`services.backend.environment`) to explicitly set `RUN_MIGRATIONS_ON_STARTUP: "${RUN_MIGRATIONS_ON_STARTUP:-true}"` so local Docker Compose continues auto-migrating against the local `postgres` superuser container.
4. Update `backend/.env.example` to document `MIGRATION_DATABASE_URL`, `RUN_MIGRATIONS_ON_STARTUP=false`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE=false`, explaining the Neon `-pooler` (`app_user`, `NOBYPASSRLS`) vs. direct (`neondb_owner`, `BYPASSRLS`) split.
5. Append unit and hermetic subprocess integration tests to `backend/tests/core/test_rls_role_separation.py` and verify with `pytest` and `ruff`.

---

## Files Created & Modified

| File | Action | Key Design Decisions & Edge Cases Handled |
| --- | --- | --- |
| `backend/entrypoint.sh` | Created (`0755`, LF) | POSIX `sh` (`set -eu`) for `python:3.12-slim` compatibility without `bash`. Normalizes `RUN_MIGRATIONS_ON_STARTUP` and `ENVIRONMENT` via lowercase + leading/trailing whitespace trimming (`normalize_lower_trim`). Defaults unset/empty/whitespace-only `RUN_MIGRATIONS_ON_STARTUP` to `false`; rejects invalid values (`maybe`, `1`, `0`, `on`, `off`, `yes`, `no`, `enabled`) with exit code `1` and stderr diagnostics. When `true` in `production`/`staging`, rejects unset/whitespace-only `MIGRATION_DATABASE_URL` with actionable stderr before invoking `alembic`. Uses `exec uvicorn ... --forwarded-allow-ips='*'` to prevent glob expansion and ensure PID 1 signal delivery. |
| `backend/Dockerfile` | Modified | Added `chmod 755 /app/entrypoint.sh` before `USER appuser` and switched `CMD` to `CMD ["/app/entrypoint.sh"]`. Removed legacy `RUN_MIGRATIONS_ON_STARTUP:-true` inline command while preserving multi-stage build, `appuser`, `EXPOSE 8000`, and `/api/v1/health/database` `HEALTHCHECK`. |
| `docker-compose.yml` | Modified | Added `RUN_MIGRATIONS_ON_STARTUP: "${RUN_MIGRATIONS_ON_STARTUP:-true}"` under `services.backend.environment` so local Compose preserves automatic migrations against local Postgres. |
| `backend/.env.example` | Modified | Documented Neon RLS role separation (`app_user` `-pooler` for `DATABASE_URL` vs. direct `neondb_owner` for `MIGRATION_DATABASE_URL`), `RUN_MIGRATIONS_ON_STARTUP=false`, and `ALLOW_BYPASSRLS_RUNTIME_ROLE=false`. |
| `backend/tests/core/test_rls_role_separation.py` | Modified | Added `_run_entrypoint_with_stubs()` (hermetic `PATH` isolation with stub `alembic`/`uvicorn` scripts recording exact `argv` boundaries) and 7 Phase 2 test functions (33 parametrized cases). |

---

## Verification & Test Execution Log

Command executed:
- `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py -v` -> **52 passed** in 18.67s (15 Phase 1 tests + 33 Phase 2 tests + 4 existing Ops/DR tests).
- `../../backend/.venv/bin/ruff check backend/tests/core/test_rls_role_separation.py` -> **All checks passed**.

### Phase 2 Test Cases

| Test Case | Method | Scope / Cases Verified | Outcome |
| --- | --- | --- | --- |
| `test_entrypoint_syntax_and_permissions` | `unit` | Verifies `backend/entrypoint.sh` exists, uses LF (no CRLF), has owner executable bit (`0o100`), starts with `#!/usr/bin/env sh`, enables `set -eu`, and passes `sh -n`. | PASSED |
| `test_entrypoint_defaults_to_no_migrations` | `integration` | 6 parametrized flag states (`None`, `""`, `"   "`, `"false"`, `"FALSE"`, `"  False  "`), plus custom `PORT=9090` / `UVICORN_WORKERS=4`. Verifies `alembic` is never called and `uvicorn` receives exact flags including un-globbed `--forwarded-allow-ips=*`. | PASSED (6/6) |
| `test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn` | `integration` | 3 parametrized truthy variants (`"true"`, `"TRUE"`, `"  True  "`) in `ENVIRONMENT=development`, plus failing `alembic` (`exit 2`). Verifies `alembic upgrade head` runs before `uvicorn`, and failing `alembic` aborts before launching `uvicorn`. | PASSED (3/3) |
| `test_entrypoint_production_blocks_startup_migrations_without_migration_url` | `integration` | 12 parametrized combinations of `ENVIRONMENT` (`production`, `staging`, `" Production "`, `"STAGING"`) x `MIGRATION_DATABASE_URL` (`None`, `""`, `"   \t  "`). Verifies exit `1`, actionable stderr mentioning `MIGRATION_DATABASE_URL` and `RUN_MIGRATIONS_ON_STARTUP=false`, and neither `alembic` nor `uvicorn` invoked. | PASSED (12/12) |
| `test_entrypoint_production_allows_startup_migrations_with_migration_url` | `integration` | 2 parametrized environments (`production`, `staging`) with `MIGRATION_DATABASE_URL` set. Verifies `alembic upgrade head` then `uvicorn` execute in order. | PASSED (2/2) |
| `test_entrypoint_rejects_invalid_boolean_flag` | `integration` | 8 parametrized invalid flags (`maybe`, `1`, `0`, `on`, `off`, `yes`, `no`, `enabled`). Verifies exit `1`, diagnostic stderr mentioning `RUN_MIGRATIONS_ON_STARTUP`, and zero `alembic`/`uvicorn` invocations. | PASSED (8/8) |
| `test_dockerfile_compose_and_env_example_alignment` | `unit` | Validates `backend/Dockerfile` (`CMD ["/app/entrypoint.sh"]`, `chmod 755` before `USER appuser`, absence of `RUN_MIGRATIONS_ON_STARTUP:-true`, preserved `EXPOSE 8000` and healthcheck), `docker-compose.yml` (`services.backend.environment.RUN_MIGRATIONS_ON_STARTUP == "${RUN_MIGRATIONS_ON_STARTUP:-true}"`), and `backend/.env.example` markers. | PASSED |

---

## Run Telemetry & Verification (`p2_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `c1752552-327a-4fc8-b711-be89e8603843`
- **Status:** `success`
- **Duration:** `229.99s`
- **Tokens:** input=120830, output=22971, thinking=11814, cache_read=1519379

### Tool Call Timeline

1. `run_command` (0.29s) — `wc -l docs/features/p0-3-startup-migration-vs-neon-rls-r/00_execution_plan.md docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md docs/features/p0-3-startup-migration-vs-...`
2. `read_file` (0.78s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/00_execution_plan.md`
3. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md`
4. `read_file` (0.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/issues.md`
5. `run_command` (0.29s) — `rg -n "RUN_MIGRATIONS_ON_STARTUP|entrypoint\.sh|Dockerfile|docker-compose\.yml" backend/ docs/ scripts/ .github/ docker-compose.yml`
6. `run_command` (1.30s) — `grep -rnE "RUN_MIGRATIONS_ON_STARTUP|entrypoint\.sh|Dockerfile|docker-compose\.yml" backend/ docs/ scripts/ .github/ docker-compose.yml`
7. `run_command` (0.62s) — `grep -rnE "Dockerfile|docker-compose|entrypoint|RUN_MIGRATIONS" backend/tests/`
8. `run_command` (0.31s) — `wc -l backend/Dockerfile docker-compose.yml backend/.env.example backend/.dockerignore backend/tests/core/test_rls_role_separation.py`
9. `read_file` (1.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/Dockerfile`
10. `read_file` (1.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docker-compose.yml`
11. `read_file` (1.04s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/.env.example`
12. `read_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/.dockerignore`
13. `read_file` (0.33s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
14. `read_file` (0.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_phase6_ops_and_dr.py`
15. `read_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
16. `read_file` (0.08s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/.github/workflows/ci.yml`
17. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/app/core/config.py`
18. `run_command` (0.04s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py`
19. `run_command` (0.25s) — `which pytest python3; ls -la backend/.venv ../.venv ../../.venv 2>/dev/null || true`
20. `run_command` (0.30s) — `ls -la ../../backend/.venv/bin/pytest 2>/dev/null || python3 -m pytest --version`
21. `run_command` (3.34s) — `ALLOW_MOCK_AUTH=true PYTHONPATH=backend ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v`
22. `run_command` (4.00s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v`
23. `write_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/entrypoint.sh`
24. `run_command` (0.33s) — `chmod 755 backend/entrypoint.sh && sh -n backend/entrypoint.sh`
25. `edit_file` (2.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/Dockerfile`
26. `edit_file` (2.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docker-compose.yml`
27. `edit_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/.env.example`
28. `run_command` (0.60s) — `../../backend/.venv/bin/python3 -c "import yaml; print(yaml.__file__)"`
29. `run_command` (0.90s) — `which env tr sed sh`
30. `read_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
31. `edit_file` (0.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
32. `run_command` (20.73s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py -v`
33. `run_command` (0.38s) — `../../backend/.venv/bin/ruff check backend/tests/core/test_rls_role_separation.py 2>/dev/null || python3 -m ruff check backend/tests/core/test_rls_role_separation.py`
34. `run_command` (0.53s) — `ls -la docs/features/p0-3-startup-migration-vs-neon-rls-r/`
35. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_01_01_implement.md`
36. `write_file` (0.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_01_implement.md`
37. `edit_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md`
38. `run_command` (0.11s) — `git status -s`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.081 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.051 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.044 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.074 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 1.012 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.052 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.025 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.027 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 0.987 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_syntax_and_permissions` | Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n. | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[None]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 1.235 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.23 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[   ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.244 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[false]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.259 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[FALSE]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.208 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[  False  ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.289 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[true]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.765 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[TRUE]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.615 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[  True  ]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.453 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.026 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.032 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.034 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.022 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  - Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[production]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 1.35 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[staging]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 1.108 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[maybe]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[1]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[0]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[on]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[off]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[yes]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[no]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[enabled]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` | Verify Dockerfile, docker-compose.yml, and backend/.env.example reflect safe startup migration defaults. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 4.659 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 5.452 | - |

### Git Diff Stat

```text
backend/.env.example                               |  14 ++
 backend/Dockerfile                                 |   7 +-
 backend/tests/core/test_rls_role_separation.py     | 235 ++++++++++++++++++++-
 docker-compose.yml                                 |   1 +
 ...p0-3-startup-migration-vs-neon-rls-r_summary.md |  13 ++
 5 files changed, 266 insertions(+), 4 deletions(-)
```
