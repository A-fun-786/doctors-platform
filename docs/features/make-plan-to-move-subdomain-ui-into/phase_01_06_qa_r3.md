# Phase 1 QA Report (Round 3): Brand & Domain Config SSOT Alignment

**Feature Slug:** `make-plan-to-move-subdomain-ui-into`  
**Phase:** Phase 1 — Brand & Domain Config SSOT Alignment (Re-verification after Fixer Round 2)  
**Baseline Diff Checked:** `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d` + untracked `scripts/test_subdomain_config_ssot.mjs`  
**Verdict:** **FAIL** (0 blockers, 0 criticals, 1 high regression in `npm test`, 0 mediums, 0 lows)

---

## 1. Prior Flagged Issues Verification

| ID | Prior Severity | Verification Status | Evidence |
|---|---|---|---|
| `P1-QA-R2-001` | `low` | **FIXED** | `lib/api.ts` (`getClientTenantBaseDomain`, lines 642–658) and `lib/seo.ts` (`normalizeBrandDomain`, lines 3–13) now normalize `BRAND_CONFIG?.domain` and `BRAND_CONFIG?.stagingDomain` *before* applying `\|\| "gosmartclinic.com"` / `\|\| \`staging.${defaultDomain}\``, and `if (host) return host;` avoids returning `""` on empty `window.location.host`. Verified via `scripts/test_subdomain_config_ssot.mjs` and adversarial probe with `{ domain: "  ...  " }`. |
| `p1-r2-failed-test-2fb6ed83` | `high` | **FIXED (with side-effect regression below)** | The exact `node --input-type=module -e` probe from Round 2 (including `BRAND_CONFIG: { domain: "  ...  " }` without `assets`) now passes because `lib/api.ts` lines 9–10 changed `DEFAULT_CLINIC_LOGO` and `DEFAULT_FULL_LOGO` to optional-chain `BRAND_CONFIG?.assets?.emblem \|\| "/emblem-only.png"` and `BRAND_CONFIG?.assets?.logo \|\| "/logo.png"`. However, this edit broke `scripts/tests/onboarding/test_onboarding_hardening.mjs` (see Section 3). |

---

## 2. Testing Methods & Executed Test Cases

| Test Case / Suite | Method | Purpose | Outcome |
|---|---|---|---|
| `p1-r2-failed-test-2fb6ed83` repro + empty-host probe (`node --input-type=module -e`) | `unit` | Re-run the exact Round 2 failing probe (omitted `assets` on `dotBrand`) plus `window.location.host = ""` check | PASS |
| `scripts/test_subdomain_config_ssot.mjs` (`4/4`) | `unit`, `mock` | Verify `BRAND_CONFIG`, `P1-QA-001`..`003`, `P1-QA-R2-001`, and zero-import loading | PASS (`4/4`) |
| `scripts/test_subdomain_config_ssot.mjs` (polluted env) | `unit` | Verify isolation against `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_BRAND_NAME`, `NODE_ENV=development` | PASS (`4/4`) |
| `scripts/test_staff_tab_suite.mjs` (polluted env) | `integration` | Verify `withProdDomainEnv` isolation against polluted env vars | PASS (`12/12`) |
| `npx tsc --noEmit` | `unit` | Full TypeScript compilation check | PASS (0 errors) |
| `npm run lint` | `unit` | ESLint / `next lint` check | PASS (0 warnings/errors) |
| `npm test` | `integration` | Full frontend regression suite | **FAIL** (exit code 1 in `test:onboarding` — `scripts/tests/onboarding/test_onboarding_hardening.mjs`, 20/21 passed, 1 failed) |
| Remaining `npm test` sub-suites (`test:dashboard` .. `test:subdomains`) | `integration` | Verify whether any other suite after `test:onboarding` regressed | PASS (`dashboard` 18/18, `settings`, `staff` 12/12, `issues`, `session-sync` 5/5, `api-resilience` 13/13, `public-isr`, `subdomains` 10/10 + 6/6) |

---

## 3. Findings by Severity

