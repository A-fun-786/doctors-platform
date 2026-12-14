# Phase 4 Implement Run Log: CI/CD Branch Alignment, Release Governance Tooling & Runbook Modernization

## 1. Execution Plan
1. Update `.github/workflows/ci.yml` `docker-build-push` job so GHCR login, `push: true`, and `latest` tagging run on both `refs/heads/main` and `refs/heads/production`, adding a `production` tag on `refs/heads/production` alongside immutable `sha-<short>` tags while preserving `develop` / PR build-without-push behavior and existing backend/frontend checks.
2. Create executable `scripts/check_release_branches.sh` (`chmod +x`) to inspect `develop`, `main`, and `production` (configurable via CLI `--develop`/`--main`/`--production`/`--repo` or env vars, auto-resolving `origin/<branch>` or `<branch>`), detect disjoint histories without crashing under `set -euo pipefail`, print pairwise merge-base and ahead/behind commit counts, and enforce linear reconciliation (`develop -> main -> production`) under `--verify-reconciled`.
3. Modernize `docs/production/deployment.md` and `docs/production/dr_and_cutover_runbook.md` for the live subdomain, Vercel Edge proxy (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_API_URL=""`), Upstash/Vercel KV REST (`KV_REST_API_URL`, `KV_REST_API_TOKEN`), host-only `__Host-` cookies (`COOKIE_DOMAIN=""`), `www -> apex` `308` redirect, `TRUSTED_PROXY_COUNT=2` + `xff_hop_count` verification, `app_user` (`NOBYPASSRLS`) PostgreSQL `FORCE RLS` (`030`/`031`), daily maintenance cleanup cron (`.github/workflows/maintenance-cleanup.yml`), and non-destructive release branch reconciliation.
4. Extend `backend/tests/core/test_phase6_ops_and_dr.py` with automated unit and integration tests covering CI YAML rules, runbook completeness + negative `NEXT_PUBLIC_API_URL` guard, and `scripts/check_release_branches.sh` behavior across disjoint, drifted, and reconciled git repositories.
5. Run `pytest` and `ruff check` on the modified test suite and verify `scripts/check_release_branches.sh` against the local repository.

## 2. Files Created / Modified & Key Decisions
- **Modified: [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml)**
  - Updated `Log in to GitHub Container Registry (GHCR)` (`if:`) and `Build and Push Docker Image` (`with.push`) to trigger on `github.event_name == 'push' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/production')`.
  - Updated `Docker Metadata & Tagging` to emit `latest` on pushes to `main` or `production`, `production` on pushes to `refs/heads/production`, and `sha-<short>` on all builds.
- **Created: [`scripts/check_release_branches.sh`](../../../scripts/check_release_branches.sh)**
  - Supports `--repo`, `--develop`, `--main`, `--production` (or `REPO_DIR`, `DEVELOP_REF`, `MAIN_REF`, `PRODUCTION_REF`), `--verify-reconciled`, and `--help`.
  - Resolves defaults to `origin/<branch>` if present, falling back to local `<branch>` for isolated repositories.
  - Uses `git rev-list --max-parents=0 --abbrev-commit ... | paste -sd ',' -` for portable root reporting across macOS and Linux.
  - Handles unrelated/disjoint histories safely under `set -euo pipefail` via `if merge_base="$(git merge-base ... 2>/dev/null)"; then ... else ... fi`, reporting `DISJOINT HISTORIES` and commit counts instead of aborting.
  - Under `--verify-reconciled`, enforces `git merge-base --is-ancestor <develop> <main>` and `git merge-base --is-ancestor <main> <production>` (exiting `1` on drift/disjoint histories and `0` when linearly reconciled or equal).
- **Modified: [`docs/production/deployment.md`](../../../docs/production/deployment.md)**
  - Updated header, Mermaid architecture diagram, migration notes (`001`–`031`, noting `DIRECT_DATABASE_URL` owner connection vs `app_user` `-pooler` runtime), Vercel deployment steps, and env tables.
  - Removed all stale instructions setting `NEXT_PUBLIC_API_URL` or `API_URL` to Railway/custom URLs; explicitly documented `NEXT_PUBLIC_API_URL=""` (required by `next.config.mjs` build guard).
  - Updated `TRUSTED_PROXY_COUNT` to `2`, added `COOKIE_DOMAIN=""`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `INTERNAL_MAINTENANCE_SECRET`, `RUN_MIGRATIONS_ON_STARTUP=false`, wildcard DNS `*.gosmartclinic.com`, `www` `308` redirect, `xff_hop_count` staging check, and `.github/workflows/maintenance-cleanup.yml`.
- **Modified: [`docs/production/dr_and_cutover_runbook.md`](../../../docs/production/dr_and_cutover_runbook.md)**
  - Updated `TRUSTED_PROXY_COUNT` from `1` to `2` in Section 1 and Section 5, adding staging `xff_hop_count` log verification.
  - Added Section `2.3 Non-Owner app_user PostgreSQL RLS Role Provisioning (030 / 031)` with `CREATE ROLE app_user ... NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, table/function `GRANT`s, and `GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists` / `public.rls_conflicting_staff_usernames`.
  - Replaced obsolete Section 6 (`next.config.mjs /api/:path*` rewrite and `COOKIE_DOMAIN`) with Edge proxy (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`), `NEXT_PUBLIC_API_URL=""`, `KV_REST_API_URL` / `KV_REST_API_TOKEN`, `REVALIDATE_SECRET` + `FRONTEND_REVALIDATE_URL`, host-only `__Host-` cookies (`COOKIE_DOMAIN=""`), `*.gosmartclinic.com` wildcard DNS, `www` `308` redirect, and `503` `/service-unavailable` resilience.
  - Expanded Section 7 (`Branch Governance & Reconciliation`) with non-destructive archive tags (`archive/main-pre-reconcile`, `archive/production-pre-reconcile`), `./scripts/check_release_branches.sh`, porting `fix/ai-reviewer-hardening` commits into `develop`, resolving disjoint roots, fast-forwarding `production` to `main`, and verifying with `./scripts/check_release_branches.sh --verify-reconciled`.
  - Updated Section 8.2 DR restore to verify `app_user` (`NOBYPASSRLS`) and RLS grants post-restore, added Section 9 (`Daily Scheduled Maintenance Cleanup Cron` for `.github/workflows/maintenance-cleanup.yml`), and renumbered load testing to Section 10 while preserving all existing DR markers and negative assertions.
