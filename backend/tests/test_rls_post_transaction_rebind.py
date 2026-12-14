"""Simulated-RLS post-transaction context re-binding tests (Phase 1 & reusable harness)."""
from datetime import date, datetime, time, timedelta, timezone
import re
from types import SimpleNamespace
from typing import Any, Iterable, Optional
import uuid

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, delete, event, select, text, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Query, Session, sessionmaker
from sqlalchemy.sql.elements import TextClause

import app.core.database as db_mod
from app.core import security, time as clinic_time
from app.core.config import get_settings
from app.core.host_context import HostContext, ResolvedTenantHost
from app.core.rate_limit import limiter
from app.models.appointment import Appointment
from app.models.audit_event import AuditEvent
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.idempotency import IdempotencyRecord
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.appointment import AppointmentCreateRequest, AppointmentRescheduleRequest
from app.schemas.schedule import ScheduleCreateRequest
from app.services import appointment_service, auth_service, idempotency_service, schedule_service
from app.services.auth_service import AuthService

RLS_PROTECTED_MODELS = (
    StaffMember,
    Appointment,
    Schedule,
    IdempotencyRecord,
    AuditEvent,
)
RLS_PROTECTED_TABLES = {model.__tablename__: model.__name__ for model in RLS_PROTECTED_MODELS}


class SimulatedRLSViolation(RuntimeError):
    """Raised when an RLS-protected operation runs while simulated app.tenant_id is unset."""


class SimulatedRLSHarness:
    """
    Deterministic simulated-RLS harness for SQLite unit/mock tests.

    Emulates PostgreSQL transaction-local `set_config('app.tenant_id', ..., true)`
    (`is_local=true`):
    - `db.commit()` and `db.rollback()` clear `current_tenant_id = None`.
    - `set_db_tenant_context(db, tid)` sets `current_tenant_id = tid` (unless `tid is None`).
    - Any `db.refresh(obj)`, `db.query(...)`, SQLAlchemy 2.0 `db.execute(select/update/delete/text)`,
      or lazy attribute/relationship reload after `db.expire()` targeting one of the 5
      `FORCE ROW LEVEL SECURITY` tables while `current_tenant_id != expected_tenant_id` raises
      `SimulatedRLSViolation` when `enforce=True`.
    """

    _LISTENER_INFO_KEY = "_simulated_rls_do_orm_execute_listener"

    def __init__(
        self,
        db: Session,
        expected_tenant_id: uuid.UUID,
        initial_tenant_id: Optional[uuid.UUID] = None,
        enforce: bool = True,
    ) -> None:
        self.db = db
        self.expected_tenant_id = expected_tenant_id
        self.current_tenant_id: Optional[uuid.UUID] = initial_tenant_id
        self.enforce = enforce
        self.events: list[tuple[str, Any]] = []
        self._in_refresh = False

    def _extract_rls_model_name(self, target: Any) -> Optional[str]:
        if isinstance(target, type) and issubclass(target, RLS_PROTECTED_MODELS):
            return target.__name__
        parent_cls = getattr(target, "class_", None)
        if isinstance(parent_cls, type) and issubclass(parent_cls, RLS_PROTECTED_MODELS):
            return parent_cls.__name__
        return None

    def _extract_rls_names_from_execute_state(self, exec_state: Any) -> list[str]:
        names: list[str] = []
        for mapper in getattr(exec_state, "all_mappers", ()):
            cls = getattr(mapper, "class_", None)
            if isinstance(cls, type) and issubclass(cls, RLS_PROTECTED_MODELS):
                if cls.__name__ not in names:
                    names.append(cls.__name__)

        stmt = getattr(exec_state, "statement", None)
        if hasattr(stmt, "get_final_froms"):
            for frm in stmt.get_final_froms():
                table_name = getattr(frm, "name", None)
                if table_name in RLS_PROTECTED_TABLES:
                    model_name = RLS_PROTECTED_TABLES[table_name]
                    if model_name not in names:
                        names.append(model_name)

        stmt_table = getattr(getattr(stmt, "table", None), "name", None)
        if stmt_table in RLS_PROTECTED_TABLES:
            model_name = RLS_PROTECTED_TABLES[stmt_table]
            if model_name not in names:
                names.append(model_name)

        if isinstance(stmt, TextClause):
            sql_text = stmt.text or ""
            for table_name, model_name in RLS_PROTECTED_TABLES.items():
                if re.search(rf"\b{re.escape(table_name)}\b", sql_text, re.IGNORECASE):
                    if model_name not in names:
                        names.append(model_name)

        return names

    def _assert_context_bound(self, op_desc: str) -> None:
        if self.enforce and self.current_tenant_id != self.expected_tenant_id:
            raise SimulatedRLSViolation(
                f"Simulated RLS failure during {op_desc}: "
                f"app.tenant_id={self.current_tenant_id!r}, expected={self.expected_tenant_id!r}"
            )

    def uninstall(self) -> None:
        prior = self.db.info.pop(self._LISTENER_INFO_KEY, None)
        if prior is not None and event.contains(self.db, "do_orm_execute", prior):
            event.remove(self.db, "do_orm_execute", prior)

    def __enter__(self) -> "SimulatedRLSHarness":
        return self

    def __exit__(self, _exc_type, _exc, _tb) -> None:
        self.uninstall()

    def install(
        self,
        monkeypatch: pytest.MonkeyPatch,
        service_modules: Iterable[Any] = (appointment_service,),
    ) -> "SimulatedRLSHarness":
        orig_commit = self.db.commit
        orig_rollback = self.db.rollback
        orig_refresh = self.db.refresh
        orig_query = self.db.query
        orig_set_ctx = db_mod.set_db_tenant_context

        self.uninstall()

        def tracked_commit() -> None:
            orig_commit()
            self.events.append(("commit", None))
            self.current_tenant_id = None

        def tracked_rollback() -> None:
            orig_rollback()
            self.events.append(("rollback", None))
            self.current_tenant_id = None

        def tracked_set_ctx(db: Session, tid: Optional[uuid.UUID]) -> None:
            self.events.append(("set_db_tenant_context", tid))
            if tid is not None:
                self.current_tenant_id = tid
            return orig_set_ctx(db, tid)

        def tracked_refresh(instance: Any, *args: Any, **kwargs: Any) -> None:
            if isinstance(instance, RLS_PROTECTED_MODELS):
                model_name = type(instance).__name__
                self._assert_context_bound(f"db.refresh({model_name})")
                self.events.append(("refresh", model_name))
            self._in_refresh = True
            try:
                return orig_refresh(instance, *args, **kwargs)
            finally:
                self._in_refresh = False

        def tracked_query(*entities: Any, **kwargs: Any):
            rls_names = [
                name
                for entity in entities
                if (name := self._extract_rls_model_name(entity)) is not None
            ]
            if rls_names:
                self._assert_context_bound(f"db.query({','.join(rls_names)})")
                for name in rls_names:
                    self.events.append(("query", name))
            return orig_query(*entities, **kwargs)

        def tracked_do_orm_execute(exec_state: Any) -> None:
            rls_names = self._extract_rls_names_from_execute_state(exec_state)
            if not rls_names:
                return
            if self._in_refresh:
                self._assert_context_bound(f"db.refresh({','.join(rls_names)})")
                return
            is_lazy_reload = bool(
                getattr(exec_state, "is_column_load", False)
                or getattr(exec_state, "is_relationship_load", False)
            )
            op_prefix = "lazy_reload" if is_lazy_reload else "db.execute"
            event_kind = "lazy_reload" if is_lazy_reload else "execute"
            self._assert_context_bound(f"{op_prefix}({','.join(rls_names)})")
            for name in rls_names:
                self.events.append((event_kind, name))

        event.listen(self.db, "do_orm_execute", tracked_do_orm_execute)
        self.db.info[self._LISTENER_INFO_KEY] = tracked_do_orm_execute

        monkeypatch.setattr(self.db, "commit", tracked_commit)
        monkeypatch.setattr(self.db, "rollback", tracked_rollback)
        monkeypatch.setattr(self.db, "refresh", tracked_refresh)
        monkeypatch.setattr(self.db, "query", tracked_query)
        monkeypatch.setattr(db_mod, "set_db_tenant_context", tracked_set_ctx)
        for mod in service_modules:
            if hasattr(mod, "set_db_tenant_context"):
                monkeypatch.setattr(mod, "set_db_tenant_context", tracked_set_ctx)
        return self


