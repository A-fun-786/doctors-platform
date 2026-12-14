from datetime import datetime, timedelta, timezone
import json
import os
import shutil
import socket
import subprocess
import sys
import textwrap
import time
import urllib.request
import uuid
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = REPO_ROOT / "backend"
LOAD_TEST_JS = REPO_ROOT / "scripts" / "load-test.js"
VERIFY_DR_SH = REPO_ROOT / "scripts" / "verify_dr_restore.sh"
CI_YML = REPO_ROOT / ".github" / "workflows" / "ci.yml"
DR_BACKUP_YML = REPO_ROOT / ".github" / "workflows" / "dr-backup.yml"
MAINTENANCE_CLEANUP_YML = REPO_ROOT / ".github" / "workflows" / "maintenance-cleanup.yml"
RUNBOOK_MD = REPO_ROOT / "docs" / "production" / "dr_and_cutover_runbook.md"


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_ci_and_dr_workflow_yaml_validation():
    """Validate ci.yml and dr-backup.yml YAML syntax, triggers, secret guards, and DR restore steps."""
    assert CI_YML.exists(), f"Missing {CI_YML}"
    assert DR_BACKUP_YML.exists(), f"Missing {DR_BACKUP_YML}"

    ci_data = yaml.safe_load(CI_YML.read_text(encoding="utf-8"))
    dr_data = yaml.safe_load(DR_BACKUP_YML.read_text(encoding="utf-8"))

    # PyYAML parses unquoted `on:` as boolean True
    ci_on = ci_data.get("on", ci_data.get(True))
    assert set(ci_on["push"]["branches"]) == {"main", "develop", "production"}
    assert set(ci_on["pull_request"]["branches"]) == {"main", "develop", "production"}
    ci_text = CI_YML.read_text(encoding="utf-8")
    assert "alembic upgrade head" in ci_text
    assert "alembic check" in ci_text

    dr_on = dr_data.get("on", dr_data.get(True))
    assert "schedule" in dr_on and any("cron" in entry for entry in dr_on["schedule"])
    assert "workflow_dispatch" in dr_on

    jobs = dr_data["jobs"]
    assert "backup-to-r2" in jobs
    assert "verify-restore" in jobs

    dr_text = DR_BACKUP_YML.read_text(encoding="utf-8")
    assert "--format=custom" in dr_text
    assert "--no-owner" in dr_text
    assert "refs/heads/production" in dr_text
    assert "Skipping DR backup" in dr_text
    assert "timedelta(days=30)" in dr_text
    assert "postgres:16-alpine" in dr_text
    assert "./scripts/verify_dr_restore.sh" in dr_text
    assert "--rto-threshold-seconds 900" in dr_text
    # P6-QA-002: checksum file must record basename only, not /tmp/...
    assert '$(basename "${UPLOAD_PATH}")' in dr_text


def test_dr_and_cutover_runbook_completeness():
    """Verify the production cutover & DR runbook covers all required infrastructure milestones."""
    assert RUNBOOK_MD.exists(), f"Missing {RUNBOOK_MD}"
    text = RUNBOOK_MD.read_text(encoding="utf-8")
    required_markers = [
        "-pooler",
        "PITR",
        "REDIS_URL",
        "redis_cache_unavailable",
        "slot_cache:*",
        "slug_cache:*",
        "slot_ver:*",
        "slug_ver:global",
        "STORAGE_BACKEND",
        "S3_PUBLIC_CUSTOM_DOMAIN",
        "UVICORN_WORKERS",
        "REVALIDATE_SECRET",
        "FRONTEND_REVALIDATE_URL",
        "RUN_MIGRATIONS_ON_STARTUP",
        "main",
        "develop",
        "production",
        "verify_dr_restore.sh",
        "RTO",
        "scripts/load-test.js",
        "EXPECTED_SHA=",
    ]
    for marker in required_markers:
        assert marker in text, f"Runbook missing required topic/marker: {marker}"

    # P6-QA-002 & P6-QA-004: Ensure stale broken instructions/keys are absent
    assert "sha256sum -c /tmp/restore.dump.enc.sha256" not in text
    assert "`redis_unavailable`" not in text
    assert "`slots:*`" not in text


