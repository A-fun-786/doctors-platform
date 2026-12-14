# Phase 2 QA Review Report (R1)

**Feature:** P1 High-Priority Launch Risks (`p1-high-priority-launch-risks`)  
**Phase:** Phase 2 — Edge Tenant Cache (KV REST + Timeout), 503 Backend Blip Handling, and `www.` Canonical 308 Redirect  
**Baseline Diff Reviewed:** `git diff 028abd365f90d075beb02ba0e57586a91b507f56` + untracked `app/service-unavailable/page.tsx`  
**Verdict:** **PASS**

---

## 1. Scope & Files Audited

Reviewed all Phase 2 changes against [`00_execution_plan.md`](./00_execution_plan.md) and [`p1-high-priority-launch-risks_summary.md`](./p1-high-priority-launch-risks_summary.md):

- [`lib/tenant-edge.ts`](../../../lib/tenant-edge.ts)
- [`app/api/revalidate/route.ts`](../../../app/api/revalidate/route.ts)
- [`app/service-unavailable/page.tsx`](../../../app/service-unavailable/page.tsx)
- [`app/[slug]/page.tsx`](../../../app/%5Bslug%5D/page.tsx) (and re-exporter [`app/dr/[slug]/page.tsx`](../../../app/dr/%5Bslug%5D/page.tsx))
- [`app/manifest.webmanifest/route.ts`](../../../app/manifest.webmanifest/route.ts)
- [`app/sitemap.ts`](../../../app/sitemap.ts)
- [`middleware.ts`](../../../middleware.ts) and [`lib/tenant-branding-server.ts`](../../../lib/tenant-branding-server.ts) (sibling callers/consumers)
- [`.env.example`](../../../.env.example)
- [`scripts/test_subdomain_middleware.mjs`](../../../scripts/test_subdomain_middleware.mjs)
- [`scripts/test_public_isr_revalidation.mjs`](../../../scripts/test_public_isr_revalidation.mjs)
- [`scripts/test_subdomain_config_ssot.mjs`](../../../scripts/test_subdomain_config_ssot.mjs)

---

## 2. Testing Methods & Executed Test Matrix

### Automated Test Runs

| Command / Test Suite | Method | Outcome | Notes |
|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` | `unit` | **PASS (9/9)** | Includes `test_service_unavailable_page_ssot_and_internal_block` |
| `node scripts/test_subdomain_middleware.mjs` | `mock` | **PASS (13/13)** | Includes `www.` `308` canonicalization, `503` blip/recovery, and Upstash KV REST mock |
| `node scripts/test_public_isr_revalidation.mjs` | `mock` | **PASS (5/5)** | Includes `test_manifest_sitemap_and_legacy_page_handle_backend_unavailable` and `/api/revalidate` KV fields |
| `node scripts/test_subdomain_auth_ui.mjs` | `unit` | **PASS (8/8)** | Verifies subdomain UI/SSOT regressions remain green |
| `npm test` (full 10-suite frontend regression) | `integration` | **PASS** | Calendar, onboarding, dashboard, settings, staff, issues (13 scripts), session sync, API resilience, public ISR, subdomains |
| Polluted-env run (`KV_REST_API_URL`, `KV_REST_API_TOKEN`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `BACKEND_INTERNAL_URL`, `NEXT_PUBLIC_BRAND_NAME` set) across `test_subdomain_middleware.mjs`, `test_subdomain_config_ssot.mjs`, `test_public_isr_revalidation.mjs` | `mock` / `unit` | **PASS (13/13, 9/9, 5/5)** | Confirms `withKvEnv` and env snapshots isolate tests from shell/`.env*` overrides |
| `npx tsc --noEmit` | `unit` | **PASS (0 errors)** | Full TypeScript strict check |
| `npm run lint` | `unit` | **PASS (0 warnings/errors)** | ESLint clean |
| `npm run build` | `integration` | **PASS** | Compiled successfully; 19/19 static pages including `○ /service-unavailable`; Middleware `87.2 kB` |

### Planned Phase 2 Test Case Verification

1. **`test_www_host_canonicalizes_to_apex_308_and_prevents_open_redirect` (`unit` / `mock`) — PASS**
   - Verified `www.gosmartclinic.com` (`/`, `/robots.txt`, `/sitemap.xml`, `/apollo`, `/api/v1/auth/login`), mixed-case + port (`www.GoSmartClinic.com:443/portal?tab=setup`), and `www.staging.gosmartclinic.com/login` return `308` to `https://<base>...` with `Vary: Host` (and `X-Robots-Tag: noindex, nofollow` on staging).
   - Verified `//evil.com` and `/%2f/evil.com` collapse via `normalizeEdgePathname()` to `https://gosmartclinic.com/evil.com` (zero open-redirect risk).
   - Verified `/_next/static/chunk.js` and `/api/revalidate` pass through (`action: "next"`), `/api/v1/internal/tenant-resolve` is blocked (`404` `/tenant-not-found`) prior to `www.` redirect, and `baseDomain = "www.gosmartclinic.com"` does not self-redirect.

