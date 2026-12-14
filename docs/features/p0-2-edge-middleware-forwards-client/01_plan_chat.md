# Exploration & Planning Log: P0-2. Edge Middleware Forwards Client Host Header on External Backend Proxy Rewrites

**Feature Slug:** `p0-2-edge-middleware-forwards-client`  
**Role:** Chat 0 (Technical Architect & Planner)  
**Branch / HEAD:** `feat/p0-2-edge-middleware-forwards-client-branched-1` (`5133b2b`)

---

## 1. Files & Symbols Inspected

### Frontend Edge Middleware & Routing
- **`middleware.ts` (`middleware`, `config`)**:
  - Lines 25–39 derive `rawHost` (`host` -> `x-forwarded-host` -> `request.nextUrl.host`) and `protocol`, then call `evaluateEdgeRequest(...)`.
  - Lines 41–49 clone incoming headers via `const requestHeaders = new Headers(request.headers)`, delete every header in `decision.stripRequestHeaders`, and set every entry in `decision.injectRequestHeaders`.
  - Lines 64–77 handle `decision.action === "rewrite"`: when `decision.isBackendProxy` is `true`, `dest = new URL(decision.target)` and `NextResponse.rewrite(dest, { request: { headers: requestHeaders } })` is returned **without** deleting `"host"` from `requestHeaders`.
  - Consequently, Next.js emits `x-middleware-request-host: <slug>.gosmartclinic.com` inside `x-middleware-override-headers`, forwarding the client's frontend `Host` header to Railway on Vercel Edge rewrites.
- **`lib/tenant-edge.ts` (`evaluateEdgeRequest`, `normalizeEdgeHost`, `classifyEdgeHostname`, `resolveEdgeTenant`, `getBackendInternalUrl`, `getConfiguredBaseDomain`, `EdgeRoutingDecision`)**:
  - Line 517 defines `const stripRequestHeaders = [TENANT_HOST_HEADER, PROXY_SECRET_HEADER];`.
  - Lines 547–564 handle `/api/v1` and `/api/v1/*`: returns `{ action: "rewrite", target: "${backendUrl}${proxyPath}${search}", isBackendProxy: true, injectRequestHeaders: { "x-gsc-tenant-host": classification.normalizedHost, ... }, stripRequestHeaders, responseHeaders }`.
  - Confirmed zero-import compliance (no React/TSX/Node imports) and confirmed `resolveEdgeTenant` (`fetchImpl`) does not forward client `Host`.
- **`next.config.mjs`**:
  - Confirmed production guard (`NEXT_PUBLIC_API_URL` must be empty in production builds so browser requests use same-origin `/api/v1/*` proxy) and `rewrites()` returns `[]` in production.
- **`app/api/revalidate/route.ts`**:
  - Confirmed `/api/revalidate` is the only Next.js App Router API handler and is NOT proxied (`decision.isBackendProxy` is `undefined`).

### Backend Proxy, Tenant Resolution & CSRF Consumers
- **`backend/app/core/host_context.py` (`extract_verified_proxy_host`, `build_host_context`)**:
  - Verified that when `PROXY_SHARED_SECRET` is configured and `X-GSC-Proxy-Secret` matches in constant time, `effective = tenant_host_hdr or (request.headers.get("host") or "").strip()`. Thus, when `Host` is Railway's upstream host (`api.gosmartclinic.com` or `*.up.railway.app`) and `X-GSC-Tenant-Host` is `<slug>.gosmartclinic.com` (or `gosmartclinic.com`), tenant classification and resolution work purely from `X-GSC-Tenant-Host`.
  - Verified that if `X-GSC-Tenant-Host` were absent while `Host` is `api.gosmartclinic.com`, `classify_hostname("api.gosmartclinic.com")` fails closed as `unknown`.
- **`backend/app/core/csrf.py` (`validate_cookie_csrf`)**:
  - Verified that when `X-GSC-Proxy-Secret` verifies (or in dev/test when unset), `X-GSC-Tenant-Host` is classified and `https://<norm_host>` (or `http://` for local non-secure cookies) is added to `allowed_origins`, so browser `Origin: https://<slug>.gosmartclinic.com` passes CSRF even when `Host` is `api.gosmartclinic.com`.