@pytest.fixture(scope="function")
def db_session(db_session):
    """Ensure any SimulatedRLSHarness listener is removed before conftest.py teardown deletes tables."""
    yield db_session
    prior = db_session.info.pop(SimulatedRLSHarness._LISTENER_INFO_KEY, None)
    if prior is not None and event.contains(db_session, "do_orm_execute", prior):
        event.remove(db_session, "do_orm_execute", prior)


@pytest.fixture(autouse=True)
def _isolate_phase1_env_and_state(monkeypatch: pytest.MonkeyPatch):
    """Isolate tests from local .env settings, wall clock, rate limiter, purge throttle, and RLS listeners."""
    monkeypatch.setenv("ALLOW_MOCK_AUTH", "true")
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "false")
    monkeypatch.setenv("IDEMPOTENCY_TTL_SECONDS", "3600")
    monkeypatch.setenv("JWT_SECRET_KEY", "test-rls-rebind-secret-key-at-least-32-chars")
    monkeypatch.setenv("TENANT_BASE_DOMAIN", "gosmartclinic.com")
    monkeypatch.setenv("RATE_LIMIT_AUTH", "100/minute")
    monkeypatch.setenv("STAFF_RESET_MAX_FAILS", "5/15 minutes")
    monkeypatch.setenv("STAFF_LOGIN_MAX_FAILS", "5/15 minutes")
    get_settings.cache_clear()
    isolated_settings = get_settings()
    monkeypatch.setattr(auth_service, "settings", isolated_settings)
    monkeypatch.setattr(security, "settings", isolated_settings)
    limiter.reset()
    monkeypatch.setattr(
        clinic_time,
        "get_clinic_now",
        lambda now=None: now or datetime(2026, 11, 16, 8, 0),
    )
    monkeypatch.setattr(idempotency_service, "_last_purge_monotonic", None)
    yield
    limiter.reset()
    get_settings.cache_clear()


