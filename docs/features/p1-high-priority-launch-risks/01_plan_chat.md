# Exploration & Planning Log: P1 High-Priority Launch Risks

**Feature Slug:** `p1-high-priority-launch-risks`  
**Worktree Branch:** `feat/p1-high-priority-launch-risks-branched-1` (`5133b2b`, branched from `develop`)  
**Planning Status:** Complete — Execution plan saved to [`00_execution_plan.md`](./00_execution_plan.md). Zero application source files modified during planning.

---

## 1. Files & Symbols Inspected

### 1.1 Proxy Hop Trust, Rate Limiting & Lifecycle Telemetry
- `backend/app/core/config.py`:
  - `Settings` (`L8-352`), `TRUSTED_PROXY_COUNT: int = 0` (`L66`), `INTERNAL_MAINTENANCE_SECRET: str = ""` (`L119`), `TENANT_BASE_DOMAIN` (`L117`), `PROXY_SHARED_SECRET` (`L118`), `REVALIDATE_URL` / `FRONTEND_REVALIDATE_URL` / `REVALIDATE_SECRET` (`L112-114`), `is_cookie_secure` (`L130-133`), `access_cookie_name` / `refresh_cookie_name` (`L136-145`), `validate_production_settings()` (`L218-352`).
  - Observed gap: `TRUSTED_PROXY_COUNT` is defaulted to `1` (at `L281-282`) only when `ENVIRONMENT == "production"`, leaving `staging` at `0` and undercounting the 2-hop `Browser → Vercel Edge → Railway → FastAPI` path.
- `backend/app/core/rate_limit.py`:
  - `get_client_ip(request: Request)` (`L12-35`), `limiter` (`L39-44`, `strategy="moving-window"`), `rate_limit_exceeded_handler` (`L47-75`).
  - Uses `hops[max(0, len(hops) - trusted_count)]`, so `TRUSTED_PROXY_COUNT=1` selects the rightmost Vercel Edge IP when 2 hops (`<client>, <vercel_edge>`) arrive at Railway.
- `backend/app/main.py`:
  - `lifespan()` (`L37-85`), `request_lifecycle_middleware()` (`L116-181`). Currently logs `client_ip` (`L133`, `L141`) without `xff_hop_count` or warning if `TRUSTED_PROXY_COUNT < 2` / `INTERNAL_MAINTENANCE_SECRET` is empty.
- `backend/Dockerfile`:
  - `CMD` (`L45`) runs `uvicorn app.main:app ... --proxy-headers --forwarded-allow-ips=*` (preserves raw `X-Forwarded-For` header read by `get_client_ip()`).
- `backend/app/core/security.py`:
  - `set_auth_cookies()` (`L335-374`) and `clear_auth_cookies()` (`L377-405`) emit host-only `__Host-` cookies (`domain=None`, `path="/"`).
- `backend/app/core/host_context.py` & `backend/app/core/csrf.py`:
  - `classify_hostname()` (`L60-95`) and `validate_cookie_csrf()` (`L16-65`) verify `X-GSC-Proxy-Secret` and `X-GSC-Tenant-Host`.
- `backend/tests/core/test_proxy_and_security_headers.py`, `backend/tests/core/test_health_and_models.py`, `backend/tests/core/test_rate_limit_and_logging.py`:
  - Verified existing assertions (`test_production_settings_validation` at `L113-290`, `test_get_client_ip_resolution` at `L69-165`, `test_request_logs_include_actor_context_and_clear_after_request` at `L67-169`).

