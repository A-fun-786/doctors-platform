"""
Scalability, query-bound, caching, and maintainability best-practice tests.
"""
import concurrent.futures
import uuid
from datetime import date, datetime, time, timedelta, timezone
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import time as clinic_time
from app.core.cache import (
    clear_all_caches,
    get_cached_slots,
    get_cached_tenant_slug,
    get_slot_cache_version,
    invalidate_slot_cache,
    invalidate_slug_cache,
    set_cached_slots,
    set_cached_tenant_slug,
)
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
from app.models.verification_token import EmailVerificationToken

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


def test_public_slot_cache_hits_zero_db_queries_for_clinic_and_staff(client, db_session):
    """Warm GET /public/tenants/{slug}/available-slots executes 0 SQL queries on cache hit (clinic & staff)."""
    doctor, tenant, staff_doctors, _ = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=1,
    )
    target_date = date(2026, 10, 12)
    staff_doc = staff_doctors[0]
    db_session.add(
        Schedule(
            doctor_id=doctor.id,
            type="AVAILABLE",
            date=target_date,
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
    )
    db_session.commit()

    # 1. Warm clinic-wide slot cache + slug cache
    res1 = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert res1.status_code == 200
    assert len(res1.json()) == 2

    clinic_hit_queries = 0

    def count_clinic_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal clinic_hit_queries
        clinic_hit_queries += 1

    event.listen(test_engine, "before_cursor_execute", count_clinic_queries)
    try:
        res1_hit = client.get(
            f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}"
        )
    finally:
        event.remove(test_engine, "before_cursor_execute", count_clinic_queries)

    assert res1_hit.status_code == 200
    assert res1_hit.json() == res1.json()
    assert clinic_hit_queries == 0, f"Expected 0 SQL queries on warm clinic slot hit, got {clinic_hit_queries}"

    # 2. Warm practitioner-specific slot cache
    res2 = client.get(
        f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}&staff_id={staff_doc.id}"
    )
    assert res2.status_code == 200
    assert len(res2.json()) == 2

    staff_hit_queries = 0

    def count_staff_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal staff_hit_queries
        staff_hit_queries += 1

    event.listen(test_engine, "before_cursor_execute", count_staff_queries)
    try:
        res2_hit = client.get(
            f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}&staff_id={staff_doc.id}"
        )
    finally:
        event.remove(test_engine, "before_cursor_execute", count_staff_queries)

    assert res2_hit.status_code == 200
    assert res2_hit.json() == res2.json()
    assert staff_hit_queries == 0, f"Expected 0 SQL queries on warm staff slot hit, got {staff_hit_queries}"

    # 3. Unknown valid UUID returns 404 and is never cached
    unknown_staff_id = uuid.uuid4()
    res_missing = client.get(
        f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}&staff_id={unknown_staff_id}"
    )
    assert res_missing.status_code == 404
    assert get_cached_slots(doctor.id, target_date, staff_id=unknown_staff_id) is None


def test_public_slot_cache_rejects_malformed_staff_id_without_db_or_cache(client, db_session, monkeypatch):
    """Malformed ?staff_id=bad-id returns 400 with 0 DB queries and 0 cache reads/writes."""
    from app.api.routes import schedule as schedule_route

    cache_ops = []
    monkeypatch.setattr(
        schedule_route,
        "get_cached_tenant_slug",
        lambda *a, **kw: cache_ops.append("get_slug") or None,
    )
    monkeypatch.setattr(
        schedule_route,
        "get_cached_slots",
        lambda *a, **kw: cache_ops.append("get_slots") or None,
    )
    monkeypatch.setattr(
        schedule_route,
        "set_cached_slots",
        lambda *a, **kw: cache_ops.append("set_slots"),
    )

    query_count = 0

    def count_queries(conn, cursor, statement, parameters, context, executemany):
        nonlocal query_count
        query_count += 1

    event.listen(test_engine, "before_cursor_execute", count_queries)
    try:
        res = client.get("/api/v1/public/tenants/nonexistent-clinic/available-slots?date=2026-10-12&staff_id=bad-id")
    finally:
        event.remove(test_engine, "before_cursor_execute", count_queries)

    assert res.status_code == 400
    assert "Invalid practitioner staff ID format" in res.json()["detail"]
    assert query_count == 0
    assert cache_ops == []


