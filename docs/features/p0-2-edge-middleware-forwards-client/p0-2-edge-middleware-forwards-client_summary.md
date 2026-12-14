# P0-2. Edge Middleware Forwards Client Host He...

Approved plan: `docs/features/p0-2-edge-middleware-forwards-client/00_execution_plan.md`

## Phase 1: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests
- **Edge Proxy Request Contract (`lib/tenant-edge.ts`, `middleware.ts`):**
  - On external FastAPI proxy rewrites (`/api/v1` and `/api/v1/*`, `decision.isBackendProxy === true`), `evaluateEdgeRequest()` includes `"host"` in `stripRequestHeaders` alongside `x-gsc-tenant-host` and `x-gsc-proxy-secret`, and `middleware.ts` explicitly executes `requestHeaders.delete("host")` before `NextResponse.rewrite(dest, { request: { headers: requestHeaders } })`.
  - Next.js Edge therefore omits `x-middleware-request-host` and excludes `host` from `x-middleware-override-headers`, allowing Vercel Edge -> Railway to set the upstream HTTP `Host` / `:authority` header to `api.gosmartclinic.com` or `*.up.railway.app` while still forwarding `X-GSC-Tenant-Host: <normalizedHost>` and `X-GSC-Proxy-Secret: <PROXY_SHARED_SECRET>` (plus `Cookie`, `Authorization`, `Origin`, `Referer`, `Content-Type`, etc.).
  - All non-proxy routes (internal App Router rewrites like `/tenant-site/<slug>`, 404 rewrites, redirects, and `NextResponse.next()` pass-throughs) preserve the client `Host` header.
- **Phase 2 Test Implications:** Backend FastAPI tests must assume incoming `Host` on proxied requests is the Railway/API host (e.g. `api.gosmartclinic.com` or `*.up.railway.app`) and tenant/apex resolution + CSRF origin allowlisting must rely strictly on verified `X-GSC-Tenant-Host` + `X-GSC-Proxy-Secret`, failing closed (`403` / `unknown`) when proxy headers or `Origin` are missing/invalid.

## Phase 2: Backend Upstream-Host Compatibility & CSRF/Tenant Isolation Tests
- **Host Classification & Proxy Contract (`backend/app/core/host_context.py`):**
  - `classify_hostname()` excludes `{"www", "api", "admin"}` from single-level subdomains (`sub not in {"www", "api", "admin"}`, matching `lib/tenant-edge.ts`), so `api.<TENANT_BASE_DOMAIN>` and `admin.<TENANT_BASE_DOMAIN>` classify as `"unknown"`.
  - When `PROXY_SHARED_SECRET` is configured and verified (`is_proxied=True`), `extract_verified_proxy_host()` reads tenant identity strictly from `X-GSC-Tenant-Host` with zero fallback to the incoming `Host` header, and `build_host_context()` classifies empty `raw_host` on proxied requests as `"unknown"` (never `"apex"`).
  - With `Host: api.gosmartclinic.com` or `Host: *.up.railway.app`, verified `X-GSC-Proxy-Secret` + `X-GSC-Tenant-Host` resolves clinic subdomains (`apollo.gosmartclinic.com`, `apollo.staging.gosmartclinic.com`) and apex (`gosmartclinic.com`, `www.gosmartclinic.com`) cleanly; missing/empty `X-GSC-Tenant-Host` resolves `"unknown"` regardless of `Host` (fail-closed across `/api/v1/public/tenant-branding` -> `404`, `/api/v1/public/tenants/{slug}` -> `400`, `/api/v1/auth/login` -> `404`, `/api/v1/staff` -> `401`, `/api/v1/owner/portal` -> `401`/`403`).
- **CSRF & Secret Enforcement (`backend/app/core/csrf.py`, `backend/app/api/deps.py`):**
  - `validate_cookie_csrf()` trusts `https://<X-GSC-Tenant-Host>` when `X-GSC-Proxy-Secret` matches and `COOKIE_SECURE=true`, even with Railway `Host` (`api.gosmartclinic.com` / `*.up.railway.app`), and blocks untrusted or cross-tenant `Origin` headers with `403`.
  - **Phase 3 Verification Implications:** When probing Vercel Preview/Staging -> Railway E2E (`scripts/verify_edge_proxy_upstream_host.mjs`), healthy proxied subdomain `/api/v1/public/tenant-branding` and `/api/v1/health` requests return `200` JSON, whereas direct unproxied or blocked `/api/v1/internal/*` requests return `404` (Edge rewrite) or `403` (backend proxy guard), distinguishable from Railway upstream `404 Application not found` (`x-railway-fallback`).

## Phase 3: Regression Gate & Vercel Preview/Staging to Railway E2E Verification
- **Live Verification CLI (`scripts/verify_edge_proxy_upstream_host.mjs`):**
  - Exports `parseArgs`, `normalizeBaseUrl`, `detectRailwayFallback`, `hasVaryHost`, `verifyEdgeProxyUpstreamHost`, and `formatUsage`.
  - Accepts `--apex-url` (`VERIFY_APEX_URL`), optional `--tenant-url` (`VERIFY_TENANT_URL`), optional `--vercel-bypass-secret` (`VERIFY_VERCEL_BYPASS_SECRET` / `VERCEL_AUTOMATION_BYPASS_SECRET`), and `--timeout-ms` (`VERIFY_TIMEOUT_MS`, default `10000`). Exits `2` with usage if `--apex-url` is missing or malformed.
  - Validates non-destructively (with `redirect: "manual"` and `AbortController` timeouts cleared in `finally`):
    - `/api/v1/health` (apex & tenant): HTTP `200` JSON (`status === "healthy"`, `service === "doctor-platform-api"`), rejecting `x-railway-fallback` / `"Application not found"`.
    - `/api/v1/public/tenant-branding` (tenant): HTTP `200` JSON (`slug`, `clinic_name`, `status` in `active|suspended`), rejecting Railway fallback markers.
    - `/api/v1/internal/tenant-resolve` (apex & tenant): HTTP `404` without Railway fallback markers.
    - `/` (apex & tenant): HTTP `200` `text/html` with `Vary` containing `Host`.
- **Fixture Suite & Regression Gate (`scripts/test_verify_edge_proxy_upstream_host.mjs`, `package.json`):**
  - Wired `node scripts/test_verify_edge_proxy_upstream_host.mjs` (`8/8` checks) into `npm run test:subdomains` / `npm test`.
  - Verified full local regression gate passes: `pytest backend/tests` (`486 passed, 2 skipped` Postgres-only under SQLite), `npm test`, `npx tsc --noEmit`, `npm run lint`, and `NEXT_PUBLIC_API_URL="" npm run build` (`Middleware` `86.5 kB`). Live `test_vercel_preview_staging_to_railway_e2e` remains pending push/deployment to a live Vercel Preview/Staging URL.
