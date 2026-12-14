# Phase 1 QA Fix Round 2 (`phase_01_05_fix_r2`)

## Issues Resolved

### 1. `[LOW] (P1-QA-R2-001)` & `[HIGH] (p1-r2-failed-test-2fb6ed83)` — Adversarial Partial / Dot-Only `BRAND_CONFIG` Mocks in `lib/api.ts` and `lib/seo.ts`
- **Root Cause:**
  1. `lib/api.ts` accessed `BRAND_CONFIG.assets.emblem` and `BRAND_CONFIG.assets.logo` directly at module evaluation time without optional chaining, causing a `TypeError` whenever a synthetic mock supplied `{ BRAND_CONFIG: { domain: "  ...  " } }` without `assets`.
  2. `getClientTenantBaseDomain()` (`lib/api.ts`) applied `.trim().toLowerCase().replace(/\.+$/, "")` *after* `BRAND_CONFIG?.domain || "gosmartclinic.com"`, so a dot-only/whitespace mock like `"  ...  "` normalized to `""` and turned `stagingDomain` into `"staging"` (causing `"clinic.staging"` to falsely match `"staging"` and no-window production fallback to return `""`). The same normalization order existed in `lib/seo.ts`.
  3. `getClientTenantBaseDomain()` returned bare `host` when `host` was empty after dot stripping.
- **Code Changes:**
  - Updated `DEFAULT_CLINIC_LOGO` and `DEFAULT_FULL_LOGO` in `lib/api.ts` to use `BRAND_CONFIG?.assets?.emblem || "/emblem-only.png"` and `BRAND_CONFIG?.assets?.logo || "/logo.png"`.
  - Updated `getClientTenantBaseDomain()` in `lib/api.ts` to strip trailing dots/whitespace *before* applying the `"gosmartclinic.com"` and `` `staging.${defaultDomain}` `` fallbacks, and guarded `if (host) return host;`.
  - Added `normalizeBrandDomain(raw)` in `lib/seo.ts` so `DEFAULT_DOMAIN`, `DEFAULT_SITE_URL`, and `getTenantBaseDomain()` also strip trailing dots/whitespace before applying `"gosmartclinic.com"`.
- **Testing & Verification:**
  - Re-ran the exact QA reproduction script (`node --input-type=module -e ...` with `BRAND_CONFIG: { domain: "  ...  " }` and no `assets`): passed, printing `dot-mock api prod: "clinic.staging"` and `dot-mock api prod no window: "gosmartclinic.com"`.
  - Added regression assertions in `scripts/test_subdomain_config_ssot.mjs` covering omitted `assets`, dot-only `BRAND_CONFIG.domain`/`stagingDomain` (`"  ...  "`), and trailing-dot `window.location.host` values (`APOLLO.CAREFLOWHEALTH.COM.`, `evilcareflowhealth.com.`).

## Verification Results
| Check / Suite | Method | Outcome |
|---|---|---|
| QA reproduction snippet (`node --input-type=module -e ...`) | `mock` / `unit` | PASS |
| `node scripts/test_subdomain_config_ssot.mjs` | `unit` / `mock` | PASS (4/4 checks) |
| `node scripts/test_subdomain_middleware.mjs` | `integration` | PASS (10/10 checks) |
| `node scripts/test_staff_tab_suite.mjs` | `integration` | PASS (12/12 checks) |
| `node scripts/test_issue97_staff_reset_phase4.mjs` | `integration` | PASS (16/16 checks) |
| `node scripts/test_api_fetch_resilience.mjs` | `integration` | PASS (13/13 checks) |
| `node scripts/test_cross_tab_session_sync.mjs` | `integration` | PASS (5/5 checks) |
| `node scripts/test_issue127_mobile_back_navigation.mjs` | `integration` | PASS |
| `node scripts/test_subdomain_auth_ui.mjs` | `integration` | PASS (6/6 checks) |
| `npx tsc --noEmit` | `unit` | PASS (0 errors) |
| `npm run lint` | `unit` | PASS (0 warnings/errors) |

---

## Run Telemetry & Verification (`p1_fix_r2`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `ca0095b6-a110-418d-a29e-38da95b5e405`
- **Status:** `success`
- **Duration:** `83.95s`
- **Tokens:** input=188454, output=57776, thinking=26735, cache_read=4337643

### Tool Call Timeline

1. `run_command` (0.55s) — `node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { throw new Error("unexpected import"); }) {
  const src ...`
2. `run_command` (0.60s) — `grep -rn "BRAND_CONFIG" lib/api.ts lib/seo.ts`
3. `edit_file` (1.22s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
4. `edit_file` (0.55s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/seo.ts`
5. `run_command` (1.04s) — `node --input-type=module -e '
import fs from "node:fs";
import ts from "typescript";
import assert from "node:assert/strict";

function loadTs(rel, req = () => { throw new Error("unexpected import"); }) {
  const src ...`
6. `read_file` (0.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
7. `edit_file` (0.44s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
8. `run_command` (10.85s) — `run_test() {
  local method="$1"; shift
  if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then
    python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method "$method" -- "$@"
  else
    "$@"
  fi
}
run_test unit node scripts/test_subdo...`
9. `write_file` (1.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_05_fix_r2.md`
10. `edit_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.584 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.453 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.903 | - |
| `node scripts/test_issue97_staff_reset_phase4.mjs` |  | `integration` | `passed` | 0.341 | - |
| `node scripts/test_api_fetch_resilience.mjs` |  | `integration` | `passed` | 0.657 | - |
| `node scripts/test_cross_tab_session_sync.mjs` |  | `integration` | `passed` | 0.422 | - |
| `node scripts/test_issue127_mobile_back_navigation.mjs` |  | `integration` | `passed` | 0.424 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `integration` | `passed` | 0.678 | - |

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
