# Phase 1 QA Report (Round 2): Brand & Domain Config SSOT Alignment

**Feature Slug:** `make-plan-to-move-subdomain-ui-into`  
**Phase:** Phase 1 — Brand & Domain Config SSOT Alignment (Re-verification after Fixer Round 1)  
**Baseline Diff Checked:** `git diff 3c4564ed97430294e47f82a7dd998f55b93c762d` + untracked `scripts/test_subdomain_config_ssot.mjs`  
**Verdict:** **PASS** (0 blockers, 0 criticals, 0 highs, 0 mediums, 1 low defensive hardening note)

---

## 1. Prior Flagged Issues Verification

| ID | Prior Severity | Verification Status | Evidence |
|---|---|---|---|
| `P1-QA-001` | `medium` | **FIXED** | `lib/api.ts` and `lib/staffUtils.ts` now enforce `matchesHostDomain(host, domain)` (`host === domain \|\| host.endsWith('.' + domain)`) and strip trailing dots from `host`, `defaultDomain`, and `stagingDomain`. Verified in `scripts/test_subdomain_config_ssot.mjs` and adversarial probes: `evilacme.com.`, `localhost:3000.evil.com`, `evilstaging.careflowhealth.com`, `APOLLO.ACME.COM.`, and `staging.acme.com.` all classify accurately. |
| `P1-QA-002` | `low` | **FIXED** | `lib/staffUtils.ts` (`getStaffBaseDomain`) now uses `process.env.NODE_ENV === "production" ? defaultDomain : "localhost:3000"`, matching `lib/api.ts`, `lib/seo.ts`, and `lib/tenant-edge.ts` under `NODE_ENV="test"`, `"development"`, `"production"`, and `undefined`. `scripts/test_staff_tab_suite.mjs` wraps its `derivePreviewUsername` checks in `withProdDomainEnv(...)`, passing cleanly even with `NODE_ENV=development` and polluted domain env vars in the shell. |
| `P1-QA-003` | `low` | **FIXED** | `config/brand.config.ts` (`PRIMARY_BRAND_NAME`) and `lib/staffUtils.ts` (`getDefaultBrandDomain`) now trim `NEXT_PUBLIC_BRAND_NAME` before falling back to `"GoSmart Clinic"`. Verified via `scripts/test_subdomain_config_ssot.mjs` and probes with `"   "` and `"  Acme Health & Care!  "`. |

---

## 2. Testing Methods & Executed Test Cases

| Test Case / Suite | Method | Purpose | Outcome |
|---|---|---|---|
| `scripts/test_subdomain_config_ssot.mjs` (`4/4`) | `unit`, `mock` | Verify updated `BRAND_CONFIG`, `P1-QA-001` dot-boundary checks, `P1-QA-002` `NODE_ENV="test"` parity, `P1-QA-003` whitespace trimming, and zero-import loading | PASS (`4/4`) |
| `scripts/test_subdomain_config_ssot.mjs` (polluted env) | `unit` | Verify isolation when `TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_TENANT_BASE_DOMAIN`, `NEXT_PUBLIC_BRAND_NAME`, and `NODE_ENV=development` are preset | PASS (`4/4`) |
| `scripts/test_staff_tab_suite.mjs` (polluted env) | `integration` | Verify `withProdDomainEnv` isolates `derivePreviewUsername` tests from polluted env vars | PASS (`12/12`) |
| `scripts/test_subdomain_middleware.mjs` (`10/10`) | `integration` | Verify Edge host classification, proxy headers, redirects, caching, and isolated-env precedence | PASS (`10/10`) |
| Adversarial Fixer Delta Probes (`node --input-type=module -e`) | `unit` | Probe `evilacme.com.`, `localhost:3000.evil.com`, `APOLLO.ACME.COM.`, `staging.acme.com.`, `NODE_ENV` = `"test"` / `"development"` / `undefined`, `NEXT_PUBLIC_BRAND_NAME="   "`, and dot-only `BRAND_CONFIG.domain` mock (`"  ...  "`) | PASS (behavior verified; 1 low mock-sanitization edge case noted) |
| `npx tsc --noEmit` | `unit` | Full TypeScript compilation check after Fixer edits | PASS (0 errors) |
| `npm run lint` | `unit` | ESLint / `next lint` check after Fixer edits | PASS (0 warnings/errors) |
| `npm test` | `integration` | Full frontend regression suite across all sub-suites (`calendar:all`, `onboarding`, `dashboard`, `settings`, `staff`, `issues`, `session-sync`, `api-resilience`, `public-isr`, `subdomains`) | PASS |

---

## 3. Adversarial Audit Findings (Round 2)