def test_verify_dr_restore_script_dry_check(tmp_path):
    """
    Integration test for scripts/verify_dr_restore.sh:
    - Validates bash syntax & CLI help.
    - Exercises full pg_dump -> pg_restore --list -> CREATE DATABASE -> pg_restore -> alembic current ->
      table row counts -> cleanup trap cycle using a hermetic mock PostgreSQL toolchain.
    - Verifies trap cleanup still drops ephemeral DBs and removes temp dumps on failure.
    - Verifies RTO threshold enforcement.
    """
    assert VERIFY_DR_SH.exists()
    assert os.access(VERIFY_DR_SH, os.X_OK), "verify_dr_restore.sh must be executable"

    syntax_res = subprocess.run(["bash", "-n", str(VERIFY_DR_SH)], capture_output=True, text=True)
    assert syntax_res.returncode == 0, syntax_res.stderr

    help_res = subprocess.run([str(VERIFY_DR_SH), "--help"], capture_output=True, text=True)
    assert help_res.returncode == 0
    assert "--rto-threshold-seconds" in help_res.stdout

    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    log_file = tmp_path / "tool_invocations.log"

    def _write_exec(name: str, body: str) -> None:
        p = bin_dir / name
        p.write_text("#!/usr/bin/env bash\nset -euo pipefail\n" + body, encoding="utf-8")
        p.chmod(0o755)

    _write_exec(
        "pg_dump",
        f"""
echo "pg_dump $*" >> "{log_file}"
out_file=""
for arg in "$@"; do
  case "$arg" in
    --file=*) out_file="${{arg#--file=}}" ;;
  esac
done
printf 'PGDMP_TEST_ARCHIVE\\n' > "${{out_file}}"
""",
    )

    _write_exec(
        "pg_restore",
        f"""
echo "pg_restore $*" >> "{log_file}"
if [[ "$*" == *"--list"* ]]; then
  echo "; Archive TOC"
  exit 0
fi
exit 0
""",
    )

    _write_exec(
        "psql",
        f"""
echo "psql $*" >> "{log_file}"
query=""
for ((i=1; i<=$#; i++)); do
  arg="${{@:i:1}}"
  if [[ "$arg" == "-c" ]]; then
    next_i=$((i+1))
    query="${{@:next_i:1}}"
  fi
done
if [[ "$query" == *"SELECT COUNT(*)"* ]]; then
  if [[ "$query" == *"alembic_version"* ]]; then
    echo "1"
  else
    echo "4"
  fi
fi
""",
    )

    _write_exec(
        "alembic",
        f"""
echo "alembic $*" >> "{log_file}"
echo "DB=${{DATABASE_URL:-}}" >> "{log_file}"
if [[ "${{MOCK_ALEMBIC_FAIL:-0}}" == "1" ]]; then
  echo "alembic check failed" >&2
  exit 1
fi
if [[ "${{MOCK_SLOW_SECONDS:-0}}" -gt 0 ]]; then
  sleep "${{MOCK_SLOW_SECONDS}}"
fi
echo "028_add_refresh_tokens (head)"
""",
    )

    env = os.environ.copy()
    env["PATH"] = f"{bin_dir}:{env['PATH']}"

    # 1. Success path with postgresql+psycopg:// URL normalization
    res_ok = subprocess.run(
        [
            str(VERIFY_DR_SH),
            "--source-url",
            "postgresql+psycopg://postgres:secret@localhost:5432/doctors_prod?sslmode=require",
            "--backend-dir",
            str(BACKEND_DIR),
            "--rto-threshold-seconds",
            "900",
        ],
        env=env,
        capture_output=True,
        text=True,
    )
    assert res_ok.returncode == 0, f"STDOUT:\n{res_ok.stdout}\nSTDERR:\n{res_ok.stderr}"
    assert "PASS: DR backup & restore verification succeeded." in res_ok.stdout

    invocations = log_file.read_text(encoding="utf-8")
    assert "pg_dump --format=custom --compress=9 --no-owner --no-privileges" in invocations
    assert "postgresql://postgres:secret@localhost:5432/doctors_prod?sslmode=require" in invocations
    assert "pg_restore --list" in invocations
    assert "CREATE DATABASE" in invocations
    assert "pg_restore --no-owner --no-privileges --exit-on-error" in invocations
    assert "alembic current" in invocations
    assert "DB=postgresql+psycopg://postgres:secret@localhost:5432/dr_verify_" in invocations
    assert "DROP DATABASE IF EXISTS" in invocations
    for table in (
        "alembic_version",
        "doctors",
        "tenants",
        "staff_members",
        "appointments",
        "schedule_entries",
        "refresh_tokens",
    ):
        assert f'SELECT COUNT(*) FROM "{table}"' in invocations

    # 2. Failure cleanup path: failing alembic must still trigger DROP DATABASE IF EXISTS
    log_file.unlink()
    env_fail = env.copy()
    env_fail["MOCK_ALEMBIC_FAIL"] = "1"
    res_fail = subprocess.run(
        [
            str(VERIFY_DR_SH),
            "--source-url",
            "postgresql://postgres:secret@localhost:5432/doctors_prod",
            "--backend-dir",
            str(BACKEND_DIR),
        ],
        env=env_fail,
        capture_output=True,
        text=True,
    )
    assert res_fail.returncode != 0
    fail_invocations = log_file.read_text(encoding="utf-8")
    assert "DROP DATABASE IF EXISTS" in fail_invocations

    # 3. RTO threshold exceeded failure path
    log_file.unlink()
    env_slow = env.copy()
    env_slow["MOCK_SLOW_SECONDS"] = "2"
    res_slow = subprocess.run(
        [
            str(VERIFY_DR_SH),
            "--source-url",
            "postgresql://postgres:secret@localhost:5432/doctors_prod",
            "--backend-dir",
            str(BACKEND_DIR),
            "--rto-threshold-seconds",
            "1",
        ],
        env=env_slow,
        capture_output=True,
        text=True,
    )
    assert res_slow.returncode != 0
    assert "exceeded RTO threshold" in res_slow.stderr

    # 4. P6-QA-003: --target-admin-url without trailing /dbname must preserve :port
    dump_file = tmp_path / "existing.dump"
    dump_file.write_text("PGDMP_EXISTING\n", encoding="utf-8")
    for admin_url, expected_ephemeral_prefix in [
        (
            "postgresql://postgres:secret@localhost:5432",
            "postgresql://postgres:secret@localhost:5432/dr_verify_",
        ),
        (
            "postgresql://postgres:secret@localhost:5432?sslmode=require",
            "postgresql://postgres:secret@localhost:5432/dr_verify_",
        ),
        (
            "postgresql://postgres:secret@localhost:5432/",
            "postgresql://postgres:secret@localhost:5432/dr_verify_",
        ),
    ]:
        log_file.unlink()
        res_no_db = subprocess.run(
            [
                str(VERIFY_DR_SH),
                "--dump-file",
                str(dump_file),
                "--target-admin-url",
                admin_url,
                "--backend-dir",
                str(BACKEND_DIR),
            ],
            env=env,
            capture_output=True,
            text=True,
        )
        assert res_no_db.returncode == 0, f"admin_url={admin_url}\nSTDERR:{res_no_db.stderr}"
        no_db_invocations = log_file.read_text(encoding="utf-8")
        assert expected_ephemeral_prefix in no_db_invocations
        assert f"psql {admin_url}" in no_db_invocations