### 1.2 Edge Routing, Tenant Cache, Error Handling & `www` Canonicalization
- `lib/tenant-edge.ts`:
  - `INTERNAL_ONLY_PATH_PREFIXES` (`L11-15`), `EdgeTenantResolution` (`L31-39`), `localMemoryCache` (`L47`), `getKvRestConfig()` (`L174-189`), `readEdgeCache()` (`L191-223`), `writeEdgeCache()` (`L225-254`), `purgeLocalEdgeHostsFromRevalidatePayload()` (`L267-292`), `purgeTenantEdgeCache()` (`L294-324`), `resolveEdgeTenant()` (`L335-398`), `STATIC_BYPASS_PREFIXES` / `STATIC_BYPASS_EXACT` (`L406-419`), `normalizeEdgePathname()` (`L456-494`), `evaluateEdgeRequest()` (`L496-825`).
  - Observed gaps:
    1. `resolveEdgeTenant()` (`L364-397`) has no `AbortController` timeout, and returns `{ found: false }` on `!resp.ok` (`L379-381`) or thrown exceptions (`L395-397`), causing `evaluateEdgeRequest()` (`L698-705`) and legacy `/{slug}` / `/dr/{slug}` (`L662-686`) to render `404` (`/tenant-not-found`) instead of `503` during brief Railway deploys.
    2. `writeEdgeCache()` (`L234-243`) and `purgeTenantEdgeCache()` (`L314-318`) encode JSON/keys in URL path segments without `AbortController` timeouts or half-configured KV warnings.
    3. `classifyEdgeHostname()` (`L127-129`) classifies both `<base>` and `www.<base>` as `"apex"`, and `evaluateEdgeRequest()` serves both directly without a `308` canonical redirect from `www.` to apex, splitting host-only `__Host-` cookies.
- `middleware.ts`:
  - `middleware()` (`L8-88`) handles `/api/revalidate` local isolate cache eviction and executes `evaluateEdgeRequest()` decisions (`redirect` with `decision.status`, `rewrite` with `decision.status`).
- `app/api/revalidate/route.ts` & `backend/app/core/cache.py`:
  - `POST()` (`L14-77`) calls `purgeTenantEdgeCache(Array.from(hostsToPurge))`; `trigger_public_clinic_revalidation()` (`L287-330`) calls `/api/revalidate` via `httpx.Client` (no redirects followed by default).
- Callers of `resolveEdgeTenant()` & SSR/error pages inspected:
  - `app/[slug]/page.tsx` (`L15-38`, calls `notFound()` when `!resolved.found`)
  - `app/manifest.webmanifest/route.ts` (`L6-45`, caches fallback slug manifest `public, max-age=300` if `!resolved.found`)
  - `app/sitemap.ts` (`L12-41`, returns `[]` on `!resolved.found`)
  - `lib/tenant-branding-server.ts` (`L12-32`), `app/tenant-site/[slug]/page.tsx` (`L1-157`), `app/tenant-site/[slug]/unavailable/page.tsx` (`L1-52`), `app/tenant-not-found/page.tsx` (`L1-43`), `app/apex-dashboard-not-found/page.tsx` (`L1-41`), `app/robots.ts` (`L1-60`), `app/not-found.tsx` (`L1-32`), `app/error.tsx` (`L1-104`).
- Frontend SSOT & Edge test suites inspected:
  - `scripts/test_subdomain_middleware.mjs` (`L1-415`, asserts `classifyEdgeHostname("www.gosmartclinic.com", ...).kind === "apex"` at `L184`), `scripts/test_public_isr_revalidation.mjs` (`L1-338`), `scripts/test_subdomain_config_ssot.mjs` (`SUBDOMAIN_BRAND_SCOPED_FILES` at `L395-429`, `SUBDOMAIN_PALETTE_STRICT_FILES` at `L431-457`).
  - `next.config.mjs` (`L1-6` hard-fails production builds when `NEXT_PUBLIC_API_URL` is non-empty).

### 1.3 Maintenance Cleanup Cron, PostgreSQL RLS, Branch Drift & Runbooks
- `backend/app/api/routes/internal.py`:
  - `internal_tenant_resolve` (`L21-71`) and `internal_maintenance_cleanup` (`L74-134`, `POST /api/v1/internal/maintenance/cleanup`, guarded by `X-GSC-Internal-Secret` against `INTERNAL_MAINTENANCE_SECRET`).
  - Confirmed no `.github/workflows/` cron or `vercel.json` (`L1-3`) cron calls `/api/v1/internal/maintenance/cleanup`.
