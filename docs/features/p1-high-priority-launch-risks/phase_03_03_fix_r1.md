# Phase 3 QA Fix Run Log (Round 1)

**Feature Slug:** `p1-high-priority-launch-risks`  
**Phase:** `03` — Daily Scheduled Maintenance Cleanup Workflow & PostgreSQL RLS Verification  
**Date:** 2026-12-14  

---

## 1. Issues Addressed & Root Causes

1. **`[LOW] (P3-QA-01)` — `test_maintenance_cleanup_under_postgres_app_user_rls` skipped locally (`psql`/`postgres`/`docker` absent, `RLS_APP_DATABASE_URL` unset):**
   - **Root Cause:** No PostgreSQL binary (`pg_ctl`, `postgres`, `psql`) or container runtime (`docker`, `podman`) is installed in this local macOS host environment (`RLS_APP_DATABASE_URL` unset), so the live PostgreSQL 16 `app_user` (`NOBYPASSRLS`) integration test in `backend/tests/test_rls_postgres.py` is skipped locally and executes in CI's PostgreSQL 16 job (`.github/workflows/ci.yml`). Locally, PostgreSQL-dialect RLS context binding (`SELECT set_config('app.tenant_id', :tid, true)`) and per-tenant transaction operation ordering inside `internal_maintenance_cleanup` lacked an executed local regression test.
   - **Resolution:** Added `test_maintenance_cleanup_postgres_rls_context_sequence` in `backend/tests/core/test_phase6_ops_and_dr.py` to execute locally and verify both (a) `set_db_tenant_context(fake_pg, tid)` under `dialect.name == "postgresql"` emits `SELECT set_config('app.tenant_id', :tid, true)` (and no-ops on `None`), and (b) `internal_maintenance_cleanup` executes in strict order: `TenantDomain` delete -> `commit` -> `Tenant.id` query -> per-tenant `set_db_tenant_context(db, tid)` strictly before `AuditEvent` delete -> `commit`. Note: live PostgreSQL 16 `FORCE RLS` + `app_user` execution remains verified in CI (`test_rls_postgres.py`).

2. **`[LOW] (P3-QA-02)` — `get_settings.cache_clear()` ran in `finally:` before `monkeypatch` fixture teardown:**
   - **Root Cause:** Both `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` (`backend/tests/core/test_phase6_ops_and_dr.py`) and `test_maintenance_cleanup_under_postgres_app_user_rls` (`backend/tests/test_rls_postgres.py`) called `monkeypatch.setenv(...)` / `monkeypatch.setattr(...)` at function fixture scope inside `try:` while calling `get_settings.cache_clear()` in `finally:`. Because pytest tears down function fixtures after the test body's `finally:` block, `cache_clear()` ran before `os.environ` was restored, relying on `conftest.py`'s `autouse` `_isolate_email_verification_setting` fixture to clear cache again afterward.
   - **Resolution:** Wrapped all `monkeypatch.setenv` and `monkeypatch.setattr` mutations in `with monkeypatch.context() as mp:` inside `try:` in both tests, so `mp` restores `os.environ` and attributes immediately upon exiting the `with` block **before** `finally: get_settings.cache_clear()` executes. Added an explicit post-context assertion in `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` verifying `(get_settings().INTERNAL_MAINTENANCE_SECRET or "") != "phase3-maint-secret-isolated-test"`.

---

## 2. Code Changes

- Modified [`backend/tests/core/test_phase6_ops_and_dr.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py):
  - Wrapped `monkeypatch` mutations in `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` inside `with monkeypatch.context() as mp:` before `finally: get_settings.cache_clear()`, and added post-`finally` cache restoration assertion.
  - Added `test_maintenance_cleanup_postgres_rls_context_sequence` (`unit` / `mock`) covering PostgreSQL `set_db_tenant_context` dialect dispatch (`SELECT set_config('app.tenant_id', :tid, true)`) and strict per-tenant RLS context + commit ordering inside `internal_maintenance_cleanup`.
- Modified [`backend/tests/test_rls_postgres.py`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_rls_postgres.py):
  - Wrapped `monkeypatch.setenv("INTERNAL_MAINTENANCE_SECRET", maint_secret)` inside `with monkeypatch.context() as mp:` inside `try:` so `os.environ` is restored prior to `finally: ... get_settings.cache_clear()`.
- Updated [`docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md) with the added Phase 3 regression test and verification results.

---

## 3. Verification & Test Results

