import uuid
from datetime import date, datetime, time
from pathlib import Path
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import time as clinic_time
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.appointment import Appointment
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant

TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(scope="function")
def db_session():
    Base.metadata.create_all(bind=test_engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=test_engine)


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
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture(autouse=True)
def freeze_clinic_now(monkeypatch):
    monkeypatch.setattr(clinic_time, "get_clinic_now", lambda now=None: now or datetime(2026, 10, 1, 8, 0))


def _seed_clinic_admin(db_session):
    admin = Doctor(
        id=uuid.uuid4(),
        email="admin@issue99.test",
        full_name="Clinic Owner Admin",
        hashed_password=hash_password("AdminPass123!"),
        speciality="General Medicine",
        auth_provider="email",
        is_active=True,
        email_verified=True,
        onboarding_completed=True,
    )
    db_session.add(admin)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=admin.id,
        slug="issue99-clinic",
        clinic_name="Issue 99 Clinic",
        status="active",
        service_appointment=True,
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(admin)
    db_session.refresh(tenant)
    token = create_access_token(
        subject=str(admin.id),
        claims={"doctor_id": str(admin.id), "role": "Clinic Admin", "user_type": "doctor"},
    )
    return admin, tenant, {"Authorization": f"Bearer {token}"}


def _add_staff(db_session, admin_id, full_name, role="Doctor", username=None, can_login=False):
    staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=admin_id,
        full_name=full_name,
        phone="+919876543210",
        role=role,
        speciality="General Physician" if role == "Doctor" else None,
        department="Clinical" if role == "Doctor" else "Front Desk",
        status="active",
        username=username,
        can_login=can_login,
    )
    db_session.add(staff)
    db_session.commit()
    db_session.refresh(staff)
    token = create_access_token(
        subject=str(staff.id),
        claims={
            "doctor_id": str(admin_id),
            "user_type": "staff",
            "role": role,
            "staff_id": str(staff.id),
            "token_version": staff.token_version,
        },
    )
    return staff, {"Authorization": f"Bearer {token}"}


