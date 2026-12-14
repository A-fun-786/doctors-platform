# Phase 1: Brand & Domain Config SSOT Alignment — Implementation Run Log

## 1. Execution Plan
1. Extend `config/brand.config.ts` additively with derived `domain`, `stagingDomain`, and `siteUrl` properties anchored on a sanitized `brandSlug` (`"gosmartclinic"` fallback when empty/punctuation-only).
2. Migrate `lib/api.ts` (`getClientTenantBaseDomain`) and `lib/seo.ts` (`getTenantBaseDomain`, `getSiteUrl`) to consume `BRAND_CONFIG.domain`, `BRAND_CONFIG.stagingDomain`, and `BRAND_CONFIG.siteUrl` with defensive fallbacks for partial `fakeBrand` test mocks.
3. Preserve zero-import boundaries in `lib/tenant-edge.ts` (`getConfiguredBaseDomain`), `lib/staffUtils.ts` (`getStaffBaseDomain`, `derivePreviewUsername`), and `lib/staffReset.ts` (`validateStaffResetInput`), deriving fallback domains from `process.env.NEXT_PUBLIC_BRAND_NAME` via the canonical `brandSlug` formula and aligning `getStaffBaseDomain` (`baseDomainOverride?: string`, staging/prod recognition, and `localhost:3000` dev parity).
4. Preserve `cde6a8c` `.trim() ||` empty-string handling in `lib/seo.ts` (`getServerApiUrl`) and `lib/tenant-edge.ts` (`getBackendInternalUrl`, `getConfiguredBaseDomain`).
5. Add isolated-env precedence assertions to `scripts/test_subdomain_middleware.mjs` and create `scripts/test_subdomain_config_ssot.mjs` covering all Phase 1 unit and mock cases.
6. Run `scripts/test_subdomain_config_ssot.mjs`, existing subdomain/staff/resilience/sync regression suites, `npx tsc --noEmit`, and `npm run lint`.

## 2. Files Created & Modified
- **Modified:** `config/brand.config.ts`
  - Added `|| "gosmartclinic"` fallback to `brandSlug` so whitespace/punctuation-only `NEXT_PUBLIC_BRAND_NAME` values cannot produce an empty slug or `.com` domain.
  - Added derived `domain: `${brandSlug}.com``, `stagingDomain: `staging.${brandSlug}.com``, and `siteUrl: `https://${brandSlug}.com`` to `BRAND_CONFIG`.
- **Modified:** `lib/api.ts`
  - Updated `getClientTenantBaseDomain()` to derive `defaultDomain` and `stagingDomain` from `BRAND_CONFIG?.domain || "gosmartclinic.com"` and `BRAND_CONFIG?.stagingDomain || `staging.${defaultDomain}``.
  - Preserved trailing-dot stripping on `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `localhost:3000` detection, and `NODE_ENV === "production"` vs dev fallback while guarding partial `fakeBrand` test mocks against `undefined`.
- **Modified:** `lib/seo.ts`
  - Imported `BRAND_CONFIG` and derived `DEFAULT_DOMAIN` / `DEFAULT_SITE_URL` from `BRAND_CONFIG?.domain` / `BRAND_CONFIG?.siteUrl` with safe fallbacks.
  - Updated `getTenantBaseDomain()` and `getSiteUrl()` to trim empty/whitespace-only env vars (`TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_SITE_URL`, `SITE_URL`) before falling back to `BRAND_CONFIG.domain` (prod) or `"localhost:3000"` (dev). Preserved `getServerApiUrl()` `cde6a8c` behavior.
- **Modified:** `lib/tenant-edge.ts`
  - Kept zero external imports for Edge Runtime compatibility.
  - Added `getDefaultBrandDomain()` deriving `${slug}.com` from `NEXT_PUBLIC_BRAND_NAME` and updated `getConfiguredBaseDomain(override?: string)` to check `.trim() ||` across `override`, `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, and `NODE_ENV === "production" ? getDefaultBrandDomain() : "localhost:3000"`.
- **Modified:** `lib/staffUtils.ts`
  - Kept zero external imports for standalone data-URI ESM loading.
  - Added `getDefaultBrandDomain()` and updated `getStaffBaseDomain(baseDomainOverride?: string)` to support an explicit override, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `window.location.host` matching (`localhost:3000`, `staging.${defaultDomain}`, `${defaultDomain}`), and `NODE_ENV === "development" ? "localhost:3000" : defaultDomain` (preserving standalone Node test behavior when `NODE_ENV` is unset).
  - Updated `derivePreviewUsername()` to accept optional `baseDomainOverride?: string` as a backward-compatible 4th parameter.
- **Modified:** `lib/staffReset.ts`
  - Kept zero external imports.
  - Added `getStaffResetBaseDomain()` using `NEXT_PUBLIC_TENANT_BASE_DOMAIN` with canonical `NEXT_PUBLIC_BRAND_NAME` slug fallback inside `validateStaffResetInput()`.
