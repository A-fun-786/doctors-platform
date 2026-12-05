import uuid
from datetime import date, timedelta
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.main import app
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.staff import StaffMember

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


@pytest.fixture
def doctor_a(db_session):
    doc = Doctor(
        email="doctor.a@example.com",
        full_name="Dr. Alice Smith",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doc)
    db_session.commit()
    db_session.refresh(doc)
    return doc


@pytest.fixture
def headers_a(doctor_a):
    token = create_access_token(str(doctor_a.id))
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def doctor_b(db_session):
    doc = Doctor(
        email="doctor.b@example.com",
        full_name="Dr. Bob Jones",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doc)
    db_session.commit()
    db_session.refresh(doc)
    return doc


@pytest.fixture
def headers_b(doctor_b):
    token = create_access_token(str(doctor_b.id))
    return {"Authorization": f"Bearer {token}"}


def test_2_1_single_available_entry(client, headers_a):
    """Test 2.1: Single AVAILABLE entry creation."""
    payload = {
        "date": "2026-10-15",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "AVAILABLE",
        "reason": "Regular clinic hours",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 201
    data = response.json()
    assert "id" in data
    assert uuid.UUID(data["id"])
    assert data["type"] == "AVAILABLE"
    assert data["date"] == "2026-10-15"
    assert data["start_time"] == "09:00:00"
    assert data["end_time"] == "13:00:00"
    assert data["reason"] == "Regular clinic hours"


def test_2_2_bulk_schedule_entries(client, headers_a):
    """Test 2.2: Bulk schedule entries creation (array of 3 distinct non-overlapping entries)."""
    payload = [
        {
            "date": "2026-10-16",
            "start_time": "09:00:00",
            "end_time": "12:00:00",
            "type": "AVAILABLE",
        },
        {
            "date": "2026-10-16",
            "start_time": "14:00:00",
            "end_time": "17:00:00",
            "type": "AVAILABLE",
        },
        {
            "date": "2026-10-17",
            "start_time": "10:00:00",
            "end_time": "15:00:00",
            "type": "AVAILABLE",
        },
    ]
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 201
    data = response.json()
    assert isinstance(data, list)
    assert len(data) == 3
    ids = [item["id"] for item in data]
    assert len(set(ids)) == 3


def test_2_3_reject_invalid_time_range(client, headers_a):
    """Test 2.3: Reject invalid time range (13:00 to 09:00)."""
    payload = {
        "date": "2026-10-15",
        "start_time": "13:00:00",
        "end_time": "09:00:00",
        "type": "AVAILABLE",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 422


def test_2_4_reject_invalid_schedule_type(client, headers_a):
    """Test 2.4: Reject invalid schedule type (VACATION)."""
    payload = {
        "date": "2026-10-15",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "VACATION",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 422


def test_2_5_create_leave_entry(client, headers_a):
    """Test 2.5: Create LEAVE entry."""
    payload = {
        "date": "2026-10-18",
        "start_time": "10:00:00",
        "end_time": "14:00:00",
        "type": "LEAVE",
        "reason": "Personal doctor appointment",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 201
    data = response.json()
    assert data["type"] == "LEAVE"
    assert data["reason"] == "Personal doctor appointment"


def test_2_6_create_holiday_entry(client, headers_a):
    """Test 2.6: Create HOLIDAY entry (full day)."""
    payload = {
        "date": "2026-10-25",
        "start_time": "00:00:00",
        "end_time": "23:59:59",
        "type": "HOLIDAY",
        "reason": "National Holiday",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 201
    data = response.json()
    assert data["type"] == "HOLIDAY"
    assert data["reason"] == "National Holiday"


def test_2_7_create_blocked_entry(client, headers_a):
    """Test 2.7: Create BLOCKED entry."""
    payload = {
        "date": "2026-10-19",
        "start_time": "11:00:00",
        "end_time": "12:30:00",
        "type": "BLOCKED",
        "reason": "Staff weekly sync",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert response.status_code == 201
    data = response.json()
    assert data["type"] == "BLOCKED"
    assert data["reason"] == "Staff weekly sync"


def test_2_8_list_schedule_range(client, headers_a):
    """Test 2.8: List schedule range."""
    # Create entries across several dates
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-10-01", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-10-05", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-10-10", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)

    # Query range Oct 03 to Oct 08
    res = client.get("/api/v1/doctor/schedule?from=2026-10-03&to=2026-10-08", headers=headers_a)
    assert res.status_code == 200
    data = res.json()
    assert data["total"] == 1
    assert len(data["items"]) == 1
    assert data["items"][0]["date"] == "2026-10-05"


def test_2_9_list_empty_range(client, headers_a):
    """Test 2.9: List empty range."""
    res = client.get("/api/v1/doctor/schedule?from=2099-01-01&to=2099-01-02", headers=headers_a)
    assert res.status_code == 200
    data = res.json()
    assert data["total"] == 0
    assert data["items"] == []


def test_2_10_delete_entry(client, headers_a):
    """Test 2.10: Delete entry."""
    res = client.post("/api/v1/doctor/schedule", json={
        "date": "2026-10-20", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    assert res.status_code == 201
    entry_id = res.json()["id"]

    # Delete the entry
    del_res = client.delete(f"/api/v1/doctor/schedule/{entry_id}", headers=headers_a)
    assert del_res.status_code == 204

    # Verify no longer returned in list
    list_res = client.get("/api/v1/doctor/schedule?from=2026-10-20&to=2026-10-20", headers=headers_a)
    assert list_res.status_code == 200
    assert list_res.json()["total"] == 0


def test_2_11_delete_cross_doctor(client, headers_a, headers_b):
    """Test 2.11: Doctor B attempts to delete Doctor A entry -> 404."""
    res = client.post("/api/v1/doctor/schedule", json={
        "date": "2026-10-21", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    assert res.status_code == 201
    entry_id = res.json()["id"]

    # Doctor B attempts to delete
    del_res = client.delete(f"/api/v1/doctor/schedule/{entry_id}", headers=headers_b)
    assert del_res.status_code == 404


def test_2_12_delete_nonexistent_id(client, headers_a):
    """Test 2.12: Delete nonexistent ID -> 404."""
    random_id = uuid.uuid4()
    del_res = client.delete(f"/api/v1/doctor/schedule/{random_id}", headers=headers_a)
    assert del_res.status_code == 404


def test_2_13_unauthenticated_access(client):
    """Test 2.13: POST /doctor/schedule without token -> 401."""
    payload = {
        "date": "2026-10-15",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "AVAILABLE",
    }
    response = client.post("/api/v1/doctor/schedule", json=payload)
    assert response.status_code == 401


def test_2_14_rate_limit_creation(client, headers_a):
    """Test 2.14: Rate limit schedule creation (30 per minute allowed, 31st returns 429)."""
    status_codes = []
    # Submit 31 non-overlapping requests across unique dates
    base_date = date(2027, 1, 1)
    for i in range(31):
        target_date = (base_date + timedelta(days=i)).isoformat()
        res = client.post(
            "/api/v1/doctor/schedule",
            json={
                "date": target_date,
                "start_time": "09:00:00",
                "end_time": "10:00:00",
                "type": "AVAILABLE",
            },
            headers=headers_a,
        )
        status_codes.append(res.status_code)

    assert status_codes[:30] == [201] * 30
    assert status_codes[30] == 429


def test_overlapping_available_rejection(client, headers_a):
    """Verify rejection of overlapping AVAILABLE windows in same batch and across requests."""
    # Batch overlap
    batch_payload = [
        {"date": "2026-11-01", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"},
        {"date": "2026-11-01", "start_time": "11:00:00", "end_time": "14:00:00", "type": "AVAILABLE"},
    ]
    res1 = client.post("/api/v1/doctor/schedule", json=batch_payload, headers=headers_a)
    assert res1.status_code == 400
    assert "Overlapping AVAILABLE schedule window" in res1.json()["detail"]

    # Persisted overlap
    res2 = client.post("/api/v1/doctor/schedule", json={
        "date": "2026-11-02", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    assert res2.status_code == 201

    res3 = client.post("/api/v1/doctor/schedule", json={
        "date": "2026-11-02", "start_time": "11:30:00", "end_time": "13:30:00", "type": "AVAILABLE"
    }, headers=headers_a)
    assert res3.status_code == 400
    assert "Overlapping AVAILABLE schedule window" in res3.json()["detail"]


# ---------------------------------------------------------------------------
# RBAC Tests: Staff members must NOT mutate schedules / working hours (#24)
# ---------------------------------------------------------------------------


def _create_staff_and_headers(db_session, doctor, role="Receptionist"):
    """Helper: create a staff member under the given doctor and return auth headers."""
    staff = StaffMember(
        doctor_id=doctor.id,
        full_name=f"Staff {role}",
        phone="0000000000",
        role=role,
        department="Clinical" if role != "Receptionist" else "Front Desk",
        status="active",
        can_login=True,
    )
    db_session.add(staff)
    db_session.commit()
    db_session.refresh(staff)
    token = create_access_token(
        str(staff.id),
        claims={"user_type": "staff", "token_version": staff.token_version},
    )
    return {"Authorization": f"Bearer {token}"}, staff


def test_staff_receptionist_cannot_create_schedule(client, doctor_a, db_session):
    """Staff receptionist receives 403 when creating schedule entries."""
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="Receptionist")
    payload = {
        "date": "2026-12-01",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "AVAILABLE",
    }
    res = client.post("/api/v1/doctor/schedule", json=payload, headers=staff_headers)
    assert res.status_code == 403


def test_staff_doctor_cannot_create_schedule(client, doctor_a, db_session):
    """Staff doctor receives 403 when creating schedule entries."""
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="General Physician")
    payload = {
        "date": "2026-12-02",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "LEAVE",
        "reason": "Personal leave",
    }
    res = client.post("/api/v1/doctor/schedule", json=payload, headers=staff_headers)
    assert res.status_code == 403


def test_staff_cannot_delete_schedule(client, doctor_a, headers_a, db_session):
    """Staff member receives 403 when deleting a schedule entry."""
    # Owner creates a schedule entry
    create_res = client.post("/api/v1/doctor/schedule", json={
        "date": "2026-12-03", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)
    assert create_res.status_code == 201
    entry_id = create_res.json()["id"]

    # Staff attempts to delete
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="Receptionist")
    del_res = client.delete(f"/api/v1/doctor/schedule/{entry_id}", headers=staff_headers)
    assert del_res.status_code == 403


def test_staff_cannot_update_working_hours(client, doctor_a, db_session):
    """Staff member receives 403 when updating clinic working hours."""
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="General Physician")
    payload = {
        "shifts": [
            {
                "id": "morning",
                "label": "Morning",
                "start": "09:00",
                "end": "13:00",
                "enabled": True,
            }
        ],
        "closed_days": [],
    }
    res = client.put("/api/v1/doctor/working-hours", json=payload, headers=staff_headers)
    assert res.status_code == 403


def test_staff_can_read_schedule(client, doctor_a, headers_a, db_session):
    """Staff members can still read schedule entries (GET endpoints remain open)."""
    # Owner creates an entry
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-12-04", "start_time": "09:00:00", "end_time": "12:00:00", "type": "AVAILABLE"
    }, headers=headers_a)

    # Staff reads
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="Receptionist")
    list_res = client.get("/api/v1/doctor/schedule?from=2026-12-04&to=2026-12-04", headers=staff_headers)
    assert list_res.status_code == 200
    assert list_res.json()["total"] >= 1


def test_staff_can_read_working_hours(client, doctor_a, db_session):
    """Staff members can still read working hours (GET endpoint remains open)."""
    staff_headers, _ = _create_staff_and_headers(db_session, doctor_a, role="Receptionist")
    res = client.get("/api/v1/doctor/working-hours", headers=staff_headers)
    assert res.status_code == 200


def test_owner_can_still_create_schedule(client, headers_a):
    """Clinic owner can still create schedule entries (sanity check after RBAC change)."""
    payload = {
        "date": "2026-12-05",
        "start_time": "09:00:00",
        "end_time": "13:00:00",
        "type": "AVAILABLE",
    }
    res = client.post("/api/v1/doctor/schedule", json=payload, headers=headers_a)
    assert res.status_code == 201


def test_owner_can_still_update_working_hours(client, headers_a):
    """Clinic owner can still update working hours (sanity check after RBAC change)."""
    payload = {
        "shifts": [
            {
                "id": "morning",
                "label": "Morning",
                "start": "09:00",
                "end": "13:00",
                "enabled": True,
            }
        ],
        "closed_days": [],
    }
    res = client.put("/api/v1/doctor/working-hours", json=payload, headers=headers_a)
    assert res.status_code == 200


# ============================================================================
# Issue #29 Tests: Availability Endpoint Staff ID Validation
# ============================================================================

def test_available_slots_rejects_malformed_staff_id(client, headers_a):
    """GET /doctor/available-slots rejects malformed staff_id with 400 Bad Request."""
    res = client.get("/api/v1/doctor/available-slots?date=2026-12-05&staff_id=not-a-valid-uuid", headers=headers_a)
    assert res.status_code == 400
    assert "Invalid practitioner staff ID format" in res.json()["detail"]


def test_available_slots_rejects_nonexistent_staff_id(client, headers_a):
    """GET /doctor/available-slots rejects nonexistent staff UUID with 404 Not Found."""
    nonexistent_id = str(uuid.uuid4())
    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-05&staff_id={nonexistent_id}", headers=headers_a)
    assert res.status_code == 404
    assert "Selected staff doctor was not found in this practice" in res.json()["detail"]


def test_available_slots_rejects_foreign_staff_id(client, doctor_b, headers_a, db_session):
    """GET /doctor/available-slots rejects foreign staff member belonging to another doctor with 404."""
    _, foreign_staff = _create_staff_and_headers(db_session, doctor_b, role="General Physician")
    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-05&staff_id={foreign_staff.id}", headers=headers_a)
    assert res.status_code == 404
    assert "Selected staff doctor was not found in this practice" in res.json()["detail"]


def test_available_slots_rejects_non_doctor_staff_id(client, doctor_a, headers_a, db_session):
    """GET /doctor/available-slots rejects non-doctor staff (e.g. Nurse/Receptionist) with 400."""
    _, nurse = _create_staff_and_headers(db_session, doctor_a, role="Nurse")
    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-05&staff_id={nurse.id}", headers=headers_a)
    assert res.status_code == 400
    assert "is not a clinical doctor" in res.json()["detail"]


def test_available_slots_rejects_inactive_staff_doctor(client, doctor_a, headers_a, db_session):
    """GET /doctor/available-slots rejects inactive staff doctor with 400."""
    _, doc = _create_staff_and_headers(db_session, doctor_a, role="General Physician")
    doc.status = "inactive"
    db_session.commit()

    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-05&staff_id={doc.id}", headers=headers_a)
    assert res.status_code == 400
    assert "is inactive and cannot accept appointments" in res.json()["detail"]


def test_available_slots_returns_empty_when_staff_doctor_on_leave(client, doctor_a, headers_a, db_session):
    """GET /doctor/available-slots returns empty list when requested staff doctor is on leave."""
    _, doc = _create_staff_and_headers(db_session, doctor_a, role="General Physician")
    doc.status = "on_leave"
    db_session.commit()

    # Create available schedule
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-12-05", "start_time": "09:00:00", "end_time": "13:00:00", "type": "AVAILABLE"
    }, headers=headers_a)

    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-05&staff_id={doc.id}", headers=headers_a)
    assert res.status_code == 200
    assert res.json() == []


def test_available_slots_accepts_valid_staff_doctor(client, doctor_a, headers_a, db_session):
    """GET /doctor/available-slots returns valid slots for active staff doctor."""
    _, doc = _create_staff_and_headers(db_session, doctor_a, role="General Physician")

    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-12-06", "start_time": "10:00:00", "end_time": "11:00:00", "type": "AVAILABLE"
    }, headers=headers_a)

    res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-06&staff_id={doc.id}", headers=headers_a)
    assert res.status_code == 200
    slots = res.json()
    assert len(slots) == 2
    assert slots[0] == {"start": "10:00", "end": "10:30"}
    assert slots[1] == {"start": "10:30", "end": "11:00"}


def test_available_slots_accepts_primary_doctor_flag(client, doctor_a, headers_a):
    """GET /doctor/available-slots rejects legacy staff_id=primary sentinel with 400 Bad Request."""
    client.post("/api/v1/doctor/schedule", json={
        "date": "2026-12-07", "start_time": "10:00:00", "end_time": "11:00:00", "type": "AVAILABLE"
    }, headers=headers_a)

    for sentinel in ["primary", "PRIMARY", "Primary"]:
        res = client.get(f"/api/v1/doctor/available-slots?date=2026-12-07&staff_id={sentinel}", headers=headers_a)
        assert res.status_code == 400


def test_public_available_slots_validates_staff_id(client, doctor_a, db_session):
    """Public /public/tenants/{slug}/available-slots validates staff_id properly."""
    from app.models.tenant import Tenant
    tenant = Tenant(
        doctor_id=doctor_a.id,
        slug="alice-clinic",
        clinic_name="Alice Clinic",
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()

    # 1. Malformed UUID -> 400
    res_malformed = client.get("/api/v1/public/tenants/alice-clinic/available-slots?date=2026-12-05&staff_id=bad-uuid")
    assert res_malformed.status_code == 400
    assert "Invalid practitioner staff ID format" in res_malformed.json()["detail"]

    # 2. Nonexistent UUID -> 404
    nonexistent = str(uuid.uuid4())
    res_nonexistent = client.get(f"/api/v1/public/tenants/alice-clinic/available-slots?date=2026-12-05&staff_id={nonexistent}")
    assert res_nonexistent.status_code == 404
    assert "Selected staff doctor was not found in this practice" in res_nonexistent.json()["detail"]

    # 3. Non-doctor staff -> 400
    _, nurse = _create_staff_and_headers(db_session, doctor_a, role="Nurse")
    res_nurse = client.get(f"/api/v1/public/tenants/alice-clinic/available-slots?date=2026-12-05&staff_id={nurse.id}")
    assert res_nurse.status_code == 400
    assert "is not a clinical doctor" in res_nurse.json()["detail"]


def test_per_day_working_hours_update_and_slot_generation(client, doctor_a, headers_a, db_session):
    """Per-day working hours (day_schedules) persist and control available slots per weekday."""
    _create_staff_and_headers(db_session, doctor_a, role="Doctor")
    payload = {
        "shifts": [
            {"id": "default", "label": "Default", "start": "09:00", "end": "20:00", "enabled": True}
        ],
        "closed_days": [0],  # Sunday closed
        "day_schedules": {
            "1": [  # Monday: 09:00 - 11:00 (4 slots)
                {"id": "mon", "label": "Monday", "start": "09:00", "end": "11:00", "enabled": True}
            ],
            "6": [  # Saturday: 09:00 - 10:00 (2 slots)
                {"id": "sat", "label": "Saturday", "start": "09:00", "end": "10:00", "enabled": True}
            ],
        },
    }
    put_res = client.put("/api/v1/doctor/working-hours", json=payload, headers=headers_a)
    assert put_res.status_code == 200
    body = put_res.json()
    assert body["closed_days"] == [0]
    assert body["day_schedules"]["1"][0]["end"] == "11:00"
    assert body["day_schedules"]["6"][0]["end"] == "10:00"

    get_res = client.get("/api/v1/doctor/working-hours", headers=headers_a)
    assert get_res.status_code == 200
    assert get_res.json()["day_schedules"]["6"][0]["end"] == "10:00"

    def _next_future_weekday(target_weekday: int) -> str:
        from datetime import date, timedelta
        today = date.today()
        days_ahead = (target_weekday - today.weekday()) % 7
        if days_ahead == 0:
            days_ahead = 7
        return (today + timedelta(days=days_ahead)).isoformat()

    # Next future Monday -> 4 slots (09:00..11:00)
    mon_date = _next_future_weekday(0)
    mon_slots = client.get(f"/api/v1/doctor/available-slots?date={mon_date}", headers=headers_a)
    assert mon_slots.status_code == 200
    assert len(mon_slots.json()) == 4

    # Next future Saturday -> 2 slots (09:00..10:00)
    sat_date = _next_future_weekday(5)
    sat_slots = client.get(f"/api/v1/doctor/available-slots?date={sat_date}", headers=headers_a)
    assert sat_slots.status_code == 200
    assert len(sat_slots.json()) == 2

    # Next future Sunday -> closed -> 0 slots
    sun_date = _next_future_weekday(6)
    sun_slots = client.get(f"/api/v1/doctor/available-slots?date={sun_date}", headers=headers_a)
    assert sun_slots.status_code == 200
    assert sun_slots.json() == []


def test_per_day_working_hours_rejects_invalid_key_or_overlap(client, headers_a):
    """day_schedules rejects invalid weekday keys and overlapping shifts within a day."""
    bad_key_payload = {
        "shifts": [{"id": "s1", "label": "Shift 1", "start": "09:00", "end": "12:00", "enabled": True}],
        "closed_days": [],
        "day_schedules": {
            "7": [{"id": "s1", "label": "Invalid", "start": "09:00", "end": "12:00", "enabled": True}]
        },
    }
    res_bad_key = client.put("/api/v1/doctor/working-hours", json=bad_key_payload, headers=headers_a)
    assert res_bad_key.status_code == 422

    overlap_payload = {
        "shifts": [{"id": "s1", "label": "Shift 1", "start": "09:00", "end": "12:00", "enabled": True}],
        "closed_days": [],
        "day_schedules": {
            "2": [
                {"id": "a", "label": "Morning", "start": "09:00", "end": "13:00", "enabled": True},
                {"id": "b", "label": "Overlap", "start": "12:00", "end": "15:00", "enabled": True},
            ]
        },
    }
    res_overlap = client.put("/api/v1/doctor/working-hours", json=overlap_payload, headers=headers_a)
    assert res_overlap.status_code == 422


def test_working_hours_disabled_shift_skips_time_order_validation(client, headers_a):
    """Disabled shifts may have end <= start without triggering 422, while enabled shifts still fail."""

    disabled_payload = {
        "shifts": [
            {"id": "morning", "label": "Morning", "start": "09:00", "end": "13:00", "enabled": True},
            {"id": "evening", "label": "Evening", "start": "18:00", "end": "17:00", "enabled": False},
        ],
        "closed_days": [],
    }
    res_ok = client.put("/api/v1/doctor/working-hours", json=disabled_payload, headers=headers_a)
    assert res_ok.status_code == 200

    enabled_bad_payload = {
        "shifts": [
            {"id": "morning", "label": "Morning", "start": "13:00", "end": "09:00", "enabled": True},
        ],
        "closed_days": [],
    }
    res_err = client.put("/api/v1/doctor/working-hours", json=enabled_bad_payload, headers=headers_a)
    assert res_err.status_code == 422


def test_resolve_doctor_working_hours_returns_deep_copy():
    """Mutating resolved default working hours must not mutate DEFAULT_DOCTOR_WORKING_HOURS."""
    from app.schemas.schedule import DEFAULT_DOCTOR_WORKING_HOURS, resolve_doctor_working_hours

    resolved = resolve_doctor_working_hours(None)
    resolved["closed_days"].append(6)
    resolved["shifts"][0]["enabled"] = False

    assert DEFAULT_DOCTOR_WORKING_HOURS["closed_days"] == []
    assert DEFAULT_DOCTOR_WORKING_HOURS["shifts"][0]["enabled"] is True


def test_get_working_hours_handles_stringified_json(client, doctor_a, headers_a, db_session):
    """GET /doctor/working-hours must parse stringified JSON working_hours via resolve_doctor_working_hours."""
    import json

    custom_wh = {
        "shifts": [
            {"id": "morning", "label": "Morning Shift", "start": "09:00", "end": "12:00", "enabled": True}
        ],
        "closed_days": [5],
    }
    doctor_a.working_hours = json.dumps(custom_wh)
    db_session.commit()

    res = client.get("/api/v1/doctor/working-hours", headers=headers_a)
    assert res.status_code == 200
    data = res.json()
    assert data["closed_days"] == [5]
    assert len(data["shifts"]) == 1
    assert data["shifts"][0]["start"] == "09:00"


def test_resolve_doctor_working_hours_handles_null_or_invalid_shifts():
    """Malformed working_hours with shifts=None or non-list shifts must fall back to defaults."""
    from app.schemas.schedule import DEFAULT_DOCTOR_WORKING_HOURS, resolve_doctor_working_hours

    for bad_payload in [{"shifts": None}, {"shifts": "invalid"}, '{"shifts": null}']:
        resolved = resolve_doctor_working_hours(bad_payload)
        assert resolved == DEFAULT_DOCTOR_WORKING_HOURS
        assert isinstance(resolved["shifts"], list)