- **`backend/app/main.py` & `backend/app/core/rate_limit.py`**:
  - Confirmed no other backend modules rely on client `Host` header for tenant identity or routing (`rate_limit.py` uses `X-Forwarded-For`/`X-Real-IP`/`request.client.host`).

### Existing Test Suites & Conventions
- **`scripts/test_subdomain_middleware.mjs`**:
  - Discovered why this bug escaped earlier testing: the script only transpiles and runs `lib/tenant-edge.ts` (`evaluateEdgeRequest`), never executing `middleware.ts` or inspecting `NextResponse.rewrite` headers.
- **`scripts/test_public_isr_revalidation.mjs`**:
  - Confirmed repo's idiomatic `fakeNextServer` sandbox pattern for transpiling and testing Next.js server/edge modules in Node.js.
- **`scripts/test_subdomain_config_ssot.mjs`**:
  - Confirmed `withIsolatedEnv(...)` pattern and verified `lib/tenant-edge.ts` zero-import / SSOT invariants.
- **`backend/tests/test_tenant_auth_isolation.py` & `backend/tests/core/test_proxy_and_security_headers.py`**:
  - Confirmed no existing backend test explicitly sends a Railway upstream `Host` (`api.gosmartclinic.com` / `*.up.railway.app`) alongside `X-GSC-Tenant-Host`.
- **`scripts/tests/e2e/e2e_subdomains_verification.mjs`**:
  - Runs local `next start` against local `uvicorn`, where Node's `http-proxy` sets `changeOrigin: true` and masks forwarded `Host` headers.

---

## 2. Tradeoffs Considered & Phase Breakdown Rationale

### Tradeoff 1: Delete `host` only in `middleware.ts` vs. both `middleware.ts` and `lib/tenant-edge.ts`
- **Option A (`middleware.ts` only):** Minimal 1-line edit (`requestHeaders.delete("host")` inside `if (decision.isBackendProxy)`). Works, but `evaluateEdgeRequest().stripRequestHeaders` still omits `"host"`, leaving the pure decision layer unaware of the proxy header contract.
- **Option B (`lib/tenant-edge.ts` only via `stripRequestHeaders`):** Keeps `middleware.ts` generic, but misses an explicit guard at the `isBackendProxy` rewrite boundary and deviates slightly from the explicit requirement to call `requestHeaders.delete("host")` in `middleware.ts`.
- **Chosen — Option C (Both, defense-in-depth):**
  - Add `"host"` to `stripRequestHeaders` ONLY in `evaluateEdgeRequest()`'s `isBackendProxy: true` branch in `lib/tenant-edge.ts`.
  - Explicitly call `requestHeaders.delete("host")` inside `if (decision.isBackendProxy)` in `middleware.ts`.
  - **Why:** Both pure decision-layer unit tests and `middleware.ts` execution tests verify the invariant; non-proxy routes (internal SSR rewrites, `/api/revalidate`, `/robots.txt`, `/sitemap.xml`) never strip `host`; zero extra runtime cost; zero new imports.

### Tradeoff 2: Should `x-forwarded-host` also be deleted?
- **Decision:** Do **not** delete `x-forwarded-host`.
- **Why:** Railway's edge/Envoy routes incoming requests by HTTP/1.1 `Host` / HTTP/2 `:authority`, not `X-Forwarded-Host`. Uvicorn's proxy middleware does not alter routing on `X-Forwarded-Host`, and Vercel's edge proxy manages `x-forwarded-*` headers itself. Keeping the fix targeted strictly to `host` avoids unintended side effects on observability or proxy header chains.

### Tradeoff 3: Testing strategy given local `next start` hides the bug
- **Challenge:** Local `next dev`/`next start` uses `http-proxy` with `changeOrigin: true`, so a naive local HTTP E2E test passes even *without* the fix!
- **Chosen Strategy (4-layer verification):**
  1. **Decision unit test** (`evaluateEdgeRequest()` in `scripts/test_subdomain_middleware.mjs`): verifies `stripRequestHeaders` contract.
  2. **Mocked `middleware.ts` execution test**: inspects the exact `Headers` object passed into `NextResponse.rewrite` / `NextResponse.next`.
  3. **Real `next/server` `NextRequest`/`NextResponse` wire-header test**: inspects actual `x-middleware-override-headers` and `x-middleware-request-host` emitted by Next.js 15 — this directly catches the exact bug that `next start` masks!
  4. **FastAPI upstream-Host integration tests** + **live Vercel Preview/Staging -> Railway verification script** (`scripts/verify_edge_proxy_upstream_host.mjs`): proves end-to-end compatibility from Vercel Edge through Railway to FastAPI.

