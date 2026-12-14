# Execution Plan: P1 High-Priority Launch Risks

**Feature Slug:** `p1-high-priority-launch-risks`  
**Baseline Branch / Worktree:** `feat/p1-high-priority-launch-risks-branched-1` (`5133b2b`, branched from `develop`)  
**Scope:** Eliminate all 6 P1 pre-launch reliability, security, caching, cron, branch-governance, and runbook risks before production cutover:
1. Default `TRUSTED_PROXY_COUNT` to `2` in production/staging (`config.py`, `rate_limit.py`, `main.py`) for `Browser → Vercel Edge → Railway → FastAPI` + add XFF hop observability.
2. Harden Edge tenant caching with Upstash/Vercel KV REST (`KV_REST_API_URL` + `KV_REST_API_TOKEN`), return HTTP `503` (instead of `404`) on non-404 backend errors/timeouts in `resolveEdgeTenant`, and canonicalize `www.<base>` → `https://<base>` via `308` redirect (`lib/tenant-edge.ts`).
3. Schedule daily automated maintenance cleanup calling `POST /api/v1/internal/maintenance/cleanup` (`.github/workflows/maintenance-cleanup.yml`) and verify execution under PostgreSQL `FORCE RLS` (`app_user`).
4. Update CI/CD Docker publishing, create release branch drift verification tooling, and modernize `docs/production/deployment.md` and `docs/production/dr_and_cutover_runbook.md` for the subdomain + RLS + Edge architecture.

> **Test Environment & Isolation Invariant:**  
> Local worktrees may contain gitignored `.env`, `.env.local`, `.env.development.local`, and `backend/.env` files. Every new or modified backend test MUST instantiate `Settings(_env_file=None, ...)` with explicit env clearing/overrides and `get_settings.cache_clear()` in `try ... finally` blocks. Every frontend test script MUST snapshot and restore `process.env` in `try ... finally` blocks so tests pass identically with or without local `.env*` files.

---

## Phase 1: Backend Proxy Hop Default (`TRUSTED_PROXY_COUNT=2`) & XFF Hop Observability

### Goal & Architectural Choices
- **Goal:** Prevent false `429 Too Many Requests` lockouts on `5/minute` auth limits (`RATE_LIMIT_AUTH`, `RATE_LIMIT_STAFF_RESET`) caused by bucketing multiple end users behind the same Vercel Edge egress IP when `TRUSTED_PROXY_COUNT=1`, and expose non-PII `X-Forwarded-For` hop count telemetry so operators can verify exact proxy hops on staging.
- **Architectural Choices:**
  1. **Default `TRUSTED_PROXY_COUNT=2` in Both `production` and `staging` (`backend/app/core/config.py`):**
     - Move/extend the unset-default guard in `Settings.validate_production_settings()` so when `ENVIRONMENT.lower() in {"production", "staging"}` and `"TRUSTED_PROXY_COUNT" not in self.model_fields_set and self.TRUSTED_PROXY_COUNT == 0`, `self.TRUSTED_PROXY_COUNT = 2` (up from `1`, and no longer leaving `staging` at `0`).
     - Preserve explicit overrides (`TRUSTED_PROXY_COUNT=0`, `1`, `3`, etc.) so self-hosted single-proxy Nginx/Caddy deployments (`TRUSTED_PROXY_COUNT=1`) remain fully supported.
  2. **Shared XFF Parsing Helper & Hop Observability (`backend/app/core/rate_limit.py`, `backend/app/main.py`):**
     - Extract `parse_xff_hops(request: Request) -> list[str]` in `rate_limit.py` and reuse it from `get_client_ip(request)` (avoiding duplicate header-splitting logic).
     - Update `get_client_ip()` docstring to reflect the 2-hop `Browser → Vercel Edge → Railway → FastAPI` production/staging default while keeping rightmost-untrusted indexing `hops[max(0, len(hops) - trusted_count)]`.
     - In `backend/app/main.py` `request_lifecycle_middleware`, include `xff_hop_count=len(parse_xff_hops(request))` (an integer count only — zero IP/PII leakage) in `log_data` so operators can verify live staging hop counts via `railway logs --service backend` after hitting `/api/v1/health` through Vercel Edge.
     - In `backend/app/main.py` `lifespan()`, emit structured warnings when `ENVIRONMENT.lower() in {"production", "staging"}` runs with `TRUSTED_PROXY_COUNT < 2` (`production_low_trusted_proxy_count`, non-fatal so single-proxy Nginx/Caddy still boots) or empty `INTERNAL_MAINTENANCE_SECRET` (`production_maintenance_secret_missing`).
  3. **Env Template Parity (`backend/.env.example`):**
     - Document `TRUSTED_PROXY_COUNT=2` (for Vercel Edge + Railway) and `REDIS_URL` / `UVICORN_WORKERS` comments.

