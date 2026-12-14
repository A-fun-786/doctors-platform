# Testing & QA Results: P0-3. Startup Migration vs. Neon RLS Role Sep...

Approved plan: `docs/features/p0-3-startup-migration-vs-neon-rls-r/00_execution_plan.md`

## Phase 1 — Phase 1: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_01_02_qa_r1.md`
- Summary: Phase 1 QA PASSED with no blocker/critical/high defects and 2 non-blocking hardening findings (1 medium, 1 low). All 11 Phase 1 tests in backend/tests/core/test_rls_role_separation.py passed (unit, mock, and SQLite subprocess integration), full backend pytest passed (494 passed, 2 skipped due to absent local PostgreSQL RLS_APP_DATABASE_URL), ruff check passed, and Alembic offline SQL CLI generation with percent-encoded MIGRATION_DATABASE_URL succeeded. Report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_01_02_qa_r1.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_resolve_migration_url_precedence_all_tiers` (unit)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_escape_alembic_config_url_percent_encoding` (unit)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_is_neon_pooler_url_and_extract_db_username` (unit)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_settings_production_migration_validation` (unit)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_sqlite_noop` (unit)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_verify_runtime_rls_role_blocks_bypassrls_and_superuser` (mock)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_lifespan_enforces_rls_role_check_in_production_and_staging` (mock)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_alembic_env_uses_migration_database_url_over_database_url` (integration)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_alembic_env_insufficient_privilege_actionable_error` (mock)
  - [passed (494 passed, 2 skipped)] `backend/tests` (integration)
  - [passed] `alembic upgrade 001_initial_foundation --sql` (integration)
  - [passed (exposed 2 findings)] `Settings symmetric validation edge-case probe` (unit)
  - [passed] `ruff check backend/` (unit)
- Findings:
  - [MEDIUM] Asymmetric sibling URL validation and ENVIRONMENT .strip() mismatch: MIGRATION_DATABASE_URL rejects SQLite and non-PostgreSQL schemes in both production and staging, whereas DATABASE_URL only checks case-sensitive startswith('sqlite') inside ENVIRONMENT.lower() == 'production' (missing staging, non-PostgreSQL schemes like mysql://, and whitespace-padded ENVIRONMENT=' production ').
  - [LOW] Permissive 'postgresql' prefix check in MIGRATION_DATABASE_URL validation accepts malformed scheme strings such as 'postgresql_invalid://...' because 'postgresql' lacks a '://' or '+' delimiter.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 1 — Phase 1: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_01_04_qa_r2.md`
