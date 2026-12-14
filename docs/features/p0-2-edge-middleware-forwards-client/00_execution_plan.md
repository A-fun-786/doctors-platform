# Execution Plan: P0-2. Edge Middleware Forwards Client Host Header on External Backend Proxy Rewrites

**Feature Slug:** `p0-2-edge-middleware-forwards-client`  
**Baseline Branch:** `feat/p0-2-edge-middleware-forwards-client-branched-1` (HEAD `5133b2b`)  
**Problem Statement:** In `middleware.ts`, `const requestHeaders = new Headers(request.headers)` retains the client's frontend `Host` header (e.g., `<slug>.gosmartclinic.com`, `gosmartclinic.com`, `<slug>.staging.gosmartclinic.com`) and passes it into `NextResponse.rewrite(dest, { request: { headers: requestHeaders } })` whenever `decision.isBackendProxy` is `true`. Local `next dev` / `next start` masks this bug because Node's `http-proxy` uses `changeOrigin: true`, but on **Vercel Edge -> Railway** (`api.gosmartclinic.com` / `*.up.railway.app`), forwarding `x-middleware-request-host` causes Railway's edge router to reject or misroute the request with `404 Not Found`. Tenant identity is already carried in `X-GSC-Tenant-Host` (verified via `X-GSC-Proxy-Secret`).

---

## Phase 1: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests

### Goal & Architectural Choices
- **Goal:** Prevent `middleware.ts` from forwarding the incoming frontend `Host` header on external backend proxy rewrites (`decision.isBackendProxy === true`) while preserving `Host` on all internal Next.js rewrites and `NextResponse.next()` pass-throughs, and add direct `middleware.ts` execution tests (mocked and real `next/server` wire-header verification) that would catch any regression.
- **Architectural Choices:**
  1. **Explicit `host` deletion in `middleware.ts`:** Inside the `if (decision.isBackendProxy)` branch (before `NextResponse.rewrite`), call `requestHeaders.delete("host")`. Because Fetch `Headers` lookup/deletion is case-insensitive, this strips `Host`, `host`, and `HOST` so Next.js omits `host` from `x-middleware-override-headers` and does not emit `x-middleware-request-host`. Vercel Edge then sets the upstream HTTP `Host` / HTTP/2 `:authority` from `dest` (`api.gosmartclinic.com` or `*.up.railway.app`).
  2. **Decision-contract defense-in-depth in `lib/tenant-edge.ts`:** In `evaluateEdgeRequest()`'s `/api/v1` proxy branch (`isBackendProxy: true`), return `stripRequestHeaders: [...stripRequestHeaders, "host"]`. Keep all non-proxy decisions (`next`, internal `rewrite`, `redirect`, blocked `/api/v1/internal/*`) on `[TENANT_HOST_HEADER, PROXY_SECRET_HEADER]` (without `"host"`) so internal App Router Server Components (`app/robots.ts`, `app/sitemap.ts`, `app/manifest.webmanifest/route.ts`, `lib/tenant-branding-server.ts`) continue receiving `headers().get("host")`. Keep `lib/tenant-edge.ts` strictly zero-import.
  3. **Direct `middleware.ts` test harness in `scripts/test_subdomain_middleware.mjs`:** Existing tests only exercised `lib/tenant-edge.ts` in isolation, never executing `middleware.ts`. Add a `withIsolatedEnv(...)` helper (clearing and restoring `BACKEND_INTERNAL_URL`, `API_URL`, `NEXT_PUBLIC_API_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NODE_ENV`, `VERCEL_ENV` in `finally`) and test `middleware()` in two modes:
     - **Mocked `next/server` sandbox** (matching `scripts/test_public_isr_revalidation.mjs`): inspects the exact `Headers` instance passed to `NextResponse.rewrite` / `NextResponse.next` / `NextResponse.redirect`.
     - **Real `next/server` (`NextRequest` + `NextResponse`) wire-header test**: inspects actual Next.js 15 serialized headers (`x-middleware-rewrite`, `x-middleware-override-headers`, `x-middleware-request-host`, `x-middleware-request-x-gsc-tenant-host`, `x-middleware-request-x-gsc-proxy-secret`) so local test runs catch the exact Vercel Edge wire format that `next start`'s `http-proxy` hides.