### Files
- Modify: `backend/app/core/config.py`
- Modify: `backend/app/core/rate_limit.py`
- Modify: `backend/app/main.py`
- Modify: `backend/.env.example`
- Modify: `backend/tests/core/test_proxy_and_security_headers.py`
- Modify: `backend/tests/core/test_health_and_models.py`
- Modify: `backend/tests/core/test_rate_limit_and_logging.py`

### Edge Cases
- Unset `TRUSTED_PROXY_COUNT` in `ENVIRONMENT="production"` and `ENVIRONMENT="staging"` resolves to `2`; `ENVIRONMENT="development"` and `"test"` remain `0` unless explicitly set.
- Explicit `TRUSTED_PROXY_COUNT=1` or `0` passed via env or constructor is never overwritten by `validate_production_settings()`.
- Client spoofing leftmost hop (`X-Forwarded-For: 1.2.3.4, 198.51.100.10, 76.76.21.99` where `76.76.21.99` is Vercel Edge and `198.51.100.10` is real client) with `TRUSTED_PROXY_COUNT=2` returns `198.51.100.10` (both ignoring spoofed `1.2.3.4` and stripping Vercel Edge hop `76.76.21.99`).
- Two distinct users sharing the same Vercel Edge hop (`"198.51.100.10, 76.76.21.99"` vs `"203.0.113.55, 76.76.21.99"`) receive separate rate-limit buckets under `TRUSTED_PROXY_COUNT=2` instead of triggering false `429` lockouts.
- Fewer XFF hops than `TRUSTED_PROXY_COUNT` (e.g., 1 hop with `TRUSTED_PROXY_COUNT=2`) safely clamps to `idx = 0`; empty/whitespace XFF falls back to `X-Real-IP` then `request.client.host`.
- `xff_hop_count` in `request_lifecycle_middleware` does not alter existing actor-context assertions in `test_rate_limit_and_logging.py`.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` | Verify `Settings(_env_file=None, ...)` defaults `TRUSTED_PROXY_COUNT == 2` in both `production` and `staging` when unset, stays `0` in `development`/`test`, and honors explicit overrides (`0`, `1`, `3`) | `unit` |
| `test_get_client_ip_two_hop_edge_chain_and_spoof_resistance` | Verify `get_client_ip()` under `TRUSTED_PROXY_COUNT=2` isolates distinct clients sharing the same Vercel Edge IP, ignores leftmost spoofed hops, clamps cleanly on 1-hop headers, and falls back when XFF is empty | `unit` |
| `test_auth_rate_limit_separate_buckets_behind_shared_edge_hop` | Send 5 failing `POST /api/v1/auth/login` requests from user A and 5 from user B sharing the same rightmost Vercel Edge hop with `TRUSTED_PROXY_COUNT=2`; verify neither triggers a false `429` while a 6th request from user A returns `429` | `integration` |
| `test_request_logs_emit_xff_hop_count_and_low_proxy_warning` | Verify HTTP request logs record integer `xff_hop_count` without raw XFF IP values, and `lifespan` logs `production_low_trusted_proxy_count` warning when `TRUSTED_PROXY_COUNT=1` in production | `mock` |

---

## Phase 2: Edge Tenant Cache (KV REST + Timeout), 503 Backend Blip Handling, and `www.` Canonical 308 Redirect

### Goal & Architectural Choices
- **Goal:** Eliminate 3 production Edge routing failure modes in `lib/tenant-edge.ts` and its Next.js callers:
  1. Ensure Upstash/Vercel KV (`KV_REST_API_URL` + `KV_REST_API_TOKEN`) purges tenant suspension/rename state globally across all Edge PoPs with bounded timeouts and clear operational visibility.
  2. Distinguish transient backend errors/timeouts from confirmed `404` responses in `resolveEdgeTenant()`, rendering HTTP `503` (instead of caching/serving `404`) during brief Railway deploys.
  3. Canonicalize `www.<baseDomain>` → `https://<baseDomain>` via HTTP `308` Permanent Redirect so host-only `__Host-` session cookies are never split between `www` and apex.