def _seed_clinic_fixture(
    db: Session,
    slot_date: date = date(2026, 11, 16),
) -> tuple[Doctor, Tenant, StaffMember]:
    doc = Doctor(
        email=f"doc-{uuid.uuid4().hex[:8]}@clinic.com",
        full_name="Dr. RLS Tester",
        auth_provider="email",
        is_active=True,
        email_verified=True,
    )
    db.add(doc)
    db.flush()

    tenant = Tenant(
        doctor_id=doc.id,
        slug=f"rls-clinic-{uuid.uuid4().hex[:6]}",
        clinic_name="RLS Clinic",
        status="active",
    )
    db.add(tenant)
    db.flush()

    staff = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Primary Practitioner",
        role="Doctor",
        speciality="General Physician",
        status="active",
        can_login=True,
    )
    db.add(staff)
    db.flush()

    schedule = Schedule(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        date=slot_date,
        start_time=time(9, 0),
        end_time=time(13, 0),
        type="AVAILABLE",
    )
    db.add(schedule)
    db.commit()
    return doc, tenant, staff


def _make_booking_payload(
    staff_id: uuid.UUID,
    slot_date: date = date(2026, 11, 16),
    start: time = time(9, 0),
    end: time = time(9, 30),
    patient_name: str = "Test Patient",
) -> AppointmentCreateRequest:
    return AppointmentCreateRequest(
        staff_id=staff_id,
        patient_name=patient_name,
        patient_contact="+919999999999",
        date=slot_date,
        start_time=start,
        end_time=end,
        reason="Consultation",
        notes="Initial notes",
    )


def test_simulated_rls_harness_fails_closed_when_context_unset(db_session, monkeypatch):
    """Verify the simulated-RLS harness itself rejects post-commit RLS reads when unset."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appt = Appointment(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        staff_id=staff.id,
        patient_name="Unbound Test",
        date=date(2026, 11, 16),
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    staff_id = staff.id
    db_session.commit()
    assert harness.current_tenant_id is None
    with pytest.raises(SimulatedRLSViolation, match=r"db\.refresh\(Appointment\)"):
        db_session.refresh(appt)
    with pytest.raises(SimulatedRLSViolation, match=r"db\.query\(IdempotencyRecord\)"):
        db_session.query(IdempotencyRecord).first()
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(Appointment\)"):
        db_session.execute(select(Appointment)).all()
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(StaffMember\)"):
        db_session.execute(update(StaffMember).where(StaffMember.id == staff_id).values(full_name="Updated"))
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(IdempotencyRecord\)"):
        db_session.execute(delete(IdempotencyRecord))
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(IdempotencyRecord\)"):
        db_session.execute(delete(IdempotencyRecord.__table__))
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(IdempotencyRecord\)"):
        db_session.execute(IdempotencyRecord.__table__.delete())
    with pytest.raises(SimulatedRLSViolation, match=r"db\.execute\(Appointment\)"):
        db_session.execute(text("SELECT id FROM appointments")).all()

    db_session.expire(appt)
    with pytest.raises(SimulatedRLSViolation, match=r"lazy_reload\(Appointment\)"):
        _ = appt.patient_name

    db_session.expire(staff)
    with pytest.raises(SimulatedRLSViolation, match=r"lazy_reload\(StaffMember\)"):
        _ = staff.id

    # Binding tenant context permits SQLAlchemy 2.0 execute(select/core delete) and lazy reloads.
    db_mod.set_db_tenant_context(db_session, tenant.id)
    assert len(db_session.execute(select(Appointment)).scalars().all()) == 1
    db_session.execute(delete(IdempotencyRecord.__table__))
    db_session.expire(appt)
    assert appt.patient_name == "Unbound Test"
    db_session.expire(staff)
    assert staff.id is not None
    assert ("execute", "Appointment") in harness.events
    assert ("execute", "IdempotencyRecord") in harness.events
    assert ("lazy_reload", "Appointment") in harness.events
    assert ("lazy_reload", "StaffMember") in harness.events


def test_create_appointment_rebinds_rls_after_commit_before_refresh(db_session, monkeypatch):
    """create_appointment captures tenant_id pre-commit and re-binds before db.refresh()."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    assert appt.status == "BOOKED"
    assert appt.tenant_id == tenant.id
    assert appt.staff_member is not None

    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    refresh_idx = harness.events.index(("refresh", "Appointment"), commit_idx + 1)
    assert commit_idx < rebind_idx < refresh_idx


def test_create_appointment_handles_none_tenant_id_safely(db_session, monkeypatch):
    """Running create_appointment with appointment.tenant_id=None executes set_db_tenant_context(db, None) safely."""
    doc, _tenant, staff = _seed_clinic_fixture(db_session)
    synthetic_appt = SimpleNamespace(
        id=uuid.uuid4(),
        doctor_id=doc.id,
        tenant_id=None,
        staff_id=staff.id,
        status="BOOKED",
    )
    observed_calls: list[tuple[str, Any]] = []
    real_set_ctx = db_mod.set_db_tenant_context

    def spy_stage_appointment(*args, **kwargs):
        return synthetic_appt

    def spy_set_ctx(db, tid):
        observed_calls.append(("set_db_tenant_context", tid))
        return real_set_ctx(db, tid)

    def spy_commit():
        observed_calls.append(("commit", None))

    def spy_refresh(obj):
        observed_calls.append(("refresh", obj.tenant_id))

    monkeypatch.setattr(appointment_service, "_stage_appointment", spy_stage_appointment)
    monkeypatch.setattr(appointment_service, "set_db_tenant_context", spy_set_ctx)
    monkeypatch.setattr(db_session, "commit", spy_commit)
    monkeypatch.setattr(db_session, "refresh", spy_refresh)

    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )
    assert appt is synthetic_appt
    assert appt.tenant_id is None
    assert observed_calls == [
        ("commit", None),
        ("set_db_tenant_context", None),
        ("refresh", None),
    ]