def test_versioned_slot_cache_invalidation_o1_across_staff_and_clinic(monkeypatch):
    """invalidate_slot_cache bumps version counter in O(1) without SCAN and invalidates clinic + staff keys."""
    from app.core import cache as cache_mod

    store: dict[str, str] = {}
    incr_calls: list[str] = []

    class FakeRedis:
        def get(self, k):
            return store.get(k)

        def mget(self, keys):
            return [store.get(k) for k in keys]

        def setex(self, k, ttl, val):
            store[k] = val

        def incr(self, k):
            incr_calls.append(k)
            nxt = int(store.get(k, "0")) + 1
            store[k] = str(nxt)
            return nxt

        def scan_iter(self, **kwargs):
            raise AssertionError("SCAN must not be called for O(1) slot invalidation")

        def delete(self, *keys):
            raise AssertionError("DEL must not be called for O(1) slot invalidation")

    monkeypatch.setattr(cache_mod, "_get_redis_client", lambda: FakeRedis())

    doc_a = uuid.uuid4()
    doc_b = uuid.uuid4()
    staff_a1 = uuid.uuid4()
    q_date = date(2026, 12, 15)

    set_cached_slots(doc_a, q_date, [{"start": "09:00", "end": "09:30"}])
    set_cached_slots(doc_a, q_date, [{"start": "09:30", "end": "10:00"}], staff_id=staff_a1)
    set_cached_slots(doc_b, q_date, [{"start": "10:00", "end": "10:30"}])

    assert get_slot_cache_version(doc_a) == (0, 0)
    invalidate_slot_cache(doc_a)
    assert get_slot_cache_version(doc_a) == (0, 1)
    assert incr_calls == [f"slot_ver:{doc_a}"]

    # Doctor A's clinic-wide & practitioner keys miss immediately; Doctor B remains cached
    assert get_cached_slots(doc_a, q_date) is None
    assert get_cached_slots(doc_a, q_date, staff_id=staff_a1) is None
    assert get_cached_slots(doc_b, q_date) == [{"start": "10:00", "end": "10:30"}]

    # Global epoch invalidation clears Doctor B in O(1)
    invalidate_slot_cache(None)
    assert get_slot_cache_version(doc_b) == (1, 0)
    assert get_cached_slots(doc_b, q_date) is None


def test_slug_cache_invalidated_on_clinic_settings_update(client, db_session, monkeypatch):
    """Clinic settings update invalidates slug cache and triggers best-effort ISR revalidation."""
    from app.core import cache as cache_mod

    doctor, tenant, _, headers = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=1,
    )
    target_date = date(2026, 10, 12)
    db_session.add(
        Schedule(
            doctor_id=doctor.id,
            type="AVAILABLE",
            date=target_date,
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
    )
    db_session.commit()

    # Warm slug cache via public slot endpoint
    warm_res = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert warm_res.status_code == 200
    slug_cached = get_cached_tenant_slug(tenant.slug)
    assert slug_cached == {"doctor_id": str(doctor.id), "is_active": True}

    revalidated_calls = []

    class FakeSettings:
        FRONTEND_REVALIDATE_URL = "https://clinic.example.com"
        REVALIDATE_SECRET = "super-secret-token"
        REDIS_URL = ""

    class FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def post(self, url, json=None, headers=None):
            revalidated_calls.append({"url": url, "json": json, "headers": headers})

            class Resp:
                status_code = 200

            return Resp()

    monkeypatch.setattr(cache_mod, "get_settings", lambda: FakeSettings())
    monkeypatch.setattr(cache_mod.httpx, "Client", FakeHttpxClient)

    update_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_name": "Updated Precision Clinic"},
    )
    assert update_res.status_code == 200
    assert get_cached_tenant_slug(tenant.slug) is None
    assert revalidated_calls == [
        {
            "url": "https://clinic.example.com/api/revalidate",
            "json": {"slug": tenant.slug},
            "headers": {"x-revalidate-secret": "super-secret-token"},
        }
    ]

    # Creating a staff practitioner also triggers ISR revalidation
    staff_res = client.post(
        "/api/v1/staff",
        headers=headers,
        json={"full_name": "Dr. New Specialist", "phone": "+919876543288", "role": "Doctor"},
    )
    assert staff_res.status_code == 201
    assert len(revalidated_calls) == 2


