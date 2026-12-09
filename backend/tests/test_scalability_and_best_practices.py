"""
Scalability, query-bound, caching, and maintainability best-practice tests.
"""
import concurrent.futures
import uuid
from datetime import date, datetime, time, timedelta
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import time as clinic_time
from app.core.cache import clear_all_caches, get_cached_slots, invalidate_slot_cache, set_cached_slots
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token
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


@pytest.fixture(autouse=True)
def reset_runtime_state(monkeypatch):
    clear_all_caches()
    limiter.reset()
    monkeypatch.setattr(clinic_time, "get_clinic_now", lambda now=None: now or datetime(2026, 10, 1, 8, 0))
    yield
    clear_all_caches()
    limiter.reset()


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


def _seed_practice_with_appointments(
    db_session,
    *,
    booked_count: int = 15,
    completed_count: int = 5,
    staff_count: int = 3,
):
    doctor = Doctor(
        email="scale.owner@clinic.test",
        full_name="Dr. Scale Owner",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.commit()
    db_session.refresh(doctor)

    tenant = Tenant(
        doctor_id=doctor.id,
        slug="scale-clinic",
        status="active",
        clinic_name="Scale Clinic",
    )
    db_session.add(tenant)

    staff_doctors = []
    for idx in range(staff_count):
        sd = StaffMember(
            doctor_id=doctor.id,
            full_name=f"Dr. Staff {idx}",
            phone=f"+91-987654321{idx}",
            role="Doctor",
            department="Clinical",
            status="active",
            username=f"dr.staff.{idx}",
            can_login=False,
        )
        db_session.add(sd)
        staff_doctors.append(sd)

    db_session.commit()
    for sd in staff_doctors:
        db_session.refresh(sd)

    base_date = date(2026, 10, 5)
    total_appts = booked_count + completed_count
    for i in range(total_appts):
        status_val = "BOOKED" if i < booked_count else "COMPLETED"
        assigned_staff = staff_doctors[i % len(staff_doctors)]
        appt_date = base_date + timedelta(days=i // 6)
        slot_hour = 9 + (i % 6)
        db_session.add(
            Appointment(
                doctor_id=doctor.id,
                staff_id=assigned_staff.id,
                patient_name=f"Patient {i}",
                patient_contact=f"+91-90000000{i:02d}",
                date=appt_date,
                start_time=time(slot_hour, 0),
                end_time=time(slot_hour, 30),
                status=status_val,
            )
        )
    db_session.commit()

    headers = {"Authorization": f"Bearer {create_access_token(str(doctor.id))}"}
    return doctor, tenant, staff_doctors, headers


def test_o1_kpi_pagination_and_date_bounds(client, db_session):
    """Verify page_size=1 KPI queries return exact totals and invalid bounds are rejected."""
    _, _, _, headers = _seed_practice_with_appointments(db_session, booked_count=15, completed_count=5)

    # O(1) KPI count pattern: fetch only 1 row while reading server-side total
    booked_res = client.get("/api/v1/doctor/appointments?status=BOOKED&page=1&page_size=1", headers=headers)
    assert booked_res.status_code == 200
    booked_body = booked_res.json()
    assert len(booked_body["items"]) == 1
    assert booked_body["total"] == 15

    completed_res = client.get("/api/v1/doctor/appointments?status=COMPLETED&page=1&page_size=1", headers=headers)
    assert completed_res.status_code == 200
    assert len(completed_res.json()["items"]) == 1
    assert completed_res.json()["total"] == 5

    # Out-of-range page returns empty items with accurate total
    oob_res = client.get("/api/v1/doctor/appointments?page=99&page_size=20", headers=headers)
    assert oob_res.status_code == 200
    assert oob_res.json()["items"] == []
    assert oob_res.json()["total"] == 20

    # Inverted date range returns 400 Bad Request
    bad_range = client.get("/api/v1/doctor/appointments?from=2026-10-10&to=2026-10-05", headers=headers)
    assert bad_range.status_code == 400


def test_appointments_list_avoids_n_plus_one_queries(client, db_session):
    """Ensure listing appointments eager-loads doctor/staff without N+1 queries."""
    _, _, _, headers = _seed_practice_with_appointments(db_session, booked_count=18, completed_count=2)

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(test_engine, "before_cursor_execute", count_queries)
    try:
        res = client.get("/api/v1/doctor/appointments?page=1&page_size=20", headers=headers)
    finally:
        event.remove(test_engine, "before_cursor_execute", count_queries)

    assert res.status_code == 200
    assert len(res.json()["items"]) == 20
    # Auth lookup + count + eager-loaded list must stay well below N (20)
    assert query_count <= 8, f"Expected bounded query count (<= 8), got {query_count} (possible N+1)"


def test_public_slot_cache_populates_and_invalidates_on_booking(client, db_session):
    """Verify public slot availability caches reads and invalidates immediately on mutation."""
    from app.models.staff import StaffMember
    doctor, tenant, _, headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=0,
    )
    staff_doc = StaffMember(
        doctor_id=doctor.id,
        full_name="Dr. Cache Doctor",
        phone="+919000000055",
        role="Doctor",
        speciality="General Physician",
        status="active",
    )
    db_session.add(staff_doc)
    target_date = date(2026, 10, 12)  # Monday

    db_session.add(
        Schedule(
            doctor_id=doctor.id,
            type="AVAILABLE",
            date=target_date,
            start_time=time(9, 0),
            end_time=time(11, 0),
        )
    )
    db_session.commit()
    db_session.refresh(staff_doc)

    # Cache is empty before first request
    assert get_cached_slots(doctor.id, target_date) is None

    res1 = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert res1.status_code == 200
    slots_before = res1.json()
    assert len(slots_before) == 4  # 09:00, 09:30, 10:00, 10:30
    assert get_cached_slots(doctor.id, target_date) is not None

    # Book 09:00 slot -> must invalidate public slot cache
    book_res = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "staff_id": str(staff_doc.id),
            "patient_name": "Cache Test Patient",
            "patient_contact": "+91-9876543210",
            "date": target_date.isoformat(),
            "start_time": "09:00",
            "end_time": "09:30",
        },
    )
    assert book_res.status_code == 201
    assert get_cached_slots(doctor.id, target_date) is None

    # Subsequent public slot read reflects the booked slot removal
    res2 = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert res2.status_code == 200
    slots_after = res2.json()
    assert len(slots_after) == 3
    assert all(s["start"] != "09:00" for s in slots_after)


