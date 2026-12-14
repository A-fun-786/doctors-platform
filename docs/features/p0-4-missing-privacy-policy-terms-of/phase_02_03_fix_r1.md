# Phase 2 Fix Log — Round 1 (`phase_02_03_fix_r1`)

## Issues Addressed

### 1. `[LOW] P2-QA-001` — `buildLegalContact` trimmed after `||` fallback (`components/legal/privacyContent.ts`)
- **Root Cause:** `buildLegalContact` evaluated `(brand.name || "Clinic Platform").trim()`, `(brand.domain || "example.com").trim()`, `(brand.siteUrl || \`https://\${brandDomain}\`).trim()`, and `(brand.backToHome || \`Back to \${brandName} Home\`).trim()`, trimming after the fallback rather than before. Direct calls with whitespace-only strings (e.g., `{ name: "   ", domain: "\t " }`) produced empty strings and `mailto:privacy@`.
- **Fix:** Updated `components/legal/privacyContent.ts` (`lines 5-8`) to trim before fallback (`brand.name?.trim() || "Clinic Platform"`, `brand.domain?.trim() || "example.com"`, `brand.siteUrl?.trim() || \`https://\${brandDomain}\``, `brand.backToHome?.trim() || \`Back to \${brandName} Home\``), matching the pre-fallback trimming already used for `privacyEmail` and `supportEmail`.
- **Regression Test:** Added an explicit whitespace-only input check to `test_legal_pages_dynamic_rebrand_ssr_propagation` in `scripts/test_subdomain_config_ssot.mjs` verifying `buildLegalContact` recovers cleanly to default fallback values.

### 2. `[HIGH] p2-r1-failed-test-0951d687` & `[HIGH] p2-r1-failed-test-8ef63dc4` — QA R1 Ad-Hoc E2E Probe Failures
- **Root Cause Analysis:** Reproducing both QA R1 `bash -c` E2E scripts against `npx next start -p 3104` confirmed both failures stemmed from the probe scripts themselves rather than application defects:
  1. `p2-r1-failed-test-0951d687` used Node's `fetch(..., { headers: { host: "localhost:3000" } })`. Node's Fetch API (`undici`) treats `Host` as a forbidden request header and strips/ignores it, sending `Host: localhost:3104`, which Edge Middleware intentionally rejects with `404` when `TENANT_BASE_DOMAIN=localhost:3000`. Switching to `node:http` (`http.request` with `Host: localhost:3000`) resolves this.
  2. `p2-r1-failed-test-8ef63dc4` asserted `!res.body.includes("undefined")` against raw Next.js App Router HTML. Next.js 15 React Server Components Flight serialization (`<script>self.__next_f.push(...)</script>`) always embeds `"$undefined"` tokens in `<script>` payloads (`"ref":"$undefined"`, `"error":"$undefined"`, etc.), whereas visible rendered HTML outside `<script>` tags contains zero `"undefined"` occurrences.
  3. Additionally, in `p2-r1-failed-test-8ef63dc4`, testing `apollo.localhost:3000` against `next start` without a live backend running returns `404` fail-closed (because `resolveEdgeTenant` calls `BACKEND_INTERNAL_URL`); subdomain `307` redirects are verified via `test_subdomain_privacy_and_terms_redirect_to_apex` in `scripts/test_subdomain_middleware.mjs` using mocked backend tenant resolution.
- **Verification:** Re-ran the live `npx next start -p 3104` E2E verification using `node:http` (`Host: localhost:3000`) and stripping `<script>...</script>` before checking `!visibleHtml.includes("undefined")`, confirming HTTP `200`, `<title>`, canonical `<link>`, Google OAuth / `112` & `911` disclosures, `mailto:` links, TOC `aria-label`, `scroll-mt-24`, zero visible `"undefined"`, and `308` on `/privacy/`.

## Verification Results

| Test / Command | Method | Outcome |
|---|---|---|
| `scripts/test_subdomain_config_ssot.mjs` (13/13 checks including `P2-QA-001` whitespace regression) | `unit` / `mock` | **PASS** (13/13 checks passed) |
| `npx tsc --noEmit && npm run lint` | `unit` | **PASS** (0 errors, 0 ESLint warnings) |
| `npm test` (full frontend suite including `test:subdomains`) | `integration` / `unit` / `mock` | **PASS** (exit code 0; SSOT 13/13, middleware 13/13, auth UI 8/8) |
| `npm run build` | `integration` | **PASS** (exit code 0; `/privacy` and `/terms` prerendered static at 128 B / 117 kB First Load JS) |
| Live `npx next start -p 3104` E2E check (`/privacy`, `/terms`, `/privacy/`) | `e2e` | **PASS** (`200 OK`, title, canonical, TOC, `mailto:`, content, zero visible `undefined`, `308` on `/privacy/`) |

---

## Run Telemetry & Verification (`p2_fix_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `48ccdba4-ca23-4c96-b71f-b88f0ab027ce`
- **Status:** `success`
- **Duration:** `232.45s`
- **Tokens:** input=194021, output=45922, thinking=19727, cache_read=3957674

### Tool Call Timeline

1. `run_command` (0.50s) — `ls -la docs/features/p0-4-missing-privacy-policy-terms-of/`
2. `read_file` (0.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/privacyContent.ts`
3. `read_file` (4.02s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_02_qa_r1.md`
4. `run_command` (2.73s) — `bash -c '
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; cat /tmp/next_qa_3104.log; rm -f /tmp/next_qa_3104.log" EXIT
...`
5. `run_command` (2.95s) — `bash -c '
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /tmp/next_qa_3104.log" EXIT
for i in $(seq 1 30); do
  ...`
6. `edit_file` (0.04s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/privacyContent.ts`
7. `read_file` (0.57s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
8. `edit_file` (0.48s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
9. `run_command` (8.34s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- node scripts/test_subdomain_config_ssot.mjs; else node scripts/test_subdomain_config_ssot.mjs; fi && npx tsc --noEmi...`
10. `run_command` (16.44s) — `if [ -n "$AGY_OBSERVABLE_TEST_SCRIPT" ]; then python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test; else npm test; fi`
11. `run_command` (34.79s) — `npm run build`
12. `run_command` (3.14s) — `CMD='set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /tmp/next_qa_3104.log" EXIT
for i in $(seq 1 30); do
  if cu...`
13. `write_file` (0.39s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_03_fix_r1.md`
14. `run_command` (0.30s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `node scripts/test_subdomain_config_ssot.mjs` |  | `unit` | `passed` | 2.154 | - |
| `npm test` |  | `integration` | `passed` | 16.138 | SLOW |
| `E2E` |  | `e2e` | `passed` | 2.142 | - |

### Git Diff Stat

```text
...p0-4-missing-privacy-policy-terms-of_summary.md |  11 ++
 .../testing.md                                     | 115 ++++++++++++
 scripts/test_subdomain_config_ssot.mjs             | 209 ++++++++++++++++++++-
 3 files changed, 333 insertions(+), 2 deletions(-)
```