def test_slot_cache_skips_stale_write_when_version_changes_during_db_query(client, db_session, monkeypatch):
    """
    QA-P2-01: Concurrent invalidation during generate_available_slots must prevent
    set_cached_slots from storing pre-mutation slots under the new version.
    """
    from app.services import schedule_service

    doctor, tenant, staff_doctors, _ = _seed_practice_with_appointments(
        db_session,
        booked_count=0,
        completed_count=0,
        staff_count=1,
    )
    target_date = date(2026, 10, 12)
    db_session.add(
        Schedule(
            doctor_id=doctor.id,
            type="AVAILABLE",
            date=target_date,
            start_time=time(9, 0),
            end_time=time(10, 0),
        )
    )
    db_session.commit()

    orig_generate = schedule_service.generate_available_slots
    simulated_race_fired = False

    def racing_generate_available_slots(*args, **kwargs):
        nonlocal simulated_race_fired
        res = orig_generate(*args, **kwargs)
        if not simulated_race_fired:
            simulated_race_fired = True
            # Simulate a concurrent booking committing & invalidating while DB read ran:
            db_session.add(
                Appointment(
                    doctor_id=doctor.id,
                    staff_id=staff_doctors[0].id,
                    patient_id=uuid.uuid4(),
                    patient_name="Concurrent Patient",
                    date=target_date,
                    start_time=time(9, 0),
                    end_time=time(9, 30),
                    status="BOOKED",
                )
            )
            db_session.commit()
            invalidate_slot_cache(doctor.id)
        return res

    monkeypatch.setattr(schedule_service, "generate_available_slots", racing_generate_available_slots)

    # Request 1 observes pre-booking slots, but must NOT poison the post-invalidation cache version
    res1 = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert res1.status_code == 200
    assert len(res1.json()) == 2
    assert get_slot_cache_version(doctor.id) == (0, 1)
    assert get_cached_slots(doctor.id, target_date) is None

    # Request 2 recomputes fresh slots (only 09:30) and caches them under version (0, 1)
    res2 = client.get(f"/api/v1/public/tenants/{tenant.slug}/available-slots?date={target_date.isoformat()}")
    assert res2.status_code == 200
    assert [s["start"] for s in res2.json()] == ["09:30"]
    assert get_cached_slots(doctor.id, target_date) == [{"start": "09:30", "end": "10:00"}]

    # Direct unit check: set_cached_slots returns False when expected_version mismatches
    assert set_cached_slots(
        doctor.id,
        target_date,
        [{"start": "09:00", "end": "09:30"}],
        expected_version=(0, 0),
    ) is False
    assert get_cached_slots(doctor.id, target_date) == [{"start": "09:30", "end": "10:00"}]


def test_invalidate_slug_cache_none_clears_redis_and_memory_in_o1(monkeypatch):
    """
    QA-P2-02: invalidate_slug_cache(None) clears both Redis and in-memory slug entries in O(1)
    via global slug epoch without Redis SCAN.
    """
    from app.core import cache as cache_mod

    store: dict[str, str] = {}

    class FakeRedis:
        def get(self, k):
            return store.get(k)

        def setex(self, k, ttl, val):
            store[k] = val

        def incr(self, k):
            nxt = int(store.get(k, "0")) + 1
            store[k] = str(nxt)
            return nxt

        def delete(self, *keys):
            for k in keys:
                store.pop(k, None)

        def scan_iter(self, **kwargs):
            raise AssertionError("SCAN must not be called for O(1) global slug invalidation")

    monkeypatch.setattr(cache_mod, "_get_redis_client", lambda: FakeRedis())

    doc_a = uuid.uuid4()
    doc_b = uuid.uuid4()
    set_cached_tenant_slug("clinic-a", doc_a, is_active=True)
    set_cached_tenant_slug("clinic-b", doc_b, is_active=True)
    assert get_cached_tenant_slug("clinic-a") == {"doctor_id": str(doc_a), "is_active": True}
    assert get_cached_tenant_slug("clinic-b") == {"doctor_id": str(doc_b), "is_active": True}

    # Explicit single-slug invalidation removes only clinic-a
    invalidate_slug_cache("clinic-a")
    assert get_cached_tenant_slug("clinic-a") is None
    assert get_cached_tenant_slug("clinic-b") == {"doctor_id": str(doc_b), "is_active": True}

    # Global invalidation (slug=None) bumps Redis slug_ver:global in O(1) and misses clinic-b
    invalidate_slug_cache(None)
    assert store.get("slug_ver:global") == "1"
    assert get_cached_tenant_slug("clinic-b") is None


