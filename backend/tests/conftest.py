import os
import uuid

# Use fast bcrypt work factor, isolate test defaults from local `.env*` overrides,
# and disable external Sentry/email network calls during pytest runs.
os.environ.setdefault("BCRYPT_ROUNDS", "4")
os.environ.setdefault("SENTRY_DSN", "")
os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("EMAIL_BACKEND", "console")
os.environ.setdefault("RESEND_API_KEY", "")
os.environ.setdefault("STORAGE_BACKEND", "local")
os.environ.setdefault("REQUIRE_EMAIL_VERIFICATION", "false")
os.environ.setdefault("GOOGLE_CLIENT_ID", "")
os.environ.setdefault("JWT_SECRET_KEY", "test-jwt-secret-key-minimum-32-characters-long")
os.environ.setdefault("RATE_LIMIT_AUTH", "5/minute")
os.environ.setdefault("RATE_LIMIT_AUTH_GOOGLE", "10/minute")
os.environ.setdefault("RATE_LIMIT_GLOBAL", "100/minute")

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

import app.core.security as security_mod
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.main import app
from app.models.appointment import Appointment
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.idempotency import IdempotencyRecord
from app.models.refresh_token import RefreshToken
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.models.verification_token import EmailVerificationToken

TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL", "sqlite:///:memory:")
_is_sqlite = TEST_DATABASE_URL.startswith("sqlite")
_engine_kwargs = (
    {"connect_args": {"check_same_thread": False}, "poolclass": StaticPool}
    if _is_sqlite
    else {"pool_pre_ping": True}
)
test_engine = create_engine(
    TEST_DATABASE_URL,
    **_engine_kwargs,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="session", autouse=True)
def _init_test_schema():
    Base.metadata.create_all(bind=test_engine)
    yield
    Base.metadata.drop_all(bind=test_engine)


@pytest.fixture(scope="function")
def db_session():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.rollback()
        for table in reversed(Base.metadata.sorted_tables):
            db.execute(table.delete())
        db.commit()
        db.close()


@pytest.fixture(scope="function")
def db(db_session):
    return db_session


@pytest.fixture(scope="function")
def test_db(db_session):
    return db_session


@pytest.fixture(scope="function")
def client(db_session):
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _isolate_email_verification_setting(monkeypatch):
    """Ensure local .env overrides do not leak into tests via cached settings."""
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "false")
    monkeypatch.setenv("EMAIL_BACKEND", "console")
    monkeypatch.setenv("RESEND_API_KEY", "")
    monkeypatch.setenv("SENTRY_DSN", "")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()


@pytest.fixture(autouse=True)
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


_active_test_binds = [test_engine]


def _record_session_bind(session: Session) -> None:
    try:
        bind = session.get_bind()
        if bind is not None and (_active_test_binds[-1] is not bind):
            _active_test_binds.append(bind)
            if len(_active_test_binds) > 6:
                del _active_test_binds[:-6]
    except Exception:
        pass


@event.listens_for(Session, "after_begin")
def _track_test_session_begin(session: Session, _transaction, _connection) -> None:
    _record_session_bind(session)


def _ensure_test_fixture_tenants(session: Session) -> None:
    """
    Backfill `tenant_id` and ensure backing `Tenant` rows exist on direct ORM test fixtures
    that instantiate child records (StaffMember, Appointment, Schedule, IdempotencyRecord,
    EmailVerificationToken, RefreshToken) without going through onboarding/auth services.
    """
    _record_session_bind(session)
    doctor_child_types = (
        StaffMember,
        Appointment,
        Schedule,
        IdempotencyRecord,
        EmailVerificationToken,
    )
    pending_by_doc: dict[uuid.UUID, Tenant] = {
        obj.doctor_id: obj
        for obj in session.new
        if isinstance(obj, Tenant) and obj.doctor_id is not None
    }
    pending_by_tid: dict[uuid.UUID, Tenant] = {
        obj.id: obj
        for obj in session.new
        if isinstance(obj, Tenant) and obj.id is not None
    }
    pending_doctors: set[uuid.UUID] = {
        obj.id
        for obj in session.new
        if isinstance(obj, Doctor) and obj.id is not None
    }

    with session.no_autoflush:
        for obj in list(session.new):
            if isinstance(obj, doctor_child_types):
                doc_id = getattr(obj, "doctor_id", None)
                if doc_id is None:
                    continue
                existing_tid = getattr(obj, "tenant_id", None)
                if existing_tid is not None:
                    tenant = pending_by_tid.get(existing_tid) or pending_by_doc.get(doc_id)
                    if tenant is None:
                        tenant = (
                            session.query(Tenant)
                            .filter((Tenant.id == existing_tid) | (Tenant.doctor_id == doc_id))
                            .first()
                        )
                    if tenant is None:
                        doc_exists = (doc_id in pending_doctors) or (
                            session.query(Doctor.id).filter(Doctor.id == doc_id).first() is not None
                        )
                        if doc_exists:
                            tenant = Tenant(
                                id=existing_tid,
                                doctor_id=doc_id,
                                slug=f"test-{uuid.UUID(str(doc_id)).hex[:12]}",
                                status="active",
                            )
                            session.add(tenant)
                            pending_by_doc[doc_id] = tenant
                            pending_by_tid[existing_tid] = tenant
                    continue

                tenant = pending_by_doc.get(doc_id)
                if tenant is None:
                    tenant = session.query(Tenant).filter(Tenant.doctor_id == doc_id).first()
                if tenant is None:
                    det_tid = uuid.uuid5(uuid.NAMESPACE_DNS, f"gsc-tenant:{doc_id}")
                    tenant = Tenant(
                        id=det_tid,
                        doctor_id=doc_id,
                        slug=f"test-{uuid.UUID(str(doc_id)).hex[:12]}",
                        status="active",
                    )
                    session.add(tenant)
                    pending_by_doc[doc_id] = tenant
                    pending_by_tid[det_tid] = tenant
                if tenant.id is None:
                    tenant.id = uuid.uuid4()
                obj.tenant_id = tenant.id
            elif isinstance(obj, RefreshToken) and getattr(obj, "tenant_id", None) is None:
                if not getattr(obj, "scope", None):
                    obj.scope = "tenant"
                uid = getattr(obj, "user_id", None)
                utype = getattr(obj, "user_type", None)
                if uid is not None and utype == "doctor":
                    t = pending_by_doc.get(uid) or session.query(Tenant).filter(Tenant.doctor_id == uid).first()
                    if t is not None:
                        obj.tenant_id = t.id
                elif uid is not None and utype == "staff":
                    st = session.query(StaffMember).filter(StaffMember.id == uid).first()
                    if st is not None and st.tenant_id is not None:
                        obj.tenant_id = st.tenant_id


