# Phase 4 Fix Log (Round 1): Runbook Branch Reconciliation & Middleware Env Isolation

## 1. Issues Addressed

### Issue 1: `P4-QA-001` — Explicit Branch Re-Anchoring Commands in DR Runbook
- **Root Cause:** In [`docs/production/dr_and_cutover_runbook.md`](../../../docs/production/dr_and_cutover_runbook.md) Section 7 Step 4, prose described realigning `main` onto `origin/develop` without showing the explicit `git checkout -B main origin/develop` / `git push --force-with-lease origin main` commands, and instructed `git merge --ff-only origin/main` on `production`, which fails on the live repository because `origin/production` (`a090a3d`) is 103 commits diverged ahead of `origin/develop` (`5133b2b`).
- **Fix:**
  - Updated Section 7 Steps 3–4 in [`docs/production/dr_and_cutover_runbook.md`](../../../docs/production/dr_and_cutover_runbook.md) to inspect both `origin/develop..main` and `origin/develop..origin/production`, explicitly re-anchor `main` (`git checkout -B main origin/develop` + `git push --force-with-lease origin main`) and `production` (`git checkout -B production origin/main` + `git push --force-with-lease origin production`) after `archive/main-pre-reconcile` and `archive/production-pre-reconcile` are pushed, and reserve `git merge --ff-only origin/main` for subsequent releases once linear history is established.
  - Added regression assertions in `test_deployment_and_cutover_runbooks_post_subdomain_completeness` in [`backend/tests/core/test_phase6_ops_and_dr.py`](../../../backend/tests/core/test_phase6_ops_and_dr.py) verifying all explicit re-anchor and archive tag markers.

### Issue 2 & 3: `P4-QA-002` & `p4-r1-failed-test-b20dbbbe` — Cross-Phase Env Isolation in `test_subdomain_middleware.mjs`
- **Root Cause:** In [`scripts/test_subdomain_middleware.mjs`](../../../scripts/test_subdomain_middleware.mjs), `withKvEnv()` was scoped only around `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` and `Edge tenant cache hits...`. When an outer shell exported `KV_REST_API_URL` (or `UPSTASH_REDIS_REST_URL` / `KV_REST_API_TOKEN`) without the matching pair, earlier `evaluateEdgeRequest()`/`resolveEdgeTenant()` tests triggered `lib/tenant-edge.ts`'s module-level `warnedPartialKvConfig` latch, causing `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` (`warnings.length === 1`) to fail (`0 !== 1`). Additionally, `VERCEL_ENV=preview` in a host shell leaked into `app/robots.ts` during the final test.
- **Fix:**
  - Snapshotted, cleared, and restored (`try ... finally`) all suite-sensitive env keys (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `API_URL`, `NEXT_PUBLIC_API_URL`, `PROXY_SHARED_SECRET`, `NEXT_PUBLIC_BRAND_NAME`, `NODE_ENV`, `VERCEL_ENV`) around the entire test suite in [`scripts/test_subdomain_middleware.mjs`](../../../scripts/test_subdomain_middleware.mjs).
  - Loaded a fresh module isolate (`loadTsModule("lib/tenant-edge.ts")`) inside `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` so the once-per-isolate partial-KV warning check always starts from an uncontaminated isolate.
  - Added `test_suite_env_isolation_against_partial_kv_and_vercel_preview_env` (spawning a child `node scripts/test_subdomain_middleware.mjs` with polluted `KV_REST_API_URL`, `UPSTASH_REDIS_REST_URL`, `VERCEL_ENV=preview`, `NODE_ENV=production`, `TENANT_BASE_DOMAIN=evil.example.com`).

## 2. Verification Results

| Check / Command | Method | Outcome | Notes |
|---|---|---|---|
| `npm run test:subdomains` (clean shell) | `unit` + `mock` + `integration` | `PASSED` (`9/9`, `14/14`, `8/8`) | All 3 subdomain suites passed including child polluted-env isolation test. |
| `KV_REST_API_URL=http://127.0.0.1:9999 UPSTASH_REDIS_REST_URL=http://127.0.0.1:9998 VERCEL_ENV=preview NODE_ENV=production TENANT_BASE_DOMAIN=evil.example.com npm run test:subdomains` | `integration` (polluted shell) | `PASSED` (`9/9`, `14/14`, `8/8`) | Confirmed immunity to partial KV, `VERCEL_ENV=preview`, `NODE_ENV=production`, and `TENANT_BASE_DOMAIN` host overrides. |
| `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/core/test_phase6_ops_and_dr.py -v` | `unit` + `mock` + `integration` | `PASSED` (`10 passed`) | Includes updated `P4-QA-001` runbook assertions. |
| `"../../backend/.venv/bin/ruff" check backend/tests/core/test_phase6_ops_and_dr.py` | `lint` | `PASSED` | `All checks passed!` |

---

## Run Telemetry & Verification (`p4_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `8dcb50b8-99e5-4f18-ba32-a78d9e29609c`
- **Status:** `success`
- **Duration:** `221.58s`
- **Tokens:** input=232930, output=58668, thinking=23278, cache_read=5921985

### Tool Call Timeline