def test_keyset_cursor_pagination_no_duplicates_or_skips(client, db_session):
    """
    Phase 3 (#87 S5): Keyset cursor pagination across appointments sharing identical
    (date, start_time) across multiple staff doctors must produce zero duplicates or skips
    and avoid OFFSET scans when `cursor` is provided.
    """
    doctor, _, staff_doctors, headers = _seed_practice_with_appointments(
        db_session, booked_count=0, completed_count=0, staff_count=1
    )
    extra_staff = [
        StaffMember(
            doctor_id=doctor.id,
            full_name=f"Dr. TieBreaker {idx}",
            email=None,
            phone=f"+9199000002{idx:02d}",
            role="Doctor",
            speciality="General Physician",
            department="Clinical",
            employment_type="full_time",
            status="active",
            joining_date=date(2026, 1, 1),
            base_salary_paise=100000,
        )
        for idx in range(4)
    ]
    db_session.add_all(extra_staff)
    db_session.flush()
    all_staff = staff_doctors + extra_staff

    # Seed 5 appointments sharing the EXACT same (date, start_time) plus 4 across later slots/dates
    day_one = date(2026, 10, 12)
    day_two = date(2026, 10, 13)
    created_ids = []
    for idx, staff_doc in enumerate(all_staff):
        appt = Appointment(
            doctor_id=doctor.id,
            staff_id=staff_doc.id,
            patient_name=f"SameSlot-{idx}",
            date=day_one,
            start_time=time(10, 0),
            end_time=time(10, 30),
            status="BOOKED",
        )
        db_session.add(appt)
        db_session.flush()
        created_ids.append(str(appt.id))

    for idx in range(4):
        appt = Appointment(
            doctor_id=doctor.id,
            staff_id=all_staff[0].id,
            patient_name=f"LaterSlot-{idx}",
            date=day_one if idx < 2 else day_two,
            start_time=time(11 + idx, 0),
            end_time=time(11 + idx, 30),
            status="BOOKED",
        )
        db_session.add(appt)
        db_session.flush()
        created_ids.append(str(appt.id))
    db_session.commit()

    # Fetch full list as ground truth (9 total)
    full_res = client.get("/api/v1/doctor/appointments?page=1&page_size=50", headers=headers)
    assert full_res.status_code == 200
    full_body = full_res.json()
    assert full_body["total"] == 9
    assert full_body["has_more"] is False
    assert full_body["next_cursor"] is None
    expected_ids = [item["id"] for item in full_body["items"]]
    assert len(expected_ids) == 9

    # Walk pages of size 2 using keyset cursor (even with page=99); assert OFFSET parameter is 0 and keyset predicate is used
    captured_queries = []

    def capture_sql(conn, cursor, statement, parameters, context, executemany):
        captured_queries.append((statement.upper(), parameters))

    collected_ids = []
    cursor = None
    page_calls = 0
    while True:
        url = "/api/v1/doctor/appointments?page=99&page_size=2" if cursor is not None else "/api/v1/doctor/appointments?page=1&page_size=2"
        if cursor is not None:
            url += f"&cursor={cursor}"
            captured_queries.clear()
            event.listen(test_engine, "before_cursor_execute", capture_sql)
        try:
            res = client.get(url, headers=headers)
        finally:
            if cursor is not None:
                event.remove(test_engine, "before_cursor_execute", capture_sql)
                appt_queries = [
                    (stmt, params)
                    for stmt, params in captured_queries
                    if "FROM APPOINTMENTS" in stmt and "COUNT(" not in stmt
                ]
                assert len(appt_queries) == 1
                stmt_sql, stmt_params = appt_queries[0]
                assert "APPOINTMENTS.ID >" in stmt_sql
                # SQLite dialect renders `LIMIT ? OFFSET ?` with offset=0 when .offset() is omitted
                if "OFFSET" in stmt_sql:
                    assert stmt_params[-1] == 0, f"Expected offset=0 with cursor, got params={stmt_params}"

        assert res.status_code == 200
        body = res.json()
        assert body["total"] == 9
        collected_ids.extend(item["id"] for item in body["items"])
        page_calls += 1
        if not body["has_more"]:
            assert body["next_cursor"] is None
            break
        assert body["next_cursor"] is not None
        cursor = body["next_cursor"]
        assert page_calls <= 10

    assert page_calls == 5
    assert collected_ids == expected_ids


