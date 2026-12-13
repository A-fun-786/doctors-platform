# Phase 1 QA Fix Round 1 (`phase_01_03_fix_r1`)

## Issues Resolved

### 1. `[MEDIUM] (P1-QA-001)` Dot-Boundary Host Matching in `lib/api.ts` and `lib/staffUtils.ts`
- **Root Cause:** `getClientTenantBaseDomain()` (`lib/api.ts`) and `getStaffBaseDomain()` (`lib/staffUtils.ts`) used `host.includes("localhost:3000")` and `host.endsWith(stagingDomain)` / `host.endsWith(defaultDomain)` without checking a dot boundary. Hosts such as `evilacme.com`, `evilstaging.acme.com`, or `localhost:3000.evil.com` could falsely match `acme.com`, `staging.acme.com`, or `localhost:3000`.
- **Code Changes:**
  - Added `matchesHostDomain(host, domain)` (`host === domain || host.endsWith("." + domain)`) and normalized trailing dots on `window.location.host` in both `lib/api.ts` (`getClientTenantBaseDomain`) and `lib/staffUtils.ts` (`getStaffBaseDomain`).
  - Replaced `host.includes("localhost:3000")` and bare `host.endsWith(...)` checks with `matchesHostDomain(...)`.
- **Testing & Verification:**
  - Added regression assertions in `scripts/test_subdomain_config_ssot.mjs` (`unit` / `mock`) verifying `apollo.localhost:3000` matches `localhost:3000`, while `evilcareflowhealth.com`, `localhost:3000.evil.com`, and `evilstaging.careflowhealth.com` / `evilstaging.careflowclinic.com` do not falsely match `careflowhealth.com` / `staging.*` / `localhost:3000`.

### 2. `[LOW] (P1-QA-002)` `NODE_ENV` Fallback Symmetry in `lib/staffUtils.ts`
- **Root Cause:** `lib/api.ts`, `lib/seo.ts`, and `lib/tenant-edge.ts` returned `defaultDomain` only when `NODE_ENV === "production"` (defaulting to `"localhost:3000"` in `"development"` and `"test"`), whereas `lib/staffUtils.ts` checked `NODE_ENV === "development" ? "localhost:3000" : defaultDomain`, causing divergence under `NODE_ENV="test"`.
- **Code Changes:**
  - Updated `getStaffBaseDomain()` in `lib/staffUtils.ts` to `process.env.NODE_ENV === "production" ? defaultDomain : "localhost:3000"`.
  - Updated `scripts/test_staff_tab_suite.mjs` to wrap its two production-domain `derivePreviewUsername` checks in `withProdDomainEnv(...)` (isolating `NODE_ENV = "production"` and clearing `NEXT_PUBLIC_TENANT_BASE_DOMAIN` / `NEXT_PUBLIC_BRAND_NAME` in `try ... finally`) so the suite no longer depends on implicit host env state.
- **Testing & Verification:**
  - Added cross-module `NODE_ENV="test"` parity assertions across `lib/seo.ts`, `lib/tenant-edge.ts`, `lib/api.ts`, and `lib/staffUtils.ts` in `scripts/test_subdomain_config_ssot.mjs` (`unit`), and verified `scripts/test_staff_tab_suite.mjs` (`integration`) passes (12/12).

### 3. `[LOW] (P1-QA-003)` Whitespace Trimming on `PRIMARY_BRAND_NAME` in `config/brand.config.ts`
- **Root Cause:** `PRIMARY_BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME || "GoSmart Clinic"` left `BRAND_CONFIG.name` and `BRAND_CONFIG.poweredBy` with raw whitespace (e.g., `"   "`) when `NEXT_PUBLIC_BRAND_NAME` was whitespace-only.
- **Code Changes:**
  - Updated `PRIMARY_BRAND_NAME` in `config/brand.config.ts` to `(process.env.NEXT_PUBLIC_BRAND_NAME || "").trim() || "GoSmart Clinic"`.
  - Aligned `getDefaultBrandDomain()` in `lib/staffUtils.ts` with `(process.env.NEXT_PUBLIC_BRAND_NAME || "").trim() || "GoSmart Clinic"`.
- **Testing & Verification:**
  - Added regression assertions in `scripts/test_subdomain_config_ssot.mjs` (`unit`) checking `NEXT_PUBLIC_BRAND_NAME="   "` resolves `PRIMARY_BRAND_NAME` / `BRAND_CONFIG.name` to `"GoSmart Clinic"` and `NEXT_PUBLIC_BRAND_NAME="  Acme Health & Care!  "` trims to `"Acme Health & Care!"`.

## Verification Results
| Check / Suite | Method | Outcome |
|---|---|---|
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

## Run Telemetry & Verification (`p1_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `ca0095b6-a110-418d-a29e-38da95b5e405`
- **Status:** `success`
- **Duration:** `128.06s`
- **Tokens:** input=159824, output=48401, thinking=24347, cache_read=3058666

### Tool Call Timeline

1. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
2. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffUtils.ts`
3. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/components/dashboard/StaffTab.tsx`
4. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/components/dashboard/PortalLoginAccessCard.tsx`
5. `read_file` (0.69s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/components/dashboard/PortalLoginAccessCard.tsx`
6. `read_file` (0.23s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
7. `run_command` (0.47s) — `grep -rn "NODE_ENV" lib/ scripts/ config/ app/ components/`
8. `edit_file` (3.49s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/config/brand.config.ts`
9. `edit_file` (2.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/api.ts`
10. `edit_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/lib/staffUtils.ts`
11. `read_file` (0.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
12. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
13. `read_file` (0.13s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
14. `edit_file` (6.12s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_staff_tab_suite.mjs`
15. `edit_file` (1.70s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
16. `edit_file` (1.40s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
17. `run_command` (4.86s) — `run_test() {
  local method="$1"; shift
  if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then
    python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method "$method" -- "$@"
  else
    "$@"
  fi
}
run_test unit node scripts/test_subdo...`
18. `run_command` (7.22s) — `npx tsc --noEmit && npm run lint`
19. `write_file` (4.21s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_01_03_fix_r1.md`
20. `edit_file` (0.60s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.579 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.452 | - |
| `node scripts/test_staff_tab_suite.mjs` |  | `integration` | `passed` | 0.924 | - |
| `node scripts/test_issue97_staff_reset_phase4.mjs` |  | `integration` | `passed` | 0.334 | - |
| `node scripts/test_api_fetch_resilience.mjs` |  | `integration` | `passed` | 0.662 | - |
| `node scripts/test_cross_tab_session_sync.mjs` |  | `integration` | `passed` | 0.437 | - |
| `node scripts/test_issue127_mobile_back_navigation.mjs` |  | `integration` | `passed` | 0.437 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `integration` | `passed` | 0.687 | - |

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
