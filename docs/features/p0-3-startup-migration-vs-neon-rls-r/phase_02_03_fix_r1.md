# Phase 2 Fix Round 1: QA Low Findings

## Issues Addressed

### 1. `P2-QA-LOW-001`: Missing `docker` CLI in local host environment
- **Root Cause:** Neither `docker` nor `podman` is installed on the local macOS execution host, preventing `docker build` and `docker compose config` from running locally.
- **Changes & Mitigations:**
  - Confirmed host environment lacks `docker` and `podman` (`which docker podman` returned no binaries).
  - Strengthened static and structural assertions in `test_dockerfile_compose_and_env_example_alignment()` ([`backend/tests/core/test_rls_role_separation.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py)) to verify:
    - `COPY --chown=appuser:appuser . /app` precedes `chmod 755 /app/entrypoint.sh`, which precedes `USER appuser`.
    - `docker-compose.yml` defines `services.backend.build.context == "./backend"`, `services.backend.build.dockerfile == "Dockerfile"`, `./backend/.env` in `env_file`, `RUN_MIGRATIONS_ON_STARTUP == "${RUN_MIGRATIONS_ON_STARTUP:-true}"`, and `DATABASE_URL` targeting `@postgres:5432/`.
  - Live container image compilation remains gated by `.github/workflows/ci.yml` (`docker/build-push-action@v5` with `context: ./backend`, `file: ./backend/Dockerfile`).

### 2. `P2-QA-LOW-002`: `backend/.dockerignore` exclusion check for `entrypoint.sh`
- **Root Cause:** `test_dockerfile_compose_and_env_example_alignment()` verified `backend/Dockerfile`, `docker-compose.yml`, and `backend/.env.example`, but did not assert that `backend/.dockerignore` keeps `entrypoint.sh` in the Docker build context.
- **Code Changes:**
  - Updated `test_dockerfile_compose_and_env_example_alignment()` in [`backend/tests/core/test_rls_role_separation.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py) to parse all non-comment rules in `backend/.dockerignore` (honoring `!` negation order via `fnmatch`) and explicitly assert `entrypoint.sh` is not excluded from the build context.

---

## Verification Results

- `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v` (`unit` + hermetic `integration`): **48 passed** in 5.46s (including `test_dockerfile_compose_and_env_example_alignment`).
- `../../backend/.venv/bin/ruff check backend/tests/core/test_rls_role_separation.py`: **All checks passed**.
- Contract summary in [`p0-3-startup-migration-vs-neon-rls-r_summary.md`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md) remains accurate with no contract changes required.

---

## Run Telemetry & Verification (`p2_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `c1752552-327a-4fc8-b711-be89e8603843`
- **Status:** `success`
- **Duration:** `74.92s`
- **Tokens:** input=145961, output=28321, thinking=13476, cache_read=2218481

### Tool Call Timeline

1. `run_command` (1.15s) — `which docker podman 2>/dev/null || true; ls -la /usr/local/bin/docker /opt/homebrew/bin/docker /Applications/Docker.app/Contents/Resources/bin/docker 2>/dev/null || true`
2. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
3. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md`
4. `run_command` (0.85s) — `wc -l docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md`
5. `run_command` (0.31s) — `grep -n "P2-QA-LOW" docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md`
6. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md`
7. `edit_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
8. `run_command` (11.87s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v && ../../backend/.venv/bin/ruff check backend/tests/core/test_rls_role_separation.py`
9. `write_file` (0.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_03_fix_r1.md`
10. `run_command` (0.31s) — `git status -s`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.028 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.029 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.03 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.03 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 0.902 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_syntax_and_permissions` | Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n. | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[None]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.481 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.22 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[   ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.234 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[false]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.236 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[FALSE]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.232 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[  False  ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.268 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[true]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.44 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[TRUE]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.418 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[  True  ]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.429 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.021 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  - Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[production]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.42 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[staging]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.396 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[maybe]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[1]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[0]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[on]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[off]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[yes]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[no]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[enabled]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.014 | - |
| `tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` | Verify Dockerfile, .dockerignore, docker-compose.yml, and backend/.env.example align with P0-3. | `pytest` | `passed` | 0.008 | - |

### Git Diff Stat

```text
backend/.env.example                               |  14 ++
 backend/Dockerfile                                 |   7 +-
 backend/tests/core/test_rls_role_separation.py     | 259 ++++++++++++++++++++-
 docker-compose.yml                                 |   1 +
 ...p0-3-startup-migration-vs-neon-rls-r_summary.md |  13 ++
 .../testing.md                                     |  15 ++
 6 files changed, 305 insertions(+), 4 deletions(-)
```


---

## Addendum: Adversarial Probe & Empty `PORT`/`UVICORN_WORKERS` Hardening (`p2-r1-failed-test-03a438a5` & `P2-QA-LOW-001`)

### Root Cause Analysis
1. **`p2-r1-failed-test-03a438a5`:**
   - The inline adversarial probe failed on `run_ep({}, cmd_prefix=True)` because the probe passed an unquoted `{entrypoint}` path inside `sh -c "exec {entrypoint}"` in a workspace path containing spaces (`VS Code/Full stack/Doctors Platform/...`), producing `sh: /Users/mdaffanahmed/VS: No such file or directory` (exit `126`).
   - Additionally, `backend/tests/core/test_rls_role_separation.py` did not yet explicitly assert PID replacement via `exec`, whitespace-only `PORT`/`UVICORN_WORKERS` fallback, or multiline (`"true\nfalse"`) / partial (`"tru"`) `RUN_MIGRATIONS_ON_STARTUP` rejection.
2. **`P2-QA-LOW-001`:**
   - Confirmed `docker` CLI is absent on the local host (`docker not found`); live `docker build` remains delegated to CI (`.github/workflows/ci.yml`).

### Code Changes
- **[`backend/entrypoint.sh`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/entrypoint.sh):** Normalized `PORT` and `UVICORN_WORKERS` through `normalize_lower_trim` with fallback to `8000` and `1` so both empty (`""`) and whitespace-only (`"   "`) values fall back cleanly.
- **[`backend/tests/core/test_rls_role_separation.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py):**
  - Extended `test_entrypoint_rejects_invalid_boolean_flag` with `"true\nfalse"` and `"tru"` and tightened the stderr assertion to `"ERROR: Invalid RUN_MIGRATIONS_ON_STARTUP="`.
  - Added `test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback` using `shlex.quote(str(ENTRYPOINT_SH))` to verify `parent_pid == uvicorn_pid` via `exec` and empty/whitespace `PORT`/`UVICORN_WORKERS` fallback.

### Verification Results
- `sh -n backend/entrypoint.sh`: Passed.
- `../../backend/.venv/bin/ruff check backend/`: All checks passed.
- `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v`: **51 passed** in 6.24s.
- Hermetic adversarial `sh` probe (with `shlex.quote` on `entrypoint` path): `ALL_ADVERSARIAL_PROBES_PASSED`.

---

## Run Telemetry & Verification (`p2_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `c1752552-327a-4fc8-b711-be89e8603843`
- **Status:** `success`
- **Duration:** `84.21s`
- **Tokens:** input=298333, output=42212, thinking=17455, cache_read=3927171

### Tool Call Timeline

1. `run_command` (2.11s) — `../../backend/.venv/bin/ruff check backend/ && sh -n backend/entrypoint.sh && python3 - <<'PY'
import os, stat, subprocess, tempfile, pathlib

entrypoint = pathlib.Path("backend/entrypoint.sh").resolve()
assert entryp...`
2. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/entrypoint.sh`
3. `run_command` (0.58s) — `python3 - <<'PY'
import subprocess, pathlib
entrypoint = pathlib.Path("backend/entrypoint.sh").resolve()
res = subprocess.run(["sh", "-c", f"exec {entrypoint}"], capture_output=True, text=True)
print("unquoted rc:", r...`
4. `edit_file` (3.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/entrypoint.sh`
5. `edit_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/backend/tests/core/test_rls_role_separation.py`
6. `run_command` (8.17s) — `sh -n backend/entrypoint.sh && ../../backend/.venv/bin/ruff check backend/ && ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py -v`
7. `read_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_03_fix_r1.md`
8. `write_file` (2.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_03_fix_r1.md`
9. `edit_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-3-startup-migration-vs-neon-rls-r/docs/features/p0-3-startup-migration-vs-neon-rls-r/p0-3-startup-migration-vs-neon-rls-r_summary.md`
10. `run_command` (1.11s) — `sh -n backend/entrypoint.sh && python3 - <<'PY'
import os, shlex, stat, subprocess, tempfile, pathlib

entrypoint = pathlib.Path("backend/entrypoint.sh").resolve()
assert entrypoint.exists()
assert b"\r\n" not in entr...`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` | Verify 5-tier precedence and whitespace trimming/fallthrough. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` | Verify '%' escaping preserves percent-encoded passwords in Alembic Config. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` | Verify Neon -pooler. host detection and safe username extraction. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[staging]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rls_role_separation.py::test_settings_production_migration_validation[production]` | Validate MIGRATION_DATABASE_URL and RUN_MIGRATIONS_ON_STARTUP rules across environments. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[staging]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.023 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[production]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.025 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ staging ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.023 | - |
| `tests/core/test_rls_role_separation.py::test_settings_symmetric_postgres_url_and_environment_whitespace_validation[ production ]` | Regression test for P1-QA-001 & P1-QA-002: | `pytest` | `passed` | 0.024 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` | Confirm SQLite engines return None without running PostgreSQL catalog queries. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` | Verify fail-closed blocking of BYPASSRLS/SUPERUSER roles and staged override logging. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` | Verify FastAPI lifespan runs verify_runtime_rls_role in production/staging and skips in dev/test. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` | Run Alembic CLI subprocess proving MIGRATION_DATABASE_URL takes precedence over DATABASE_URL. | `pytest` | `passed` | 0.741 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[pgcode]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error[sqlstate]` | Mock SQLSTATE 42501 during alembic_version DDL and assert actionable RuntimeError. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_syntax_and_permissions` | Verify backend/entrypoint.sh exists, is executable, uses LF endings, and passes sh -n. | `pytest` | `passed` | 0.008 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[None]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.268 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.431 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[   ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.221 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[false]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.239 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[FALSE]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.296 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_defaults_to_no_migrations[  False  ]` | When RUN_MIGRATIONS_ON_STARTUP is unset/blank/false, skip alembic and exec uvicorn. | `pytest` | `passed` | 0.231 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[true]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.446 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[TRUE]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.421 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_dev_opt_in_runs_migrations_then_uvicorn[  True  ]` | In development with RUN_MIGRATIONS_ON_STARTUP=true, alembic runs before uvicorn; alembic failure aborts. | `pytest` | `passed` | 0.663 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[None-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[- Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[-STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -production]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -staging]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  - Production ]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_blocks_startup_migrations_without_migration_url[   \t  -STAGING]` | Fail fast before alembic/uvicorn if RUN_MIGRATIONS_ON_STARTUP=true in prod/staging without MIGRATION_DATABASE_URL. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[production]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.422 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_production_allows_startup_migrations_with_migration_url[staging]` | Allow startup migrations in prod/staging only when MIGRATION_DATABASE_URL is explicitly provided. | `pytest` | `passed` | 0.371 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[maybe]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[1]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[0]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[on]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[off]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[yes]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[no]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[enabled]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.013 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[true\nfalse]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_rejects_invalid_boolean_flag[tru]` | Fail fast on invalid RUN_MIGRATIONS_ON_STARTUP values without touching alembic or uvicorn. | `pytest` | `passed` | 0.012 | - |
| `tests/core/test_rls_role_separation.py::test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback` | Verify exec replaces wrapper shell PID with uvicorn PID and blank PORT/UVICORN_WORKERS fall back cleanly. | `pytest` | `passed` | 0.773 | - |
| `tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` | Verify Dockerfile, .dockerignore, docker-compose.yml, CI build, and .env.example align with P0-3. | `pytest` | `passed` | 0.014 | - |

### Git Diff Stat

```text
backend/.env.example                               |  14 +
 backend/Dockerfile                                 |   7 +-
 backend/tests/core/test_rls_role_separation.py     | 321 ++++++++++++++++++++-
 docker-compose.yml                                 |   1 +
 ...p0-3-startup-migration-vs-neon-rls-r_summary.md |  13 +
 .../testing.md                                     | 110 +++++++
 6 files changed, 462 insertions(+), 4 deletions(-)
```