2. **`test_resolve_edge_tenant_503_on_backend_error_timeout_or_bad_json_and_recovers` (`mock`) — PASS**
   - Tested against a dynamic mock HTTP server returning `503`, `500`, `401`, `200` HTML (`bad-json`), `200` `{ ok: true }` (`missing-slug`), and stalled `timeout` (`350ms` vs `timeoutMs: 80`).
   - Verified `resolveEdgeTenant()` returns `{ found: false, backendUnavailable: true }`, skips cache writes (`writeEdgeCache` returns early if `value.backendUnavailable`, and `readEdgeCache` rejects `!parsed.backendUnavailable`), `evaluateEdgeRequest()` rewrites both clinic subdomains and legacy `/{slug}` requests to `/service-unavailable` with status `503`, `Retry-After: 15`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, and `Vary: Host`.
   - Verified confirmed `404` still returns `{ found: false, statusCode: 404 }` (`404` `/tenant-not-found`), and switching the mock backend to `200` immediately recovers without poisoned cache.

3. **`test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` (`mock`) — PASS**
   - Verified partial KV configuration (`KV_REST_API_URL` without `KV_REST_API_TOKEN`) logs a single once-per-isolate `console.warn` and falls back to `localMemoryCache`.
   - Against an in-process Upstash KV REST mock server, verified `resolveEdgeTenant()` writes `POST /` JSON command `["SET", key, serialized, "EX", 60]`, reads `GET /get/<encodedKey>` even after `clearLocalTenantEdgeCache()`, purges via batched `POST /` `["DEL", ...keys]` returning `{ backend: "kv", purged: 1, ok: true }`, and fails open cleanly on KV `500` and KV `timeout` (`kvTimeoutMs: 60`) without throwing.

4. **`test_manifest_sitemap_and_legacy_page_handle_backend_unavailable` (`mock`) — PASS**
   - Verified `app/manifest.webmanifest/route.ts` returns HTTP `503` with `Retry-After: 15` and `Cache-Control: no-store` on `backendUnavailable: true` (never caching a degraded `200` manifest).
   - Verified `app/sitemap.ts` throws an `Error` containing `503` on `backendUnavailable: true` (never returning an empty `200` sitemap).
   - Verified `app/[slug]/page.tsx` (and `app/dr/[slug]/page.tsx`) throws an `Error` containing `503` (not `NEXT_NOT_FOUND`) on `backendUnavailable: true`, while preserving `notFound()` on confirmed `404`.

5. **`test_service_unavailable_page_ssot_and_internal_block` (`unit`) — PASS**
   - Verified `app/service-unavailable/page.tsx` makes zero `fetch()`/`resolveEdgeTenant` calls, sets `robots: { index: false, follow: false }`, propagates `BRAND_CONFIG` dynamically on rebrand, uses `bg-hospital-surface` and `bg-brand-600` with zero hardcoded brand literals or off-theme palette classes, and is blocked with `404` `/tenant-not-found` on direct external access via `INTERNAL_ONLY_PATH_PREFIXES`.

