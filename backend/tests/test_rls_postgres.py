"""PostgreSQL 16 Row-Level Security (RLS) isolation and full API lifecycle verification suite."""
from contextlib import contextmanager
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import os
from pathlib import Path
import subprocess
import sys
import time as py_time
from typing import Mapping, Optional
import uuid

# Match conftest.py speed/isolation defaults even when invoked with --noconftest in CI.
os.environ.setdefault("BCRYPT_ROUNDS", "4")
os.environ.setdefault("SENTRY_DSN", "")

from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient
import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.orm import Query, Session, sessionmaker
from starlette.requests import Request
import yaml

import app.api.deps as deps_mod
import app.api.routes.auth as auth_routes_mod
import app.api.routes.internal as internal_routes_mod
import app.api.routes.schedule as schedule_routes_mod
from app.api.deps import get_current_doctor
from app.core import database as db_mod, security
from app.core.cache import invalidate_slot_cache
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
from app.core.rate_limit import limiter
from app.core.time import get_clinic_now
from app.models.appointment import Appointment
from app.models.audit_event import AuditEvent
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.idempotency import IdempotencyRecord
from app.models.inventory import (
    InventoryBatch,
    InventoryCatalogueItem,
    InventoryItem,
    InventoryTransaction,
)
from app.models.refresh_token import RefreshToken
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain
from app.models.verification_token import EmailVerificationToken
from app.schemas.appointment import AppointmentCreateRequest, AppointmentResponse
from app.services import (
    appointment_service,
    audit_service,
    idempotency_service,
    owner_portal_service,
    schedule_service,
    staff_service,
    tenant_service,
)

RLS_PROTECTED_MODELS = (
    StaffMember,
    Appointment,
    Schedule,
    IdempotencyRecord,
    AuditEvent,
    InventoryItem,
    InventoryBatch,
    InventoryTransaction,
)
RLS_PROTECTED_TABLES = {m.__tablename__: m.__name__ for m in RLS_PROTECTED_MODELS}

REPO_ROOT = Path(__file__).resolve().parents[2]
CI_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "ci.yml"


def ensure_postgres_rls_configured(
    env: Optional[Mapping[str, str]] = None,
) -> tuple[str, str]:
    """
    Validate PostgreSQL RLS test database URLs.

    When REQUIRE_POSTGRES_RLS_TESTS=true (CI fail-closed gate), missing or non-PostgreSQL
    URLs fail loudly via pytest.fail instead of silently skipping.
    """
    source = env if env is not None else os.environ
    rls_url = (source.get("RLS_APP_DATABASE_URL") or "").strip()
    admin_url = (source.get("TEST_DATABASE_URL") or source.get("DATABASE_URL") or "").strip()
    require_rls = (source.get("REQUIRE_POSTGRES_RLS_TESTS") or "").strip().lower() == "true"

    if not rls_url.startswith("postgresql"):
        msg = (
            "RLS_APP_DATABASE_URL is missing or not a PostgreSQL URL; "
            "cannot verify PostgreSQL FORCE ROW LEVEL SECURITY under app_user."
        )
        if require_rls:
            pytest.fail(f"REQUIRE_POSTGRES_RLS_TESTS=true: {msg}")
        pytest.skip(msg)

    if not admin_url.startswith("postgresql"):
        msg = (
            "TEST_DATABASE_URL (or DATABASE_URL) is missing or not a PostgreSQL URL; "
            "cannot seed/clean PostgreSQL RLS test fixtures."
        )
        if require_rls:
            pytest.fail(f"REQUIRE_POSTGRES_RLS_TESTS=true: {msg}")
        pytest.skip(msg)

    return admin_url, rls_url


@pytest.fixture
def postgres_rls_urls() -> tuple[str, str]:
    """Resolve admin & NOBYPASSRLS app_user PostgreSQL URLs, failing closed in CI."""
    return ensure_postgres_rls_configured()


def _next_future_weekday(start_date: date, min_days_ahead: int = 3) -> date:
    candidate = start_date + timedelta(days=min_days_ahead)
    while candidate.weekday() >= 5:
        candidate += timedelta(days=1)
    return candidate


