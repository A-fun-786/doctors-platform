# QA Review Report — Phase 2: Modular Legal Layout & `/privacy` + `/terms` App Router Pages

**Feature:** `p0-4-missing-privacy-policy-terms-of`  
**Phase:** Phase 2 (`Modular Legal Layout & /privacy + /terms App Router Pages`)  
**Baseline Reviewed Against:** `git diff e47f3ad050871e417c565c5623bc0d4553e4e90c` + untracked Phase 2 files  
**Verdict:** **PASS**

---

## 1. Scope & Files Reviewed
- `components/legal/LegalDocumentLayout.tsx` (344 lines — shared Server Component layout)
- `components/legal/privacyContent.ts` (246 lines — `buildLegalContact`, `getPrivacyDocumentData`)
- `components/legal/termsContent.ts` (166 lines — `getTermsDocumentData`)
- `app/privacy/page.tsx` (34 lines — App Router page + `Metadata`)
- `app/terms/page.tsx` (34 lines — App Router page + `Metadata`)
- `scripts/test_subdomain_config_ssot.mjs` (diff +190/-2 lines — Phase 2 SSOT registration + 4 SSR/metadata/rebrand/gate checks)
- `docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`
- `docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`

---

## 2. Testing Methods Used
- **`unit`:** Transpiled SSR/metadata/SSOT static & isolated-env tests (`npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint`), plus backend slug-validation unit tests (`pytest backend/tests/test_slug_lifecycle.py`).
- **`integration`:** Full frontend regression suite (`npm test` across calendar, onboarding, dashboard, settings, staff, issues #21–#127, session-sync, api-resilience, public-isr, and subdomains) and Next.js production build (`npm run build`).
- **`mock`:** Partial and full `BRAND_CONFIG` mock injection via `createLegalPageHarness` in `scripts/test_subdomain_config_ssot.mjs` verifying dynamic white-label rebranding and fallback behavior without `"undefined"` leaks.
- **`e2e`:** Live HTTP requests against a compiled production Next.js server (`npx next start -p 3104` with `Host: localhost:3000`) verifying `/privacy`, `/terms`, `/privacy/`, and `/TERMS` status codes, `<title>`, canonical `<link>`, body disclosures, `mailto:` links, TOC landmarks, and `scroll-mt-24`.

---

## 3. Executed Test Cases & Results

| Test / Command | Method | Purpose | Outcome |
|---|---|---|---|
| `npm run test:subdomains` (`test_subdomain_config_ssot.mjs`, `test_subdomain_middleware.mjs`, `test_subdomain_auth_ui.mjs`) | `unit` / `mock` | Verify Phase 2 `test_privacy_page_metadata_and_ssr_content`, `test_terms_page_metadata_and_ssr_content`, `test_legal_pages_dynamic_rebrand_ssr_propagation`, `test_legal_files_pass_brand_and_palette_ssot_gates`, plus Phase 1 middleware/SEO checks | **PASS** (13/13 SSOT, 13/13 middleware, 8/8 auth UI) |
| `npm test` | `integration` | Verify no regressions across all frontend test suites with local `.env.local` / `.env.development.local` hydrated | **PASS** (exit 0) |
| `npx tsc --noEmit` | `unit` | Verify strict TypeScript compilation across App Router pages, legal components, and content builders | **PASS** (exit 0) |
| `npm run lint` | `unit` | Verify ESLint / `next/core-web-vitals` compliance with zero warnings or errors | **PASS** (exit 0) |
| `npm run build` | `integration` | Verify production App Router compilation; confirm `/privacy` (`128 B`, `117 kB`) and `/terms` (`128 B`, `117 kB`) prerender as static routes (`○`) | **PASS** (exit 0) |
| `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/test_slug_lifecycle.py` | `unit` | Confirm Phase 1 backend reserved-slug baseline (`privacy`, `terms`, `legal`) remains green | **PASS** (7/7 passed) |
| Live `next start -p 3104` HTTP check (`/privacy`, `/terms`, `/privacy/`, `/TERMS`) | `e2e` | Verify HTTP `200` on `/privacy` & `/terms`, `<title>`, canonical URL, Google OAuth & `112`/`911` disclosures, `mailto:` links, TOC `aria-label`, `scroll-mt-24`, zero `undefined` in visible HTML, `308` on `/privacy/`, and `404` on `/TERMS` | **PASS** (exit 0) |

---

## 4. Audit Checklist Verification
- **Brand & Theme SSOT:** All 5 new legal files are registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` and pass `HARDCODED_BRAND_RE`, `HARDCODED_PALETTE_RE`, and `HARDCODED_HEX_RE`. Styling relies exclusively on `brand-*`, `hospital-*`, `slate-*` (via `Card`), and `amber-*` strictly for the emergency warning callout.
- **Env & Config Isolation:** Tests isolate `process.env` via `withIsolatedEnv` (`try ... finally`) and passed despite hydrated `.env.local` (`TENANT_BASE_DOMAIN=localhost:3000`) and `.env.development.local`.
- **Process-Local State & Concurrency:** `LegalDocumentLayout`, `privacyContent`, `termsContent`, `app/privacy/page.tsx`, and `app/terms/page.tsx` are pure stateless Server Components / data factories with zero process-local mutable state.
- **Accessibility & Responsive Layout:** Sticky desktop TOC uses `<nav aria-label="Table of contents">`, section headings link 1-to-1 with unique kebab-case IDs and `scroll-mt-24` (clearing `Navbar` `h-16 sm:h-20`), grid items use `min-w-0`, text uses `break-words`, and email links use `break-all`.

---

## 5. Findings by Severity

### Blocker / Critical / High / Medium
- None found.

### Low
- **`P2-QA-001` (Low) — `buildLegalContact` trims `name`/`domain`/`siteUrl`/`backToHome` after fallback (`components/legal/privacyContent.ts:5-8`):**
  - `privacyEmail` and `supportEmail` trim before `||` (`brand.contact?.privacyEmail?.trim() || ...`), which safely handles whitespace-only strings. However, `brandName`, `brandDomain`, `brandSiteUrl`, and `backToHome` evaluate `(brand.name || "Clinic Platform").trim()`. If a direct caller passes whitespace-only strings (e.g., `{ name: "   ", domain: "   " }`), `.trim()` produces `""` and `mailto:privacy@`.
  - **Impact:** Negligible in production because `BRAND_CONFIG` trims env values prior to fallback in `config/brand.config.ts`, and partial mocks omit keys rather than passing whitespace.
  - **Suggested Fix (Optional):** Trim before fallback (`brand.name?.trim() || "Clinic Platform"` and `brand.domain?.trim() || "example.com"`).

---

## Run Telemetry & Verification (`p2_qa_r1`)

- **Model:** `gemini-4-hydrogen-high`
- **Conversation ID:** `fd46ee94-1eff-464a-aa4f-cb1ba93c7489`
- **Status:** `success`
- **Duration:** `620.01s`
- **Tokens:** input=130849, output=16403, thinking=7852, cache_read=1891257

### Tool Call Timeline

1. `run_command` (1.08s) — `git status --short && echo "---" && git diff e47f3ad050871e417c565c5623bc0d4553e4e90c --stat && echo "---" && echo "AGY_OBSERVABLE_TEST_SCRIPT=${AGY_OBSERVABLE_TEST_SCRIPT:-unset}"`
2. `run_command` (0.68s) — `wc -l docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md docs/features/p0-4-missing-privacy-polic...`
3. `read_file` (0.89s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`
4. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/p0-4-missing-privacy-policy-terms-of_summary.md`
5. `read_file` (1.28s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/privacy/page.tsx`
6. `read_file` (1.30s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/terms/page.tsx`
7. `run_command` (1.13s) — `git diff e47f3ad050871e417c565c5623bc0d4553e4e90c -- scripts/test_subdomain_config_ssot.mjs`
8. `read_file` (0.47s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/LegalDocumentLayout.tsx`
9. `read_file` (0.30s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/LegalDocumentLayout.tsx`
10. `read_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/privacyContent.ts`
11. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/legal/termsContent.ts`
12. `run_command` (0.45s) — `wc -l components/landing/Navbar.tsx components/landing/Footer.tsx components/ui/Badge.tsx components/ui/Card.tsx config/brand.config.ts`
13. `read_file` (1.37s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/config/brand.config.ts`
14. `read_file` (1.24s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/landing/Footer.tsx`
15. `read_file` (0.93s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/landing/Navbar.tsx`
16. `read_file` (0.81s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/Card.tsx`
17. `read_file` (0.64s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/Badge.tsx`
18. `run_command` (0.33s) — `wc -l config/theme.config.ts tailwind.config.ts components/ui/StatusBanner.tsx`
19. `read_file` (1.06s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/config/theme.config.ts`
20. `read_file` (0.88s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/tailwind.config.ts`
21. `read_file` (0.73s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/components/ui/StatusBanner.tsx`
22. `run_command` (0.35s) — `grep -rn "metadataBase" app/ && ls -la .env* backend/.env 2>/dev/null || true`
23. `run_command` (0.58s) — `cat package.json && echo "---" && grep -E "^(NEXT_PUBLIC_BRAND_NAME|NEXT_PUBLIC_SUPPORT_EMAIL|NEXT_PUBLIC_PRIVACY_EMAIL|TENANT_BASE_DOMAIN|NEXT_PUBLIC_TENANT_BASE_DOMAIN)=" .env.development.local .env.local 2>/dev/nul...`
24. `read_file` (0.66s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/app/layout.tsx`
25. `run_command` (0.64s) — `grep -n -C 5 "SITE_URL" lib/seo.ts`
26. `run_command` (4.52s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run test:subdomains`
27. `run_command` (16.83s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm test`
28. `run_command` (10.41s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npx tsc --noEmit && python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method unit -- npm run lint`
29. `run_command` (26.51s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method integration -- npm run build`
30. `run_command` (0.93s) — `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_slug_lifecycle.py`
31. `run_command` (0.39s) — `which pytest || ls -la ../../backend/.venv/bin/pytest 2>/dev/null || true`
32. `run_command` (0.75s) — `ls -la "../../backend/.venv/bin/pytest" 2>/dev/null || true`
33. `run_command` (4.33s) — `ALLOW_MOCK_AUTH=true "../../backend/.venv/bin/pytest" backend/tests/test_slug_lifecycle.py`
34. `run_command` (2.94s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e -- bash -c '
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true" EXIT
fo...`
35. `run_command` (0.31s) — `cat /tmp/next_qa_3104.log && rm -f /tmp/next_qa_3104.log`
36. `run_command` (2.64s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e -- bash -c '
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /...`
37. `run_command` (5.07s) — `npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /tmp/next_qa_3104.log" EXIT
for i in $(seq 1 30); do
  if curl -s -o /dev/null http...`
38. `run_command` (2.28s) — `python3 "$AGY_OBSERVABLE_TEST_SCRIPT" --method e2e -- bash -c '
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /...`
39. `read_file` (0.67s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/scripts/test_subdomain_config_ssot.mjs`
40. `write_file` (0.65s) — `/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/.worktrees/p0-4-missing-privacy-policy-terms-of/docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_02_qa_r1.md`
41. `run_command` (0.32s) — `git status --short`

### Test Execution Table

| Test ID | Description | Method | Outcome | Duration (s) | Flags |
|---|---|---|---|---|---|
| `npm run test:subdomains` |  | `unit` | `passed` | 3.902 | - |
| `npm test` |  | `integration` | `passed` | 16.385 | SLOW |
| `npx tsc --noEmit` |  | `unit` | `passed` | 6.807 | - |
| `npm run lint` |  | `unit` | `passed` | 3.183 | - |
| `npm run build` |  | `integration` | `passed` | 25.594 | SLOW |
| `tests/test_slug_lifecycle.py::test_slug_validation_rules` |  | `pytest` | `passed` | 0.01 | - |
| `tests/test_slug_lifecycle.py::test_backend_slug_validation_rejects_privacy_terms_legal` |  | `pytest` | `passed` | 0.001 | - |
| `tests/test_slug_lifecycle.py::test_slug_auto_suggestion_collision_chain` |  | `pytest` | `passed` | 0.023 | - |
| `tests/test_slug_lifecycle.py::test_onboarding_activates_tenant_and_primary_domain` |  | `pytest` | `passed` | 0.711 | - |
| `tests/test_slug_lifecycle.py::test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit` |  | `pytest` | `passed` | 0.721 | - |
| `tests/test_slug_lifecycle.py::test_deleted_tenant_90_day_hold_and_maintenance_cleanup` |  | `pytest` | `passed` | 0.556 | - |
| `tests/test_slug_lifecycle.py::test_internal_tenant_resolve_secret_guard` |  | `pytest` | `passed` | 0.486 | - |
| `bash -c 
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true" EXIT
for i in $(seq 1 30); do
  if curl -s -o /dev/null http://127.0.0.1:3104/privacy; then break; fi
  sleep 0.3
done
node - <<'EOF'
const assert = require("node:assert/strict");
async function main() {
  for (const [path, expectedTitle, expectedText] of [
    ["/privacy", "Privacy Policy - GoSmart Clinic", "Google API Services User Data Policy"],
    ["/terms", "Terms of Service - GoSmart Clinic", "Not Medical Advice &amp; Emergency Disclaimer"],
  ]) {
    const res = await fetch(`http://localhost:3104${path}`, { headers: { host: "localhost:3000" } });
    assert.equal(res.status, 200, `${path} status`);
    const html = await res.text();
    assert.ok(html.includes(`<title>${expectedTitle}</title>`), `${path} title missing`);
    assert.ok(html.includes(`rel="canonical" href="http://localhost:3000${path}"`), `${path} canonical missing`);
    assert.ok(html.includes(expectedText), `${path} body missing ${expectedText}`);
    assert.ok(html.includes("mailto:privacy@gosmartclinic.com"), `${path} privacy email missing`);
    assert.ok(html.includes("mailto:support@gosmartclinic.com"), `${path} support email missing`);
    assert.ok(html.includes("scroll-mt-24"), `${path} scroll-mt-24 missing`);
    assert.ok(html.includes("aria-label=\"Table of contents\""), `${path} TOC aria-label missing`);
    console.log(`PASS E2E ${path}: 200 OK, title, canonical, TOC, mailto, content verified`);
  }
  // Verify trailing slash & uppercase path on apex
  const slashRes = await fetch("http://localhost:3104/privacy/", { headers: { host: "localhost:3000" }, redirect: "manual" });
  assert.ok([200, 308].includes(slashRes.status), `/privacy/ status ${slashRes.status}`);
  console.log(`PASS E2E /privacy/: status=${slashRes.status}`);
}
main().catch((err) => { console.error(err); process.exit(1); });
EOF` |  | `e2e` | `failed` | 2.316 | - |
| `bash -c 
set -euo pipefail
npx next start -p 3104 >/tmp/next_qa_3104.log 2>&1 &
PID=$!
trap "kill $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -f /tmp/next_qa_3104.log" EXIT
for i in $(seq 1 30); do
  if curl -s -o /dev/null http://127.0.0.1:3104/privacy; then break; fi
  sleep 0.3
done
node - <<'EOF'
const http = require("node:http");
const assert = require("node:assert/strict");

function httpGet(path, host) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port: 3104, path, method: "GET", headers: { Host: host } },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

async function main() {
  for (const [path, expectedTitle, expectedText] of [
    ["/privacy", "Privacy Policy - GoSmart Clinic", "Google API Services User Data Policy"],
    ["/terms", "Terms of Service - GoSmart Clinic", "Not Medical Advice &amp; Emergency Disclaimer"],
  ]) {
    const res = await httpGet(path, "localhost:3000");
    assert.equal(res.status, 200, `${path} status (got ${res.status})`);
    assert.ok(res.body.includes(`<title>${expectedTitle}</title>`), `${path} title missing`);
    assert.ok(res.body.includes(`rel="canonical" href="http://localhost:3000${path}"`), `${path} canonical missing`);
    assert.ok(res.body.includes(expectedText), `${path} body missing ${expectedText}`);
    assert.ok(res.body.includes("mailto:privacy@gosmartclinic.com"), `${path} privacy email missing`);
    assert.ok(res.body.includes("mailto:support@gosmartclinic.com"), `${path} support email missing`);
    assert.ok(res.body.includes("scroll-mt-24"), `${path} scroll-mt-24 missing`);
    assert.ok(res.body.includes("aria-label=\"Table of contents\""), `${path} TOC aria-label missing`);
    assert.ok(!res.body.includes("undefined"), `${path} rendered undefined`);
    console.log(`PASS E2E ${path}: 200 OK, title, canonical, TOC, mailto, content verified`);
  }

  // Trailing slash & uppercase on apex
  const slashRes = await httpGet("/privacy/", "localhost:3000");
  assert.ok([200, 308].includes(slashRes.status), `/privacy/ status ${slashRes.status}`);
  console.log(`PASS E2E /privacy/: status=${slashRes.status}`);

  const upperRes = await httpGet("/TERMS", "localhost:3000");
  assert.ok([200, 404].includes(upperRes.status), `/TERMS status ${upperRes.status}`);
  console.log(`INFO E2E /TERMS on Next.js App Router: status=${upperRes.status}`);

  // Subdomain redirect check (apollo.localhost:3000/privacy -> 307 to apex)
  const subRes = await httpGet("/privacy?ref=oauth", "apollo.localhost:3000");
  assert.equal(subRes.status, 307, `subdomain /privacy expected 307, got ${subRes.status}`);
  assert.equal(subRes.headers.location, "http://localhost:3000/privacy?ref=oauth");
  console.log(`PASS E2E subdomain /privacy?ref=oauth -> 307 ${subRes.headers.location}`);
}
main().catch((err) => { console.error(err); process.exit(1); });
EOF` |  | `e2e` | `failed` | 1.638 | - |
| `E2E` |  | `e2e` | `passed` | 1.969 | - |

### Git Diff Stat

```text
...p0-4-missing-privacy-policy-terms-of_summary.md |  11 ++
 scripts/test_subdomain_config_ssot.mjs             | 192 ++++++++++++++++++++-
 2 files changed, 201 insertions(+), 2 deletions(-)
```