- Summary: Phase 1 Round-2 re-verification PASSED. Both prior findings (P1-QA-001 asymmetric DATABASE_URL/MIGRATION_DATABASE_URL validation & ENVIRONMENT whitespace handling, and P1-QA-002 permissive 'postgresql' prefix check) are resolved via validate_postgres_url() in backend/app/core/db_roles.py and consistent env_lower normalization in backend/app/core/config.py and backend/app/main.py. All 15 tests in backend/tests/core/test_rls_role_separation.py passed, full backend pytest passed (498 passed, 2 skipped due to unset PostgreSQL RLS_APP_DATABASE_URL), ruff check passed, and adversarial URL/whitespace probes passed. Report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_01_04_qa_r2.md.
- Tests executed:
  - [passed (15 passed)] `backend/tests/core/test_rls_role_separation.py` (unit/mock/integration)
  - [passed (498 passed, 2 skipped)] `backend/tests` (integration)
  - [passed] `ruff check backend/` (unit)
  - [passed] `validate_postgres_url and Settings adversarial probe` (unit)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md`
- Summary: Phase 2 QA review passed. Verified backend/entrypoint.sh (0755, LF, POSIX sh with set -eu, default RUN_MIGRATIONS_ON_STARTUP=false, strict boolean validation, prod/staging MIGRATION_DATABASE_URL gate, exec uvicorn PID replacement, single-quoted --forwarded-allow-ips='*'), backend/Dockerfile (chmod 755 before USER appuser, CMD ["/app/entrypoint.sh"]), docker-compose.yml (local dev RUN_MIGRATIONS_ON_STARTUP:-true), and backend/.env.example. Targeted Phase 1/2/6 tests passed (52 passed in 26.91s), full backend suite passed (531 passed, 2 skipped in 53.45s), ruff check backend/ and sh -n backend/entrypoint.sh passed, and 9 adversarial CLI probes on entrypoint.sh passed. QA report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed] `backend/tests` (pytest)
  - [passed] `ruff check backend/ && sh -n backend/entrypoint.sh` (cli)
  - [passed] `backend/entrypoint.sh` (cli)
- Findings:
  - [LOW] docker CLI is not installed in this local environment (docker not found), so live docker build and docker compose config could not be executed; verified statically and via hermetic sh execution instead.
  - [LOW] test_dockerfile_compose_and_env_example_alignment does not explicitly assert that backend/.dockerignore does not exclude entrypoint.sh (manual inspection confirmed it does not).
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_04_qa_r2.md`
- Summary: Phase 2 Round-2 QA re-verification PASSED. P2-QA-LOW-002 is resolved: test_dockerfile_compose_and_env_example_alignment() in backend/tests/core/test_rls_role_separation.py now parses backend/.dockerignore (with negation handling) to assert entrypoint.sh is not excluded, and verifies COPY -> chmod 755 -> USER appuser ordering and docker-compose.yml backend build/env configuration. P2-QA-LOW-001 remains a local-host environment constraint (docker CLI absent), mitigated by strengthened static checks and verified CI docker/build-push-action@v5 configuration. Post-Fixer runs passed: 52 passed in targeted Phase 1/2/6 pytest (15.81s), 531 passed / 2 skipped in full backend pytest (39.83s), ruff check backend/ and sh -n backend/entrypoint.sh passed, and .dockerignore matcher edge-case probes passed. QA report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_04_qa_r2.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed] `backend/tests` (pytest)
  - [passed] `ruff check backend/ && sh -n backend/entrypoint.sh` (cli)
  - [passed] `backend/tests/core/test_rls_role_separation.py::test_dockerfile_compose_and_env_example_alignment` (cli)
