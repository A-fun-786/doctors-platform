"""
Dashboard Overview data-path edge cases (API + database).

Covers the exact queries the redesigned Overview tab and sidebar badge issue:
  - status filter normalization / validation (no silent zero KPIs)
  - page_size bounds and O(1) `total` counting with page_size=1
  - inclusive same-day date windows and month/year boundaries
  - keyset cursor pagination beyond the 100-row cap (no gaps, no duplicates,
    deterministic tie-breaking when many visits share a start time)
  - malformed cursor rejection
  - staff-doctor KPI scoping and cross-tenant isolation of counts
  - database partial unique index behaviour for active vs cancelled slots
"""
import uuid
from datetime import date, time, timedelta

import pytest
from sqlalchemy.exc import IntegrityError

from app.core.security import create_access_token
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.staff import StaffMember

LIST_URL = "/api/v1/doctor/appointments"
TODAY = date(2026, 12, 19)


# ---------------------------------------------------------------------------
# Fixtures & helpers
# ---------------------------------------------------------------------------
def _make_owner(db, email: str) -> Doctor:
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name=f"Dr. {email.split('@')[0].title()}",
        auth_provider="email",
        is_active=True,
        onboarding_completed=True,
    )
    db.add(doctor)
    db.commit()
    db.refresh(doctor)
    return doctor


def _make_staff_doctor(db, owner: Doctor, name: str, can_login: bool = False) -> StaffMember:
    staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        full_name=name,
        role="Doctor",
        department="Clinical",
        status="active",
        can_login=can_login,
    )
    db.add(staff)
    db.commit()
    db.refresh(staff)
    return staff


def _add_appt(db, owner, *, staff, day=TODAY, start=time(10, 0), status="BOOKED", minutes=30):
    """Every appointment is attended by a staff practitioner (staff_id is NOT NULL, Issue #99)."""
    end_dt = min(
        timedelta(hours=start.hour, minutes=start.minute) + timedelta(minutes=minutes),
        timedelta(hours=23, minutes=59),
    )
    end = time(int(end_dt.total_seconds() // 3600), int(end_dt.total_seconds() % 3600 // 60))
    appt = Appointment(
        doctor_id=owner.id,
        staff_id=staff.id,
        patient_name=f"Patient {uuid.uuid4().hex[:6]}",
        patient_contact="+919800000000",
        date=day,
        start_time=start,
        end_time=end,
        status=status,
    )
    db.add(appt)
    return appt


def _owner_headers(owner: Doctor) -> dict:
    token = create_access_token(
        subject=str(owner.id),
        claims={"doctor_id": str(owner.id), "user_type": "doctor", "role": "Doctor"},
    )
    return {"Authorization": f"Bearer {token}"}


def _staff_headers(owner: Doctor, staff: StaffMember) -> dict:
    token = create_access_token(
        subject=str(staff.id),
        claims={
            "doctor_id": str(owner.id),
            "user_type": "staff",
            "role": staff.role,
            "staff_id": str(staff.id),
            "token_version": getattr(staff, "token_version", 1) or 1,
        },
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def clinic(db_session):
    owner = _make_owner(db_session, "overview.owner@clinic.test")
    staff_a = _make_staff_doctor(db_session, owner, "Dr. Asha")
    staff_b = _make_staff_doctor(db_session, owner, "Dr. Bilal")
    return owner, staff_a, staff_b


# ---------------------------------------------------------------------------
# Status filter validation
# ---------------------------------------------------------------------------
def test_status_filter_is_case_insensitive_and_trimmed(client, db_session, clinic):
    owner, staff_a, _ = clinic
    _add_appt(db_session, owner, staff=staff_a, start=time(9, 0))
    _add_appt(db_session, owner, staff=staff_a, start=time(9, 30), status="COMPLETED")
    db_session.commit()
    headers = _owner_headers(owner)

    for raw in ("BOOKED", "booked", "Booked", "  booked  "):
        res = client.get(LIST_URL, params={"status": raw, "page_size": 1}, headers=headers)
        assert res.status_code == 200, raw
        assert res.json()["total"] == 1, f"status={raw!r} must not silently zero the KPI"


@pytest.mark.parametrize("bad", ["PENDING", "BOOKED,COMPLETED", "1", "booked'--", "NO_SHOW"])
def test_unknown_status_filter_returns_400_instead_of_empty_list(client, clinic, bad):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"status": bad}, headers=_owner_headers(owner))
    assert res.status_code == 400
    assert "Invalid status filter" in res.json()["detail"]


def test_blank_status_filter_means_no_filter(client, db_session, clinic):
    owner, staff_a, _ = clinic
    _add_appt(db_session, owner, staff=staff_a, start=time(9, 0))
    _add_appt(db_session, owner, staff=staff_a, start=time(9, 30), status="CANCELLED")
    db_session.commit()
    res = client.get(LIST_URL, params={"status": "   ", "page_size": 1}, headers=_owner_headers(owner))
    assert res.status_code == 200
    assert res.json()["total"] == 2


# ---------------------------------------------------------------------------
# Pagination bounds & O(1) counting
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("page_size", [0, -1, 101, 10_000])
def test_page_size_out_of_bounds_is_rejected(client, clinic, page_size):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"page_size": page_size}, headers=_owner_headers(owner))
    assert res.status_code == 422