| Check | Command | Method | Observed Outcome |
|---|---|---|---|
| Python bytecode compile | `../../backend/.venv/bin/python3 -m py_compile backend/tests/test_rls_postgres.py backend/tests/core/test_phase6_ops_and_dr.py` | `cli` | **PASS** (`exit 0`) |
| Targeted Phase 3 + DR + slug suite | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py backend/tests/test_slug_lifecycle.py -v` | `unit` / `mock` / `integration` | **13 passed, 2 skipped** in `11.78s` (the 2 skips are `test_rls_postgres.py` due to absent local PostgreSQL / unset `RLS_APP_DATABASE_URL`) |
| Polluted shell env isolation check | `INTERNAL_MAINTENANCE_SECRET="leaked-from-shell" ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -k maintenance_cleanup -v` | `unit` / `mock` | **3 passed** in `0.10s` (`test_maintenance_cleanup_workflow_yaml_validation`, `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure`, `test_maintenance_cleanup_postgres_rls_context_sequence`) |

---

## Run Telemetry & Verification (`p3_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `80a357ea-28b5-448e-95c1-965a887a642f`
- **Status:** `success`
- **Duration:** `119.69s`
- **Tokens:** input=194269, output=49555, thinking=23304, cache_read=3728070

### Tool Call Timeline

1. `run_command` (0.70s) — `ls -la docs/features/p1-high-priority-launch-risks/ && echo "---" && which pg_ctl postgres psql docker podman brew 2>&1 || true`
2. `run_command` (0.54s) — `grep -n "P3-QA\|## " docs/features/p1-high-priority-launch-risks/phase_03_02_qa_r1.md | head -n 40`
3. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_03_02_qa_r1.md`
4. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_01_03_fix_r1.md`
5. `run_command` (0.82s) — `ls -d /opt/homebrew/opt/postgresql* /Applications/Postgres* /Library/PostgreSQL* 2>/dev/null || echo "no local postgres" && echo "---" && wc -l backend/tests/test_rls_cross_tenant_helpers.py && grep -n "def test_\|dia...`
6. `read_file` (0.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_rls_cross_tenant_helpers.py`
7. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
8. `read_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_rls_postgres.py`
9. `update_steps` (16.43s) — ``
10. `edit_file` (11.41s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_rls_postgres.py`
11. `edit_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
12. `update_steps` (4.24s) — ``
13. `run_command` (18.00s) — `../../backend/.venv/bin/python3 -m py_compile backend/tests/test_rls_postgres.py backend/tests/core/test_phase6_ops_and_dr.py && ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_a...`
14. `read_file` (0.46s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
15. `write_file` (2.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_03_03_fix_r1.md`
16. `edit_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
17. `update_steps` (0.77s) — ``
18. `run_command` (0.69s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.022 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 4.592 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 4.186 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_workflow_yaml_validation` | Validate maintenance-cleanup.yml schedule, manual dispatch, secret guards, and failure checks. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` | Simulate a DB failure for one tenant during internal_maintenance_cleanup: | `pytest` | `passed` | 0.053 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_postgres_rls_context_sequence` | Verify PostgreSQL RLS context binding (`set_config('app.tenant_id', :tid, true)`) | `pytest` | `passed` | 0.016 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation` |  | `pytest` | `skipped` | 0.0 | - |
| `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls` | Verify POST /api/v1/internal/maintenance/cleanup executes cleanly via app_user (NOBYPASSRLS) | `pytest` | `skipped` | 0.0 | - |
| `tests/test_slug_lifecycle.py::test_slug_validation_rules` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_slug_lifecycle.py::test_slug_auto_suggestion_collision_chain` |  | `pytest` | `passed` | 0.009 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 0.922 | - |
| `tests/test_slug_lifecycle.py::test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit` |  | `pytest` | `passed` | 0.659 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.66 | - |
| `tests/test_slug_lifecycle.py::test_internal_tenant_resolve_secret_guard` |  | `pytest` | `passed` | 0.508 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_workflow_yaml_validation` | Validate maintenance-cleanup.yml schedule, manual dispatch, secret guards, and failure checks. | `pytest` | `passed` | 0.01 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` | Simulate a DB failure for one tenant during internal_maintenance_cleanup: | `pytest` | `passed` | 0.047 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_postgres_rls_context_sequence` | Verify PostgreSQL RLS context binding (`set_config('app.tenant_id', :tid, true)`) | `pytest` | `passed` | 0.018 | - |

### Git Diff Stat

```text
backend/app/api/routes/internal.py                 |  16 +-
 backend/tests/core/test_phase6_ops_and_dr.py       | 364 +++++++++++++++++++++
 backend/tests/test_rls_postgres.py                 | 189 +++++++++++
 .../p1-high-priority-launch-risks_summary.md       |  12 +
 .../p1-high-priority-launch-risks/testing.md       |  17 +
 5 files changed, 594 insertions(+), 4 deletions(-)
```