- **Modified: [`backend/tests/core/test_phase6_ops_and_dr.py`](../../../backend/tests/core/test_phase6_ops_and_dr.py)**
  - Added `test_ci_workflow_pushes_docker_on_main_and_production`, `test_deployment_and_cutover_runbooks_post_subdomain_completeness`, and `test_check_release_branches_script_detects_drift_and_reconciled_state`.

## 3. Executed Tests & Observed Outcomes

| Test / Command | Method | Outcome | Notes |
|---|---|---|---|
| `./scripts/check_release_branches.sh` | `integration` (live local repo) | Exit `0` | Reported `origin/develop` (`5133b2b`) vs `origin/main` (`9295f0c`) `DISJOINT HISTORIES`, `origin/main` vs `origin/production` (`a090a3d`), `origin/develop` vs `origin/production`. |
| `./scripts/check_release_branches.sh --verify-reconciled` | `integration` (live local repo) | Exit `1` (expected) | Failed cleanly with `[FAIL] 'origin/develop' is NOT an ancestor of 'origin/main'` and `[FAIL] 'origin/main' is NOT an ancestor of 'origin/production'`. |
| `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/core/test_phase6_ops_and_dr.py -v` (`test_ci_and_dr_workflow_yaml_validation`) | `unit` | `PASSED` | Existing CI & DR workflow YAML checks intact. |
| `...` (`test_dr_and_cutover_runbook_completeness`) | `unit` | `PASSED` | All existing DR markers present; stale broken markers absent. |
| `...` (`test_verify_dr_restore_script_dry_check`) | `integration` | `PASSED` | Hermetic mock PostgreSQL DR restore cycle passed. |
| `...` (`test_k6_multi_scenario_smoke_run`) | `mock` | `PASSED` | k6 multi-scenario smoke run passed. |
| `...` (`test_maintenance_cleanup_workflow_yaml_validation`) | `unit` | `PASSED` | Maintenance cleanup workflow YAML checks passed. |
| `...` (`test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure`) | `mock` | `PASSED` | Maintenance cleanup isolation and structured logging passed. |
| `...` (`test_maintenance_cleanup_postgres_rls_context_sequence`) | `mock` | `PASSED` | PostgreSQL `set_config` RLS dispatch & ordering passed. |
| `...` (`test_ci_workflow_pushes_docker_on_main_and_production`) | `unit` | `PASSED` | Verified GHCR login/push/tags for both `refs/heads/main` and `refs/heads/production` while excluding `develop`/PRs. |
| `...` (`test_deployment_and_cutover_runbooks_post_subdomain_completeness`) | `unit` | `PASSED` | Verified all subdomain/RLS/KV/cron/proxy/`TRUSTED_PROXY_COUNT=2` markers and negative regex confirming zero non-empty `NEXT_PUBLIC_API_URL` instructions. |
| `...` (`test_check_release_branches_script_detects_drift_and_reconciled_state`) | `integration` | `PASSED` | Tested `bash -n`, executable bit, and isolated `tmp_path` git repos for disjoint histories, drifted branches (`develop` ahead, `production` behind `main`), equal tips, and linear `develop -> main -> production`. |
| `"../../backend/.venv/bin/ruff" check backend/tests/core/test_phase6_ops_and_dr.py` | `lint` | `PASSED` | `All checks passed!` |

