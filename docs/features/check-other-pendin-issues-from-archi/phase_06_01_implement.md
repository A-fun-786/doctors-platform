# Phase 6 Implement Run Log: Multi-Scenario Load Testing, DR Automation & Production Cutover Runbook (`#87`, `#88`, `#93`, `#94`, `#101`)

## 1. Execution Plan
1. Upgrade `scripts/load-test.js` from a 2-endpoint script into a configurable multi-scenario k6 suite (`public_profile_and_slots`, `authenticated_calendar_month`, `concurrent_booking_contention`, `auth_login_storm`) supporting both `K6_MODE=smoke` and `K6_MODE=load`, with scenario-specific latency SLAs (`p(95) < 300ms` cached reads, `p(95) < 800ms` 31-day calendar) and strict zero-`5xx` thresholds.
2. Create `scripts/verify_dr_restore.sh` to automate end-to-end logical PostgreSQL dump (`pg_dump --format=custom --no-owner`), archive TOC validation (`pg_restore --list`), ephemeral DB creation & restore (`pg_restore --no-owner --no-privileges --exit-on-error`), Alembic revision verification (`alembic current`), core table row-count sanity checks, RTO threshold enforcement (`<= 900s`), and guaranteed `trap EXIT` cleanup.
3. Create `.github/workflows/dr-backup.yml` for nightly (`02:00 UTC`) and manual (`workflow_dispatch`) `pg_dump` backups to Cloudflare R2 with 30-day retention, optional AES-256-CBC PBKDF2 encryption, SHA-256 verification, fork/non-prod graceful secret skipping vs loud production failure, and ephemeral `postgres:16-alpine` restore verification.
4. Author `docs/production/dr_and_cutover_runbook.md` covering Neon `-pooler` + PITR, `REDIS_URL`, Cloudflare R2 (`STORAGE_BACKEND=s3`) + custom domain, `UVICORN_WORKERS=2` + Railway replicas `>= 2`, Vercel `REVALIDATE_SECRET` + `FRONTEND_REVALIDATE_URL`, `main` / `develop` / `production` branch reconciliation, and DR restore procedures.
5. Add automated unit, integration, and live-server E2E tests in `backend/tests/core/test_phase6_ops_and_dr.py` and run Phase 6 + full backend + frontend typecheck/lint suites.

---

## 2. Files Created / Modified & Key Design Decisions

| File | Action | Key Design Decisions & Edge Cases Handled |
|---|---|---|
| `scripts/load-test.js` | Modified | Added 4 named k6 scenarios (`public_profile_and_slots`, `authenticated_calendar_month`, `concurrent_booking_contention`, `auth_login_storm`), `K6_MODE=smoke\|load`, `SCENARIOS` filter, `setup()` login supporting both Bearer `access_token` and `HttpOnly` `access_token` cookie, `http.expectedStatuses(...)` so expected `401`/`409`/`429` responses do not pollute `http_req_failed`, and custom `server_errors` / `booking_contention_5xx` zero-tolerance thresholds. |
| `scripts/verify_dr_restore.sh` | Created | Normalizes `postgresql+psycopg://` / `postgresql+asyncpg://` / `postgres://` URLs to `postgresql://` for libpq tools (`pg_dump`, `pg_restore`, `psql`) using bash prefix-stripping (`case ...`) so macOS Bash 3.2 never injects escaped `\/` sequences; passes `postgresql+psycopg://` to `alembic current`; verifies 7 core tables (`alembic_version`, `doctors`, `tenants`, `staff_members`, `appointments`, `schedule_entries`, `refresh_tokens`); enforces `--rto-threshold-seconds` (default `900`); drops ephemeral DBs (terminating backends first) and cleans temp artifacts in `trap cleanup EXIT`. |
| `.github/workflows/dr-backup.yml` | Created | Runs nightly `0 2 * * *` and on `workflow_dispatch`; fails loudly if secrets are missing on `refs/heads/production` (non-fork) while exiting `0` with `::notice::` on forks/non-production branches; uploads compressed `--format=custom --no-owner` dump (optionally encrypted via `DR_BACKUP_ENCRYPTION_KEY`) + `.sha256` to R2; prunes `dr-backups/` objects older than 30 days; verifies restore against `postgres:16-alpine` via `./scripts/verify_dr_restore.sh --rto-threshold-seconds 900`. |
| `docs/production/dr_and_cutover_runbook.md` | Created | Documents ordered production cutover across Neon `-pooler` & PITR, `REDIS_URL` prerequisite before scaling workers/replicas, Cloudflare R2 `STORAGE_BACKEND=s3` + `NEXT_PUBLIC_STORAGE_DOMAIN` CSP wiring, `RUN_MIGRATIONS_ON_STARTUP=false` + `UVICORN_WORKERS=2` + Railway replicas `>= 2` connection budget math, `REVALIDATE_SECRET` + `FRONTEND_REVALIDATE_URL` + Next.js `/api/*` rewrite cookie behavior, `main`/`develop`/`production` governance, and DR recovery procedures. |
| `backend/tests/core/test_phase6_ops_and_dr.py` | Created | Adds `test_ci_and_dr_workflow_yaml_validation`, `test_dr_and_cutover_runbook_completeness`, `test_verify_dr_restore_script_dry_check` (hermetic mock `pg_dump`/`pg_restore`/`psql`/`alembic` toolchain verifying URL normalization, failure cleanup, and RTO threshold failure), and `test_k6_multi_scenario_smoke_run` (boots a real `uvicorn` FastAPI server + isolated SQLite DB and executes `scripts/load-test.js` via Node 22 `module.register` k6 shim). |

---

## 3. Executed Test Cases & Observed Outcomes

| Test Case / Check | Method | Command / Scope | Observed Outcome |
|---|---|---|---|
| `test_ci_and_dr_workflow_yaml_validation` | `unit` | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v` | **PASSED** — Validated `.github/workflows/ci.yml` (`[main, develop, production]`, `alembic upgrade head`, `alembic check`) and `.github/workflows/dr-backup.yml` (schedule, `workflow_dispatch`, secret gating, `--format=custom --no-owner`, 30-day pruning, `postgres:16-alpine` restore job). |
| `test_dr_and_cutover_runbook_completeness` | `unit` | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v` | **PASSED** — Verified `docs/production/dr_and_cutover_runbook.md` documents all required cutover, scaling, ISR, branch, and DR markers. |
| `test_verify_dr_restore_script_dry_check` | `integration` | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v` | **PASSED** — Verified `bash -n`, `--help`, `postgresql+psycopg://` -> `postgresql://` normalization, TOC check, `CREATE DATABASE`, `pg_restore`, `alembic current`, 7-table row checks, `trap EXIT` cleanup on both success and `alembic` failure, and `--rto-threshold-seconds` failure enforcement. |
| `test_k6_multi_scenario_smoke_run` | `e2e` | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v` | **PASSED** — Verified `node --check scripts/load-test.js`, booted real `uvicorn app.main:app` with seeded SQLite DB (`dr-smith`), executed all 4 scenarios (`public_profile_and_slots`, `authenticated_calendar_month`, `concurrent_booking_contention` yielding `1` winner `201` + `1` conflict `409`, `auth_login_storm` yielding `401`) with `0` `5xx` errors, and verified `K6_MODE=load` options. |
| Full Backend Suite | `unit` + `integration` + `e2e` | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -q` | **460 passed, 1 skipped** (`20.29s`). Pre-existing skip: `test_populated_postgres_migration_chain_and_gist_constraint` (no local PostgreSQL/Docker; `TEST_DATABASE_URL` unset). |
| Backend Lint | `unit` | `../../backend/.venv/bin/ruff check backend/` | **PASSED** (`All checks passed!`). |
| Frontend Typecheck & Lint | `unit` | `npx tsc --noEmit && npm run lint` | **PASSED** (`0` TS errors, `No ESLint warnings or errors`). |

---

## Run Telemetry & Verification (`p6_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `38675048-9d47-4afa-9d20-acd1c5ac7446`
- **Status:** `success`
- **Duration:** `365.23s`
- **Tokens:** input=182436, output=46845, thinking=14183, cache_read=3354549

### Tool Call Timeline