def test_invalid_appointment_cursor_returns_400(client, db_session):
    """Phase 3 (#87 S5): Malformed or tampered pagination cursors return 400 Bad Request."""
    import base64
    import json

    _, _, _, headers = _seed_practice_with_appointments(db_session, booked_count=2, completed_count=0)

    valid_cursor_payload = base64.urlsafe_b64encode(
        json.dumps({"d": "2026-10-01", "t": "09:00:00", "id": str(uuid.uuid4())}).encode("utf-8")
    ).decode("ascii").rstrip("=")
    bad_cursors = [
        "not-valid-base64!!!",
        f"{valid_cursor_payload}!!",
        f"{valid_cursor_payload}=",
        base64.urlsafe_b64encode(b"not-json").decode("ascii").rstrip("="),
        base64.urlsafe_b64encode(json.dumps({"d": "2026-10-01"}).encode("utf-8")).decode("ascii").rstrip("="),
        base64.urlsafe_b64encode(
            json.dumps({"d": "bad-date", "t": "09:00:00", "id": str(uuid.uuid4())}).encode("utf-8")
        ).decode("ascii").rstrip("="),
        base64.urlsafe_b64encode(
            json.dumps({"d": "2026-10-01", "t": "25:99:00", "id": str(uuid.uuid4())}).encode("utf-8")
        ).decode("ascii").rstrip("="),
        base64.urlsafe_b64encode(
            json.dumps({"d": "2026-10-01", "t": "09:00:00+05:30", "id": str(uuid.uuid4())}).encode("utf-8")
        ).decode("ascii").rstrip("="),
        base64.urlsafe_b64encode(
            json.dumps({"d": "2026-10-01", "t": "09:00:00", "id": "not-a-uuid"}).encode("utf-8")
        ).decode("ascii").rstrip("="),
        "a" * 600,
    ]
    for bad in bad_cursors:
        res = client.get(f"/api/v1/doctor/appointments?cursor={bad}", headers=headers)
        assert res.status_code == 400, f"Expected 400 for cursor={bad!r}, got {res.status_code}"