def test_create_appointment_integrity_error_rebinds_rls_after_rollback(db_session, monkeypatch):
    """Terminal IntegrityError in create_appointment rolls back, re-binds RLS, and raises HTTP 409."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    orig_commit = db_session.commit
    commit_calls = {"count": 0}

    def commit_raising_conflict():
        commit_calls["count"] += 1
        if commit_calls["count"] == 1:
            raise IntegrityError(
                "INSERT INTO appointments ...",
                {},
                Exception("uq_staff_doctor_active_slot"),
            )
        return orig_commit()

    monkeypatch.setattr(db_session, "commit", commit_raising_conflict)

    with pytest.raises(HTTPException) as exc_info:
        appointment_service.create_appointment(
            doctor_id=doc.id,
            payload=_make_booking_payload(staff.id),
            db=db_session,
        )

    assert exc_info.value.status_code == 409
    rollback_idx = harness.events.index(("rollback", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), rollback_idx + 1)
    assert rollback_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id


def test_reschedule_appointment_integrity_error_rebinds_rls_after_rollback(db_session, monkeypatch):
    """Terminal IntegrityError in reschedule_appointment rolls back, re-binds RLS, and raises HTTP 409."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    orig_commit = db_session.commit
    commit_calls = {"count": 0}

    def commit_raising_conflict():
        commit_calls["count"] += 1
        if commit_calls["count"] == 1:
            raise IntegrityError(
                "UPDATE appointments ...",
                {},
                Exception("uq_staff_doctor_active_slot"),
            )
        return orig_commit()

    monkeypatch.setattr(db_session, "commit", commit_raising_conflict)

    reschedule_payload = AppointmentRescheduleRequest(
        staff_id=staff.id,
        date=date(2026, 11, 16),
        start_time=time(10, 0),
        end_time=time(10, 30),
        reason="Follow-up",
        notes="Reschedule race",
    )

    with pytest.raises(HTTPException) as exc_info:
        appointment_service.reschedule_appointment(
            doctor_id=doc.id,
            appointment_id=appt.id,
            payload=reschedule_payload,
            db=db_session,
        )

    assert exc_info.value.status_code == 409
    rollback_idx = harness.events.index(("rollback", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), rollback_idx + 1)
    assert rollback_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id


def test_cancel_appointment_rebinds_rls_after_commit_before_refresh(db_session, monkeypatch):
    """cancel_appointment captures tenant_id pre-commit and re-binds before db.refresh()."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    cancelled = appointment_service.cancel_appointment(
        doctor_id=doc.id,
        appointment_id=appt.id,
        db=db_session,
    )

    assert cancelled.status == "CANCELLED"
    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    refresh_idx = harness.events.index(("refresh", "Appointment"), commit_idx + 1)
    assert commit_idx < rebind_idx < refresh_idx


def test_complete_appointment_rebinds_rls_after_commit_before_refresh(db_session, monkeypatch):
    """complete_appointment captures tenant_id pre-commit and re-binds before db.refresh()."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    completed = appointment_service.complete_appointment(
        doctor_id=doc.id,
        appointment_id=appt.id,
        db=db_session,
    )

    assert completed.status == "COMPLETED"
    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    refresh_idx = harness.events.index(("refresh", "Appointment"), commit_idx + 1)
    assert commit_idx < rebind_idx < refresh_idx


def test_reschedule_appointment_rebinds_rls_after_commit_before_refresh(db_session, monkeypatch):
    """reschedule_appointment preserves reason/notes edits and re-binds RLS before db.refresh()."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appt = appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    reschedule_payload = AppointmentRescheduleRequest(
        staff_id=staff.id,
        date=date(2026, 11, 16),
        start_time=time(10, 0),
        end_time=time(10, 30),
        reason="Follow-up Review",
        notes="Updated clinical notes",
    )
    updated = appointment_service.reschedule_appointment(
        doctor_id=doc.id,
        appointment_id=appt.id,
        payload=reschedule_payload,
        db=db_session,
    )

    assert updated.start_time == time(10, 0)
    assert updated.end_time == time(10, 30)
    assert updated.reason == "Follow-up Review"
    assert updated.notes == "Updated clinical notes"
    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    refresh_idx = harness.events.index(("refresh", "Appointment"), commit_idx + 1)
    assert commit_idx < rebind_idx < refresh_idx


def test_idempotency_flush_integrity_error_rebinds_rls_before_lookup(db_session, monkeypatch):
    """
    Simulate IntegrityError on db.flush() when claiming idempotency row;
    verify rollback -> set_db_tenant_context -> lookup_idempotency_record replays 201.
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    payload = _make_booking_payload(staff.id)
    idem_key = f"flush-race-{uuid.uuid4().hex[:8]}"

    winner_resp, replayed1 = appointment_service.create_appointment_with_idempotency(
        doctor_id=doc.id,
        payload=payload,
        db=db_session,
        idempotency_key=idem_key,
    )
    assert replayed1 is False

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    # Simulate TOCTOU race: initial pre-claim lookup misses, db.flush() hits real unique constraint,
    # and post-rollback lookup must succeed under re-bound RLS context.
    real_lookup = idempotency_service.lookup_idempotency_record
    lookup_calls = {"count": 0}

    def racing_lookup(*args, **kwargs):
        lookup_calls["count"] += 1
        if lookup_calls["count"] == 1:
            return None
        assert harness.current_tenant_id == tenant.id
        return real_lookup(*args, **kwargs)

    monkeypatch.setattr(idempotency_service, "lookup_idempotency_record", racing_lookup)

    loser_resp, replayed2 = appointment_service.create_appointment_with_idempotency(
        doctor_id=doc.id,
        payload=payload,
        db=db_session,
        idempotency_key=idem_key,
    )

    assert replayed2 is True
    assert loser_resp.id == winner_resp.id
    assert lookup_calls["count"] == 2

    rollback_idx = harness.events.index(("rollback", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), rollback_idx + 1)
    query_idx = harness.events.index(("query", "IdempotencyRecord"), rollback_idx + 1)
    assert rollback_idx < rebind_idx < query_idx