### Why 3 Sequential Phases
1. **Phase 1 (Edge Fix + Middleware Tests):** Self-contained frontend/Edge fix with full unit, mock, and real `NextResponse` wire-header coverage so the root bug is fixed and regression-tested immediately.
2. **Phase 2 (Backend Upstream-Host Compatibility Tests):** Independent pytest integration suite proving FastAPI tenant resolution, auth, and cookie CSRF behave cleanly and fail closed when `Host` is `api.gosmartclinic.com` or `*.up.railway.app`.
3. **Phase 3 (Full Regression Gate + Vercel Preview/Staging to Railway E2E Verification):** Runs the entire repo's build/lint/typecheck/test gates and provides + executes the non-destructive live verification script against Vercel Preview/Staging -> Railway.

---

## 3. Checklist Verification Summary

- **Shared vs. process-local state:** Stateless per-request header manipulation; no process-local state added.
- **Symmetric startup validation:** Existing `next.config.mjs` (`NEXT_PUBLIC_API_URL` prod guard) and `backend/app/core/config.py` (`PROXY_SHARED_SECRET` prod/staging guard) remain intact; no new unvalidated runtime config gates introduced.
- **Config & test isolation:** Both frontend (`withIsolatedEnv` in `scripts/test_subdomain_middleware.mjs`) and backend (`monkeypatch` + `get_settings.cache_clear()` in `try/finally`) tests fully isolate from `.env.local`, `.env.development.local`, and `backend/.env`, testing both `PROXY_SHARED_SECRET`-set and unset modes.
- **Input boundaries & cleanup:** Spoofed `X-GSC-*` headers, mixed-case `Host`, internal path traversal (`/api/v1/public/../internal/...`), missing/invalid secrets, and cross-site `Origin` all fail closed; live verification script enforces `AbortController` timeouts with `clearTimeout` in `finally`.

---

## 4. Verification Strategy Overview