### High
1. **`lib/api.ts` optional chaining on `DEFAULT_CLINIC_LOGO` broke `scripts/tests/onboarding/test_onboarding_hardening.mjs` in `npm test`** (`high`)
   - **Files:** `lib/api.ts` (line 9), `scripts/tests/onboarding/test_onboarding_hardening.mjs` (line 139)
   - **Detail:** Changing `export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem;` to `export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG?.assets?.emblem || "/emblem-only.png";` caused `test:onboarding` in `npm test` to fail (`20/21`, exit code 1):
     `assert.ok(apiTs.includes("export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem"))`
   - **Suggested Fix:** Either (a) update `scripts/tests/onboarding/test_onboarding_hardening.mjs` line 139 to accept the hardened expression (e.g. `assert.match(apiTs, /export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG\??\.assets\??\.emblem/)`), or (b) restore `export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem;` and `export const DEFAULT_FULL_LOGO = BRAND_CONFIG.assets.logo;` in `lib/api.ts` while providing `assets` in `dotBrand` inside `scripts/test_subdomain_config_ssot.mjs` (matching `partialBrand` in the same file and `test_api_fetch_resilience.mjs`). Verify `npm test` exits 0 afterward.

---

## Run Telemetry & Verification (`p1_qa_r3`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `5a7973bf-8a32-4756-bb07-e0ca57b1aa5c`
- **Status:** `success`
- **Duration:** `80.43s`
- **Tokens:** input=157932, output=35159, thinking=15636, cache_read=2978792

### Tool Call Timeline