def _cleanup_seeded_tenants(
    AdminSession: sessionmaker,
    doctor_ids: list[uuid.UUID],
    tenant_ids: list[uuid.UUID],
) -> None:
    """Remove seeded test rows in FK-safe order (appointments.staff_id is ON DELETE RESTRICT)."""
    cleanup_db = AdminSession()
    try:
        cleanup_db.query(InventoryTransaction).filter(
            InventoryTransaction.doctor_id.in_(doctor_ids)
        ).delete(synchronize_session=False)
        cleanup_db.query(InventoryBatch).filter(
            InventoryBatch.doctor_id.in_(doctor_ids)
        ).delete(synchronize_session=False)
        cleanup_db.query(InventoryItem).filter(
            InventoryItem.doctor_id.in_(doctor_ids)
        ).delete(synchronize_session=False)
        cleanup_db.query(Appointment).filter(Appointment.doctor_id.in_(doctor_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(IdempotencyRecord).filter(
            IdempotencyRecord.doctor_id.in_(doctor_ids)
        ).delete(synchronize_session=False)
        cleanup_db.query(Schedule).filter(Schedule.doctor_id.in_(doctor_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(AuditEvent).filter(AuditEvent.tenant_id.in_(tenant_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(RefreshToken).filter(RefreshToken.tenant_id.in_(tenant_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(EmailVerificationToken).filter(
            EmailVerificationToken.doctor_id.in_(doctor_ids)
        ).delete(synchronize_session=False)
        cleanup_db.query(StaffMember).filter(StaffMember.doctor_id.in_(doctor_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(TenantDomain).filter(TenantDomain.tenant_id.in_(tenant_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(Tenant).filter(Tenant.id.in_(tenant_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.query(Doctor).filter(Doctor.id.in_(doctor_ids)).delete(
            synchronize_session=False
        )
        cleanup_db.commit()
    finally:
        cleanup_db.close()


def _isolate_rls_test_settings(monkeypatch: pytest.MonkeyPatch):
    """
    Isolate test configuration from local `.env` overrides (including ENVIRONMENT=production/staging)
    before clearing `get_settings()` and resetting the rate limiter.
    """
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.setenv("PROXY_SHARED_SECRET", "")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "false")
    monkeypatch.setenv("TENANT_BASE_DOMAIN", "gosmartclinic.com")
    monkeypatch.setenv("REDIS_URL", "")
    monkeypatch.setenv("COOKIE_SECURE", "false")
    monkeypatch.setenv("COOKIE_SAMESITE", "lax")
    monkeypatch.setenv("EMAIL_BACKEND", "console")
    monkeypatch.setenv("STORAGE_BACKEND", "local")
    get_settings.cache_clear()
    cfg = get_settings()
    limiter.reset()
    return cfg


@contextmanager
def _rls_app_testclient(
    monkeypatch: pytest.MonkeyPatch,
    admin_url: str,
    rls_url: str,
    session_factory_wrapper=None,
):
    """
    Mount FastAPI TestClient(app) wired to PostgreSQL `app_user` (NOBYPASSRLS)
    with isolated config, rate limiter, and clean dependency_overrides restoration.
    """
    _isolate_rls_test_settings(monkeypatch)

    admin_engine = create_engine(admin_url, pool_pre_ping=True)
    app_engine = create_engine(rls_url, pool_pre_ping=True)
    AdminSession = sessionmaker(bind=admin_engine, autocommit=False, autoflush=False)
    AppSession = sessionmaker(bind=app_engine, autocommit=False, autoflush=False)

    # Confirm the app connection role truly lacks SUPERUSER and BYPASSRLS privileges.
    probe_db = AppSession()
    try:
        role_flags = probe_db.execute(
            text(
                """
                SELECT rolsuper, rolcreatedb, rolcreaterole, rolbypassrls
                FROM pg_roles
                WHERE rolname = current_user
                """
            )
        ).one()
        assert tuple(role_flags) == (False, False, False, False), (
            f"Expected unprivileged NOBYPASSRLS role for RLS_APP_DATABASE_URL, got {role_flags}"
        )
    finally:
        probe_db.close()

    prev_overrides = dict(app.dependency_overrides)

    def override_get_db():
        factory = session_factory_wrapper(AppSession) if session_factory_wrapper else AppSession
        db = factory()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client, AdminSession, AppSession
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(prev_overrides)
        limiter.reset()
        get_settings.cache_clear()
        admin_engine.dispose()
        app_engine.dispose()


def _extract_rls_tables_from_execute_state(exec_state) -> list[str]:
    names: list[str] = []
    for mapper in getattr(exec_state, "all_mappers", ()):
        cls = getattr(mapper, "class_", None)
        if isinstance(cls, type) and issubclass(cls, RLS_PROTECTED_MODELS):
            if cls.__tablename__ not in names:
                names.append(cls.__tablename__)
    stmt = getattr(exec_state, "statement", None)
    if hasattr(stmt, "get_final_froms"):
        for frm in stmt.get_final_froms():
            tname = getattr(frm, "name", None)
            if tname in RLS_PROTECTED_TABLES and tname not in names:
                names.append(tname)
    stmt_table = getattr(getattr(stmt, "table", None), "name", None)
    if stmt_table in RLS_PROTECTED_TABLES and stmt_table not in names:
        names.append(stmt_table)
    return names


@contextmanager
def _sqlite_rls_parity_testclient(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    session_factory_wrapper=None,
):
    """
    Local SQLite parity TestClient with per-session simulated FORCE ROW LEVEL SECURITY:
    - commit() and rollback() clear session.info['_sim_rls_tid'] = None
    - set_db_tenant_context(db, tid) binds session.info['_sim_rls_tid'] = tid
    - refresh() and ORM/Core SELECT/UPDATE/DELETE against the 5 RLS tables fail closed
      if _sim_rls_tid is None.
    """
    _isolate_rls_test_settings(monkeypatch)
    db_file = tmp_path / f"rls_parity_{uuid.uuid4().hex[:8]}.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    SessionFactory = sessionmaker(bind=engine, autocommit=False, autoflush=False)

    orig_set_ctx = db_mod.set_db_tenant_context

    def tracked_set_db_tenant_context(db: Session, tenant_id: Optional[uuid.UUID]) -> None:
        if tenant_id is not None and db.info.get("_sim_rls_enabled"):
            db.info["_sim_rls_tid"] = tenant_id
        return orig_set_ctx(db, tenant_id)

    for target_mod in (
        db_mod,
        deps_mod,
        auth_routes_mod,
        schedule_routes_mod,
        internal_routes_mod,
        appointment_service,
        schedule_service,
        audit_service,
        staff_service,
        tenant_service,
        owner_portal_service,
    ):
        monkeypatch.setattr(target_mod, "set_db_tenant_context", tracked_set_db_tenant_context)

    def _guard_orm_execute(exec_state):
        sess = exec_state.session
        if not sess.info.get("_sim_rls_enabled") or sess.info.get("_sim_rls_in_refresh"):
            return
        rls_tables = _extract_rls_tables_from_execute_state(exec_state)
        if rls_tables and sess.info.get("_sim_rls_tid") is None:
            raise AssertionError(
                f"Simulated RLS violation: accessed {rls_tables} after commit/rollback without set_db_tenant_context"
            )

    event.listen(Session, "do_orm_execute", _guard_orm_execute)

    def GuardedAppSession():
        sess = SessionFactory()
        sess.info["_sim_rls_enabled"] = True
        sess.info["_sim_rls_tid"] = None
        sess.info["_sim_rls_in_refresh"] = False

        orig_commit = sess.commit
        orig_rollback = sess.rollback
        orig_refresh = sess.refresh

        def tracked_commit():
            res = orig_commit()
            sess.info["_sim_rls_tid"] = None
            return res

        def tracked_rollback():
            res = orig_rollback()
            sess.info["_sim_rls_tid"] = None
            return res

        def tracked_refresh(instance, *args, **kwargs):
            if isinstance(instance, RLS_PROTECTED_MODELS) and sess.info.get("_sim_rls_tid") is None:
                raise AssertionError(
                    f"Simulated RLS violation: db.refresh({type(instance).__name__}) without active tenant context"
                )
            sess.info["_sim_rls_in_refresh"] = True
            try:
                return orig_refresh(instance, *args, **kwargs)
            finally:
                sess.info["_sim_rls_in_refresh"] = False

        sess.commit = tracked_commit
        sess.rollback = tracked_rollback
        sess.refresh = tracked_refresh
        return sess

    prev_overrides = dict(app.dependency_overrides)

    def override_get_db():
        factory = session_factory_wrapper(GuardedAppSession) if session_factory_wrapper else GuardedAppSession
        db = factory()
        try:
            yield db
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        with TestClient(app) as client:
            yield client, SessionFactory
    finally:
        event.remove(Session, "do_orm_execute", _guard_orm_execute)
        app.dependency_overrides.clear()
        app.dependency_overrides.update(prev_overrides)
        limiter.reset()
        get_settings.cache_clear()
        engine.dispose()


def _seed_clinic(
    AdminSession: sessionmaker,
    *,
    tag: str,
    staff_local_part: str = "priya",
    staff_full_name: str = "Dr. Priya Sharma",
    staff_role: str = "Doctor",
    must_change_password: bool = False,
) -> dict:
    doc_id = uuid.uuid4()
    ten_id = uuid.uuid4()
    staff_id = uuid.uuid4()
    slug = f"rls-{tag}-{ten_id.hex[:6]}"
    hostname = f"{slug}.gosmartclinic.com"
    username = f"{staff_local_part}@{hostname}"

    admin_db = AdminSession()
    try:
        admin_db.add(
            Doctor(
                id=doc_id,
                email=f"owner-{tag}-{doc_id.hex[:6]}@clinic.com",
                full_name=f"Dr. Owner {tag.upper()}",
                auth_provider="email",
                is_active=True,
                onboarding_completed=True,
                token_version=1,
            )
        )
        admin_db.flush()
        admin_db.add(
            Tenant(
                id=ten_id,
                doctor_id=doc_id,
                slug=slug,
                clinic_name=f"RLS Clinic {tag.upper()}",
                status="active",
                service_appointment=True,
                service_video_consultation=True,
            )
        )
        admin_db.flush()
        admin_db.add(
            TenantDomain(
                tenant_id=ten_id,
                hostname=hostname,
                type="primary",
                verified_at=datetime.now(timezone.utc),
            )
        )
        admin_db.add(
            StaffMember(
                id=staff_id,
                doctor_id=doc_id,
                tenant_id=ten_id,
                full_name=staff_full_name,
                role=staff_role,
                speciality="General Physician",
                status="active",
                can_login=True,
                email=f"staff-{tag}-{staff_id.hex[:6]}@clinic.com",
                username=username,
                token_version=1,
                must_change_password=must_change_password,
            )
        )
        admin_db.commit()
    finally:
        admin_db.close()

    return {
        "doctor_id": doc_id,
        "tenant_id": ten_id,
        "staff_id": staff_id,
        "slug": slug,
        "hostname": hostname,
        "username": username,
        "staff_full_name": staff_full_name,
    }


def _make_owner_token(clinic: dict) -> str:
    return create_access_token(
        subject=str(clinic["doctor_id"]),
        token_version=1,
        tenant_id=str(clinic["tenant_id"]),
        scope="tenant",
        claims={"user_type": "doctor", "token_version": 1},
    )


def _make_staff_token(clinic: dict, token_version: int = 1) -> str:
    return create_access_token(
        subject=str(clinic["staff_id"]),
        token_version=token_version,
        tenant_id=str(clinic["tenant_id"]),
        scope="tenant",
        claims={
            "user_type": "staff",
            "staff_id": str(clinic["staff_id"]),
            "doctor_id": str(clinic["doctor_id"]),
            "token_version": token_version,
        },
    )


def test_postgres_rls_fail_closed_and_cross_tenant_isolation(postgres_rls_urls):
    admin_url, rls_url = postgres_rls_urls
    admin_engine = create_engine(admin_url, pool_pre_ping=True)
    app_engine = create_engine(rls_url, pool_pre_ping=True)
    AdminSession = sessionmaker(bind=admin_engine, autocommit=False, autoflush=False)
    AppSession = sessionmaker(bind=app_engine, autocommit=False, autoflush=False)

    doc_a_id = uuid.uuid4()
    doc_b_id = uuid.uuid4()
    ten_a_id = uuid.uuid4()
    ten_b_id = uuid.uuid4()
    staff_a_id = uuid.uuid4()
    staff_b_id = uuid.uuid4()
    item_a_id = uuid.uuid4()
    item_b_id = uuid.uuid4()
    batch_a_id = uuid.uuid4()
    batch_b_id = uuid.uuid4()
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
                username=f"alex@rls-b-{ten_b_id.hex[:6]}.gosmartclinic.com",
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
            InventoryItem(
                id=item_a_id,
                doctor_id=doc_a_id,
                tenant_id=ten_a_id,
                name="Paracetamol 500mg",
                category="Medicines",
                unit="Strip",
                min_stock_threshold=Decimal("5.000"),
                is_expiry_controlled=True,
                is_active=True,
            ),
            InventoryItem(
                id=item_b_id,
                doctor_id=doc_b_id,
                tenant_id=ten_b_id,
                name="Amoxicillin 500mg",
                category="Medicines",
                unit="Strip",
                min_stock_threshold=Decimal("5.000"),
                is_expiry_controlled=True,
                is_active=True,
            ),
            InventoryBatch(
                id=batch_a_id,
                doctor_id=doc_a_id,
                tenant_id=ten_a_id,
                item_id=item_a_id,
                batch_number="BATCH-A1",
                expiry_date=date(2027, 12, 31),
                purchase_price_paise=2500,
                initial_quantity=Decimal("10.000"),
                remaining_quantity=Decimal("10.000"),
            ),
            InventoryBatch(
                id=batch_b_id,
                doctor_id=doc_b_id,
                tenant_id=ten_b_id,
                item_id=item_b_id,
                batch_number="BATCH-B1",
                expiry_date=date(2027, 12, 31),
                purchase_price_paise=3500,
                initial_quantity=Decimal("10.000"),
                remaining_quantity=Decimal("10.000"),
            ),
            InventoryTransaction(
                doctor_id=doc_a_id,
                tenant_id=ten_a_id,
                item_id=item_a_id,
                batch_id=batch_a_id,
                transaction_type="OPENING_STOCK",
                quantity_delta=Decimal("10.000"),
                balance_after_batch=Decimal("10.000"),
                unit_price_paise=2500,
                performed_by_type="doctor",
                performed_by_id=doc_a_id,
                performed_by_name="Dr A",
            ),
            InventoryTransaction(
                doctor_id=doc_b_id,
                tenant_id=ten_b_id,
                item_id=item_b_id,
                batch_id=batch_b_id,
                transaction_type="OPENING_STOCK",
                quantity_delta=Decimal("10.000"),
                balance_after_batch=Decimal("10.000"),
                unit_price_paise=3500,
                performed_by_type="doctor",
                performed_by_id=doc_b_id,
                performed_by_name="Dr B",
            ),
            RefreshToken(user_id=doc_a_id, tenant_id=ten_a_id, scope="owner_portal", user_type="doctor", token_hash=uuid.uuid4().hex * 2, family_id=uuid.uuid4(), token_version=1, expires_at=now + timedelta(days=7)),
            EmailVerificationToken(doctor_id=doc_a_id, tenant_id=ten_a_id, token_hash=uuid.uuid4().hex * 2, purpose="email_verification", expires_at=now + timedelta(minutes=15)),
        ])
        admin_db.commit()
    finally:
        admin_db.close()

    rls_tables = (
        "staff_members",
        "appointments",
        "schedules",
        "idempotency_records",
        "audit_events",
        "inventory_items",
        "inventory_batches",
        "inventory_transactions",
        "patients",
        "patient_code_counters",
        "emr_encounters",
        "emr_encounter_amendments",
        "emr_vitals",
        "emr_prescriptions",
        "emr_prescription_items",
        "emr_attachments",
    )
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
        set_db_tenant_context(app_db, ten_a_id)
        with pytest.raises(DBAPIError):
            app_db.execute(
                text(
                    "INSERT INTO inventory_items (id, doctor_id, tenant_id, name, category, unit) "
                    "VALUES (:id, :did, :tid, 'Cross Tenant Probe', 'Medicines', 'Strip')"
                ),
                {"id": str(uuid.uuid4()), "did": str(doc_b_id), "tid": str(ten_b_id)},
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
        _cleanup_seeded_tenants(AdminSession, [doc_a_id, doc_b_id], [ten_a_id, ten_b_id])
        admin_engine.dispose()
        app_engine.dispose()


def test_maintenance_cleanup_under_postgres_app_user_rls(postgres_rls_urls, monkeypatch):
    """
    Verify POST /api/v1/internal/maintenance/cleanup executes cleanly via app_user (NOBYPASSRLS)
    under PostgreSQL FORCE RLS: prunes expired redirect/hold TenantDomain rows and >365d
    AuditEvent rows across multiple tenants while preserving active holds/redirects and <365d audits.
    """
    admin_url, rls_url = postgres_rls_urls
    admin_engine = create_engine(admin_url, pool_pre_ping=True)
    app_engine = create_engine(rls_url, pool_pre_ping=True)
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


def test_postgres_rls_role_separation_e2e(postgres_rls_urls):
    """Verify role separation end-to-end on PostgreSQL 16 (runtime guard, alembic_version, alembic check, verify-only)."""
    admin_url, rls_url = postgres_rls_urls
    admin_engine = create_engine(admin_url, pool_pre_ping=True)
    app_engine = create_engine(rls_url, pool_pre_ping=True)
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

        backend_dir = Path(__file__).resolve().parents[1]
        repo_root = backend_dir.parent

        alembic_env = os.environ.copy()
        alembic_env["DATABASE_URL"] = rls_url
        alembic_env["MIGRATION_DATABASE_URL"] = admin_url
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
                admin_url,
                "--app-url",
                rls_url,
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



def _run_api_schedule_and_appointment_lifecycle(
    client: TestClient,
    AdminSession: sessionmaker,
) -> None:
    clinic_a = _seed_clinic(AdminSession, tag="api-a", staff_local_part="priya")
    clinic_b = _seed_clinic(AdminSession, tag="api-b", staff_local_part="alex", staff_full_name="Dr. Alex Roy")
    try:
        invalidate_slot_cache(clinic_a["doctor_id"])
        invalidate_slot_cache(clinic_b["doctor_id"])

        owner_a_headers = {
            "Authorization": f"Bearer {_make_owner_token(clinic_a)}",
            "X-GSC-Tenant-Host": clinic_a["hostname"],
        }
        staff_a_headers = {
            "Authorization": f"Bearer {_make_staff_token(clinic_a)}",
            "X-GSC-Tenant-Host": clinic_a["hostname"],
        }
        owner_b_headers = {
            "Authorization": f"Bearer {_make_owner_token(clinic_b)}",
            "X-GSC-Tenant-Host": clinic_b["hostname"],
        }
        staff_b_headers = {
            "Authorization": f"Bearer {_make_staff_token(clinic_b)}",
            "X-GSC-Tenant-Host": clinic_b["hostname"],
        }

        today = get_clinic_now().date()
        target_date = _next_future_weekday(today, min_days_ahead=3)
        holiday_date = _next_future_weekday(target_date, min_days_ahead=1)
        reschedule_date = _next_future_weekday(holiday_date, min_days_ahead=1)

        # 1. Create single AVAILABLE schedule (POST /api/v1/doctor/schedule -> db.commit -> re-bind -> db.refresh)
        single_sched_resp = client.post(
            "/api/v1/doctor/schedule",
            headers=owner_a_headers,
            json={
                "date": target_date.isoformat(),
                "start_time": "09:00:00",
                "end_time": "12:00:00",
                "type": "AVAILABLE",
                "reason": "Morning Clinic",
            },
        )
        assert single_sched_resp.status_code == 201, single_sched_resp.text
        assert single_sched_resp.json()["type"] == "AVAILABLE"

        # 2. Bulk create schedules (AVAILABLE + LEAVE + HOLIDAY)
        bulk_sched_resp = client.post(
            "/api/v1/doctor/schedule",
            headers=owner_a_headers,
            json={
                "entries": [
                    {
                        "date": reschedule_date.isoformat(),
                        "start_time": "09:00:00",
                        "end_time": "13:00:00",
                        "type": "AVAILABLE",
                        "reason": "Reschedule Window",
                    },
                    {
                        "date": target_date.isoformat(),
                        "start_time": "11:00:00",
                        "end_time": "12:00:00",
                        "type": "LEAVE",
                        "reason": "Midday Break",
                    },
                    {
                        "date": holiday_date.isoformat(),
                        "start_time": "09:00:00",
                        "end_time": "17:00:00",
                        "type": "HOLIDAY",
                        "reason": "Clinic Holiday",
                    },
                ]
            },
        )
        assert bulk_sched_resp.status_code == 201, bulk_sched_resp.text
        bulk_items = bulk_sched_resp.json()
        assert [item["type"] for item in bulk_items] == ["AVAILABLE", "LEAVE", "HOLIDAY"]
        holiday_id = bulk_items[2]["id"]

        # 3. List & delete schedule entry under RLS
        list_sched_resp = client.get("/api/v1/doctor/schedule", headers=owner_a_headers)
        assert list_sched_resp.status_code == 200, list_sched_resp.text
        assert list_sched_resp.json()["total"] == 4

        del_sched_resp = client.delete(
            f"/api/v1/doctor/schedule/{holiday_id}",
            headers=owner_a_headers,
        )
        assert del_sched_resp.status_code == 204, del_sched_resp.text

        invalidate_slot_cache(clinic_a["doctor_id"])

        # 4. Dashboard appointments WITHOUT Idempotency-Key (create_appointment path)
        book_1_resp = client.post(
            "/api/v1/doctor/appointments",
            headers=owner_a_headers,
            json={
                "staff_id": str(clinic_a["staff_id"]),
                "patient_name": "Riya Patel",
                "patient_contact": "+919876543210",
                "date": target_date.isoformat(),
                "start_time": "09:00:00",
                "end_time": "09:30:00",
                "reason": "Initial Consult",
                "notes": "First visit notes",
            },
        )
        assert book_1_resp.status_code == 201, book_1_resp.text
        appt_1 = book_1_resp.json()
        assert appt_1["status"] == "BOOKED"
        assert appt_1["staff_id"] == str(clinic_a["staff_id"])
        assert appt_1["staff_name"] == clinic_a["staff_full_name"]

        book_2_resp = client.post(
            "/api/v1/doctor/appointments",
            headers=owner_a_headers,
            json={
                "staff_id": str(clinic_a["staff_id"]),
                "patient_name": "Arjun Mehta",
                "patient_contact": "+919876543211",
                "date": target_date.isoformat(),
                "start_time": "09:30:00",
                "end_time": "10:00:00",
                "reason": "Checkup",
            },
        )
        assert book_2_resp.status_code == 201, book_2_resp.text
        appt_2 = book_2_resp.json()

        # 5. Cross-tenant API isolation under RLS: Tenant B gets 404 on Tenant A appointments
        assert (
            client.get(
                f"/api/v1/doctor/appointments/{appt_1['id']}",
                headers=owner_b_headers,
            ).status_code
            == 404
        )
        assert (
            client.patch(
                f"/api/v1/doctor/appointments/{appt_1['id']}",
                headers=owner_b_headers,
                json={
                    "staff_id": str(clinic_b["staff_id"]),
                    "date": reschedule_date.isoformat(),
                    "start_time": "10:00:00",
                    "end_time": "10:30:00",
                },
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/doctor/appointments/{appt_1['id']}/cancel",
                headers=owner_b_headers,
            ).status_code
            == 404
        )
        assert (
            client.post(
                f"/api/v1/doctor/appointments/{appt_1['id']}/complete",
                headers=staff_b_headers,
            ).status_code
            == 404
        )

        # 6. Reschedule appt_1 with updated time, reason, and notes
        resched_resp = client.patch(
            f"/api/v1/doctor/appointments/{appt_1['id']}",
            headers=owner_a_headers,
            json={
                "staff_id": str(clinic_a["staff_id"]),
                "date": reschedule_date.isoformat(),
                "start_time": "10:00:00",
                "end_time": "10:30:00",
                "reason": "Follow-up Review",
                "notes": "Updated clinical notes",
            },
        )
        assert resched_resp.status_code == 200, resched_resp.text
        resched_data = resched_resp.json()
        assert resched_data["date"] == reschedule_date.isoformat()
        assert resched_data["start_time"] == "10:00:00"
        assert resched_data["reason"] == "Follow-up Review"
        assert resched_data["notes"] == "Updated clinical notes"

        # 7. Complete appt_1 as assigned staff doctor
        complete_resp = client.post(
            f"/api/v1/doctor/appointments/{appt_1['id']}/complete",
            headers=staff_a_headers,
        )
        assert complete_resp.status_code == 200, complete_resp.text
        assert complete_resp.json()["status"] == "COMPLETED"

        # 8. Cancel appt_2 as clinic owner
        cancel_resp = client.post(
            f"/api/v1/doctor/appointments/{appt_2['id']}/cancel",
            headers=owner_a_headers,
        )
        assert cancel_resp.status_code == 200, cancel_resp.text
        assert cancel_resp.json()["status"] == "CANCELLED"
    finally:
        invalidate_slot_cache(clinic_a["doctor_id"])
        invalidate_slot_cache(clinic_b["doctor_id"])
        _cleanup_seeded_tenants(
            AdminSession,
            [clinic_a["doctor_id"], clinic_b["doctor_id"]],
            [clinic_a["tenant_id"], clinic_b["tenant_id"]],
        )


def test_postgres_rls_api_schedule_and_appointment_lifecycle_under_app_user(
    postgres_rls_urls, monkeypatch
):
    """
    Full HTTP TestClient lifecycle against PostgreSQL `app_user` (NOBYPASSRLS):
    single & bulk schedules, delete schedule, dashboard booking without Idempotency-Key,
    reschedule (time + reason/notes), staff-doctor complete, owner cancel, and cross-tenant 404s.
    """
    admin_url, rls_url = postgres_rls_urls
    with _rls_app_testclient(monkeypatch, admin_url, rls_url) as (client, AdminSession, _AppSession):
        _run_api_schedule_and_appointment_lifecycle(client, AdminSession)


def _make_commit_race_session_wrapper(race_state: dict):
    def wrap_session_factory(AppSession):
        def _create_wrapped_session():
            session = AppSession()
            if not race_state["arm_commit_race"]:
                return session

            orig_commit = session.commit
            orig_rollback = session.rollback
            commit_calls = {"count": 0}
            winner_seeded = {"done": False}

            def commit_raising_conflict():
                commit_calls["count"] += 1
                if commit_calls["count"] == 1:
                    raise IntegrityError(
                        "INSERT INTO appointments ...",
                        {},
                        Exception("uq_staff_doctor_active_slot"),
                    )
                return orig_commit()

            def rollback_then_seed_winner():
                orig_rollback()
                if not winner_seeded["done"] and race_state["winner_seed"] is not None:
                    winner_seeded["done"] = True
                    seed = race_state["winner_seed"]
                    wdb = race_state["AdminSession"]()
                    try:
                        wdb.add(seed["appointment"])
                        wdb.flush()
                        wdb.add(seed["idempotency_record"])
                        wdb.commit()
                    finally:
                        wdb.close()

            session.commit = commit_raising_conflict
            session.rollback = rollback_then_seed_winner
            return session

        return _create_wrapped_session

    return wrap_session_factory


def _run_public_booking_idempotency_and_purge(
    client: TestClient,
    AdminSession: sessionmaker,
    monkeypatch: pytest.MonkeyPatch,
    race_state: dict,
) -> None:
    clinic = _seed_clinic(AdminSession, tag="pub", staff_local_part="priya")
    race_state["AdminSession"] = AdminSession
    try:
        today = get_clinic_now().date()
        target_date = _next_future_weekday(today, min_days_ahead=3)

        expired_idem_id = uuid.uuid4()
        now_utc = datetime.now(timezone.utc)
        admin_db = AdminSession()
        try:
            admin_db.add(
                Schedule(
                    doctor_id=clinic["doctor_id"],
                    tenant_id=clinic["tenant_id"],
                    date=target_date,
                    start_time=time(9, 0),
                    end_time=time(13, 0),
                    type="AVAILABLE",
                )
            )
            admin_db.add(
                IdempotencyRecord(
                    id=expired_idem_id,
                    doctor_id=clinic["doctor_id"],
                    tenant_id=clinic["tenant_id"],
                    endpoint=f"POST:/public/tenants/{clinic['slug']}/appointments",
                    idempotency_key=f"expired-{uuid.uuid4().hex[:8]}",
                    request_hash="e" * 64,
                    status_code=201,
                    response_body={},
                    expires_at=now_utc - timedelta(hours=2),
                )
            )
            admin_db.commit()
        finally:
            admin_db.close()

        invalidate_slot_cache(clinic["doctor_id"])
        pub_headers = {"X-GSC-Tenant-Host": clinic["hostname"]}

        # 1. Non-idempotent public booking (no Idempotency-Key)
        non_idem_resp = client.post(
            f"/api/v1/public/tenants/{clinic['slug']}/appointments",
            headers=pub_headers,
            json={
                "patient_name": "Public Walkin",
                "patient_phone": "+919900112233",
                "appointment_date": target_date.isoformat(),
                "appointment_time": "09:00",
                "staff_id": str(clinic["staff_id"]),
            },
        )
        assert non_idem_resp.status_code == 201, non_idem_resp.text
        assert non_idem_resp.json()["status"] == "BOOKED"

        # 2. Idempotent public booking triggers post-commit purge of expired row under RLS
        idempotency_service._last_purge_monotonic = None
        idem_key = f"pub-idem-{uuid.uuid4().hex[:8]}"
        idem_payload = {
            "patient_name": "Idem Patient",
            "patient_phone": "+919900112244",
            "appointment_date": target_date.isoformat(),
            "appointment_time": "09:30",
            "staff_id": str(clinic["staff_id"]),
        }
        idem_resp = client.post(
            f"/api/v1/public/tenants/{clinic['slug']}/appointments",
            headers={**pub_headers, "Idempotency-Key": idem_key},
            json=idem_payload,
        )
        assert idem_resp.status_code == 201, idem_resp.text
        idem_appt_id = idem_resp.json()["appointment_id"]

        verify_db = AdminSession()
        try:
            remaining_expired = (
                verify_db.query(IdempotencyRecord)
                .filter(IdempotencyRecord.id == expired_idem_id)
                .first()
            )
            assert remaining_expired is None
        finally:
            verify_db.close()

        # 3. Direct idempotent replay returns same appointment_id
        replay_resp = client.post(
            f"/api/v1/public/tenants/{clinic['slug']}/appointments",
            headers={**pub_headers, "Idempotency-Key": idem_key},
            json=idem_payload,
        )
        assert replay_resp.status_code == 201, replay_resp.text
        assert replay_resp.json()["appointment_id"] == idem_appt_id

        # 4. Simulated flush-collision IntegrityError -> rollback -> re-bind -> replay 201 (not 409)
        real_lookup = idempotency_service.lookup_idempotency_record
        lookup_calls = {"count": 0}

        def racing_flush_lookup(*args, **kwargs):
            lookup_calls["count"] += 1
            if lookup_calls["count"] == 1:
                return None
            return real_lookup(*args, **kwargs)

        with monkeypatch.context() as flush_ctx:
            flush_ctx.setattr(
                idempotency_service,
                "lookup_idempotency_record",
                racing_flush_lookup,
            )
            flush_race_resp = client.post(
                f"/api/v1/public/tenants/{clinic['slug']}/appointments",
                headers={**pub_headers, "Idempotency-Key": idem_key},
                json=idem_payload,
            )
        assert flush_race_resp.status_code == 201, flush_race_resp.text
        assert flush_race_resp.json()["appointment_id"] == idem_appt_id
        assert lookup_calls["count"] == 2

        # 5. Simulated commit-collision IntegrityError -> rollback -> re-bind -> replay 201
        commit_race_key = f"pub-commit-race-{uuid.uuid4().hex[:8]}"
        commit_race_payload = {
            "patient_name": "Commit Race Patient",
            "patient_phone": "+919900112255",
            "appointment_date": target_date.isoformat(),
            "appointment_time": "10:00",
            "staff_id": str(clinic["staff_id"]),
        }
        expected_create_req = AppointmentCreateRequest(
            staff_id=clinic["staff_id"],
            patient_name="Commit Race Patient",
            patient_contact="+919900112255",
            date=target_date,
            start_time=time(10, 0),
            end_time=time(10, 30),
            reason="In-Clinic Consultation",
            notes=None,
        )
        winner_appt_id = uuid.uuid4()
        winner_appt = Appointment(
            id=winner_appt_id,
            doctor_id=clinic["doctor_id"],
            tenant_id=clinic["tenant_id"],
            staff_id=clinic["staff_id"],
            patient_id=None,
            patient_name="Commit Race Patient",
            patient_contact="+919900112255",
            date=target_date,
            start_time=time(10, 0),
            end_time=time(10, 30),
            reason="In-Clinic Consultation",
            notes=None,
            status="BOOKED",
        )
        winner_response_body = AppointmentResponse(
            id=winner_appt_id,
            doctor_id=clinic["doctor_id"],
            staff_id=clinic["staff_id"],
            staff_name=clinic["staff_full_name"],
            doctor_name="Dr. Owner PUB",
            patient_id=winner_appt.patient_id,
            request_id=None,
            patient_name="Commit Race Patient",
            patient_contact="+919900112255",
            date=target_date,
            start_time=time(10, 0),
            end_time=time(10, 30),
            reason="In-Clinic Consultation",
            notes=None,
            status="BOOKED",
            created_at=now_utc,
            updated_at=now_utc,
        ).model_dump(mode="json")
        winner_idem = IdempotencyRecord(
            doctor_id=clinic["doctor_id"],
            tenant_id=clinic["tenant_id"],
            endpoint=f"POST:/public/tenants/{clinic['slug']}/appointments",
            idempotency_key=commit_race_key,
            request_hash=idempotency_service.compute_request_hash(expected_create_req),
            status_code=201,
            response_body=winner_response_body,
            appointment_id=winner_appt_id,
            expires_at=now_utc + timedelta(hours=1),
        )
        race_state["winner_seed"] = {
            "appointment": winner_appt,
            "idempotency_record": winner_idem,
        }
        race_state["arm_commit_race"] = True
        try:
            commit_race_resp = client.post(
                f"/api/v1/public/tenants/{clinic['slug']}/appointments",
                headers={**pub_headers, "Idempotency-Key": commit_race_key},
                json=commit_race_payload,
            )
        finally:
            race_state["arm_commit_race"] = False

        assert commit_race_resp.status_code == 201, commit_race_resp.text
        assert commit_race_resp.json()["appointment_id"] == str(winner_appt_id)
    finally:
        idempotency_service._last_purge_monotonic = None
        invalidate_slot_cache(clinic["doctor_id"])
        _cleanup_seeded_tenants(
            AdminSession,
            [clinic["doctor_id"]],
            [clinic["tenant_id"]],
        )


def test_postgres_rls_public_booking_idempotency_and_purge_under_app_user(
    postgres_rls_urls, monkeypatch
):
    """
    Exercise POST /api/v1/public/tenants/{slug}/appointments under PostgreSQL `app_user`:
    non-idempotent booking, idempotent booking + replay, post-commit expired idempotency purge,
    flush-collision IntegrityError replay, and commit-collision IntegrityError replay.
    """
    admin_url, rls_url = postgres_rls_urls
    race_state = {
        "arm_commit_race": False,
        "AdminSession": None,
        "winner_seed": None,
    }
    with _rls_app_testclient(
        monkeypatch,
        admin_url,
        rls_url,
        session_factory_wrapper=_make_commit_race_session_wrapper(race_state),
    ) as (client, AdminSession, _AppSession):
        _run_public_booking_idempotency_and_purge(client, AdminSession, monkeypatch, race_state)


def _run_staff_reset_password_success_and_optimistic_lock(
    client: TestClient,
    AdminSession: sessionmaker,
    monkeypatch: pytest.MonkeyPatch,
    *,
    simulate_lock_via_update_hook: bool = False,
) -> None:
    clinic = _seed_clinic(
        AdminSession,
        tag="pwd",
        staff_local_part="resetuser",
        must_change_password=True,
    )
    race_staff_id = uuid.uuid4()
    race_username = f"racereset@{clinic['hostname']}"
    admin_db = AdminSession()
    try:
        admin_db.add(
            StaffMember(
                id=race_staff_id,
                doctor_id=clinic["doctor_id"],
                tenant_id=clinic["tenant_id"],
                full_name="Dr. Race Tester",
                role="Doctor",
                speciality="General Physician",
                status="active",
                can_login=True,
                email=f"race-{race_staff_id.hex[:6]}@clinic.com",
                username=race_username,
                token_version=1,
                must_change_password=True,
            )
        )
        admin_db.commit()
    finally:
        admin_db.close()

    try:
        monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
        step = get_settings().STAFF_RESET_CODE_STEP_SECONDS
        window = int(1_700_000_100.0 // step)

        # 1. Success path under RLS
        valid_code = security.generate_staff_reset_code(clinic["staff_id"], 1, window)
        sub_headers = {"X-GSC-Tenant-Host": clinic["hostname"]}
        ok_resp = client.post(
            "/api/v1/auth/staff/reset-password",
            headers=sub_headers,
            json={
                "username": clinic["username"],
                "code": valid_code,
                "new_password": "NewStrongPassword123!",
            },
        )
        assert ok_resp.status_code == 200, ok_resp.text
        assert ok_resp.json()["detail"] == "Password set. Please log in."

        verify_db = AdminSession()
        try:
            updated_staff = (
                verify_db.query(StaffMember)
                .filter(StaffMember.id == clinic["staff_id"])
                .one()
            )
            assert updated_staff.token_version == 2
            assert updated_staff.must_change_password is False
            audit_row = (
                verify_db.query(AuditEvent)
                .filter(
                    AuditEvent.tenant_id == clinic["tenant_id"],
                    AuditEvent.actor_id == clinic["staff_id"],
                    AuditEvent.action == "password_changed",
                )
                .first()
            )
            assert audit_row is not None
        finally:
            verify_db.close()

        # Staff member can now log in via subdomain /api/v1/auth/login under RLS
        login_resp = client.post(
            "/api/v1/auth/login",
            headers=sub_headers,
            json={
                "email": clinic["username"],
                "password": "NewStrongPassword123!",
                "login_tab": "staff",
            },
        )
        assert login_resp.status_code == 200, login_resp.text
        assert login_resp.json()["doctor"]["staff_id"] == str(clinic["staff_id"])

        # 2. Optimistic-lock conflict path under RLS
        race_code = security.generate_staff_reset_code(race_staff_id, 1, window)
        orig_hash_password = security.hash_password

        def hash_and_bump_version(pw: str) -> str:
            bump_db = AdminSession()
            try:
                bump_db.query(StaffMember).filter(StaffMember.id == race_staff_id).update(
                    {StaffMember.token_version: 2},
                    synchronize_session=False,
                )
                bump_db.commit()
            finally:
                bump_db.close()
            return orig_hash_password(pw)

        with monkeypatch.context() as race_ctx:
            if simulate_lock_via_update_hook:
                orig_query_update = Query.update

                def update_returning_zero(self, values, synchronize_session="evaluate", update_args=None):
                    col_desc = self.column_descriptions[0] if self.column_descriptions else {}
                    if col_desc.get("entity") is StaffMember:
                        return 0
                    return orig_query_update(
                        self,
                        values,
                        synchronize_session=synchronize_session,
                        update_args=update_args,
                    )

                race_ctx.setattr(Query, "update", update_returning_zero)
            else:
                race_ctx.setattr(
                    "app.services.auth_service.hash_password",
                    hash_and_bump_version,
                )
            race_resp = client.post(
                "/api/v1/auth/staff/reset-password",
                headers=sub_headers,
                json={
                    "username": race_username,
                    "code": race_code,
                    "new_password": "AnotherStrongPassword123!",
                },
            )
        assert race_resp.status_code == 400, race_resp.text
        assert race_resp.json()["detail"] == "Invalid User ID or code"
    finally:
        _cleanup_seeded_tenants(
            AdminSession,
            [clinic["doctor_id"]],
            [clinic["tenant_id"]],
        )


def test_postgres_rls_staff_reset_password_success_and_optimistic_lock_under_app_user(
    postgres_rls_urls, monkeypatch
):
    """
    Exercise POST /api/v1/auth/staff/reset-password under PostgreSQL `app_user`:
    both success path (surviving post-commit db.expire(staff)) and optimistic-lock conflict
    (concurrent token_version bump -> HTTP 400, no HTTP 500 ObjectDeletedError).
    """
    admin_url, rls_url = postgres_rls_urls
    with _rls_app_testclient(monkeypatch, admin_url, rls_url) as (client, AdminSession, _AppSession):
        _run_staff_reset_password_success_and_optimistic_lock(client, AdminSession, monkeypatch)


def test_postgres_rls_fail_closed_guard_when_required_env_missing():
    """
    Verify REQUIRE_POSTGRES_RLS_TESTS=true fails loudly instead of silently skipping
    when RLS_APP_DATABASE_URL or TEST_DATABASE_URL is absent or non-PostgreSQL.
    """
    with pytest.raises(pytest.fail.Exception):
        ensure_postgres_rls_configured(
            {
                "REQUIRE_POSTGRES_RLS_TESTS": "true",
                "RLS_APP_DATABASE_URL": "",
                "TEST_DATABASE_URL": "postgresql+psycopg://postgres:postgres@localhost:5432/db",
            }
        )

    with pytest.raises(pytest.fail.Exception):
        ensure_postgres_rls_configured(
            {
                "REQUIRE_POSTGRES_RLS_TESTS": "true",
                "RLS_APP_DATABASE_URL": "sqlite:///:memory:",
                "TEST_DATABASE_URL": "postgresql+psycopg://postgres:postgres@localhost:5432/db",
            }
        )

    with pytest.raises(pytest.fail.Exception):
        ensure_postgres_rls_configured(
            {
                "REQUIRE_POSTGRES_RLS_TESTS": "true",
                "RLS_APP_DATABASE_URL": "postgresql+psycopg://app_user:pw@localhost:5432/db",
                "TEST_DATABASE_URL": "",
                "DATABASE_URL": "",
            }
        )

    with pytest.raises(pytest.skip.Exception):
        ensure_postgres_rls_configured(
            {
                "REQUIRE_POSTGRES_RLS_TESTS": "false",
                "RLS_APP_DATABASE_URL": "",
            }
        )

    admin_url, rls_url = ensure_postgres_rls_configured(
        {
            "REQUIRE_POSTGRES_RLS_TESTS": "true",
            "RLS_APP_DATABASE_URL": "postgresql+psycopg://app_user:pw@localhost:5432/db",
            "TEST_DATABASE_URL": "postgresql+psycopg://postgres:pw@localhost:5432/db",
        }
    )
    assert admin_url.startswith("postgresql")
    assert rls_url.startswith("postgresql")


def test_ci_workflow_runs_postgres_rls_suite_without_skip():
    """
    Validate .github/workflows/ci.yml YAML syntax and verify the dedicated app_user
    pytest step runs non-skippably alongside full backend pytest and Ruff lint.
    """
    assert CI_WORKFLOW_PATH.exists(), f"Missing CI workflow: {CI_WORKFLOW_PATH}"
    ci_data = yaml.safe_load(CI_WORKFLOW_PATH.read_text(encoding="utf-8"))

    backend_job = ci_data["jobs"]["backend-checks"]
    steps = backend_job["steps"]
    steps_by_name = {step.get("name"): step for step in steps if step.get("name")}

    assert "Lint with Ruff" in steps_by_name
    assert "ruff check backend/" in steps_by_name["Lint with Ruff"]["run"]

    assert "Provision Non-Owner PostgreSQL Role for RLS Verification" in steps_by_name
    provision_run = steps_by_name["Provision Non-Owner PostgreSQL Role for RLS Verification"]["run"]
    assert "scripts/provision_rls_app_user.py" in provision_run
    assert "--role app_user" in provision_run
    assert "--verify-only" in provision_run
    provision_script = REPO_ROOT / "scripts" / "provision_rls_app_user.py"
    assert provision_script.exists(), f"Missing provisioning script: {provision_script}"
    assert "NOBYPASSRLS" in provision_script.read_text(encoding="utf-8")

    rls_step = steps_by_name.get("Run PostgreSQL RLS Lifecycle Suite (app_user)")
    assert rls_step is not None, "Missing dedicated PostgreSQL RLS CI step"
    rls_env = rls_step.get("env", {})
    assert str(rls_env.get("REQUIRE_POSTGRES_RLS_TESTS", "")).lower() == "true"
    assert "app_user" in str(rls_env.get("RLS_APP_DATABASE_URL", ""))
    assert "tests/test_rls_postgres.py" in rls_step["run"]
    assert "-rs" in rls_step["run"]

    full_pytest_step = steps_by_name.get("Run Backend Pytest Suite with Coverage")
    assert full_pytest_step is not None
    full_env = full_pytest_step.get("env", {})
    assert str(full_env.get("REQUIRE_POSTGRES_RLS_TESTS", "")).lower() == "true"
    assert "app_user" in str(full_env.get("RLS_APP_DATABASE_URL", ""))
    assert "pytest tests/" in full_pytest_step["run"]


def test_rls_test_settings_isolation_overrides_production_env(monkeypatch):
    """
    Regression test for LOW-P3-01: _isolate_rls_test_settings must force ENVIRONMENT='test'
    so clearing PROXY_SHARED_SECRET and REDIS_URL does not trigger Settings.validate_production_settings
    ValueError when a local .env sets ENVIRONMENT=production or ENVIRONMENT=staging.
    """
    try:
        for env_name in ("production", "staging"):
            monkeypatch.setenv("ENVIRONMENT", env_name)
            monkeypatch.setenv("COOKIE_SAMESITE", "none")
            monkeypatch.setenv("EMAIL_BACKEND", "resend")
            monkeypatch.setenv("STORAGE_BACKEND", "s3")
            monkeypatch.setenv("PROXY_SHARED_SECRET", "prod-secret")
            monkeypatch.setenv("REDIS_URL", "redis://localhost:6379/0")

            cfg = _isolate_rls_test_settings(monkeypatch)
            assert cfg.ENVIRONMENT == "test"
            assert cfg.PROXY_SHARED_SECRET == ""
            assert cfg.REDIS_URL == ""
            assert cfg.REQUIRE_EMAIL_VERIFICATION is False
            assert cfg.TENANT_BASE_DOMAIN == "gosmartclinic.com"
            assert cfg.COOKIE_SAMESITE == "lax"
            assert cfg.EMAIL_BACKEND == "console"
            assert cfg.STORAGE_BACKEND == "local"
    finally:
        get_settings.cache_clear()
        limiter.reset()


def test_rls_api_lifecycle_local_simulated_rls_parity(tmp_path, monkeypatch):
    """
    Execute all 3 Phase 3 HTTP TestClient lifecycle runners locally against SQLite
    with per-session simulated FORCE ROW LEVEL SECURITY enforcement so every route payload,
    auth/host header, race mock, and FK-safe teardown is verified even without local PostgreSQL.
    """
    race_state = {
        "arm_commit_race": False,
        "AdminSession": None,
        "winner_seed": None,
    }
    with _sqlite_rls_parity_testclient(
        tmp_path,
        monkeypatch,
        session_factory_wrapper=_make_commit_race_session_wrapper(race_state),
    ) as (client, SessionFactory):
        _run_api_schedule_and_appointment_lifecycle(client, SessionFactory)
        limiter.reset()
        _run_public_booking_idempotency_and_purge(client, SessionFactory, monkeypatch, race_state)
        limiter.reset()
        _run_staff_reset_password_success_and_optimistic_lock(
            client,
            SessionFactory,
            monkeypatch,
            simulate_lock_via_update_hook=True,
        )


def test_inventory_models_enforced_in_simulated_rls_parity(tmp_path, monkeypatch):
    """
    Verify inventory_items, inventory_batches, and inventory_transactions fail closed
    without active tenant context while global inventory_catalogue_items remains readable.
    """
    with _sqlite_rls_parity_testclient(tmp_path, monkeypatch) as (_client, SessionFactory):
        doc_id = uuid.uuid4()
        tenant_id = uuid.uuid4()
        item_id = uuid.uuid4()
        batch_id = uuid.uuid4()

        seed_db = SessionFactory()
        try:
            seed_db.add(Doctor(id=doc_id, email="inv-rls@clinic.com", full_name="Dr Inv", auth_provider="email", is_active=True))
            seed_db.flush()
            seed_db.add(Tenant(id=tenant_id, doctor_id=doc_id, slug="inv-rls", status="active"))
            seed_db.flush()
            seed_db.add(
                InventoryCatalogueItem(
                    catalogue_code="SIM-001",
                    name="Simulated Catalogue Med",
                    category="Medicines",
                    default_unit="Strip",
                    search_text="simulated catalogue med",
                )
            )
            seed_db.add(
                InventoryItem(
                    id=item_id,
                    doctor_id=doc_id,
                    tenant_id=tenant_id,
                    name="Clinic Item",
                    category="Medicines",
                    unit="Strip",
                )
            )
            seed_db.flush()
            seed_db.add(
                InventoryBatch(
                    id=batch_id,
                    doctor_id=doc_id,
                    tenant_id=tenant_id,
                    item_id=item_id,
                    initial_quantity=Decimal("5.000"),
                    remaining_quantity=Decimal("5.000"),
                )
            )
            seed_db.flush()
            seed_db.add(
                InventoryTransaction(
                    doctor_id=doc_id,
                    tenant_id=tenant_id,
                    item_id=item_id,
                    batch_id=batch_id,
                    transaction_type="OPENING_STOCK",
                    quantity_delta=Decimal("5.000"),
                    balance_after_batch=Decimal("5.000"),
                    performed_by_type="doctor",
                    performed_by_id=doc_id,
                    performed_by_name="Dr Inv",
                )
            )
            seed_db.commit()
        finally:
            seed_db.close()

        guarded_db = SessionFactory()
        guarded_db.info["_sim_rls_enabled"] = True
        guarded_db.info["_sim_rls_tid"] = None
        guarded_db.info["_sim_rls_in_refresh"] = False
        try:
            # Global catalogue table stays readable outside tenant RLS
            assert len(guarded_db.query(InventoryCatalogueItem).all()) == 1

            # Tenant-scoped inventory tables fail closed when _sim_rls_tid is None
            for model in (InventoryItem, InventoryBatch, InventoryTransaction):
                with pytest.raises(AssertionError, match="Simulated RLS violation"):
                    guarded_db.query(model).all()

            # Binding tenant context unlocks queries
            db_mod.set_db_tenant_context(guarded_db, tenant_id)
            assert len(guarded_db.query(InventoryItem).all()) == 1
            assert len(guarded_db.query(InventoryBatch).all()) == 1
            assert len(guarded_db.query(InventoryTransaction).all()) == 1
        finally:
            guarded_db.close()