1. `update_steps` (0.66s) — ``
2. `run_command` (7.02s) — `npm run test:subdomains`
3. `run_command` (2.62s) — `KV_REST_API_URL=http://127.0.0.1:9999 npm run test:subdomains || echo "EXIT=$?"`
4. `run_command` (0.55s) — `grep -n "KV_REST_API\|UPSTASH_REDIS\|process.env\|warnedPartialKvConfig\|test_kv_rest" scripts/test_subdomain_middleware.mjs scripts/test_subdomain_config_ssot.mjs scripts/test_subdomain_auth_ui.mjs lib/tenant-edge.ts`
5. `read_file` (1.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
6. `read_file` (0.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
7. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_auth_ui.mjs`
8. `run_command` (0.59s) — `wc -l scripts/test_subdomain_config_ssot.mjs scripts/test_subdomain_middleware.mjs scripts/test_subdomain_auth_ui.mjs && grep -n "check(" scripts/test_subdomain_config_ssot.mjs`
9. `read_file` (1.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
10. `run_command` (1.09s) — `grep -n "async function\|function test\|await test\|ENV_KEYS\|process\.env" scripts/test_subdomain_config_ssot.mjs scripts/test_subdomain_middleware.mjs scripts/test_subdomain_auth_ui.mjs`
11. `read_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
12. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/package.json`
13. `run_command` (10.91s) — `(set -a; [ -f .env.local ] && source .env.local; [ -f .env.development.local ] && source .env.development.local; set +a; npm run test:subdomains) || echo "EXIT=$?"`
14. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
15. `read_file` (0.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
16. `run_command` (4.39s) — `NODE_ENV=production NEXT_PUBLIC_API_URL=http://localhost:8000 NEXT_PUBLIC_BRAND_NAME="Other Clinic" TENANT_BASE_DOMAIN=other.com PROXY_SHARED_SECRET=leak npm run test:subdomains || echo "EXIT=$?"`
17. `run_command` (5.86s) — `VERCEL_ENV=preview KV_REST_API_TOKEN=secret npm run test:subdomains || echo "EXIT=$?"`
18. `read_file` (0.78s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/dr_and_cutover_runbook.md`
19. `run_command` (0.65s) — `grep -n "KV_REST_API\|UPSTASH_REDIS\|VERCEL_ENV\|process\.env" scripts/test_public_isr_revalidation.mjs`
20. `update_steps` (5.78s) — ``
21. `edit_file` (3.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/dr_and_cutover_runbook.md`
22. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
23. `edit_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
24. `update_steps` (4.84s) — ``
25. `edit_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
26. `update_steps` (0.18s) — ``
27. `run_command` (12.75s) — `npm run test:subdomains && KV_REST_API_URL=http://127.0.0.1:9999 UPSTASH_REDIS_REST_URL=http://127.0.0.1:9998 VERCEL_ENV=preview NODE_ENV=production TENANT_BASE_DOMAIN=evil.example.com npm run test:subdomains`
28. `run_command` (18.30s) — `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/core/test_phase6_ops_and_dr.py -v && "../../backend/.venv/bin/ruff" check backend/tests/core/test_phase6_ops_and_dr.py`
29. `update_steps` (7.19s) — ``
30. `write_file` (1.98s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_04_03_fix_r1.md`
31. `edit_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
32. `update_steps` (0.64s) — ``
33. `run_command` (0.68s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/core/test_phase6_ops_and_dr.py::test_ci_and_dr_workflow_yaml_validation` | Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps. | `pytest` | `passed` | 0.029 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_dr_and_cutover_runbook_completeness` | Verify the production cutover & DR runbook covers all required infrastructure milestones. | `pytest` | `passed` | 0.001 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_verify_dr_restore_script_dry_check` | Integration test for scripts/verify_dr_restore.sh: | `pytest` | `passed` | 5.24 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run` | E2E test for scripts/load-test.js: | `pytest` | `passed` | 4.916 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_workflow_yaml_validation` | Validate maintenance-cleanup.yml schedule, manual dispatch, secret guards, and failure checks. | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` | Simulate a DB failure for one tenant during internal_maintenance_cleanup: | `pytest` | `passed` | 0.071 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_maintenance_cleanup_postgres_rls_context_sequence` | Verify PostgreSQL RLS context binding (`set_config('app.tenant_id', :tid, true)`) | `pytest` | `passed` | 0.02 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_ci_workflow_pushes_docker_on_main_and_production` | Verify ci.yml pushes GHCR images on both main and production with expected tags. | `pytest` | `passed` | 0.009 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_deployment_and_cutover_runbooks_post_subdomain_completeness` | Verify deployment.md and dr_and_cutover_runbook.md cover subdomain/RLS/KV/cron/proxy architecture without stale NEXT_PUBLIC_API_URL instruct | `pytest` | `passed` | 0.002 | - |
| `tests/core/test_phase6_ops_and_dr.py::test_check_release_branches_script_detects_drift_and_reconciled_state` | Integration test for scripts/check_release_branches.sh across disjoint, drifted, and reconciled repos. | `pytest` | `passed` | 3.335 | - |

### Git Diff Stat

```text
.github/workflows/ci.yml                           |   7 +-
 backend/tests/core/test_phase6_ops_and_dr.py       | 215 +++++++++++++++++++++
 .../p1-high-priority-launch-risks_summary.md       |  12 ++
 .../p1-high-priority-launch-risks/testing.md       |  23 +++
 docs/production/deployment.md                      | 174 ++++++++++-------
 docs/production/dr_and_cutover_runbook.md          | 124 +++++++++---
 scripts/test_subdomain_middleware.mjs              |  60 +++++-
 7 files changed, 515 insertions(+), 100 deletions(-)
```
