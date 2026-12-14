# Testing & QA Results: P0-2. Edge Middleware Forwards Client Host He...

Approved plan: `docs/features/p0-2-edge-middleware-forwards-client/00_execution_plan.md`

## Phase 1 — Phase 1: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_01_02_qa_r1.md`
- Summary: Phase 1 QA passed: lib/tenant-edge.ts and middleware.ts strip incoming client Host headers exclusively on external backend proxy rewrites (decision.isBackendProxy === true) while preserving Host on internal rewrites and NextResponse.next(). All 5 planned Phase 1 tests, local .env* isolation checks, full frontend test suite, tsc, lint, and Next.js production build passed. Two low-severity test hardening suggestions are documented in docs/features/p0-2-edge-middleware-forwards-client/phase_01_02_qa_r1.md.
- Tests executed:
  - [passed] `test_subdomain_middleware` (e2e)
  - [passed] `test_subdomain_middleware_with_dotenv` (e2e)
  - [passed] `test_subdomains` (integration)
  - [passed] `test_public_isr` (integration)
  - [passed] `npm_test` (integration)
  - [passed] `tsc_noemit` (integration)
  - [passed] `npm_lint` (integration)
  - [passed] `next_build` (integration)
  - [passed] `adhoc_real_next_request_wire_headers` (unit)
- Findings:
  - [LOW] ISOLATED_ENV_KEYS in withIsolatedEnv() omits KV_REST_API_URL, KV_REST_API_TOKEN, UPSTASH_REDIS_REST_URL, and UPSTASH_REDIS_REST_TOKEN read by getKvRestConfig() in lib/tenant-edge.ts.
  - [LOW] test_middleware_real_next_response_wire_headers_omit_host exercises lowercase host with real next/server, while uppercase HOST and x-forwarded-host fallback are only asserted under the mocked next/server harness (ad-hoc real NextRequest probe confirmed identical behavior).

## Phase 1 — Phase 1: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_01_04_qa_r2.md`
- Summary: Round 2 QA passed: both prior low-severity issues (qa-p1-001 KV/Upstash keys in ISOLATED_ENV_KEYS + verification, and qa-p1-002 real next/server wire-header assertions for uppercase HOST and x-forwarded-host fallback) are resolved in scripts/test_subdomain_middleware.mjs. Standard runs, .env.local/.env.development.local sourced runs, npm run test:subdomains, npm test, tsc --noEmit, and npm run lint all passed. One low-severity observation (qa-p1-r2-001) is documented in docs/features/p0-2-edge-middleware-forwards-client/phase_01_04_qa_r2.md.
- Tests executed:
  - [passed] `test_subdomain_middleware_r2` (e2e)
  - [passed] `test_subdomain_middleware_with_dotenv_r2` (e2e)
  - [failed] `test_subdomain_middleware_with_dotenv_and_kv_r2` (e2e)
  - [passed] `test_subdomains_r2` (integration)
  - [passed] `npm_test_r2` (integration)
  - [passed] `tsc_noemit_r2` (integration)
  - [passed] `npm_lint_r2` (integration)
- Findings:
  - [LOW] While withIsolatedEnv() now isolates KV_REST_API_URL, KV_REST_API_TOKEN, UPSTASH_REDIS_REST_URL, and UPSTASH_REDIS_REST_TOKEN for all middleware() tests, pre-existing un-wrapped testCase blocks (lines 234-585, notably Edge tenant cache hits on second lookup and clears via purgeTenantEdgeCache) execute outside withIsolatedEnv() and fail (2 !== 1) if KV_REST_API_URL and KV_REST_API_TOKEN are exported in the outer shell.
  - [HIGH] Observed failing test not reported by QA: test_subdomain_middleware_with_dotenv_and_kv_r2

## Phase 1 — Phase 1: QA Round 3 Re-Verify (Round 3: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_01_06_qa_r3.md`
- Summary: Round 3 QA passed with zero issues: wrapping testCase() in withIsolatedEnv({}, fn) and asserting KV/Upstash env isolation in scripts/test_subdomain_middleware.mjs resolved both qa-p1-r2-001 and p1-r2-failed-test-f79e104b. Re-running test_subdomain_middleware_with_dotenv_and_kv_r3 (with .env.local, .env.development.local, and all 4 KV/Upstash sentinels exported) passed 15/15 alongside test_subdomain_middleware_r3 (15/15), npm run test:subdomains (8/8 + 15/15 + 8/8), npm test, npx tsc --noEmit, and npm run lint. Report written to docs/features/p0-2-edge-middleware-forwards-client/phase_01_06_qa_r3.md.
- Tests executed:
  - [passed] `test_subdomain_middleware_r3` (e2e)
  - [passed] `test_subdomain_middleware_with_dotenv_and_kv_r3` (e2e)
  - [passed] `test_subdomains_r3` (integration)
  - [passed] `npm_test_r3` (integration)
  - [passed] `tsc_noemit_r3` (integration)
  - [passed] `npm_lint_r3` (integration)
- Findings: None

## Phase 2 — Phase 2: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_02_02_qa_r1.md`
- Summary: Phase 2 passes QA. backend/app/core/host_context.py aligns classify_hostname() with lib/tenant-edge.ts by excluding api and admin alongside www and classifies empty proxied hosts as unknown. All 7 tests in backend/tests/test_tenant_auth_isolation.py and 486 tests in backend/tests (2 Postgres-only skips under SQLite) passed cleanly with local .env* files present. QA report written to docs/features/p0-2-edge-middleware-forwards-client/phase_02_02_qa_r1.md.
- Tests executed:
  - [passed (7 passed)] `backend/tests/test_tenant_auth_isolation.py` (integration)
  - [passed (486 passed, 2 skipped)] `backend/tests` (integration)
