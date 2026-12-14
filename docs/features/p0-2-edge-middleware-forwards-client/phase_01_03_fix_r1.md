# Phase 1 QA Fix Round 1: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests

## Root Causes & Fixes

### 1. `qa-p1-001` (`ISOLATED_ENV_KEYS` omitted KV / Upstash env vars)
- **Root Cause:** `withIsolatedEnv()` in `scripts/test_subdomain_middleware.mjs` did not clear or snapshot `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `UPSTASH_REDIS_REST_URL`, and `UPSTASH_REDIS_REST_TOKEN`, which `getKvRestConfig()` in `lib/tenant-edge.ts` reads during `resolveEdgeTenant()` calls. If any of those variables were present in a host or CI environment, internal rewrite tests could attempt external KV REST calls instead of staying strictly isolated on local fallback cache + mock HTTP server.
- **Code Change (`scripts/test_subdomain_middleware.mjs`):** Added `"KV_REST_API_URL"`, `"KV_REST_API_TOKEN"`, `"UPSTASH_REDIS_REST_URL"`, and `"UPSTASH_REDIS_REST_TOKEN"` to `ISOLATED_ENV_KEYS`, and added an explicit assertion inside `test_middleware_real_next_response_wire_headers_omit_host` verifying all four keys are cleared inside `withIsolatedEnv()` and restored to their original values afterward.

### 2. `qa-p1-002` (Uppercase `HOST` and `x-forwarded-host` fallback only tested under mocked `next/server`)
- **Root Cause:** `test_middleware_real_next_response_wire_headers_omit_host` in `scripts/test_subdomain_middleware.mjs` only exercised lowercase `host` against real `next/server` (`NextRequest`/`NextResponse`), leaving uppercase `HOST` (with spoofed `X-GSC-*` headers) and absent `Host` / `x-forwarded-host` fallback covered only by the mocked `next/server` sandbox.
- **Code Change (`scripts/test_subdomain_middleware.mjs`):** Extended `test_middleware_real_next_response_wire_headers_omit_host` with real `NextRequest`/`NextResponse` assertions for:
  1. Uppercase `HOST: apollo.gosmartclinic.com` alongside spoofed `X-GSC-Tenant-Host` and `X-GSC-Proxy-Secret` on `/api/v1/appointments/` -> confirms `x-middleware-request-host` is `null`, `"host"` is absent from `x-middleware-override-headers`, `x-middleware-rewrite` targets `https://api.gosmartclinic.com/api/v1/appointments/`, and `x-middleware-request-x-gsc-tenant-host` / `x-middleware-request-x-gsc-proxy-secret` hold trusted values.
  2. Absent `Host` with `x-forwarded-host: apollo.gosmartclinic.com` on `/api/v1/public/available-slots/?date=2026-12-15` -> confirms `x-middleware-request-host` is `null`, `"host"` is absent from `x-middleware-override-headers`, `x-middleware-rewrite` preserves the trailing slash and query string, and `x-middleware-request-x-gsc-tenant-host` equals `apollo.gosmartclinic.com`.

## Verification Results

| Check / Suite | Method | Outcome | Notes |
|---|---|---|---|
| `node scripts/test_subdomain_middleware.mjs` (via observable runner) | `unit` / `mock` / `integration` | PASS (`15/15`) | Includes real `next/server` checks for lowercase `host`, uppercase `HOST`, `x-forwarded-host` fallback, and `KV_*`/`UPSTASH_*` env isolation/restoration. |
| `npm run test:subdomains` (via observable runner) | `unit` / `mock` / `integration` | PASS (`8/8` SSOT, `15/15` middleware, `8/8` auth UI) | Full subdomain suite green. |
| `npx tsc --noEmit` | Static typecheck | PASS | Exit code 0. |
| `npm run lint` | ESLint (`next lint`) | PASS | Exit code 0, zero warnings or errors. |

---

## Run Telemetry & Verification (`p1_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `2caa7a6b-f4e3-4199-b8d2-e8cd0a941fb4`
- **Status:** `success`
- **Duration:** `716.23s`
- **Tokens:** input=135633, output=28187, thinking=11761, cache_read=1871625

### Tool Call Timeline

1. `run_command` (0.39s) — `ls -la docs/features/p0-2-edge-middleware-forwards-client/ && grep -n "ISOLATED_ENV_KEYS\|test_middleware_real_next_response_wire_headers_omit_host" scripts/test_subdomain_middleware.mjs`
2. `read_file` (1.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
3. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
4. `run_command` (0.85s) — `node -e 'import { createRequire } from "node:module"; const req = createRequire(import.meta.url); const { NextRequest } = req("next/server"); const r1 = new NextRequest("https://apollo.gosmartclinic.com/api/v1/appoint...`
5. `edit_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
6. `run_command` (17.14s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e --test-id test_subdomain_middleware --description "Edge middleware QA fix verification" -- node scripts/test_subdomain_m...`
7. `write_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/phase_01_03_fix_r1.md`
8. `run_command` (0.35s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `test_subdomain_middleware` | Edge middleware QA fix verification | `e2e` | `passed` | 0.676 | - |
| `test_subdomains` | Subdomain SSOT, middleware, and auth UI test suite | `e2e` | `passed` | 4.188 | - |

### Git Diff Stat

```text
...p0-2-edge-middleware-forwards-client_summary.md |   7 +
 .../testing.md                                     |  17 +
 lib/tenant-edge.ts                                 |   2 +-
 middleware.ts                                      |   2 +
 scripts/test_subdomain_middleware.mjs              | 578 +++++++++++++++++++++
 5 files changed, 605 insertions(+), 1 deletion(-)
```