def test_idempotency_commit_integrity_error_rebinds_rls_before_lookup(tmp_path, monkeypatch):
    """
    Simulate IntegrityError on db.commit() during appointment insert;
    verify rollback -> set_db_tenant_context -> lookup_idempotency_record replays winning 201.
    """
    db_file = tmp_path / "rls_commit_race.db"
    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )
    Base.metadata.create_all(bind=engine)
    SessionFactory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    try:
        setup_db = SessionFactory()
        try:
            doc, tenant, staff = _seed_clinic_fixture(setup_db)
            doc_id, tenant_id, staff_id = doc.id, tenant.id, staff.id
        finally:
            setup_db.close()

        payload = _make_booking_payload(staff_id)
        idem_key = f"commit-race-{uuid.uuid4().hex[:8]}"
        winner_appt_id = uuid.uuid4()
        winner_body = {
            "id": str(winner_appt_id),
            "doctor_id": str(doc_id),
            "staff_id": str(staff_id),
            "staff_name": "Dr. Primary Practitioner",
            "doctor_name": "Dr. RLS Tester",
            "patient_id": str(uuid.uuid4()),
            "request_id": None,
            "patient_name": payload.patient_name,
            "patient_contact": payload.patient_contact,
            "patient_gender": None,
            "patient_age": None,
            "patient_height": None,
            "patient_weight": None,
            "patient_blood_group": None,
            "patient_address": None,
            "date": payload.date.isoformat(),
            "start_time": payload.start_time.isoformat(),
            "end_time": payload.end_time.isoformat(),
            "reason": payload.reason,
            "notes": payload.notes,
            "status": "BOOKED",
            "created_at": datetime(2026, 11, 16, 8, 0, tzinfo=timezone.utc).isoformat(),
            "updated_at": datetime(2026, 11, 16, 8, 0, tzinfo=timezone.utc).isoformat(),
        }

        loser_db = SessionFactory()
        try:
            harness = SimulatedRLSHarness(
                loser_db, expected_tenant_id=tenant_id, initial_tenant_id=tenant_id
            ).install(monkeypatch)

            tracked_commit = loser_db.commit
            tracked_rollback = loser_db.rollback
            commit_calls = {"count": 0}
            winner_seeded = {"done": False}

            def commit_raising_conflict() -> None:
                commit_calls["count"] += 1
                if commit_calls["count"] == 1:
                    raise IntegrityError(
                        "INSERT INTO appointments ...",
                        {},
                        Exception("uq_staff_doctor_active_slot"),
                    )
                tracked_commit()

            def rollback_then_seed_winner() -> None:
                tracked_rollback()
                if not winner_seeded["done"]:
                    winner_seeded["done"] = True
                    # Once loser_db releases its SQLite write lock on rollback, persist the
                    # concurrent winner's idempotency record so lookup_idempotency_record
                    # finds it only if RLS context is re-bound post-rollback.
                    winner_db = SessionFactory()
                    try:
                        winner_rec = IdempotencyRecord(
                            doctor_id=doc_id,
                            tenant_id=tenant_id,
                            endpoint="POST:/doctor/appointments",
                            idempotency_key=idem_key,
                            request_hash=idempotency_service.compute_request_hash(payload),
                            status_code=201,
                            response_body=winner_body,
                            appointment_id=winner_appt_id,
                            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
                        )
                        winner_db.add(winner_rec)
                        winner_db.commit()
                    finally:
                        winner_db.close()

            monkeypatch.setattr(loser_db, "commit", commit_raising_conflict)
            monkeypatch.setattr(loser_db, "rollback", rollback_then_seed_winner)

            replayed_resp, replayed = appointment_service.create_appointment_with_idempotency(
                doctor_id=doc_id,
                payload=payload,
                db=loser_db,
                idempotency_key=idem_key,
            )

            assert replayed is True
            assert replayed_resp.id == winner_appt_id
            assert commit_calls["count"] == 1

            rollback_idx = harness.events.index(("rollback", None))
            rebind_idx = harness.events.index(("set_db_tenant_context", tenant_id), rollback_idx + 1)
            query_idx = harness.events.index(("query", "IdempotencyRecord"), rollback_idx + 1)
            assert rollback_idx < rebind_idx < query_idx
        finally:
            loser_db.close()
    finally:
        engine.dispose()