def test_k6_multi_scenario_smoke_run(tmp_path):
    """
    E2E test for scripts/load-test.js:
    1. Validates JS syntax with `node --check`.
    2. Boots a real FastAPI uvicorn server backed by an isolated SQLite DB seeded with
       an active clinic (`dr-smith`), verified owner doctor, and staff practitioner.
    3. Executes all 4 k6 scenarios (`public_profile_and_slots`, `authenticated_calendar_month`,
       `concurrent_booking_contention`, `auth_login_storm`) in smoke mode against the live server
       and asserts expected statuses (200, 201 vs 409 on contention, 401/429 on login storm)
       with zero 5xx errors and valid SLA thresholds.
    """
    node_bin = shutil.which("node")
    assert node_bin is not None, "node is required to validate scripts/load-test.js"
    assert LOAD_TEST_JS.exists()

    syntax_res = subprocess.run([node_bin, "--check", str(LOAD_TEST_JS)], capture_output=True, text=True)
    assert syntax_res.returncode == 0, syntax_res.stderr

    db_path = tmp_path / "k6_smoke.db"
    db_url = f"sqlite:///{db_path}"

    # Seed isolated SQLite database for live uvicorn instance
    seed_script = textwrap.dedent(
        f"""
        import os
        os.environ["DATABASE_URL"] = {db_url!r}
        os.environ["ENVIRONMENT"] = "development"
        os.environ["ALLOW_MOCK_AUTH"] = "false"
        os.environ["JWT_SECRET_KEY"] = "test-phase6-k6-smoke-secret-minimum-32-chars"
        os.environ["BCRYPT_ROUNDS"] = "4"

        from sqlalchemy import create_engine
        from sqlalchemy.orm import sessionmaker
        from app.models.base import Base
        from app.models.doctor import Doctor
        from app.models.tenant import Tenant
        from app.models.staff import StaffMember
        from app.core.security import hash_password

        engine = create_engine({db_url!r}, connect_args={{"check_same_thread": False}})
        Base.metadata.create_all(bind=engine)
        SessionLocal = sessionmaker(bind=engine)
        db = SessionLocal()
        doctor = Doctor(
            email="k6.doctor@clinic.test",
            hashed_password=hash_password("StrongPass!123"),
            full_name="Dr. K6 Smoke",
            speciality="General Physician",
            auth_provider="email",
            email_verified=True,
            is_active=True,
        )
        db.add(doctor)
        db.commit()
        db.refresh(doctor)

        tenant = Tenant(
            doctor_id=doctor.id,
            slug="dr-smith",
            status="active",
            clinic_name="Dr Smith Clinic",
            service_appointment=True,
            service_video_consultation=True,
        )
        db.add(tenant)
        db.flush()
        staff = StaffMember(
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            full_name="Dr. K6 Smoke",
            phone="+919876543210",
            role="Doctor",
            department="Clinical",
            status="active",
            username="dr.k6@drsmith.gosmartclinic.com",
            can_login=False,
        )
        db.add(staff)
        db.commit()
        db.refresh(staff)
        print(str(staff.id))
        """
    )
    seed_env = os.environ.copy()
    seed_env["PYTHONPATH"] = str(BACKEND_DIR)
    seed_res = subprocess.run(
        [sys.executable, "-c", seed_script],
        cwd=str(BACKEND_DIR),
        env=seed_env,
        capture_output=True,
        text=True,
    )
    assert seed_res.returncode == 0, f"Seed failed:\n{seed_res.stderr}"
    staff_id = seed_res.stdout.strip().splitlines()[-1]

    port = _free_port()
    server_env = os.environ.copy()
    server_env["DATABASE_URL"] = db_url
    server_env["ENVIRONMENT"] = "development"
    server_env["ALLOW_MOCK_AUTH"] = "false"
    server_env["JWT_SECRET_KEY"] = "test-phase6-k6-smoke-secret-minimum-32-chars"
    server_env["BCRYPT_ROUNDS"] = "4"
    server_env["SENTRY_DSN"] = ""
    server_env["REDIS_URL"] = ""
    server_env["PYTHONPATH"] = str(BACKEND_DIR)

    server_proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(BACKEND_DIR),
        env=server_env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    try:
        base_url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 15.0
        ready = False
        while time.monotonic() < deadline:
            if server_proc.poll() is not None:
                out, err = server_proc.communicate()
                pytest.fail(f"Uvicorn exited prematurely: {out}\n{err}")
            try:
                with urllib.request.urlopen(f"{base_url}/health", timeout=1.0) as resp:
                    if resp.status == 200:
                        ready = True
                        break
            except Exception:
                time.sleep(0.2)
        assert ready, "Uvicorn did not become healthy within 15s"

        # Build Node 22 ESM loader + k6 runtime shim to execute scripts/load-test.js unmodified
        k6_shim_dir = tmp_path / "k6_shim"
        k6_shim_dir.mkdir()

        (k6_shim_dir / "k6_http.mjs").write_text(
            textwrap.dedent(
                """
                import { execFileSync } from 'node:child_process';

                const REQUEST_HELPER = `
                  const req = JSON.parse(await new Promise((res) => {
                    let data = '';
                    process.stdin.on('data', (c) => data += c);
                    process.stdin.on('end', () => res(data));
                  }));
                  const t0 = performance.now();
                  const r = await fetch(req.url, {
                    method: req.method,
                    headers: req.headers || {},
                    body: req.body ?? undefined,
                  });
                  const text = await r.text();
                  const duration = performance.now() - t0;
                  const headers = {};
                  for (const [k, v] of r.headers.entries()) {
                    headers[k] = v;
                  }
                  const setCookies = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [];
                  process.stdout.write(JSON.stringify({ status: r.status, body: text, headers, setCookies, duration }));
                `;

                function syncRequest(method, url, body = null, params = {}) {
                  const raw = execFileSync(process.execPath, ['--input-type=module', '-e', REQUEST_HELPER], {
                    input: JSON.stringify({ method, url, body, headers: params.headers || {} }),
                    encoding: 'utf8',
                  });
                  const parsed = JSON.parse(raw);
                  const cookies = {};
                  for (const line of parsed.setCookies || []) {
                    const [pair] = line.split(';');
                    const eqIdx = pair.indexOf('=');
                    if (eqIdx > 0) {
                      const name = pair.slice(0, eqIdx).trim();
                      const value = pair.slice(eqIdx + 1).trim();
                      cookies[name] = [{ name, value }];
                    }
                  }
                  return {
                    status: parsed.status,
                    body: parsed.body,
                    headers: parsed.headers,
                    cookies,
                    timings: { duration: parsed.duration },
                    json() {
                      return JSON.parse(parsed.body);
                    },
                  };
                }

                export default {
                  get(url, params = {}) {
                    return syncRequest('GET', url, null, params);
                  },
                  post(url, body = null, params = {}) {
                    return syncRequest('POST', url, body, params);
                  },
                  expectedStatuses(...statuses) {
                    return { statuses };
                  },
                };
                """
            ),
            encoding="utf-8",
        )

        (k6_shim_dir / "k6_root.mjs").write_text(
            textwrap.dedent(
                """
                export const checkResults = [];
                export function check(val, sets) {
                  for (const [label, fn] of Object.entries(sets)) {
                    const ok = Boolean(fn(val));
                    checkResults.push({ label, ok, status: val?.status });
                    if (!ok) {
                      throw new Error(`k6 check failed: ${label} (status=${val?.status}, body=${String(val?.body || '').slice(0, 200)})`);
                    }
                  }
                  return true;
                }
                export function group(_name, fn) {
                  return fn();
                }
                export function sleep() {}
                """
            ),
            encoding="utf-8",
        )

        (k6_shim_dir / "k6_metrics.mjs").write_text(
            textwrap.dedent(
                """
                export const metricSamples = {};
                function record(name, val) {
                  if (!metricSamples[name]) metricSamples[name] = [];
                  metricSamples[name].push(val);
                }
                export class Counter {
                  constructor(name) { this.name = name; }
                  add(v = 1) { record(this.name, v); }
                }
                export class Rate {
                  constructor(name) { this.name = name; }
                  add(v) { record(this.name, v ? 1 : 0); }
                }
                export class Trend {
                  constructor(name) { this.name = name; }
                  add(v) { record(this.name, v); }
                }
                """
            ),
            encoding="utf-8",
        )

        loader_url = (k6_shim_dir / "loader.mjs").as_uri()
        (k6_shim_dir / "loader.mjs").write_text(
            textwrap.dedent(
                f"""
                const map = {{
                  'k6': { (k6_shim_dir / 'k6_root.mjs').as_uri()!r },
                  'k6/http': { (k6_shim_dir / 'k6_http.mjs').as_uri()!r },
                  'k6/metrics': { (k6_shim_dir / 'k6_metrics.mjs').as_uri()!r },
                }};
                export async function resolve(specifier, context, nextResolve) {{
                  if (map[specifier]) {{
                    return {{ url: map[specifier], shortCircuit: true }};
                  }}
                  return nextResolve(specifier, context);
                }}
                """
            ),
            encoding="utf-8",
        )

        (k6_shim_dir / "register.mjs").write_text(
            f"import {{ register }} from 'node:module';\nregister({loader_url!r}, import.meta.url);\n",
            encoding="utf-8",
        )

        runner_script = k6_shim_dir / "run_smoke.mjs"
        runner_script.write_text(
            textwrap.dedent(
                f"""
                globalThis.__ENV = {{
                  TARGET_URL: {base_url!r},
                  TENANT_SLUG: 'dr-smith',
                  K6_MODE: 'smoke',
                  DOCTOR_EMAIL: 'k6.doctor@clinic.test',
                  DOCTOR_PASSWORD: 'StrongPass!123',
                  STAFF_ID: {staff_id!r},
                  STRICT_CONTENTION: 'true',
                }};
                globalThis.__VU = 1;
                globalThis.__ITER = 0;

                const mod = await import({LOAD_TEST_JS.as_uri()!r});
                const {{ checkResults }} = await import('k6');
                const {{ metricSamples }} = await import('k6/metrics');

                // Verify scenario & threshold exports
                const expectedScenarios = [
                  'public_profile_and_slots',
                  'authenticated_calendar_month',
                  'concurrent_booking_contention',
                  'auth_login_storm',
                ];
                for (const s of expectedScenarios) {{
                  if (!mod.options.scenarios[s]) {{
                    throw new Error(`Missing k6 scenario: ${{s}}`);
                  }}
                }}
                if (!mod.options.thresholds.server_errors || !mod.options.thresholds.booking_contention_5xx) {{
                  throw new Error('Missing zero-5xx thresholds');
                }}

                const setupData = mod.setup();
                if (!setupData || (!setupData.token && !setupData.sessionCookie)) {{
                  throw new Error('setup() failed to authenticate seeded doctor');
                }}

                mod.publicProfileAndSlots();
                mod.authenticatedCalendarMonth(setupData);

                // First booking wins (201), second hits slot contention (409)
                globalThis.__VU = 1;
                globalThis.__ITER = 0;
                mod.concurrentBookingContention();
                globalThis.__VU = 2;
                globalThis.__ITER = 0;
                mod.concurrentBookingContention();

                mod.authLoginStorm();

                process.stdout.write(JSON.stringify({{
                  checks: checkResults,
                  metrics: metricSamples,
                  scenarios: Object.keys(mod.options.scenarios),
                  thresholds: mod.options.thresholds,
                }}));
                """
            ),
            encoding="utf-8",
        )

        res = subprocess.run(
            [node_bin, "--import", str(k6_shim_dir / "register.mjs"), str(runner_script)],
            capture_output=True,
            text=True,
        )
        assert res.returncode == 0, f"k6 smoke runner failed:\nSTDOUT:{res.stdout}\nSTDERR:{res.stderr}"

        report = json.loads(res.stdout)
        assert set(report["scenarios"]) == {
            "public_profile_and_slots",
            "authenticated_calendar_month",
            "concurrent_booking_contention",
            "auth_login_storm",
        }
        assert all(c["ok"] for c in report["checks"])
        assert sum(report["metrics"].get("server_errors", [])) == 0
        assert sum(report["metrics"].get("booking_contention_5xx", [])) == 0
        assert sum(report["metrics"].get("booking_contention_winners", [])) == 1
        assert sum(report["metrics"].get("booking_contention_conflicts", [])) == 1
        assert sum(report["metrics"].get("auth_storm_unauthorized", [])) == 1
        assert "p(95)<300" in report["thresholds"]["http_req_duration{scenario:public_profile_and_slots}"]
        assert "p(95)<800" in report["thresholds"]["http_req_duration{scenario:authenticated_calendar_month}"]

        # Also validate K6_MODE=load exports staged/concurrent configuration cleanly
        load_mode_check = textwrap.dedent(
            f"""
            globalThis.__ENV = {{ K6_MODE: 'load', TARGET_URL: {base_url!r}, STRICT_CONTENTION: 'true' }};
            const mod = await import({LOAD_TEST_JS.as_uri()!r});
            if (mod.options.scenarios.concurrent_booking_contention.vus < 2) {{
              throw new Error('Expected concurrent_booking_contention VUs >= 2 in load mode');
            }}
            if (mod.options.scenarios.auth_login_storm.executor !== 'constant-arrival-rate') {{
              throw new Error('Expected constant-arrival-rate executor for auth_login_storm in load mode');
            }}
            // P6-QA-001: auth_login_storm must start after read/contention scenarios so single-IP global limiter isn't starved
            if (!mod.options.scenarios.auth_login_storm.startTime || Number.parseInt(mod.options.scenarios.auth_login_storm.startTime, 10) < 55) {{
              throw new Error('Expected staggered startTime >= 55s for auth_login_storm');
            }}
            """
        )
        load_mode_file = k6_shim_dir / "check_load_mode.mjs"
        load_mode_file.write_text(load_mode_check, encoding="utf-8")
        res_load = subprocess.run(
            [node_bin, "--import", str(k6_shim_dir / "register.mjs"), str(load_mode_file)],
            capture_output=True,
            text=True,
        )
        assert res_load.returncode == 0, res_load.stderr

        # P6-QA-001 regression: verify 429 rate-limit responses pass all checks (including STRICT_CONTENTION=true)
        # and are excluded from public_read_duration / calendar_month_duration latency trends.
        from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
        import threading

        class _Mock429Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self._send_429()

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0") or 0)
                if length:
                    self.rfile.read(length)
                self._send_429()

            def _send_429(self):
                body = b'{"detail":"Rate limit exceeded"}'
                self.send_response(429)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, format, *args):
                pass

        mock_429_server = ThreadingHTTPServer(("127.0.0.1", 0), _Mock429Handler)
        mock_429_port = mock_429_server.server_address[1]
        mock_429_thread = threading.Thread(target=mock_429_server.serve_forever, daemon=True)
        mock_429_thread.start()
        try:
            mock_429_url = f"http://127.0.0.1:{mock_429_port}"
            rate_limit_check = textwrap.dedent(
                f"""
                globalThis.__ENV = {{
                  K6_MODE: 'load',
                  TARGET_URL: {mock_429_url!r},
                  TENANT_SLUG: 'dr-smith',
                  STRICT_CONTENTION: 'true',
                  SPOOF_CLIENT_IP: 'true',
                }};
                globalThis.__VU = 3;
                globalThis.__ITER = 0;

                const mod = await import({LOAD_TEST_JS.as_uri()!r});
                const {{ metricSamples }} = await import('k6/metrics');

                mod.publicProfileAndSlots();
                mod.authenticatedCalendarMonth({{ token: 'dummy-jwt' }});
                mod.concurrentBookingContention();

                if ((metricSamples.public_read_duration || []).length !== 0) {{
                  throw new Error('429 responses must not be recorded in public_read_duration');
                }}
                if ((metricSamples.calendar_month_duration || []).length !== 0) {{
                  throw new Error('429 responses must not be recorded in calendar_month_duration');
                }}
                if ((metricSamples.server_errors || []).some((v) => v !== 0)) {{
                  throw new Error('429 responses must not increment server_errors');
                }}
                const rlTotal = (metricSamples.rate_limited_responses || []).reduce((a, b) => a + b, 0);
                if (rlTotal !== 6) {{
                  throw new Error(`Expected 6 rate_limited_responses across 429 scenarios, got ${{rlTotal}}`);
                }}
                """
            )
            rate_limit_file = k6_shim_dir / "check_429_handling.mjs"
            rate_limit_file.write_text(rate_limit_check, encoding="utf-8")
            res_429 = subprocess.run(
                [node_bin, "--import", str(k6_shim_dir / "register.mjs"), str(rate_limit_file)],
                capture_output=True,
                text=True,
                timeout=15,
            )
            assert res_429.returncode == 0, f"429 handling failed:\nSTDOUT:{res_429.stdout}\nSTDERR:{res_429.stderr}"
        finally:
            mock_429_server.shutdown()
            mock_429_server.server_close()
    finally:
        server_proc.terminate()
        try:
            server_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            server_proc.kill()
            server_proc.wait(timeout=5)