- **Modified:** `scripts/test_subdomain_middleware.mjs`
  - Added an env-isolated `getConfiguredBaseDomain` precedence test case (`override` > `TENANT_BASE_DOMAIN` > `NEXT_PUBLIC_TENANT_BASE_DOMAIN` > `NEXT_PUBLIC_BRAND_NAME` slug in prod > `localhost:3000` in dev).
- **Created:** `scripts/test_subdomain_config_ssot.mjs`
  - Added isolated-env unit & mock test suite verifying `BRAND_CONFIG` derived domains, `lib/api.ts` with custom brand & partial `fakeBrand` mocks, `lib/seo.ts` + `lib/tenant-edge.ts` precedence, and zero-import loading of `lib/staffUtils.ts` + `lib/staffReset.ts`.

## 3. Edge Cases Handled
- Punctuation-only or empty `NEXT_PUBLIC_BRAND_NAME` (e.g., `"!!!"`) safely falls back to `slug = "gosmartclinic"` and `domain = "gosmartclinic.com"`.
- Whitespace-only domain env vars (`"   "`) trim cleanly instead of short-circuiting `??` / `||` precedence.
- Partial `fakeBrand` mocks missing `domain` / `stagingDomain` in legacy resilience/session-sync/back-nav suites fall back cleanly to `"gosmartclinic.com"` / `"staging.gosmartclinic.com"` without emitting `"undefined"`.
- `getStaffBaseDomain()` returns `"localhost:3000"` in `NODE_ENV === "development"` and `${brandSlug}.com` in `NODE_ENV === "production"` or unset Node CLI test environments, preserving `scripts/test_staff_tab_suite.mjs` without changes.
- All tests snapshot, clear/override, and restore `process.env` and `globalThis.window` inside `try ... finally` blocks so local `.env*` files never affect outcomes.

## 4. Test Execution & Verification Results
| Test Case / Check | Scope / Command | Method | Outcome |
|---|---|---|---|
| `test_brand_config_derives_domain_and_site_url` | `scripts/test_subdomain_config_ssot.mjs` | `unit` | PASS |
| `test_api_client_domain_uses_brand_config_and_handles_partial_mock` | `scripts/test_subdomain_config_ssot.mjs` | `mock` | PASS |
| `test_seo_and_edge_domain_precedence_isolated_env` | `scripts/test_subdomain_config_ssot.mjs` | `unit` | PASS |
| `test_staff_utils_and_reset_domain_fallback_zero_import` | `scripts/test_subdomain_config_ssot.mjs` | `unit` | PASS |
| Subdomain middleware & SEO suite (10/10 checks) | `node scripts/test_subdomain_middleware.mjs` | `integration` | PASS |
| StaffTab & staffUtils suite (12/12 checks) | `node scripts/test_staff_tab_suite.mjs` | `integration` | PASS |
| Issue #97 Phase 4 staff reset suite (16/16 checks) | `node scripts/test_issue97_staff_reset_phase4.mjs` | `integration` | PASS |
| `apiFetch` timeout & retry resilience suite (13/13 checks) | `node scripts/test_api_fetch_resilience.mjs` | `integration` | PASS |
| Cross-tab BroadcastChannel sync suite (5/5 checks) | `node scripts/test_cross_tab_session_sync.mjs` | `integration` | PASS |
| Issue #127 mobile back navigation suite | `node scripts/test_issue127_mobile_back_navigation.mjs` | `integration` | PASS |
| Subdomain auth, handoff & build guard suite (6/6 checks) | `node scripts/test_subdomain_auth_ui.mjs` | `integration` | PASS |
| TypeScript type check | `npx tsc --noEmit` | `unit` | PASS (0 errors) |
| ESLint check | `npm run lint` | `unit` | PASS (0 warnings/errors) |

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `ca0095b6-a110-418d-a29e-38da95b5e405`
- **Status:** `success`
- **Duration:** `254.73s`
- **Tokens:** input=121218, output=31085, thinking=16381, cache_read=1707481

### Tool Call Timeline