1. `run_command` (0.35s) — `wc -l docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md docs/features/check-other-pendin-issues-from-archi/progress.md docs/features/check-other-pendin-issues-from-archi/issues.md && rg -n "Phase...`
2. `run_command` (1.09s) — `grep -n "Phase " docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`
3. `read_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/progress.md`
4. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/issues.md`
5. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`
6. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`
7. `run_command` (0.25s) — `ls -la scripts/ .github/workflows/ docs/production/ && which k6 pg_dump pg_restore psql docker node python3 || true`
8. `run_command` (0.66s) — `ls -la backend/.venv ../../backend/.venv 2>&1 || true`
9. `read_file` (0.41s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/load-test.js`
10. `read_file` (0.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/smoke-test.sh`
11. `read_file` (0.38s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/.github/workflows/ci.yml`
12. `run_command` (1.64s) — `wc -l docs/production/deployment.md docs/production/architecture_hardening_log.md package.json backend/Dockerfile`
13. `read_file` (1.06s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/package.json`
14. `read_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/Dockerfile`
15. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/production/architecture_hardening_log.md`
16. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/production/deployment.md`
17. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/production/deployment.md`
18. `run_command` (0.05s) — `grep -rn "@router\." backend/app/api/routes/`
19. `read_file` (1.14s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/public.py`
20. `read_file` (1.04s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/calendar.py`
21. `read_file` (0.80s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/auth.py`
22. `run_command` (0.90s) — `grep -rn "class AppointmentBookingRequest\|class EmailLoginRequest" backend/app/schemas/`
23. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/public.py`
24. `read_file` (0.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/core/rate_limit.py`
25. `read_file` (1.53s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/schemas/profile.py`
26. `read_file` (1.36s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/schemas/auth.py`
27. `run_command` (1.07s) — `grep -n "REDIS_URL\|REVALIDATE\|STORAGE_BACKEND\|UVICORN\|RATE_LIMIT_AUTH\|validate_production_settings" backend/app/core/config.py`
28. `read_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/core/config.py`
29. `read_file` (0.38s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/.env.example`
30. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/public.py`
31. `run_command` (0.47s) — `../../backend/.venv/bin/python -c "import yaml; print('pyyaml OK', yaml.__version__)" || echo "pyyaml missing"`
32. `read_file` (0.40s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/api/routes/schedule.py`
33. `run_command` (0.39s) — `grep -n "include_router\|/health" backend/app/main.py`
34. `run_command` (0.79s) — `grep -rn "prefix=" backend/app/api/`
35. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/alembic/env.py`
36. `run_command` (0.18s) — `ls -la backend/tests/ backend/tests/core/`
37. `read_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/core/test_storage_and_containers.py`
38. `run_command` (0.42s) — `git status && git log -n 6 --oneline`
39. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/next.config.mjs`
40. `read_file` (0.22s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/app/api/revalidate/route.ts`
41. `update_steps` (14.72s) — ``
42. `write_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/load-test.js`
43. `run_command` (0.52s) — `node --check scripts/load-test.js && echo "Syntax OK"`
44. `update_steps` (11.47s) — ``
45. `write_file` (1.15s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/verify_dr_restore.sh`
46. `run_command` (1.12s) — `chmod +x scripts/verify_dr_restore.sh && bash -n scripts/verify_dr_restore.sh && ./scripts/verify_dr_restore.sh --help`
47. `update_steps` (10.76s) — ``
48. `write_file` (0.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/.github/workflows/dr-backup.yml`
49. `update_steps` (19.33s) — ``
50. `write_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/production/dr_and_cutover_runbook.md`
51. `run_command` (0.91s) — `node --version`
52. `read_file` (1.22s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/conftest.py`
53. `run_command` (0.53s) — `grep -n -A 25 "Tenant(" backend/tests/test_scalability_and_best_practices.py | head -n 40`
54. `read_file` (0.53s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/test_scalability_and_best_practices.py`
55. `run_command` (0.80s) — `grep -n -A 15 "working_hours" backend/app/models/doctor.py | head -n 25 && grep -n "def get_password_hash" backend/app/core/security.py`
56. `run_command` (0.25s) — `grep -rn "DEFAULT_WORKING_HOURS" backend/app/ && grep -rn "def hash_password\|def get_password_hash" backend/app/`
57. `run_command` (0.89s) — `grep -n -A 15 "working_hours" backend/app/services/schedule_service.py | head -n 25 && grep -n "def " backend/app/core/security.py`
58. `read_file` (0.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/schemas/schedule.py`
59. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/app/schemas/schedule.py`
60. `update_steps` (21.84s) — ``
61. `write_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/core/test_phase6_ops_and_dr.py`
62. `run_command` (9.00s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v`
63. `read_file` (0.89s) — `/Users/mdaffanahmed/.gemini/antigravity-cli/brain/38675048-9d47-4afa-9d20-acd1c5ac7446/.system_generated/steps/101/output.txt`
64. `run_command` (0.92s) — `grep -n "password" backend/app/models/doctor.py`
65. `edit_file` (1.89s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/scripts/verify_dr_restore.sh`
66. `edit_file` (1.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/.github/workflows/dr-backup.yml`
67. `edit_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/backend/tests/core/test_phase6_ops_and_dr.py`
68. `run_command` (9.92s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v`
69. `run_command` (22.27s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -q && ../../backend/.venv/bin/ruff check backend/`
70. `run_command` (6.27s) — `npx tsc --noEmit && npm run lint`
71. `update_steps` (12.00s) — ``
72. `write_file` (4.18s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/phase_06_01_implement.md`
73. `write_file` (1.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/check-other-pendin-issues-from-archi/docs/features/check-other-pendin-issues-from-archi/progress.md`
74. `update_steps` (1.02s) — ``
75. `run_command` (1.08s) — `git status`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `failed` | 3.187 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `failed` | 0.733 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.017 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 4.799 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 3.064 | - |
| `tests/app_build/test_app_build.py::test_sanitize_package_segment` |  | `pytest` | `passed` | 0.006 | - |
| `tests/app_build/test_app_build.py::test_compute_app_identity` |  | `pytest` | `passed` | 0.007 | - |
| `tests/app_build/test_app_build.py::test_prepare_project_workspace` |  | `pytest` | `passed` | 0.018 | - |
| `tests/app_build/test_app_build.py::test_app_build_routes` |  | `pytest` | `passed` | 0.067 | - |
| `tests/app_build/test_app_build.py::test_run_gradle_build_cleans_workspace_on_success_and_failure` | Verify run_gradle_build always removes workspace_path in finally (success, failure, timeout). | `pytest` | `passed` | 0.005 | - |
| `tests/app_build/test_app_build.py::test_apk_build_concurrency_semaphore_rejects_excess_concurrent_builds` | Verify MAX_CONCURRENT_APK_BUILDS=1 rejects simultaneous builds with 429 and releases on completion/failure. | `pytest` | `passed` | 0.044 | - |
| `tests/app_build/test_app_build.py::test_prune_old_build_artifacts_removes_stale_workspaces_logs_and_apks` | Verify prune_old_build_artifacts removes expired workspaces/logs/APKs and caps retained APK count. | `pytest` | `passed` | 0.003 | - |
| `tests/app_build/test_app_build.py::test_successful_apk_build_uploads_to_storage_backend` | Verify completed build uploads APK to storage, deletes local S3 copy, and downloads via storage. | `pytest` | `passed` | 0.007 | - |
| `tests/app_build/test_app_build.py::test_production_settings_rejects_local_apk_builds_when_enabled` | Verify production settings block ENABLE_ANDROID_APK_BUILDS=True unless APK_BUILD_MODE='webhook'. | `pytest` | `passed` | 0.007 | - |
| `tests/app_build/test_app_build.py::test_webhook_apk_build_offload_dispatches_http_request` | Verify APK_BUILD_MODE='webhook' offloads builds via HTTP POST without invoking local Gradle. | `pytest` | `passed` | 0.007 | - |
| `tests/app_build/test_app_build.py::test_webhook_build_completes_via_storage_upload_and_callback` | Verify webhook builds transition from queued to completed on storage upload and callback. | `pytest` | `passed` | 0.019 | - |
| `tests/app_build/test_app_build.py::test_task_id_validation_and_cross_tenant_apk_isolation` | Verify invalid/glob/short task IDs fail closed (404) and same-clinic-segment tenants are isolated. | `pytest` | `passed` | 0.024 | - |
| `tests/app_build/test_app_build.py::test_build_mode_disabled_missing_webhook_failure_and_local_storage_dedup` | Verify disabled (503), missing webhook (503), failing webhook (502), local storage dedup, and lifespan prune. | `pytest` | `passed` | 0.023 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_1_create_appointment_valid_slot` |  | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_2_create_with_optional_fields` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_3_create_outside_available_window` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_4_create_during_leave_period` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_5_create_during_holiday` |  | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_6_create_during_blocked_period` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_7_create_with_no_schedule` |  | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_8_missing_patient_name` |  | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_9_duplicate_slot_same_doctor` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_10_same_slot_different_doctor` |  | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_11_slot_freed_after_cancellation` |  | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_12_cancel_booked_appointment` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_13_cancel_already_cancelled` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_14_cancel_completed_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_15_complete_booked_appointment` |  | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_16_complete_already_completed` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_17_complete_cancelled_appointment` |  | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_18_reschedule_to_valid_new_slot` |  | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_reschedule_persists_reason_and_notes` | Asserts that reschedule requests persist edits to reason and notes (Issue #32). | `pytest` | `passed` | 0.019 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_19_reschedule_to_occupied_slot` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_20_reschedule_to_different_date` |  | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_21_reschedule_cancelled_appointment` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_22_reschedule_to_leave_period` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_23_to_3_25_list_and_filters` |  | `pytest` | `passed` | 0.093 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_26_pagination_page_2` |  | `pytest` | `passed` | 0.015 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_27_get_single_appointment` |  | `pytest` | `passed` | 0.012 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_28_get_nonexistent_appointment` |  | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_29_get_another_doctors_appointment` |  | `pytest` | `passed` | 0.017 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_30_public_appointment_booking_persists` |  | `pytest` | `passed` | 0.026 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_31_medicine_order_stub_gated_by_default` |  | `pytest` | `passed` | 0.012 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_32_report_upload_stub_gated_by_default` |  | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_33_create_appointment_with_patient_details` | Test creating an appointment with all dedicated patient columns. | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_appointment_lifecycle.py::test_3_34_create_appointment_invalid_gender` | Test validation reject for invalid gender value. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_appointment_models.py::test_models_and_relationships` | Verify Schedule and Appointment models, relationships with Doctor/StaffMember, and TimestampMixin. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_appointment_models.py::test_appointment_unique_slot_constraint` | Verify uq_staff_doctor_active_slot prevents double booking the same slot. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_appointment_models.py::test_schedule_and_appointment_schemas` | Verify validation rules in Schedule and Appointment Pydantic schemas. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_appointment_models.py::test_database_pool_settings` | Verify Neon connection pool hardening parameters. | `pytest` | `passed` | 0.001 | - |
| `tests/appointments/test_appointment_models.py::test_migration_006_upgrade_downgrade` | Verify migration 006 applies and rolls back cleanly. | `pytest` | `passed` | 0.453 | - |
| `tests/appointments/test_appointment_past_guard.py::test_create_rejects_past_date_even_with_available_schedule` |  | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_appointment_past_guard.py::test_create_rejects_elapsed_same_day_slot_and_boundary` |  | `pytest` | `passed` | 0.019 | - |
| `tests/appointments/test_appointment_past_guard.py::test_reschedule_rejects_past_date_and_elapsed_time` |  | `pytest` | `passed` | 0.019 | - |
| `tests/appointments/test_appointment_past_guard.py::test_clinic_timezone_consistency_between_slots_and_mutations` |  | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_appointment_past_guard.py::test_clinic_timezone_utc_midnight_rollover_consistency` | Verify slot generation and mutation guard share CLINIC_TIMEZONE around UTC midnight. | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_appointment_past_guard.py::test_invalid_clinic_timezone_rejected` |  | `pytest` | `passed` | 0.002 | - |
| `tests/appointments/test_calendar.py::test_4_1_calendar_mixed_event_types` | Test 4.1: Calendar with mixed event types. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_calendar.py::test_4_2_calendar_multiple_days` | Test 4.2: Calendar — multiple days. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_calendar.py::test_4_3_cancelled_appointment_in_calendar` | Test 4.3: CANCELLED appointment in calendar. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_4_completed_appointment_in_calendar` | Test 4.4: COMPLETED appointment in calendar. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_calendar.py::test_4_5_empty_date_range` | Test 4.5: Empty date range. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_calendar.py::test_4_6_max_31_day_range` | Test 4.6: Max 31-day range. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_calendar.py::test_4_7_invalid_date_format` | Test 4.7: Invalid date format. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_calendar.py::test_4_8_calendar_event_ordering` | Test 4.8: Calendar event ordering. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_calendar.py::test_4_9_multiple_availability_windows` | Test 4.9: Multiple availability windows. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_calendar.py::test_4_10_cross_doctor_isolation` | Test 4.10: Cross-doctor isolation. | `pytest` | `passed` | 0.081 | - |
| `tests/appointments/test_calendar.py::test_4_11_unauthenticated_calendar` | Test 4.11: Unauthenticated calendar request returns HTTP 401. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_calendar.py::test_4_12_inverted_date_range` | Test 4.12: Date range with to < from returns HTTP 400. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_calendar.py::test_4_13_missing_query_parameters` | Test 4.13: Missing required from or to parameters returns HTTP 422. | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_calendar.py::test_4_14_service_direct_invocation` | Test 4.14: Direct service invocation of get_doctor_calendar. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_schedule.py::test_2_1_single_available_entry` | Test 2.1: Single AVAILABLE entry creation. | `pytest` | `passed` | 0.012 | - |
| `tests/appointments/test_schedule.py::test_2_2_bulk_schedule_entries` | Test 2.2: Bulk schedule entries creation (array of 3 distinct non-overlapping entries). | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_2_3_reject_invalid_time_range` | Test 2.3: Reject invalid time range (13:00 to 09:00). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_4_reject_invalid_schedule_type` | Test 2.4: Reject invalid schedule type (VACATION). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_5_create_leave_entry` | Test 2.5: Create LEAVE entry. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_6_create_holiday_entry` | Test 2.6: Create HOLIDAY entry (full day). | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_7_create_blocked_entry` | Test 2.7: Create BLOCKED entry. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_2_8_list_schedule_range` | Test 2.8: List schedule range. | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_schedule.py::test_2_9_list_empty_range` | Test 2.9: List empty range. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_10_delete_entry` | Test 2.10: Delete entry. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_2_11_delete_cross_doctor` | Test 2.11: Doctor B attempts to delete Doctor A entry -> 404. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_2_12_delete_nonexistent_id` | Test 2.12: Delete nonexistent ID -> 404. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_2_13_unauthenticated_access` | Test 2.13: POST /doctor/schedule without token -> 401. | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_schedule.py::test_2_14_rate_limit_creation` | Test 2.14: Rate limit schedule creation (30 per minute allowed, 31st returns 429). | `pytest` | `passed` | 0.108 | - |
| `tests/appointments/test_schedule.py::test_overlapping_available_rejection` | Verify rejection of overlapping AVAILABLE windows in same batch and across requests. | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_schedule.py::test_staff_receptionist_cannot_create_schedule` | Staff receptionist receives 403 when creating schedule entries. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_staff_doctor_cannot_create_schedule` | Staff doctor receives 403 when creating schedule entries. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_staff_cannot_delete_schedule` | Staff member receives 403 when deleting a schedule entry. | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_schedule.py::test_staff_cannot_update_working_hours` | Staff member receives 403 when updating clinic working hours. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_staff_can_read_schedule` | Staff members can still read schedule entries (GET endpoints remain open). | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_schedule.py::test_staff_can_read_working_hours` | Staff members can still read working hours (GET endpoint remains open). | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_schedule.py::test_owner_can_still_create_schedule` | Clinic owner can still create schedule entries (sanity check after RBAC change). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_owner_can_still_update_working_hours` | Clinic owner can still update working hours (sanity check after RBAC change). | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_malformed_staff_id` | GET /doctor/available-slots rejects malformed staff_id with 400 Bad Request. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_nonexistent_staff_id` | GET /doctor/available-slots rejects nonexistent staff UUID with 404 Not Found. | `pytest` | `passed` | 0.005 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_foreign_staff_id` | GET /doctor/available-slots rejects foreign staff member belonging to another doctor with 404. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_non_doctor_staff_id` | GET /doctor/available-slots rejects non-doctor staff (e.g. Nurse/Receptionist) with 400. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_rejects_inactive_staff_doctor` | GET /doctor/available-slots rejects inactive staff doctor with 400. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_available_slots_returns_empty_when_staff_doctor_on_leave` | GET /doctor/available-slots returns empty list when requested staff doctor is on leave. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_available_slots_accepts_valid_staff_doctor` | GET /doctor/available-slots returns valid slots for active staff doctor. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_schedule.py::test_available_slots_accepts_primary_doctor_flag` | GET /doctor/available-slots rejects legacy staff_id=primary sentinel with 400 Bad Request. | `pytest` | `passed` | 0.012 | - |
| `tests/appointments/test_schedule.py::test_public_available_slots_validates_staff_id` | Public /public/tenants/{slug}/available-slots validates staff_id properly. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_schedule.py::test_per_day_working_hours_update_and_slot_generation` | Per-day working hours (day_schedules) persist and control available slots per weekday. | `pytest` | `passed` | 0.017 | - |
| `tests/appointments/test_schedule.py::test_per_day_working_hours_rejects_invalid_key_or_overlap` | day_schedules rejects invalid weekday keys and overlapping shifts within a day. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_schedule.py::test_working_hours_disabled_shift_skips_time_order_validation` | Disabled shifts may have end <= start without triggering 422, while enabled shifts still fail. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_schedule.py::test_resolve_doctor_working_hours_returns_deep_copy` | Mutating resolved default working hours must not mutate DEFAULT_DOCTOR_WORKING_HOURS. | `pytest` | `passed` | 0.0 | - |
| `tests/appointments/test_schedule.py::test_get_working_hours_handles_stringified_json` | GET /doctor/working-hours must parse stringified JSON working_hours via resolve_doctor_working_hours. | `pytest` | `passed` | 0.006 | - |
| `tests/appointments/test_schedule.py::test_resolve_doctor_working_hours_handles_null_or_invalid_shifts` | Malformed working_hours with shifts=None or non-list shifts must fall back to defaults. | `pytest` | `passed` | 0.0 | - |
| `tests/appointments/test_slot_generation.py::test_2_15_basic_4h_window` | Test 2.15: Basic 4h window AVAILABLE 09:00–13:00 produces 8 slots. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_16_multiple_available_windows` | Test 2.16: Multiple AVAILABLE windows (09:00–13:00 & 16:00–20:00) produces 16 slots. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_17_leave_subtraction` | Test 2.17: LEAVE subtraction (09:00–13:00 AVAILABLE, 10:00–12:00 LEAVE -> 4 slots). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_18_holiday_full_day` | Test 2.18: HOLIDAY full-day (09:00–13:00 AVAILABLE + HOLIDAY 00:00–23:59 -> 0 slots). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_19_blocked_window` | Test 2.19: BLOCKED window (09:00–13:00 AVAILABLE + BLOCKED 11:00–12:00 -> 6 slots). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_20_booked_appointment` | Test 2.20: BOOKED appointment (09:00–13:00 AVAILABLE + BOOKED 10:00–10:30 -> 7 slots). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_21_cancelled_appointment` | Test 2.21: CANCELLED appointment (09:00–13:00 AVAILABLE + CANCELLED 10:00–10:30 -> 8 slots). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_22_completed_appointment` | Test 2.22: COMPLETED appointment (09:00–13:00 AVAILABLE + COMPLETED 10:00–10:30 -> 7 slots). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_slot_generation.py::test_2_23_no_available_schedule` | Test 2.23: No AVAILABLE schedule entries and empty shifts -> 0 slots []. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_24_non_aligned_window` | Test 2.24: Non-aligned window (09:00–10:15 -> 2 slots, 15m dropped). | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_slot_generation.py::test_2_25_public_slot_endpoint` | Test 2.25: Public slot endpoint returns 8 slots, unauthenticated. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_slot_generation.py::test_2_26_public_nonexistent_slug` | Test 2.26: Public slot endpoint with nonexistent slug -> 404. | `pytest` | `passed` | 0.011 | - |
| `tests/appointments/test_slot_generation.py::test_2_27_public_slot_rate_limit` | Test 2.27: Public slot rate limit: 31 queries in 1 min -> 30 succeed, 31st returns 429. | `pytest` | `passed` | 0.062 | - |
| `tests/appointments/test_slot_generation.py::test_doctor_authenticated_available_slots` | Verify GET /api/v1/doctor/available-slots with authenticated doctor. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_1_get_working_hours_default_fallback` | When doctor.working_hours column is null, GET returns the 2-shift standard fallback. | `pytest` | `passed` | 0.01 | - |
| `tests/appointments/test_working_hours_engine.py::test_get_working_hours_default` | When doctor.working_hours column is null, GET returns the 2-shift standard fallback. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_2_put_working_hours_valid_and_validation_error` | Validates start < end, persists valid shifts to DB, and rejects invalid inverted ranges with 422. | `pytest` | `passed` | 0.013 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_valid` | Valid shift configuration is stored to DB and returned. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_inverted_range` | Inverted ranges (start >= end) are rejected with 422. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_equal_start_end` | Zero-duration shift (start == end) is rejected with 422. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_non_30m_intervals` | Shifts with non-30m boundaries (e.g. 10:15 or 12:45) are rejected with 422. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_overlapping_enabled_shifts` | Overlapping active shifts are rejected with 422. | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_allows_disabled_overlap` | Disabled shifts do not cause overlap validation errors. | `pytest` | `passed` | 0.016 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_rejects_more_than_4_shifts` | More than 4 shifts per day is rejected with 422. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_put_working_hours_invalidates_cache` | Updating working hours automatically invalidates slot cache for current doctor. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_5_migration_009_upgrade_downgrade` | Verify migration 009 applies and rolls back cleanly. | `pytest` | `passed` | 0.32 | - |
| `tests/appointments/test_working_hours_engine.py::test_alembic_migration_009_bidirectional` | Verify migration 009 applies and rolls back cleanly. | `pytest` | `passed` | 0.378 | - |
| `tests/appointments/test_working_hours_engine.py::test_3_slot_generation_from_shifts_and_closed_day` | Asserts 14 slots on weekdays, 0 on Sunday (closed_days=[0]). | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_4_precedence_explicit_available_wins` | When explicit Schedule(type='AVAILABLE') records exist for a date, | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_past_slot_guard_filters_expired_intervals` | When query_date == date.today(), candidate intervals where end_time <= now.time() | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_shift_slot_generation_with_leave_and_appointment_exclusions` | Exclusions (LEAVE, BLOCKED, HOLIDAY) and occupied appointments (BOOKED, COMPLETED) | `pytest` | `passed` | 0.004 | - |
| `tests/appointments/test_working_hours_engine.py::test_shift_slot_generation_disabled_shift_ignored` | Disabled shifts within doctor.working_hours do not generate candidate slots. | `pytest` | `passed` | 0.003 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_directly_within_working_hours_without_schedule_succeeds` | A doctor with configured working hours can book an appointment directly | `pytest` | `passed` | 0.009 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_outside_working_hours_rejected` | Attempting to book a slot outside enabled working shifts is rejected with HTTP 400. | `pytest` | `passed` | 0.007 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_on_closed_day_rejected` | Attempting to book an appointment on a configured closed day is rejected with HTTP 400. | `pytest` | `passed` | 0.008 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_during_leave_rejected_and_cancellation_restores_booking` | 1. A LEAVE slot blocks patient appointments from being booked (HTTP 400). | `pytest` | `passed` | 0.018 | - |
| `tests/appointments/test_working_hours_engine.py::test_reschedule_within_working_hours_succeeds` | Rescheduling an appointment directly against working hours succeeds when moving | `pytest` | `passed` | 0.017 | - |
| `tests/appointments/test_working_hours_engine.py::test_booking_and_slots_with_null_working_hours_uses_default` | A doctor with unconfigured working_hours (None) falls back to DEFAULT_DOCTOR_WORKING_HOURS | `pytest` | `passed` | 0.028 | - |
| `tests/appointments/test_working_hours_engine.py::test_saturday_closed_leaves_sunday_open_for_booking` | Closing Saturday (schema index 6) must NOT close Sunday (schema index 0). | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_working_hours_engine.py::test_sunday_closed_leaves_saturday_open_for_booking` | Closing Sunday (schema index 0) must NOT close Saturday (schema index 6). | `pytest` | `passed` | 0.014 | - |
| `tests/appointments/test_working_hours_engine.py::test_alembic_migration_014_aligns_legacy_closed_days` | Forward migration 014_align_doctor_working_hours_closed_days must: | `pytest` | `passed` | 0.13 | - |
| `tests/auth/test_async_io_and_pooling.py::test_register_closes_request_db_before_email_io` | Assert request DB session is closed and its QueuePool connection is released | `pytest` | `passed` | 0.061 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_and_forgot_password_do_not_hold_db_pool_on_slow_smtp` | With QueuePool(pool_size=1, max_overflow=0), slow email I/O in resend-verification | `pytest` | `passed` | 0.064 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_background_failure_preserves_prior_token` | When background email delivery fails on resend-verification: | `pytest` | `passed` | 0.079 | - |
| `tests/auth/test_async_io_and_pooling.py::test_verify_google_token_reuses_pooled_session_and_timeout` | Verify verify_google_token uses a shared pooled requests.Session with timeout=5.0, | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_email_backend_reuses_httpx_client_with_timeout` | Verify ResendEmailBackend reuses a single shared httpx.Client configured with | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_async_io_and_pooling.py::test_lifespan_shutdown_closes_pooled_http_clients` | Verify FastAPI lifespan shutdown closes both Resend and Google pooled HTTP clients. | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_async_io_and_pooling.py::test_register_does_not_hold_db_pool_on_slow_smtp` | With QueuePool(pool_size=1, max_overflow=0), slow email I/O in POST /auth/register | `pytest` | `passed` | 0.039 | - |
| `tests/auth/test_async_io_and_pooling.py::test_forgot_password_background_failure_preserves_prior_token` | When background email delivery fails on forgot-password: | `pytest` | `passed` | 0.03 | - |
| `tests/auth/test_async_io_and_pooling.py::test_concurrent_out_of_order_resend_and_forgot_password_preserves_latest_usable_token` | PH1-HIGH-01 regression test: | `pytest` | `passed` | 0.031 | - |
| `tests/auth/test_async_io_and_pooling.py::test_resend_and_forgot_password_no_post_commit_selects_or_open_transaction` | PH1-MED-01 regression test: | `pytest` | `passed` | 0.034 | - |
| `tests/auth/test_auth.py::test_slugify_helper` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth.py::test_unique_tenant_slug_generation` |  | `pytest` | `passed` | 0.003 | - |
| `tests/auth/test_auth.py::test_google_auth_new_doctor_registration` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_auth.py::test_google_auth_existing_doctor_login` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_auth.py::test_get_current_doctor_me` |  | `pytest` | `passed` | 0.006 | - |
| `tests/auth/test_auth.py::test_get_me_unauthorized_invalid_token` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_get_me_missing_token` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_inactive_doctor_cannot_authenticate` |  | `pytest` | `passed` | 0.005 | - |
| `tests/auth/test_auth.py::test_email_registration_and_login_flow` |  | `pytest` | `passed` | 0.029 | - |
| `tests/auth/test_auth.py::test_bcrypt_hashing_and_verification` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_legacy_pbkdf2_compatibility_and_transparent_rehash` |  | `pytest` | `passed` | 0.101 | - |
| `tests/auth/test_auth.py::test_validate_email_id_logic` | Unit test for validate_email_id validator. | `pytest` | `passed` | 0.002 | - |
| `tests/auth/test_auth.py::test_login_rejects_invalid_email_ids` | Test that login endpoint rejects invalid email formats with 422 validation error. | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_auth.py::test_register_rejects_invalid_email_ids` | Test that register endpoint rejects invalid email formats with 422 validation error. | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth.py::test_login_authentication_with_valid_and_invalid_credentials` | Test login authenticates valid email IDs and rejects unregistered/incorrect credentials. | `pytest` | `passed` | 0.02 | - |
| `tests/auth/test_auth.py::test_doctor_registration_rejects_existing_staff_email` | Test that doctor email registration rejects emails already registered to login-enabled staff (Issue #36). | `pytest` | `passed` | 0.019 | - |
| `tests/auth/test_auth.py::test_doctor_google_auth_rejects_existing_staff_email` | Test that Google OAuth auto-registration rejects emails registered to login-enabled staff (Issue #36). | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_auth.py::test_doctor_change_password_requires_current_password` | Test that doctors (and any account where must_change_password is False) must provide current_password. | `pytest` | `passed` | 0.027 | - |
| `tests/auth/test_auth_validation.py::test_validate_email_id_valid_cases` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_validate_email_id_rejections` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_validate_password_strength_valid` |  | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_validation.py::test_validate_password_strength_rejections` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_sanitize_full_name` |  | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_validation.py::test_sanitize_phone` |  | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_validation.py::test_token_generation_and_hashing` |  | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_validation.py::test_jwt_access_token_claims` |  | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_validation.py::test_dummy_bcrypt_hash_constant_time` |  | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_validation.py::test_register_endpoint_rejects_weak_passwords` |  | `pytest` | `passed` | 0.01 | - |
| `tests/auth/test_auth_validation.py::test_register_endpoint_sanitizes_full_name_and_phone` |  | `pytest` | `passed` | 0.019 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_login_calls_dummy_hash_on_missing_user` |  | `pytest` | `passed` | 0.005 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_login_calls_dummy_hash_for_google_account` |  | `pytest` | `passed` | 0.005 | - |
| `tests/auth/test_auth_validation.py::test_auth_service_register_defensive_validation` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth_verification.py::test_layer1_email_rfc_and_boundary_cases` | Validates standard, subdomain, and + tag emails; normalizes case/whitespace; | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer1_password_policy_boundaries` | Validates password strength policy: | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer1_token_hashing_and_constant_time_compare` | Validates token generation entropy, SHA-256 storage hashing, and constant-time comparison. | `pytest` | `passed` | 0.0 | - |
| `tests/auth/test_auth_verification.py::test_layer2_end_to_end_registration_and_verification` | POST /register -> POST /verify-email -> GET /me | `pytest` | `passed` | 0.026 | - |
| `tests/auth/test_auth_verification.py::test_layer2_token_expiration_and_replay_prevention` | Expired token returns 400; reusing consumed token returns 400; | `pytest` | `passed` | 0.035 | - |
| `tests/auth/test_auth_verification.py::test_layer2_superseded_token_after_resend_has_actionable_error` | Submitting an older OTP after resend returns 400 indicating the token was superseded, | `pytest` | `passed` | 0.029 | - |
| `tests/auth/test_auth_verification.py::test_layer2_brute_force_and_rate_limiting` | Repeated failed verification attempts (5 failed attempts) invalidates the token. | `pytest` | `passed` | 0.054 | - |
| `tests/auth/test_auth_verification.py::test_layer2_cross_provider_collision_handling` | Registering an email already linked to Google requires Google login. | `pytest` | `passed` | 0.038 | - |
| `tests/auth/test_auth_verification.py::test_layer2_error_sanitization_no_internal_leaks` | Simulated DB failure rolls back cleanly (0 orphaned records) and returns | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_auth_verification.py::test_layer3_transaction_rollback_on_partial_failure` | Monkeypatch Tenant creation or token insertion to fail mid-transaction; | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_auth_verification.py::test_layer3_concurrent_duplicate_email_registration` | Fire simultaneous registration requests with identical email across concurrent threads. | `pytest` | `passed` | 0.04 | - |
| `tests/auth/test_auth_verification.py::test_layer3_concurrent_same_name_tenant_slug_collision` | Register 10 doctors named 'Dr. Same Name' with distinct emails; | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_auth_verification.py::test_layer1_email_service_backends` | Verify MemoryEmailBackend and ConsoleEmailBackend record verification emails. | `pytest` | `passed` | 0.001 | - |
| `tests/auth/test_auth_verification.py::test_layer3_email_service_failure_resilience` | Simulate SMTP timeout/connection error; verify tenacity retry executes 3 times before raising. | `pytest` | `passed` | 1.567 | - |
| `tests/auth/test_auth_verification.py::test_layer2_unverified_account_reregistration_allowed_until_verified` | Bug 1 regression test: | `pytest` | `passed` | 0.039 | - |
| `tests/auth/test_auth_verification.py::test_registration_delivery_status_success` | Registration with successful email delivery returns verification_email_sent=True | `pytest` | `passed` | 0.025 | - |
| `tests/auth/test_auth_verification.py::test_registration_delivery_status_provider_failure_and_exception` | Registration returns 201 immediately with verification_email_queued=True while | `pytest` | `passed` | 0.024 | - |
| `tests/auth/test_auth_verification.py::test_resend_verification_async_provider_failure_preserves_code` | Resend returns 200 immediately without blocking on provider I/O; when the background | `pytest` | `passed` | 0.022 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_login_sets_httponly_access_and_refresh_cookies` | Verify POST /auth/login sets HttpOnly, SameSite=Lax cookies and authenticates GET /auth/me without Authorization header. | `pytest` | `passed` | 0.016 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_refresh_rotates_token_and_detects_replay` | Verify POST /auth/refresh rotates refresh tokens within the family and revokes the entire family on replay. | `pytest` | `passed` | 0.025 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_expired_refresh_token_rejected_and_clears_cookies` | Expired refresh token returns 401 and clears cookies. | `pytest` | `passed` | 0.016 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_logout_revokes_refresh_family_and_clears_cookies` | Verify POST /auth/logout clears cookies, revokes refresh family, and rejects subsequent /auth/refresh. | `pytest` | `passed` | 0.018 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_password_change_revokes_existing_refresh_tokens` | Verify changing password revokes pre-change refresh tokens and increments token_version for both doctors and staff. | `pytest` | `passed` | 0.023 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_staff_cookie_refresh_and_access_revocation` | Verify staff login uses HttpOnly cookies, rotates on /refresh, and revokes on password reset or can_login=False. | `pytest` | `passed` | 0.045 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_bearer_header_still_authenticates_alongside_cookie_mode` | Verify mobile/API Authorization: Bearer header authenticates when no cookie is present and takes precedence. | `pytest` | `passed` | 0.016 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_register_with_email_verification_required_defers_cookies_and_refresh_token` | P5-QA-003: Unverified registration with REQUIRE_EMAIL_VERIFICATION=True must not issue cookies or RefreshToken. | `pytest` | `passed` | 0.019 | - |
| `tests/auth/test_cookie_refresh_auth.py::test_cookie_csrf_protection_on_refresh_and_logout` | P5-QA-004: Cross-site Origin/Referer/Sec-Fetch-Site and missing SameSite=None headers are blocked with 403. | `pytest` | `passed` | 0.031 | - |
| `tests/auth/test_email_verification_models.py::test_doctor_email_verification_and_lockout_fields` | Test Doctor model email verification and lockout fields and defaults. | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_email_verification_models.py::test_email_verification_token_lifecycle_and_cascade` | Test EmailVerificationToken creation, relationships, and cascade deletion. | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_email_verification_models.py::test_alembic_migration_010_upgrade_and_downgrade` | Test Alembic migration 010 forward upgrade with backfill and reverse downgrade. | `pytest` | `passed` | 0.062 | - |
| `tests/auth/test_email_verification_models.py::test_alembic_migration_012_upgrade_and_downgrade` | Test Alembic migration 012 forward upgrade adding reset index and reverse downgrade. | `pytest` | `passed` | 0.128 | - |
| `tests/auth/test_email_verification_models.py::test_login_lockout_google_unverified_and_token_revocation` | Verify Phase 3 auth hardening: password login lockout, Google email_verified check, and JWT revocation on password reset. | `pytest` | `passed` | 0.055 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_sends_email` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_nonexistent_email_no_leak` |  | `pytest` | `passed` | 0.006 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_inactive_account_no_leak` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_60s_cooldown` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset.py::test_forgot_password_google_only_account_sends_email` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_password_reset.py::test_reset_password_valid_otp` |  | `pytest` | `passed` | 0.013 | - |
| `tests/auth/test_password_reset.py::test_reset_password_valid_url_token` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset.py::test_reset_password_expired_token` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_password_reset.py::test_reset_password_already_used_token` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_password_reset.py::test_reset_password_wrong_code_increments_attempts` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset.py::test_reset_password_5_failures_invalidates_all_tokens` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset.py::test_reset_password_same_as_current_rejected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset.py::test_reset_password_weak_password_rejected` |  | `pytest` | `passed` | 0.007 | - |
| `tests/auth/test_password_reset.py::test_reset_password_auto_login_returns_jwt` |  | `pytest` | `passed` | 0.016 | - |
| `tests/auth/test_password_reset.py::test_reset_password_clears_lockout` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset.py::test_reset_does_not_affect_email_verification_tokens` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset.py::test_concurrent_reset_requests` |  | `pytest` | `passed` | 0.032 | - |
| `tests/auth/test_password_reset.py::test_reset_password_email_delivery_failure_503` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset.py::test_increment_doctor_failed_attempts_is_atomic` | Atomic SQL increment preserves DB counter even if in-memory instance attribute is stale. | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_happy_path` |  | `pytest` | `passed` | 0.019 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_nonexistent_email_anti_enumeration` |  | `pytest` | `passed` | 0.015 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_inactive_doctor_anti_enumeration` |  | `pytest` | `passed` | 0.014 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_invalid_email_format_422` |  | `pytest` | `passed` | 0.009 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_domain_cooldown_429` |  | `pytest` | `passed` | 0.018 | - |
| `tests/auth/test_password_reset_routes.py::test_forgot_password_route_slowapi_rate_limit` |  | `pytest` | `passed` | 0.031 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_valid_otp` |  | `pytest` | `passed` | 0.026 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_valid_url_token_without_email` |  | `pytest` | `passed` | 0.016 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_missing_code_and_token_422` |  | `pytest` | `passed` | 0.008 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_invalid_code_400` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_expired_token_400` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_reused_token_400` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_same_as_current_password_400` |  | `pytest` | `passed` | 0.012 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_weak_password_400` |  | `pytest` | `passed` | 0.011 | - |
| `tests/auth/test_password_reset_routes.py::test_reset_password_route_slowapi_rate_limit` |  | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_health_and_models.py::test_root_health` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health` |  | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_connected` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_health_and_models.py::test_api_v1_health_database_disconnected` |  | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_health_and_models.py::test_cors_headers` |  | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_health_and_models.py::test_openapi_schema_contains_expected_routes` |  | `pytest` | `passed` | 0.115 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_health_and_models.py::test_production_settings_validation` |  | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 5.519 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 2.959 | - |
| `tests/core/test_productionization.py::test_security_headers_present_on_response` | Verify that all production security headers are injected. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_productionization.py::test_request_id_correlation` | Verify that X-Request-Id header is propagated or auto-generated. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_productionization.py::test_idempotency_key_appointment_creation` | Verify that posting with identical Idempotency-Key returns cached response without duplicate conflicts. | `pytest` | `passed` | 0.023 | - |
| `tests/core/test_productionization.py::test_idempotency_key_rejects_mismatched_payload` | Reusing an Idempotency-Key with a different payload must be rejected with 422. | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_productionization.py::test_idempotency_key_validation_errors` | Blank or oversized Idempotency-Key headers must be rejected with 400. | `pytest` | `passed` | 0.011 | - |
| `tests/core/test_productionization.py::test_idempotency_key_expired_record_allows_reuse` | Once an idempotency record expires, the key may be reused safely. | `pytest` | `passed` | 0.018 | - |
| `tests/core/test_productionization.py::test_idempotency_key_tenant_isolation_and_failed_validation_not_poisoned` | Different doctors may use the same Idempotency-Key; failed validation does not lock the key. | `pytest` | `passed` | 0.022 | - |
| `tests/core/test_productionization.py::test_idempotency_key_concurrent_requests_safe` | Concurrent submissions with the same Idempotency-Key create only one appointment and replay cleanly. | `pytest` | `passed` | 0.041 | - |
| `tests/core/test_productionization.py::test_idempotency_race_integrity_error_recovery` | Simulate a concurrent insert winning between initial lookup and flush. | `pytest` | `passed` | 0.007 | - |
| `tests/core/test_productionization.py::test_public_slot_caching_and_invalidation` | Verify that public available slots query uses TTL cache and invalidates on schedule change. | `pytest` | `passed` | 0.056 | - |
| `tests/core/test_productionization.py::test_database_pool_pre_ping_and_session_creation` | Verify database engine uses pool_pre_ping=True and create_session_with_retry creates a clean session. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_productionization.py::test_jwt_uses_token_version_claim_and_uploads_sanitize_images` | Verify doctor JWT uses integer 'token_version' (no 'tv') and avatar/logo uploads use Pillow sanitization. | `pytest` | `passed` | 0.04 | - |
| `tests/core/test_productionization.py::test_purge_expired_idempotency_records_respects_batch_size_and_active_rows` | Verify expired idempotency rows are deleted in bounded batches while active rows survive. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_productionization.py::test_slot_cache_uses_redis_when_configured_and_falls_back` | Verify O(1) versioned slot cache uses Redis INCR when available and falls back to memory on error. | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_proxy_and_security_headers.py::test_production_cors_validation` | Verify production settings validate and protect CORS_ORIGINS. | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_resolution` | Verify get_client_ip accurately parses trusted proxy headers. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_ignores_spoofed_headers_when_untrusted` | When TRUSTED_PROXY_COUNT <= 0, X-Forwarded-For and X-Real-IP headers are ignored. | `pytest` | `passed` | 0.0 | - |
| `tests/core/test_proxy_and_security_headers.py::test_limiter_uses_moving_window_strategy` | Rate limiter must use moving-window strategy to prevent boundary burst exploits. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_get_client_ip_trusted_proxy_count_anti_spoofing` | When TRUSTED_PROXY_COUNT=1 (production default), client-spoofed leftmost XFF hops are ignored. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_proxy_and_security_headers.py::test_cors_preflight_and_access_control` | Verify CORS headers for authorized origins and rejection of unauthorized origins. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_proxy_and_security_headers.py::test_proxy_and_tls_artifacts_exist` | Ensure production proxy files, templates, and certificates are present. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_health_check_observability_fields` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_rate_limit_and_logging.py::test_auth_login_rate_limiting_triggers_429` |  | `pytest` | `passed` | 0.035 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_init_with_empty_dsn` | Ensure init_sentry returns False and does not raise exception when DSN is empty. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_logger_setup_and_levels` | Ensure setup_logging and get_logger configure and return bound structlog loggers. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_rate_limit_and_logging.py::test_request_logs_include_actor_context_and_clear_after_request` | Ensure authenticated requests bind actor_type/actor_id/actor_role to HTTP logs and clear context afterwards. | `pytest` | `passed` | 0.019 | - |
| `tests/core/test_rate_limit_and_logging.py::test_sentry_scrubs_phi_and_credentials_and_validates_sample_rates` | Verify Sentry hooks strip credentials/PHI and Settings validates sample rates. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_storage_and_containers.py::test_local_storage_crud` |  | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_storage_and_containers.py::test_local_storage_path_traversal_protection` |  | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_storage_and_containers.py::test_s3_storage_mocked` |  | `pytest` | `passed` | 0.101 | - |
| `tests/core/test_storage_and_containers.py::test_s3_public_custom_domain` |  | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_storage_and_containers.py::test_storage_factory_selection` |  | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_storage_and_containers.py::test_s3_config_validation` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_storage_and_containers.py::test_static_uploads_serving` |  | `pytest` | `passed` | 0.005 | - |
| `tests/core/test_storage_and_containers.py::test_upload_avatar_and_icon_security_hardening` |  | `pytest` | `passed` | 0.089 | - |
| `tests/core/test_storage_and_containers.py::test_avatar_and_icon_persist_canonical_storage_keys_for_s3` | Verify avatars and app icons persist canonical storage keys and resolve dynamic URLs on read. | `pytest` | `passed` | 0.024 | - |
| `tests/profile/test_profile_and_public.py::test_doctor_profile_flow_and_public_sync` |  | `pytest` | `passed` | 0.051 | - |
| `tests/profile/test_profile_and_public.py::test_public_practice_not_found` |  | `pytest` | `passed` | 0.006 | - |
| `tests/profile/test_profile_and_public.py::test_disabled_service_rejected` |  | `pytest` | `passed` | 0.009 | - |
| `tests/profile/test_profile_and_public.py::test_profile_mutations_require_clinic_owner_and_auth` |  | `pytest` | `passed` | 0.02 | - |
| `tests/profile/test_profile_and_public.py::test_profile_update_trims_whitespace_and_validates_avatar_mime` |  | `pytest` | `passed` | 0.014 | - |
| `tests/profile/test_profile_and_public.py::test_inactive_tenant_and_disabled_reports_rejected_on_public_routes` |  | `pytest` | `passed` | 0.017 | - |
| `tests/profile/test_profile_and_public.py::test_public_practitioners_filters_non_doctors_and_inactive_staff` |  | `pytest` | `passed` | 0.023 | - |
| `tests/profile/test_profile_and_public.py::test_public_booking_practitioner_selection_and_idempotency` | Verify Issue #99 multi-doctor guards, malformed staff_id 400, DB idempotency replay, and cancel-rebook. | `pytest` | `passed` | 0.048 | - |
| `tests/test_appointment_overlap.py::test_adjacent_slots_no_collision` | Adjacent intervals [10:00, 10:30) and [10:30, 11:00) must both succeed. | `pytest` | `passed` | 0.036 | - |
| `tests/test_appointment_overlap.py::test_tail_overlap_rejected_with_409` | Existing: 10:00-11:00. Attempt: 10:30-11:30 (Tail overlap). Must return 409. | `pytest` | `passed` | 0.019 | - |
| `tests/test_appointment_overlap.py::test_head_overlap_rejected_with_409` | Existing: 10:00-11:00. Attempt: 09:30-10:30 (Head overlap). Must return 409. | `pytest` | `passed` | 0.018 | - |
| `tests/test_appointment_overlap.py::test_enclosed_interval_rejected_with_409` | Existing: 10:00-11:00. Attempt: 10:15-10:45 (Enclosed sub-interval). Must return 409. | `pytest` | `passed` | 0.018 | - |
| `tests/test_appointment_overlap.py::test_enclosing_interval_rejected_with_409` | Existing: 10:15-10:45. Attempt: 10:00-11:00 (Enclosing super-interval). Must return 409. | `pytest` | `passed` | 0.017 | - |
| `tests/test_appointment_overlap.py::test_same_time_different_practitioners_allowed` | Two different staff doctors can both be booked at overlapping times. | `pytest` | `passed` | 0.022 | - |
| `tests/test_appointment_overlap.py::test_cancelled_appointment_does_not_block_overlapping_slot` | A cancelled appointment frees the time window for overlapping bookings. | `pytest` | `passed` | 0.025 | - |
| `tests/test_appointment_overlap.py::test_completed_appointment_blocks_overlapping_slot` | Completed appointments occupied practitioner time and must block overlapping slots. | `pytest` | `passed` | 0.014 | - |
| `tests/test_appointment_overlap.py::test_reschedule_overlapping_slot_rejected` | Rescheduling to an overlapping slot occupied by another appointment must return 409. | `pytest` | `passed` | 0.023 | - |
| `tests/test_appointment_overlap.py::test_reschedule_to_own_slot_succeeds` | Rescheduling an appointment to its own slot (or sub-slot) ignores itself. | `pytest` | `passed` | 0.027 | - |
| `tests/test_appointment_overlap.py::test_database_trigger_blocks_raw_overlapping_insert` | Raw insert directly into DB bypassing application layer triggers SQLite IntegrityError. | `pytest` | `passed` | 0.01 | - |
| `tests/test_appointment_overlap.py::test_database_trigger_blocks_raw_overlapping_update` | Raw update directly into DB to overlap an existing appointment triggers SQLite IntegrityError. | `pytest` | `passed` | 0.012 | - |
| `tests/test_appointment_overlap.py::test_lock_doctor_for_scheduling_uses_for_update_on_postgres` | On PostgreSQL, lock_doctor_for_scheduling issues SELECT ... FOR UPDATE on Doctor. | `pytest` | `passed` | 0.001 | - |
| `tests/test_appointment_overlap.py::test_lock_doctor_for_scheduling_noop_on_sqlite_and_called_once_per_booking` | Verify lock helper is a no-op on SQLite and invoked once per _stage_appointment. | `pytest` | `passed` | 0.012 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_isolation_and_partial_update` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_blank_clinic_name` |  | `pytest` | `passed` | 0.088 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_upload_is_atomic_and_rejects_svg` |  | `pytest` | `passed` | 0.022 | - |
| `tests/test_clinic_settings.py::test_staff_can_read_clinic_settings_but_cannot_mutate` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_invalid_email_and_unsafe_logo_url` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_ignores_spoofed_filename_extension` |  | `pytest` | `passed` | 0.014 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_rejects_empty_file_and_spoofed_magic_bytes` |  | `pytest` | `passed` | 0.031 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_path_traversal_logo_url` |  | `pytest` | `passed` | 0.028 | - |
| `tests/test_clinic_settings.py::test_clinic_logo_rejects_oversized_file_and_accepts_parameterized_content_type` |  | `pytest` | `passed` | 0.034 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_missing_tenant_returns_404` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_clear_vs_reset_phone_and_email` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_null_clinic_name_and_malformed_logo_paths` |  | `pytest` | `passed` | 0.025 | - |
| `tests/test_clinic_settings.py::test_normalizing_legacy_logo_path_does_not_delete_active_file_and_resolves_auth_me` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_cross_tenant_logo_reference` |  | `pytest` | `passed` | 0.022 | - |
| `tests/test_clinic_settings.py::test_staff_clinic_settings_does_not_leak_owner_personal_contact_when_unset` |  | `pytest` | `passed` | 0.014 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_foreign_tenant_logo_key` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_edge_cases.py::test_staff_create_rejects_whitespace_only_required_fields` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_edge_cases.py::test_staff_update_rejects_whitespace_only_when_provided` |  | `pytest` | `passed` | 0.0 | - |
| `tests/test_edge_cases.py::test_appointment_create_rejects_blank_patient_name_and_invalid_time_or_gender` |  | `pytest` | `passed` | 0.0 | - |
| `tests/test_edge_cases.py::test_staff_search_escapes_sql_like_wildcards` |  | `pytest` | `passed` | 0.015 | - |
| `tests/test_edge_cases.py::test_appointments_pagination_out_of_range_and_inverted_dates` |  | `pytest` | `passed` | 0.03 | - |
| `tests/test_edge_cases.py::test_unknown_user_type_in_jwt_rejected` |  | `pytest` | `passed` | 0.015 | - |
| `tests/test_edge_cases.py::test_boolean_token_version_rejected_for_staff` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_edge_cases.py::test_staff_must_change_password_blocked_on_portal_routes` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_edge_cases.py::test_get_db_rolls_back_on_exception` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_clinic_admin_identity_and_empty_practitioners` |  | `pytest` | `passed` | 0.041 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_booking_requires_staff_id_and_clinic_wide_leave_blocks_doctors` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_complete_appointment_restricted_to_assigned_staff_doctor_only` |  | `pytest` | `passed` | 0.041 | - |
| `tests/test_issue99_remove_primary_doctor.py::test_migration_019_backfills_legacy_appointments_and_downgrades` |  | `pytest` | `passed` | 0.129 | - |
| `tests/test_migrations_populated.py::test_populated_sqlite_migration_017_through_head_and_overlap_triggers` | Seed data pre-017 on SQLite, upgrade 017 -> 023 -> head, verify triggers & downgrade/re-upgrade. | `pytest` | `passed` | 0.252 | - |
| `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint` | Runs against PostgreSQL when TEST_DATABASE_URL uses postgresql (as in CI). | `pytest` | `skipped` | 0.001 | - |
| `tests/test_migrations_populated.py::test_make_alembic_cfg_escapes_percent_encoded_url` | Verify _make_alembic_cfg preserves URLs containing percent-encoded password characters. | `pytest` | `passed` | 0.001 | - |
| `tests/test_migrations_populated.py::test_postgres_offline_ddl_generation_027_and_downgrade` | Verify migration 027 emits clean PostgreSQL DDL in offline SQL mode (no SQLite leakage). | `pytest` | `passed` | 0.014 | - |
| `tests/test_migrations_populated.py::test_postgres_offline_ddl_generation_028_and_downgrade` | Verify migration 028 emits clean PostgreSQL DDL for refresh_tokens in offline SQL mode. | `pytest` | `passed` | 0.098 | - |
| `tests/test_migrations_populated.py::test_sqlite_head_matches_refresh_token_metadata` | P5-QA-005: Verify migration 028 schema matches RefreshToken SQLAlchemy metadata via Alembic compare_metadata. | `pytest` | `passed` | 0.132 | - |
| `tests/test_migrations_populated.py::test_postgres_offline_ddl_chain_024_to_head` | P5-QA-005: Verify 024 -> head (028) PostgreSQL offline DDL generation completes cleanly. | `pytest` | `passed` | 0.009 | - |
| `tests/test_multi_doctor_appointments.py::test_concurrent_booking_multiple_doctors_same_time_slot` | Core requirement verification: | `pytest` | `passed` | 0.038 | - |
| `tests/test_multi_doctor_appointments.py::test_same_doctor_collision_rejected_with_409` | A single doctor (primary or staff) cannot be double-booked in the same slot. | `pytest` | `passed` | 0.018 | - |
| `tests/test_multi_doctor_appointments.py::test_cancelled_appointment_frees_slot_for_that_doctor` | Cancelling an appointment allows that specific doctor to be booked again. | `pytest` | `passed` | 0.023 | - |
| `tests/test_multi_doctor_appointments.py::test_practitioners_list_endpoints` | Verify GET /doctor/practitioners and GET /public/tenants/{slug}/practitioners | `pytest` | `passed` | 0.016 | - |
| `tests/test_multi_doctor_appointments.py::test_multi_doctor_slot_availability_engine` | Total capacity = 2 (active staff doctors). Slot 10:00 stays available until ALL 2 doctors are booked! | `pytest` | `passed` | 0.016 | - |
| `tests/test_multi_doctor_appointments.py::test_calendar_and_appointments_doctor_filtering` | Verify /doctor/calendar and /doctor/appointments filter by staff_id. | `pytest` | `passed` | 0.035 | - |
| `tests/test_multi_doctor_appointments.py::test_reschedule_allows_concurrent_slots_across_doctors` | Rescheduling an appointment for staff1 to a slot already occupied by | `pytest` | `passed` | 0.025 | - |
| `tests/test_multi_doctor_appointments.py::test_staff_doctor_overlapping_interval_collision` | Attempting overlapping bookings for the same staff doctor must be rejected with 409. | `pytest` | `passed` | 0.032 | - |
| `tests/test_multi_doctor_appointments.py::test_concurrent_different_doctors_overlapping_intervals_allowed` | Overlapping intervals across different practitioners in the same clinic are allowed. | `pytest` | `passed` | 0.02 | - |
| `tests/test_professional_practices_edge_cases.py::test_escape_ilike_escapes_wildcards` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_repository_tenant_isolation_and_pagination` |  | `pytest` | `passed` | 0.013 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_search_escapes_ilike_wildcards` |  | `pytest` | `passed` | 0.022 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_endpoint_pagination_and_total_header` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_service_accepts_injected_repository` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_professional_practices_edge_cases.py::test_transactional_context_manager_commits_and_rolls_back` |  | `pytest` | `passed` | 0.011 | - |
| `tests/test_professional_practices_edge_cases.py::test_centralized_exception_handlers_format_and_safety` |  | `pytest` | `passed` | 0.005 | - |
| `tests/test_professional_practices_edge_cases.py::test_input_validation_edge_cases` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_professional_practices_edge_cases.py::test_rbac_and_security_headers` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_professional_practices_edge_cases.py::test_appointment_repository_and_indexes` |  | `pytest` | `passed` | 0.012 | - |
| `tests/test_scalability_and_best_practices.py::test_o1_kpi_pagination_and_date_bounds` | Verify page_size=1 KPI queries return exact totals and invalid bounds are rejected. | `pytest` | `passed` | 0.029 | - |
| `tests/test_scalability_and_best_practices.py::test_appointments_list_avoids_n_plus_one_queries` | Ensure listing appointments eager-loads doctor/staff without N+1 queries. | `pytest` | `passed` | 0.023 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_populates_and_invalidates_on_booking` | Verify public slot availability caches reads and invalidates immediately on mutation. | `pytest` | `passed` | 0.042 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_list_avoids_n_plus_one_and_enforces_pagination_bounds` | Ensure staff roster listing stays query-bounded at scale and validates pagination bounds. | `pytest` | `passed` | 0.025 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_summary_and_sensitive_field_masking_rbac` | Verify staff summary query bounds, HR field masking for non-owners, and owner-only mutations. | `pytest` | `passed` | 0.036 | - |
| `tests/test_scalability_and_best_practices.py::test_staff_reset_password_edge_cases` | Verify reset-code endpoint rejects non-login staff and cross-tenant/nonexistent IDs. | `pytest` | `passed` | 0.017 | - |
| `tests/test_scalability_and_best_practices.py::test_slot_cache_thread_safety_under_concurrent_rw_and_invalidation` | Verify concurrent reads, writes, and doctor-scoped invalidations do not raise RuntimeError. | `pytest` | `passed` | 0.005 | - |
| `tests/test_scalability_and_best_practices.py::test_calendar_31_day_avoids_n_plus_one_queries` | Ensure a 31-day future calendar request executes O(1) SQL queries and computes accurate slots. | `pytest` | `passed` | 0.032 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff` | Warm GET /public/tenants/{slug}/available-slots executes 0 SQL queries on cache hit (clinic & staff). | `pytest` | `passed` | 0.019 | - |
| `tests/test_scalability_and_best_practices.py::test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache` | Malformed ?staff_id=bad-id returns 400 with 0 DB queries and 0 cache reads/writes. | `pytest` | `passed` | 0.008 | - |
| `tests/test_scalability_and_best_practices.py::test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic` | invalidate_slot_cache bumps version counter in O(1) without SCAN and invalidates clinic + staff keys. | `pytest` | `passed` | 0.001 | - |
| `tests/test_scalability_and_best_practices.py::test_slug_cache_invalidated_on_clinic_settings_update` | Clinic settings update invalidates slug cache and triggers best-effort ISR revalidation. | `pytest` | `passed` | 0.02 | - |
| `tests/test_scalability_and_best_practices.py::test_slot_cache_skips_stale_write_when_version_changes_during_db_query` | QA-P2-01: Concurrent invalidation during generate_available_slots must prevent | `pytest` | `passed` | 0.014 | - |
| `tests/test_scalability_and_best_practices.py::test_invalidate_slug_cache_none_clears_redis_and_memory_in_o1` | QA-P2-02: invalidate_slug_cache(None) clears both Redis and in-memory slug entries in O(1) | `pytest` | `passed` | 0.001 | - |
| `tests/test_scalability_and_best_practices.py::test_keyset_cursor_pagination_no_duplicates_or_skips` | Phase 3 (#87 S5): Keyset cursor pagination across appointments sharing identical | `pytest` | `passed` | 0.029 | - |
| `tests/test_scalability_and_best_practices.py::test_invalid_appointment_cursor_returns_400` | Phase 3 (#87 S5): Malformed or tampered pagination cursors return 400 Bad Request. | `pytest` | `passed` | 0.029 | - |
| `tests/test_scalability_and_best_practices.py::test_purge_expired_verification_tokens_batch_and_active_safety` | Phase 3 (#87 S5): purge_expired_verification_tokens deletes only expired tokens up to | `pytest` | `passed` | 0.01 | - |
| `tests/test_scalability_and_best_practices.py::test_database_pool_and_connect_timeout_settings` | Phase 3 (#90 / #87 S3): Verify DB_POOL_TIMEOUT and DB_CONNECT_TIMEOUT defaults exist. | `pytest` | `passed` | 0.002 | - |
| `tests/test_scalability_and_best_practices.py::test_best_effort_token_purge_savepoint_preserves_outer_transaction` | Phase 3 QA F-01 regression: _best_effort_purge_verification_tokens runs inside a | `pytest` | `passed` | 0.011 | - |
| `tests/test_staff.py::test_create_doctor_staff_member` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff.py::test_create_and_list_staff` |  | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff.py::test_staff_search_and_filter` |  | `pytest` | `passed` | 0.03 | - |
| `tests/test_staff.py::test_staff_update_and_delete` |  | `pytest` | `passed` | 0.027 | - |
| `tests/test_staff.py::test_staff_edit_profile_comprehensive` |  | `pytest` | `passed` | 0.156 | - |
| `tests/test_staff.py::test_staff_multi_tenant_isolation` |  | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff.py::test_summary_metrics` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_staff.py::test_staff_phone_and_email_validation` |  | `pytest` | `passed` | 0.063 | - |
| `tests/test_staff.py::test_staff_username_at_symbol_normalization` |  | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff.py::test_staff_update_email_collision_prevented` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_staff.py::test_staff_doctor_speciality_creation_and_update` |  | `pytest` | `passed` | 0.026 | - |
| `tests/test_staff.py::test_delete_staff_with_active_appointments_blocked` | Test (#26): Cannot delete a staff member who has active (BOOKED) appointments. | `pytest` | `passed` | 0.017 | - |
| `tests/test_staff.py::test_delete_staff_with_completed_appointments_blocked` | Test (#26): Cannot delete a staff member who has completed consultations to preserve clinical records. | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff.py::test_delete_staff_after_cancellation_or_no_appointments_succeeds` | Test (#26): Deleting a staff doctor with only cancelled appointments (or 0 appointments) succeeds. | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff.py::test_clinic_owner_sees_compensation_and_notes` | Test (#33): Clinic owner can view compensation, emergency contact, and notes. | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff.py::test_case_insensitive_username_uniqueness_enforced` | Issue #35 & #69: Staff username uniqueness must be strictly case-insensitive, | `pytest` | `passed` | 0.024 | - |
| `tests/test_staff.py::test_case_insensitive_login_email_uniqueness_enforced` | Issue #35: Staff login-enabled emails must be strictly case-insensitive unique. | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff.py::test_create_and_update_staff_rejects_existing_doctor_email` | Test that creating or updating a staff member rejects emails of registered doctors (Issue #36). | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff.py::test_migration_015_deduplicates_case_colliding_usernames_and_login_emails` | Test that Migration 015 upgrade() safely drops idx_staff_username first and deduplicates collisions. | `pytest` | `passed` | 0.002 | - |
| `tests/test_staff.py::test_staff_optional_phone_create_and_clear` | Issue #105: Staff can be created without phone and phone can be cleared on update. | `pytest` | `passed` | 0.03 | - |
| `tests/test_staff.py::test_suggest_staff_username_and_edge_cases` | Issue #108: Automatic & unique Staff User ID generation endpoint and edge cases. | `pytest` | `passed` | 0.062 | - |
| `tests/test_staff_auth.py::test_create_staff_with_login_credentials` |  | `pytest` | `passed` | 0.026 | - |
| `tests/test_staff_auth.py::test_create_staff_login_validation_failures` |  | `pytest` | `passed` | 0.033 | - |
| `tests/test_staff_auth.py::test_staff_login_and_me_endpoint` |  | `pytest` | `passed` | 0.032 | - |
| `tests/test_staff_auth.py::test_staff_login_wrong_password_and_inactive` |  | `pytest` | `passed` | 0.028 | - |
| `tests/test_staff_auth.py::test_staff_cannot_perform_admin_mutations` |  | `pytest` | `passed` | 0.039 | - |
| `tests/test_staff_auth.py::test_doctor_admin_reset_staff_password_removed` | Issue #97 Phase 2: Owner-triggered password reset endpoint is removed. | `pytest` | `passed` | 0.014 | - |
| `tests/test_staff_auth.py::test_portal_type_strict_enforcement` |  | `pytest` | `passed` | 0.041 | - |
| `tests/test_staff_auth.py::test_staff_username_candidate_generator` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_staff_auth.py::test_staff_username_collision_resolution` |  | `pytest` | `passed` | 0.026 | - |
| `tests/test_staff_auth.py::test_custom_username_validation_and_collision` |  | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff_auth.py::test_token_version_invalidation_on_password_reset` |  | `pytest` | `passed` | 0.045 | - |
| `tests/test_staff_auth.py::test_staff_token_without_token_version_claim_rejected` | Issue #34: Staff tokens without token_version claim must be rejected with 401. | `pytest` | `passed` | 0.018 | - |
| `tests/test_staff_auth.py::test_staff_case_insensitive_login_resolution` | Issue #35: Staff login by User ID (with or without leading @) or email | `pytest` | `passed` | 0.035 | - |
| `tests/test_staff_auth.py::test_must_change_password_enforcement_and_clearance` | Test Issue #37 (legacy must_change_password=True compatibility): | `pytest` | `passed` | 0.057 | - |
| `tests/test_staff_auth.py::test_can_login_toggle_without_password_and_code_invalidation` | Phase 2: can_login off->on needs no password; on->off bumps token_version and invalidates reset codes. | `pytest` | `passed` | 0.022 | - |
| `tests/test_staff_auth.py::test_staff_can_only_edit_own_avatar_and_nothing_else` | Each staff member can upload and remove only their own profile image, and cannot mutate any other profile fields. | `pytest` | `passed` | 0.065 | - |
| `tests/test_staff_auth.py::test_staff_login_per_account_lockout_and_reset_unlock` | Repeated failed staff login attempts lock the account across IPs and clear on reset code issuance. | `pytest` | `passed` | 0.042 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_can_only_see_own_appointments` | Test 1: Staff doctor only receives their own appointments in list and calendar. | `pytest` | `passed` | 0.031 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_book_appointment` | Test 2: Staff doctor gets 403 Forbidden when attempting to book an appointment. | `pytest` | `passed` | 0.02 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_modify_or_reschedule_appointment` | Test 3: Staff doctor cannot modify or reschedule appointments. | `pytest` | `passed` | 0.012 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_cancel_appointment` | Test 4: Staff doctor cannot cancel appointments. | `pytest` | `passed` | 0.01 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_can_complete_own_appointment` | Test 5: Staff doctor CAN complete their own appointment. | `pytest` | `passed` | 0.015 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_staff_doctor_cannot_access_or_complete_other_doctor_appointment` | Test 6: Staff doctor gets 403 when trying to access or complete another doctor's appointment. | `pytest` | `passed` | 0.013 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_receptionist_can_book_and_cancel_appointments` | Test 7: Receptionists are NOT restricted from booking or cancelling appointments. | `pytest` | `passed` | 0.016 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_specialist_staff_doctor_classification_and_nurse_exclusion` | Test 8: Specialist roles (e.g. Cardiologist) are recognized as staff doctors; nurses are excluded. | `pytest` | `passed` | 0.014 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_non_doctor_staff_cannot_complete_any_appointment` | Test 9 (#25): Non-doctor staff (e.g. Receptionist) cannot complete any appointment. | `pytest` | `passed` | 0.011 | - |
| `tests/test_staff_doctor_appointment_restrictions.py::test_nurse_cannot_complete_appointments` | Test 10 (#25): Non-doctor nurse cannot complete appointments. | `pytest` | `passed` | 0.011 | - |
| `tests/test_staff_reset_code.py::test_reset_code_per_person_isolation_and_no_store` |  | `pytest` | `passed` | 0.037 | - |
| `tests/test_staff_reset_code.py::test_reset_code_permissions_and_eligibility` |  | `pytest` | `passed` | 0.043 | - |
| `tests/test_staff_reset_code.py::test_happy_path_initial_setup_and_login` |  | `pytest` | `passed` | 0.03 | - |
| `tests/test_staff_reset_code.py::test_reset_revokes_old_password_jwt_and_used_code` |  | `pytest` | `passed` | 0.046 | - |
| `tests/test_staff_reset_code.py::test_reset_code_time_window_acceptance_and_expiry` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_staff_reset_code.py::test_generic_400_errors_and_weak_passwords` |  | `pytest` | `passed` | 0.041 | - |
| `tests/test_staff_reset_code.py::test_rate_limits_per_ip_and_per_username_across_ips` |  | `pytest` | `passed` | 0.054 | - |
| `tests/test_staff_reset_code.py::test_no_sensitive_data_logged_and_unset_login_generic_401` |  | `pytest` | `passed` | 0.029 | - |
| `tests/test_staff_reset_code.py::test_edge_cases_status_clinic_validation_oracle_and_lockout_clear` |  | `pytest` | `passed` | 0.077 | - |
| `tests/test_staff_reset_code.py::test_concurrent_token_version_cas_blocks_second_reset` |  | `pytest` | `passed` | 0.02 | - |
| `tests/test_staff_reset_code.py::test_create_and_update_with_password_rejected_422` |  | `pytest` | `passed` | 0.021 | - |

### Git Diff Stat

```text
.../progress.md                                    |  12 +
 scripts/load-test.js                               | 404 +++++++++++++++++++--
 2 files changed, 394 insertions(+), 22 deletions(-)
```