def test_maintenance_cleanup_workflow_yaml_validation():
    """Validate maintenance-cleanup.yml schedule, manual dispatch, secret guards, and failure checks."""
    assert MAINTENANCE_CLEANUP_YML.exists(), f"Missing {MAINTENANCE_CLEANUP_YML}"
    raw_text = MAINTENANCE_CLEANUP_YML.read_text(encoding="utf-8")
    data = yaml.safe_load(raw_text)

    on_cfg = data.get("on", data.get(True))
    assert "schedule" in on_cfg
    crons = [entry.get("cron") for entry in on_cfg["schedule"] if isinstance(entry, dict)]
    assert "0 3 * * *" in crons
    assert "workflow_dispatch" in on_cfg

    jobs = data["jobs"]
    assert "maintenance-cleanup" in jobs
    steps = jobs["maintenance-cleanup"]["steps"]
    assert len(steps) >= 2

    # Required secrets, headers, endpoint, and production-vs-fork guard
    assert "MAINTENANCE_BACKEND_URL" in raw_text
    assert "INTERNAL_MAINTENANCE_SECRET" in raw_text
    assert "X-GSC-Internal-Secret" in raw_text
    assert "/api/v1/internal/maintenance/cleanup" in raw_text
    assert "refs/heads/production" in raw_text
    assert "Skipping maintenance cleanup" in raw_text

    # Trailing slash normalization, bounded curl timeouts, HTTP 200 & failed_tenants > 0 fail-loudly checks
    assert "--connect-timeout 10" in raw_text
    assert "--max-time 120" in raw_text
    assert 'HTTP_STATUS}" != "200"' in raw_text
    assert "failed_tenants" in raw_text
    assert "failed_tenants > 0" in raw_text


