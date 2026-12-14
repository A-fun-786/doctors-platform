# Phase 1: Implement Brand Contact SSOT, Edge Routing, Slug Reservation & SEO

## Execution Plan
1. **Brand Contact SSOT (`config/brand.config.ts`)**: Add `BRAND_CONFIG.contact` (`supportEmail`, `privacyEmail`) sourced from optional trimmed `NEXT_PUBLIC_SUPPORT_EMAIL` and `NEXT_PUBLIC_PRIVACY_EMAIL` env vars with fallback to `support@${brandSlug}.com` and `privacy@${brandSlug}.com`.
2. **Edge Middleware Routing (`lib/tenant-edge.ts`)**:
   - Add `"/privacy"` and `"/terms"` to `APEX_KNOWN_PATHS` so apex requests (including trailing/duplicate slashes and query parameters) resolve via `{ action: "next" }` without issuing legacy-slug tenant-resolve calls.
   - In clinic subdomain routing (`classification.kind === "subdomain"`), redirect `/privacy` and `/terms` with HTTP `307` to `${apexOrigin}${pathname}${search}` across both `suspended` and active workspace branches while preserving fail-closed `404` for unknown subdomains and `301` redirect chaining for `host_type === "redirect"`.
3. **Backend Slug Reservation (`backend/app/core/slugs.py`)**: Add `"privacy"`, `"terms"`, and `"legal"` to `RESERVED_SLUGS` so clinic onboarding/renames cannot claim those subdomains and case-variant apex requests never resolve to a tenant.
4. **SEO Sitemap (`app/sitemap.ts`)**: Add `${siteUrl}/privacy` and `${siteUrl}/terms` (`changeFrequency: "yearly"`, `priority: 0.3`) to apex sitemap entries while keeping subdomain and staging sitemaps unchanged.
5. **Automated Tests & Verification**: Extend `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_subdomain_middleware.mjs`, and `backend/tests/test_slug_lifecycle.py`; run `pytest`, observable JS test suites, `npx tsc --noEmit`, and `npm run lint`.

## Files Created / Modified & Key Design Decisions
- **`config/brand.config.ts`** (Modified): Added `contact: { supportEmail, privacyEmail }` inside `BRAND_CONFIG`. Both env vars are trimmed before fallback so whitespace-only values (`"   "`) fall back cleanly to `support@${brandSlug}.com` and `privacy@${brandSlug}.com`. All existing `BRAND_CONFIG` keys remain intact.
- **`lib/tenant-edge.ts`** (Modified):
  - Added `"/privacy"` and `"/terms"` to `APEX_KNOWN_PATHS`. Because `normalizeEdgePathname` collapses trailing/duplicate slashes before the `APEX_KNOWN_PATHS.has(pathname)` check, `/privacy/`, `//terms/`, and `/terms?src=oauth` all pass through as `{ action: "next" }` with zero calls to `/api/v1/internal/tenant-resolve`.
  - Placed a single shared `pathname === "/privacy" || pathname === "/terms"` `307` redirect check (`${apexOrigin}${pathname}${search}`) after `resolved.found` and `host_type === "redirect"` handling and immediately before `resolved.status === "suspended"` so both active and suspended subdomains redirect identically without duplicating logic. Kept `lib/tenant-edge.ts` zero-import.
- **`backend/app/core/slugs.py`** (Modified): Added `"privacy"`, `"terms"`, and `"legal"` to `RESERVED_SLUGS`. `validate_slug_format` normalizes input to lowercase before checking `RESERVED_SLUGS`, blocking `"Privacy"`, `"TERMS"`, and `"legal"`.
- **`app/sitemap.ts`** (Modified): Added `${siteUrl}/privacy` and `${siteUrl}/terms` (`changeFrequency: "yearly"`, `priority: 0.3`) exclusively to the apex return list; subdomain (`[{ url: "${clinicUrl}/" }]`) and staging (`[]`) outputs remain unchanged.
- **`scripts/test_subdomain_config_ssot.mjs`** (Modified): Added `NEXT_PUBLIC_SUPPORT_EMAIL` and `NEXT_PUBLIC_PRIVACY_EMAIL` to `withIsolatedEnv` isolation keys and added `test_brand_config_derives_contact_emails`.
- **`scripts/test_subdomain_middleware.mjs`** (Modified): Added `test_apex_privacy_and_terms_bypass_legacy_slug_resolution`, `test_subdomain_privacy_and_terms_redirect_to_apex`, and `test_sitemap_includes_privacy_and_terms_on_apex_only` with `try ... finally` env isolation.
- **`backend/tests/test_slug_lifecycle.py`** (Modified): Added `test_backend_slug_validation_rejects_privacy_terms_legal`.