def test_staff_list_avoids_n_plus_one_and_enforces_pagination_bounds(client, db_session):
    """Ensure staff roster listing stays query-bounded at scale and validates pagination bounds."""
    _, _, _, headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=25,
    )

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(test_engine, "before_cursor_execute", count_queries)
    try:
        res = client.get("/api/v1/staff?page=1&page_size=20", headers=headers)
    finally:
        event.remove(test_engine, "before_cursor_execute", count_queries)

    assert res.status_code == 200
    assert len(res.json()) == 20
    assert res.headers.get("X-Total-Count") == "25"
    assert query_count <= 6, f"Expected bounded query count (<= 6), got {query_count} (possible N+1)"

    # Out-of-range page returns empty list while preserving accurate X-Total-Count
    oob = client.get("/api/v1/staff?page=99&page_size=20", headers=headers)
    assert oob.status_code == 200
    assert oob.json() == []
    assert oob.headers.get("X-Total-Count") == "25"

    # Invalid pagination bounds are rejected with 422
    assert client.get("/api/v1/staff?page=0&page_size=20", headers=headers).status_code == 422
    assert client.get("/api/v1/staff?page=1&page_size=0", headers=headers).status_code == 422
    assert client.get("/api/v1/staff?page=1&page_size=101", headers=headers).status_code == 422


def test_staff_summary_and_sensitive_field_masking_rbac(client, db_session):
    """Verify staff summary query bounds, HR field masking for non-owners, and owner-only mutations."""
    doctor, _, staff_doctors, owner_headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=3,
    )
    receptionist = StaffMember(
        doctor_id=doctor.id,
        full_name="Priya Receptionist",
        phone="+919876543299",
        role="Receptionist",
        department="Front Desk",
        status="active",
        username="priya.rec",
        can_login=True,
        token_version=1,
        must_change_password=False,
        base_salary_paise=4500000,
        emergency_contact="+919811111111",
        notes="Confidential HR review note",
    )
    db_session.add(receptionist)
    db_session.commit()
    db_session.refresh(receptionist)

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(test_engine, "before_cursor_execute", count_queries)
    try:
        summary_res = client.get("/api/v1/staff/summary", headers=owner_headers)
    finally:
        event.remove(test_engine, "before_cursor_execute", count_queries)

    assert summary_res.status_code == 200
    assert query_count <= 8, f"Expected bounded summary query count (<= 8), got {query_count}"
    assert summary_res.json() == {
        "total_staff": 4,
        "active_staff": 4,
        "doctors_count": 3,
        "departments_count": 2,
    }

    staff_token = create_access_token(
        str(receptionist.id),
        claims={"user_type": "staff", "token_version": 1},
    )
    staff_headers = {"Authorization": f"Bearer {staff_token}"}

    # Non-owner staff sees masked HR fields in both list and detail endpoints
    list_res = client.get("/api/v1/staff", headers=staff_headers)
    assert list_res.status_code == 200
    for item in list_res.json():
        assert item["base_salary_paise"] is None
        assert item["emergency_contact"] is None
        assert item["notes"] is None

    detail_res = client.get(f"/api/v1/staff/{receptionist.id}", headers=staff_headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["base_salary_paise"] is None
    assert detail_res.json()["emergency_contact"] is None
    assert detail_res.json()["notes"] is None

    # Non-owner staff cannot mutate staff roster or reset passwords
    assert client.post(
        "/api/v1/staff",
        headers=staff_headers,
        json={"full_name": "Unauthorized Add", "phone": "+919876543200", "role": "Nurse"},
    ).status_code == 403
    assert client.put(
        f"/api/v1/staff/{staff_doctors[0].id}",
        headers=staff_headers,
        json={"full_name": "Unauthorized Edit"},
    ).status_code == 403
    assert client.delete(f"/api/v1/staff/{staff_doctors[0].id}", headers=staff_headers).status_code == 403
    assert client.get(
        f"/api/v1/staff/{receptionist.id}/reset-code",
        headers=staff_headers,
    ).status_code == 403


def test_staff_reset_password_edge_cases(client, db_session):
    """Verify reset-code endpoint rejects non-login staff and cross-tenant/nonexistent IDs."""
    _, _, staff_doctors, owner_headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=1,
    )
    non_login_staff = staff_doctors[0]

    # Staff without portal login enabled -> 400 Bad Request
    no_login_res = client.get(
        f"/api/v1/staff/{non_login_staff.id}/reset-code",
        headers=owner_headers,
    )
    assert no_login_res.status_code == 400

    # Nonexistent / foreign staff ID -> 404 Not Found
    missing_res = client.get(
        "/api/v1/staff/00000000-0000-0000-0000-000000000999/reset-code",
        headers=owner_headers,
    )
    assert missing_res.status_code == 404