@pytest.mark.parametrize("page", [0, -5])
def test_page_below_one_is_rejected(client, clinic, page):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"page": page}, headers=_owner_headers(owner))
    assert res.status_code == 422


def test_kpi_count_with_page_size_one_matches_full_count(client, db_session, clinic):
    owner, staff_a, staff_b = clinic
    for i in range(12):
        _add_appt(db_session, owner, staff=staff_a if i % 2 else staff_b, start=time(8 + i // 2, 0))
    for i in range(3):
        _add_appt(db_session, owner, staff=staff_a, start=time(16, 0 + i * 15), minutes=15, status="CANCELLED")
    db_session.commit()
    headers = _owner_headers(owner)

    booked = client.get(LIST_URL, params={"status": "BOOKED", "page_size": 1}, headers=headers).json()
    assert booked["total"] == 12
    assert len(booked["items"]) == 1
    assert booked["has_more"] is True and booked["next_cursor"]

    everything = client.get(LIST_URL, params={"page_size": 1}, headers=headers).json()
    assert everything["total"] == 15, "unfiltered totals include cancelled visits"


def test_empty_clinic_returns_zero_totals_not_errors(client, clinic):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"status": "COMPLETED", "page_size": 1}, headers=_owner_headers(owner))
    assert res.status_code == 200
    body = res.json()
    assert body == {**body, "items": [], "total": 0, "has_more": False, "next_cursor": None}


# ---------------------------------------------------------------------------
# Date windows
# ---------------------------------------------------------------------------
def test_same_day_window_is_inclusive_and_excludes_neighbours(client, db_session, clinic):
    owner, staff_a, _ = clinic
    _add_appt(db_session, owner, staff=staff_a, day=TODAY - timedelta(days=1), start=time(23, 30))
    _add_appt(db_session, owner, staff=staff_a, day=TODAY, start=time(0, 0))
    _add_appt(db_session, owner, staff=staff_a, day=TODAY, start=time(23, 30))
    _add_appt(db_session, owner, staff=staff_a, day=TODAY + timedelta(days=1), start=time(0, 0))
    db_session.commit()

    res = client.get(
        LIST_URL,
        params={"from": TODAY.isoformat(), "to": TODAY.isoformat(), "page_size": 100},
        headers=_owner_headers(owner),
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 2
    assert {i["date"] for i in body["items"]} == {TODAY.isoformat()}


def test_weekly_window_across_year_boundary(client, db_session, clinic):
    owner, staff_a, _ = clinic
    ref = date(2027, 1, 2)
    week_start = ref - timedelta(days=6)  # 2026-12-27
    for offset in range(-1, 8):
        _add_appt(db_session, owner, staff=staff_a, day=week_start + timedelta(days=offset))
    db_session.commit()

    body = client.get(
        LIST_URL,
        params={"from": week_start.isoformat(), "to": ref.isoformat(), "page_size": 100},
        headers=_owner_headers(owner),
    ).json()
    assert body["total"] == 7
    dates = [i["date"] for i in body["items"]]
    assert dates == sorted(dates)
    assert dates[0] == "2026-12-27" and dates[-1] == "2027-01-02"


@pytest.mark.parametrize("bad", ["2026-02-30", "19-12-2026", "today", "2026-13-01"])
def test_malformed_dates_are_rejected(client, clinic, bad):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"from": bad}, headers=_owner_headers(owner))
    assert res.status_code == 422


def test_inverted_range_is_rejected(client, clinic):
    owner, _, _ = clinic
    res = client.get(
        LIST_URL,
        params={"from": TODAY.isoformat(), "to": (TODAY - timedelta(days=1)).isoformat()},
        headers=_owner_headers(owner),
    )
    assert res.status_code == 400


