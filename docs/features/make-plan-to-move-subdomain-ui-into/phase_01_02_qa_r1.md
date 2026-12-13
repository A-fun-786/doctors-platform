# Phase 1 QA Report (Round 1): Brand & Domain Config SSOT Alignment

**Feature Slug:** `make-plan-to-move-subdomain-ui-into`  
**Phase:** Phase 1 — Brand & Domain Config SSOT Alignment  
**Baseline Diff Checked:** `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d` + untracked `scripts/test_subdomain_config_ssot.mjs`  
**Verdict:** **PASS** (0 blockers, 0 criticals, 0 highs, 1 medium, 2 low findings)

---

## 1. Testing Methods Used

- **`unit`**:
  - Isolated-env TypeScript module loading (`scripts/test_subdomain_config_ssot.mjs`) testing `config/brand.config.ts`, `lib/seo.ts`, `lib/tenant-edge.ts`, `lib/staffUtils.ts`, and `lib/staffReset.ts` (including zero-import CJS and data-URI ESM verification).
  - Adversarial `node --input-type=module` edge-case probes testing whitespace-only `NEXT_PUBLIC_BRAND_NAME`, `evilacme.com` / `localhost:3000.evil.com` host suffix matching, `NODE_ENV="test"` behavior, and `getSiteUrl()` slash normalization.
  - Static type checking (`npx tsc --noEmit`) and linting (`npm run lint`).
- **`mock`**:
  - `test_api_client_domain_uses_brand_config_and_handles_partial_mock` in `scripts/test_subdomain_config_ssot.mjs` with custom `BRAND_CONFIG`, partial `fakeBrand` mocks (omitting `domain` / `stagingDomain`), mocked `globalThis.window`, and mocked `./logger`.
- **`integration`**:
  - `scripts/test_subdomain_middleware.mjs` (10/10, including isolated-env `getConfiguredBaseDomain` precedence and live mock HTTP tenant-resolve server).
  - `scripts/test_staff_tab_suite.mjs` (12/12).
  - `scripts/test_issue97_staff_reset_phase4.mjs` (16/16).
  - `scripts/test_api_fetch_resilience.mjs` (13/13).
  - `scripts/test_cross_tab_session_sync.mjs` (5/5).
  - `scripts/test_issue127_mobile_back_navigation.mjs` (pass).
  - `scripts/test_subdomain_auth_ui.mjs` (6/6).
  - Full frontend suite (`npm test`, all sub-suites pass).
  - Backend subdomain/tenant pytest subset (`ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -k "subdomain or tenant"`, 19 passed, 1 skipped `test_rls_postgres.py`).
  - Env-pollution isolation runs: executed `scripts/test_subdomain_config_ssot.mjs` and `scripts/test_subdomain_middleware.mjs` with `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_BRAND_NAME`, `NEXT_PUBLIC_SITE_URL`, `SITE_URL`, `BACKEND_INTERNAL_URL`, and `NODE_ENV=development` injected to mirror `.env.local` / `.env.development.local` overrides.

---

## 2. Executed Test Cases & Results