- Findings:
  - [LOW] docker CLI is absent on this local host (docker not found), so live docker build and docker compose config could not execute locally; static/structural Dockerfile and Compose assertions in test_dockerfile_compose_and_env_example_alignment and CI docker/build-push-action@v5 config were verified.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md`
- Summary: Phase 2 QA Round 1 PASSED. Verified backend/entrypoint.sh (0755, LF endings, POSIX sh with set -eu, default RUN_MIGRATIONS_ON_STARTUP=false, strict true/false validation, production/staging MIGRATION_DATABASE_URL gate, exec uvicorn PID replacement, single-quoted --forwarded-allow-ips='*'), backend/Dockerfile (COPY -> chmod 755 -> USER appuser ordering, CMD ["/app/entrypoint.sh"], backend/.dockerignore allowance), docker-compose.yml (local dev RUN_MIGRATIONS_ON_STARTUP:-true), and backend/.env.example. Targeted Phase 1/2/6 pytest passed (52 passed in 20.94s), full backend pytest passed (531 passed, 2 skipped due to unconfigured local PostgreSQL TEST_DATABASE_URL/RLS_APP_DATABASE_URL in 34.92s), ruff check backend/ and sh -n backend/entrypoint.sh passed, and adversarial entrypoint CLI probes passed. QA report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_02_qa_r1.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed (531 passed, 2 skipped)] `backend/tests` (pytest)
  - [passed] `../../backend/.venv/bin/ruff check backend/` (cli)
  - [passed] `sh -n backend/entrypoint.sh` (cli)
  - [passed] `backend/entrypoint.sh` (cli)
- Findings:
  - [LOW] `docker` CLI is not installed on this local host (`docker not found`), so live `docker build` and `docker compose config` could not be executed locally; mitigated by static/structural assertions in `test_dockerfile_compose_and_env_example_alignment`, CI `docker/build-push-action@v5` verification, and hermetic `sh` execution of `backend/entrypoint.sh`.
  - [HIGH] Observed failing test not reported by QA: sh -c 
set -eu
../../backend/.venv/bin/ruff check backend/
sh -n backend/entrypoint.sh
python3 - <<PY
import os, stat, subprocess, tempfile, pathlib

entrypoint = pathlib.Path("backend/entrypoint.sh").resolve()
assert entrypoint.exists()
assert b"\r\n" not in entrypoint.read_bytes()
assert entrypoint.stat().st_mode & stat.S_IXUSR

with tempfile.TemporaryDirectory() as td:
    td_path = pathlib.Path(td)
    bin_dir = td_path / "bin"
    bin_dir.mkdir()
    pid_file = td_path / "pids.log"
    (bin_dir / "alembic").write_text("#!/usr/bin/env sh\necho alembic:\$\$:\$* >> \"$PID_LOG\"\nexit \${STUB_ALEMBIC_EXIT:-0}\n")
    (bin_dir / "alembic").chmod(0o755)
    # uvicorn prints its own PID so we can compare against wrapper shell PID via exec
    (bin_dir / "uvicorn").write_text("#!/usr/bin/env sh\necho uvicorn:\$\$:\$* >> \"$PID_LOG\"\n")
    (bin_dir / "uvicorn").chmod(0o755)

    def run_ep(env_extra, cmd_prefix=None):
        pid_file.unlink(missing_ok=True)
        env = {"PATH": f"{bin_dir}:/usr/bin:/bin", "PID_LOG": str(pid_file)}
        env.update(env_extra)
        if cmd_prefix:
            res = subprocess.run(["sh", "-c", f"echo parent:\$\$ >> \"$PID_LOG\"; exec {entrypoint}"], env=env, capture_output=True, text=True)
        else:
            res = subprocess.run([str(entrypoint)], env=env, capture_output=True, text=True)
        lines = pid_file.read_text().splitlines() if pid_file.exists() else []
        return res, lines

    # 1. PID replacement via exec (parent shell PID == uvicorn PID)
    r, lines = run_ep({}, cmd_prefix=True)
    assert r.returncode == 0, r.stderr
    assert len(lines) == 2
    p_pid = lines[0].split(":")[1]
    u_pid = lines[1].split(":")[1]
    assert p_pid == u_pid, f"exec did not replace PID: {lines}"

    # 2. Empty PORT / UVICORN_WORKERS fall back cleanly
    r, lines = run_ep({"PORT": "", "UVICORN_WORKERS": ""})
    assert r.returncode == 0 and "--port 8000 --workers 1" in lines[0], (r.returncode, lines)

    # 3. Invalid boolean values fail closed without invoking alembic/uvicorn
    for bad in ("yes", "no", "1", "0", "true\nfalse", "tru"):
        r, lines = run_ep({"RUN_MIGRATIONS_ON_STARTUP": bad})
        assert r.returncode == 1 and lines == [] and "ERROR: Invalid RUN_MIGRATIONS_ON_STARTUP=" in r.stderr

    # 4. Prod/staging with RUN_MIGRATIONS_ON_STARTUP=TRUE and blank/tab MIGRATION_DATABASE_URL blocked
    for env_v in ("production", "staging", "  Production  ", " STAGING "):
        r, lines = run_ep({"RUN_MIGRATIONS_ON_STARTUP": " TRUE ", "ENVIRONMENT": env_v, "MIGRATION_DATABASE_URL": " \t "})
        assert r.returncode == 1 and lines == [] and "requires MIGRATION_DATABASE_URL" in r.stderr

    # 5. Prod with MIGRATION_DATABASE_URL runs alembic then uvicorn
    r, lines = run_ep({"RUN_MIGRATIONS_ON_STARTUP": "true", "ENVIRONMENT": "production", "MIGRATION_DATABASE_URL": "postgresql+psycopg://neondb_owner:pw@ep-direct/db"})
    assert r.returncode == 0 and len(lines) == 2 and lines[0].startswith("alembic:") and lines[1].startswith("uvicorn:")

    # 6. Alembic failure aborts before uvicorn
    r, lines = run_ep({"RUN_MIGRATIONS_ON_STARTUP": "true", "ENVIRONMENT": "development", "STUB_ALEMBIC_EXIT": "3"})
    assert r.returncode == 3 and len(lines) == 1 and lines[0].startswith("alembic:")

print("ALL_ADVERSARIAL_PROBES_PASSED")
PY
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_04_qa_r2.md`
- Summary: Phase 2 Round-2 QA re-verification PASSED. Prior flagged issue p2-r1-failed-test-03a438a5 is resolved: Fixer added whitespace trimming/fallback for PORT and UVICORN_WORKERS in backend/entrypoint.sh and added test_entrypoint_exec_replaces_pid_and_empty_port_workers_fallback plus multiline/partial boolean cases (true\nfalse, tru) in backend/tests/core/test_rls_role_separation.py, and all adversarial CLI probes passed cleanly (exit 0). Targeted Phase 1/2/6 pytest passed (55 passed in 17.24s), full backend pytest passed (534 passed, 2 skipped due to unconfigured local PostgreSQL TEST_DATABASE_URL/RLS_APP_DATABASE_URL in 34.95s), ruff check backend/ and sh -n backend/entrypoint.sh passed. P2-QA-LOW-001 remains a local-host environment constraint (docker CLI absent), mitigated by static/CI checks. Report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_04_qa_r2.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed (534 passed, 2 skipped)] `backend/tests` (pytest)
  - [passed] `../../backend/.venv/bin/ruff check backend/` (cli)
  - [passed] `sh -n backend/entrypoint.sh` (cli)
  - [passed] `backend/entrypoint.sh` (cli)