1. `run_command` (0.57s) — `wc -l docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md docs/features/make-plan-to-move-subdomain-u...`
2. `read_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md`
3. `read_file` (0.03s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`
4. `read_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/issues.md`
5. `run_command` (0.04s) — `wc -l config/brand.config.ts lib/api.ts lib/seo.ts lib/tenant-edge.ts lib/staffUtils.ts lib/staffReset.ts scripts/test_subdomain_middleware.mjs`
6. `run_command` (0.06s) — `rg -n "gosmartclinic|TENANT_BASE_DOMAIN|BRAND_NAME|BRAND_CONFIG|brandSlug|getClientTenantBaseDomain|getStaffBaseDomain|getBackendInternalUrl|getServerApiUrl|domain|siteUrl" config/brand.config.ts lib/api.ts lib/seo.ts...`
7. `run_command` (0.32s) — `grep -rnE "gosmartclinic|TENANT_BASE_DOMAIN|BRAND_NAME|BRAND_CONFIG|brandSlug|getClientTenantBaseDomain|getStaffBaseDomain|getBackendInternalUrl|getServerApiUrl|domain|siteUrl|staging" config/brand.config.ts lib/api.t...`
8. `read_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/config/brand.config.ts`
9. `read_file` (0.89s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/seo.ts`
10. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
11. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/tenant-edge.ts`
12. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffUtils.ts`
13. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffReset.ts`
14. `read_file` (1.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_middleware.mjs`
15. `run_command` (0.04s) — `grep -rnE "fakeBrand|brand\.config|BRAND_CONFIG|gosmartclinic|TENANT_BASE_DOMAIN|getStaffBaseDomain|validateStaffResetInput|getClientTenantBaseDomain" scripts/test_staff_tab_suite.mjs scripts/test_issue97_staff_reset_...`
16. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
17. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
18. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_issue97_staff_reset_phase4.mjs`
19. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_api_fetch_resilience.mjs`
20. `run_command` (0.60s) — `grep -rnE "derivePreviewUsername|getStaffBaseDomain" components/ lib/ scripts/`
21. `run_command` (0.67s) — `grep -rnE "getClientTenantBaseDomain|getTenantBaseDomain|getConfiguredBaseDomain|getSiteUrl|getTenantPublicUrl|SITE_URL" app/ components/ lib/ scripts/`
22. `run_command` (0.03s) — `wc -l next.config.mjs package.json`
23. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/package.json`
24. `read_file` (0.01s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/next.config.mjs`
25. `run_command` (1.42s) — `grep -rnE "gosmartclinic|BASE_DOMAIN|BRAND|SITE|localhost|staging|production" lib/tenant-edge.ts lib/api.ts lib/staffUtils.ts lib/staffReset.ts`
26. `run_command` (3.55s) — `node scripts/test_subdomain_middleware.mjs && node scripts/test_staff_tab_suite.mjs && node scripts/test_issue97_staff_reset_phase4.mjs && node scripts/test_api_fetch_resilience.mjs && node scripts/test_cross_tab_sess...`
27. `run_command` (4.86s) — `npx tsc --noEmit`
28. `run_command` (0.52s) — `echo "AGY_OBSERVABLE_TEST_SCRIPT=$AGY_OBSERVABLE_TEST_SCRIPT"`
29. `edit_file` (8.17s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/config/brand.config.ts`
30. `edit_file` (6.36s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
31. `edit_file` (4.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/seo.ts`
32. `edit_file` (3.41s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/tenant-edge.ts`
33. `edit_file` (1.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffUtils.ts`
34. `edit_file` (0.87s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffReset.ts`
35. `edit_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffReset.ts`
36. `edit_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_middleware.mjs`
37. `read_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
38. `write_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
39. `run_command` (1.21s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs && python3...`
40. `edit_file` (0.78s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
41. `run_command` (5.26s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs && python3...`
42. `run_command` (7.90s) — `npx tsc --noEmit && npm run lint`
43. `run_command` (0.97s) — `git status -s`
44. `run_command` (0.14s) — `wc -l docs/features/make-plan-to-move-subdomain-ui-into/phase_01_01_implement.md`
45. `read_file` (0.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_01_implement.md`
46. `write_file` (2.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_01_implement.md`
47. `edit_file` (0.53s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `failed` | 0.547 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.508 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.434 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.917 | - |
| `node scripts/test_issue97_staff_reset_phase4.mjs` |  | `integration` | `passed` | 0.335 | - |
| `node scripts/test_api_fetch_resilience.mjs` |  | `integration` | `passed` | 0.658 | - |
| `node scripts/test_cross_tab_session_sync.mjs` |  | `integration` | `passed` | 0.432 | - |
| `node scripts/test_issue127_mobile_back_navigation.mjs` |  | `integration` | `passed` | 0.429 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `integration` | `passed` | 0.696 | - |

### Git Diff Stat

```text
config/brand.config.ts                             |  6 +++-
 .../make-plan-to-move-subdomain-ui-into_summary.md |  6 ++++
 lib/api.ts                                         | 15 ++++++---
 lib/seo.ts                                         | 20 ++++++++----
 lib/staffReset.ts                                  | 14 ++++++--
 lib/staffUtils.ts                                  | 29 +++++++++++++----
 lib/tenant-edge.ts                                 | 14 +++++---
 scripts/test_subdomain_middleware.mjs              | 37 ++++++++++++++++++++++
 8 files changed, 115 insertions(+), 26 deletions(-)
```