- **Architectural Choices:**
  1. **Upstash/Vercel KV REST Reliability (`lib/tenant-edge.ts`, `app/api/revalidate/route.ts`, `.env.example`):**
     - Preserve `KV_REST_API_URL` / `KV_REST_API_TOKEN` (with `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` fallback) and keep `localMemoryCache` strictly as local/single-process fallback when KV is unconfigured.
     - Use Upstash REST JSON command-array `POST ${kv.url}` for `SET` (`["SET", key, serialized, "EX", EDGE_CACHE_TTL_SECONDS]`) and batched `DEL` (`["DEL", ...keys]`), avoiding URL-path length/encoding hazards when `clinic_name` or `clinic_logo_url` contains slashes or special characters, while keeping `GET ${kv.url}/get/${encodeURIComponent(key)}` for reads.
     - Enforce a bounded `1000ms` `AbortController` timeout (cleared in `finally`) on all KV requests so KV latency degrades cleanly (fail-open to backend resolve) without hanging Edge routing.
     - Emit a once-per-isolate warning when only one of `KV_REST_API_URL` / `KV_REST_API_TOKEN` is set (preventing silent partial-config fallback to process-local memory).
     - Return `{ backend: "kv" | "memory", purged: number, ok: boolean }` from `purgeTenantEdgeCache()` and expose `edge_cache_backend` / `kv_purged` in `POST /api/revalidate` JSON response (backward-compatible with existing tests).
     - Document `KV_REST_API_URL` and `KV_REST_API_TOKEN` in `.env.example`.
  2. **Non-404 Backend Blip → HTTP `503` Handling (`lib/tenant-edge.ts`, `app/service-unavailable/page.tsx`, `app/[slug]/page.tsx`, `app/manifest.webmanifest/route.ts`, `app/sitemap.ts`):**
     - Extend `EdgeTenantResolution` with `backendUnavailable?: boolean` and `statusCode?: number`.
     - Add a bounded `AbortController` fetch timeout (`DEFAULT_EDGE_RESOLVE_TIMEOUT_MS = 4000`, configurable via `ResolveEdgeTenantOptions.timeoutMs`, cleared in `finally`) to `resolveEdgeTenant()`'s `/api/v1/internal/tenant-resolve` fetch.
     - Cache `{ found: false }` **only** when `resp.status === 404`. For `resp.status !== 404 && !resp.ok` (`500`, `502`, `503`, `504`, `401`, `403`, `429`), malformed/non-JSON `200` payloads (e.g., proxy HTML error page without string `slug`), or network/`AbortError` exceptions, **skip cache writes** and return `{ found: false, backendUnavailable: true, statusCode }`.
     - In `evaluateEdgeRequest()`: when `resolved.backendUnavailable` is `true` on either a clinic subdomain (`classification.kind === "subdomain"`) **or** a legacy apex path (`/{slug}` or `/dr/{slug}`), return an internal rewrite to `/service-unavailable` with `status: 503` and response headers `Vary: "Host"`, `Retry-After: "15"`, `Cache-Control: "no-store"`, `X-Robots-Tag: "noindex, nofollow"`.
     - Create `app/service-unavailable/page.tsx` (zero backend fetches so it always renders cleanly during Railway restarts), styled strictly with `BRAND_CONFIG` (`components/brand/BrandLogo.tsx`, `BRAND_CONFIG.formatMetaTitle("Service Temporarily Unavailable")`) and `HOSPITAL_THEME_COLORS` (`bg-hospital-surface`, `bg-brand-600`, zero hardcoded brand literals/hex/off-theme colors), marked `noindex, nofollow`, added to `INTERNAL_ONLY_PATH_PREFIXES` in `lib/tenant-edge.ts` (direct external hits return `404`), and registered in `SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.
     - Update sibling `resolveEdgeTenant` callers so backend blips never degrade into `404` or poison caches:
       - `app/[slug]/page.tsx`: throw `Error` when `resolved.backendUnavailable` instead of calling `notFound()`.
       - `app/manifest.webmanifest/route.ts`: return HTTP `503` JSON with `Retry-After: 15` and `Cache-Control: no-store` instead of caching a degraded `200` manifest for 300s.
       - `app/sitemap.ts`: throw `Error` when `resolved.backendUnavailable` so search crawlers do not receive a cached/empty `200` sitemap during a deploy.
  3. **`www.` → Apex Canonical `308` Redirect (`lib/tenant-edge.ts`):**
     - Keep `classifyEdgeHostname("www.<base>", base)` returning `{ kind: "apex", normalizedHost: "www.<base>", slug: null }` to preserve existing classification invariants.
     - In `evaluateEdgeRequest()`, immediately after malformed-pathname (`pathname === null` → `404`), `/api/v1/internal/*` (`404` block), and `/_next/*` + `/api/revalidate` passthrough, check `!baseDomain.startsWith("www.") && classification.normalizedHost === \`www.${baseDomain}\`` and return `{ action: "redirect", target: \`${apexOrigin}${canonicalPath}${search}\`, status: 308, stripRequestHeaders, responseHeaders }`.
     - Because `pathname` is already normalized via `normalizeEdgePathname(rawPathname)`, `www.gosmartclinic.com//evil.com` safely collapses to `https://gosmartclinic.com/evil.com` (zero open-redirect risk), and `/`, `/login`, `/portal`, `/verify-email?token=...`, `/robots.txt`, `/sitemap.xml`, `/apollo`, and `/api/v1/*` on `www.` all canonicalize cleanly to apex before `__Host-` cookies can be set or split.

### Files
- Modify: `lib/tenant-edge.ts`
- Modify: `app/api/revalidate/route.ts`
- Create: `app/service-unavailable/page.tsx`
- Modify: `app/[slug]/page.tsx`
- Modify: `app/manifest.webmanifest/route.ts`
- Modify: `app/sitemap.ts`
- Modify: `.env.example`
- Modify: `scripts/test_subdomain_middleware.mjs`
- Modify: `scripts/test_public_isr_revalidation.mjs`
- Modify: `scripts/test_subdomain_config_ssot.mjs`

### Edge Cases
- `www.GoSmartClinic.com:443/portal?tab=setup` → `308` to `https://gosmartclinic.com/portal?tab=setup` with `Vary: Host`.
- `www.staging.gosmartclinic.com/login` → `308` to `https://staging.gosmartclinic.com/login` with `X-Robots-Tag: noindex, nofollow`.
- `www.gosmartclinic.com//evil.com` → `308` to `https://gosmartclinic.com/evil.com` (no protocol-relative open redirect).
- Misconfigured `baseDomain = "www.gosmartclinic.com"` guarded against infinite self-redirect (`!baseDomain.startsWith("www.")`).
- `/api/revalidate` and `/_next/static/*` are never redirected or broken; `/api/v1/internal/*` on `www.` still returns `404` first.
- Backend `502`/`503`/`504`/`401`/`429`, malformed `200` HTML error page, and aborted timeout all return `503` (`/service-unavailable`) with `Retry-After: 15`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow` on both subdomain requests and legacy `/{slug}` / `/dr/{slug}` redirects — and are **never** written to KV or `localMemoryCache`, so the very next request once Railway recovers succeeds with `200`/`301` immediately.
- Confirmed backend `404` still caches `{ found: false }` for 60s and renders `404` (`/tenant-not-found`).
- Direct external request to `/service-unavailable` is blocked with `404` via `INTERNAL_ONLY_PATH_PREFIXES`.
- Upstash/Vercel KV `SET`/`GET`/`DEL` works cleanly in tests with mocked Upstash REST server, fails open on KV timeout/500 without crashing middleware, and handles half-configured KV env vars safely.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_www_host_canonicalizes_to_apex_308_and_prevents_open_redirect` | Assert `www.gosmartclinic.com` (root, `/portal?tab=setup`, `/robots.txt`, `/apollo`, `/api/v1/auth/login`, uppercase/port `:443`, `//evil.com`, and `www.staging.gosmartclinic.com`) returns `308` to `https://<base>...`, while `/_next/*`, `/api/revalidate`, `/api/v1/internal/*`, and `base="www.*"` behave safely | `unit` |
| `test_resolve_edge_tenant_503_on_backend_error_timeout_or_bad_json_and_recovers` | Against mock HTTP server returning `503`, `500`, `401`, non-JSON `200` HTML, and stalled timeout (`timeoutMs: 80`), verify `resolveEdgeTenant` sets `backendUnavailable: true`, never caches the failure, `evaluateEdgeRequest` renders `503` `/service-unavailable` with `Retry-After: 15` & `Cache-Control: no-store` (for both subdomains and legacy `/{slug}`), and subsequent `200` response succeeds immediately | `mock` |
| `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` | With `KV_REST_API_URL` & `KV_REST_API_TOKEN` pointed at a mock Upstash REST server in isolated env, verify `resolveEdgeTenant` reads/writes via KV `POST` JSON command body, `POST /api/revalidate` purges KV globally and reports `edge_cache_backend: "kv"`, and KV timeouts/errors fail open without throwing | `mock` |
| `test_manifest_sitemap_and_legacy_page_handle_backend_unavailable` | Verify `app/manifest.webmanifest/route.ts` returns `503` + `no-store`, `app/sitemap.ts` throws (no empty `200` sitemap), and `app/[slug]/page.tsx` throws (no `404`) when `resolveEdgeTenant` returns `backendUnavailable: true` | `mock` |
| `test_service_unavailable_page_ssot_and_internal_block` | Verify `app/service-unavailable/page.tsx` passes `test_subdomain_config_ssot.mjs` (`BRAND_CONFIG`, `brand-*`/`hospital-*`, zero hardcoded literals/palettes) and direct requests to `/service-unavailable` return `404` | `unit` |

---

## Phase 3: Daily Scheduled Maintenance Cleanup Workflow & PostgreSQL RLS Verification

### Goal & Architectural Choices
- **Goal:** Automate daily execution of `POST /api/v1/internal/maintenance/cleanup` to prune expired `tenant_domains` `redirect`/`hold` rows and `>365`-day `audit_events`, verify safe alerting on partial tenant failures, and validate execution against real PostgreSQL `FORCE ROW LEVEL SECURITY` under the `app_user` (`NOBYPASSRLS`) role.
- **Architectural Choices:**
  1. **GitHub Actions Scheduled Cron Workflow (`.github/workflows/maintenance-cleanup.yml`):**
     - Add daily `schedule` (`cron: "0 3 * * *"` — 03:00 UTC, staggered 1 hour after nightly `02:00 UTC` `dr-backup.yml`) plus `workflow_dispatch` manual trigger.
     - Target Railway directly via secret `MAINTENANCE_BACKEND_URL` (since Vercel Edge middleware intentionally blocks `/api/v1/internal/*` with `404`), authenticating with `X-GSC-Internal-Secret: ${{ secrets.INTERNAL_MAINTENANCE_SECRET }}`.
     - Follow the exact fork/non-production safety convention established in `.github/workflows/dr-backup.yml`: skip cleanly (`exit 0` with `::notice::`) when secrets are unset on forks/non-production branches, and **fail loudly (`exit 1`)** if secrets are missing on `refs/heads/production`.
     - Enforce bounded network timeouts (`--connect-timeout 10 --max-time 120`), fail on HTTP status `!= 200`, parse JSON output, and **fail (`exit 1`) if `failed_tenants > 0`** so partial RLS/tenant cleanup failures never go unnoticed.
  2. **Endpoint Hardening (`backend/app/api/routes/internal.py`):**
     - Emit a structured `logger.info("maintenance_cleanup_completed", ...)` summary with `deleted_expired_domains`, `deleted_old_audit_events`, and `failed_tenants` (using existing `logger`).
     - Ensure `set_db_tenant_context(db, None)` / clean transaction rollback isolation between tenants remains intact and verify PostgreSQL `app_user` execution.
  3. **PostgreSQL RLS & Workflow Validation Tests (`backend/tests/test_rls_postgres.py`, `backend/tests/core/test_phase6_ops_and_dr.py`):**
     - Add a PostgreSQL integration test in `test_rls_postgres.py` verifying `POST /api/v1/internal/maintenance/cleanup` running over the `app_user` (`NOBYPASSRLS`) connection successfully deletes expired `redirect`/`hold` domain rows and prunes `>365`-day `audit_events` across multiple tenants while preserving `<365`-day audit rows and unexpired domain holds/redirects.
     - Add YAML & contract assertions for `.github/workflows/maintenance-cleanup.yml` in `test_phase6_ops_and_dr.py`.

### Files
- Create: `.github/workflows/maintenance-cleanup.yml`
- Modify: `backend/app/api/routes/internal.py`
- Modify: `backend/tests/test_rls_postgres.py`
- Modify: `backend/tests/core/test_phase6_ops_and_dr.py`

### Edge Cases
- Missing `MAINTENANCE_BACKEND_URL` or `INTERNAL_MAINTENANCE_SECRET` on `refs/heads/production` fails the workflow; missing secrets on non-production branches/forks skip gracefully with a notice.
- Endpoint URL normalized (trailing slash stripped) before appending `/api/v1/internal/maintenance/cleanup`.
- Partial tenant cleanup failure (`failed_tenants > 0`) causes the GitHub Action step to exit non-zero for immediate alerting while preserving committed cleanups for healthy tenants.
- Under PostgreSQL `FORCE ROW LEVEL SECURITY` (`app_user`, `NOBYPASSRLS`), iterating `tenant_ids` and calling `set_db_tenant_context(db, tid)` per tenant deletes only `>365`-day `audit_events` and never fails on missing `app.tenant_id` GUC.
- Missing or wrong `X-GSC-Internal-Secret` returns `401 Unauthorized` even when `INTERNAL_MAINTENANCE_SECRET` is empty.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_maintenance_cleanup_workflow_yaml_validation` | Parse `.github/workflows/maintenance-cleanup.yml` with `yaml.safe_load`; assert daily `schedule` cron, `workflow_dispatch`, `MAINTENANCE_BACKEND_URL`, `INTERNAL_MAINTENANCE_SECRET`, `X-GSC-Internal-Secret`, `refs/heads/production` secret guard, HTTP `200` check, and `failed_tenants` non-zero failure guard | `unit` |
| `test_maintenance_cleanup_under_postgres_app_user_rls` | Seed two tenants with expired/active `TenantDomain` `redirect`/`hold` rows and `400`-day vs `30`-day `AuditEvent` rows; invoke `POST /api/v1/internal/maintenance/cleanup` via `app_user` (`NOBYPASSRLS`) PostgreSQL session and verify expired domains + `>365d` audit rows are deleted while recent audit rows and active holds remain | `integration` |
| `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure` | Simulate a DB error for one tenant during `internal_maintenance_cleanup` loop; verify `failed_tenants == 1`, healthy tenant audit events still commit, and structured summary logs cleanly | `mock` |

---

## Phase 4: CI/CD Branch Alignment, Release Governance Tooling & Runbook Modernization

### Goal & Architectural Choices
- **Goal:** Resolve CI/CD image-push misalignment across release branches, provide automated branch-drift diagnostics for reconciling `main` / `develop` / `production`, and update `docs/production/deployment.md` and `docs/production/dr_and_cutover_runbook.md` to match the live subdomain, Edge proxy, KV, cron, and `app_user` RLS architecture.
- **Architectural Choices:**
  1. **CI/CD GHCR Multi-Branch Release Tagging (`.github/workflows/ci.yml`):**
     - Keep `on.push.branches` / `on.pull_request.branches` as `[main, develop, production]` (preserving existing `test_phase6_ops_and_dr.py` checks).
     - Update `docker-build-push` so GHCR login and `push: true` run on **both** `refs/heads/main` and `refs/heads/production` (while still building without pushing on `develop` and PRs). Tag `latest` on `main` (and `production`), `production` on `refs/heads/production`, plus immutable `sha-<short>` tags so promoting `main → production` always publishes a verifiable production image.
  2. **Branch Drift Diagnostic Script (`scripts/check_release_branches.sh`):**
     - Create an executable shell diagnostic script inspecting `main`, `develop`, and `production` (or configurable refs via env/CLI for isolated tests), reporting:
       - Common `git merge-base` existence (flagging unrelated histories such as the observed `origin/main` root `6289be4` vs `origin/develop` root `9ee4bb2`).
       - Exact ahead/behind commit counts (`develop` vs `main`, `main` vs `production`, `develop` vs `production`).
       - Optional `--verify-reconciled` flag failing non-zero unless `develop` is an ancestor of `main` (`merge-base --is-ancestor`) and `main` is an ancestor of `production` (or `develop == main == production` at release).
  3. **Modernize `docs/production/deployment.md`:**
     - Fix the `NEXT_PUBLIC_API_URL` build-breaker: remove all instructions setting `NEXT_PUBLIC_API_URL` to a Railway/custom URL and explicitly state it MUST be **empty/unset** in staging and production (`next.config.mjs` throws on build if non-empty).
     - Update architecture diagram, deployment steps, and env tables for:
       - Vercel Edge (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `REVALIDATE_SECRET`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `NEXT_PUBLIC_API_URL=""`).
       - Railway Backend (`TRUSTED_PROXY_COUNT=2`, `COOKIE_DOMAIN=""`, `REDIS_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `FRONTEND_URL=https://gosmartclinic.com`, `REVALIDATE_URL` / `FRONTEND_REVALIDATE_URL`, `REVALIDATE_SECRET`, `INTERNAL_MAINTENANCE_SECRET`, `RUN_MIGRATIONS_ON_STARTUP=false`, `DATABASE_URL` using `app_user` `-pooler`, and `DIRECT_DATABASE_URL` owner connection for Alembic `001`–`031`).
       - Wildcard DNS & Vercel Domains (`*.gosmartclinic.com` + `www.gosmartclinic.com → https://gosmartclinic.com` 308 canonical redirect) and staging XFF hop verification via `xff_hop_count`.
       - Daily maintenance cleanup workflow (`.github/workflows/maintenance-cleanup.yml`).
  4. **Modernize `docs/production/dr_and_cutover_runbook.md`:**
     - Update `TRUSTED_PROXY_COUNT` from `1` to `2` (Lines 19 & 125) and add staging XFF hop verification steps.
     - Add `app_user` PostgreSQL RLS provisioning SQL (`030`/`031`: `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`, table/function grants, `GRANT EXECUTE ON FUNCTION public.rls_staff_login_email_exists` & `public.rls_conflicting_staff_usernames`) and DR restore `app_user` verification step.
     - Replace obsolete Section 6 (`next.config.mjs /api/:path*` and `COOKIE_DOMAIN`) with Edge proxy (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`), `NEXT_PUBLIC_API_URL=""`, host-only `__Host-` cookies, `www → apex` `308` redirect, `*.gosmartclinic.com` wildcard setup, and `KV_REST_API_URL` / `KV_REST_API_TOKEN` verification.
     - Expand Section 7 (`Branch Governance & Reconciliation`) with exact non-destructive steps to reconcile the observed drift (`origin/main` `9295f0c` / local `main` `fix/ai-reviewer-hardening` `973b84a` vs `origin/develop` `5133b2b` vs `origin/production` `a090a3d`): creating archive tags (`archive/main-pre-reconcile`, `archive/production-pre-reconcile`), cherry-picking/verifying any missing AI-reviewer hardening commits into `develop`, resolving the disjoint root history safely, fast-forwarding `production` to `main`, and verifying with `./scripts/check_release_branches.sh --verify-reconciled`.
     - Add Section for Daily Maintenance Cleanup Cron (`.github/workflows/maintenance-cleanup.yml`, `MAINTENANCE_BACKEND_URL`, `INTERNAL_MAINTENANCE_SECRET`).
     - Preserve all existing markers tested by `backend/tests/core/test_phase6_ops_and_dr.py` and extend assertions to validate the new runbook/CI/script coverage.

### Files
- Modify: `.github/workflows/ci.yml`
- Create: `scripts/check_release_branches.sh`
- Modify: `docs/production/deployment.md`
- Modify: `docs/production/dr_and_cutover_runbook.md`
- Modify: `backend/tests/core/test_phase6_ops_and_dr.py`

### Edge Cases
- `backend/tests/core/test_phase6_ops_and_dr.py` preserves all existing required markers and negative assertions (`sha256sum -c /tmp/restore.dump.enc.sha256`, `` `redis_unavailable` ``, `` `slots:*` `` absent from `dr_and_cutover_runbook.md`).
- `deployment.md` contains zero instructions setting `NEXT_PUBLIC_API_URL` to a non-empty URL (verified by automated negative regex assertion in `test_phase6_ops_and_dr.py`).
- `scripts/check_release_branches.sh` properly handles disjoint histories (empty `git merge-base`) without crashing under `set -euo pipefail`, and works on both reconciled and drifted test repos.
- `ci.yml` continues passing YAML validation and maintains `alembic upgrade head` + `alembic check` + `[main, develop, production]` branch triggers.

### Planned Test Cases & Methods
| Test Case | Description | Method |
|---|---|---|
| `test_ci_workflow_pushes_docker_on_main_and_production` | Parse `.github/workflows/ci.yml` with `yaml.safe_load`; verify `docker-build-push` logs in and sets `push: true` for both `refs/heads/main` and `refs/heads/production` while preserving all existing checks | `unit` |
| `test_deployment_and_cutover_runbooks_post_subdomain_completeness` | Verify `deployment.md` and `dr_and_cutover_runbook.md` contain all subdomain/RLS/KV/cron/proxy markers (`TRUSTED_PROXY_COUNT="2"` / `2`, `*.gosmartclinic.com`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `app_user`, `INTERNAL_MAINTENANCE_SECRET`, `maintenance/cleanup`, `308`) and do NOT instruct non-empty `NEXT_PUBLIC_API_URL` in production | `unit` |
| `test_check_release_branches_script_detects_drift_and_reconciled_state` | Create temporary git repositories in `tmp_path` simulating (a) disjoint histories (`develop` vs `main`), (b) drifted branches (`develop` ahead of `production`), and (c) linear reconciled `develop -> main -> production`; verify `./scripts/check_release_branches.sh --verify-reconciled` fails non-zero on (a)/(b) and passes `0` on (c) | `integration` |

---

## Operator Post-Merge Platform Execution Checklist (Outside Git Worktree)
After Phases 1–4 are merged to `develop` and CI passes:
1. **Reconcile Release Branches (`main` / `develop` / `production`):**
   - Run `./scripts/check_release_branches.sh` on up-to-date remotes, archive old refs (`archive/main-pre-reconcile`, `archive/production-pre-reconcile`), port any unmerged `fix/ai-reviewer-hardening` commits from local `main` (`973b84a`) into `develop` if still desired, align `main` and `production` cleanly onto reconciled `develop`, and confirm `./scripts/check_release_branches.sh --verify-reconciled` exits `0`.
2. **Staging Proxy Hop Verification & Railway Env Sync:**
   - Deploy backend to staging, curl `https://staging.gosmartclinic.com/api/v1/health`, inspect `railway logs --service backend` for `xff_hop_count` and `client_ip`, and ensure `TRUSTED_PROXY_COUNT="2"`, `INTERNAL_MAINTENANCE_SECRET`, `PROXY_SHARED_SECRET`, `REDIS_URL`, `TENANT_BASE_DOMAIN`, `FRONTEND_URL="https://gosmartclinic.com"`, `COOKIE_DOMAIN=""`, `RUN_MIGRATIONS_ON_STARTUP="false"`, and `app_user` `DATABASE_URL` are set on Railway.
3. **Vercel Domains, KV & Edge Env Sync:**
   - Add `*.gosmartclinic.com` wildcard domain + DNS (`CNAME * -> cname.vercel-dns.com`), configure `www.gosmartclinic.com → https://gosmartclinic.com` `308` redirect in Vercel Domains, attach Upstash/Vercel KV (`KV_REST_API_URL`, `KV_REST_API_TOKEN`), set `BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `REVALIDATE_SECRET`, and ensure `NEXT_PUBLIC_API_URL` is **unset/empty**.
4. **GitHub Actions Secrets:**
   - Provision `MAINTENANCE_BACKEND_URL` (direct Railway origin) and `INTERNAL_MAINTENANCE_SECRET` in GitHub Repository/Environment Secrets and manually dispatch `.github/workflows/maintenance-cleanup.yml` once to verify `HTTP 200` and `failed_tenants == 0`.