def test_purge_expired_verification_tokens_batch_and_active_safety(db_session):
    """
    Phase 3 (#87 S5): purge_expired_verification_tokens deletes only expired tokens up to
    batch_size while preserving active and grace-period tokens, and maybe_purge throttles calls.
    """
    from app.services import auth_service

    doctor, _, _, _ = _seed_practice_with_appointments(db_session, booked_count=0, completed_count=0)
    now = datetime(2026, 12, 9, 12, 0, tzinfo=timezone.utc)

    # 3 clearly expired tokens, 1 just-expired token within 5m grace, 1 boundary (expires_at == now), 2 active tokens
    expired_old = [
        EmailVerificationToken(
            doctor_id=doctor.id,
            token_hash=f"old-exp-{i}",
            purpose="email_verification",
            expires_at=now - timedelta(hours=2 + i),
        )
        for i in range(3)
    ]
    recent_expired = EmailVerificationToken(
        doctor_id=doctor.id,
        token_hash="recent-exp",
        purpose="password_reset",
        expires_at=now - timedelta(seconds=30),
    )
    boundary_token = EmailVerificationToken(
        doctor_id=doctor.id,
        token_hash="boundary-now",
        purpose="email_verification",
        expires_at=now,
    )
    active_tokens = [
        EmailVerificationToken(
            doctor_id=doctor.id,
            token_hash=f"active-{i}",
            purpose="password_reset",
            expires_at=now + timedelta(minutes=15 + i),
        )
        for i in range(2)
    ]
    db_session.add_all(expired_old + [recent_expired, boundary_token] + active_tokens)
    db_session.commit()

    # Negative grace_period must be rejected
    with pytest.raises(ValueError):
        auth_service.purge_expired_verification_tokens(db_session, now=now, grace_period=-1)

    # With 60s grace period and batch_size=2, only 2 of the 3 old expired tokens are deleted
    deleted_batch_1 = auth_service.purge_expired_verification_tokens(
        db_session,
        now=now,
        batch_size=2,
        grace_period=timedelta(seconds=60),
    )
    db_session.commit()
    assert deleted_batch_1 == 2

    remaining_hashes = {t.token_hash for t in db_session.query(EmailVerificationToken).all()}
    assert "recent-exp" in remaining_hashes
    assert "boundary-now" in remaining_hashes
    assert {"active-0", "active-1"}.issubset(remaining_hashes)

    # Next batch with 60s grace removes the 3rd old expired token, still leaving recent_expired & boundary & active
    deleted_batch_2 = auth_service.purge_expired_verification_tokens(
        db_session,
        now=now,
        batch_size=10,
        grace_period=timedelta(seconds=60),
    )
    db_session.commit()
    assert deleted_batch_2 == 1

    # Throttled maybe_purge_expired_verification_tokens runs once, then skips within interval
    auth_service._last_token_purge_monotonic = None
    first_auto = auth_service.maybe_purge_expired_verification_tokens(
        db_session,
        now=now,
        min_interval_seconds=300.0,
        batch_size=500,
    )
    db_session.commit()
    assert first_auto == 1  # recent-exp deleted (expires_at < now)

    second_auto = auth_service.maybe_purge_expired_verification_tokens(
        db_session,
        now=now + timedelta(hours=1),
        min_interval_seconds=300.0,
        batch_size=500,
    )
    assert second_auto == 0  # throttled

    final_hashes = {t.token_hash for t in db_session.query(EmailVerificationToken).all()}
    assert final_hashes == {"boundary-now", "active-0", "active-1"}


def test_database_pool_and_connect_timeout_settings():
    """Phase 3 (#90 / #87 S3): Verify DB_POOL_TIMEOUT and DB_CONNECT_TIMEOUT defaults exist."""
    from app.core.config import Settings

    s = Settings(
        _env_file=None,
        DATABASE_URL="postgresql+psycopg://postgres:postgres@localhost:5432/testdb",
    )
    assert s.DB_POOL_TIMEOUT == 10
    assert s.DB_CONNECT_TIMEOUT == 5


def test_best_effort_token_purge_savepoint_preserves_outer_transaction(db_session, monkeypatch):
    """
    Phase 3 QA F-01 regression: _best_effort_purge_verification_tokens runs inside a
    SAVEPOINT (begin_nested) so a SQL/DB failure during purge rolls back only the savepoint
    and never aborts or breaks the outer transaction (e.g. verify_email / reset_password).
    """
    from sqlalchemy import text
    from app.core.security import hash_token
    from app.services import auth_service

    doctor, _, _, _ = _seed_practice_with_appointments(db_session, booked_count=0, completed_count=0)
    doctor.email_verified = False
    otp = "123456"
    now = datetime.now(timezone.utc)
    token_row = EmailVerificationToken(
        doctor_id=doctor.id,
        token_hash=hash_token(otp),
        purpose="email_verification",
        expires_at=now + timedelta(minutes=15),
    )
    db_session.add(token_row)
    db_session.commit()

    # Simulate a failing SQL statement inside purge_expired_verification_tokens
    def failing_purge(*args, **kwargs):
        db_session.execute(text("SELECT * FROM non_existent_table_for_savepoint_test"))

    auth_service._last_token_purge_monotonic = None
    monkeypatch.setattr(auth_service, "purge_expired_verification_tokens", failing_purge)

    res = auth_service.AuthService.verify_email(
        db=db_session,
        raw_code_or_token=otp,
        email=doctor.email,
    )
    assert res.doctor.email_verified is True

    db_session.refresh(doctor)
    assert doctor.email_verified is True