- Findings:
  - [LOW] extract_verified_proxy_host() falls back to incoming Host when X-GSC-Proxy-Secret is valid and X-GSC-Tenant-Host is empty/missing (line 232). While api/admin/www, *.up.railway.app, and empty hosts now classify as unknown, an apex Host, dev/test loopback Host, or unlisted reserved subdomain Host would still fall back to Host classification.
  - [LOW] _isolated_proxy_env() isolates TENANT_BASE_DOMAIN, PROXY_SHARED_SECRET, COOKIE_SECURE, and ENVIRONMENT, but does not override CORS_ORIGINS from local backend/.env (which already includes https://gosmartclinic.com and https://www.gosmartclinic.com), slightly masking apex origin injection in test_proxied_apex_requests_succeed_with_railway_upstream_host.
  - [LOW] New Railway-host tests cover branding, login, /auth/me, PUT /doctor/profile, /owner/*, /auth/refresh, secret/tenant-host failures, and evil Origin, but do not explicitly combine Host: api.gosmartclinic.com with cross-tenant token replay, cookie-CSRF /auth/logout, or Sec-Fetch-Site/Referer-only checks.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_02_04_qa_r2.md`
- Summary: Phase 2 Round-2 QA re-verification passed with zero remaining issues. All three Round-1 low findings (P2-QA-1 host fallback removal in extract_verified_proxy_host, P2-QA-2 full CORS/cookie env isolation in _isolated_proxy_env, and P2-QA-3 Railway-host cross-tenant replay, cookie-CSRF logout, Referer-only, and Sec-Fetch-Site checks) are verified resolved. All 7 tests in backend/tests/test_tenant_auth_isolation.py, the adversarial conflicting outer-env run (3/3), and the full backend/tests suite (486 passed, 2 Postgres-only skips under SQLite) passed cleanly. Report written to docs/features/p0-2-edge-middleware-forwards-client/phase_02_04_qa_r2.md.
- Tests executed:
  - [passed (7 passed)] `backend/tests/test_tenant_auth_isolation.py` (integration)
  - [passed (3 passed, 4 deselected)] `backend/tests/test_tenant_auth_isolation.py -k railway_upstream_host` (integration)
  - [passed (486 passed, 2 skipped)] `backend/tests` (integration)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/phase_03_02_qa_r1.md`
- Summary: Phase 3 QA and cross-phase holistic review passed with zero code defects. Verified scripts/verify_edge_proxy_upstream_host.mjs and scripts/test_verify_edge_proxy_upstream_host.mjs (8/8 checks pass, including under conflicting outer VERIFY_* env overrides and ad-hoc edge-case probes), full backend pytest suite (486 passed, 2 Postgres-only skips under SQLite), npm test (all 10 frontend suites including test:subdomains), npx tsc --noEmit, npm run lint, and NEXT_PUBLIC_API_URL="" npm run build (Middleware 86.5 kB). Cross-phase audit across develop...HEAD confirmed Phase 1 (host deletion on isBackendProxy), Phase 2 (strict X-GSC-Tenant-Host resolution & fail-closed CSRF/proxy checks), and Phase 3 (E2E verification CLI) align without process-local multi-worker regressions, and issues.md has no open items. Live test_vercel_preview_staging_to_railway_e2e remains not_run (blocked pending push/deployment because VERIFY_APEX_URL and VERIFY_TENANT_URL are unset and staging.gosmartclinic.com has no DNS records). QA report written to docs/features/p0-2-edge-middleware-forwards-client/phase_03_02_qa_r1.md.
- Tests executed:
  - [passed] `test_verify_script_local_mock_edge_and_upstream_rejection` (integration)
  - [passed] `test_verify_script_outer_env_isolation` (integration)
  - [passed] `adhoc_verify_script_edge_cases` (unit)
  - [passed] `backend/tests` (integration)
  - [passed] `test_full_local_frontend_suite` (integration)
  - [passed] `test_tsc_noemit` (integration)
  - [passed] `test_npm_lint` (integration)
  - [passed] `test_next_build` (integration)
  - [not_run] `test_vercel_preview_staging_to_railway_e2e` (e2e)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Post-Sync Verify (develop moved) (Round 5: PASS)
- Detailed report: `docs/features/p0-2-edge-middleware-forwards-client/post_sync_verify.md`
- Summary: Post-sync verification after merging develop (P0-4 legal pages & sitemap updates) into feat/p0-2-edge-middleware-forwards-client-branched-1 passed cleanly with zero regressions or semantic conflicts. All backend tests (487 passed, 2 PostgreSQL-only skipped), frontend and Edge middleware tests (npm test including test:subdomains and test:legal), TypeScript check, ESLint, and Next.js production build succeeded. Verification findings are documented in docs/features/p0-2-edge-middleware-forwards-client/post_sync_verify.md.
- Tests executed:
  - [PASS (487 passed, 2 skipped)] `PYTEST_ADDOPTS="" ALLOW_MOCK_AUTH=true PYTHONPATH=backend ../../backend/.venv/bin/pytest backend/tests -q` (pytest)
  - [PASS] `npm test` (node)
  - [PASS] `npx tsc --noEmit` (tsc)
  - [PASS] `npm run lint` (eslint)
  - [PASS] `NEXT_PUBLIC_API_URL="" npm run build` (next build)
  - [PASS] `git diff --check` (git diff --check)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
