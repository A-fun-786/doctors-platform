# Phase 1 QA Review (`phase_01_02_qa_r1`)

**Feature:** `p0-2-edge-middleware-forwards-client` — Phase 1: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests  
**Baseline Commit Reviewed Against:** `1a52117e49789425065c3b3cbfafe7155da0d4a8`  
**Verdict:** `PASS`

---

## 1. Scope & Diff Review Summary

Reviewed `git diff 1a52117e49789425065c3b3cbfafe7155da0d4a8` and untracked/modified files in the worktree:
- `lib/tenant-edge.ts`: Appends `"host"` to `stripRequestHeaders` strictly within the `/api/v1` / `/api/v1/*` proxy branch (`isBackendProxy: true`), keeping `[TENANT_HOST_HEADER, PROXY_SECRET_HEADER]` untouched for all non-proxy routes (`next`, internal `rewrite`, `redirect`, blocked `/api/v1/internal/*`, unknown host 404s). Zero-import Edge compatibility is preserved.
- `middleware.ts`: Explicitly calls `requestHeaders.delete("host")` inside `if (decision.isBackendProxy)` before `NextResponse.rewrite(dest, { request: { headers: requestHeaders } })`, providing defense-in-depth alongside `decision.stripRequestHeaders`. `rawHost` extraction (including `x-forwarded-host` fallback) occurs before header mutation, and internal rewrites / `NextResponse.next()` retain `host`.
- `scripts/test_subdomain_middleware.mjs`: Adds `withIsolatedEnv(...)` and five direct test cases covering `evaluateEdgeRequest`, mocked `next/server` execution of `middleware()`, and real `next/server` (`NextRequest`/`NextResponse`) wire-header inspection.

### Security, Boundary, & Architecture Checks
- **Env isolation:** Local `.env.local` and `.env.development.local` define `BACKEND_INTERNAL_URL`, `NEXT_PUBLIC_API_URL`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, and `PROXY_SHARED_SECRET`. `withIsolatedEnv` snapshots, clears, and restores `ISOLATED_ENV_KEYS` in `finally`; re-running `scripts/test_subdomain_middleware.mjs` with `.env.local` and `.env.development.local` sourced into the shell passed `15/15`.
- **Multi-worker / process-local state:** The `/api/v1/*` backend proxy path in `evaluateEdgeRequest()` executes before `resolveEdgeTenant()` and does not read or mutate `localMemoryCache`. Proxy forwarding is stateless across Edge workers/isolates.
- **Path / traversal / prefix boundaries:** `normalizeEdgePathname()` rejects null bytes and over-encoded inputs, normalizes slashes/backslashes/`..`, and blocks `/api/v1/internal`, `/api/v1/internal/*`, `/api/v1/%2569nternal/*`, and `/api/v1/public/../internal/*` with `404` before `/api/v1` proxy matching. Prefix matching (`pathname === "/api/v1" || pathname.startsWith("/api/v1/")`) rejects sibling prefixes such as `/api/v1foo`.
- **Real `next/server` wire headers:** Verified with real `NextRequest` / `NextResponse` that `x-middleware-rewrite` targets `https://api.gosmartclinic.com/...`, `x-middleware-request-host` is `null`, `x-middleware-override-headers` excludes `host`, `x-middleware-request-x-gsc-tenant-host` and `x-middleware-request-x-gsc-proxy-secret` are emitted, and internal rewrites retain `x-middleware-request-host: apollo.gosmartclinic.com`.

---

## 2. Testing Methods & Executed Test Cases