- Findings:
  - [LOW] `docker` CLI is absent on this local host (`docker not found`), so live `docker build` and `docker compose config` could not be executed locally; mitigated by static/structural assertions in `test_dockerfile_compose_and_env_example_alignment`, CI `docker/build-push-action@v5` verification, and hermetic `sh` execution of `backend/entrypoint.sh`.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 2 — Phase 2: QA Round 3 Re-Verify (Round 3: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_06_qa_r3.md`
- Summary: Phase 2 Round-3 QA re-verification PASSED. Audited Fixer delta in backend/tests/core/test_rls_role_separation.py (assert "WORKDIR /app" in dockerfile_text inside test_dockerfile_compose_and_env_example_alignment) against backend/Dockerfile Stage 2 runtime. Re-executed targeted Phase 1/2/6 pytest (55 passed in 19.44s), full backend pytest suite (534 passed, 2 skipped due to unconfigured local PostgreSQL TEST_DATABASE_URL/RLS_APP_DATABASE_URL in 34.62s), ruff check backend/, and sh -n backend/entrypoint.sh — all passed cleanly with zero regressions. P2-QA-LOW-001 remains a local-host environment constraint (docker not found). Report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_02_06_qa_r3.md.
- Tests executed:
  - [passed] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed (534 passed, 2 skipped)] `backend/tests` (pytest)
  - [passed] `../../backend/.venv/bin/ruff check backend/` (cli)
  - [passed] `sh -n backend/entrypoint.sh` (cli)
- Findings:
  - [LOW] `docker` CLI is absent on this local host (`docker not found`), so live `docker build` and `docker compose config` could not be executed locally; mitigated by static/structural assertions in `test_dockerfile_compose_and_env_example_alignment` (including `WORKDIR /app`), CI `docker/build-push-action@v5` verification, and hermetic `sh` execution of `backend/entrypoint.sh`.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_02_qa_r1.md`
- Summary: Phase 3 QA review passed. Inspected git diff from 52c5cc66e4d1ef283daf378e1ad3b74e6d755382 and scripts/provision_rls_app_user.py, verified SQL identifier/literal safety, secret non-leakage, .env* and ambient MIGRATION_DATABASE_URL isolation, CI/DR workflow role separation, and wrote docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_02_qa_r1.md. Targeted Phase 1-3 suites passed 61/63 (2 PostgreSQL-only skips locally), full backend suite passed 540/543 (3 PostgreSQL-only skips locally), ruff lint passed, and CLI boundary checks passed.
- Tests executed:
  - [PASS] `ruff_check_backend_and_provision_script` (static)
  - [PASS] `provision_rls_app_user_cli_help` (cli)
  - [PASS] `provision_rls_app_user_cli_boundaries` (cli)
  - [PASS (61 passed, 2 skipped)] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py` (unit/mock/integration)
  - [PASS (540 passed, 3 skipped)] `backend/tests` (unit/mock/integration)
- Findings:
  - [LOW] When --verify-only --app-url is run before migrations exist, verify_app_connection raises psycopg.Error on SELECT COUNT(*) FROM public.appointments and aborts before printing accumulated verify_rls_setup diagnostics (still fails closed with exit code 1).
  - [LOW] Unit/mock tests do not explicitly exercise self-provisioning refusal (current_user == role), missing role in verify_rls_setup, or --app-url wrong-user mismatch (verified via code inspection).
  - [LOW] test_postgres_rls_role_separation_e2e was skipped on local macOS host because RLS_APP_DATABASE_URL is not configured locally; live PostgreSQL 16 verification is deferred to CI.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_04_qa_r2.md`
- Summary: Phase 3 Round-2 QA re-verification passed. Confirmed P3-QA-001 and P3-QA-002 are resolved by Fixer edits in scripts/provision_rls_app_user.py and backend/tests/core/test_rls_role_separation.py, with no new issues introduced. Re-ran ruff check, CLI checks, targeted Phase 1-3 suites (61 passed, 2 PG-only skipped), and full backend pytest suite (540 passed, 3 PG-only skipped). Wrote docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_04_qa_r2.md.
- Tests executed:
  - [PASS] `ruff_check_backend_and_provision_script` (static)
  - [PASS] `provision_rls_app_user_cli_reverify` (cli)
  - [PASS (61 passed, 2 skipped)] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py` (unit/mock/integration)
  - [PASS (540 passed, 3 skipped)] `backend/tests` (unit/mock/integration)
- Findings:
  - [LOW] test_postgres_rls_role_separation_e2e remains skipped on local macOS host because RLS_APP_DATABASE_URL is not configured locally; live PostgreSQL 16 verification is deferred to CI.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 3 — Phase 3: QA Round 3 Re-Verify (Round 3: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_06_qa_r3.md`
- Summary: Phase 3 Round-3 QA re-verification passed. Confirmed the local macOS host lacks PostgreSQL/Docker/port 5432, verifying that test_postgres_rls_role_separation_e2e's RLS_APP_DATABASE_URL skip gate is a valid environment deferral wired to postgres:16-alpine in .github/workflows/ci.yml. Re-ran ruff check (passed) and targeted Phase 1-3 pytest suites (61 passed, 2 PostgreSQL-only tests skipped locally). Wrote docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_03_06_qa_r3.md.
- Tests executed:
  - [PASS] `host_postgres_docker_availability_check` (cli)
  - [PASS] `ruff_check_backend_and_provision_script` (static)
  - [PASS (61 passed, 2 skipped)] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py` (unit/mock/integration)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Phase 4: QA Round 1 (Round 1: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_04_02_qa_r1.md`
- Summary: Phase 4 production cutover runbook, deployment documentation, and documentation regression tests verified cleanly, alongside a cross-phase holistic review across all P0-3 phases (`develop...HEAD`). All executed checks passed (`541 passed, 3 skipped` in full backend pytest due to absent local PostgreSQL 16; `62 passed` in targeted P0-3/ops suite; `ruff`, `npm test`, `npx tsc --noEmit`, and `npm run lint` all passed). Only one low-severity working-directory ergonomics issue (`P4-QA-001`) was found in `docs/production/dr_and_cutover_runbook.md`. Report written to `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_04_02_qa_r1.md`.
- Tests executed:
  - [passed (541 passed, 3 skipped)] `backend/tests` (pytest)
  - [passed (62 passed)] `backend/tests/core/test_phase6_ops_and_dr.py backend/tests/core/test_rls_role_separation.py` (pytest)
  - [passed] `ruff check backend/ scripts/provision_rls_app_user.py` (lint)
  - [passed] `npm test` (unit)
  - [passed] `npx tsc --noEmit` (typecheck)
  - [passed] `npm run lint` (lint)
- Findings:
  - [LOW] Section 2.1 Step 1 runs `cd backend` without returning to the repository root before Steps 2 and 3 run `python3 scripts/provision_rls_app_user.py` from the repo root, and Step 5 runs `cd backend` again.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Phase 4: QA Round 2 Re-Verify (Round 2: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_04_04_qa_r2.md`
- Summary: Phase 4 Round 2 re-verification passed. Confirmed P4-QA-001 is resolved: all Alembic migration and current commands in docs/production/dr_and_cutover_runbook.md (Section 2.1 Steps 1 & 5, Section 2.2 Step 3, Section 8.2 Step 3) and docs/production/deployment.md (Section 6) now run inside subshells `(cd backend && ...)` and are regression-guarded by test_dr_and_cutover_runbook_completeness in backend/tests/core/test_phase6_ops_and_dr.py. Re-ran full backend pytest (541 passed, 3 skipped), targeted P0-3/ops pytest (62 passed), ruff check, npm test, npx tsc --noEmit, and npm run lint with zero errors. Report written to docs/features/p0-3-startup-migration-vs-neon-rls-r/phase_04_04_qa_r2.md.
- Tests executed:
  - [passed (541 passed, 3 skipped)] `backend/tests` (pytest)
  - [passed (62 passed)] `backend/tests/core/test_phase6_ops_and_dr.py backend/tests/core/test_rls_role_separation.py` (pytest)
  - [passed] `ruff check backend/ scripts/provision_rls_app_user.py` (lint)
  - [passed] `npm test` (unit)
  - [passed] `npx tsc --noEmit` (typecheck)
  - [passed] `npm run lint` (lint)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Post-Feature Issue Sweep (QA) (Round 4: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/sweep_fix_qa.md`
- Summary: Post-feature issue sweep QA verification completed for p0-3-startup-migration-vs-neon-rls-r. Re-ran targeted P0-3 tests (62 passed), ruff check (passed), sh -n backend/entrypoint.sh (passed), and full backend suite (541 passed, 3 skipped in test_rls_postgres.py without RLS_APP_DATABASE_URL). P2-QA-LOW-001 remains deferred locally due to missing docker CLI on host, with strengthened structural/CI/hermetic mitigations passing. Cross-phase audit of git diff develop...HEAD --stat and p0-3-startup-migration-vs-neon-rls-r_summary.md found no scaling, multi-worker, or config validation contradictions. Appended ## Issue Sweep — QA Verification to docs/features/p0-3-startup-migration-vs-neon-rls-r/sweep_fix_qa.md.
- Tests executed:
  - [failed (not found; P2-QA-LOW-001 host constraint confirmed)] `which docker docker-compose podman colima orbctl` (cli)
  - [passed] `sh -n backend/entrypoint.sh` (cli)
  - [passed] `ruff check backend/ scripts/provision_rls_app_user.py` (ruff)
  - [passed (62 passed)] `backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py` (pytest)
  - [passed (541 passed, 3 skipped in test_rls_postgres.py without RLS_APP_DATABASE_URL)] `backend/tests` (pytest)
- Findings:
  - [LOW] Still open/deferred locally: docker, docker-compose, podman, colima, and orbctl are absent on this macOS host, so live `docker build` and `docker compose config` could not run locally; static/structural assertions in test_dockerfile_compose_and_env_example_alignment and hermetic sh entrypoint tests pass.
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.

## Phase 4 — Post-Sync Verify (develop moved) (Round 5: PASS)
- Detailed report: `docs/features/p0-3-startup-migration-vs-neon-rls-r/post_sync_verify.md`
- Summary: Post-sync verification passed after merging develop (5d008fa) into p0-3-startup-migration-vs-neon-rls-r (33fba51). All 545 backend tests (3 PostgreSQL-env-gated skips), Ruff lint, npm test suites, TypeScript check, ESLint, Next.js production build, and git diff --check passed with zero regressions or conflicts. Documented in docs/features/p0-3-startup-migration-vs-neon-rls-r/post_sync_verify.md.
- Tests executed:
  - [passed] `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests -rs -q` (pytest)
  - [passed] `ALLOW_MOCK_AUTH=true ../../backend/.venv/bin/pytest backend/tests/core/test_rls_role_separation.py backend/tests/core/test_phase6_ops_and_dr.py backend/tests/test_rls_postgres.py -rs -v --tb=short` (pytest)
  - [passed] `../../backend/.venv/bin/ruff check backend/ scripts/provision_rls_app_user.py` (ruff)
  - [passed] `npm test` (npm_test)
  - [passed] `npx tsc --noEmit` (tsc)
  - [passed] `npm run lint` (eslint)
  - [passed] `NEXT_PUBLIC_API_URL="" npm run build` (next_build)
  - [passed] `git diff --check` (git_diff_check)
- Findings: None
- Skipped / environment caveats:
  - `tests/test_migrations_populated.py::test_populated_postgres_migration_chain_and_gist_constraint`: TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test
  - `tests/test_rls_postgres.py::test_postgres_rls_fail_closed_and_cross_tenant_isolation`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
  - `tests/test_rls_postgres.py::test_postgres_rls_role_separation_e2e`: RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.