def test_slot_cache_thread_safety_under_concurrent_rw_and_invalidation():
    """Verify concurrent reads, writes, and doctor-scoped invalidations do not raise RuntimeError."""
    doctor_ids = [uuid.uuid4() for _ in range(8)]
    dates = [date(2026, 12, 1) + timedelta(days=i) for i in range(15)]

    def worker(worker_idx: int) -> None:
        for step in range(80):
            doc_id = doctor_ids[(worker_idx + step) % len(doctor_ids)]
            q_date = dates[step % len(dates)]
            set_cached_slots(doc_id, q_date, [{"start": "09:00", "end": "09:30"}])
            _ = get_cached_slots(doc_id, q_date)
            if step % 3 == 0:
                invalidate_slot_cache(doc_id)

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as executor:
        futures = [executor.submit(worker, i) for i in range(8)]
        for f in futures:
            f.result()


def test_calendar_31_day_avoids_n_plus_one_queries(client, db_session):
    """Ensure a 31-day future calendar request executes O(1) SQL queries and computes accurate slots."""
    doctor, _, staff_doctors, headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=2,
    )
    start_day = date.today() + timedelta(days=1)
    end_day = start_day + timedelta(days=30)
    for offset in range(31):
        d = start_day + timedelta(days=offset)
        db_session.add(
            Schedule(
                doctor_id=doctor.id,
                date=d,
                start_time=time(9, 0),
                end_time=time(11, 0),
                type="AVAILABLE",
            )
        )
        db_session.add(
            Appointment(
                doctor_id=doctor.id,
                staff_id=staff_doctors[0].id,
                patient_id=uuid.uuid4(),
                patient_name=f"Cal Patient {offset}",
                date=d,
                start_time=time(9, 0),
                end_time=time(9, 30),
                status="BOOKED",
            )
        )
    db_session.commit()

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    # 1. Clinic-wide calendar (staff_id omitted): 2 active staff doctors, 1 booked at 09:00 -> 4 available slots/day
    event.listen(test_engine, "before_cursor_execute", count_queries)
    try:
        res = client.get(
            f"/api/v1/doctor/calendar?from={start_day.isoformat()}&to={end_day.isoformat()}",
            headers=headers,
        )
    finally:
        event.remove(test_engine, "before_cursor_execute", count_queries)

    assert res.status_code == 200
    dates = res.json()["dates"]
    assert len(dates) == 31
    assert query_count <= 8, f"Expected O(1) bounded calendar queries (<= 8), got {query_count}"
    for day_entry in dates:
        avail = [ev["start"] for ev in day_entry["events"] if ev["type"] == "AVAILABLE"]
        assert avail == ["09:00", "09:30", "10:00", "10:30"]

    # 2. Specific practitioner calendar (staff_id provided): staff_doctors[0] is booked at 09:00 -> 3 available slots/day
    staff_query_count = 0

    def count_staff_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal staff_query_count
        staff_query_count += 1

    event.listen(test_engine, "before_cursor_execute", count_staff_queries)
    try:
        res_staff = client.get(
            f"/api/v1/doctor/calendar?from={start_day.isoformat()}&to={end_day.isoformat()}&staff_id={staff_doctors[0].id}",
            headers=headers,
        )
    finally:
        event.remove(test_engine, "before_cursor_execute", count_staff_queries)

    assert res_staff.status_code == 200
    staff_dates = res_staff.json()["dates"]
    assert len(staff_dates) == 31
    assert staff_query_count <= 8, (
        f"Expected O(1) bounded staff calendar queries (<= 8), got {staff_query_count}"
    )
    for day_entry in staff_dates:
        avail = [ev["start"] for ev in day_entry["events"] if ev["type"] == "AVAILABLE"]
        assert avail == ["09:30", "10:00", "10:30"]