## Test Execution Log
| Test Case / Suite | Command | Method | Outcome |
|---|---|---|---|
| `test_backend_slug_validation_rejects_privacy_terms_legal` (+6 existing slug lifecycle tests) | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py` | `unit` | **PASS** (7 passed in 2.29s) |
| `test_brand_config_derives_contact_emails` (+8 existing config SSOT checks) | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs` | `unit` | **PASS** (9/9 checks passed) |
| `test_apex_privacy_and_terms_bypass_legacy_slug_resolution`, `test_subdomain_privacy_and_terms_redirect_to_apex`, `test_sitemap_includes_privacy_and_terms_on_apex_only` (+10 existing middleware/SEO checks) | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs` | `integration` / `mock` | **PASS** (13/13 checks passed) |
| Subdomain Auth UI & Build Guard Suite | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_auth_ui.mjs` | `unit` | **PASS** (8/8 checks passed) |
| TypeScript Typecheck & ESLint | `npx tsc --noEmit && npm run lint` | `unit` | **PASS** (0 type errors, 0 ESLint warnings/errors) |

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `0be28e30-85a0-4771-ba81-62175b09b2ef`
- **Status:** `error`
- **Duration:** `19.45s`
- **Tokens:** input=0, output=0, thinking=0, cache_read=0
- **Error:** `Your AI credits balance is too low to continue.`

### Tool Call Timeline

_No tool calls recorded._

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `508b4956-0567-4b5d-b365-73bf7fb5d020`
- **Status:** `error`
- **Duration:** `14.79s`
- **Tokens:** input=0, output=0, thinking=0, cache_read=0
- **Error:** `Your AI credits balance is too low to continue.`

### Tool Call Timeline

_No tool calls recorded._

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `fb32d356-597c-4666-b3cf-3d9264940bd2`
- **Status:** `error`
- **Duration:** `66.24s`
- **Tokens:** input=0, output=0, thinking=0, cache_read=0
- **Error:** `Your AI credits balance is too low to continue.`

### Tool Call Timeline

_No tool calls recorded._

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `n/a`
- **Status:** `auth_required`
- **Duration:** `1.62s`
- **Tokens:** input=0, output=0, thinking=0, cache_read=0
- **Error:** `Or, paste the authorization code here and press Enter:`

### Tool Call Timeline

_No tool calls recorded._

### Test Execution Table

_No test runner events recorded._

### Git Diff Stat

```text
(no changes)
```

---

## Run Telemetry & Verification (`p1_implement`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `e79adec1-c5ce-4649-815a-d8097211a757`
- **Status:** `success`
- **Duration:** `196.25s`
- **Tokens:** input=114488, output=17256, thinking=7275, cache_read=1462014

### Tool Call Timeline