| Test Case / Suite | Method | Purpose | Outcome |
|---|---|---|---|
| `scripts/test_subdomain_config_ssot.mjs` (`4/4`) | `unit`, `mock` | Verify `BRAND_CONFIG` derived `domain`/`stagingDomain`/`siteUrl`, `lib/api.ts` custom + partial mock safety, `lib/seo.ts` & `lib/tenant-edge.ts` env precedence, and zero-import `lib/staffUtils.ts` / `lib/staffReset.ts` | PASS (`4/4`) |
| `scripts/test_subdomain_config_ssot.mjs` (polluted `.env*` overrides) | `unit` | Verify `withIsolatedEnv` snapshots, clears, and restores `process.env` even when host env sets `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_BRAND_NAME`, `NODE_ENV=development` | PASS (`4/4`) |
| `scripts/test_subdomain_middleware.mjs` (`10/10`) | `integration` | Verify Edge host classification, proxy header stripping/injection, redirects, caching, staging headers, and isolated-env `getConfiguredBaseDomain` precedence | PASS (`10/10`) |
| `scripts/test_subdomain_middleware.mjs` (polluted `.env*` overrides) | `integration` | Verify middleware test suite passes cleanly despite polluted env vars | PASS (`10/10`) |
| `scripts/test_staff_tab_suite.mjs` (`12/12`) | `integration` | Verify `lib/staffUtils.ts` standalone data-URI ESM loading and `derivePreviewUsername` / `StaffTab` / `PortalLoginAccessCard` contracts | PASS (`12/12`) |
| `scripts/test_issue97_staff_reset_phase4.mjs` (`16/16`) | `integration` | Verify `lib/staffReset.ts` standalone data-URI ESM loading and `validateStaffResetInput` contracts | PASS (`16/16`) |
| `scripts/test_api_fetch_resilience.mjs` (`13/13`) | `integration` | Verify `lib/api.ts` resilience suite remains unbroken with partial `fakeBrand` mocks | PASS (`13/13`) |
| `scripts/test_cross_tab_session_sync.mjs` (`5/5`) | `integration` | Verify `lib/api.ts` cross-tab auth sync remains unbroken with partial `fakeBrand` mocks | PASS (`5/5`) |
| `scripts/test_issue127_mobile_back_navigation.mjs` | `integration` | Verify mobile back navigation suite remains unbroken | PASS |
| `scripts/test_subdomain_auth_ui.mjs` (`6/6`) | `integration` | Verify subdomain auth, handoff, settings rename, and `next.config.mjs` build guard | PASS (`6/6`) |
| Adversarial Edge-Case Probes (`node --input-type=module -e`) | `unit` | Probe `NEXT_PUBLIC_BRAND_NAME="   "`, `evilacme.com` / `localhost:3000.evil.com` suffix boundaries, `NODE_ENV="test"` behavior, and `NEXT_PUBLIC_SITE_URL="///"` | PASS (behavior observed; see Findings) |
| `npx tsc --noEmit` | `unit` | Full TypeScript compilation check | PASS (0 errors) |
| `npm run lint` | `unit` | ESLint / `next lint` check | PASS (0 warnings/errors) |
| `npm test` | `integration` | Full frontend regression suite across calendar, onboarding, dashboard, settings, staff, issues, sync, resilience, ISR, subdomains | PASS |
| `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -k "subdomain or tenant"` | `integration` | Sanity check backend subdomain/tenant routes (note: `./backend/.venv/bin/pytest` is absent in worktree; used shared `../../backend/.venv/bin/pytest`; `test_rls_postgres.py` skipped) | PASS (19 passed, 1 skipped, 459 deselected) |

---

## 3. Diff & Architecture Audit Checklist

- **Config / Env Handling & Isolation:**
  - `config/brand.config.ts` anchors `domain`, `stagingDomain`, and `siteUrl` on `brandSlug` with `"gosmartclinic"` fallback when `NEXT_PUBLIC_BRAND_NAME` is empty or punctuation-only (`"!!!"`).
  - `lib/seo.ts` and `lib/tenant-edge.ts` preserve `cde6a8c` `.trim() ||` empty-string guards so whitespace-only `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_SITE_URL`, `SITE_URL`, `BACKEND_INTERNAL_URL`, `API_URL`, and `NEXT_PUBLIC_API_URL` fall back cleanly.
  - `scripts/test_subdomain_config_ssot.mjs` and the new test in `scripts/test_subdomain_middleware.mjs` snapshot and restore `process.env` and `globalThis.window` in `try ... finally` blocks, remaining immune to local `.env.local` / `.env.development.local` overrides.
- **Process-Local State & Multi-Worker Safety:**
  - `lib/tenant-edge.ts` contains a pre-existing module-level `localMemoryCache` `Map` used only when `KV_REST_API_URL` / `UPSTASH_REDIS_REST_URL` is unconfigured; Phase 1 modified only `getDefaultBrandDomain()` and `getConfiguredBaseDomain()`, introducing no new process-local mutable state.
- **Zero-Import & Standalone Loader Boundaries:**
  - `lib/tenant-edge.ts`, `lib/staffUtils.ts`, and `lib/staffReset.ts` retain zero external runtime imports and load cleanly under both throwing `customRequire` and data-URI ESM transpilation.
- **Note on `package.json`:**
  - `scripts/test_subdomain_config_ssot.mjs` is not yet wired into `npm run test:subdomains` in `package.json`; per `docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md`, that wiring is scheduled for Phase 4.

---

## 4. Findings by Severity