| Test ID / Command | Method | Outcome | Purpose & Coverage |
|---|---|---|---|
| `test_subdomain_middleware` (`node scripts/test_subdomain_middleware.mjs`) | `e2e` | `PASS` (15/15) | Runs all 10 existing host/cache/SEO checks plus all 5 planned Phase 1 cases (`test_evaluate_edge_request_strips_host_only_on_backend_proxy`, `test_middleware_deletes_host_on_subdomain_and_apex_api_proxy`, `test_middleware_handles_case_variant_host_spoofed_headers_and_dev_mode`, `test_middleware_preserves_host_on_internal_rewrites_and_next`, `test_middleware_real_next_response_wire_headers_omit_host`). |
| `test_subdomain_middleware_with_dotenv` (`.env.local` + `.env.development.local` sourced -> `node scripts/test_subdomain_middleware.mjs`) | `e2e` | `PASS` (15/15) | Verifies `withIsolatedEnv` completely isolates tests from pre-set local `.env*` production-like values. |
| `test_subdomains` (`npm run test:subdomains`) | `integration` | `PASS` (8/8 + 15/15 + 8/8) | Verifies SSOT config (`test_subdomain_config_ssot.mjs`), Edge middleware (`test_subdomain_middleware.mjs`), and subdomain auth/UI/build guard (`test_subdomain_auth_ui.mjs`). |
| `test_public_isr` (`npm run test:public-isr`) | `integration` | `PASS` (4/4) | Confirms `/api/revalidate` + ISR page handlers and middleware-related revalidation paths remain green. |
| `npm_test` (`npm test`) | `integration` | `PASS` (20s) | Full frontend regression suite (calendar, onboarding, dashboard, settings, staff, issues, session sync, API resilience, public ISR, subdomains). |
| `tsc_noemit` (`npx tsc --noEmit`) | `integration` | `PASS` | TypeScript typecheck across `middleware.ts`, `lib/tenant-edge.ts`, and app modules. |
| `npm_lint` (`npm run lint`) | `integration` | `PASS` | Next.js ESLint check reports zero warnings or errors. |
| `next_build` (`NEXT_PUBLIC_API_URL="" npm run build`) | `integration` | `PASS` (51s) | Confirms production Next.js 15 build and Edge Middleware bundling (`86.5 kB`) succeed cleanly. |
| Ad-hoc `node -e` real `NextRequest` probe | `unit` | `PASS` | Verified real `NextRequest` with uppercase `HOST` and `x-forwarded-host`-only input emits `x-middleware-request-host: null` and omits `host` from `x-middleware-override-headers`. |

---

## 3. Findings by Severity

### Blocker / Critical / High / Medium
None found.

### Low
1. **`qa-p1-001` (`scripts/test_subdomain_middleware.mjs`):** `ISOLATED_ENV_KEYS` clears 10 environment variables but omits `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` read by `getKvRestConfig()` in `lib/tenant-edge.ts`. Local `.env*` files in this worktree do not set those variables and `readEdgeCache()` catches fetch failures, but clearing them in `withIsolatedEnv()` would prevent unintended external KV calls if run in an environment with KV credentials exported.
   - *Suggested fix:* Add `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN` to `ISOLATED_ENV_KEYS` in `scripts/test_subdomain_middleware.mjs`.
2. **`qa-p1-002` (`scripts/test_subdomain_middleware.mjs`):** `test_middleware_real_next_response_wire_headers_omit_host` verifies real `next/server` wire headers with lowercase `host`, whereas uppercase `HOST` and `x-forwarded-host`-only fallback are only asserted under the mocked `next/server` harness (`test_middleware_handles_case_variant_host_spoofed_headers_and_dev_mode`). Verified via ad-hoc `node -e` that real `NextRequest` behaves identically, though adding those two assertions to the real `next/server` test would further strengthen regression coverage.

---

## Run Telemetry & Verification (`p1_qa_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `e2a79928-4b98-4d7d-bf87-b04e95fe92c2`
- **Status:** `success`
- **Duration:** `213.03s`
- **Tokens:** input=98228, output=15602, thinking=8485, cache_read=1111398

### Tool Call Timeline