def test_idempotency_post_commit_purge_rebinds_rls_before_deleting_expired(db_session, monkeypatch):
    """
    Verify create_appointment_with_idempotency re-binds RLS context after booking commit
    before maybe_purge_expired_idempotency_records() executes, and re-binds after purge commit.
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    expired_rec = IdempotencyRecord(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        endpoint="POST:/doctor/appointments",
        idempotency_key=f"expired-{uuid.uuid4().hex[:8]}",
        request_hash="a" * 64,
        status_code=201,
        response_body={},
        expires_at=datetime(2026, 11, 16, 7, 0, tzinfo=timezone.utc),
    )
    db_session.add(expired_rec)
    db_session.commit()
    expired_id = expired_rec.id

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    resp, replayed = appointment_service.create_appointment_with_idempotency(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
        idempotency_key=f"fresh-{uuid.uuid4().hex[:8]}",
    )

    assert replayed is False
    assert resp.status == "BOOKED"
    assert harness.current_tenant_id == tenant.id

    # Verify expired record was actually deleted under bound RLS context
    assert db_session.query(IdempotencyRecord).filter(IdempotencyRecord.id == expired_id).first() is None

    # Booking commit -> rebind -> purge queries IdempotencyRecord -> purge commit -> rebind
    first_commit_idx = harness.events.index(("commit", None))
    rebind_before_purge_idx = harness.events.index(
        ("set_db_tenant_context", tenant.id), first_commit_idx + 1
    )
    purge_query_idx = harness.events.index(("query", "IdempotencyRecord"), first_commit_idx + 1)
    second_commit_idx = harness.events.index(("commit", None), first_commit_idx + 1)
    rebind_after_purge_idx = harness.events.index(
        ("set_db_tenant_context", tenant.id), second_commit_idx + 1
    )
    assert first_commit_idx < rebind_before_purge_idx < purge_query_idx < second_commit_idx < rebind_after_purge_idx


def test_idempotency_post_commit_purge_failure_rebinds_rls_after_rollback(db_session, monkeypatch):
    """If expired-record purge fails post-commit, booking still succeeds and RLS is re-bound after rollback."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    def failing_purge(*args, **kwargs):
        raise RuntimeError("simulated purge failure")

    monkeypatch.setattr(
        idempotency_service,
        "maybe_purge_expired_idempotency_records",
        failing_purge,
    )

    resp, replayed = appointment_service.create_appointment_with_idempotency(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
        idempotency_key=f"purge-fail-{uuid.uuid4().hex[:8]}",
    )

    assert replayed is False
    assert resp.status == "BOOKED"
    rollback_idx = harness.events.index(("rollback", None))
    rebind_after_rollback_idx = harness.events.index(
        ("set_db_tenant_context", tenant.id), rollback_idx + 1
    )
    assert rollback_idx < rebind_after_rollback_idx
    assert harness.current_tenant_id == tenant.id


def test_idempotency_http_conflict_rollback_rebinds_rls(db_session, monkeypatch):
    """When _stage_appointment raises HTTPException (e.g. slot already booked), rollback re-binds RLS."""
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    appointment_service.create_appointment(
        doctor_id=doc.id,
        payload=_make_booking_payload(staff.id),
        db=db_session,
    )

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch)

    with pytest.raises(HTTPException) as exc_info:
        appointment_service.create_appointment_with_idempotency(
            doctor_id=doc.id,
            payload=_make_booking_payload(staff.id),
            db=db_session,
            idempotency_key=f"slot-conflict-{uuid.uuid4().hex[:8]}",
        )

    assert exc_info.value.status_code == 409
    rollback_idx = harness.events.index(("rollback", None))
    rebind_after_rollback_idx = harness.events.index(
        ("set_db_tenant_context", tenant.id), rollback_idx + 1
    )
    assert rollback_idx < rebind_after_rollback_idx
    assert harness.current_tenant_id == tenant.id


# =============================================================================
# Phase 2: Schedule Creation & Staff Password Reset Post-Transaction RLS Tests
# =============================================================================


def _prepare_staff_login_credentials(
    db: Session,
    tenant: Tenant,
    staff: StaffMember,
    local_part: str = "staffuser",
    password: str = "InitialPass123!",
    must_change_password: bool = True,
) -> StaffMember:
    staff.username = f"{local_part}@{tenant.slug}.gosmartclinic.com"
    staff.hashed_password = security.hash_password(password)
    staff.must_change_password = must_change_password
    staff.token_version = 1
    staff.status = "active"
    staff.can_login = True
    db.commit()
    return staff


def _make_subdomain_host_ctx(tenant: Tenant) -> HostContext:
    hostname = f"{tenant.slug}.gosmartclinic.com"
    return HostContext(
        kind="subdomain",
        hostname=hostname,
        slug=tenant.slug,
        is_proxied=False,
        resolved=ResolvedTenantHost(
            hostname=hostname,
            host_type="primary",
            tenant=tenant,
        ),
    )