- `backend/alembic/versions/030_enable_postgres_rls.py` & `031_rls_cross_tenant_helpers.py`:
  - `FORCE ROW LEVEL SECURITY` on `staff_members`, `appointments`, `schedules`, `idempotency_records`, `audit_events`; `app_user` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) and `SECURITY DEFINER` helpers `public.rls_staff_login_email_exists` / `public.rls_conflicting_staff_usernames`.
- `backend/tests/test_slug_lifecycle.py` (`L270-365`) & `backend/tests/test_rls_postgres.py` (`L1-80`):
  - `test_deleted_tenant_90_day_hold_and_maintenance_cleanup` runs only on SQLite/test DB; `test_rls_postgres.py` does not yet exercise `POST /api/v1/internal/maintenance/cleanup` under `app_user`.
- `.github/workflows/ci.yml` (`L1-200`) & `.github/workflows/dr-backup.yml` (`L1-160`):
  - `ci.yml` `docker-build-push` (`L153-199`) logs in and sets `push: true` only when `github.ref == 'refs/heads/main'`.
  - `dr-backup.yml` establishes fork/non-production secret-skip behavior vs failing loudly on `refs/heads/production`.
- `backend/tests/core/test_phase6_ops_and_dr.py` (`L1-100`):
  - Validates `ci.yml`, `dr-backup.yml`, and specific positive/negative markers in `docs/production/dr_and_cutover_runbook.md`.
- Git branch divergence observed directly:
  - `main` (`973b84a`, includes 23 unpushed local `fix/ai-reviewer-hardening` commits over `origin/main` `9295f0c`) vs `develop` (`5133b2b`): `313` ahead on `develop` / `38` behind `main` (`origin/develop` vs `origin/main`: `313` ahead / `15` behind), with **no common merge-base** (`git merge-base main develop` is empty; `origin/main` root `6289be4` vs `origin/develop` root `9ee4bb2`).
  - `develop` (`5133b2b`) vs `production` (`a090a3d`): `46` ahead / `103` behind, sharing merge-base `149c3d9`.