### Low
1. **`lib/api.ts` trailing-dot normalization occurs after fallback for `BRAND_CONFIG.domain`** (`low`)
   - **File:** `lib/api.ts` (`getClientTenantBaseDomain`, lines 642–649)
   - **Detail:** `const defaultDomain = (BRAND_CONFIG?.domain || "gosmartclinic.com").trim().toLowerCase().replace(/\.+$/, "");` applies `.trim()` and trailing-dot stripping *after* the `|| "gosmartclinic.com"` fallback. Probed with a synthetic mock `{ domain: "  ...  " }`: `defaultDomain` collapses to `""`, `stagingDomain` becomes `"staging"`, and `getClientTenantBaseDomain()` returns `""` (when `window` is undefined in production) or `"staging"` (for `"clinic.staging"`). Real `BRAND_CONFIG.domain` is always `${brandSlug}.com` and partial mocks omit `domain` altogether, so production impact is negligible; adding `|| "gosmartclinic.com"` after `.replace(/\.+$/, "")` would harden synthetic mocks too.
   - **Suggested Fix:** Append `|| "gosmartclinic.com"` after `.replace(/\.+$/, "")` on `defaultDomain` (and `|| \`staging.${defaultDomain}\`` on `stagingDomain`).

---

## Run Telemetry & Verification (`p1_qa_r2`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `5a7973bf-8a32-4756-bb07-e0ca57b1aa5c`
- **Status:** `success`
- **Duration:** `87.26s`
- **Tokens:** input=134204, output=28433, thinking=13637, cache_read=1939865

### Tool Call Timeline

1. `run_command` (0.52s) — `git status --short && echo "---DIFF---" && git diff 3c4564ed97430294e47f82a7dd998f55b93c762d -- config/brand.config.ts lib/api.ts lib/seo.ts lib/staffReset.ts lib/staffUtils.ts lib/tenant-edge.ts scripts/test_staff_ta...`
2. `read_file` (0.29s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
3. `read_file` (0.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
4. `run_command` (1.75s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs`
5. `run_command` (1.97s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" NODE_ENV="development" python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scri...`
6. `run_command` (2.70s) — `TENANT_BASE_DOMAIN="polluted-env.test" NEXT_PUBLIC_TENANT_BASE_DOMAIN="polluted-pub.test" NEXT_PUBLIC_BRAND_NAME="Polluted Brand" NODE_ENV="development" python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- no...`
7. `run_command` (3.05s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs`
8. `run_command` (0.86s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { ...`
9. `run_command` (2.82s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npx tsc --noEmit`
10. `run_command` (5.21s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run lint`
11. `run_command` (1.15s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { ...`
12. `run_command` (11.18s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test`
13. `write_file` (0.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_04_qa_r2.md`
14. `run_command` (0.49s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.56 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.531 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.924 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.438 | - |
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

// 4. Adversarial: whitespace-only / dot-only BRAND_CONFIG.domain in mock
const apiDotMock = loadTs("lib/api.ts", (id) => id === "./logger" ? { logger: { info(){}, warn(){}, error(){}, getSessionId: () => "s" } } : { BRAND_CONFIG: { domain: "  ...  " } });
process.env.NODE_ENV = "production";
globalThis.window = { location: { host: "clinic.staging", protocol: "https:" } };
console.log("dot-mock api prod:", JSON.stringify(apiDotMock.getClientTenantBaseDomain()));
delete globalThis.window;
console.log("dot-mock api prod no window:", JSON.stringify(apiDotMock.getClientTenantBaseDomain()));` |  | `unit` | `failed` | 0.473 | - |
| `npx tsc --noEmit` |  | `unit` | `passed` | 1.902 | - |
| `npm run lint` |  | `unit` | `passed` | 2.34 | - |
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

// 2. P1-QA-001: dot-boundary checks with trailing dots, staging, lookalikes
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

// 3. P1-QA-002: NODE_ENV="test", "development", and unset parity across api, staffUtils, seo, tenant-edge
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

// 4. Adversarial: dot-only BRAND_CONFIG.domain in mock
const apiDotMock = loadTs("lib/api.ts", (id) => id === "./logger"
  ? { logger: { info(){}, warn(){}, error(){}, getSessionId: () => "s" } }
  : { BRAND_CONFIG: { domain: "  ...  ", assets: { emblem: "/e.png", logo: "/l.png" }, storage: { authTokenKey: "a", legacyAuthTokenKey: "b" } } });
process.env.NODE_ENV = "production";
globalThis.window = { location: { host: "clinic.staging", protocol: "https:" } };
console.log("dot-mock api prod:", JSON.stringify(apiDotMock.getClientTenantBaseDomain()));
delete globalThis.window;
console.log("dot-mock api prod no window:", JSON.stringify(apiDotMock.getClientTenantBaseDomain()));
console.log("ALL PROBES PASSED");` |  | `unit` | `passed` | 0.506 | - |
| `npm test` |  | `integration` | `passed` | 9.977 | - |

### Git Diff Stat

```text
config/brand.config.ts                             |  8 +++-
 .../make-plan-to-move-subdomain-ui-into_summary.md |  6 +++
 .../make-plan-to-move-subdomain-ui-into/testing.md | 25 +++++++++++
 lib/api.ts                                         | 29 +++++++++----
 lib/seo.ts                                         | 20 +++++----
 lib/staffReset.ts                                  | 14 ++++++-
 lib/staffUtils.ts                                  | 37 +++++++++++++----
 lib/tenant-edge.ts                                 | 14 +++++--
 scripts/test_staff_tab_suite.mjs                   | 48 +++++++++++++++-------
 scripts/test_subdomain_middleware.mjs              | 37 +++++++++++++++++
 10 files changed, 193 insertions(+), 45 deletions(-)
```
