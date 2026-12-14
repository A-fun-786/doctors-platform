# Phase 1 QA Fix Log (Round 1): `P1-QA-001`

## Summary
Resolved `[LOW] (P1-QA-001)` in [`lib/tenant-edge.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts), added regression assertions in [`scripts/test_subdomain_middleware.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs), updated [`p0-4-missing-privacy-policy-terms-of_summary.md`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md), and re-verified all Phase 1 checks.

## Root Cause (`P1-QA-001`)
`evaluateEdgeRequest` already derived `collapsedPathLower = pathname.toLowerCase()` at line 532, but:
1. On apex (`classification.kind === "apex"`), `APEX_KNOWN_PATHS.has(pathname)` checked the case-preserving `pathname`, while `legacyMatch` used `/i`. Mixed-case requests such as `/Privacy` or `/TERMS/` skipped `APEX_KNOWN_PATHS`, matched `legacyMatch`, and issued an unnecessary `resolveEdgeTenant` call before falling through to `{ action: "next" }`.
2. On clinic subdomains (`classification.kind === "subdomain"`), `pathname === "/privacy" || pathname === "/terms"` checked the case-preserving `pathname`, so mixed-case requests like `/Privacy` or `/TERMS/` on active or suspended clinic subdomains fell through to `404` `/tenant-not-found` instead of redirecting `307` to the canonical apex route.

## Code Changes
- [`lib/tenant-edge.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts#L650): Changed `APEX_KNOWN_PATHS.has(pathname)` to `APEX_KNOWN_PATHS.has(collapsedPathLower)` so mixed-case known apex paths bypass `legacyMatch` / `resolveEdgeTenant` with zero backend lookups.
- [`lib/tenant-edge.ts`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts#L722-L730): Changed `pathname === "/privacy" || pathname === "/terms"` to `collapsedPathLower === "/privacy" || collapsedPathLower === "/terms"` and updated the `307` redirect target to `${apexOrigin}${collapsedPathLower}${search}` so mixed-case subdomain visits redirect directly to canonical lowercase `/privacy` or `/terms` on apex with query parameters preserved.
- [`scripts/test_subdomain_middleware.mjs`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs#L411-L466): Extended `test_apex_privacy_and_terms_bypass_legacy_slug_resolution` with `/Privacy` and `/TERMS/?src=oauth` (asserting 0 `resolveEdgeTenant` calls) and `test_subdomain_privacy_and_terms_redirect_to_apex` with `/Privacy?ref=mixed` and `/TERMS/` on both active (`apollo`) and suspended (`paused`) subdomains (asserting `307` redirect to canonical lowercase `https://gosmartclinic.com/privacy?ref=mixed` and `https://gosmartclinic.com/terms`).
- [`docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`](file:///Users/mdaffanahmed/VS%20Code/Full%20stack/Doctors%20Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md#L10-L12): Documented case-insensitive `collapsedPathLower` edge matching and canonical lowercase subdomain redirect contract.

## Verification Results
| Suite / Check | Command | Method | Result |
|---|---|---|---|
| Edge Middleware & SEO Suite | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs` | `integration` / `mock` | **PASS** (`13/13` checks passed) |
| Brand & Config SSOT Suite | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs` | `unit` | **PASS** (`9/9` checks passed) |
| Subdomain Auth UI & Build Guard Suite | `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_auth_ui.mjs` | `unit` | **PASS** (`8/8` checks passed) |
| TypeScript & ESLint | `npx tsc --noEmit && npm run lint` | `unit` | **PASS** (0 errors, 0 ESLint warnings/errors) |
| Backend Slug Lifecycle | `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py` | `unit` | **PASS** (`7 passed in 3.87s`) |

---

## Run Telemetry & Verification (`p1_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `e79adec1-c5ce-4649-815a-d8097211a757`
- **Status:** `success`
- **Duration:** `80.97s`
- **Tokens:** input=140049, output=24393, thinking=10204, cache_read=2326378

### Tool Call Timeline

1. `read_file` (0.79s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
2. `read_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs`
3. `read_file` (0.25s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
4. `read_file` (0.59s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/middleware.ts`
5. `edit_file` (2.17s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/lib/tenant-edge.ts`
6. `edit_file` (0.34s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_middleware.mjs`
7. `run_command` (3.93s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- node scripts/test_subdomain_middleware.mjs && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs && python3...`
8. `run_command` (18.27s) — `npx tsc --noEmit && npm run lint && ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py`
9. `read_file` (0.31s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
10. `edit_file` (0.51s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
11. `run_command` (0.65s) — `ls -la docs/features/p0-4-missing-privacy-policy-terms-of/`
12. `write_file` (0.63s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_03_fix_r1.md`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_middleware.mjs` |  | `integration` | `passed` | 0.505 | - |
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 1.217 | - |
| `node scripts/test_subdomain_auth_ui.mjs` |  | `unit` | `passed` | 0.939 | - |
| `tests/test_slug_lifecycle.py::test_slug_validation_rules` |  | `pytest` | `passed` | 0.045 | - |
| `tests/test_slug_lifecycle.py::test_backend_slug_validation_rejects_privacy_terms_legal` |  | `pytest` | `passed` | 0.007 | - |
| `tests/test_slug_lifecycle.py::test_slug_auto_suggestion_collision_chain` |  | `pytest` | `passed` | 0.079 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 1.492 | - |
| `tests/test_slug_lifecycle.py::test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit` |  | `pytest` | `passed` | 1.219 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.496 | - |
| `tests/test_slug_lifecycle.py::test_internal_tenant_resolve_secret_guard` |  | `pytest` | `passed` | 0.5 | - |

### Git Diff Stat

```text
app/sitemap.ts                                     |  12 ++
 backend/app/core/slugs.py                          |   3 +
 backend/tests/test_slug_lifecycle.py               |   8 ++
 config/brand.config.ts                             |   8 ++
 ...p0-4-missing-privacy-policy-terms-of_summary.md |  15 ++-
 .../testing.md                                     |  19 +++
 lib/tenant-edge.ts                                 |  14 ++-
 scripts/test_subdomain_config_ssot.mjs             |  28 +++++
 scripts/test_subdomain_middleware.mjs              | 136 +++++++++++++++++++++
 9 files changed, 241 insertions(+), 2 deletions(-)
```
