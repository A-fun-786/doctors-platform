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