- `docs/production/deployment.md` (`L1-278`) & `docs/production/dr_and_cutover_runbook.md` (`L1-266`):
  - `deployment.md` still sets `NEXT_PUBLIC_API_URL="https://api.gosmartclinic.com"` (`L250`, plus `L120`, `L216`), sets `TRUSTED_PROXY_COUNT=1` (`L207`), lacks wildcard `*.gosmartclinic.com`, `PROXY_SHARED_SECRET`, `TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `KV_REST_API_*`, `app_user` RLS, `www → apex` 308, and maintenance cleanup cron.
  - `dr_and_cutover_runbook.md` still sets `TRUSTED_PROXY_COUNT="1"` (`L19`, `L125`), still describes obsolete `next.config.mjs /api/:path*` + `COOKIE_DOMAIN` (`L165-166`), and omits `app_user` RLS, Edge KV, wildcard domain, `www` 308, and maintenance cron.

---

## 2. Tradeoffs & Phase Breakdown Rationale

1. **Sequential 4-Phase Grouping (Risk Isolation & Dependency Order):**
   - **Phase 1 (Backend Proxy Trust & XFF Telemetry)** isolates FastAPI config/rate-limit changes (`config.py`, `rate_limit.py`, `main.py`) with zero Edge/CI/doc side effects, letting backend pytest gates verify 2-hop IP isolation immediately.
   - **Phase 2 (Edge Routing, KV Cache, 503 Blips & `www` Canonicalization)** groups all cohesive changes inside `lib/tenant-edge.ts` and its Next.js consumers (`/api/revalidate`, `/service-unavailable`, `[slug]`, `manifest.webmanifest`, `sitemap.ts`) so Edge middleware tests (`test_subdomain_middleware.mjs`, `test_public_isr_revalidation.mjs`, `test_subdomain_config_ssot.mjs`) verify all 3 Edge behaviors together without churn.
   - **Phase 3 (Scheduled Maintenance Cleanup & PostgreSQL RLS Verification)** pairs the new `.github/workflows/maintenance-cleanup.yml` daily cron with `internal.py` summary logging and real PostgreSQL `app_user` RLS testing.
   - **Phase 4 (CI/CD Branch Alignment, Drift Check Tooling & Runbooks)** comes last so `deployment.md` and `dr_and_cutover_runbook.md` accurately document the finalized `TRUSTED_PROXY_COUNT=2`, Edge KV, `www` 308, and `maintenance-cleanup.yml` implemented in Phases 1–3, while preserving every existing assertion in `test_phase6_ops_and_dr.py`.

2. **Key Architectural Tradeoffs:**
   - **Upstash REST JSON Command Body (`POST ${kv.url}`) vs Path-Encoded `/set/<key>/<json>`:** Putting serialized tenant JSON (containing clinic names, slashes, and logo URLs) in URL path segments risks CDN/router path decoding issues and URL length limits. Using Upstash REST JSON array commands (`["SET", ...]`, `["DEL", ...]`) avoids path-escaping edge cases while remaining 100% compatible with both Vercel KV and Upstash Redis REST APIs.
   - **GitHub Actions Cron (`maintenance-cleanup.yml`) vs Vercel Cron:** Vercel Edge middleware intentionally blocks `/api/v1/internal/*` with `404`, and Vercel Hobby crons have strict daily/count limits. Using a scheduled GitHub Actions workflow calling `MAINTENANCE_BACKEND_URL` directly (matching the existing `dr-backup.yml` pattern and fork-safe secret guards) works uniformly across tiers and enables explicit failure on `failed_tenants > 0`.
   - **Non-Fatal Startup Warning vs Hard Startup Crash for `TRUSTED_PROXY_COUNT < 2` / `INTERNAL_MAINTENANCE_SECRET`:** Emitting structured warnings in `main.py` `lifespan()` alerts operators on Railway without breaking legitimate single-proxy (`Nginx`/`Caddy`) topologies (`TRUSTED_PROXY_COUNT=1`) or test fixtures that instantiate `Settings(ENVIRONMENT="production")` without optional cron secrets.
   - **`www.` Redirect Placement in `evaluateEdgeRequest()`:** Keeping `classifyEdgeHostname("www.<base>")` returning `"apex"` preserves existing invariants and tests, while adding the `308` redirect in `evaluateEdgeRequest()` *after* pathname normalization, `/api/v1/internal/*` 404 blocking, and `/_next` + `/api/revalidate` passthrough ensures `/robots.txt`, `/sitemap.xml`, `/`, `/portal`, `/login`, legacy `/{slug}`, and `/api/v1/*` all canonicalize to apex before `__Host-` cookies can be set, and avoids `httpx` failing on `/api/revalidate` if mispointed.

---

## 3. Execution Plan Summary & Verification Strategy

### Phase Breakdown
1. **Phase 1:** Default `TRUSTED_PROXY_COUNT=2` in `production` & `staging` (`config.py`), extract `parse_xff_hops()` (`rate_limit.py`), log `xff_hop_count` & startup warnings (`main.py`), update `backend/.env.example`, and verify via unit/integration/mock tests.
2. **Phase 2:** Harden Upstash/Vercel KV REST (`SET`/`DEL` JSON body + `1000ms` timeout + partial-config warning + `/api/revalidate` backend status), add `4000ms` fetch timeout & non-404 `backendUnavailable` → HTTP `503` `/service-unavailable` handling across `resolveEdgeTenant()` and callers (`[slug]`, `manifest.webmanifest`, `sitemap.ts`), and enforce `www.<base>` → `https://<base>` `308` canonical redirect (`lib/tenant-edge.ts`).
3. **Phase 3:** Add `.github/workflows/maintenance-cleanup.yml` (`0 3 * * *` UTC + `workflow_dispatch`, fails on `failed_tenants > 0`), add structured completion log in `internal.py`, and test against `app_user` PostgreSQL `FORCE RLS` + workflow YAML validation.
4. **Phase 4:** Extend `.github/workflows/ci.yml` `docker-build-push` for `main` and `production`, add `scripts/check_release_branches.sh` (`--verify-reconciled`), modernize `docs/production/deployment.md` & `docs/production/dr_and_cutover_runbook.md`, and extend `backend/tests/core/test_phase6_ops_and_dr.py`.

### Verification Strategy (Per Phase & Final Gate)
- **Backend Verification:**
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` (isolating `Settings` tests with `_env_file=None` and `monkeypatch.delenv`)
  - `./backend/.venv/bin/ruff check backend/`
- **Frontend Verification:**
  - `npm test` (runs `test:subdomains`, `test:public-isr`, and all existing suites with isolated `process.env` snapshots)
  - `npx tsc --noEmit`
  - `npm run lint`
  - `npm run build` (confirming build passes with empty `NEXT_PUBLIC_API_URL`)
- **Post-Merge Operator Checklist:** Reconcile `develop` / `main` / `production` refs after archive tagging, verify live `xff_hop_count` on staging Railway logs, attach Upstash/Vercel KV + `*.gosmartclinic.com` + `www` 308 on Vercel, and dispatch `maintenance-cleanup.yml` once with `MAINTENANCE_BACKEND_URL` & `INTERNAL_MAINTENANCE_SECRET`.

---

## Run Telemetry & Verification (`plan_draft`)

- **Model:** `gemini-4-hydrogen-xhigh`
- **Conversation ID:** `31fb919e-0498-4beb-8bbc-2db7b669f74c`
- **Status:** `success`
- **Duration:** `433.7s`
- **Tokens:** input=257505, output=61600, thinking=38993, cache_read=5994550

### Tool Call Timeline

1. `run_command` (1.03s) — `find . -maxdepth 4 -not -path '*/.*' -not -path './node_modules*' -not -path './backend/.venv*' -not -path './.next*' | sort`
2. `run_command` (0.82s) — `ls -la .github/workflows/ 2>/dev/null || true; ls -la docs/production/ docs/features/ 2>/dev/null || true`
3. `run_command` (1.13s) — `git status -sb; git branch -a; git log -n 5 --oneline`
4. `run_command` (0.62s) — `ls -la docs/features/p1-high-priority-launch-risks/ docs/features/check-other-pendin-issues-from-archi/ docs/features/make-plan-to-move-subdomain-ui-into/`
5. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/01_plan_chat.md`
6. `read_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md`
7. `read_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/check-other-pendin-issues-from-archi/01_plan_chat.md`
8. `run_command` (1.05s) — `grep -rn "TRUSTED_PROXY_COUNT\|X-Forwarded-For\|__Host-\|KV_REST_API\|revalidate\|maintenance/cleanup\|www\." backend/app lib/ app/ middleware.ts vercel.json next.config.mjs .github/ docs/production/ 2>/dev/null`
9. `run_command` (0.65s) — `wc -l backend/app/core/config.py backend/app/core/rate_limit.py backend/app/api/routes/internal.py lib/tenant-edge.ts middleware.ts app/api/revalidate/route.ts vercel.json next.config.mjs .github/workflows/ci.yml .git...`
10. `read_file` (1.44s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/rate_limit.py`
11. `read_file` (1.26s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/api/routes/internal.py`
12. `read_file` (1.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/middleware.ts`
13. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/api/revalidate/route.ts`
14. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/vercel.json`
15. `read_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/next.config.mjs`
16. `read_file` (1.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
17. `read_file` (1.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
18. `read_file` (1.05s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
19. `read_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/config.py`
20. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/config.py`
21. `read_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.github/workflows/ci.yml`
22. `read_file` (0.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/deployment.md`
23. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/dr_and_cutover_runbook.md`
24. `run_command` (0.52s) — `wc -l .github/workflows/dr-backup.yml backend/app/main.py backend/app/core/host_context.py backend/app/core/database.py backend/Dockerfile scripts/verify_dr_restore.sh scripts/smoke-test.sh scripts/test_public_isr_rev...`
25. `run_command` (0.29s) — `ls -la "app/tenant-site/[slug]/" "app/tenant-site/[slug]/unavailable/"; wc -l .github/workflows/dr-backup.yml backend/app/main.py backend/app/core/host_context.py backend/app/core/database.py backend/Dockerfile script...`
26. `run_command` (0.28s) — `ls -la backend/tests/ backend/tests/core/ backend/tests/auth/ 2>/dev/null; grep -rn "internal/maintenance\|internal/tenant-resolve\|TRUSTED_PROXY_COUNT" backend/tests/`
27. `run_command` (0.55s) — `for a in main develop production; do for b in main develop production; do if [ "$a" != "$b" ]; then echo -n "$a vs $b: "; git rev-list --left-right --count "$a...$b" 2>/dev/null || echo "missing"; fi; done; done; echo...`
28. `run_command` (1.51s) — `echo "=== origin/main not in origin/develop ==="; git log --oneline origin/develop..origin/main; echo "=== origin/production not in origin/develop (top 20) ==="; git log --oneline -n 20 origin/develop..origin/producti...`
29. `read_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
30. `read_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
31. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-site/[slug]/unavailable/page.tsx`
32. `read_file` (0.71s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-not-found/page.tsx`
33. `read_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/host_context.py`
34. `read_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/main.py`
35. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_proxy_and_security_headers.py`
36. `run_command` (0.16s) — `ls -la .env* backend/.env* 2>/dev/null; grep -rn "FRONTEND_URL\|INTERNAL_MAINTENANCE_SECRET\|TRUSTED_PROXY_COUNT\|KV_REST_API\|app_user\|www\." backend/app lib/ app/ .github/ docs/production/pre_prod_audit_and_hardeni...`
37. `run_command` (0.17s) — `wc -l backend/alembic/versions/030_enable_postgres_rls.py backend/alembic/versions/031_rls_cross_tenant_helpers.py lib/seo.ts backend/tests/test_slug_lifecycle.py .github/workflows/dr-backup.yml docs/production/pre_pr...`
38. `read_file` (1.46s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.env.example`
39. `read_file` (1.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/.env.example`
40. `read_file` (1.19s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/seo.ts`
41. `read_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/alembic/versions/030_enable_postgres_rls.py`
42. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/alembic/versions/031_rls_cross_tenant_helpers.py`
43. `read_file` (0.07s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/security.py`
44. `read_file` (0.08s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/database.py`
45. `read_file` (0.08s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_slug_lifecycle.py`
46. `read_file` (0.05s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/error.tsx`
47. `run_command` (1.46s) — `grep -n "SUBDOMAIN_\|testCase\|buildApex\|getClientTenant\|www\|TRUSTED_PROXY\|PROXY_SHARED" scripts/test_subdomain_config_ssot.mjs lib/api.ts backend/tests/core/test_productionization.py backend/tests/core/test_phase...`
48. `read_file` (1.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/package.json`
49. `read_file` (1.15s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/smoke-test.sh`
50. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/Dockerfile`
51. `run_command` (0.09s) — `grep -n "def test_\|TRUSTED_PROXY\|ENVIRONMENT" backend/tests/core/test_productionization.py; wc -l "app/tenant-site/[slug]/page.tsx" scripts/verify-domain.sh Dockerfile.frontend backend/app/core/cache.py`
52. `read_file` (0.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_public_isr_revalidation.mjs`
53. `read_file` (0.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.github/workflows/dr-backup.yml`
54. `read_file` (1.10s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/production/pre_prod_audit_and_hardening.md`
55. `read_file` (1.00s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/verify-domain.sh`
56. `read_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-site/[slug]/page.tsx`
57. `read_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-branding-server.ts`
58. `run_command` (0.64s) — `grep -rn "resolveEdgeTenant\|evaluateEdgeRequest\|classifyEdgeHostname\|purgeTenantEdgeCache\|INTERNAL_ONLY_PATH_PREFIXES\|EdgeTenantResolution\|backend-unavailable\|tenant-not-found" app/ lib/ components/ middleware....`
59. `read_file` (1.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/[slug]/page.tsx`
60. `read_file` (1.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/sitemap.ts`
61. `read_file` (1.58s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/manifest.webmanifest/route.ts`
62. `read_file` (1.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/robots.ts`
63. `read_file` (1.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/api.ts`
64. `read_file` (0.08s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/cache.py`
65. `run_command` (0.76s) — `grep -n "TRUSTED_PROXY\|validate_production\|test_" backend/tests/core/test_health_and_models.py; head -n 60 backend/tests/core/test_health_and_models.py`
66. `read_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
67. `read_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_health_and_models.py`
68. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/test_rls_postgres.py`
69. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/verify_dr_restore.sh`
70. `run_command` (1.07s) — `ls -la app/api/ 2>/dev/null; ls -la "app/tenant-site/[slug]/" 2>/dev/null; ls -la .worktrees/ 2>/dev/null || true`
71. `read_file` (0.92s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/core/csrf.py`
72. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/services/email_service.py`
73. `run_command` (1.44s) — `grep -n "def test_" backend/tests/core/test_phase6_ops_and_dr.py; wc -l app/not-found.tsx app/apex-dashboard-not-found/page.tsx "app/tenant-site/[slug]/layout.tsx"`
74. `read_file` (1.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/not-found.tsx`
75. `read_file` (1.17s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/apex-dashboard-not-found/page.tsx`
76. `read_file` (0.99s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_phase6_ops_and_dr.py`
77. `run_command` (0.28s) — `grep -rn "deployment\.md\|docker-build-push\|NEXT_PUBLIC_API_URL\|TRUSTED_PROXY_COUNT" backend/tests/ scripts/`
78. `run_command` (0.31s) — `git log -n 15 --oneline; git branch -v | grep -E "main|develop|production|p0-|p1-"`
79. `run_command` (0.92s) — `grep -rn "staging\|http_request_success\|TRUSTED_PROXY_COUNT" backend/tests/`
80. `read_file` (0.77s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/tests/core/test_rate_limit_and_logging.py`
81. `run_command` (0.59s) — `grep -rn "ENVIRONMENT" backend/tests/`
82. `run_command` (1.07s) — `echo "=== diffstat origin/main..origin/develop ==="; git diff --stat origin/main..origin/develop | tail -n 10; echo "=== merge-base checks ==="; echo "mb(main, develop): $(git merge-base main develop)"; echo "mb(origi...`
83. `run_command` (0.74s) — `echo "=== origin/main root commits ==="; git log --reverse --oneline origin/main | head -n 5; echo "=== origin/develop root commits ==="; git log --reverse --oneline origin/develop | head -n 5; echo "=== origin/produc...`
84. `run_command` (0.65s) — `ls -la .github/CODEOWNERS scripts/ai_review/ 2>/dev/null || true; git diff --stat origin/main..main; git log --oneline origin/main..main | head -n 5`
85. `run_command` (0.75s) — `git diff --stat origin/develop..origin/production | head -n 40; echo "---check specific files---"; git show --stat c23c3d1 c7e48b6 fb14734 133b472 f4ec541 --oneline`
86. `run_command` (1.13s) — `grep -rn "maintenance\|purge_expired" backend/app/ backend/tests/`
87. `run_command` (1.73s) — `grep -rn "KV_REST_API\|UPSTASH\|kv\.url\|readEdgeCache\|writeEdgeCache" . --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.venv`
88. `run_command` (0.65s) — `grep -rn "fetchServerTenantBranding\|sitemap" app/ components/ lib/ scripts/`
89. `run_command` (0.94s) — `grep -rn "www\." scripts/`
90. `run_command` (0.29s) — `grep -rn "www\." backend/tests/`
91. `run_command` (1.36s) — `grep -rn "verify-domain\|check_branch\|maintenance-cleanup\|service-unavailable" . --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.venv --exclude-dir=.tmp`
92. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/nginx/conf.d/default.conf`
93. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/proxy/Caddyfile`
94. `write_file` (0.98s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/00_execution_plan.md`
95. `write_file` (0.43s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/01_plan_chat.md`
96. `run_command` (0.52s) — `git status --short`

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```
