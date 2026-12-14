# Phase 2 Implementation Log: Edge Tenant Cache (KV REST + Timeout), 503 Backend Blip Handling, and `www.` Canonical 308 Redirect

**Feature Slug:** `p1-high-priority-launch-risks`  
**Phase:** 2 (`phase_02_01_implement`)  
**Date:** 2026-12-14

---

## 1. Execution Plan for This Phase

1. **Harden Upstash/Vercel KV REST Edge Caching (`lib/tenant-edge.ts`, `app/api/revalidate/route.ts`, `.env.example`):**
   - Preserve `KV_REST_API_URL` / `KV_REST_API_TOKEN` (with `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` fallback) and `localMemoryCache` as local-dev/unconfigured fallback.
   - Switch KV `SET` and batched `DEL` to Upstash REST JSON command-array `POST ${kv.url}` (`["SET", key, serialized, "EX", 60]` and `["DEL", ...keys]`), while keeping `GET ${kv.url}/get/${encodeURIComponent(key)}` for reads.
   - Bound all KV HTTP operations with a `1000ms` `AbortController` timeout (`DEFAULT_KV_TIMEOUT_MS`, configurable via `kvTimeoutMs`, cleared in `finally`), failing open on KV timeouts/errors.
   - Emit a once-per-isolate `console.warn` when only one of KV URL/token is set.
   - Return `{ backend: "kv" | "memory", purged: number, ok: boolean }` from `purgeTenantEdgeCache()` and expose `edge_cache_backend` / `kv_purged` in `POST /api/revalidate`.
   - Document `KV_REST_API_URL` and `KV_REST_API_TOKEN` in `.env.example`.