### Medium
1. **Unbounded `endsWith(defaultDomain)` / `includes("localhost:3000")` host matching in `lib/api.ts` and `lib/staffUtils.ts`** (`medium`)
   - **Files:** `lib/api.ts` (`getClientTenantBaseDomain`, lines 642–644), `lib/staffUtils.ts` (`getStaffBaseDomain`, lines 98–100)
   - **Detail:** Both functions check `host.includes("localhost:3000")`, `host.endsWith(stagingDomain)`, and `host.endsWith(defaultDomain)` without a dot/label boundary (`host === defaultDomain || host.endsWith("." + defaultDomain)`). Verified via probe: when `NEXT_PUBLIC_BRAND_NAME="Acme"` (`defaultDomain="acme.com"`), `window.location.host="evilacme.com"` returns `"acme.com"`, and `"localhost:3000.evil.com"` returns `"localhost:3000"`. While carried over from pre-existing `"gosmartclinic.com"` checks, generalizing `defaultDomain` to arbitrary brand slugs increases collision risk for short brand names (contrast `lib/tenant-edge.ts` `classifyEdgeHostname`, which enforces `norm === base || norm.endsWith("." + base)`).
   - **Suggested Fix:** Add a helper checking `host === domain || host.endsWith("." + domain)` (and `host === "localhost:3000" || host.endsWith(".localhost:3000")`) in `lib/api.ts` and `lib/staffUtils.ts`.

### Low
2. **`NODE_ENV` fallback asymmetry between `lib/staffUtils.ts` (`"development"`) and `lib/api.ts` / `lib/seo.ts` / `lib/tenant-edge.ts` (`"production"`)** (`low`)
   - **Files:** `lib/staffUtils.ts` (line 102), `lib/api.ts` (line 647), `lib/seo.ts` (line 11), `lib/tenant-edge.ts` (line 68)
   - **Detail:** `lib/api.ts`, `lib/seo.ts`, and `lib/tenant-edge.ts` fall back to `defaultDomain` only when `NODE_ENV === "production"` (otherwise `"localhost:3000"`), whereas `lib/staffUtils.ts` falls back to `"localhost:3000"` only when `NODE_ENV === "development"` (otherwise `defaultDomain`). Verified via probe: under `NODE_ENV="test"`, `getClientTenantBaseDomain()` returns `"localhost:3000"` while `getStaffBaseDomain()` returns `"acme.com"`. (Intentional to keep existing Node CLI tests with unset `NODE_ENV` passing, and `lib/staffReset.ts` `getStaffResetBaseDomain()` similarly avoids `"localhost:3000"` so `STAFF_USERNAME_REGEX` example hints remain valid.)
   - **Suggested Fix:** Document this intentional `NODE_ENV` difference or set `NODE_ENV` explicitly in standalone test runners if strict parity under `NODE_ENV="test"` is desired.

3. **Whitespace-only `NEXT_PUBLIC_BRAND_NAME` is not trimmed in `PRIMARY_BRAND_NAME`** (`low`)
   - **File:** `config/brand.config.ts` (lines 7–8)
   - **Detail:** `PRIMARY_BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME || "GoSmart Clinic"` preserves `"   "` as `BRAND_CONFIG.name` when `NEXT_PUBLIC_BRAND_NAME="   "`, though `brandSlug` safely normalizes to `"gosmartclinic"` and `domain` becomes `"gosmartclinic.com"`.
   - **Suggested Fix:** Use `(process.env.NEXT_PUBLIC_BRAND_NAME || "").trim() || "GoSmart Clinic"` in `config/brand.config.ts`.

---

## Run Telemetry & Verification (`p1_qa_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `5a7973bf-8a32-4756-bb07-e0ca57b1aa5c`
- **Status:** `success`
- **Duration:** `178.41s`
- **Tokens:** input=98506, output=19047, thinking=10131, cache_read=972174

### Tool Call Timeline