### Files
- Modify: `middleware.ts`
- Modify: `lib/tenant-edge.ts`
- Modify: `scripts/test_subdomain_middleware.mjs`

### Edge Cases
- **Case-variant `Host` headers:** Incoming `Host`, `HOST`, or `host` must all be removed when `decision.isBackendProxy` is `true`.
- **Spoofed proxy headers alongside client `Host`:** Client sends `Host: apollo.gosmartclinic.com`, `X-GSC-Tenant-Host: evil.gosmartclinic.com`, `X-GSC-Proxy-Secret: wrong` on `/api/v1/auth/login` -> `host` deleted, spoofed headers overwritten with trusted `apollo.gosmartclinic.com` and configured `PROXY_SHARED_SECRET`.
- **Preservation of non-Host client headers:** `Cookie`, `Authorization`, `Origin`, `Referer`, `Content-Type`, `X-Requested-With`, and `User-Agent` must still be forwarded to FastAPI on `/api/v1/*`.
- **Path & query edge cases:** Exact `/api/v1`, trailing slash `/api/v1/appointments/`, and query strings `/api/v1/public/available-slots?date=2026-12-15` must all strip `host` and preserve path/trailing slash/query on `dest`.
- **`Host` absent, `X-Forwarded-Host` present:** `middleware.ts` falls back to `x-forwarded-host` for `rawHost`, injects `x-gsc-tenant-host`, and ensures `host` is not present in forwarded headers.
- **Dev/default mode (`PROXY_SHARED_SECRET` unset):** `host` is still deleted on `isBackendProxy: true`; `x-gsc-tenant-host` is still injected; spoofed `x-gsc-proxy-secret` is stripped and not re-injected.
- **Non-proxy routes MUST retain `Host`:** Internal rewrites (`/tenant-site/apollo`, `/tenant-not-found`, `/apex-dashboard-not-found`), blocked internal API paths (`/api/v1/internal/*`, double-encoded `%2569nternal`, traversal `/api/v1/public/../internal/...`), and `next()` pass-throughs (`/api/revalidate`, `/robots.txt`, `/`, `/portal`) must keep `host` intact.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_evaluate_edge_request_strips_host_only_on_backend_proxy` | Assert `evaluateEdgeRequest()` includes `"host"` in `stripRequestHeaders` for `/api/v1` and `/api/v1/*` (`isBackendProxy: true`), and excludes `"host"` for `/api/revalidate`, `/api/v1/internal/*`, internal subdomain rewrites, and redirects | `unit` |
| `test_middleware_deletes_host_on_subdomain_and_apex_api_proxy` | Execute `middleware()` with mocked `next/server` under isolated env (`BACKEND_INTERNAL_URL=https://api.gosmartclinic.com` and `https://backend-staging.up.railway.app`); verify `request.headers.has("host") === false`, `dest` matches backend URL, `x-gsc-tenant-host` + `x-gsc-proxy-secret` are injected, and `cookie`/`authorization`/`origin`/`content-type` are preserved for subdomain, apex, `www`, and staging hosts | `mock` |
| `test_middleware_handles_case_variant_host_spoofed_headers_and_dev_mode` | Execute `middleware()` with uppercase `HOST`, spoofed `X-GSC-*`, `x-forwarded-host` fallback, trailing slash + query string, and unset `PROXY_SHARED_SECRET` (dev mode); verify `host` is always deleted on proxy rewrites and spoofed secrets never leak | `mock` |
| `test_middleware_preserves_host_on_internal_rewrites_and_next` | Execute `middleware()` for subdomain `/` -> `/tenant-site/apollo`, blocked `/api/v1/internal/tenant-resolve` -> `/tenant-not-found` (404), `/api/revalidate`, and `/robots.txt`; verify `request.headers.get("host")` is preserved intact | `mock` |
| `test_middleware_real_next_response_wire_headers_omit_host` | Execute `middleware()` with real `next/server` `NextRequest`/`NextResponse`; assert `x-middleware-rewrite` targets `https://api.gosmartclinic.com/api/v1/...`, `x-middleware-request-host` is `null`, `x-middleware-override-headers` does NOT contain `host`, `x-middleware-request-x-gsc-tenant-host` equals `apollo.gosmartclinic.com`, and internal rewrite DOES emit `x-middleware-request-host: apollo.gosmartclinic.com` | `integration` |

---

## Phase 2: Backend Upstream-Host Compatibility & CSRF/Tenant Isolation Tests

### Goal & Architectural Choices
- **Goal:** Prove with automated FastAPI integration tests that once Edge middleware stops forwarding the client `Host` header—so Railway delivers `Host: api.gosmartclinic.com` or `Host: <service>.up.railway.app` to FastAPI—every tenant-scoped, apex-scoped, public branding, auth login, and cookie-CSRF-protected endpoint continues to resolve tenant context strictly from verified `X-GSC-Tenant-Host` and fails closed on missing/invalid proxy signatures or untrusted origins.
- **Architectural Choices:**
  1. **Zero unnecessary backend production changes:** Code inspection confirmed `backend/app/core/host_context.py` (`extract_verified_proxy_host`) prioritizes `X-GSC-Tenant-Host` over `Host` when `X-GSC-Proxy-Secret` verifies, and `backend/app/core/csrf.py` (`validate_cookie_csrf`) adds the verified `X-GSC-Tenant-Host` origin (`https://<tenant-host>`) to `allowed_origins`. Add dedicated regression tests in `backend/tests/test_tenant_auth_isolation.py` rather than modifying already-correct backend code (only patch backend if a test uncovers a real defect).
  2. **Strict env isolation in pytest:** Use `monkeypatch.setenv` / `monkeypatch.delenv` for `TENANT_BASE_DOMAIN`, `PROXY_SHARED_SECRET`, `COOKIE_SECURE`, and `ENVIRONMENT` paired with `get_settings.cache_clear()` in `try/finally` blocks so tests never inherit values from local `backend/.env`.

### Files
- Modify: `backend/tests/test_tenant_auth_isolation.py`

### Edge Cases
- **Railway custom domain & `.up.railway.app` `Host` on subdomain requests:** `Host: api.gosmartclinic.com` or `Host: backend-staging.up.railway.app` paired with `X-GSC-Tenant-Host: apollo.gosmartclinic.com` (or `apollo.staging.gosmartclinic.com`) + valid `X-GSC-Proxy-Secret` must resolve tenant `apollo`, pass CSRF for `Origin: https://apollo.gosmartclinic.com`, and return clinic-scoped data.
- **Railway `Host` on apex requests:** `Host: api.gosmartclinic.com` + `X-GSC-Tenant-Host: gosmartclinic.com` + valid secret + `Origin: https://gosmartclinic.com` must resolve `kind == "apex"` cleanly.
- **Missing `X-GSC-Tenant-Host` with Railway `Host`:** `Host: api.gosmartclinic.com` + valid secret + empty/omitted `X-GSC-Tenant-Host` must classify `api.gosmartclinic.com` as `unknown` (fail-closed, never treated as apex or valid clinic subdomain).
- **Missing or invalid `X-GSC-Proxy-Secret` with Railway `Host`:** Must fail closed with `403 Forbidden` even when `X-GSC-Tenant-Host` is a valid clinic subdomain.
- **Untrusted `Origin` with Railway `Host`:** Cookie-authenticated mutating request carrying `Host: api.gosmartclinic.com`, valid `X-GSC-Tenant-Host`, valid secret, and `Origin: https://evil.com` must fail closed with `403 Forbidden`.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_proxied_subdomain_requests_succeed_with_railway_upstream_host` | With `TENANT_BASE_DOMAIN=gosmartclinic.com`, `PROXY_SHARED_SECRET`, `COOKIE_SECURE=true`, send `Host: api.gosmartclinic.com` and `Host: backend-production.up.railway.app` alongside `X-GSC-Tenant-Host: apollo.gosmartclinic.com` and valid secret; verify `GET /api/v1/public/tenant-branding`, `POST /api/v1/auth/login`, and cookie-authenticated mutating endpoint (`Origin: https://apollo.gosmartclinic.com`) succeed | `integration` |
| `test_proxied_apex_requests_succeed_with_railway_upstream_host` | Send `Host: api.gosmartclinic.com`, `X-GSC-Tenant-Host: gosmartclinic.com`, valid secret, and `Origin: https://gosmartclinic.com`; verify apex owner portal auth/CSRF works cleanly | `integration` |
| `test_railway_upstream_host_fails_closed_without_valid_proxy_secret_or_tenant_host` | With `Host: api.gosmartclinic.com`: (a) missing/wrong `X-GSC-Proxy-Secret` returns `403`; (b) missing `X-GSC-Tenant-Host` resolves `unknown` (rejected on tenant-scoped endpoints); (c) evil `Origin: https://evil.com` on cookie-auth mutation returns `403` | `integration` |

---

## Phase 3: Regression Gate & Vercel Preview/Staging to Railway E2E Verification

### Goal & Architectural Choices
- **Goal:** Verify the entire repository stays green across all local automated suites (backend pytest, frontend tests, TypeScript check, ESLint, Next.js production build) and provide + execute a repeatable, non-destructive end-to-end verification script against Vercel Preview/Staging -> Railway to confirm upstream `Host` routing succeeds in the real edge environment.
- **Architectural Choices:**
  1. **Repeatable non-destructive live verification script (`scripts/verify_edge_proxy_upstream_host.mjs`):** Accepts `--apex-url` (e.g., `https://staging.gosmartclinic.com` or Vercel preview URL) and optional `--tenant-url` (e.g., `https://<slug>.staging.gosmartclinic.com`) via CLI args or env vars (`VERIFY_APEX_URL`, `VERIFY_TENANT_URL`), with optional `--vercel-bypass-secret` header support for password-protected Vercel Preview deployments. Never mutates database state or hardcodes secrets.
  2. **Explicit Railway 404 vs FastAPI response discrimination:** Inspects HTTP status, `content-type`, Railway fallback headers/body markers (`"Application not found"`, `x-railway-fallback`), and FastAPI JSON payload shape on `/api/v1/health` and `/api/v1/public/tenant-branding` so upstream Railway host-routing failures are immediately distinguishable from application-level errors.
  3. **Full local build & verification gate:** Run all `AGENTS.md` verification commands (`ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `NEXT_PUBLIC_API_URL="" npm run build`) to confirm Edge Middleware bundles cleanly without Node-only imports or SSOT regressions.

### Files
- Create: `scripts/verify_edge_proxy_upstream_host.mjs`

### Edge Cases
- **Missing CLI/env target URLs:** Script exits non-zero with concise usage guidance rather than silently probing production.
- **Vercel Preview protection (`x-vercel-protection-bypass`):** Optional flag/env allows running against protected Vercel Preview deployments without disabling protection.
- **Upstream Railway 404 vs FastAPI 404:** Subdomain `/api/v1/health` returning 404 or non-JSON body fails loudly as a suspected upstream `Host` routing failure; `/api/v1/internal/tenant-resolve` MUST return `404` (Confirming Edge internal-route blocking remains intact).
- **Non-proxy HTML routes still resolve tenant `Host`:** `GET /` on apex and tenant subdomain must return HTTP 200 with `Vary: Host` (proving `Host` deletion did not leak onto SSR/RSC routes).
- **Network timeout cleanup:** All `fetch()` calls use `AbortController` timeouts with `clearTimeout` in `finally` so the verification script never hangs on unreachable staging hosts.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_verify_script_local_mock_edge_and_upstream_rejection` | Run `scripts/verify_edge_proxy_upstream_host.mjs` against a local test HTTP fixture simulating both healthy proxy routing (200 JSON) and Railway `404 Application not found` failure to verify pass/fail detection and CLI arg validation | `integration` |
| `test_full_local_regression_gate` | Execute `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `NEXT_PUBLIC_API_URL="" npm run build` | `integration` |
| `test_vercel_preview_staging_to_railway_e2e` | Run `node scripts/verify_edge_proxy_upstream_host.mjs --apex-url <VERCEL_PREVIEW_OR_STAGING_APEX> --tenant-url <VERCEL_STAGING_SUBDOMAIN>` against live Vercel Preview/Staging -> Railway; verify `/api/v1/health` (200 JSON), `/api/v1/public/tenant-branding` (200 clinic branding JSON on subdomain), `/api/v1/internal/tenant-resolve` (404 blocked), and `/` (200 HTML with `Vary: Host`) | `e2e` |