---

## Run Telemetry & Verification (`p4_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `8dcb50b8-99e5-4f18-ba32-a78d9e29609c`
- **Status:** `success`
- **Duration:** `290.12s`
- **Tokens:** input=153895, output=40908, thinking=14730, cache_read=2473156

### Tool Call Timeline

1. `run_command` (0.58s) — `wc -l docs/features/p1-high-priority-launch-risks/00_execution_plan.md docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md docs/features/p1-high-priority-launch-risks/issues.md && rg -...`
2. `read_file` (1.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/00_execution_plan.md`
3. `read_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
4. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/issues.md`
5. `run_command` (0.30s) — `ls -la .github/workflows/ scripts/ docs/production/ && wc -l .github/workflows/ci.yml docs/production/deployment.md docs/production/dr_and_cutover_runbook.md backend/tests/core/test_phase6_ops_and_dr.py`
6. `read_file` (1.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.github/workflows/ci.yml`
7. `read_file` (1.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/deployment.md`
8. `read_file` (0.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/dr_and_cutover_runbook.md`
9. `run_command` (0.68s) — `grep -n "def test_\|class Test" backend/tests/core/test_phase6_ops_and_dr.py`
10. `read_file` (1.44s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
11. `read_file` (1.20s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
12. `run_command` (0.77s) — `ls -1 backend/alembic/versions/ | tail -n 15 && grep -n "NEXT_PUBLIC_API_URL\|REVALIDATE\|TRUSTED_PROXY\|INTERNAL_MAINTENANCE" next.config.mjs backend/app/core/config.py middleware.ts 2>/dev/null || true`
13. `run_command` (0.29s) — `wc -l backend/alembic/versions/030_enable_postgres_rls.py backend/alembic/versions/031_rls_cross_tenant_helpers.py .github/workflows/maintenance-cleanup.yml .env.example backend/.env.example`
14. `read_file` (1.44s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/alembic/versions/030_enable_postgres_rls.py`
15. `read_file` (1.18s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/alembic/versions/031_rls_cross_tenant_helpers.py`
16. `read_file` (0.95s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.github/workflows/maintenance-cleanup.yml`
17. `read_file` (0.80s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.env.example`
18. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/.env.example`
19. `run_command` (0.15s) — `grep -n "COOKIE_\|PROXY_SHARED_SECRET\|TENANT_BASE_DOMAIN\|REVALIDATE\|INTERNAL_MAINTENANCE\|RUN_MIGRATIONS" backend/app/core/config.py app/api/v1/[...path]/route.ts middleware.ts 2>/dev/null || true`
20. `run_command` (0.28s) — `find app -name "route.ts" && grep -n "COOKIE_\|PROXY_SHARED_SECRET\|TENANT_BASE_DOMAIN\|REVALIDATE\|INTERNAL_MAINTENANCE\|RUN_MIGRATIONS" backend/app/core/config.py middleware.ts lib/tenant-edge.ts`
21. `read_file` (1.06s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/config.py`
22. `read_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/config.py`
23. `read_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/next.config.mjs`
24. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/middleware.ts`
25. `run_command` (0.14s) — `grep -n "BACKEND_INTERNAL_URL\|X-GSC-\|PROXY_SHARED_SECRET\|/api/v1/internal" lib/tenant-edge.ts app/api/revalidate/route.ts backend/app/core/tenant.py 2>/dev/null || true`
26. `read_file` (0.16s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/config.py`
27. `run_command` (0.34s) — `git status --short && git branch -vv`
28. `run_command` (0.28s) — `ls -la scripts/ && grep -n "app_user" .github/workflows/*.yml scripts/*.sh 2>/dev/null || true`
29. `update_steps` (3.16s) — ``
30. `edit_file` (0.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.github/workflows/ci.yml`
31. `update_steps` (6.53s) — ``
32. `write_file` (0.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/check_release_branches.sh`
33. `run_command` (1.44s) — `chmod +x scripts/check_release_branches.sh && ./scripts/check_release_branches.sh`
34. `run_command` (1.17s) — `./scripts/check_release_branches.sh --verify-reconciled || echo "EXIT=$?"`
35. `edit_file` (0.23s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/check_release_branches.sh`
36. `update_steps` (25.81s) — ``
37. `edit_file` (1.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/deployment.md`
38. `read_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/deployment.md`
39. `edit_file` (0.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/deployment.md`
40. `edit_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/dr_and_cutover_runbook.md`
41. `update_steps` (11.10s) — ``
42. `edit_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
43. `update_steps` (0.98s) — ``
44. `run_command` (0.85s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/core/test_phase6_ops_and_dr.py -v`
45. `run_command` (0.30s) — `ls -la backend/ && ls -la "../../backend/.venv/bin/pytest" 2>/dev/null || which pytest python3`
46. `run_command` (17.66s) — `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/core/test_phase6_ops_and_dr.py -v`
47. `run_command` (0.61s) — `"../../backend/.venv/bin/ruff" check backend/tests/core/test_phase6_ops_and_dr.py`
48. `write_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_04_01_implement.md`
49. `edit_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
50. `update_steps` (0.39s) — ``
51. `run_command` (0.39s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.023 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 5.498 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 4.162 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_workflow_yaml_validation` | Validate maintenance-cleanup.yml schedule, manual dispatch, secret guards, and failure checks. | `pytest` | `passed` | 0.003 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` | Simulate a DB failure for one tenant during internal_maintenance_cleanup: | `pytest` | `passed` | 0.055 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_postgres_rls_context_sequence` | Verify PostgreSQL RLS context binding (`set_config('app.tenant_id', :tid, true)`) | `pytest` | `passed` | 0.016 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_workflow_pushes_docker_on_main_and_production` | Verify ci.yml pushes GHCR images on both main and production with expected tags. | `pytest` | `passed` | 0.006 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_deployment_and_cutover_runbooks_post_subdomain_completeness` | Verify deployment.md and dr_and_cutover_runbook.md cover subdomain/RLS/KV/cron/proxy architecture without stale NEXT_PUBLIC_API_URL instruct | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_check_release_branches_script_detects_drift_and_reconciled_state` | Integration test for scripts/check_release_branches.sh across disjoint, drifted, and reconciled repos. | `pytest` | `passed` | 2.742 | - |

### Git Diff Stat

```text
.github/workflows/ci.yml                           |   7 +-
 backend/tests/core/test_phase6_ops_and_dr.py       | 205 +++++++++++++++++++++
 .../p1-high-priority-launch-risks_summary.md       |  12 ++
 docs/production/deployment.md                      | 174 ++++++++++-------
 docs/production/dr_and_cutover_runbook.md          | 114 +++++++++---
 5 files changed, 415 insertions(+), 97 deletions(-)
```