# ---------------------------------------------------------------------------
# Keyset cursor pagination (supports the Overview >100 visits/day fix)
# ---------------------------------------------------------------------------
def test_cursor_pagination_beyond_100_rows_has_no_gaps_or_duplicates(client, db_session):
    owner = _make_owner(db_session, "busy.owner@clinic.test")
    doctors = [_make_staff_doctor(db_session, owner, f"Dr. Busy {i}") for i in range(6)]
    # 6 doctors x 24 half-hour slots = 144 visits on one day; every start time is
    # shared by 6 rows, forcing the id tie-breaker in the keyset ordering.
    expected_ids = set()
    for slot in range(24):
        start = time(8 + slot // 2, 30 * (slot % 2))
        for doc in doctors:
            expected_ids.add(_add_appt(db_session, owner, staff=doc, start=start))
    db_session.commit()
    expected_ids = {str(a.id) for a in expected_ids}
    headers = _owner_headers(owner)

    seen, cursor, pages = [], None, 0
    while True:
        params = {"from": TODAY.isoformat(), "to": TODAY.isoformat(), "page_size": 100}
        if cursor:
            params["cursor"] = cursor
        body = client.get(LIST_URL, params=params, headers=headers).json()
        pages += 1
        assert body["total"] == 144
        seen.extend(i["id"] for i in body["items"])
        if not body["has_more"]:
            assert body["next_cursor"] is None
            break
        cursor = body["next_cursor"]
        assert pages < 5, "pagination must terminate"

    assert pages == 2
    assert len(seen) == len(set(seen)) == 144
    assert set(seen) == expected_ids


@pytest.mark.parametrize("cursor", ["not-a-cursor", "!!!", "e30", "a" * 500])
def test_malformed_cursor_returns_400(client, clinic, cursor):
    owner, _, _ = clinic
    res = client.get(LIST_URL, params={"cursor": cursor}, headers=_owner_headers(owner))
    assert res.status_code == 400


# ---------------------------------------------------------------------------
# Authorization scoping of dashboard counts
# ---------------------------------------------------------------------------
def test_staff_doctor_kpis_are_scoped_to_own_visits_even_if_staff_id_spoofed(client, db_session):
    owner = _make_owner(db_session, "scope.owner@clinic.test")
    me = _make_staff_doctor(db_session, owner, "Dr. Me", can_login=True)
    other = _make_staff_doctor(db_session, owner, "Dr. Other")
    for i in range(2):
        _add_appt(db_session, owner, staff=me, start=time(9 + i, 0))
    for i in range(5):
        _add_appt(db_session, owner, staff=other, start=time(9 + i, 0))
    _add_appt(db_session, owner, staff=other, start=time(15, 0), status="COMPLETED")
    _add_appt(db_session, owner, staff=me, start=time(16, 0), status="CANCELLED")
    db_session.commit()
    headers = _staff_headers(owner, me)

    own = client.get(LIST_URL, params={"status": "BOOKED", "page_size": 1}, headers=headers)
    assert own.status_code == 200
    assert own.json()["total"] == 2

    spoofed = client.get(
        LIST_URL,
        params={"status": "BOOKED", "page_size": 100, "staff_id": str(other.id)},
        headers=headers,
    )
    assert spoofed.status_code == 200
    body = spoofed.json()
    assert body["total"] == 2
    assert {i["staff_id"] for i in body["items"]} == {str(me.id)}


def test_owner_counts_never_include_another_tenants_appointments(client, db_session):
    owner_a = _make_owner(db_session, "tenant.a@clinic.test")
    owner_b = _make_owner(db_session, "tenant.b@clinic.test")
    staff_a = _make_staff_doctor(db_session, owner_a, "Dr. Local")
    staff_b = _make_staff_doctor(db_session, owner_b, "Dr. Foreign")
    _add_appt(db_session, owner_a, staff=staff_a, start=time(9, 0))
    for i in range(4):
        _add_appt(db_session, owner_b, staff=staff_b, start=time(10 + i, 0))
    db_session.commit()
    headers_a = _owner_headers(owner_a)

    body = client.get(LIST_URL, params={"page_size": 100}, headers=headers_a).json()
    assert body["total"] == 1

    probe = client.get(
        LIST_URL, params={"staff_id": str(staff_b.id), "page_size": 1}, headers=headers_a
    ).json()
    assert probe["total"] == 0 and probe["items"] == []


def test_unauthenticated_overview_queries_are_rejected(client):
    assert client.get(LIST_URL, params={"page_size": 1}).status_code == 401
    bad = client.get(LIST_URL, headers={"Authorization": "Bearer not.a.jwt"})
    assert bad.status_code == 401


# ---------------------------------------------------------------------------
# Database-level guarantees
# ---------------------------------------------------------------------------
def test_partial_unique_index_blocks_duplicate_active_slot_per_staff_doctor(db_session, clinic):
    owner, staff_a, staff_b = clinic
    _add_appt(db_session, owner, staff=staff_a, start=time(11, 0))
    db_session.commit()

    # Same slot for a different practitioner is allowed (multi-doctor capacity).
    _add_appt(db_session, owner, staff=staff_b, start=time(11, 0))
    db_session.commit()

    _add_appt(db_session, owner, staff=staff_a, start=time(11, 0))
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_cancelled_rows_do_not_occupy_the_slot(db_session, clinic):
    owner, staff_a, _ = clinic
    _add_appt(db_session, owner, staff=staff_a, start=time(12, 0), status="CANCELLED")
    _add_appt(db_session, owner, staff=staff_a, start=time(12, 0), status="CANCELLED")
    _add_appt(db_session, owner, staff=staff_a, start=time(12, 0), status="BOOKED")
    db_session.commit()

    active = (
        db_session.query(Appointment)
        .filter(Appointment.staff_id == staff_a.id, Appointment.status != "CANCELLED")
        .count()
    )
    assert active == 1
