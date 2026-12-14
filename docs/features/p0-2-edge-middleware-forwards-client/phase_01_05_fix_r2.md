# Phase 1 QA Fix Round 2: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests

## Root Causes & Fixes

### `qa-p1-r2-001` & `p1-r2-failed-test-f79e104b` (Pre-existing `testCase` blocks ran outside `withIsolatedEnv()`)
- **Root Cause:** Although `withIsolatedEnv()` included `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN`, the 10 pre-existing `testCase(...)` blocks (lines 238–525, notably `Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache`) and `test_evaluate_edge_request_strips_host_only_on_backend_proxy` executed directly inside `testCase()` without `withIsolatedEnv()`. When `.env.local` + `.env.development.local` were sourced alongside exported `KV_REST_API_URL` and `KV_REST_API_TOKEN` sentinel values (`test_subdomain_middleware_with_dotenv_and_kv_r2`), `getKvRestConfig()` in `lib/tenant-edge.ts` read the outer shell's KV credentials instead of using `localMemoryCache`, causing the cache-hit assertion to fail (`2 !== 1`).
- **Code Change (`scripts/test_subdomain_middleware.mjs`):**
  - Updated `testCase(name, fn)` (lines 146–155) to execute `await withIsolatedEnv({}, fn)` so every test case in the suite runs with all `ISOLATED_ENV_KEYS` (including `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN`, plus `.env*` keys) cleared prior to each test and restored in `finally`.
  - Added explicit assertions inside `Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache` verifying all four KV/Upstash env variables are `undefined` during execution.

## Verification Results

| Check / Suite | Method | Outcome | Notes |
|---|---|---|---|
| `node scripts/test_subdomain_middleware.mjs` (clean env, via observable runner) | `e2e` | PASS (`15/15`) | All 10 pre-existing + 5 Phase 1 tests passed. |
| `test_subdomain_middleware_with_dotenv_and_kv_r2` (`.env.local` + `.env.development.local` sourced + `KV_REST_API_*` & `UPSTASH_REDIS_REST_*` sentinels exported) | `e2e` | PASS (`15/15`) | Confirmed `Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache` and all suite checks are immune to outer `.env*` and KV/Upstash variables. |
| `npm run test:subdomains` (via observable runner) | `e2e` | PASS (`8/8` SSOT, `15/15` middleware, `8/8` auth UI) | Full subdomain suite green. |
| `npx tsc --noEmit` | Static typecheck | PASS | Exit code 0. |
| `npm run lint` | ESLint (`next lint`) | PASS | Exit code 0, zero warnings or errors. |

---

## Run Telemetry & Verification (`p1_fix_r2`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `2caa7a6b-f4e3-4199-b8d2-e8cd0a941fb4`
- **Status:** `success`
- **Duration:** `85.97s`
- **Tokens:** input=160989, output=33095, thinking=13884, cache_read=2593596

### Tool Call Timeline

1. `run_command` (0.72s) — `ls -la docs/features/p0-2-edge-middleware-forwards-client/ && grep -n "testCase(" scripts/test_subdomain_middleware.mjs`
2. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_04_qa_r2.md`
3. `read_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
4. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
5. `edit_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
6. `run_command` (9.87s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then
  python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e --test-id test_subdomain_middleware --description "Edge middleware host stripping and wire-header tests" -- node scrip...`
7. `write_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_05_fix_r2.md`
8. `run_command` (0.37s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `test_subdomain_middleware` | Edge middleware host stripping and wire-header tests | `e2e` | `passed` | 0.567 | - |
| `test_subdomain_middleware_with_dotenv_and_kv_r2` | Edge middleware tests with .env* and sentinel KV env vars | `e2e` | `passed` | 0.551 | - |
| `test_subdomains` | Subdomain SSOT, middleware, and auth UI test suite | `e2e` | `passed` | 3.397 | - |

### Git Diff Stat

```text
...p0-2-edge-middleware-forwards-client_summary.md |   7 +
 .../testing.md                                     |  32 ++
 lib/tenant-edge.ts                                 |   2 +-
 middleware.ts                                      |   2 +
 scripts/test_subdomain_middleware.mjs              | 584 ++++++++++++++++++++-
 5 files changed, 625 insertions(+), 2 deletions(-)
```
