"""
Unit and integration tests for edge cases across:
- Input validation (whitespace-only strings, invalid time ranges, invalid gender)
- Pagination & filtering (SQL LIKE wildcard escaping, out-of-range pages, inverted date ranges)
- RBAC & JWT security (unknown user_type, boolean token_version bypass attempt, must_change_password)
- Database session transaction rollback on unhandled error
"""

import uuid
from datetime import date, time, timedelta
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import database as db_module
from app.core.database import get_db
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.appointment import Appointment
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.appointment import AppointmentCreateRequest
from app.schemas.staff import StaffMemberCreate, StaffMemberUpdate
from app.services.staff_service import StaffService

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
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def clinic_env(db_session):
    doctor = Doctor(
        email=f"owner.{uuid.uuid4().hex[:6]}@clinic.test",
        full_name="Dr. Edge Owner",
        auth_provider="email",
        is_active=True,
        onboarding_completed=True,
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        doctor_id=doctor.id,
        slug=f"edge-clinic-{uuid.uuid4().hex[:6]}",
        clinic_name="Edge Case Clinic",
    )
    db_session.add(tenant)
    db_session.flush()

    staff = StaffMember(
        doctor_id=doctor.id,
        full_name="Nurse 100% Real",
        username=f"nurse.{uuid.uuid4().hex[:6]}",
        email="nurse.real@clinic.test",
        phone="9876543210",
        role="Nurse",
        department="Clinical_Ward",
        status="active",
        can_login=True,
        must_change_password=False,
        token_version=1,
        hashed_password=hash_password("TempPass123!"),
    )
    staff_other = StaffMember(
        doctor_id=doctor.id,
        full_name="Receptionist Plain",
        username=f"recep.{uuid.uuid4().hex[:6]}",
        email="recep.plain@clinic.test",
        phone="9876543211",
        role="Receptionist",
        department="FrontDesk",
        status="active",
        can_login=False,
        token_version=1,
    )
    db_session.add_all([staff, staff_other])
    db_session.commit()

    owner_token = create_access_token(
        subject=str(doctor.id),
        claims={"doctor_id": str(doctor.id), "role": "Doctor", "user_type": "doctor"},
    )
    return {
        "doctor": doctor,
        "tenant": tenant,
        "staff": staff,
        "staff_other": staff_other,
        "owner_headers": {"Authorization": f"Bearer {owner_token}"},
    }


# ---------------------------------------------------------------------------
# 1. Input Validation Edge Cases
# ---------------------------------------------------------------------------
def test_staff_create_rejects_whitespace_only_required_fields():
    with pytest.raises(ValidationError):
        StaffMemberCreate(
            full_name="   ",
            phone="9876543210",
            role="Nurse",
            department="Clinical",
        )

    with pytest.raises(ValidationError):
        StaffMemberCreate(
            full_name="Valid Name",
            phone="9876543210",
            role="   ",
            department="Clinical",
        )

    with pytest.raises(ValidationError):
        StaffMemberCreate(
            full_name="Valid Name",
            phone="9876543210",
            role="Nurse",
            department="   ",
        )


def test_staff_update_rejects_whitespace_only_when_provided():
    with pytest.raises(ValidationError):
        StaffMemberUpdate(full_name="   ")

    # None (omitted) remains valid for partial updates
    upd = StaffMemberUpdate(full_name=None, notes="Updated note")
    assert upd.full_name is None


def test_appointment_create_rejects_blank_patient_name_and_invalid_time_or_gender():
    future = date.today() + timedelta(days=5)

    with pytest.raises(ValidationError):
        AppointmentCreateRequest(
            patient_name="   ",
            date=future,
            start_time=time(10, 0),
            end_time=time(10, 30),
        )

    with pytest.raises(ValidationError):
        AppointmentCreateRequest(
            patient_name="Alice",
            date=future,
            start_time=time(10, 0),
            end_time=time(10, 0),
        )

    with pytest.raises(ValidationError):
        AppointmentCreateRequest(
            patient_name="Alice",
            date=future,
            start_time=time(10, 30),
            end_time=time(10, 0),
        )

    with pytest.raises(ValidationError):
        AppointmentCreateRequest(
            patient_name="Alice",
            patient_gender="Unknown",
            date=future,
            start_time=time(10, 0),
            end_time=time(10, 30),
        )