1. `run_command` (1.26s) — `git status --short && echo "---DIFF STAT---" && git diff --stat 3c4564ed97430294e47f82a7dd998f55b93c762d && echo "---ENV CHECK---" && echo "AGY_OBSERVABLE_TEST_SCRIPT=$AGY_OBSERVABLE_TEST_SCRIPT"`
2. `read_file` (0.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/00_execution_plan.md`
3. `read_file` (0.11s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`
4. `run_command` (0.53s) — `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d`
5. `read_file` (0.53s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
6. `read_file` (0.36s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_01_implement.md`
7. `run_command` (0.51s) — `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d -- config/brand.config.ts lib/api.ts lib/seo.ts lib/staffReset.ts lib/staffUtils.ts lib/tenant-edge.ts`
8. `run_command` (0.22s) — `grep -h -E "^(NEXT_PUBLIC_|TENANT_|SITE_|API_|BACKEND_|NODE_ENV|VERCEL_|APP_NAME)" .env.development.local .env.local backend/.env 2>/dev/null | cut -d= -f1 | sort -u`
9. `run_command` (1.52s) — `grep -rn "gosmartclinic" config/ lib/ next.config.mjs`
10. `read_file` (1.38s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/config/brand.config.ts`
11. `read_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/seo.ts`
12. `read_file` (0.70s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/tenant-edge.ts`
13. `read_file` (1.44s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
14. `read_file` (1.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffUtils.ts`
15. `read_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffReset.ts`
16. `read_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/next.config.mjs`
17. `read_file` (0.79s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/package.json`
18. `run_command` (0.39s) — `grep -rnE "getClientTenantBaseDomain|getTenantBaseDomain|getConfiguredBaseDomain|getStaffBaseDomain|derivePreviewUsername|validateStaffResetInput|getSiteUrl|getTenantPublicUrl|SITE_URL" app/ components/ lib/ scripts/`
19. `run_command` (1.90s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs`
20. `run_command` (2.26s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs`
21. `run_command` (3.02s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_staff_tab_suite.mjs`
22. `run_command` (3.26s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_issue97_staff_reset_phase4.mjs`
23. `run_command` (1.47s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_api_fetch_resilience.mjs`
24. `run_command` (1.96s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_cross_tab_session_sync.mjs`
25. `run_command` (2.43s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_issue127_mobile_back_navigation.mjs`
26. `run_command` (3.29s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_auth_ui.mjs`
27. `run_command` (2.80s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npx tsc --noEmit`
28. `run_command` (6.47s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run lint`
29. `run_command` (16.46s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test`
30. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
31. `read_file` (0.79s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
32. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_issue97_staff_reset_phase4.mjs`
33. `read_file` (0.35s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_middleware.mjs`
34. `run_command` (0.30s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`
35. `read_file` (1.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_middleware.mjs`
36. `run_command` (1.64s) — `which pytest; ls -d backend/.venv ../../backend/.venv 2>/dev/null || true`
37. `run_command` (8.58s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_subdomain_routes.py backend/tests/test_tenant_resolution.py 2>/dev/null || ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -k "s...`
38. `run_command` (8.56s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" NEXT_PUBLIC_SITE_URL="https://polluted.test" SITE_URL="https://polluted2.test" BACKEND_...`
39. `run_command` (8.65s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" BACKEND_INTERNAL_URL="http://polluted:9999" NODE_ENV="development" python3 "$AGY_OBSERV...`
40. `run_command` (3.65s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { ...`
41. `write_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_02_qa_r1.md`
42. `run_command` (0.76s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.579 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.449 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.922 | - |
| `node scripts/test_issue97_staff_reset_phase4.mjs` |  | `integration` | `passed` | 0.344 | - |
| `node scripts/test_api_fetch_resilience.mjs` |  | `integration` | `passed` | 0.691 | - |
| `node scripts/test_cross_tab_session_sync.mjs` |  | `integration` | `passed` | 0.432 | - |
| `node scripts/test_issue127_mobile_back_navigation.mjs` |  | `integration` | `passed` | 0.424 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `integration` | `passed` | 0.888 | - |
| `npx tsc --noEmit` |  | `unit` | `passed` | 1.847 | - |
| `npm run lint` |  | `unit` | `passed` | 3.649 | - |
| `npm test` |  | `integration` | `passed` | 10.126 | SLOW |
| `tests/app_build/test_app_build.py::test_task_id_validation_and_cross_tenant_apk_isolation` | Verify invalid/glob/short task IDs fail closed (404) and same-clinic-segment tenants are isolated. | `pytest` | `passed` | 0.076 | - |
| `tests/auth/test_auth.py::test_unique_tenant_slug_generation` |  | `pytest` | `passed` | 0.004 | - |
| `tests/auth/test_auth_verification.py::test_layer3_concurrent_same_name_tenant_slug_collision` | Register 10 doctors named 'Dr. Same Name' with distinct emails; | `pytest` | `passed` | 0.015 | - |
| `tests/core/test_health_and_models.py::test_doctor_tenant_relationship` |  | `pytest` | `passed` | 0.004 | - |
| `tests/core/test_productionization.py::test_idempotency_key_tenant_isolation_and_failed_validation_not_poisoned` | Different doctors may use the same Idempotency-Key; failed validation does not lock the key. | `pytest` | `passed` | 0.045 | - |
| `tests/profile/test_profile_and_public.py::test_inactive_tenant_and_disabled_reports_rejected_on_public_routes` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_missing_tenant_returns_404` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_cross_tenant_logo_reference` |  | `pytest` | `passed` | 0.043 | - |
| `tests/test_clinic_settings.py::test_clinic_settings_rejects_foreign_tenant_logo_key` |  | `pytest` | `passed` | 0.019 | - |
| `tests/test_owner_handoff.py::test_pending_and_suspended_tenants_block_forward_handoff` |  | `pytest` | `passed` | 0.058 | - |
| `tests/test_owner_insights_and_suspension.py::test_transactional_email_urls_split_apex_vs_subdomain` |  | `pytest` | `passed` | 0.002 | - |
| `tests/test_professional_practices_edge_cases.py::test_staff_repository_tenant_isolation_and_pagination` |  | `pytest` | `passed` | 0.071 | - |
| `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation` |  | `pytest` | `skipped` | 0.0 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 0.031 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.033 | - |
| `tests/test_staff.py::test_staff_multi_tenant_isolation` |  | `pytest` | `passed` | 0.039 | - |
| `tests/test_tenant_auth_isolation.py::test_host_only_cookies_and_host_prefix_gating` |  | `pytest` | `passed` | 0.04 | - |
| `tests/test_tenant_auth_isolation.py::test_proxy_secret_enforced_and_cross_tenant_replay_rejected` |  | `pytest` | `passed` | 0.074 | - |
| `tests/test_tenant_auth_isolation.py::test_staff_domain_mismatch_old_redirect_notice_and_apex_rejection` |  | `pytest` | `passed` | 0.067 | - |
| `tests/test_tenant_auth_isolation.py::test_google_subdomain_owner_constraint_and_refresh_scope_isolation_and_logout_everywhere` |  | `pytest` | `passed` | 0.062 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.543 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.452 | - |
| `node --input-type=module -e 
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { throw new Error("unexpected import"); }) {
  const src = fs.readFileSync(rel, "utf8");
  const { outputText } = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } });
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(mod.exports, req, mod);
  return mod.exports;
}

// 1. Whitespace-only NEXT_PUBLIC_BRAND_NAME
process.env.NEXT_PUBLIC_BRAND_NAME = "   ";
const brandWs = loadTs("config/brand.config.ts", (id) => id.includes("Stethoscope") ? { StethoscopeHeartPulseIcon: () => null } : null);
console.log("brandWs:", { name: JSON.stringify(brandWs.BRAND_CONFIG.name), slug: brandWs.BRAND_CONFIG.slug, domain: brandWs.BRAND_CONFIG.domain });

// 2. Evil suffix host match check in lib/api.ts and lib/staffUtils.ts
process.env.NEXT_PUBLIC_BRAND_NAME = "Acme";
delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
process.env.NODE_ENV = "production";
const brandAcme = loadTs("config/brand.config.ts", (id) => id.includes("Stethoscope") ? { StethoscopeHeartPulseIcon: () => null } : null);
const apiMod = loadTs("lib/api.ts", (id) => id === "./logger" ? { logger: { info(){}, warn(){}, error(){}, getSessionId: () => "s" } } : { BRAND_CONFIG: brandAcme.BRAND_CONFIG });
const staffMod = loadTs("lib/staffUtils.ts");

globalThis.window = { location: { host: "evilacme.com", protocol: "https:" } };
console.log("api evilacme.com:", apiMod.getClientTenantBaseDomain());
console.log("staff evilacme.com:", staffMod.getStaffBaseDomain());

globalThis.window = { location: { host: "localhost:3000.evil.com", protocol: "https:" } };
console.log("api localhost:3000.evil.com:", apiMod.getClientTenantBaseDomain());
console.log("staff localhost:3000.evil.com:", staffMod.getStaffBaseDomain());

// 3. NODE_ENV=test divergence
delete globalThis.window;
process.env.NODE_ENV = "test";
console.log("NODE_ENV=test api:", apiMod.getClientTenantBaseDomain(), "staff:", staffMod.getStaffBaseDomain());

// 4. edgeMod classifyEdgeHostname with short brand name "Acme"
const edgeMod = loadTs("lib/tenant-edge.ts");
console.log("edge evilacme.com:", edgeMod.classifyEdgeHostname("evilacme.com"));
console.log("edge apollo.acme.com:", edgeMod.classifyEdgeHostname("apollo.acme.com"));

// 5. lib/seo.ts trailing slash SITE_URL
process.env.NEXT_PUBLIC_SITE_URL = "///";
delete process.env.SITE_URL;
const seoMod = loadTs("lib/seo.ts", () => ({ BRAND_CONFIG: brandAcme.BRAND_CONFIG }));
console.log("seo SITE_URL with ///:", seoMod.getSiteUrl());` |  | `unit` | `passed` | 0.468 | - |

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