def test_is_local_hostname_rejects_nip_io_spoofing():
    """Verify is_local_hostname only matches exact localhost/127.0.0.1 or .localhost/.nip.io suffixes."""
    from app.core.config import is_local_hostname

    assert is_local_hostname("localhost") is True
    assert is_local_hostname("localhost:3000") is True
    assert is_local_hostname("127.0.0.1:8000") is True
    assert is_local_hostname("clinic.localhost:3000") is True
    assert is_local_hostname("192.168.1.5.nip.io:3000") is True

    assert is_local_hostname("foo.nip.io.attacker.com") is False
    assert is_local_hostname("localhost.attacker.com") is False
    assert is_local_hostname("clinic.gosmartclinic.com") is False
    assert is_local_hostname("") is False


def test_appointment_state_transitions_acquire_lock_before_loading_row(db_session, monkeypatch):
    """
    Verify cancel_appointment, complete_appointment, and reschedule_appointment
    acquire lock_doctor_for_scheduling before loading/validating Appointment.status.
    """
    from app.services import appointment_service
    from app.schemas.appointment import AppointmentRescheduleRequest

    doctor, _, _, _ = _seed_practice_with_appointments(db_session, booked_count=1, completed_count=0)
    appt = db_session.query(Appointment).filter(Appointment.doctor_id == doctor.id).first()
    assert appt is not None

    events_log = []
    orig_lock = appointment_service.lock_doctor_for_scheduling

    def tracked_lock(db, doc_id):
        events_log.append(("lock", doc_id))
        return orig_lock(db, doc_id)

    monkeypatch.setattr(appointment_service, "lock_doctor_for_scheduling", tracked_lock)

    # 1. complete_appointment
    events_log.clear()
    completed = appointment_service.complete_appointment(doctor.id, appt.id, db_session)
    assert completed.status == "COMPLETED"
    assert events_log == [("lock", doctor.id)]

    # 2. cancel_appointment on a fresh BOOKED appointment
    appt2 = Appointment(
        doctor_id=doctor.id,
        tenant_id=appt.tenant_id,
        staff_id=appt.staff_id,
        patient_name="Lock Test Patient",
        patient_contact="+919876500001",
        date=appt.date + timedelta(days=1),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(appt2)
    db_session.commit()
    db_session.refresh(appt2)

    events_log.clear()
    cancelled = appointment_service.cancel_appointment(doctor.id, appt2.id, db_session)
    assert cancelled.status == "CANCELLED"
    assert events_log == [("lock", doctor.id)]

    # 3. reschedule_appointment on a fresh BOOKED appointment
    appt3 = Appointment(
        doctor_id=doctor.id,
        tenant_id=appt.tenant_id,
        staff_id=appt.staff_id,
        patient_name="Reschedule Lock Patient",
        patient_contact="+919876500002",
        date=appt.date + timedelta(days=2),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(appt3)
    db_session.commit()
    db_session.refresh(appt3)

    events_log.clear()
    rescheduled = appointment_service.reschedule_appointment(
        doctor.id,
        appt3.id,
        AppointmentRescheduleRequest(
            date=appt.date + timedelta(days=3),
            start_time=time(10, 0),
            end_time=time(10, 30),
        ),
        db_session,
    )
    assert rescheduled.status == "BOOKED"
    assert events_log == [("lock", doctor.id)]


def test_s3_storage_config_sets_explicit_timeouts(monkeypatch):
    """Verify S3Storage configures explicit connect_timeout and read_timeout on botocore Config."""
    import boto3
    from app.core import storage as storage_mod

    captured_configs = []

    def fake_boto_client(**kwargs):
        captured_configs.append(kwargs.get("config"))
        return object()

    class FakeSettings:
        S3_BUCKET_NAME = "test-bucket"
        S3_PUBLIC_CUSTOM_DOMAIN = "https://cdn.example.com"
        S3_ACCESS_KEY_ID = "key"
        S3_SECRET_ACCESS_KEY = "secret"
        S3_ENDPOINT_URL = ""
        S3_REGION_NAME = "ap-south-1"

    monkeypatch.setattr(boto3, "client", fake_boto_client)
    monkeypatch.setattr(storage_mod, "get_settings", lambda: FakeSettings())

    storage_mod.S3Storage()
    assert len(captured_configs) == 1
    cfg = captured_configs[0]
    assert cfg.connect_timeout == 5
    assert cfg.read_timeout == 10