# ---------------------------------------------------------------------------
# 2. Pagination & Filtering Edge Cases
# ---------------------------------------------------------------------------
def test_staff_search_escapes_sql_like_wildcards(db_session, clinic_env):
    service = StaffService(db_session)
    doctor_id = clinic_env["doctor"].id

    # '%' should only match literal '%' in "Nurse 100% Real", not "Receptionist Plain"
    percent_matches = service.list_staff(doctor_id=doctor_id, search="100%")
    assert [s.full_name for s in percent_matches] == ["Nurse 100% Real"]

    # '_' in department should only match literal '_' in "Clinical_Ward"
    underscore_matches = service.list_staff(doctor_id=doctor_id, department="Clinical_Ward")
    assert [s.full_name for s in underscore_matches] == ["Nurse 100% Real"]

    # A single '_' should NOT act as a wildcard matching arbitrary records
    single_underscore = service.list_staff(doctor_id=doctor_id, search="_")
    assert single_underscore == []

    # A single '%' should only match literal '%', not all records
    single_percent = service.list_staff(doctor_id=doctor_id, search="%")
    assert [s.full_name for s in single_percent] == ["Nurse 100% Real"]

    # Whitespace-only search is treated as no filter
    all_staff = service.list_staff(doctor_id=doctor_id, search="   ")
    assert len(all_staff) == 2


def test_appointments_pagination_out_of_range_and_inverted_dates(client, db_session, clinic_env):
    from app.models.staff import StaffMember
    staff_doc = StaffMember(
        doctor_id=clinic_env["doctor"].id,
        full_name="Dr. Paginated",
        phone="+919000000088",
        role="Doctor",
        speciality="General Physician",
        status="active",
    )
    db_session.add(staff_doc)
    db_session.commit()
    db_session.refresh(staff_doc)

    future = date.today() + timedelta(days=5)
    appt = Appointment(
        doctor_id=clinic_env["doctor"].id,
        staff_id=staff_doc.id,
        patient_name="Paginated Patient",
        date=future,
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    # Out-of-range page returns empty items while preserving accurate total
    res_oob = client.get(
        "/api/v1/doctor/appointments?page=99&page_size=20",
        headers=clinic_env["owner_headers"],
    )
    assert res_oob.status_code == 200
    body_oob = res_oob.json()
    assert body_oob["items"] == []
    assert body_oob["total"] == 1
    assert body_oob["page"] == 99

    # Inverted date range (from > to) is explicitly rejected with 400 Bad Request
    res_inv = client.get(
        f"/api/v1/doctor/appointments?from={(future + timedelta(days=2)).isoformat()}&to={future.isoformat()}",
        headers=clinic_env["owner_headers"],
    )
    assert res_inv.status_code == 400
    assert "from date cannot be after to date" in res_inv.json()["detail"]


# ---------------------------------------------------------------------------
# 3. RBAC & JWT Security Edge Cases
# ---------------------------------------------------------------------------
def test_unknown_user_type_in_jwt_rejected(client, clinic_env):
    forged_type_token = create_access_token(
        subject=str(clinic_env["doctor"].id),
        claims={"doctor_id": str(clinic_env["doctor"].id), "user_type": "superadmin"},
    )
    res = client.get(
        "/api/v1/doctor/appointments",
        headers={"Authorization": f"Bearer {forged_type_token}"},
    )
    assert res.status_code == 401


def test_boolean_token_version_rejected_for_staff(client, clinic_env):
    staff = clinic_env["staff"]
    # Python evaluates `1 == True` as True; deps.py must reject non-int booleans
    bool_tv_token = create_access_token(
        subject=str(staff.id),
        claims={
            "doctor_id": str(clinic_env["doctor"].id),
            "role": staff.role,
            "user_type": "staff",
            "staff_id": str(staff.id),
            "token_version": True,
        },
    )
    res = client.get(
        "/api/v1/staff",
        headers={"Authorization": f"Bearer {bool_tv_token}"},
    )
    assert res.status_code == 401


def test_staff_must_change_password_blocked_on_portal_routes(client, db_session, clinic_env):
    staff = clinic_env["staff"]
    staff.must_change_password = True
    db_session.commit()

    staff_token = create_access_token(
        subject=str(staff.id),
        claims={
            "doctor_id": str(clinic_env["doctor"].id),
            "role": staff.role,
            "user_type": "staff",
            "staff_id": str(staff.id),
            "token_version": staff.token_version,
        },
    )
    res = client.get(
        "/api/v1/doctor/appointments",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert res.status_code == 403
    assert "Password change required" in res.json()["detail"]


# ---------------------------------------------------------------------------
# 4. Database Transaction Rollback Edge Case
# ---------------------------------------------------------------------------
def test_get_db_rolls_back_on_exception(monkeypatch):
    mock_session = MagicMock()
    monkeypatch.setattr(db_module, "create_session_with_retry", lambda: mock_session)

    gen = get_db()
    yielded = next(gen)
    assert yielded is mock_session

    with pytest.raises(RuntimeError, match="boom"):
        gen.throw(RuntimeError("boom"))

    mock_session.rollback.assert_called_once()
    mock_session.close.assert_called_once()
