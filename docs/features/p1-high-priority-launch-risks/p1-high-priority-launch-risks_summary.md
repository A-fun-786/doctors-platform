# P1 High-Priority Launch Risks

Approved plan: `docs/features/p1-high-priority-launch-risks/00_execution_plan.md`

## Phase 1: Backend Proxy Hop Default (`TRUSTED_PROXY_COUNT=2`) & XFF Hop Observability
- **Settings Contract (`backend/app/core/config.py`):**
  - `Settings.validate_production_settings()` defaults `TRUSTED_PROXY_COUNT = 2` whenever `ENVIRONMENT.lower().strip() in {"production", "staging"}` and `"TRUSTED_PROXY_COUNT" not in self.model_fields_set and self.TRUSTED_PROXY_COUNT == 0`.
  - Explicit `TRUSTED_PROXY_COUNT` overrides (`0`, `1`, `3`, etc.) are preserved; `development` and `test` remain `0` unless explicitly set.
- **XFF Parsing & Client IP Resolution (`backend/app/core/rate_limit.py`):**
  - `parse_xff_hops(request: Request) -> list[str]` extracts stripped non-empty `X-Forwarded-For` hops left-to-right (supporting both comma-joined and multi-header `getlist` values).
  - `get_client_ip(request: Request) -> str` reuses `parse_xff_hops(request)` and selects `hops[max(0, len(hops) - trusted_count)]` when `TRUSTED_PROXY_COUNT > 0`, falling back to `X-Real-IP`, `request.client.host`, then `"127.0.0.1"`.
- **Observability & Startup Warnings (`backend/app/main.py`):**
  - `request_lifecycle_middleware` emits integer `xff_hop_count=len(parse_xff_hops(request))` in `http_request_*` log events (including `http_request_server_error` and `http_request_unhandled_exception`, never logging raw `X-Forwarded-For` strings).
  - `lifespan()` calls `get_settings()` and logs non-fatal warnings in `production`/`staging`: `production_low_trusted_proxy_count` if `TRUSTED_PROXY_COUNT < 2` and `production_maintenance_secret_missing` if `INTERNAL_MAINTENANCE_SECRET` is blank.
- **Env Template (`backend/.env.example`):**
  - Documents `RATE_LIMIT_STAFF_RESET=5/minute`, `# TRUSTED_PROXY_COUNT=2`, `# REDIS_URL=...`, and `# UVICORN_WORKERS=2`.
- **Verification:** `25 passed` in both default and polluted (`TRUSTED_PROXY_COUNT=1 INTERNAL_MAINTENANCE_SECRET=leaked`) shell environments across `backend/tests/core/{test_proxy_and_security_headers,test_health_and_models,test_rate_limit_and_logging}.py`. Run logs: `phase_01_01_implement.md`, `phase_01_03_fix_r1.md`.

## Phase 2: Edge Tenant Cache (KV REST + Timeout), 503 Backend Blip Handling, and `www.` Canonical 308 Redirect
- **KV REST Edge Cache (`lib/tenant-edge.ts`, `app/api/revalidate/route.ts`, `.env.example`):**
  - `KV_REST_API_URL` + `KV_REST_API_TOKEN` (with `UPSTASH_REDIS_REST_*` fallback) use `GET ${kv.url}/get/<encodedKey>` for reads and `POST ${kv.url}` JSON command arrays (`["SET", key, serialized, "EX", 60]` and batched `["DEL", ...keys]`) for writes/purges, all bounded by `DEFAULT_KV_TIMEOUT_MS = 1000` (`kvTimeoutMs` override) via `AbortController` cleared in `finally`.
  - Partial KV configuration (only URL or only token set) emits a once-per-isolate `console.warn` and falls back cleanly to `localMemoryCache`.
  - `purgeTenantEdgeCache(hosts, fetchImpl?, kvTimeoutMs?)` returns `PurgeTenantEdgeCacheResult` (`{ backend: "kv" | "memory", purged: number, ok: boolean }`); `POST /api/revalidate` exposes `edge_cache_backend` and `kv_purged` in its `200` JSON payload.
  - `.env.example` documents `KV_REST_API_URL=` and `KV_REST_API_TOKEN=`.
- **503 Backend Blip Handling (`lib/tenant-edge.ts`, `app/service-unavailable/page.tsx`, `app/[slug]/page.tsx`, `app/manifest.webmanifest/route.ts`, `app/sitemap.ts`):**
  - `EdgeTenantResolution` includes `backendUnavailable?: boolean` and `statusCode?: number`. `resolveEdgeTenant()` enforces `DEFAULT_EDGE_RESOLVE_TIMEOUT_MS = 4000` (`timeoutMs` override), caches `{ found: false, statusCode: 404 }` **only** on `404`, and returns `{ found: false, backendUnavailable: true, statusCode }` (skipping cache writes) on non-404 errors, invalid/non-JSON `200` responses, or network/`AbortError` timeouts.
  - `evaluateEdgeRequest()` rewrites both clinic subdomains and legacy `/{slug}` / `/dr/{slug}` requests to `/service-unavailable` with `status: 503`, `Vary: Host`, `Retry-After: 15`, `Cache-Control: no-store`, and `X-Robots-Tag: noindex, nofollow`.
  - `app/service-unavailable/page.tsx` is zero-fetch, `noindex, nofollow`, SSOT-compliant (`BRAND_CONFIG`, `BrandLogo`, `bg-hospital-surface`, `bg-brand-600`, `<Link href="/">`), and blocked externally with `404` via `INTERNAL_ONLY_PATH_PREFIXES`.
  - `app/[slug]/page.tsx` and `app/sitemap.ts` throw on `backendUnavailable`; `app/manifest.webmanifest/route.ts` returns HTTP `503` with `Retry-After: 15` and `Cache-Control: no-store`.
- **`www.` Canonical Redirect (`lib/tenant-edge.ts`):**
  - `classifyEdgeHostname("www.<base>", base)` remains `{ kind: "apex", normalizedHost: "www.<base>", slug: null }`.
  - `evaluateEdgeRequest()` issues `308` redirect to `${apexOrigin}${canonicalPath}${search}` for `www.<baseDomain>` (when `!baseDomain.startsWith("www.")`) after malformed-path `404`, `/api/v1/internal/*` `404`, and `/_next/*` + `/api/revalidate` passthrough, using normalized `pathname` (collapsing `//evil.com`).
- **Verification:** `npm run lint` (`0` errors/warnings), `npx tsc --noEmit`, `npm run build` (`19/19` static routes), and full `npm test` (`test_subdomain_config_ssot` `9/9`, `test_subdomain_middleware` `13/13` in clean & polluted KV env, `test_public_isr_revalidation` `5/5`, `test_subdomain_auth_ui` `8/8`) all passed after final edits. Run log: `phase_02_01_implement.md`.