1. `run_command` (1.34s) — `wc -l docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md docs/features/p0-4-missing-privacy-polic...`
2. `read_file` (1.00s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`
3. `read_file` (0.76s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
4. `read_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/issues.md`
5. `run_command` (0.63s) — `wc -l config/brand.config.ts lib/tenant-edge.ts backend/app/core/slugs.py app/sitemap.ts scripts/test_subdomain_middleware.mjs scripts/test_subdomain_config_ssot.mjs backend/tests/test_slug_lifecycle.py`
6. `read_file` (0.74s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/config/brand.config.ts`
7. `read_file` (0.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/sitemap.ts`
8. `run_command` (0.35s) — `rg -n "APEX_KNOWN_PATHS|forgot-password|suspended|legacyMatch|evaluateEdgeRequest" lib/tenant-edge.ts && echo "---" && rg -n "RESERVED_SLUGS|validate_slug_format" backend/app/core/slugs.py`
9. `run_command` (1.37s) — `grep -nE "APEX_KNOWN_PATHS|forgot-password|suspended|legacyMatch|evaluateEdgeRequest|normalizeEdgePathname" lib/tenant-edge.ts && echo "---" && grep -nE "RESERVED_SLUGS|validate_slug_format" backend/app/core/slugs.py`
10. `read_file` (1.12s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
11. `read_file` (0.94s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
12. `read_file` (0.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/app/core/slugs.py`
13. `read_file` (0.56s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/app/core/slugs.py`
14. `run_command` (0.20s) — `grep -nE "forgot-password|APEX|redirect|suspended|sitemap" scripts/test_subdomain_middleware.mjs && echo "---" && grep -nE "BRAND_CONFIG|contact|email|test_brand_config" scripts/test_subdomain_config_ssot.mjs && echo ...`
15. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs`
16. `read_file` (0.77s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
17. `read_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/tests/test_slug_lifecycle.py`
18. `read_file` (0.97s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
19. `read_file` (0.80s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
20. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs`
21. `run_command` (0.34s) — `grep -nE "SUBDOMAIN_BRAND_SCOPED_FILES|SUBDOMAIN_PALETTE_STRICT_FILES|HARDCODED_" scripts/test_subdomain_config_ssot.mjs`
22. `run_command` (0.48s) — `grep -rnE "RESERVED_SLUGS|APEX_KNOWN_PATHS|sitemap" app/ lib/ backend/ scripts/ components/ config/`
23. `run_command` (0.46s) — `grep -rnE "SUPPORT_EMAIL|PRIVACY_EMAIL|support@|privacy@" app/ lib/ backend/ scripts/ components/ config/ || true`
24. `read_file` (0.77s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/package.json`
25. `read_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/next.config.mjs`
26. `read_file` (0.62s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
27. `read_file` (0.22s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
28. `read_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/app/core/slugs.py`
29. `run_command` (0.60s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py && npm run test:subdomains`
30. `run_command` (0.62s) — `which pytest; ls -la backend/.venv 2>/dev/null || true; ls -la ../../backend/.venv 2>/dev/null || true`
31. `run_command` (7.27s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py && npm run test:subdomains`
32. `run_command` (0.06s) — `echo "AGY_OBSERVABLE_TEST_SCRIPT=${AGY_OBSERVABLE_TEST_SCRIPT:-unset}"`
33. `edit_file` (2.68s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/config/brand.config.ts`
34. `edit_file` (1.72s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
35. `edit_file` (1.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/app/core/slugs.py`
36. `edit_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/sitemap.ts`
37. `edit_file` (6.38s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
38. `edit_file` (1.38s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs`
39. `edit_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/backend/tests/test_slug_lifecycle.py`
40. `run_command` (4.64s) — `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py`
41. `run_command` (6.16s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs`
42. `run_command` (10.17s) — `npx tsc --noEmit && npm run lint && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_auth_ui.mjs`
43. `run_command` (0.68s) — `git status --short && git diff --stat`
44. `read_file` (0.32s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_01_implement.md`
45. `read_file` (0.78s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_01_implement.md`
46. `edit_file` (2.52s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_01_implement.md`
47. `edit_file` (0.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `tests/test_slug_lifecycle.py::test_slug_validation_rules` |  | `pytest` | `passed` | 0.009 | - |
| `tests/test_slug_lifecycle.py::test_slug_auto_suggestion_collision_chain` |  | `pytest` | `passed` | 0.027 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 0.645 | - |
| `tests/test_slug_lifecycle.py::test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit` |  | `pytest` | `passed` | 0.58 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.495 | - |
| `tests/test_slug_lifecycle.py::test_internal_tenant_resolve_secret_guard` |  | `pytest` | `passed` | 0.516 | - |
| `tests/test_slug_lifecycle.py::test_slug_validation_rules` |  | `pytest` | `passed` | 0.01 | - |
| `tests/test_slug_lifecycle.py::test_backend_slug_validation_rejects_privacy_terms_legal` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_slug_lifecycle.py::test_slug_auto_suggestion_collision_chain` |  | `pytest` | `passed` | 0.021 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 0.665 | - |
| `tests/test_slug_lifecycle.py::test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit` |  | `pytest` | `passed` | 0.581 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.48 | - |
| `tests/test_slug_lifecycle.py::test_internal_tenant_resolve_secret_guard` |  | `pytest` | `passed` | 0.498 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.214 | - |
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.452 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `unit` | `passed` | 1.169 | - |

### Git Diff Stat

```text
app/sitemap.ts                                     |  12 +++
 backend/app/core/slugs.py                          |   3 +
 backend/tests/test_slug_lifecycle.py               |   8 ++
 config/brand.config.ts                             |   8 ++
 ...p0-4-missing-privacy-policy-terms-of_summary.md |  15 ++-
 lib/tenant-edge.ts                                 |  12 +++
 scripts/test_subdomain_config_ssot.mjs             |  28 +++++
 scripts/test_subdomain_middleware.mjs              | 118 +++++++++++++++++++++
 8 files changed, 203 insertions(+), 1 deletion(-)
```