---

## 3. Proactive Architecture & Security Audit

- **Config / Env Handling & Test Isolation:**
  - `KV_REST_API_URL` and `KV_REST_API_TOKEN` (plus `UPSTASH_REDIS_REST_*` fallbacks) check symmetric presence (`Boolean(url) !== Boolean(token)`), emit a once-per-isolate warning, and degrade cleanly to `localMemoryCache`.
  - `.env.example` documents `KV_REST_API_URL=` and `KV_REST_API_TOKEN=`.
  - All Phase 2 frontend test scripts snapshot and restore `process.env` in `try ... finally` blocks and pass identically under polluted environment overrides.
- **Multi-Worker / Multi-PoP Safety:**
  - `middleware.ts` runs in Vercel Edge isolates while `app/api/revalidate/route.ts` runs in Node.js Serverless; `purgeTenantEdgeCache()` uses KV REST `DEL` so cache invalidation propagates globally across Edge PoPs rather than relying solely on process-local `localMemoryCache`.
  - `DEFAULT_KV_TIMEOUT_MS = 1000` keeps `POST /api/revalidate` well under the backend `trigger_public_clinic_revalidation()` 2.0s `httpx` read timeout (`backend/app/core/cache.py`).
- **Input / Security Boundaries & Resource Cleanup:**
  - Every `fetchWithTimeout` creates an `AbortController` and clears its `setTimeout` handle in `finally` (no timer leaks).
  - `www.` redirect runs strictly after `normalizeEdgePathname()`, `/api/v1/internal/*` `404` enforcement, and `/_next/*` + `/api/revalidate` passthrough, preventing open redirects, internal-endpoint exposure, or self-redirect loops.
  - Sibling caller `lib/tenant-branding-server.ts` (`fetchServerTenantBranding`) falls back to `slug` only for sub-routes already gated by Edge middleware's `resolveEdgeTenant` check.

---

## 4. Findings Summary

- **Blocker / Critical / High / Medium / Low Issues:** None (`0` issues).
- **Non-blocking Observation:** `app/api/revalidate/route.ts` returns HTTP `200` with `{ edge_cache_backend: "kv", kv_purged: false }` if KV `DEL` transiently fails after Next.js `revalidateTag`/`revalidatePath` succeeds; this matches the Phase 2 contract in `00_execution_plan.md` and keeps backward compatibility with backend callers.

---

## Run Telemetry & Verification (`p2_qa_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `c2cccf76-8c97-4585-9153-c30e42bcb629`
- **Status:** `success`
- **Duration:** `186.8s`
- **Tokens:** input=136646, output=19117, thinking=12275, cache_read=1623683

### Tool Call Timeline