def test_maintenance_cleanup_logs_summary_and_isolates_tenant_failure(client, db_session, monkeypatch):
    """
    Simulate a DB failure for one tenant during internal_maintenance_cleanup:
    verify failed_tenants == 1, healthy tenant audit events still commit, expired domains
    are deleted, empty INTERNAL_MAINTENANCE_SECRET fails closed (401), and structured
    summary logs cleanly.
    """
    from app.api.routes import internal as internal_module
    from app.core.config import get_settings
    from app.models.audit_event import AuditEvent
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant
    from app.models.tenant_domain import TenantDomain

    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    ten_a_id = uuid.uuid4()
    ten_b_id = uuid.uuid4()
    exp_redirect_id = uuid.uuid4()
    active_hold_id = uuid.uuid4()
    old_audit_a_id = uuid.uuid4()
    recent_audit_a_id = uuid.uuid4()
    old_audit_b_id = uuid.uuid4()
    recent_audit_b_id = uuid.uuid4()
    now = datetime.now(timezone.utc)

    db_session.add_all([
        Doctor(
            id=doc_a_id,
            email=f"maint-a-{doc_a_id.hex[:6]}@clinic.com",
            full_name="Dr Maint A",
            auth_provider="email",
            is_active=True,
        ),
        Doctor(
            id=doc_b_id,
            email=f"maint-b-{doc_b_id.hex[:6]}@clinic.com",
            full_name="Dr Maint B",
            auth_provider="email",
            is_active=True,
        ),
    ])
    db_session.flush()
    db_session.add_all([
        Tenant(id=ten_a_id, doctor_id=doc_a_id, slug=f"maint-a-{ten_a_id.hex[:6]}", status="active"),
        Tenant(id=ten_b_id, doctor_id=doc_b_id, slug=f"maint-b-{ten_b_id.hex[:6]}", status="active"),
    ])
    db_session.flush()
    db_session.add_all([
        TenantDomain(
            id=exp_redirect_id,
            tenant_id=ten_a_id,
            hostname=f"exp-redir-{ten_a_id.hex[:6]}.gosmartclinic.com",
            type="redirect",
            expires_at=now - timedelta(days=2),
        ),
        TenantDomain(
            id=active_hold_id,
            tenant_id=ten_a_id,
            hostname=f"act-hold-{ten_a_id.hex[:6]}.gosmartclinic.com",
            type="hold",
            expires_at=now + timedelta(days=30),
        ),
        AuditEvent(
            id=old_audit_a_id,
            tenant_id=ten_a_id,
            actor_type="doctor",
            actor_id=doc_a_id,
            action="old_audit_a",
            created_at=now - timedelta(days=400),
        ),
        AuditEvent(
            id=recent_audit_a_id,
            tenant_id=ten_a_id,
            actor_type="doctor",
            actor_id=doc_a_id,
            action="recent_audit_a",
            created_at=now - timedelta(days=30),
        ),
        AuditEvent(
            id=old_audit_b_id,
            tenant_id=ten_b_id,
            actor_type="doctor",
            actor_id=doc_b_id,
            action="old_audit_b",
            created_at=now - timedelta(days=400),
        ),
        AuditEvent(
            id=recent_audit_b_id,
            tenant_id=ten_b_id,
            actor_type="doctor",
            actor_id=doc_b_id,
            action="recent_audit_b",
            created_at=now - timedelta(days=30),
        ),
    ])
    db_session.commit()

    captured_info = []
    captured_exceptions = []
    orig_info = internal_module.logger.info
    orig_exception = internal_module.logger.exception
    orig_set_ctx = internal_module.set_db_tenant_context

    def capture_info(event, **kwargs):
        captured_info.append((event, kwargs))
        return orig_info(event, **kwargs)

    def capture_exception(event, **kwargs):
        captured_exceptions.append((event, kwargs))
        return orig_exception(event, **kwargs)

    def flaky_set_db_tenant_context(db, tid):
        if tid == ten_a_id:
            raise RuntimeError("Simulated per-tenant cleanup DB error")
        return orig_set_ctx(db, tid)

    try:
        with monkeypatch.context() as mp:
            mp.setattr(internal_module.logger, "info", capture_info)
            mp.setattr(internal_module.logger, "exception", capture_exception)
            mp.setattr(internal_module, "set_db_tenant_context", flaky_set_db_tenant_context)

            # Empty secret must fail closed even when matching empty header is supplied
            mp.setenv("INTERNAL_MAINTENANCE_SECRET", "")
            get_settings.cache_clear()
            assert client.post("/api/v1/internal/maintenance/cleanup").status_code == 401
            assert (
                client.post(
                    "/api/v1/internal/maintenance/cleanup",
                    headers={"X-GSC-Internal-Secret": ""},
                ).status_code
                == 401
            )

            secret = "phase3-maint-secret-isolated-test"
            mp.setenv("INTERNAL_MAINTENANCE_SECRET", secret)
            get_settings.cache_clear()

            assert (
                client.post(
                    "/api/v1/internal/maintenance/cleanup",
                    headers={"X-GSC-Internal-Secret": "wrong-secret"},
                ).status_code
                == 401
            )

            res = client.post(
                "/api/v1/internal/maintenance/cleanup",
                headers={"X-GSC-Internal-Secret": secret},
            )
            assert res.status_code == 200, res.text
            assert res.json() == {
                "deleted_expired_domains": 1,
                "deleted_old_audit_events": 1,
                "failed_tenants": 1,
            }

            # Expired domain deleted; active hold preserved
            assert db_session.query(TenantDomain).filter(TenantDomain.id == exp_redirect_id).first() is None
            assert db_session.query(TenantDomain).filter(TenantDomain.id == active_hold_id).first() is not None

            # Failing tenant rolled back (both audit rows preserved); healthy tenant pruned >365d only
            assert db_session.query(AuditEvent).filter(AuditEvent.id == old_audit_a_id).first() is not None
            assert db_session.query(AuditEvent).filter(AuditEvent.id == recent_audit_a_id).first() is not None
            assert db_session.query(AuditEvent).filter(AuditEvent.id == old_audit_b_id).first() is None
            assert db_session.query(AuditEvent).filter(AuditEvent.id == recent_audit_b_id).first() is not None

            # Structured summary and per-tenant failure logs verified
            summary_events = [
                kwargs for event, kwargs in captured_info if event == "maintenance_cleanup_completed"
            ]
            assert len(summary_events) == 1
            assert summary_events[0] == {
                "deleted_expired_domains": 1,
                "deleted_old_audit_events": 1,
                "failed_tenants": 1,
            }
            assert len(captured_exceptions) == 1
            assert captured_exceptions[0][0] == "maintenance_cleanup_tenant_failed"
            assert captured_exceptions[0][1]["tenant_id"] == str(ten_a_id)
    finally:
        # monkeypatch.context() has already restored os.environ & attributes before cache_clear()
        get_settings.cache_clear()

    # Verify cache_clear() after monkeypatch.context() exit does not leak the test secret
    assert (get_settings().INTERNAL_MAINTENANCE_SECRET or "") != "phase3-maint-secret-isolated-test"


