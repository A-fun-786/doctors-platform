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

## Phase 3: Daily Scheduled Maintenance Cleanup Workflow & PostgreSQL RLS Verification
- **GitHub Actions Cron Workflow (`.github/workflows/maintenance-cleanup.yml`):**
  - Runs daily at `03:00 UTC` (`cron: "0 3 * * *"`, staggered 1 hour after `02:00 UTC` `dr-backup.yml`) plus `workflow_dispatch`, with `permissions: contents: read` and non-cancelling workflow concurrency.
  - Requires secrets `MAINTENANCE_BACKEND_URL` (direct Railway origin bypassing Vercel Edge `/api/v1/internal/*` 404 block) and `INTERNAL_MAINTENANCE_SECRET` (`X-GSC-Internal-Secret` header). Fails (`exit 1`) if unset on `refs/heads/production` (non-fork); skips with `::notice::` (`exit 0`) on non-production/fork runs.
  - Strips trailing slashes from `MAINTENANCE_BACKEND_URL`, invokes `POST /api/v1/internal/maintenance/cleanup` with `--connect-timeout 10 --max-time 120`, fails on HTTP `!= 200`, parses JSON, prints summary, and exits `1` if `failed_tenants > 0`.
- **Internal Maintenance Endpoint Hardening (`backend/app/api/routes/internal.py`):**
  - Uses `get_logger(__name__)` (`structlog`) and emits `maintenance_cleanup_completed` (`deleted_expired_domains`, `deleted_old_audit_events`, `failed_tenants`) plus structured `maintenance_cleanup_tenant_failed` (`tenant_id`) on per-tenant exceptions while preserving `db.commit()` / `db.rollback()` isolation and fail-closed `401` when `INTERNAL_MAINTENANCE_SECRET` is empty or mismatched.
- **PostgreSQL `app_user` RLS & Ops Tests (`backend/tests/test_rls_postgres.py`, `backend/tests/core/test_phase6_ops_and_dr.py`):**
  - Added `test_maintenance_cleanup_under_postgres_app_user_rls` (validates `POST /api/v1/internal/maintenance/cleanup` over `app_user` `NOBYPASSRLS` session under `FORCE RLS` across 2 tenants, verifying expired `redirect`/`hold` + `>365d` `AuditEvent` deletion, `<365d` + active hold preservation, and zero post-request `app.tenant_id` session leakage).
  - Added `test_maintenance_cleanup_workflow_yaml_validation`, `test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure`, and `test_maintenance_cleanup_postgres_rls_context_sequence` (verifies `set_db_tenant_context` PostgreSQL `set_config('app.tenant_id', :tid, true)` dispatch and strict per-tenant RLS context + commit ordering, with `monkeypatch.context()` isolation prior to `get_settings.cache_clear()`).
- **Verification:** Targeted Phase 3 tests passed (`13 passed, 2 skipped` in `test_phase6_ops_and_dr.py` + `test_slug_lifecycle.py` + `test_rls_postgres.py`; `3/3` under polluted `INTERNAL_MAINTENANCE_SECRET` env; workflow bash/python step verified against mock HTTP server) and full backend suite passed prior to test-only fix (`489 passed, 3 skipped` locally under SQLite `:memory:` where `RLS_APP_DATABASE_URL` is unset). Run logs: `phase_03_01_implement.md`, `phase_03_03_fix_r1.md`.

## Phase 4: CI/CD Branch Alignment, Release Governance Tooling & Runbook Modernization
- **CI/CD GHCR Multi-Branch Release Publishing (`.github/workflows/ci.yml`):**
  - Preserves `on.push.branches` / `on.pull_request.branches` (`[main, develop, production]`) and all `backend-checks` (`alembic upgrade head`, `alembic check`, `app_user` RLS provisioning) and `frontend-checks`.
  - `docker-build-push` logs into GHCR and sets `push: true` on pushes to **both** `refs/heads/main` and `refs/heads/production` (while building without pushing on `develop` and PRs), tagging `latest` (`main` & `production`), `production` (`refs/heads/production`), and `sha-<short>`.
- **Release Branch Drift Diagnostic Script (`scripts/check_release_branches.sh`):**
  - Executable bash utility (`--repo`, `--develop`, `--main`, `--production`, `--verify-reconciled`; auto-resolves `origin/<branch>` or local `<branch>`).
  - Safely detects disjoint histories (`DISJOINT HISTORIES` when `git merge-base` exits non-zero under `set -euo pipefail`), reports pairwise ahead/behind counts across `develop`, `main`, and `production`, and with `--verify-reconciled` exits `0` only when `develop` is an ancestor of `main` and `main` is an ancestor of `production` (or all three share the same commit).
- **Modernized Runbooks (`docs/production/deployment.md`, `docs/production/dr_and_cutover_runbook.md`):**
  - Removes all non-empty `NEXT_PUBLIC_API_URL` instructions (mandates `NEXT_PUBLIC_API_URL=""` per `next.config.mjs` build guard) and updates `TRUSTED_PROXY_COUNT` to `2` with `xff_hop_count` staging verification.
  - Documents Vercel Edge proxy (`BACKEND_INTERNAL_URL`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`, `www -> apex` `308` redirect, `*.gosmartclinic.com` wildcard DNS, `503` `/service-unavailable`), Railway host-only cookies (`COOKIE_DOMAIN=""`), `app_user` (`NOBYPASSRLS`) PostgreSQL `FORCE RLS` SQL (`030`/`031` + `GRANT EXECUTE` on `rls_staff_login_email_exists` & `rls_conflicting_staff_usernames` + DR restore verification), daily `.github/workflows/maintenance-cleanup.yml` cron (`MAINTENANCE_BACKEND_URL`, `INTERNAL_MAINTENANCE_SECRET`), and non-destructive `archive/*-pre-reconcile` branch reconciliation using `./scripts/check_release_branches.sh --verify-reconciled`.
- **Verification:** `10 passed` in `backend/tests/core/test_phase6_ops_and_dr.py` (including `test_ci_workflow_pushes_docker_on_main_and_production`, `test_deployment_and_cutover_runbooks_post_subdomain_completeness`, and `test_check_release_branches_script_detects_drift_and_reconciled_state`), `ruff check` passed with zero issues, `./scripts/check_release_branches.sh` verified against the local repository, and `npm run test:subdomains` passed (`9/9`, `14/14`, `8/8`) in both clean and polluted (`KV_REST_API_URL`, `UPSTASH_REDIS_REST_URL`, `VERCEL_ENV=preview`, `NODE_ENV=production`) shells. Run logs: `phase_04_01_implement.md`, `phase_04_03_fix_r1.md`.