1. `run_command` (0.60s) — `git status --short && echo "---" && git diff --stat 028abd365f90d075beb02ba0e57586a91b507f56 && echo "---" && wc -l docs/features/p1-high-priority-launch-risks/00_execution_plan.md docs/features/p1-high-priority-launc...`
2. `read_file` (0.82s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/00_execution_plan.md`
3. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
4. `run_command` (0.75s) — `git diff 028abd365f90d075beb02ba0e57586a91b507f56 -- .env.example app/ lib/tenant-edge.ts`
5. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/service-unavailable/page.tsx`
6. `run_command` (0.29s) — `wc -l lib/tenant-edge.ts middleware.ts app/api/revalidate/route.ts app/manifest.webmanifest/route.ts app/sitemap.ts app/\[slug\]/page.tsx`
7. `read_file` (1.12s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
8. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
9. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
10. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/middleware.ts`
11. `run_command` (1.31s) — `rg -n "resolveEdgeTenant|purgeTenantEdgeCache|evaluateEdgeRequest|classifyEdgeHostname" app/ lib/ components/ middleware.ts scripts/`
12. `read_file` (1.09s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/api/revalidate/route.ts`
13. `read_file` (0.90s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/manifest.webmanifest/route.ts`
14. `read_file` (0.77s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/sitemap.ts`
15. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/[slug]/page.tsx`
16. `run_command` (0.40s) — `grep -rn "resolveEdgeTenant\|purgeTenantEdgeCache\|evaluateEdgeRequest\|classifyEdgeHostname" app/ lib/ components/ middleware.ts scripts/`
17. `read_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-branding-server.ts`
18. `read_file` (0.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/robots.ts`
19. `run_command` (0.34s) — `find app/ -maxdepth 4 -type f`
20. `read_file` (0.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/dr/[slug]/page.tsx`
21. `run_command` (0.60s) — `grep -rn "fetchServerTenantBranding" app/ lib/ components/ scripts/`
22. `read_file` (0.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-site/[slug]/login/page.tsx`
23. `read_file` (0.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-site/[slug]/unavailable/page.tsx`
24. `run_command` (0.79s) — `git diff 028abd365f90d075beb02ba0e57586a91b507f56 -- scripts/test_public_isr_revalidation.mjs scripts/test_subdomain_config_ssot.mjs`
25. `run_command` (0.65s) — `git diff 028abd365f90d075beb02ba0e57586a91b507f56 -- scripts/test_subdomain_middleware.mjs`
26. `read_file` (0.27s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/package.json`
27. `run_command` (7.26s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_...`
28. `run_command` (25.70s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test && npx tsc --noEmit && npm run lint`
29. `read_file` (1.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
30. `run_command` (0.85s) — `for f in .env.local .env.development.local backend/.env; do if [ -f "$f" ]; then echo "=== $f ==="; grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$f" | cut -d= -f1; fi; done`
31. `manage_task` (0.17s) — ``
32. `manage_task` (0.85s) — ``
33. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
34. `run_command` (3.78s) — `KV_REST_API_URL=http://127.0.0.1:9 KV_REST_API_TOKEN=polluted-tok TENANT_BASE_DOMAIN=polluted.example.com NEXT_PUBLIC_TENANT_BASE_DOMAIN=polluted-pub.example.com BACKEND_INTERNAL_URL=http://127.0.0.1:9 NEXT_PUBLIC_BRA...`
35. `run_command` (21.29s) — `npm run build`
36. `manage_task` (0.68s) — ``
37. `run_command` (0.76s) — `grep -rn -A 25 "tenant-resolve" backend/app/`
38. `read_file` (0.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/api/routes/internal.py`
39. `read_file` (0.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/error.tsx`
40. `run_command` (0.58s) — `grep -rn -A 25 "revalidate" backend/app/`
41. `write_file` (0.90s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_02_02_qa_r1.md`
42. `run_command` (0.23s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.36 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `passed` | 3.732 | - |
| `node scripts/test_public_isr_revalidation.mjs` |  | `mock` | `passed` | 0.506 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `unit` | `passed` | 1.235 | - |
| `npm test` |  | `integration` | `passed` | 13.567 | SLOW |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `passed` | 1.135 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.517 | - |
| `node scripts/test_public_isr_revalidation.mjs` |  | `mock` | `passed` | 0.553 | - |

### Git Diff Stat

```text
.env.example                                       |   4 +
 app/[slug]/page.tsx                                |   5 +
 app/api/revalidate/route.ts                        |   6 +-
 app/manifest.webmanifest/route.ts                  |  13 +
 app/sitemap.ts                                     |   5 +
 .../p1-high-priority-launch-risks_summary.md       |  16 +
 lib/tenant-edge.ts                                 | 270 ++++++++++---
 scripts/test_public_isr_revalidation.mjs           | 131 ++++++-
 scripts/test_subdomain_config_ssot.mjs             |  48 ++-
 scripts/test_subdomain_middleware.mjs              | 417 ++++++++++++++++++++-
 10 files changed, 842 insertions(+), 73 deletions(-)
```