def test_clinic_admin_identity_and_empty_practitioners(client, db_session):
    admin, tenant, admin_headers = _seed_clinic_admin(db_session)

    # /auth/me returns role="Clinic Admin"
    me_res = client.get("/api/v1/auth/me", headers=admin_headers)
    assert me_res.status_code == 200
    assert me_res.json()["role"] == "Clinic Admin"
    assert me_res.json()["user_type"] == "doctor"
    assert me_res.json()["can_manage_staff"] is True

    # /auth/login returns role="Clinic Admin"
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@issue99.test", "password": "AdminPass123!", "portal_type": "admin"},
    )
    assert login_res.status_code == 200
    assert login_res.json()["doctor"]["role"] == "Clinic Admin"

    # With 0 staff doctors, practitioners list is [] (Clinic Admin never included)
    prac_res = client.get("/api/v1/doctor/practitioners", headers=admin_headers)
    assert prac_res.status_code == 200
    assert prac_res.json() == []

    pub_prac = client.get(f"/api/v1/public/tenants/{tenant.slug}/practitioners")
    assert pub_prac.status_code == 200
    assert pub_prac.json() == []

    # With 0 staff doctors, available slots are []
    q_date = date(2026, 11, 10)
    db_session.add(Schedule(doctor_id=admin.id, date=q_date, start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"))
    db_session.commit()

    slots_res = client.get(f"/api/v1/doctor/available-slots?date={q_date.isoformat()}", headers=admin_headers)
    assert slots_res.status_code == 200
    assert slots_res.json() == []

    # Legacy staff_id=primary returns 400 Bad Request
    primary_res = client.get(f"/api/v1/doctor/available-slots?date={q_date.isoformat()}&staff_id=primary", headers=admin_headers)
    assert primary_res.status_code == 400


def test_booking_requires_staff_id_and_clinic_wide_leave_blocks_doctors(client, db_session):
    admin, _, admin_headers = _seed_clinic_admin(db_session)
    doc1, _ = _add_staff(db_session, admin.id, "Dr. One", role="Doctor")

    q_date = date(2026, 11, 10)
    db_session.add(Schedule(doctor_id=admin.id, date=q_date, start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"))
    db_session.add(Schedule(doctor_id=admin.id, date=q_date, start_time=time(10, 0), end_time=time(11, 0), type="LEAVE"))
    db_session.commit()

    # Missing or null staff_id rejected with 422
    res_missing = client.post(
        "/api/v1/doctor/appointments",
        headers=admin_headers,
        json={"patient_name": "No Doc", "date": q_date.isoformat(), "start_time": "09:00", "end_time": "09:30"},
    )
    assert res_missing.status_code == 422

    # Clinic-wide LEAVE (10:00-11:00) blocks staff doctors too
    slots_res = client.get(
        f"/api/v1/doctor/available-slots?date={q_date.isoformat()}&staff_id={doc1.id}",
        headers=admin_headers,
    )
    assert slots_res.status_code == 200
    starts = [s["start"] for s in slots_res.json()]
    assert "09:00" in starts
    assert "10:00" not in starts
    assert "10:30" not in starts

    res_leave = client.post(
        "/api/v1/doctor/appointments",
        headers=admin_headers,
        json={
            "staff_id": str(doc1.id),
            "patient_name": "Blocked Patient",
            "date": q_date.isoformat(),
            "start_time": "10:00",
            "end_time": "10:30",
        },
    )
    assert res_leave.status_code == 400
    assert "LEAVE" in res_leave.json()["detail"]


def test_complete_appointment_restricted_to_assigned_staff_doctor_only(client, db_session):
    admin, _, admin_headers = _seed_clinic_admin(db_session)
    doc1, doc1_headers = _add_staff(db_session, admin.id, "Dr. One", role="Doctor", username="dr.one", can_login=True)
    doc2, doc2_headers = _add_staff(db_session, admin.id, "Dr. Two", role="Doctor", username="dr.two", can_login=True)
    _, rec_headers = _add_staff(db_session, admin.id, "Rec One", role="Receptionist", username="rec.one", can_login=True)

    q_date = date(2026, 11, 10)
    db_session.add(Schedule(doctor_id=admin.id, date=q_date, start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"))
    db_session.commit()

    # Clinic Admin books for doc1
    book_res = client.post(
        "/api/v1/doctor/appointments",
        headers=admin_headers,
        json={
            "staff_id": str(doc1.id),
            "patient_name": "Patient Alpha",
            "date": q_date.isoformat(),
            "start_time": "09:00",
            "end_time": "09:30",
        },
    )
    assert book_res.status_code == 201
    appt_id = book_res.json()["id"]

    # Clinic Admin CANNOT complete -> 403
    res_admin_complete = client.post(f"/api/v1/doctor/appointments/{appt_id}/complete", headers=admin_headers)
    assert res_admin_complete.status_code == 403

    # Receptionist CANNOT complete -> 403
    res_rec_complete = client.post(f"/api/v1/doctor/appointments/{appt_id}/complete", headers=rec_headers)
    assert res_rec_complete.status_code == 403

    # Different Staff Doctor CANNOT complete -> 403
    res_doc2_complete = client.post(f"/api/v1/doctor/appointments/{appt_id}/complete", headers=doc2_headers)
    assert res_doc2_complete.status_code == 403

    # Staff Doctor CANNOT access admin-only staff creation -> 403
    res_doc1_admin = client.post(
        "/api/v1/staff",
        headers=doc1_headers,
        json={"full_name": "Unauthorized", "phone": "+919876543219", "role": "Nurse"},
    )
    assert res_doc1_admin.status_code == 403

    # Assigned Staff Doctor CAN complete -> 200
    res_doc1_complete = client.post(f"/api/v1/doctor/appointments/{appt_id}/complete", headers=doc1_headers)
    assert res_doc1_complete.status_code == 200
    assert res_doc1_complete.json()["status"] == "COMPLETED"


def test_migration_019_backfills_legacy_appointments_and_downgrades(tmp_path):
    db_file = tmp_path / "migration_019.db"
    db_url = f"sqlite:///{db_file}"
    backend_dir = Path(__file__).resolve().parents[1]

    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)

    command.upgrade(cfg, "022_add_appointments_doctor_date_status_index")

    engine = create_engine(db_url)
    doc_id = uuid.uuid4().hex
    appt_id = uuid.uuid4().hex
    now_str = "2026-11-01 10:00:00"
    with engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO doctors (id, email, full_name, phone, speciality, onboarding_completed, auth_provider, is_active, created_at, updated_at) "
                "VALUES (:id, 'legacy@clinic.test', 'Legacy Owner', '+919876500001', 'Cardiology', 1, 'email', 1, :now, :now)"
            ),
            {"id": doc_id, "now": now_str},
        )
        conn.execute(
            text(
                "INSERT INTO appointments (id, doctor_id, staff_id, patient_name, date, start_time, end_time, status, created_at, updated_at) "
                "VALUES (:id, :doc_id, NULL, 'Legacy Patient', '2026-11-10', '09:00:00', '09:30:00', 'BOOKED', :now, :now)"
            ),
            {"id": appt_id, "doc_id": doc_id, "now": now_str},
        )

    command.upgrade(cfg, "023_remove_primary_doctor")

    with engine.connect() as conn:
        inspector = inspect(conn)
        cols = {c["name"]: c for c in inspector.get_columns("appointments")}
        assert cols["staff_id"]["nullable"] is False

        row = conn.execute(
            text("SELECT staff_id FROM appointments WHERE id = :id"),
            {"id": appt_id},
        ).first()
        assert row is not None and row[0] is not None

        staff_row = conn.execute(
            text("SELECT full_name, role, email, can_login FROM staff_members WHERE id = :id"),
            {"id": row[0]},
        ).first()
        assert staff_row is not None
        assert staff_row[0] == "Legacy Owner"
        assert staff_row[1] == "Doctor"
        assert staff_row[2] is None
        assert staff_row[3] in (0, False)

    command.downgrade(cfg, "022_add_appointments_doctor_date_status_index")
    with engine.connect() as conn:
        inspector = inspect(conn)
        cols_after = {c["name"]: c for c in inspector.get_columns("appointments")}
        assert cols_after["staff_id"]["nullable"] is True
    engine.dispose()