- **Phase 1 Gate:** `npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint`
- **Phase 2 Gate:** `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_tenant_auth_isolation.py`
- **Phase 3 Gate:**
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`
  - `npm test`
  - `npx tsc --noEmit`
  - `npm run lint`
  - `NEXT_PUBLIC_API_URL="" npm run build`
  - Live staging/preview verification: `node scripts/verify_edge_proxy_upstream_host.mjs --apex-url <VERCEL_PREVIEW_OR_STAGING_APEX> --tenant-url <VERCEL_STAGING_SUBDOMAIN>`

---

## Run Telemetry & Verification (`plan_draft`)

- **Model:** `gemini-4-neon-high`
- **Conversation ID:** `1d476814-1f3c-473e-8c28-a2d40ce41110`
- **Status:** `success`
- **Duration:** `359.33s`
- **Tokens:** input=128880, output=25513, thinking=14708, cache_read=1947280

### Tool Call Timeline

1. `run_command` (0.23s) — `rg -n "isBackendProxy|X-GSC-Tenant-Host|BACKEND_INTERNAL_URL|PROXY_SHARED_SECRET|resolveTenantEdge" middleware.ts lib/ backend/ scripts/ tests/ next.config.mjs package.json 2>/dev/null || true`
2. `run_command` (0.44s) — `grep -rnE "isBackendProxy|X-GSC-Tenant-Host|BACKEND_INTERNAL_URL|PROXY_SHARED_SECRET|resolveTenantEdge" middleware.ts lib/ backend/ scripts/ next.config.mjs package.json 2>/dev/null || true`
3. `run_command` (0.36s) — `wc -l middleware.ts lib/tenant-edge.ts scripts/test_subdomain_middleware.mjs next.config.mjs package.json backend/app/core/host_context.py backend/app/core/csrf.py`
4. `read_file` (0.89s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/middleware.ts`
5. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/package.json`
6. `run_command` (0.55s) — `grep -nE "stripRequestHeaders|injectRequestHeaders|isBackendProxy|evaluateEdgeRequest|host|Host|rewrites" lib/tenant-edge.ts next.config.mjs`
7. `read_file` (1.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
8. `read_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/next.config.mjs`
9. `read_file` (0.95s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
10. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_middleware.mjs`
11. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/backend/app/core/host_context.py`
12. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/backend/app/core/csrf.py`
13. `run_command` (0.32s) — `grep -rnE "headers\.get\(\"host\"|headers\.get\('host'|x-forwarded-host|TrustedHostMiddleware|x-gsc-tenant-host" backend/app/`
14. `run_command` (0.40s) — `grep -rnE "middleware\.ts|stripRequestHeaders|isBackendProxy" scripts/ docs/ 2>/dev/null || true`
15. `read_file` (0.26s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_config_ssot.mjs`
16. `run_command` (0.57s) — `wc -l backend/tests/core/test_proxy_and_security_headers.py scripts/tests/e2e/e2e_subdomains_verification.mjs`
17. `run_command` (0.08s) — `grep -nE "def test_|async function|X-GSC-|host|Host|proxy" backend/tests/core/test_proxy_and_security_headers.py scripts/tests/e2e/e2e_subdomains_verification.mjs | head -n 60`
18. `run_command` (0.17s) — `ls -la docs/ docs/features/ 2>/dev/null || true`
19. `run_command` (0.44s) — `grep -rn "P0-2\|isBackendProxy\|requestHeaders.delete\|Forwarded.*Host" docs/ 2>/dev/null || true`
20. `run_command` (0.63s) — `grep -rn "x-forwarded" middleware.ts lib/ app/ backend/app/ 2>/dev/null || true`
21. `run_command` (0.59s) — `grep -rnE "forwarded|ProxyHeaders|host" backend/app/main.py backend/app/core/rate_limit.py 2>/dev/null || true`
22. `run_command` (0.52s) — `grep -rnE "request\.url|request\.base_url|headers\.get\(.host" backend/app/`
23. `run_command` (0.58s) — `find app/api -type f 2>/dev/null || true`
24. `read_file` (0.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
25. `read_file` (0.52s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
26. `run_command` (0.21s) — `grep -rn "NextResponse\.rewrite\|NextResponse\.next\|x-middleware-request" middleware.ts app/ lib/ 2>/dev/null || true`
27. `run_command` (0.96s) — `grep -rnE "api\.gosmartclinic|railway\.app|\"Host\":|\"host\":" backend/tests/ 2>/dev/null || true`
28. `run_command` (0.48s) — `grep -n "x-middleware-override-headers\|x-middleware-request-" node_modules/next/dist/server/web/spec-extension/response.js 2>/dev/null || true`
29. `run_command` (0.40s) — `grep -n "handleMiddlewareField\|rewrite(" node_modules/next/dist/server/web/spec-extension/response.js 2>/dev/null || true`
30. `run_command` (0.16s) — `ls -ld node_modules backend/.venv 2>/dev/null || true`
31. `read_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/backend/tests/test_tenant_auth_isolation.py`
32. `run_command` (0.63s) — `grep -rn "next/server" scripts/ 2>/dev/null || true`
33. `read_file` (0.10s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_public_isr_revalidation.mjs`
34. `run_command` (0.49s) — `grep -nE "middleware|tenant-edge" scripts/test_subdomain_config_ssot.mjs`
35. `read_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/scripts/test_subdomain_config_ssot.mjs`
36. `run_command` (0.47s) — `grep -n "SUBDOMAIN_BRAND_SCOPED_FILES\|middleware\.ts" scripts/test_subdomain_config_ssot.mjs`
37. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/check-other-pendin-issues-from-archi/00_execution_plan.md`
38. `run_command` (0.62s) — `git rev-parse --abbrev-ref HEAD && git rev-parse --short HEAD`
39. `read_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/lib/tenant-edge.ts`
40. `write_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/00_execution_plan.md`
41. `write_file` (0.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-2-edge-middleware-forwards-client/docs/features/p0-2-edge-middleware-forwards-client/01_plan_chat.md`
42. `run_command` (0.47s) — `git status --short`

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```
