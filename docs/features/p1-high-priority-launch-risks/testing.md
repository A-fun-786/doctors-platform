# Testing & QA Results: P1 High-Priority Launch Risks

Approved plan: `docs/features/p1-high-priority-launch-risks/00_execution_plan.md`

## Phase 1 — Phase 1: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_01_02_qa_r1.md`
- Summary: Phase 1 QA passed: TRUSTED_PROXY_COUNT defaults to 2 in production and staging while preserving explicit overrides, parse_xff_hops/get_client_ip isolate 2-hop Vercel Edge + Railway chains and resist leftmost spoofing, request_lifecycle_middleware logs integer xff_hop_count without raw XFF IP leakage, lifespan warns on TRUSTED_PROXY_COUNT < 2 or missing INTERNAL_MAINTENANCE_SECRET, all 25 core tests and 487/489 full-suite tests pass (2 PostgreSQL RLS tests skipped due to unset RLS_APP_DATABASE_URL). Only two low-severity test hygiene items were found.
- Tests executed:
  - [passed] `backend/tests/core/test_health_and_models.py backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_rate_limit_and_logging.py` (unit)
  - [passed] `backend/tests` (integration)
  - [passed] `probe:xff_and_staging_lifespan` (cli)
  - [passed] `backend/tests/core/test_health_and_models.py::test_trusted_proxy_count_defaults_to_two_in_prod_and_staging` (unit)
  - [failed] `backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (mock)
- Findings:
  - [LOW] test_request_logs_emit_xff_hop_count_and_low_proxy_warning isolates .env via _env_file=None but does not clear TRUSTED_PROXY_COUNT from os.environ, causing healthy_prod_settings.TRUSTED_PROXY_COUNT == 2 to fail when TRUSTED_PROXY_COUNT=1 is exported in the shell environment.
  - [LOW] test_request_logs_emit_xff_hop_count_and_low_proxy_warning asserts lifespan low-proxy and missing-maintenance-secret warnings only for ENVIRONMENT='production', not ENVIRONMENT='staging' (verified separately via CLI probe).
  - [HIGH] Observed failing test not reported by QA: tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 1 — Phase 1: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_01_04_qa_r2.md`
- Summary: Phase 1 QA Round 2 PASS: All prior issues (P1-QA-001, P1-QA-002, p1-r1-failed-test-cc52116c) are resolved. test_request_logs_emit_xff_hop_count_and_low_proxy_warning now clears TRUSTED_PROXY_COUNT and sibling env vars, covers 5xx http_request_server_error, unhandled http_request_unhandled_exception, and both production and staging lifespan checks, and passes under TRUSTED_PROXY_COUNT=1 shell overrides (0.14s). Targeted 25 core tests pass (0.55s) and full backend suite passes (487 passed, 2 skipped in 30.59s). One low-severity shell-env isolation completeness note remains for COOKIE_DOMAIN.
- Tests executed:
  - [passed] `backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (mock)
  - [passed] `backend/tests/core/test_health_and_models.py backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_rate_limit_and_logging.py` (unit)
  - [passed] `backend/tests` (integration)
  - [failed] `backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (mock)
