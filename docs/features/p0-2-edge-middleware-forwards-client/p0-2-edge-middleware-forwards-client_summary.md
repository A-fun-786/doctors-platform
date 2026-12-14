# P0-2. Edge Middleware Forwards Client Host He...

Approved plan: `docs/features/p0-2-edge-middleware-forwards-client/00_execution_plan.md`

## Phase 1: Strip Client Host Header on External Backend Proxy Rewrites & Edge Middleware Tests
- **Edge Proxy Request Contract (`lib/tenant-edge.ts`, `middleware.ts`):**
  - On external FastAPI proxy rewrites (`/api/v1` and `/api/v1/*`, `decision.isBackendProxy === true`), `evaluateEdgeRequest()` includes `"host"` in `stripRequestHeaders` alongside `x-gsc-tenant-host` and `x-gsc-proxy-secret`, and `middleware.ts` explicitly executes `requestHeaders.delete("host")` before `NextResponse.rewrite(dest, { request: { headers: requestHeaders } })`.
  - Next.js Edge therefore omits `x-middleware-request-host` and excludes `host` from `x-middleware-override-headers`, allowing Vercel Edge -> Railway to set the upstream HTTP `Host` / `:authority` header to `api.gosmartclinic.com` or `*.up.railway.app` while still forwarding `X-GSC-Tenant-Host: <normalizedHost>` and `X-GSC-Proxy-Secret: <PROXY_SHARED_SECRET>` (plus `Cookie`, `Authorization`, `Origin`, `Referer`, `Content-Type`, etc.).
  - All non-proxy routes (internal App Router rewrites like `/tenant-site/<slug>`, 404 rewrites, redirects, and `NextResponse.next()` pass-throughs) preserve the client `Host` header.
- **Phase 2 Test Implications:** Backend FastAPI tests must assume incoming `Host` on proxied requests is the Railway/API host (e.g. `api.gosmartclinic.com` or `*.up.railway.app`) and tenant/apex resolution + CSRF origin allowlisting must rely strictly on verified `X-GSC-Tenant-Host` + `X-GSC-Proxy-Secret`, failing closed (`403` / `unknown`) when proxy headers or `Origin` are missing/invalid.
