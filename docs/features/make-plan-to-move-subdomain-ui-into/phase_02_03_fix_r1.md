# Phase 2 Fix Log (Round 1): Subdomain Route Pages & Auth/Lifecycle Views -> `BRAND_CONFIG` & `HOSPITAL_THEME_COLORS`

## Issues Addressed

### 1. `[HIGH]` `PRE-PHASE2-HIGH-01` & `p2-r1-failed-test-4ec69218`: `npm test` failing on `test:onboarding` (`DEFAULT_CLINIC_LOGO` assertion)
- **Root Cause:** During Phase 1, `lib/api.ts:9` was hardened from `export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem;` to `export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG?.assets?.emblem || "/emblem-only.png";` so partial/adversarial `BRAND_CONFIG` mocks omitting `assets` would not throw at module load. However, `scripts/tests/onboarding/test_onboarding_hardening.mjs:139` still asserted the exact substring `"export const DEFAULT_CLINIC_LOGO = BRAND_CONFIG.assets.emblem"`, causing `npm run test:onboarding` (20/21) and `npm test` to exit 1.
- **Fix:** Updated `scripts/tests/onboarding/test_onboarding_hardening.mjs:138-143` to validate the export with `assert.match(apiTs, /export const DEFAULT_CLINIC_LOGO\s*=\s*BRAND_CONFIG\??\.assets\??\.emblem\b/)`, preserving both the onboarding contract (that `DEFAULT_CLINIC_LOGO` defaults to `BRAND_CONFIG`'s `emblem`) and Phase 1's null-safe optional-chaining guard in `lib/api.ts`.
- **Testing Method:** `unit` (`node scripts/tests/onboarding/test_onboarding_hardening.mjs`) & `integration` (`npm test`).

### 2. `[LOW]` `P2-QA-LOW-01`: `HandoffRedeemView` error branch and `SuspendedDashboardView` suspended-card branch not rendered via `renderToStaticMarkup`
- **Root Cause:** In `scripts/test_subdomain_auth_ui.mjs`, `HandoffRedeemView` defaults to `status === "loading"` and `SuspendedDashboardView` defaults to `checking === true` on initial render, so `renderToStaticMarkup` with unmodified `React.useState` only rendered the loading/checking markup and checked the error/suspended JSX branches via source-string assertions.
- **Fix:** Added dedicated `loadComponent` invocations in `scripts/test_subdomain_auth_ui.mjs` with a mocked `react` `useState` hook (`() => ["error", () => {}]` for `HandoffRedeemView`; `() => [false, () => {}]` for `SuspendedDashboardView`) and rendered them via `renderToStaticMarkup`:
  - `HandoffRedeemView` (`mode="tenant"`, `status="error"`): asserts `"Return to Insights"`, `"Log in here"`, `"Powered by TestMed Clinic"`, `"bg-brand-600"`, `"bg-hospital-surface"`, and zero `emerald-`/`teal-`/`cyan-`/`GoSmartClinic`.
  - `HandoffRedeemView` (`mode="owner_portal"`, `status="error"`): asserts `"Log in to TestMed Clinic"`, `"Powered by TestMed Clinic"`, `"bg-brand-600"`, `"text-brand-600"`, and zero `emerald-`/`teal-`/`cyan-`/`GoSmartClinic`.
  - `SuspendedDashboardView` (`checking=false`): asserts `"Apollo Care"`, `"Service not available"`, `"Clinic Owner? Manage account on TestMed Clinic"`, `"bg-hospital-surface"`, `"text-brand-700"`, and zero `emerald-`/`teal-`/`cyan-`/`GoSmartClinic`.
- **Testing Method:** `mock` (`node scripts/test_subdomain_auth_ui.mjs`).

## Files Modified
- `scripts/tests/onboarding/test_onboarding_hardening.mjs`
- `scripts/test_subdomain_auth_ui.mjs`
- `docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`

## Verification Results

| Check / Suite | Method | Result | Scope |
|---|---|---|---|
| `node scripts/test_subdomain_auth_ui.mjs` | `mock` | **PASS (7/7)** | `SubdomainLoginForm`, `HandoffRedeemView` (loading + error both modes), `SuspendedDashboardView` (checking + suspended card), 7 App Router pages, `EmailAuthForm`, `StaffResetPasswordForm` |
| `node scripts/tests/onboarding/test_onboarding_hardening.mjs` | `unit` | **PASS (21/21)** | All 6 onboarding hardening suites including `DEFAULT_CLINIC_LOGO` |
| `node scripts/test_subdomain_config_ssot.mjs` | `unit` | **PASS (4/4)** | Phase 1 Brand & Domain SSOT checks |
| `npm test` | `integration` | **PASS (exit 0)** | Full frontend test suite (`test:calendar:all`, `test:onboarding`, `test:dashboard`, `test:settings`, `test:staff`, `test:issues`, `test:session-sync`, `test:api-resilience`, `test:public-isr`, `test:subdomains`) |
| `npx tsc --noEmit` | `unit` | **PASS (exit 0)** | Full TypeScript typecheck |
| `npm run lint` | `unit` | **PASS (exit 0)** | ESLint with 0 warnings/errors |

---

## Run Telemetry & Verification (`p2_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `f18024eb-d040-42ae-92e9-72e0466da41b`
- **Status:** `success`
- **Duration:** `92.99s`
- **Tokens:** input=155276, output=38355, thinking=11112, cache_read=2532339

### Tool Call Timeline

1. `run_command` (1.00s) — `wc -l scripts/test_subdomain_config_ssot.mjs package.json && grep -n "DEFAULT_CLINIC_LOGO\|emblem" scripts/test_*.mjs scripts/tests/onboarding/test_onboarding_hardening.mjs`
2. `read_file` (0.90s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/package.json`
3. `read_file` (0.70s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_config_ssot.mjs`
4. `read_file` (0.86s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/tests/onboarding/test_onboarding_hardening.mjs`
5. `read_file` (0.76s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/tests/onboarding/test_onboarding_hardening.mjs`
6. `update_steps` (0.42s) — ``
7. `run_command` (1.02s) — `npm run test:onboarding || true`
8. `read_file` (0.91s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_auth_ui.mjs`
9. `update_steps` (5.62s) — ``
10. `edit_file` (5.08s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/tests/onboarding/test_onboarding_hardening.mjs`
11. `edit_file` (0.45s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/scripts/test_subdomain_auth_ui.mjs`
12. `update_steps` (1.06s) — ``
13. `run_command` (19.03s) — `run_test() {
  local method="$1"; shift
  if [ -n "${AGY_OBSERVABLE_TEST_SCRIPT:-}" ]; then
    python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method "$method" -- "$@"
  else
    "$@"
  fi
}
run_test mock node scripts/test_s...`
14. `read_file` (0.43s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`
15. `write_file` (2.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/phase_02_03_fix_r1.md`
16. `edit_file` (0.84s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/make-plan-to-move-subdomain-ui-into/docs/features/make-plan-to-move-subdomain-ui-into/make-plan-to-move-subdomain-ui-into_summary.md`
17. `update_steps` (0.77s) — ``
18. `run_command` (0.11s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_auth_ui.mjs` |  | `mock` | `passed` | 0.996 | - |
| `node scripts/tests/onboarding/test_onboarding_hardening.mjs` |  | `unit` | `passed` | 0.332 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 0.557 | - |
| `npm test` |  | `integration` | `passed` | 9.83 | - |

### Git Diff Stat

```text
app/apex-dashboard-not-found/page.tsx              |   7 +-
 app/onboarding/page.tsx                            |   4 +-
 app/tenant-not-found/page.tsx                      |   7 +-
 app/tenant-site/[slug]/login/page.tsx              |   2 +-
 .../[slug]/staff/reset-password/page.tsx           |   2 +-
 app/tenant-site/[slug]/suspended-staff/page.tsx    |   7 +-
 app/tenant-site/[slug]/unavailable/page.tsx        |   6 +-
 components/auth/EmailAuthForm.tsx                  |   2 +-
 components/auth/HandoffRedeemView.tsx              |  19 +--
 components/auth/StaffResetPasswordForm.tsx         |   4 +-
 components/auth/SubdomainLoginForm.tsx             |  41 ++---
 components/auth/SuspendedDashboardView.tsx         |  11 +-
 .../make-plan-to-move-subdomain-ui-into_summary.md |   6 +
 .../make-plan-to-move-subdomain-ui-into/testing.md |  24 +++
 scripts/test_subdomain_auth_ui.mjs                 | 169 ++++++++++++++++++++-
 .../tests/onboarding/test_onboarding_hardening.mjs |   5 +-
 16 files changed, 255 insertions(+), 61 deletions(-)
```
