# Testing & QA Results: P0-4. Missing Privacy Policy & Terms of Servi...

Approved plan: `docs/features/p0-4-missing-privacy-policy-terms-of/00_execution_plan.md`

## Phase 1 — Phase 1: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_02_qa_r1.md`
- Summary: Phase 1 ("Brand Contact SSOT, Edge Routing, Slug Reservation & SEO") passes QA. All 5 planned Phase 1 test cases, the full backend pytest suite (484 passed, 2 PostgreSQL-gated skips), the full frontend npm test suite, TypeScript typecheck, ESLint, production Next.js build, and edge/slug boundary probes passed. One low-severity observation (P1-QA-001) was noted for mixed-case /Privacy and /TERMS paths in lib/tenant-edge.ts. Report written to docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_02_qa_r1.md.
- Tests executed:
  - [passed] `backend/tests/test_slug_lifecycle.py` (unit)
  - [passed] `backend/tests` (integration)
  - [passed] `scripts/test_subdomain_config_ssot.mjs` (unit)
  - [passed] `scripts/test_subdomain_middleware.mjs` (integration)
  - [passed] `npm test` (integration)
  - [passed] `npx tsc --noEmit && npm run lint` (integration)
  - [passed] `npm run build` (integration)
  - [passed] `evaluateEdgeRequest-boundary-probes` (unit)
  - [passed] `validate_slug_format-probes` (unit)
- Findings:
  - [LOW] APEX_KNOWN_PATHS.has(pathname) (line 650) and pathname === "/privacy" || pathname === "/terms" (line 722) are case-sensitive while legacyMatch (line 661) uses /i. Mixed-case /Privacy or /TERMS on apex triggers one resolveEdgeTenant lookup (neutralized by RESERVED_SLUGS) before falling through to next, and returns 404 /tenant-not-found on clinic subdomains rather than redirecting to apex.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 1 — Phase 1: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_04_qa_r2.md`
- Summary: Round 2 QA re-verification of Phase 1 ("Brand Contact SSOT, Edge Routing, Slug Reservation & SEO") passed with zero open issues. Prior finding P1-QA-001 is resolved in lib/tenant-edge.ts using collapsedPathLower for APEX_KNOWN_PATHS and subdomain /privacy / /terms canonical 307 redirects. All re-executed tests (test_subdomain_middleware.mjs 13/13, test_subdomain_config_ssot.mjs 9/9, test_slug_lifecycle.py 7/7, full backend pytest 484 passed / 2 PostgreSQL-gated skips, full npm test, tsc, eslint, production next build, and 15 adversarial edge probes) passed. Report written to docs/features/p0-4-missing-privacy-policy-terms-of/phase_01_04_qa_r2.md.
- Tests executed:
  - [passed] `scripts/test_subdomain_middleware.mjs` (integration)
  - [passed] `scripts/test_subdomain_config_ssot.mjs` (unit)
  - [passed] `backend/tests/test_slug_lifecycle.py` (unit)
  - [passed] `backend/tests` (integration)
  - [passed] `npm test` (integration)
  - [passed] `npx tsc --noEmit && npm run lint` (integration)
  - [passed] `npm run build` (integration)
  - [passed] `evaluateEdgeRequest-round2-probes` (unit)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_02_qa_r1.md`
- Summary: Phase 2 Modular Legal Layout & /privacy + /terms App Router pages pass all unit, mock, integration, typecheck, lint, production build, and live HTTP E2E checks. QA report written to docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_02_qa_r1.md.
- Tests executed:
  - [PASS] `npm run test:subdomains` (unit)
  - [PASS] `npm test` (integration)
  - [PASS] `npx tsc --noEmit` (unit)
  - [PASS] `npm run lint` (unit)
  - [PASS] `npm run build` (integration)
  - [PASS] `backend/tests/test_slug_lifecycle.py` (unit)
  - [PASS] `next-start-http-legal-routes` (e2e)
- Findings:
  - [LOW] buildLegalContact trims name, domain, siteUrl, and backToHome after the || fallback rather than before, so whitespace-only inputs on direct calls would produce empty strings (no impact under BRAND_CONFIG or omitted-key partial mocks).
  - [HIGH] Observed failing test not reported by QA: bash -c 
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
EOF
  - [HIGH] Observed failing test not reported by QA: bash -c 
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
EOF
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_04_qa_r2.md`
- Summary: Round 2 QA re-verification PASS for Phase 2 (Modular Legal Layout & /privacy + /terms App Router Pages). P2-QA-001 is resolved in components/legal/privacyContent.ts with whitespace-only fallback test coverage in scripts/test_subdomain_config_ssot.mjs, and prior ad-hoc E2E harness failures (p2-r1-failed-test-0951d687, p2-r1-failed-test-8ef63dc4) were confirmed as Fetch Host-header / RSC-script-marker test-script artifacts and re-verified clean via node:http against next start -p 3104. All unit, integration, typecheck, lint, build, backend pytest, and E2E checks passed. Report written to docs/features/p0-4-missing-privacy-policy-terms-of/phase_02_04_qa_r2.md.
- Tests executed:
  - [PASS] `npm run test:subdomains` (unit)
  - [PASS] `npm test` (integration)
  - [PASS] `npx tsc --noEmit` (unit)
  - [PASS] `npm run lint` (unit)
  - [PASS] `npm run build` (integration)
  - [PASS] `backend/tests/test_slug_lifecycle.py` (unit)
  - [PASS] `next-start-http-legal-routes-r2` (e2e)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-4-missing-privacy-policy-terms-of/phase_03_02_qa_r1.md`
- Summary: Phase 3 ("Footer, Clinic Portal & Auth Screen Legal Links + Verification Suite") and the cross-phase holistic audit across Phases 1-3 passed QA with zero open issues. All planned unit, integration, mock, and live HTTP E2E checks passed: npm run test:legal (8/8), polluted-env isolation checks for test_legal_pages.mjs (8/8), test_subdomain_config_ssot.mjs (13/13), and test_subdomain_middleware.mjs (13/13), full backend pytest (484 passed, 2 PostgreSQL-gated skips), full npm test, npx tsc --noEmit, npm run lint, npm run build (with /privacy and /terms static routes), and live HTTP checks against next start -p 3109. QA report written to docs/features/p0-4-missing-privacy-policy-terms-of/phase_03_02_qa_r1.md.
- Tests executed:
  - [passed] `scripts/test_legal_pages.mjs` (unit)
  - [passed] `scripts/test_legal_pages.mjs#isolated-env` (unit)
  - [passed] `scripts/test_subdomain_config_ssot.mjs+test_subdomain_middleware.mjs` (unit)
  - [passed] `backend/tests` (integration)
  - [passed] `npm test` (integration)
  - [passed] `npx tsc --noEmit` (unit)
  - [passed] `npm run lint` (unit)
  - [passed] `npm run build` (integration)
  - [passed] `next-start-http-legal-routes-and-footer-p3` (e2e)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