1. `run_command` (1.49s) — `git status --short && echo "---BRAND_CONFIG in lib/api.ts & lib/seo.ts---" && grep -n "BRAND_CONFIG" lib/api.ts lib/seo.ts`
2. `run_command` (1.36s) — `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d -- lib/api.ts lib/seo.ts`
3. `run_command` (1.48s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { ...`
4. `run_command` (2.09s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs`
5. `run_command` (2.30s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" NODE_ENV="development" python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scri...`
6. `run_command` (2.94s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" NODE_ENV="development" python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- no...`
7. `run_command` (2.78s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npx tsc --noEmit`
8. `run_command` (4.55s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run lint`
9. `run_command` (7.51s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test`
10. `run_command` (8.38s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- bash -c "npm run test:dashboard && npm run test:settings && npm run test:staff && npm run test:issues && npm run test:session-sync && npm run test:api-resi...`
11. `read_file` (8.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/tests/onboarding/test_onboarding_hardening.mjs`
12. `read_file` (0.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/tests/onboarding/test_onboarding_hardening.mjs`
13. `write_file` (0.54s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_06_qa_r3.md`
14. `run_command` (0.29s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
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

// 1. P1-QA-003: whitespace-only & padded NEXT_PUBLIC_BRAND_NAME
process.env.NEXT_PUBLIC_BRAND_NAME = "   ";
const brandWs = loadTs("config/brand.config.ts", () => ({ StethoscopeHeartPulseIcon: () => null }));
assert.equal(brandWs.PRIMARY_BRAND_NAME, "GoSmart Clinic");
assert.equal(brandWs.BRAND_CONFIG.name, "GoSmart Clinic");
assert.equal(brandWs.BRAND_CONFIG.domain, "gosmartclinic.com");

// 2. P1-QA-001: dot-boundary checks with trailing dots, staging, lookalikes, and partial/whitespace domain mocks
process.env.NEXT_PUBLIC_BRAND_NAME = "Acme";
delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
process.env.NODE_ENV = "production";
const brandAcme = loadTs("config/brand.config.ts", () => ({ StethoscopeHeartPulseIcon: () => null }));
const apiMod = loadTs("lib/api.ts", (id) => id === "./logger" ? { logger: { info(){}, warn(){}, error(){}, getSessionId: () => "s" } } : { BRAND_CONFIG: brandAcme.BRAND_CONFIG });
const staffMod = loadTs("lib/staffUtils.ts");

globalThis.window = { location: { host: "evilacme.com.", protocol: "https:" } };
assert.equal(apiMod.getClientTenantBaseDomain(), "evilacme.com");
assert.equal(staffMod.getStaffBaseDomain(), "acme.com");

globalThis.window = { location: { host: "localhost:3000.evil.com", protocol: "https:" } };
assert.equal(apiMod.getClientTenantBaseDomain(), "localhost:3000.evil.com");
assert.equal(staffMod.getStaffBaseDomain(), "acme.com");

globalThis.window = { location: { host: "APOLLO.ACME.COM.", protocol: "https:" } };
assert.equal(apiMod.getClientTenantBaseDomain(), "acme.com");
assert.equal(staffMod.getStaffBaseDomain(), "acme.com");

globalThis.window = { location: { host: "staging.acme.com.", protocol: "https:" } };
assert.equal(apiMod.getClientTenantBaseDomain(), "staging.acme.com");
assert.equal(staffMod.getStaffBaseDomain(), "staging.acme.com");

// 3. P1-QA-002: NODE_ENV="test" and unset parity across api, staffUtils, seo, tenant-edge
delete globalThis.window;
const seoMod = loadTs("lib/seo.ts", () => ({ BRAND_CONFIG: brandAcme.BRAND_CONFIG }));
const edgeMod = loadTs("lib/tenant-edge.ts");
for (const envVal of ["test", "development", undefined]) {
  if (envVal === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = envVal;
  assert.equal(apiMod.getClientTenantBaseDomain(), "localhost:3000");
  assert.equal(staffMod.getStaffBaseDomain(), "localhost:3000");
  assert.equal(seoMod.getTenantBaseDomain(), "localhost:3000");
  assert.equal(edgeMod.getConfiguredBaseDomain(), "localhost:3000");
}

// 4. Adversarial: whitespace-only / dot-only BRAND_CONFIG.domain in mock (including omitted assets!)
const apiDotMock = loadTs("lib/api.ts", (id) => id === "./logger" ? { logger: { info(){}, warn(){}, error(){}, getSessionId: () => "s" } } : { BRAND_CONFIG: { domain: "  ...  " } });
process.env.NODE_ENV = "production";
globalThis.window = { location: { host: "clinic.staging", protocol: "https:" } };
assert.equal(apiDotMock.getClientTenantBaseDomain(), "clinic.staging");
globalThis.window = { location: { host: "", protocol: "https:" } };
assert.equal(apiDotMock.getClientTenantBaseDomain(), "gosmartclinic.com");
delete globalThis.window;
assert.equal(apiDotMock.getClientTenantBaseDomain(), "gosmartclinic.com");
console.log("R2 REPRO + ADVERSARIAL PROBES PASSED");` |  | `unit` | `passed` | 0.503 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.555 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.567 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.893 | - |
| `npx tsc --noEmit` |  | `unit` | `passed` | 1.801 | - |
| `npm run lint` |  | `unit` | `passed` | 1.972 | - |
| `npm test` |  | `integration` | `failed` | 2.934 | - |
| `bash -c npm run test:dashboard && npm run test:settings && npm run test:staff && npm run test:issues && npm run test:session-sync && npm run test:api-resilience && npm run test:public-isr && npm run test:subdomains` |  | `integration` | `passed` | 7.313 | - |

### Git Diff Stat

```text
config/brand.config.ts                             |   8 +-
 .../make-plan-to-move-subdomain-ui-into_summary.md |   6 ++
 .../make-plan-to-move-subdomain-ui-into/testing.md | 106 +++++++++++++++++++++
 lib/api.ts                                         |  37 +++++--
 lib/seo.ts                                         |  25 +++--
 lib/staffReset.ts                                  |  14 ++-
 lib/staffUtils.ts                                  |  37 +++++--
 lib/tenant-edge.ts                                 |  14 ++-
 scripts/test_staff_tab_suite.mjs                   |  48 +++++++---
 scripts/test_subdomain_middleware.mjs              |  37 +++++++
 10 files changed, 284 insertions(+), 48 deletions(-)
```