def test_create_schedule_entries_single_and_bulk_rebinds_rls_before_refresh(db_session, monkeypatch):
    """
    Verify create_schedule_entries (single AVAILABLE and bulk LEAVE/HOLIDAY) binds RLS
    defensively for direct calls and re-binds strictly after db.commit() before db.refresh(record).
    """
    doc, tenant, _staff = _seed_clinic_fixture(db_session)

    # 1. Single AVAILABLE entry (direct service call starting with initial_tenant_id=None)
    single_harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service))

    single_created = schedule_service.create_schedule_entries(
        doctor_id=doc.id,
        entries=[
            ScheduleCreateRequest(
                date=date(2026, 11, 20),
                start_time=time(9, 0),
                end_time=time(12, 0),
                type="AVAILABLE",
                reason="Morning OPD",
            )
        ],
        db=db_session,
    )

    assert len(single_created) == 1
    assert single_created[0].tenant_id == tenant.id
    assert single_harness.current_tenant_id == tenant.id

    commit_idx = single_harness.events.index(("commit", None))
    rebind_idx = single_harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    refresh_idx = single_harness.events.index(("refresh", "Schedule"), commit_idx + 1)
    assert commit_idx < rebind_idx < refresh_idx

    # 2. Bulk LEAVE + HOLIDAY entries
    bulk_harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=tenant.id
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service))

    bulk_created = schedule_service.create_schedule_entries(
        doctor_id=doc.id,
        entries=[
            ScheduleCreateRequest(
                date=date(2026, 11, 21),
                start_time=time(9, 0),
                end_time=time(17, 0),
                type="LEAVE",
                reason="Conference",
            ),
            ScheduleCreateRequest(
                date=date(2026, 11, 22),
                start_time=time(0, 0),
                end_time=time(23, 59),
                type="HOLIDAY",
                reason="Clinic Holiday",
            ),
        ],
        db=db_session,
    )

    assert len(bulk_created) == 2
    assert all(rec.tenant_id == tenant.id for rec in bulk_created)
    assert bulk_harness.current_tenant_id == tenant.id

    bulk_commit_idx = bulk_harness.events.index(("commit", None))
    bulk_rebind_idx = bulk_harness.events.index(
        ("set_db_tenant_context", tenant.id), bulk_commit_idx + 1
    )
    first_refresh_idx = bulk_harness.events.index(("refresh", "Schedule"), bulk_commit_idx + 1)
    second_refresh_idx = bulk_harness.events.index(("refresh", "Schedule"), first_refresh_idx + 1)
    assert bulk_commit_idx < bulk_rebind_idx < first_refresh_idx < second_refresh_idx


def test_delete_schedule_entry_rebinds_rls_after_commit(db_session, monkeypatch):
    """
    Verify delete_schedule_entry captures tenant_id pre-delete and re-binds RLS context
    after db.commit() so subsequent RLS queries in the same session succeed.
    """
    doc, tenant, _staff = _seed_clinic_fixture(db_session)
    created = schedule_service.create_schedule_entries(
        doctor_id=doc.id,
        entries=[
            ScheduleCreateRequest(
                date=date(2026, 11, 23),
                start_time=time(14, 0),
                end_time=time(16, 0),
                type="BLOCKED",
                reason="Admin block",
            )
        ],
        db=db_session,
    )
    schedule_id = created[0].id

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service))

    schedule_service.delete_schedule_entry(
        doctor_id=doc.id,
        schedule_id=schedule_id,
        db=db_session,
    )

    pre_bind_idx = harness.events.index(("set_db_tenant_context", tenant.id))
    query_idx = harness.events.index(("query", "Schedule"))
    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    assert pre_bind_idx < query_idx < commit_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id
    assert db_session.query(Schedule).filter(Schedule.id == schedule_id).first() is None


def test_reset_staff_password_optimistic_lock_failure_rebinds_rls_without_lazy_reload(
    db_session, monkeypatch
):
    """
    Force updated_rows == 0 in reset_staff_password_with_code; verify db.rollback() ->
    set_db_tenant_context(db, staff_tenant_id), zero post-rollback SELECTs on staff_members,
    and clean HTTP 400 'Invalid User ID or code'.
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    _prepare_staff_login_credentials(db_session, tenant, staff, local_part="raceuser")
    staff_id = staff.id
    host_ctx = _make_subdomain_host_ctx(tenant)

    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    code, _ = security.current_reset_code(staff)

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    orig_query_update = Query.update

    def forced_optimistic_lock_miss(self, *args, **kwargs):
        entities = [desc.get("entity") for desc in getattr(self, "column_descriptions", [])]
        if StaffMember in entities:
            return 0
        return orig_query_update(self, *args, **kwargs)

    monkeypatch.setattr(Query, "update", forced_optimistic_lock_miss)

    logged_warnings: list[tuple[str, dict]] = []
    orig_warn = auth_service.logger.warning
    monkeypatch.setattr(
        auth_service.logger,
        "warning",
        lambda event_name, **kw: (logged_warnings.append((event_name, kw)), orig_warn(event_name, **kw)),
    )

    with pytest.raises(HTTPException) as exc_info:
        AuthService.reset_staff_password_with_code(
            db=db_session,
            username=staff.username,
            code=code,
            new_password="NewStrongPassword123!",
            host_ctx=host_ctx,
        )

    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "Invalid User ID or code"

    rollback_idx = harness.events.index(("rollback", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), rollback_idx + 1)
    assert rollback_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id

    post_rollback_events = harness.events[rollback_idx + 1 :]
    assert not any(
        kind in ("query", "execute", "lazy_reload") and target == "StaffMember"
        for kind, target in post_rollback_events
    )
    assert any(
        ev == "staff_reset_password_failed" and kw.get("staff_id") == str(staff_id)
        for ev, kw in logged_warnings
    )


def test_reset_staff_password_success_rebinds_rls_and_avoids_expired_reload(
    db_session, monkeypatch
):
    """
    Run full reset_staff_password_with_code success path; verify db.commit() ->
    set_db_tenant_context(db, staff_tenant_id) and zero lazy SELECT crashes on staff.id
    after db.expire(staff).
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    _prepare_staff_login_credentials(db_session, tenant, staff, local_part="resetok")
    staff_id = staff.id
    host_ctx = _make_subdomain_host_ctx(tenant)

    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    code, _ = security.current_reset_code(staff)

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    logged_infos: list[tuple[str, dict]] = []
    orig_info = auth_service.logger.info
    monkeypatch.setattr(
        auth_service.logger,
        "info",
        lambda event_name, **kw: (logged_infos.append((event_name, kw)), orig_info(event_name, **kw)),
    )

    resp = AuthService.reset_staff_password_with_code(
        db=db_session,
        username=staff.username,
        code=code,
        new_password="NewStrongPassword123!",
        host_ctx=host_ctx,
    )

    assert resp.detail == "Password set. Please log in."

    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    assert commit_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id

    post_commit_events = harness.events[commit_idx + 1 :]
    assert not any(
        kind == "lazy_reload" and target == "StaffMember" for kind, target in post_commit_events
    )
    assert any(
        ev == "staff_reset_password_succeeded" and kw.get("staff_id") == str(staff_id)
        for ev, kw in logged_infos
    )

    # Subsequent RLS-protected read in same session succeeds under active re-bound context
    refreshed_staff = db_session.query(StaffMember).filter(StaffMember.id == staff_id).one()
    assert refreshed_staff.token_version == 2
    assert refreshed_staff.must_change_password is False