1. `read_file` (1.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/00_execution_plan.md`
2. `read_file` (0.98s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/p0-2-edge-middleware-forwards-client_summary.md`
3. `run_command` (0.67s) — `git status --short && echo "--- DIFF ---" && git diff --stat 1a52117e49789425065c3b3cbfafe7155da0d4a8 && echo "--- ENV CHECK ---" && echo "AGY_OBSERVABLE_TEST_SCRIPT=${AGY_OBSERVABLE_TEST_SCRIPT:-UNSET}"`
4. `run_command` (1.02s) — `git diff 1a52117e49789425065c3b3cbfafe7155da0d4a8 -- lib/tenant-edge.ts middleware.ts`
5. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/middleware.ts`
6. `read_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
7. `read_file` (0.26s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
8. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
9. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_01_implement.md`
10. `read_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
11. `read_file` (0.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
12. `read_file` (1.23s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/package.json`
13. `run_command` (0.83s) — `ls -la .env* backend/.env* 2>/dev/null || true; echo "--- ENV KEYS ---"; for f in .env.development.local .env.local backend/.env; do if [ -f "$f" ]; then echo "=== $f ==="; grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$f" | cu...`
14. `run_command` (0.64s) — `grep -rn "stripRequestHeaders\|isBackendProxy" lib/ middleware.ts scripts/ app/ 2>/dev/null || true`
15. `read_file` (0.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/next.config.mjs`
16. `run_command` (1.59s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e --test-id test_subdomain_middleware --description "Edge middleware host stripping and wire-header tests" -- node scripts/test_subdomain_middleware.mjs`
17. `run_command` (4.50s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration --test-id test_subdomains --description "Subdomain SSOT, middleware, and auth UI test suite" -- npm run test:subdomains`
18. `run_command` (6.34s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration --test-id tsc_noemit --description "TypeScript typecheck" -- npx tsc --noEmit && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration --test-id npm_lint...`
19. `run_command` (6.45s) — `set -a; [ -f .env.local ] && source .env.local; [ -f .env.development.local ] && source .env.development.local; set +a; python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e --test-id test_subdomain_middleware_with_doten...`
20. `run_command` (0.60s) — `grep -rn -i "x-forwarded-host" backend/app/ lib/ middleware.ts 2>/dev/null || true`
21. `run_command` (1.69s) — `node -e '
const fs = require("fs");
const ts = require("typescript");
const realNext = require("next/server");
const load = (p, reqFn) => {
  const { outputText } = ts.transpileModule(fs.readFileSync(p, "utf8"), { com...`
22. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/.gitignore`
23. `run_command` (20.75s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration --test-id npm_test --description "Full frontend test suite" -- npm test`
24. `run_command` (52.17s) — `NEXT_PUBLIC_API_URL="" python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration --test-id next_build --description "Next.js production build check for Edge Middleware bundling" -- npm run build`
25. `run_command` (0.36s) — `git status --short`
26. `write_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_02_qa_r1.md`
27. `run_command` (0.23s) — `git status --short`
28. `edit_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_02_qa_r1.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `test_subdomain_middleware` | Edge middleware host stripping and wire-header tests | `e2e` | `passed` | 0.688 | - |
| `test_subdomains` | Subdomain SSOT, middleware, and auth UI test suite | `integration` | `passed` | 3.086 | - |
| `tsc_noemit` | TypeScript typecheck | `integration` | `passed` | 1.991 | - |
| `npm_lint` | Next.js ESLint check | `integration` | `passed` | 2.149 | - |
| `test_public_isr` | Public ISR revalidation and middleware test suite | `integration` | `passed` | 0.639 | - |
| `test_subdomain_middleware_with_dotenv` | Subdomain middleware tests with .env.local and .env.development.local sourced | `e2e` | `passed` | 0.524 | - |
| `npm_test` | Full frontend test suite | `integration` | `passed` | 19.993 | SLOW |
| `next_build` | Next.js production build check for Edge Middleware bundling | `integration` | `passed` | 51.447 | SLOW |

### Git Diff Stat

```text
...p0-2-edge-middleware-forwards-client_summary.md |   7 +
 lib/tenant-edge.ts                                 |   2 +-
 middleware.ts                                      |   2 +
 scripts/test_subdomain_middleware.mjs              | 485 +++++++++++++++++++++
 4 files changed, 495 insertions(+), 1 deletion(-)
```
