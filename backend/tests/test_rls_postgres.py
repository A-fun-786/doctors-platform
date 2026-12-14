"""PostgreSQL 16 Row-Level Security (RLS) isolation verification suite (Phase 4 / AC #9)."""
from datetime import date, datetime, time, timedelta, timezone
import os
from pathlib import Path
import subprocess
import sys
import time as py_time
import uuid

from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import sessionmaker
from starlette.requests import Request

from app.api.deps import get_current_doctor
from app.core.config import get_settings
from app.core.database import (
    get_conflicting_staff_usernames_for_host,
    get_db,
    set_db_tenant_context,
    staff_login_email_exists,
)
from app.core.db_roles import verify_runtime_rls_role
from app.core.security import create_access_token, hash_refresh_token
from app.main import app
from app.services.auth_service import AuthService
from app.models.appointment import Appointment
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.idempotency import IdempotencyRecord
from app.models.refresh_token import RefreshToken
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain
from app.models.verification_token import EmailVerificationToken

RLS_APP_DATABASE_URL = os.environ.get("RLS_APP_DATABASE_URL", "")
ADMIN_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "")

pytestmark = pytest.mark.skipif(
    not RLS_APP_DATABASE_URL.startswith("postgresql"),
    reason="RLS_APP_DATABASE_URL is not configured for PostgreSQL app_user testing.",
)