def test_maintenance_cleanup_postgres_rls_context_sequence(client, db_session, monkeypatch):
    """
    Verify PostgreSQL RLS context binding (`set_config('app.tenant_id', :tid, true)`)
    and per-tenant transaction ordering during internal_maintenance_cleanup without
    requiring a live PostgreSQL binary locally.
    """
    from types import SimpleNamespace

    from app.api.routes import internal as internal_module
    from app.core.config import get_settings
    from app.core.database import set_db_tenant_context
    from app.models.audit_event import AuditEvent
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant

    # 1. Verify set_db_tenant_context PostgreSQL dialect dispatch emits transaction-local set_config
    pg_calls = []

    class FakePgSession:
        def get_bind(self):
            return SimpleNamespace(dialect=SimpleNamespace(name="postgresql"))

        def execute(self, stmt, params=None):
            pg_calls.append((str(stmt), params))

    fake_pg = FakePgSession()
    sample_tid = uuid.uuid4()
    set_db_tenant_context(fake_pg, None)
    assert pg_calls == []
    set_db_tenant_context(fake_pg, sample_tid)
    assert len(pg_calls) == 1
    assert "set_config('app.tenant_id', :tid, true)" in pg_calls[0][0]
    assert pg_calls[0][1] == {"tid": str(sample_tid)}

    # 2. Verify internal_maintenance_cleanup binds set_db_tenant_context before each tenant AuditEvent delete
    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    ten_a_id = uuid.uuid4()
    ten_b_id = uuid.uuid4()
    now = datetime.now(timezone.utc)

    db_session.add_all([
        Doctor(
            id=doc_a_id,
            email=f"rls-seq-a-{doc_a_id.hex[:6]}@clinic.com",
            full_name="Dr Seq A",
            auth_provider="email",
            is_active=True,
        ),
        Doctor(
            id=doc_b_id,
            email=f"rls-seq-b-{doc_b_id.hex[:6]}@clinic.com",
            full_name="Dr Seq B",
            auth_provider="email",
            is_active=True,
        ),
    ])
    db_session.flush()
    db_session.add_all([
        Tenant(id=ten_a_id, doctor_id=doc_a_id, slug=f"rls-seq-a-{ten_a_id.hex[:6]}", status="active"),
        Tenant(id=ten_b_id, doctor_id=doc_b_id, slug=f"rls-seq-b-{ten_b_id.hex[:6]}", status="active"),
    ])
    db_session.flush()
    db_session.add_all([
        AuditEvent(
            tenant_id=ten_a_id,
            actor_type="doctor",
            actor_id=doc_a_id,
            action="seq_old_a",
            created_at=now - timedelta(days=400),
        ),
        AuditEvent(
            tenant_id=ten_b_id,
            actor_type="doctor",
            actor_id=doc_b_id,
            action="seq_old_b",
            created_at=now - timedelta(days=400),
        ),
    ])
    db_session.commit()

    events = []
    orig_set_ctx = internal_module.set_db_tenant_context
    orig_query = db_session.query
    orig_commit = db_session.commit

    def tracked_set_ctx(db, tid):
        events.append(("set_db_tenant_context", tid))
        return orig_set_ctx(db, tid)

    def tracked_query(*entities, **kwargs):
        names = tuple(getattr(e, "__name__", str(e)) for e in entities)
        events.append(("query", names))
        return orig_query(*entities, **kwargs)

    def tracked_commit():
        events.append(("commit", None))
        return orig_commit()

    try:
        with monkeypatch.context() as mp:
            secret = "phase3-pg-seq-secret"
            mp.setenv("INTERNAL_MAINTENANCE_SECRET", secret)
            get_settings.cache_clear()
            mp.setattr(internal_module, "set_db_tenant_context", tracked_set_ctx)
            mp.setattr(db_session, "query", tracked_query)
            mp.setattr(db_session, "commit", tracked_commit)

            res = client.post(
                "/api/v1/internal/maintenance/cleanup",
                headers={"X-GSC-Internal-Secret": secret},
            )
            assert res.status_code == 200, res.text
            assert res.json() == {
                "deleted_expired_domains": 0,
                "deleted_old_audit_events": 2,
                "failed_tenants": 0,
            }
    finally:
        get_settings.cache_clear()

    # Verify strict operation ordering: TenantDomain delete -> commit -> Tenant.id query ->
    # for each tenant: set_db_tenant_context(db, tid) -> AuditEvent query -> commit
    assert events[0] == ("query", ("TenantDomain",))
    assert events[1] == ("commit", None)
    assert events[2][0] == "query"
    tenant_loop_events = events[3:]
    assert len(tenant_loop_events) == 6
    seen_tids = set()
    for idx in (0, 3):
        ev_set, ev_query, ev_commit = tenant_loop_events[idx : idx + 3]
        assert ev_set[0] == "set_db_tenant_context"
        assert ev_set[1] in {ten_a_id, ten_b_id}
        seen_tids.add(ev_set[1])
        assert ev_query == ("query", ("AuditEvent",))
        assert ev_commit == ("commit", None)
    assert seen_tids == {ten_a_id, ten_b_id}