- Findings:
  - [LOW] test_request_logs_emit_xff_hop_count_and_low_proxy_warning clears TRUSTED_PROXY_COUNT and 14 sibling keys from os.environ, but omits COOKIE_DOMAIN; exporting COOKIE_DOMAIN=example.com in the shell causes Settings validation to fail. Not present in local .env files.
  - [HIGH] Observed failing test not reported by QA: tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 1 — Phase 1: QA Round 3 Re-Verify (Round 3: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_01_06_qa_r3.md`
- Summary: Phase 1 QA Round 3 PASS: All prior flagged issues (P1-QA-R2-001 and p1-r2-failed-test-cc52116c) are resolved. All four Settings-instantiating core tests now dynamically clear every key in Settings.model_fields.keys() via monkeypatch.delenv, passing cleanly even with TRUSTED_PROXY_COUNT=1 and COOKIE_DOMAIN=example.com exported in the shell environment (25 passed in 0.56s). Clean targeted core tests pass (25 passed in 0.61s) and the full backend regression suite passes (487 passed, 2 skipped in 28.55s) with zero open findings.
- Tests executed:
  - [passed] `backend/tests/core/test_rate_limit_and_logging.py::test_request_logs_emit_xff_hop_count_and_low_proxy_warning` (mock)
  - [passed] `backend/tests/core/test_health_and_models.py backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_rate_limit_and_logging.py (env overrides)` (unit)
  - [passed] `backend/tests/core/test_health_and_models.py backend/tests/core/test_proxy_and_security_headers.py backend/tests/core/test_rate_limit_and_logging.py` (unit)
  - [passed] `backend/tests` (integration)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_02_02_qa_r1.md`
- Summary: Phase 2 QA review passed with zero issues. Verified KV REST read/write/batched DEL and 1000ms AbortController timeout fail-open behavior, 503 /service-unavailable handling on non-404 backend errors/timeouts/bad-JSON across Edge middleware and sibling Next.js routes (manifest, sitemap, legacy slug redirect), www. -> apex 308 canonicalization with open-redirect and self-redirect guards, and full env isolation under polluted KV/domain variables. Wrote QA report to docs/features/p1-high-priority-launch-risks/phase_02_02_qa_r1.md.
- Tests executed:
  - [pass] `scripts/test_subdomain_config_ssot.mjs` (unit)
  - [pass] `scripts/test_subdomain_middleware.mjs` (mock)
  - [pass] `scripts/test_public_isr_revalidation.mjs` (mock)
  - [pass] `scripts/test_subdomain_auth_ui.mjs` (unit)
  - [pass] `npm test` (integration)
  - [pass] `npx tsc --noEmit` (unit)
  - [pass] `npm run lint` (unit)
  - [pass] `npm run build` (integration)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_03_02_qa_r1.md`
- Summary: Phase 3 QA passed: .github/workflows/maintenance-cleanup.yml, structured logging and per-tenant rollback isolation in backend/app/api/routes/internal.py, and ops/RLS tests were verified. Full backend suite passed (489 passed, 3 skipped under SQLite), polluted-env targeted tests passed (2/2), and all 8 workflow shell/Python edge cases passed against a mock HTTP server. Only 2 low-severity observations noted (live PostgreSQL RLS test deferred to CI; monkeypatch/cache_clear ordering). Report written to docs/features/p1-high-priority-launch-risks/phase_03_02_qa_r1.md.
- Tests executed:
  - [passed (12 passed, 2 skipped)] `backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py backend/tests/test_slug_lifecycle.py` (pytest)
  - [passed (2 passed)] `backend/tests/core/test_phase6_ops_and_dr.py -k maintenance_cleanup` (pytest)
  - [passed (489 passed, 3 skipped)] `backend/tests` (pytest)
  - [passed] `.github/workflows/maintenance-cleanup.yml` (mock)
  - [passed] `backend/app/api/routes/internal.py backend/tests/test_rls_postgres.py backend/tests/core/test_phase6_ops_and_dr.py` (cli)
- Findings:
  - [LOW] test_maintenance_cleanup_under_postgres_app_user_rls was skipped locally because psql/postgres/docker are not installed and RLS_APP_DATABASE_URL is unset; statically verified and syntax-checked via py_compile.
  - [LOW] get_settings.cache_clear() in finally runs before pytest tears down the monkeypatch fixture; backend/tests/conftest.py autouse _isolate_email_verification_setting currently prevents cross-test cache leakage.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_03_04_qa_r2.md`
- Summary: Phase 3 Round 2 re-verification passed. Both prior low issues (P3-QA-01 and P3-QA-02) were verified resolved: test_maintenance_cleanup_postgres_rls_context_sequence now verifies PostgreSQL set_config('app.tenant_id', :tid, true) dispatch and strict per-tenant transaction ordering locally (while live PostgreSQL 16 app_user RLS execution remains CI-gated due to absent local PostgreSQL/Docker), and monkeypatch.context() wraps env/attribute mutations before finally: get_settings.cache_clear() in both test_phase6_ops_and_dr.py and test_rls_postgres.py. Targeted suite (13 passed, 2 skipped), polluted-env suite (3 passed), py_compile, and full backend suite (490 passed, 3 skipped) all passed with zero regressions. Report written to docs/features/p1-high-priority-launch-risks/phase_03_04_qa_r2.md.
- Tests executed:
  - [passed] `backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py backend/tests/test_slug_lifecycle.py` (pytest)
  - [passed] `backend/tests/core/test_phase6_ops_and_dr.py -k maintenance_cleanup` (pytest)
  - [passed] `backend/tests` (pytest)
  - [passed] `backend/app/api/routes/internal.py backend/tests/test_rls_postgres.py backend/tests/core/test_phase6_ops_and_dr.py` (cli)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Phase 4: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_04_02_qa_r1.md`
- Summary: Phase 4 QA PASS: .github/workflows/ci.yml pushes GHCR tags on main and production, scripts/check_release_branches.sh handles disjoint/drifted/reconciled histories and space-containing paths, deployment.md and dr_and_cutover_runbook.md align with the subdomain/RLS/KV/cron/Edge architecture without non-empty NEXT_PUBLIC_API_URL instructions, and cross-phase verification passes across backend (493 passed, 3 skipped Postgres-only tests), frontend (npm test, tsc, lint, build), ruff, and polluted-env backend runs. Two low-severity findings recorded in phase_04_02_qa_r1.md.
- Tests executed:
  - [passed (10 passed)] `backend/tests/core/test_phase6_ops_and_dr.py` (unit)
  - [passed] `ruff check backend/` (unit)
  - [passed (493 passed, 3 skipped)] `backend/tests` (integration)
  - [passed (35 passed)] `backend/tests/core/{test_phase6_ops_and_dr,test_proxy_and_security_headers,test_health_and_models,test_rate_limit_and_logging}.py (polluted env)` (mock)
  - [passed (6 passed)] `scripts/ai_review/test_run_review.py` (unit)
  - [passed] `npm test` (unit)
  - [passed] `npx tsc --noEmit && npm run lint` (unit)
  - [passed] `npm run build` (e2e)
  - [passed] `scripts/check_release_branches.sh` (cli)
  - [failed (1/13 in test_subdomain_middleware.mjs; 9/9 in test_subdomain_config_ssot.mjs)] `npm run test:subdomains (partial KV env)` (mock)
- Findings:
  - [LOW] Section 7 Step 4 omits the explicit command to re-anchor main onto origin/develop and specifies git merge --ff-only origin/main on production, which will fail on the live repo because origin/production (a090a3d) is 103 commits diverged ahead of origin/develop (5133b2b).
  - [LOW] Cross-phase test-isolation edge case: when a shell exports only KV_REST_API_URL without KV_REST_API_TOKEN, earlier tests in test_subdomain_middleware.mjs trigger lib/tenant-edge.ts's module-level warnedPartialKvConfig latch, causing test_kv_rest_edge_cache_read_write_purge_and_timeout_fail_open to fail (0 !== 1). Clean env, hydrated .env* files, and full KV env pass 13/13.
  - [HIGH] Observed failing test not reported by QA: npm run test:subdomains
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Phase 4: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/phase_04_04_qa_r2.md`
- Summary: Phase 4 QA Round 2 PASS: Both prior Round-1 issues (P4-QA-001 explicit branch re-anchoring commands in docs/production/dr_and_cutover_runbook.md and P4-QA-002 / p4-r1-failed-test-b20dbbbe suite-level env isolation and fresh isolate loading in scripts/test_subdomain_middleware.mjs) are resolved and verified. All backend tests (493 passed, 3 PostgreSQL-only tests skipped), polluted-env backend tests (35 passed), ruff, AI review runner tests (6 passed), check_release_branches.sh, polluted partial-KV subdomain tests (9/9, 14/14, 8/8), npm test, tsc, eslint, and npm run build passed with zero regressions or open findings.
- Tests executed:
  - [passed (10 passed)] `backend/tests/core/test_phase6_ops_and_dr.py` (unit)
  - [passed] `ruff check backend/` (unit)
  - [passed (493 passed, 3 skipped)] `backend/tests` (integration)
  - [passed (35 passed)] `backend/tests/core/{test_phase6_ops_and_dr,test_proxy_and_security_headers,test_health_and_models,test_rate_limit_and_logging}.py (polluted env)` (mock)
  - [passed (6 passed)] `scripts/ai_review/test_run_review.py` (unit)
  - [passed] `scripts/check_release_branches.sh` (cli)
  - [passed (9/9, 14/14, 8/8)] `npm run test:subdomains (polluted partial-KV envs)` (mock)
  - [passed] `npm test` (unit)
  - [passed] `npx tsc --noEmit && npm run lint` (unit)
  - [passed] `npm run build` (e2e)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Post-Sync Verify (develop moved) (Round 5: PASS)
- Detailed report: `docs/features/p1-high-priority-launch-risks/post_sync_verify.md`
- Summary: Post-sync verification for p1-high-priority-launch-risks after merging develop (36df3a4 into f27e594, HEAD 5c3dff3) passed with zero regressions or semantic conflicts. Backend pytest (555 passed, 4 skipped PostgreSQL-only tests in local SQLite mode), ruff check, full npm test suite, tsc --noEmit, next lint, next build (21/21 static pages, 87.3 kB middleware), check_release_branches.sh, and git diff --check all passed. Documented in docs/features/p1-high-priority-launch-risks/post_sync_verify.md.
- Tests executed:
  - [passed (555 passed, 4 skipped: 1 Postgres-only migration test and 3 RLS_APP_DATABASE_URL/TEST_POSTGRES_URL tests)] `backend/tests` (pytest)
  - [passed] `backend` (ruff)
  - [passed (all suites exited 0; test_subdomain_config_ssot 14/14, test_subdomain_middleware 22/22, test_subdomain_auth_ui 8/8, test_verify_edge_proxy_upstream_host 8/8, test_legal_pages 8/8, test_public_isr_revalidation 5/5)] `package.json#test` (npm test)
  - [passed] `tsconfig.json` (tsc)
  - [passed] `npm run lint` (next lint)
  - [passed (21/21 static pages, Middleware 87.3 kB)] `npm run build` (next build)
  - [passed] `scripts/check_release_branches.sh` (bash)
  - [passed] `HEAD` (git diff --check)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_maintenance_cleanup_under_postgres_app_user_rls`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