def test_login_email_subdomain_staff_sets_rls_context_before_query(db_session, monkeypatch):
    """
    Verify AuthService.login_email on a subdomain staff tab invokes
    set_db_tenant_context(db, host_tenant.id) before querying StaffMember.
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    _prepare_staff_login_credentials(
        db_session,
        tenant,
        staff,
        local_part="frontdesk",
        password="ValidStaffPassword123!",
        must_change_password=False,
    )
    staff_id = staff.id
    staff_username = staff.username
    host_ctx = _make_subdomain_host_ctx(tenant)

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    auth_resp = AuthService.login_email(
        db=db_session,
        email=staff_username,
        password="ValidStaffPassword123!",
        login_tab="staff",
        host_ctx=host_ctx,
    )

    assert auth_resp.access_token
    assert auth_resp.doctor.username == staff_username
    assert auth_resp.doctor.staff_id == staff_id
    assert auth_resp.tenant.id == tenant.id

    bind_idx = harness.events.index(("set_db_tenant_context", tenant.id))
    staff_query_idx = harness.events.index(("query", "StaffMember"))
    assert bind_idx < staff_query_idx

    first_commit_idx = harness.events.index(("commit", None))
    rebind_after_commit_idx = harness.events.index(
        ("set_db_tenant_context", tenant.id), first_commit_idx + 1
    )
    assert first_commit_idx < rebind_after_commit_idx


def test_reset_staff_password_without_host_ctx_binds_rls_from_username_domain(
    db_session, monkeypatch
):
    """
    Verify direct AuthService.reset_staff_password_with_code calls with host_ctx=None
    resolve the tenant from the username domain and bind RLS context before querying
    StaffMember and after db.commit(), while unknown domains fail closed.
    """
    doc, tenant, staff = _seed_clinic_fixture(db_session)
    _prepare_staff_login_credentials(db_session, tenant, staff, local_part="directreset")
    staff_id = staff.id
    staff_username = staff.username

    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    code, _ = security.current_reset_code(staff)

    harness = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    resp = AuthService.reset_staff_password_with_code(
        db=db_session,
        username=staff_username,
        code=code,
        new_password="NewStrongPassword123!",
        host_ctx=None,
    )

    assert resp.detail == "Password set. Please log in."
    pre_bind_idx = harness.events.index(("set_db_tenant_context", tenant.id))
    staff_query_idx = harness.events.index(("query", "StaffMember"))
    commit_idx = harness.events.index(("commit", None))
    rebind_idx = harness.events.index(("set_db_tenant_context", tenant.id), commit_idx + 1)
    assert pre_bind_idx < staff_query_idx < commit_idx < rebind_idx
    assert harness.current_tenant_id == tenant.id

    refreshed = db_session.query(StaffMember).filter(StaffMember.id == staff_id).one()
    assert refreshed.token_version == 2
    assert refreshed.must_change_password is False

    # Unknown tenant domain with host_ctx=None fails closed with generic 400 (unbound session stays safe)
    harness_unknown = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None, enforce=False
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    with pytest.raises(HTTPException) as exc_info:
        AuthService.reset_staff_password_with_code(
            db=db_session,
            username="nobody@unknown-clinic.gosmartclinic.com",
            code="123456",
            new_password="NewStrongPassword123!",
            host_ctx=None,
        )

    assert exc_info.value.status_code == 400
    assert exc_info.value.detail == "Invalid User ID or code"
    assert harness_unknown.current_tenant_id is None

    # Suspended tenant with host_ctx=None raises 403 without binding RLS or querying StaffMember
    tenant.status = "suspended"
    db_session.commit()
    harness_suspended = SimulatedRLSHarness(
        db_session, expected_tenant_id=tenant.id, initial_tenant_id=None
    ).install(monkeypatch, service_modules=(appointment_service, schedule_service, auth_service))

    with pytest.raises(HTTPException) as suspended_exc:
        AuthService.reset_staff_password_with_code(
            db=db_session,
            username=staff_username,
            code=code,
            new_password="NewStrongPassword123!",
            host_ctx=None,
        )

    assert suspended_exc.value.status_code == 403
    assert "inactive" in suspended_exc.value.detail.lower()
    assert harness_suspended.current_tenant_id is None
    assert not any(
        ev[0] == "set_db_tenant_context" or (ev[0] == "query" and ev[1] == "StaffMember")
        for ev in harness_suspended.events
    )