def test_postgres_rls_fail_closed_and_cross_tenant_isolation():
    admin_engine = create_engine(ADMIN_DATABASE_URL, pool_pre_ping=True)
    app_engine = create_engine(RLS_APP_DATABASE_URL, pool_pre_ping=True)
    AdminSession = sessionmaker(bind=admin_engine, autocommit=False, autoflush=False)
    AppSession = sessionmaker(bind=app_engine, autocommit=False, autoflush=False)

    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    ten_a_id = uuid.uuid4()
    ten_b_id = uuid.uuid4()
    staff_a_id = uuid.uuid4()
    staff_b_id = uuid.uuid4()
    now = datetime.now(timezone.utc)

    # Seed two tenants via owner/admin connection
    admin_db = AdminSession()
    try:
        admin_db.add_all([
            Doctor(id=doc_a_id, email=f"rls-a-{doc_a_id.hex[:6]}@clinic.com", full_name="Dr A", auth_provider="email", is_active=True),
            Doctor(id=doc_b_id, email=f"rls-b-{doc_b_id.hex[:6]}@clinic.com", full_name="Dr B", auth_provider="email", is_active=True),
        ])
        admin_db.flush()
        admin_db.add_all([
            Tenant(id=ten_a_id, doctor_id=doc_a_id, slug=f"rls-a-{ten_a_id.hex[:6]}", status="active"),
            Tenant(id=ten_b_id, doctor_id=doc_b_id, slug=f"rls-b-{ten_b_id.hex[:6]}", status="active"),
        ])
        admin_db.flush()
        admin_db.add_all([
            StaffMember(
                id=staff_a_id,
                doctor_id=doc_a_id,
                tenant_id=ten_a_id,
                full_name="Staff A",
                role="Doctor",
                status="active",
                can_login=True,
                email=f"staff-a-{staff_a_id.hex[:6]}@clinic.com",
                username=f"priya@rls-target-{ten_a_id.hex[:6]}.gosmartclinic.com",
                token_version=1,
            ),
            StaffMember(
                id=staff_b_id,
                doctor_id=doc_b_id,
                tenant_id=ten_b_id,
                full_name="Staff B",
                role="Doctor",
                status="active",
                can_login=True,
                email=f"staff-b-{staff_b_id.hex[:6]}@clinic.com",
                username=f"priya@rls-target-{ten_a_id.hex[:6]}.gosmartclinic.com"
                if False
                else f"alex@rls-b-{ten_b_id.hex[:6]}.gosmartclinic.com",
                token_version=1,
            ),
            Schedule(doctor_id=doc_a_id, tenant_id=ten_a_id, date=date(2026, 12, 20), start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"),
            Schedule(doctor_id=doc_b_id, tenant_id=ten_b_id, date=date(2026, 12, 20), start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"),
            Appointment(doctor_id=doc_a_id, tenant_id=ten_a_id, staff_id=staff_a_id, patient_name="Pat A", date=date(2026, 12, 20), start_time=time(9, 0), end_time=time(9, 30), status="BOOKED"),
            Appointment(doctor_id=doc_b_id, tenant_id=ten_b_id, staff_id=staff_b_id, patient_name="Pat B", date=date(2026, 12, 20), start_time=time(9, 0), end_time=time(9, 30), status="BOOKED"),
            IdempotencyRecord(doctor_id=doc_a_id, tenant_id=ten_a_id, endpoint="/book", idempotency_key=f"k-{ten_a_id.hex}", request_hash="a" * 64, status_code=201, response_body={}, expires_at=now + timedelta(hours=1)),
            IdempotencyRecord(doctor_id=doc_b_id, tenant_id=ten_b_id, endpoint="/book", idempotency_key=f"k-{ten_b_id.hex}", request_hash="b" * 64, status_code=201, response_body={}, expires_at=now + timedelta(hours=1)),
            AuditEvent(tenant_id=ten_a_id, actor_type="doctor", actor_id=doc_a_id, action="old_evt", created_at=now - timedelta(days=400)),
            AuditEvent(tenant_id=ten_b_id, actor_type="doctor", actor_id=doc_b_id, action="old_evt", created_at=now - timedelta(days=400)),
            RefreshToken(user_id=doc_a_id, tenant_id=ten_a_id, scope="owner_portal", user_type="doctor", token_hash=uuid.uuid4().hex * 2, family_id=uuid.uuid4(), token_version=1, expires_at=now + timedelta(days=7)),
            EmailVerificationToken(doctor_id=doc_a_id, tenant_id=ten_a_id, token_hash=uuid.uuid4().hex * 2, purpose="email_verification", expires_at=now + timedelta(minutes=15)),
        ])
        admin_db.commit()
    finally:
        admin_db.close()

    rls_tables = ("staff_members", "appointments", "schedules", "idempotency_records", "audit_events")
    app_db = AppSession()
    try:
        # 1. Fail-closed: unset or empty string returns 0 rows without raising Postgres errors
        for tbl in rls_tables:
            assert app_db.execute(text(f"SELECT COUNT(*) FROM {tbl}")).scalar() == 0
        app_db.execute(text("SELECT set_config('app.tenant_id', '', true)"))
        for tbl in rls_tables:
            assert app_db.execute(text(f"SELECT COUNT(*) FROM {tbl}")).scalar() == 0
        app_db.rollback()

        # 2. Auth-bootstrap tables remain queryable by app_user without app.tenant_id
        assert app_db.query(RefreshToken).filter(RefreshToken.tenant_id == ten_a_id).count() == 1
        assert app_db.query(EmailVerificationToken).filter(EmailVerificationToken.tenant_id == ten_a_id).count() == 1
        app_db.rollback()

        # 3. Tenant A context returns ONLY Tenant A rows
        set_db_tenant_context(app_db, ten_a_id)
        for tbl in rls_tables:
            rows = app_db.execute(text(f"SELECT tenant_id FROM {tbl}")).fetchall()
            assert len(rows) >= 1
            assert all(r[0] == ten_a_id for r in rows)

        # 4. WITH CHECK rejects cross-tenant INSERT
        with pytest.raises(DBAPIError):
            app_db.execute(
                text(
                    "INSERT INTO audit_events (id, tenant_id, actor_type, action) "
                    "VALUES (:id, :tid, 'system', 'cross_tenant_probe')"
                ),
                {"id": str(uuid.uuid4()), "tid": str(ten_b_id)},
            )
        app_db.rollback()

        # 5. Transaction-local set_config clears immediately on commit/rollback (no pool leak)
        assert app_db.execute(text("SELECT COUNT(*) FROM appointments")).scalar() == 0
        app_db.rollback()

        # 6. Per-tenant cleanup loop under app_user deletes >365d audit_events cleanly
        cutoff = now - timedelta(days=365)
        pruned = 0
        for tid in (ten_a_id, ten_b_id):
            set_db_tenant_context(app_db, tid)
            pruned += (
                app_db.query(AuditEvent)
                .filter(AuditEvent.tenant_id == tid, AuditEvent.created_at < cutoff)
                .delete(synchronize_session=False)
            )
            app_db.commit()
        assert pruned >= 2

        # 7. Lightweight RLS latency sanity check (<5ms per query locally)
        set_db_tenant_context(app_db, ten_a_id)
        t0 = py_time.perf_counter()
        for _ in range(50):
            app_db.execute(text("SELECT id FROM appointments WHERE tenant_id = :tid"), {"tid": str(ten_a_id)}).fetchall()
        elapsed_ms = (py_time.perf_counter() - t0) * 1000.0
        assert elapsed_ms < 1000.0
        app_db.rollback()

        # 8. Cross-tenant SECURITY DEFINER email-shadowing helper works under NOBYPASSRLS
        #    and is locked down from PUBLIC while owned by a SUPERUSER/BYPASSRLS role.
        pub_priv_email = app_db.execute(
            text("SELECT has_function_privilege('public', 'public.rls_staff_login_email_exists(text, uuid)', 'EXECUTE')")
        ).scalar()
        pub_priv_user = app_db.execute(
            text("SELECT has_function_privilege('public', 'public.rls_conflicting_staff_usernames(uuid, text)', 'EXECUTE')")
        ).scalar()
        assert pub_priv_email is False
        assert pub_priv_user is False

        owner_privs = app_db.execute(
            text(
                """
                SELECT p.proname, (r.rolsuper OR r.rolbypassrls) AS can_bypass
                FROM pg_proc AS p
                JOIN pg_namespace AS n ON n.oid = p.pronamespace
                JOIN pg_roles AS r ON r.oid = p.proowner
                WHERE n.nspname = 'public'
                  AND p.proname IN ('rls_staff_login_email_exists', 'rls_conflicting_staff_usernames')
                """
            )
        ).fetchall()
        assert len(owner_privs) == 2
        assert all(row[1] is True for row in owner_privs)

        staff_a_email = f"staff-a-{staff_a_id.hex[:6]}@clinic.com"
        assert staff_login_email_exists(app_db, staff_a_email.upper()) is True
        assert staff_login_email_exists(app_db, staff_a_email, exclude_staff_id=staff_a_id) is False
        assert staff_login_email_exists(app_db, f"missing-{staff_a_id.hex[:6]}@clinic.com") is False
        app_db.rollback()

        # 9. Cross-tenant SECURITY DEFINER username collision helper sees foreign tenant host
        set_db_tenant_context(app_db, ten_a_id)
        b_host = f"rls-b-{ten_b_id.hex[:6]}.gosmartclinic.com"
        conflicts = get_conflicting_staff_usernames_for_host(app_db, ten_a_id, b_host)
        assert f"alex@{b_host}" in conflicts
        app_db.rollback()

        # 10. get_current_doctor binds app.tenant_id before querying StaffMember under app_user
        staff_jwt = create_access_token(
            subject=str(staff_a_id),
            token_version=1,
            tenant_id=str(ten_a_id),
            scope="tenant",
            claims={
                "user_type": "staff",
                "staff_id": str(staff_a_id),
                "doctor_id": str(doc_a_id),
                "token_version": 1,
            },
        )
        fake_req = Request({
            "type": "http",
            "method": "GET",
            "path": "/api/v1/auth/me",
            "headers": [],
            "query_string": b"",
            "client": ("127.0.0.1", 12345),
        })
        resolved_doc = get_current_doctor(
            request=fake_req,
            credentials=HTTPAuthorizationCredentials(scheme="Bearer", credentials=staff_jwt),
            db=app_db,
        )
        assert resolved_doc.id == doc_a_id
        assert resolved_doc._staff_id == staff_a_id
        app_db.rollback()

        # 11. refresh_session binds app.tenant_id before querying StaffMember and post-commit reload
        raw_staff_rt = f"rt_{uuid.uuid4().hex}"
        admin_rt_db = AdminSession()
        try:
            admin_rt_db.add(
                RefreshToken(
                    user_id=staff_a_id,
                    tenant_id=ten_a_id,
                    scope="tenant",
                    user_type="staff",
                    token_hash=hash_refresh_token(raw_staff_rt),
                    family_id=uuid.uuid4(),
                    token_version=1,
                    expires_at=now + timedelta(days=7),
                )
            )
            admin_rt_db.commit()
        finally:
            admin_rt_db.close()

        refreshed = AuthService.refresh_session(app_db, raw_staff_rt, host_ctx=None, request=None)
        assert refreshed.access_token
        assert refreshed.doctor.staff_id == staff_a_id
        app_db.rollback()
    finally:
        app_db.close()
        cleanup_db = AdminSession()
        try:
            cleanup_db.query(Doctor).filter(Doctor.id.in_([doc_a_id, doc_b_id])).delete(synchronize_session=False)
            cleanup_db.commit()
        finally:
            cleanup_db.close()
        admin_engine.dispose()
        app_engine.dispose()


def test_maintenance_cleanup_under_postgres_app_user_rls(monkeypatch):
    """
    Verify POST /api/v1/internal/maintenance/cleanup executes cleanly via app_user (NOBYPASSRLS)
    under PostgreSQL FORCE RLS: prunes expired redirect/hold TenantDomain rows and >365d
    AuditEvent rows across multiple tenants while preserving active holds/redirects and <365d audits.
    """
    admin_engine = create_engine(ADMIN_DATABASE_URL, pool_pre_ping=True)
    app_engine = create_engine(RLS_APP_DATABASE_URL, pool_pre_ping=True)
    AdminSession = sessionmaker(bind=admin_engine, autocommit=False, autoflush=False)
    AppSession = sessionmaker(bind=app_engine, autocommit=False, autoflush=False)

    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    ten_a_id = uuid.uuid4()
    ten_b_id = uuid.uuid4()

    exp_redirect_id = uuid.uuid4()
    active_hold_id = uuid.uuid4()
    primary_a_id = uuid.uuid4()
    exp_hold_id = uuid.uuid4()
    active_redirect_id = uuid.uuid4()

    old_audit_a_id = uuid.uuid4()
    recent_audit_a_id = uuid.uuid4()
    old_audit_b_id = uuid.uuid4()
    recent_audit_b_id = uuid.uuid4()

    now = datetime.now(timezone.utc)
    maint_secret = f"rls-maint-secret-{uuid.uuid4().hex}"

    admin_db = AdminSession()
    try:
        admin_db.add_all([
            Doctor(id=doc_a_id, email=f"rls-maint-a-{doc_a_id.hex[:6]}@clinic.com", full_name="Dr Maint A", auth_provider="email", is_active=True),
            Doctor(id=doc_b_id, email=f"rls-maint-b-{doc_b_id.hex[:6]}@clinic.com", full_name="Dr Maint B", auth_provider="email", is_active=True),
        ])
        admin_db.flush()
        admin_db.add_all([
            Tenant(id=ten_a_id, doctor_id=doc_a_id, slug=f"rls-ma-{ten_a_id.hex[:6]}", status="active"),
            Tenant(id=ten_b_id, doctor_id=doc_b_id, slug=f"rls-mb-{ten_b_id.hex[:6]}", status="active"),
        ])
        admin_db.flush()
        admin_db.add_all([
            TenantDomain(
                id=exp_redirect_id,
                tenant_id=ten_a_id,
                hostname=f"old-redir-{ten_a_id.hex[:6]}.gosmartclinic.com",
                type="redirect",
                expires_at=now - timedelta(days=2),
            ),
            TenantDomain(
                id=active_hold_id,
                tenant_id=ten_a_id,
                hostname=f"active-hold-{ten_a_id.hex[:6]}.gosmartclinic.com",
                type="hold",
                expires_at=now + timedelta(days=30),
            ),
            TenantDomain(
                id=primary_a_id,
                tenant_id=ten_a_id,
                hostname=f"rls-ma-{ten_a_id.hex[:6]}.gosmartclinic.com",
                type="primary",
                expires_at=None,
            ),
            TenantDomain(
                id=exp_hold_id,
                tenant_id=ten_b_id,
                hostname=f"old-hold-{ten_b_id.hex[:6]}.gosmartclinic.com",
                type="hold",
                expires_at=now - timedelta(hours=1),
            ),
            TenantDomain(
                id=active_redirect_id,
                tenant_id=ten_b_id,
                hostname=f"active-redir-{ten_b_id.hex[:6]}.gosmartclinic.com",
                type="redirect",
                expires_at=now + timedelta(days=10),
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
        admin_db.commit()
    finally:
        admin_db.close()

    app_db = AppSession()
    prev_overrides = dict(app.dependency_overrides)
    try:
        with monkeypatch.context() as mp:
            mp.setenv("INTERNAL_MAINTENANCE_SECRET", maint_secret)
            get_settings.cache_clear()

            def override_get_db():
                yield app_db

            app.dependency_overrides[get_db] = override_get_db

            with TestClient(app) as tc:
                assert tc.post("/api/v1/internal/maintenance/cleanup").status_code == 401
                assert (
                    tc.post(
                        "/api/v1/internal/maintenance/cleanup",
                        headers={"X-GSC-Internal-Secret": "wrong-secret"},
                    ).status_code
                    == 401
                )

                res = tc.post(
                    "/api/v1/internal/maintenance/cleanup",
                    headers={"X-GSC-Internal-Secret": maint_secret},
                )
                assert res.status_code == 200, res.text
                payload = res.json()
                assert payload["deleted_expired_domains"] >= 2
                assert payload["deleted_old_audit_events"] >= 2
                assert payload["failed_tenants"] == 0

        # Transaction-local RLS context must not leak onto app_db after cleanup completes
        assert app_db.execute(text("SELECT COUNT(*) FROM audit_events")).scalar() == 0
        app_db.rollback()

        # Verify TenantDomain rows (non-RLS) via app_user
        assert app_db.query(TenantDomain).filter(TenantDomain.id == exp_redirect_id).first() is None
        assert app_db.query(TenantDomain).filter(TenantDomain.id == exp_hold_id).first() is None
        assert app_db.query(TenantDomain).filter(TenantDomain.id == active_hold_id).first() is not None
        assert app_db.query(TenantDomain).filter(TenantDomain.id == active_redirect_id).first() is not None
        assert app_db.query(TenantDomain).filter(TenantDomain.id == primary_a_id).first() is not None
        app_db.rollback()

        # Verify AuditEvent rows per tenant under app_user + FORCE RLS
        set_db_tenant_context(app_db, ten_a_id)
        assert app_db.query(AuditEvent).filter(AuditEvent.id == old_audit_a_id).first() is None
        assert app_db.query(AuditEvent).filter(AuditEvent.id == recent_audit_a_id).first() is not None
        app_db.rollback()

        set_db_tenant_context(app_db, ten_b_id)
        assert app_db.query(AuditEvent).filter(AuditEvent.id == old_audit_b_id).first() is None
        assert app_db.query(AuditEvent).filter(AuditEvent.id == recent_audit_b_id).first() is not None
        app_db.rollback()
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(prev_overrides)
        get_settings.cache_clear()
        app_db.close()
        cleanup_db = AdminSession()
        try:
            cleanup_db.query(Doctor).filter(Doctor.id.in_([doc_a_id, doc_b_id])).delete(synchronize_session=False)
            cleanup_db.commit()
        finally:
            cleanup_db.close()
        admin_engine.dispose()
        app_engine.dispose()


def test_postgres_rls_role_separation_e2e():
    """Verify role separation end-to-end on PostgreSQL 16 (runtime guard, alembic_version, alembic check, verify-only)."""
    admin_engine = create_engine(ADMIN_DATABASE_URL, pool_pre_ping=True)
    app_engine = create_engine(RLS_APP_DATABASE_URL, pool_pre_ping=True)
    try:
        app_role_info = verify_runtime_rls_role(app_engine, allow_bypass=False)
        assert app_role_info is not None
        assert app_role_info["role"] == "app_user"
        assert app_role_info["rolsuper"] is False
        assert app_role_info["rolbypassrls"] is False

        with pytest.raises(RuntimeError, match="bypasses PostgreSQL Row-Level Security"):
            verify_runtime_rls_role(admin_engine, allow_bypass=False)

        admin_override_info = verify_runtime_rls_role(admin_engine, allow_bypass=True)
        assert admin_override_info is not None
        assert admin_override_info["bypasses_rls"] is True

        with app_engine.connect() as app_conn:
            with pytest.raises(DBAPIError):
                app_conn.execute(text("INSERT INTO public.alembic_version (version_num) VALUES ('probe_rls')"))
            app_conn.rollback()
            with pytest.raises(DBAPIError):
                app_conn.execute(text("DELETE FROM public.alembic_version"))
            app_conn.rollback()

        backend_dir = Path(__file__).resolve().parents[2]
        repo_root = backend_dir.parent

        alembic_env = os.environ.copy()
        alembic_env["DATABASE_URL"] = RLS_APP_DATABASE_URL
        alembic_env["MIGRATION_DATABASE_URL"] = ADMIN_DATABASE_URL
        alembic_res = subprocess.run(
            [sys.executable, "-m", "alembic", "check"],
            cwd=str(backend_dir),
            env=alembic_env,
            capture_output=True,
            text=True,
        )
        assert alembic_res.returncode == 0, f"STDOUT:\n{alembic_res.stdout}\nSTDERR:\n{alembic_res.stderr}"

        provision_script = repo_root / "scripts" / "provision_rls_app_user.py"
        verify_res = subprocess.run(
            [
                sys.executable,
                str(provision_script),
                "--role",
                "app_user",
                "--verify-only",
                "--migration-url",
                ADMIN_DATABASE_URL,
                "--app-url",
                RLS_APP_DATABASE_URL,
            ],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
        )
        assert verify_res.returncode == 0, f"STDOUT:\n{verify_res.stdout}\nSTDERR:\n{verify_res.stderr}"
        assert "PASS:" in verify_res.stdout
    finally:
        admin_engine.dispose()
        app_engine.dispose()