_real_session_flush = Session.flush


def _test_session_flush(self: Session, objects=None) -> None:
    """
    Ensure `Doctor` and `Tenant` rows are flushed before child rows (`StaffMember`,
    `Schedule`, `Appointment`, etc.) because child models reference `tenants.id` via
    FK without an ORM `relationship()`, so UOW otherwise emits child inserts first.
    """
    if self.info.get("_in_test_flush_split"):
        return _real_session_flush(self, objects)

    _ensure_test_fixture_tenants(self)
    new_doctors = [o for o in self.new if isinstance(o, Doctor)]
    new_tenants = [o for o in self.new if isinstance(o, Tenant)]
    has_other = any(not isinstance(o, (Doctor, Tenant)) for o in self.new)

    if (new_doctors or new_tenants) and has_other:
        self.info["_in_test_flush_split"] = True
        try:
            if new_doctors:
                _real_session_flush(self, new_doctors)
            if new_tenants:
                _real_session_flush(self, new_tenants)
            return _real_session_flush(self, objects)
        finally:
            self.info.pop("_in_test_flush_split", None)

    return _real_session_flush(self, objects)


Session.flush = _test_session_flush


_real_create_access_token = security_mod.create_access_token


def _resolve_test_tenant_id(subject: str, claims: dict | None) -> str:
    user_type = (claims or {}).get("user_type", "doctor")
    if user_type == "staff":
        try:
            staff_uuid = uuid.UUID(str((claims or {}).get("staff_id") or subject))
        except (ValueError, TypeError):
            staff_uuid = None
        if staff_uuid is not None:
            for bind in reversed(_active_test_binds):
                try:
                    with bind.connect() as conn:
                        tid = conn.execute(
                            select(StaffMember.__table__.c.tenant_id).where(
                                StaffMember.__table__.c.id == staff_uuid
                            )
                        ).scalar()
                        if tid is not None:
                            return str(tid)
                except Exception:
                    continue

    doc_id_raw = (claims or {}).get("doctor_id") or subject
    try:
        doc_uuid = uuid.UUID(str(doc_id_raw))
    except (ValueError, TypeError):
        return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"gsc-tenant:{subject}"))

    for bind in reversed(_active_test_binds):
        try:
            with bind.connect() as conn:
                tid = conn.execute(
                    select(Tenant.__table__.c.id).where(Tenant.__table__.c.doctor_id == doc_uuid)
                ).scalar()
                if tid is not None:
                    return str(tid)
        except Exception:
            continue

    return str(uuid.uuid5(uuid.NAMESPACE_DNS, f"gsc-tenant:{doc_uuid}"))


def _test_create_access_token(
    subject: str,
    expires_delta=None,
    token_version=None,
    tenant_id=None,
    scope=None,
    claims=None,
) -> str:
    effective_tid = tenant_id
    if effective_tid is None and not (claims and "tenant_id" in claims):
        effective_tid = _resolve_test_tenant_id(subject, claims)
    effective_scope = scope
    if effective_scope is None and not (claims and "scope" in claims):
        effective_scope = "tenant"
    return _real_create_access_token(
        subject=subject,
        expires_delta=expires_delta,
        token_version=token_version,
        tenant_id=effective_tid,
        scope=effective_scope,
        claims=claims,
    )


security_mod.create_access_token = _test_create_access_token