2. **Distinguish Backend Blips from `404` & Render HTTP `503` (`lib/tenant-edge.ts`, `app/service-unavailable/page.tsx`, `app/[slug]/page.tsx`, `app/manifest.webmanifest/route.ts`, `app/sitemap.ts`):**
   - Extend `EdgeTenantResolution` with `backendUnavailable?: boolean` and `statusCode?: number`.
   - Bound `/api/v1/internal/tenant-resolve` fetches with `DEFAULT_EDGE_RESOLVE_TIMEOUT_MS = 4000` (`ResolveEdgeTenantOptions.timeoutMs`).
   - Cache `{ found: false, statusCode: 404 }` **only** on `resp.status === 404`; never cache non-404 HTTP errors, non-JSON/malformed `200` payloads (missing string `slug`), or network/`AbortError` exceptions, returning `{ found: false, backendUnavailable: true, statusCode }`.
   - In `evaluateEdgeRequest()`, rewrite both clinic subdomains and legacy `/{slug}` / `/dr/{slug}` paths to `/service-unavailable` with status `503` and `Vary: Host`, `Retry-After: 15`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`.
   - Create `app/service-unavailable/page.tsx` using `BRAND_CONFIG` + theme tokens (`bg-hospital-surface`, `bg-brand-600`, `<Link href="/">`), register `/service-unavailable` in `INTERNAL_ONLY_PATH_PREFIXES`, and register the page in SSOT tests.
   - Propagate `backendUnavailable` safely in `app/[slug]/page.tsx`, `app/manifest.webmanifest/route.ts`, and `app/sitemap.ts`.
3. **Canonicalize `www.<baseDomain>` → Apex via `308` (`lib/tenant-edge.ts`):**
   - Keep `classifyEdgeHostname("www.<base>", base)` returning `{ kind: "apex", normalizedHost: "www.<base>", slug: null }`.
   - In `evaluateEdgeRequest()`, after malformed-pathname `404`, `/api/v1/internal/*` `404`, and `/_next/*` + `/api/revalidate` passthrough, redirect `!baseDomain.startsWith("www.") && classification.normalizedHost === \`www.${baseDomain}\`` with status `308` to `${apexOrigin}${canonicalPath}${search}`.
4. **Automated Tests & Full Verification:**
   - Extend `scripts/test_subdomain_middleware.mjs`, `scripts/test_public_isr_revalidation.mjs`, and `scripts/test_subdomain_config_ssot.mjs` with isolated env snapshots (`withKvEnv`), then run `npm run lint`, `npx tsc --noEmit`, `npm test`, and `npm run build`.

---

## 2. Files Created / Modified & Key Design Decisions

| File | Action | Design Decisions & Edge Cases Handled |
|---|---|---|
| `lib/tenant-edge.ts` | Modified | Added `DEFAULT_KV_TIMEOUT_MS = 1000`, `DEFAULT_EDGE_RESOLVE_TIMEOUT_MS = 4000`, `PurgeTenantEdgeCacheResult`, `backendUnavailable` & `statusCode` on `EdgeTenantResolution`, and `"/service-unavailable"` in `INTERNAL_ONLY_PATH_PREFIXES`. Implemented `fetchWithTimeout` (`AbortController` cleared in `finally`), once-per-isolate `warnedPartialKvConfig` warning when only URL or token is set, `POST` JSON command arrays for KV `SET`/`DEL`, and strict payload validation on `200` `tenant-resolve` responses (rejecting HTML/missing-slug payloads as `backendUnavailable: true` without caching). Placed `www.` `308` canonical redirect before `/api/v1/*` proxy and static-file bypasses (but after `/api/v1/internal/*` `404` and `/_next/*` + `/api/revalidate` passthrough) using normalized `pathname` so `//evil.com` collapses to `/evil.com` and `__Host-` cookies are never split across `www.` and apex. |
| `app/api/revalidate/route.ts` | Modified | Awaits `purgeTenantEdgeCache()` and includes `edge_cache_backend` (`"kv" \| "memory"`) and `kv_purged` (`boolean`) in `200` JSON responses, guarded via optional chaining so void test mocks remain backward-compatible. |
| `app/service-unavailable/page.tsx` | Created | Zero-fetch Next.js App Router page using `BRAND_CONFIG.formatMetaTitle("Service Temporarily Unavailable")`, `robots: { index: false, follow: false }`, `BrandLogo`, `bg-hospital-surface`, `bg-brand-600`, and `<Link href="/">` (satisfying `@next/next/no-html-link-for-pages` ESLint rule). |
| `app/[slug]/page.tsx` | Modified | Throws `Error` on `resolved.backendUnavailable` instead of calling `notFound()`, preventing transient backend blips from rendering `404` on legacy redirects (`/dr/[slug]` inherits this via re-export). |
| `app/manifest.webmanifest/route.ts` | Modified | Returns HTTP `503` JSON with `Vary: Host`, `Retry-After: 15`, `Cache-Control: no-store` when `resolved.backendUnavailable` is `true`, avoiding 300s caching of degraded `200` manifests. |
| `app/sitemap.ts` | Modified | Throws `Error` when `resolved.backendUnavailable` is `true` so crawlers do not receive a cached/empty `200` sitemap during backend restarts. |
| `.env.example` | Modified | Documented `KV_REST_API_URL=` and `KV_REST_API_TOKEN=`. |
| `scripts/test_subdomain_middleware.mjs` | Modified | Added `test_www_host_canonicalizes_to_apex_308_and_prevents_open_redirect`, `test_resolve_edge_tenant_503_on_backend_error_timeout_or_bad_json_and_recovers`, `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open`, direct `/service-unavailable` `404` check, and `async withKvEnv` isolation across both new and existing cache tests. |
| `scripts/test_public_isr_revalidation.mjs` | Modified | Verified `edge_cache_backend` + `kv_purged` in `POST /api/revalidate` and added `test_manifest_sitemap_and_legacy_page_handle_backend_unavailable`. |
| `scripts/test_subdomain_config_ssot.mjs` | Modified | Registered `app/service-unavailable/page.tsx` in `SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES`, updated `loadComponent` to inject `React` for classic JSX compilation of React-18 App Router components, and added `test_service_unavailable_page_ssot_and_internal_block`. |

---

## 3. Test Cases Executed & Observed Outcomes

### Phase 2 Focused & Isolated Runs

| Test Case / Check | Method | Outcome | Notes |
|---|---|---|---|
| `test_www_host_canonicalizes_to_apex_308_and_prevents_open_redirect` (`scripts/test_subdomain_middleware.mjs`) | `unit` | PASS | Verified `www.` -> `308` to `https://<base>...` across `/`, `/portal?tab=setup`, `/robots.txt`, `/sitemap.xml`, `/apollo`, `/api/v1/auth/login`, uppercase/port `:443`, `//evil.com` & `/%2f/evil.com` collapsed paths, `www.staging.*` `X-Robots-Tag`, `/_next/*` + `/api/revalidate` passthrough, `/api/v1/internal/*` `404`, and `baseDomain="www.*"` loop guard. |
| `test_resolve_edge_tenant_503_on_backend_error_timeout_or_bad_json_and_recovers` (`scripts/test_subdomain_middleware.mjs`) | `mock` | PASS | Verified `503`, `500`, `401`, HTML `200`, JSON missing `slug`, and stalled `350ms` response (`timeoutMs: 80`) all set `backendUnavailable: true`, skip cache writes, rewrite both subdomain and legacy `/{slug}` to `/service-unavailable` (`503`, `Retry-After: 15`, `Cache-Control: no-store`, `X-Robots-Tag: noindex, nofollow`, `Vary: Host`), preserve `404` caching for missing clinics, and recover on the next `200` response. |
| `test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open` (`scripts/test_subdomain_middleware.mjs`) | `mock` | PASS | Verified once-per-isolate warning on partial KV env, Upstash mock REST `POST` `["SET", ...]` / `GET /get/...` / batched `POST` `["DEL", ...]` (`{ backend: "kv", purged: 1, ok: true }`), cache miss after purge, and fail-open behavior on KV `500` and `250ms` timeout (`kvTimeoutMs: 60`). |
| Polluted KV env run (`KV_REST_API_URL=http://127.0.0.1:1 KV_REST_API_TOKEN=polluted node scripts/test_subdomain_middleware.mjs`) | `mock` | PASS (13/13) | Caught and fixed missing `withKvEnv` wrapper on existing `Edge tenant cache hits on second lookup...` test; re-run passed all 13/13 assertions under polluted env. |
| `test_manifest_sitemap_and_legacy_page_handle_backend_unavailable` & `/api/revalidate` KV/memory fields (`scripts/test_public_isr_revalidation.mjs`) | `mock` | PASS (5/5) | Verified `manifest.webmanifest` returns `503` + `Retry-After: 15` + `Cache-Control: no-store`, `sitemap.ts` throws `503` Error, `app/[slug]/page.tsx` throws `503` Error (while still calling `notFound()` on `404`), and `POST /api/revalidate` emits `edge_cache_backend` & `kv_purged`. |
| `test_service_unavailable_page_ssot_and_internal_block` (`scripts/test_subdomain_config_ssot.mjs`) | `unit` | PASS (9/9) | Verified zero backend fetches, `BRAND_CONFIG` metadata + dynamic rebrand SSR markup, zero hardcoded brand/hex/palette literals, `/service-unavailable` in `INTERNAL_ONLY_PATH_PREFIXES`, and direct `/service-unavailable` `404` rewrite. |

### Full Repository Verification (Run After Final Edit)

| Command | Method | Outcome | Notes |
|---|---|---|---|
| `npm run lint` | `unit` | PASS | Caught `@next/next/no-html-link-for-pages` on initial `<a href="/">` in `app/service-unavailable/page.tsx`; replaced with `next/link` `<Link href="/">` and passed with zero warnings/errors. |
| `npx tsc --noEmit` | `unit` | PASS | Zero TypeScript errors across project. |
| `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test` | `integration` | PASS | All suites passed after final edit: `test:calendar:all`, `test:onboarding`, `test:dashboard`, `test:settings`, `test:staff`, `test:issues`, `test:session-sync`, `test:api-resilience`, `test:public-isr` (5/5), and `test:subdomains` (`test_subdomain_config_ssot` 9/9, `test_subdomain_middleware` 13/13, `test_subdomain_auth_ui` 8/8). |
| `npm run build` | `integration` | PASS | Production Next.js build succeeded (`19/19` static pages including `/service-unavailable`, `Middleware 87.2 kB`). |

---

## Run Telemetry & Verification (`p2_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `35179187-b30e-4942-9285-f47edf644523`
- **Status:** `success`
- **Duration:** `406.16s`
- **Tokens:** input=185069, output=50256, thinking=19876, cache_read=3670797

### Tool Call Timeline

1. `run_command` (0.63s) — `wc -l docs/features/p1-high-priority-launch-risks/00_execution_plan.md docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md docs/features/p1-high-priority-launch-risks/issues.md && echo...`
2. `read_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/00_execution_plan.md`
3. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
4. `read_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/issues.md`
5. `run_command` (0.64s) — `rg -n "resolveEdgeTenant|evaluateEdgeRequest|purgeTenantEdgeCache|INTERNAL_ONLY_PATH_PREFIXES|tenant-not-found" --glob '!docs/**' --glob '!node_modules/**' --glob '!.next/**' && echo "---" && wc -l lib/tenant-edge.ts ...`
6. `run_command` (1.46s) — `grep -rnE "resolveEdgeTenant|evaluateEdgeRequest|purgeTenantEdgeCache|INTERNAL_ONLY_PATH_PREFIXES|tenant-not-found" --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=docs . && echo "---" && wc -l lib/tenant...`
7. `read_file` (1.90s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/api/revalidate/route.ts`
8. `read_file` (1.77s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/[slug]/page.tsx`
9. `read_file` (1.52s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/manifest.webmanifest/route.ts`
10. `read_file` (1.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/sitemap.ts`
11. `read_file` (1.06s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.env.example`
12. `read_file` (0.96s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/middleware.ts`
13. `read_file` (0.75s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-not-found/page.tsx`
14. `read_file` (0.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-branding-server.ts`
15. `read_file` (0.85s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
16. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
17. `read_file` (0.49s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
18. `read_file` (0.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/package.json`
19. `read_file` (1.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
20. `read_file` (1.19s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_public_isr_revalidation.mjs`
21. `read_file` (1.00s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
22. `read_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_auth_ui.mjs`
23. `read_file` (1.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
24. `run_command` (4.52s) — `echo "AGY_OBSERVABLE_TEST_SCRIPT=$AGY_OBSERVABLE_TEST_SCRIPT" && npm run test:subdomains && npm run test:public-isr`
25. `run_command` (0.07s) — `grep -n "AbortController\|tenant-resolve" lib/api.ts backend/app/api/routes/internal.py && wc -l lib/logger.ts`
26. `read_file` (0.76s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/api.ts`
27. `read_file` (0.71s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/backend/app/api/routes/internal.py`
28. `read_file` (0.50s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/apex-dashboard-not-found/page.tsx`
29. `read_file` (0.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/tenant-site/[slug]/unavailable/page.tsx`
30. `run_command` (0.37s) — `grep -rn "revalidate" backend/app/`
31. `run_command` (0.90s) — `grep -rn "fetchServerTenantBranding" --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=docs .`
32. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/dr/[slug]/page.tsx`
33. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
34. `update_steps` (20.99s) — ``
35. `edit_file` (0.80s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/lib/tenant-edge.ts`
36. `update_steps` (5.18s) — ``
37. `edit_file` (4.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/api/revalidate/route.ts`
38. `edit_file` (3.76s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/[slug]/page.tsx`
39. `edit_file` (3.16s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/manifest.webmanifest/route.ts`
40. `edit_file` (2.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/sitemap.ts`
41. `edit_file` (2.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/.env.example`
42. `write_file` (0.61s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/service-unavailable/page.tsx`
43. `update_steps` (27.99s) — ``
44. `edit_file` (12.33s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
45. `edit_file` (3.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_public_isr_revalidation.mjs`
46. `edit_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
47. `update_steps` (0.88s) — ``
48. `run_command` (2.13s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_...`
49. `edit_file` (0.42s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
50. `run_command` (1.69s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_...`
51. `edit_file` (0.58s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
52. `run_command` (5.52s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_...`
53. `edit_file` (0.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
54. `run_command` (6.24s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_...`
55. `run_command` (21.37s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test && npx tsc --noEmit && npm run lint`
56. `edit_file` (1.36s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/app/service-unavailable/page.tsx`
57. `edit_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_config_ssot.mjs`
58. `run_command` (22.60s) — `npm run lint && npx tsc --noEmit && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test`
59. `run_command` (1.49s) — `KV_REST_API_URL=http://127.0.0.1:1 KV_REST_API_TOKEN=polluted python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && npm run build`
60. `edit_file` (0.79s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/scripts/test_subdomain_middleware.mjs`
61. `run_command` (37.31s) — `KV_REST_API_URL=http://127.0.0.1:1 KV_REST_API_TOKEN=polluted python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method mock -- node scripts/test_subdomain_middleware.mjs && npm run build`
62. `run_command` (15.32s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test && git status --short && git diff --stat`
63. `update_steps` (16.55s) — ``
64. `write_file` (4.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/phase_02_01_implement.md`
65. `edit_file` (0.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p1-high-priority-launch-risks/docs/features/p1-high-priority-launch-risks/p1-high-priority-launch-risks_summary.md`
66. `update_steps` (0.68s) — ``
67. `run_command` (0.71s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `failed` | 1.349 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `failed` | 1.009 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.195 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `failed` | 3.756 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.222 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `passed` | 3.8 | - |
| `node scripts/test_public_isr_revalidation.mjs` |  | `mock` | `passed` | 0.492 | - |
| `npm test` |  | `integration` | `passed` | 12.455 | SLOW |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.334 | - |
| `npm test` |  | `integration` | `passed` | 16.047 | SLOW |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `failed` | 0.927 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `mock` | `passed` | 3.734 | - |
| `npm test` |  | `integration` | `passed` | 14.692 | SLOW |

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
