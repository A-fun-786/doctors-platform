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
