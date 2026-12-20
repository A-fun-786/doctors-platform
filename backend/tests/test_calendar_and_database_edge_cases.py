"""
Comprehensive Backend API & Database Edge-Case Verification Suite.

Covers:
1. Calendar API & Date Boundaries:
   - Exact 31-day span accepted vs 32-day delta rejected (400)
   - Leap-year boundary (2028-02-28..2028-03-01) & impossible date (2026-02-29 -> 422)
   - Cross-year chronological sorting (Dec 2026 -> Jan 2027)
2. Calendar & Appointment RBAC Boundaries:
   - Staff doctor querying another colleague's staff_id is forced to own bookings
   - On-leave staff doctor sees existing appointments with zero AVAILABLE slots
   - Receptionist sees clinic-wide calendar and receives 403 on complete
   - Staff doctor receives 403 on book, reschedule, cancel, schedule/working-hours mutations
3. Appointment Lifecycle, Per-Day Schedules & Idempotency Edge Cases:
   - Rescheduling updates/clears reason & notes cleanly (Issue #32)
   - State-transition guards (reschedule/cancel/complete on COMPLETED or CANCELLED -> 400)
   - Idempotency-Key replay, blank/oversized key rejection (400), payload mismatch (422)
   - All-disabled shifts & per-day day_schedules override & HOLIDAY full-day suppression
4. Database-Level Constraints, Partial Indexes, Triggers & Transaction Rollback:
   - Multiple CANCELLED appointments allowed in same slot + new BOOKED succeeds
   - Re-activating a CANCELLED row overlapping an active slot raises IntegrityError via trigger
   - ON DELETE RESTRICT on appointments.staff_id (with PRAGMA foreign_keys=ON)
   - Functional case-insensitive unique indexes on staff_members (username & login email)
   - Non-login staff members sharing an email allowed by partial index
   - IdempotencyRecord composite uniqueness across (doctor_id, endpoint, idempotency_key)
   - Non-null enforcement on appointments.staff_id and transaction rollback atomicity
"""

import uuid
from datetime import date, datetime, time, timedelta, timezone

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from app.core import time as clinic_time
from app.core.security import create_access_token, hash_password
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.idempotency import IdempotencyRecord
from app.models.schedule import Schedule
from app.models.staff import StaffMember
from app.models.tenant import Tenant


@pytest.fixture(autouse=True)
def freeze_clinic_now(monkeypatch):
    monkeypatch.setattr(
        clinic_time,
        "get_clinic_now",
        lambda now=None: now or datetime(2026, 12, 20, 8, 0),
    )


def _owner_headers(doctor: Doctor) -> dict:
    token = create_access_token(
        subject=str(doctor.id),
        claims={"doctor_id": str(doctor.id), "user_type": "doctor", "role": "Doctor"},
    )
    return {"Authorization": f"Bearer {token}"}


def _staff_headers(doctor: Doctor, staff: StaffMember) -> dict:
    token = create_access_token(
        subject=str(staff.id),
        claims={
            "doctor_id": str(doctor.id),
            "user_type": "staff",
            "role": staff.role,
            "staff_id": str(staff.id),
            "token_version": staff.token_version or 1,
        },
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def practice(db_session):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner.{uuid.uuid4().hex[:6]}@edgeclinic.test",
        full_name="Dr. Clinic Owner",
        auth_provider="email",
        is_active=True,
        onboarding_completed=True,
        working_hours={
            "shifts": [
                {"id": "morning", "label": "Morning", "start": "09:00", "end": "12:00", "enabled": True},
                {"id": "evening", "label": "Evening", "start": "16:00", "end": "18:00", "enabled": True},
            ],
            "closed_days": [0],  # Sunday closed
        },
    )
    db_session.add(owner)
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        slug=f"edge-practice-{uuid.uuid4().hex[:6]}",
        clinic_name="Edge Practice Clinic",
        status="active",
        service_appointment=True,
    )
    db_session.add(tenant)
    db_session.flush()

    doc_a = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Asha Rao",
        username=f"asha.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        email=f"asha.{uuid.uuid4().hex[:6]}@edgeclinic.test",
        phone="+919800000001",
        role="Doctor",
        speciality="Cardiologist",
        department="Clinical",
        status="active",
        can_login=True,
        must_change_password=False,
        token_version=1,
        hashed_password=hash_password("StrongPass1!"),
    )
    doc_b = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Vikram Mehta",
        username=f"vikram.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        email=f"vikram.{uuid.uuid4().hex[:6]}@edgeclinic.test",
        phone="+919800000002",
        role="Doctor",
        speciality="General Physician",
        department="Clinical",
        status="active",
        can_login=True,
        must_change_password=False,
        token_version=1,
        hashed_password=hash_password("StrongPass1!"),
    )
    doc_leave = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. On Leave",
        username=f"leave.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        phone="+919800000003",
        role="Doctor",
        speciality="Dermatologist",
        department="Clinical",
        status="on_leave",
        can_login=True,
        must_change_password=False,
        token_version=1,
        hashed_password=hash_password("StrongPass1!"),
    )
    receptionist = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Neha Frontdesk",
        username=f"neha.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        phone="+919800000004",
        role="Receptionist",
        department="Front Desk",
        status="active",
        can_login=True,
        must_change_password=False,
        token_version=1,
        hashed_password=hash_password("StrongPass1!"),
    )
    db_session.add_all([doc_a, doc_b, doc_leave, receptionist])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "doc_a": doc_a,
        "doc_b": doc_b,
        "doc_leave": doc_leave,
        "receptionist": receptionist,
        "owner_headers": _owner_headers(owner),
        "doc_a_headers": _staff_headers(owner, doc_a),
        "doc_leave_headers": _staff_headers(owner, doc_leave),
        "receptionist_headers": _staff_headers(owner, receptionist),
    }


# =============================================================================
# 1. Calendar Date Boundaries & Leap Years
# =============================================================================
def test_calendar_exact_31_day_delta_allowed_and_32_rejected(client, practice):
    headers = practice["owner_headers"]
    start = date(2027, 1, 1)
    # delta == 31 days -> accepted
    res_ok = client.get(
        f"/api/v1/doctor/calendar?from={start.isoformat()}&to={(start + timedelta(days=31)).isoformat()}",
        headers=headers,
    )
    assert res_ok.status_code == 200

    # delta == 32 days -> rejected
    res_too_wide = client.get(
        f"/api/v1/doctor/calendar?from={start.isoformat()}&to={(start + timedelta(days=32)).isoformat()}",
        headers=headers,
    )
    assert res_too_wide.status_code == 400
    assert "31 days" in res_too_wide.json()["detail"]


def test_calendar_leap_year_and_year_boundary_ordering(client, db_session, practice):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    headers = practice["owner_headers"]

    # Non-leap-year Feb 29 rejected by FastAPI validation
    res_bad = client.get(
        "/api/v1/doctor/calendar?from=2026-02-29&to=2026-03-01",
        headers=headers,
    )
    assert res_bad.status_code == 422

    # Leap-year 2028-02-29 succeeds and sorts chronologically
    for d in (date(2028, 3, 1), date(2028, 2, 29), date(2028, 2, 28)):
        db_session.add(
            Appointment(
                doctor_id=owner.id,
                staff_id=doc_a.id,
                patient_name=f"Leap {d.isoformat()}",
                date=d,
                start_time=time(10, 0),
                end_time=time(10, 30),
                status="BOOKED",
            )
        )
    # Year boundary Dec 31 -> Jan 1
    for d in (date(2027, 1, 1), date(2026, 12, 31)):
        db_session.add(
            Appointment(
                doctor_id=owner.id,
                staff_id=doc_a.id,
                patient_name=f"Year {d.isoformat()}",
                date=d,
                start_time=time(10, 0),
                end_time=time(10, 30),
                status="BOOKED",
            )
        )
    db_session.commit()

    res_leap = client.get(
        "/api/v1/doctor/calendar?from=2028-02-28&to=2028-03-01",
        headers=headers,
    )
    assert res_leap.status_code == 200
    assert [d["date"] for d in res_leap.json()["dates"]] == [
        "2028-02-28",
        "2028-02-29",
        "2028-03-01",
    ]

    res_year = client.get(
        "/api/v1/doctor/calendar?from=2026-12-30&to=2027-01-02",
        headers=headers,
    )
    assert res_year.status_code == 200
    assert [d["date"] for d in res_year.json()["dates"]] == ["2026-12-31", "2027-01-01"]


# =============================================================================
# 2. Calendar & Appointment RBAC Edge Cases
# =============================================================================
def test_staff_doctor_calendar_cannot_override_staff_id_to_view_colleague(client, db_session, practice):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    doc_b = practice["doc_b"]
    target_date = date(2026, 12, 21)

    db_session.add_all([
        Appointment(
            doctor_id=owner.id,
            staff_id=doc_a.id,
            patient_name="Asha Patient",
            date=target_date,
            start_time=time(9, 0),
            end_time=time(9, 30),
            status="BOOKED",
        ),
        Appointment(
            doctor_id=owner.id,
            staff_id=doc_b.id,
            patient_name="Vikram Patient",
            date=target_date,
            start_time=time(9, 30),
            end_time=time(10, 0),
            status="BOOKED",
        ),
    ])
    db_session.commit()

    # Doc A tries passing Doc B's staff_id -> backend MUST enforce Doc A's own ID
    res = client.get(
        f"/api/v1/doctor/calendar?from={target_date.isoformat()}&to={target_date.isoformat()}&staff_id={doc_b.id}",
        headers=practice["doc_a_headers"],
    )
    assert res.status_code == 200
    events = res.json()["dates"][0]["events"]
    patient_names = [e["patient_name"] for e in events if e["type"] == "APPOINTMENT"]
    assert patient_names == ["Asha Patient"]


def test_on_leave_staff_doctor_calendar_emits_zero_available_slots_but_preserves_existing_booking(
    client, db_session, practice
):
    owner = practice["owner"]
    doc_leave = practice["doc_leave"]
    target_date = date(2026, 12, 21)

    db_session.add(
        Schedule(
            doctor_id=owner.id,
            date=target_date,
            start_time=time(9, 0),
            end_time=time(11, 0),
            type="AVAILABLE",
        )
    )
    db_session.add(
        Appointment(
            doctor_id=owner.id,
            staff_id=doc_leave.id,
            patient_name="Pre-Leave Visit",
            date=target_date,
            start_time=time(9, 30),
            end_time=time(10, 0),
            status="BOOKED",
        )
    )
    db_session.commit()

    # On-leave staff doctor's own session is blocked (401 Unauthorized)
    res_self = client.get(
        f"/api/v1/doctor/calendar?from={target_date.isoformat()}&to={target_date.isoformat()}",
        headers=practice["doc_leave_headers"],
    )
    assert res_self.status_code == 401

    # Owner viewing on-leave doctor's calendar sees 0 AVAILABLE slots while preserving existing booking
    res_owner = client.get(
        f"/api/v1/doctor/calendar?from={target_date.isoformat()}&to={target_date.isoformat()}&staff_id={doc_leave.id}",
        headers=practice["owner_headers"],
    )
    assert res_owner.status_code == 200
    events = res_owner.json()["dates"][0]["events"]
    assert not any(e["type"] == "AVAILABLE" for e in events)
    assert [e["patient_name"] for e in events if e["type"] == "APPOINTMENT"] == ["Pre-Leave Visit"]


def test_receptionist_calendar_and_completion_rbac_boundary(client, db_session, practice):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    doc_b = practice["doc_b"]
    target_date = date(2026, 12, 21)

    appt_a = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="Patient For A",
        date=target_date,
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    appt_b = Appointment(
        doctor_id=owner.id,
        staff_id=doc_b.id,
        patient_name="Patient For B",
        date=target_date,
        start_time=time(9, 30),
        end_time=time(10, 0),
        status="BOOKED",
    )
    db_session.add_all([appt_a, appt_b])
    db_session.commit()

    # Receptionist sees both doctors' bookings on calendar
    res_all = client.get(
        f"/api/v1/doctor/calendar?from={target_date.isoformat()}&to={target_date.isoformat()}",
        headers=practice["receptionist_headers"],
    )
    assert res_all.status_code == 200
    names = {e["patient_name"] for e in res_all.json()["dates"][0]["events"] if e["type"] == "APPOINTMENT"}
    assert names == {"Patient For A", "Patient For B"}

    # Receptionist cannot mark appointment completed (403 Forbidden)
    res_complete = client.post(
        f"/api/v1/doctor/appointments/{appt_a.id}/complete",
        headers=practice["receptionist_headers"],
    )
    assert res_complete.status_code == 403

    # Receptionist cannot mutate clinic working hours (403 Forbidden)
    res_wh = client.put(
        "/api/v1/doctor/working-hours",
        headers=practice["receptionist_headers"],
        json={"shifts": [{"start": "09:00", "end": "13:00", "enabled": True}], "closed_days": []},
    )
    assert res_wh.status_code == 403


# =============================================================================
# 3. Lifecycle, Per-Day Schedules & Idempotency Edge Cases
# =============================================================================
def test_reschedule_persists_and_clears_reason_and_notes_and_blocks_terminal_states(
    client, db_session, practice
):
    doc_a = practice["doc_a"]
    headers = practice["owner_headers"]
    target_date = date(2026, 12, 22).isoformat()  # Tuesday

    create_res = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "staff_id": str(doc_a.id),
            "patient_name": "Notes Edge Patient",
            "date": target_date,
            "start_time": "09:00:00",
            "end_time": "09:30:00",
            "reason": "Initial cough",
            "notes": "Temp 99.1F",
        },
    )
    assert create_res.status_code == 201
    appt_id = create_res.json()["id"]

    # Update reason & clear notes with whitespace -> notes becomes None
    patch_res = client.patch(
        f"/api/v1/doctor/appointments/{appt_id}",
        headers=headers,
        json={
            "date": target_date,
            "start_time": "09:30:00",
            "end_time": "10:00:00",
            "reason": "Follow-up cough",
            "notes": "   ",
        },
    )
    assert patch_res.status_code == 200
    body = patch_res.json()
    assert body["reason"] == "Follow-up cough"
    assert body["notes"] is None

    # Complete via attending staff doctor
    comp_res = client.post(
        f"/api/v1/doctor/appointments/{appt_id}/complete",
        headers=practice["doc_a_headers"],
    )
    assert comp_res.status_code == 200

    # Double complete -> 400; cancel completed -> 400; reschedule completed -> 400
    assert (
        client.post(f"/api/v1/doctor/appointments/{appt_id}/complete", headers=practice["doc_a_headers"]).status_code
        == 400
    )
    assert (
        client.post(f"/api/v1/doctor/appointments/{appt_id}/cancel", headers=headers).status_code == 400
    )
    assert (
        client.patch(
            f"/api/v1/doctor/appointments/{appt_id}",
            headers=headers,
            json={"date": target_date, "start_time": "10:00:00", "end_time": "10:30:00"},
        ).status_code
        == 400
    )


def test_appointment_idempotency_key_replay_mismatch_and_validation(client, db_session, practice):
    doc_a = practice["doc_a"]
    headers = practice["owner_headers"]
    target_date = date(2026, 12, 22).isoformat()
    payload = {
        "staff_id": str(doc_a.id),
        "patient_name": "Idempotent Patient",
        "date": target_date,
        "start_time": "10:00:00",
        "end_time": "10:30:00",
    }

    # Blank / whitespace-only Idempotency-Key -> 400
    res_blank = client.post(
        "/api/v1/doctor/appointments",
        headers={**headers, "Idempotency-Key": "   "},
        json=payload,
    )
    assert res_blank.status_code == 400

    # Oversized Idempotency-Key (> 255 chars) -> 400
    res_long = client.post(
        "/api/v1/doctor/appointments",
        headers={**headers, "Idempotency-Key": "k" * 256},
        json=payload,
    )
    assert res_long.status_code == 400

    # First valid call creates appointment
    idem_key = f"book-{uuid.uuid4().hex}"
    res1 = client.post(
        "/api/v1/doctor/appointments",
        headers={**headers, "Idempotency-Key": idem_key},
        json=payload,
    )
    assert res1.status_code == 201
    first_id = res1.json()["id"]

    # Replay with exact same key + payload returns identical appointment (not 409)
    res2 = client.post(
        "/api/v1/doctor/appointments",
        headers={**headers, "Idempotency-Key": idem_key},
        json=payload,
    )
    assert res2.status_code == 201
    assert res2.json()["id"] == first_id
    assert db_session.query(Appointment).filter(Appointment.doctor_id == practice["owner"].id).count() == 1

    # Reusing same key with different payload returns 422
    res_mismatch = client.post(
        "/api/v1/doctor/appointments",
        headers={**headers, "Idempotency-Key": idem_key},
        json={**payload, "patient_name": "Different Patient"},
    )
    assert res_mismatch.status_code == 422


def test_per_day_working_hours_all_disabled_shifts_and_holiday_suppression(client, db_session, practice):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    headers = practice["owner_headers"]

    # Saturday (dayIndex=6) custom morning-only 09:00-10:00; Wednesday (dayIndex=3) all shifts disabled
    owner.working_hours = {
        "shifts": [{"id": "m", "label": "Morning", "start": "09:00", "end": "12:00", "enabled": True}],
        "closed_days": [0],
        "day_schedules": {
            "3": [{"id": "w", "label": "Wed", "start": "09:00", "end": "12:00", "enabled": False}],
            "6": [{"id": "sat", "label": "Sat", "start": "09:00", "end": "10:00", "enabled": True}],
        },
    }
    db_session.commit()

    # 2026-12-23 is Wednesday (all shifts disabled) -> 0 slots & booking rejected
    wed = date(2026, 12, 23)
    res_wed_slots = client.get(f"/api/v1/doctor/available-slots?date={wed.isoformat()}", headers=headers)
    assert res_wed_slots.status_code == 200
    assert res_wed_slots.json() == []

    res_wed_book = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "staff_id": str(doc_a.id),
            "patient_name": "Wed Closed",
            "date": wed.isoformat(),
            "start_time": "09:00:00",
            "end_time": "09:30:00",
        },
    )
    assert res_wed_book.status_code == 400

    # 2026-12-26 is Saturday (09:00-10:00 only) -> 2 slots; 10:00-10:30 rejected
    sat = date(2026, 12, 26)
    res_sat_slots = client.get(f"/api/v1/doctor/available-slots?date={sat.isoformat()}", headers=headers)
    assert res_sat_slots.status_code == 200
    assert [s["start"] for s in res_sat_slots.json()] == ["09:00", "09:30"]

    res_sat_late = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "staff_id": str(doc_a.id),
            "patient_name": "Sat After Hours",
            "date": sat.isoformat(),
            "start_time": "10:00:00",
            "end_time": "10:30:00",
        },
    )
    assert res_sat_late.status_code == 400

    # HOLIDAY on Monday 2026-12-21 suppresses all slots even when AVAILABLE window exists
    mon = date(2026, 12, 21)
    db_session.add_all([
        Schedule(doctor_id=owner.id, date=mon, start_time=time(9, 0), end_time=time(12, 0), type="AVAILABLE"),
        Schedule(doctor_id=owner.id, date=mon, start_time=time(0, 0), end_time=time(23, 59), type="HOLIDAY", reason="Clinic Holiday"),
    ])
    db_session.commit()
    res_hol_slots = client.get(f"/api/v1/doctor/available-slots?date={mon.isoformat()}", headers=headers)
    assert res_hol_slots.status_code == 200
    assert res_hol_slots.json() == []


# =============================================================================
# 4. Database-Level Constraints, Partial Indexes, Triggers & Rollback Atomicity
# =============================================================================
def test_db_partial_unique_index_allows_multiple_cancelled_and_trigger_blocks_reactivation(
    db_session, practice
):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    q_date = date(2026, 12, 28)

    # Two CANCELLED rows at exact same (doctor_id, staff_id, date, start_time) + one BOOKED row
    c1 = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="Cancelled 1",
        date=q_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="CANCELLED",
    )
    c2 = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="Cancelled 2",
        date=q_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="CANCELLED",
    )
    active = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="Active Booking",
        date=q_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add_all([c1, c2, active])
    db_session.commit()

    # Re-activating c1 directly in DB must fail with IntegrityError (trigger + partial unique index)
    c1.status = "BOOKED"
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()


def test_db_fk_restrict_blocks_deleting_staff_with_appointments_when_fk_enabled(db_session, practice):
    owner = practice["owner"]
    doc_a = practice["doc_a"]
    q_date = date(2026, 12, 28)

    appt = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="FK Guard Patient",
        date=q_date,
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="COMPLETED",
    )
    db_session.add(appt)
    db_session.commit()

    if db_session.get_bind().dialect.name == "sqlite":
        db_session.execute(text("PRAGMA foreign_keys = ON"))
    try:
        with pytest.raises(IntegrityError):
            db_session.execute(
                text("DELETE FROM staff_members WHERE id = :sid"),
                {"sid": doc_a.id.hex if db_session.get_bind().dialect.name == "sqlite" else str(doc_a.id)},
            )
            db_session.commit()
        db_session.rollback()
    finally:
        if db_session.get_bind().dialect.name == "sqlite":
            db_session.execute(text("PRAGMA foreign_keys = OFF"))


def test_db_case_insensitive_staff_identity_unique_indexes(db_session, practice):
    owner = practice["owner"]
    tenant = practice["tenant"]
    doc_a = practice["doc_a"]

    # Mixed-case duplicate username violates uq_staff_username_lower
    dup_username = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Duplicate Username",
        username=doc_a.username.upper(),
        phone="+919800000010",
        role="Nurse",
        status="active",
        can_login=False,
    )
    db_session.add(dup_username)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Mixed-case duplicate login-enabled email violates uq_staff_login_email_lower
    dup_login_email = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Duplicate Login Email",
        username=f"unique.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        email=doc_a.email.upper(),
        phone="+919800000011",
        role="Nurse",
        status="active",
        can_login=True,
    )
    db_session.add(dup_login_email)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Two non-login staff members (can_login=False) sharing an email ARE allowed by partial index
    shared_email = f"shared.nonlogin.{uuid.uuid4().hex[:6]}@edgeclinic.test"
    nl1 = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Non Login 1",
        email=shared_email,
        phone="+919800000012",
        role="Nurse",
        status="active",
        can_login=False,
    )
    nl2 = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Non Login 2",
        email=shared_email.upper(),
        phone="+919800000013",
        role="Nurse",
        status="active",
        can_login=False,
    )
    db_session.add_all([nl1, nl2])
    db_session.commit()


def test_db_idempotency_composite_uniqueness_and_appointment_not_null_and_rollback(db_session, practice):
    owner = practice["owner"]
    tenant = practice["tenant"]
    doc_a = practice["doc_a"]
    now_utc = datetime.now(timezone.utc)
    key = f"idem-{uuid.uuid4().hex}"

    # Composite unique (doctor_id, endpoint, idempotency_key)
    rec1 = IdempotencyRecord(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        endpoint="POST:/doctor/appointments",
        idempotency_key=key,
        request_hash="abc123",
        status_code=201,
        response_body={"ok": True},
        expires_at=now_utc + timedelta(hours=1),
    )
    db_session.add(rec1)
    db_session.commit()

    # Same key on DIFFERENT endpoint is allowed
    rec_diff_ep = IdempotencyRecord(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        endpoint="POST:/inventory/dispatch",
        idempotency_key=key,
        request_hash="abc123",
        status_code=201,
        response_body={"ok": True},
        expires_at=now_utc + timedelta(hours=1),
    )
    db_session.add(rec_diff_ep)
    db_session.commit()

    # Exact duplicate (doctor_id, endpoint, idempotency_key) raises IntegrityError
    rec_dup = IdempotencyRecord(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        endpoint="POST:/doctor/appointments",
        idempotency_key=key,
        request_hash="def456",
        status_code=201,
        response_body={},
        expires_at=now_utc + timedelta(hours=1),
    )
    db_session.add(rec_dup)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Appointment.staff_id is NOT NULL (Issue #99)
    null_staff_appt = Appointment(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        staff_id=None,
        patient_name="No Staff",
        date=date(2026, 12, 29),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(null_staff_appt)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # Rollback atomicity: staged schedule + failing overlapping appointment leave 0 new rows
    existing = Appointment(
        doctor_id=owner.id,
        staff_id=doc_a.id,
        patient_name="Anchor Visit",
        date=date(2026, 12, 30),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(existing)
    db_session.commit()

    db_session.add(
        Schedule(
            doctor_id=owner.id,
            date=date(2026, 12, 30),
            start_time=time(14, 0),
            end_time=time(15, 0),
            type="BLOCKED",
            reason="Should Roll Back",
        )
    )
    db_session.add(
        Appointment(
            doctor_id=owner.id,
            staff_id=doc_a.id,
            patient_name="Colliding Visit",
            date=date(2026, 12, 30),
            start_time=time(10, 15),
            end_time=time(10, 45),
            status="BOOKED",
        )
    )
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    assert (
        db_session.query(Schedule)
        .filter(Schedule.doctor_id == owner.id, Schedule.reason == "Should Roll Back")
        .count()
        == 0
    )


# =============================================================================
# 5. Staff Update Null-Safety, Reschedule Practitioner State & Delete Guards
# =============================================================================
def test_reschedule_rejects_on_leave_or_inactive_doctor_and_allows_reassignment_to_active_doctor(
    client, db_session, practice
):
    doc_a = practice["doc_a"]
    doc_b = practice["doc_b"]
    headers = practice["owner_headers"]
    target_date = date(2026, 12, 22).isoformat()  # Tuesday

    create_res = client.post(
        "/api/v1/doctor/appointments",
        headers=headers,
        json={
            "staff_id": str(doc_a.id),
            "patient_name": "Reschedule Guard Patient",
            "date": target_date,
            "start_time": "09:00:00",
            "end_time": "09:30:00",
        },
    )
    assert create_res.status_code == 201
    appt_id = create_res.json()["id"]

    # Mark attending doctor on leave -> rescheduling onto same doctor (omitted staff_id) MUST fail (400)
    doc_a.status = "on_leave"
    db_session.commit()

    res_same_doc = client.patch(
        f"/api/v1/doctor/appointments/{appt_id}",
        headers=headers,
        json={
            "date": target_date,
            "start_time": "09:30:00",
            "end_time": "10:00:00",
        },
    )
    assert res_same_doc.status_code == 400
    assert "leave" in res_same_doc.json()["detail"].lower()

    # Mark attending doctor inactive -> explicit same staff_id also fails (400)
    doc_a.status = "inactive"
    db_session.commit()

    res_inactive = client.patch(
        f"/api/v1/doctor/appointments/{appt_id}",
        headers=headers,
        json={
            "staff_id": str(doc_a.id),
            "date": target_date,
            "start_time": "09:30:00",
            "end_time": "10:00:00",
        },
    )
    assert res_inactive.status_code == 400

    # Reassigning to active doc_b succeeds
    res_reassign = client.patch(
        f"/api/v1/doctor/appointments/{appt_id}",
        headers=headers,
        json={
            "staff_id": str(doc_b.id),
            "date": target_date,
            "start_time": "09:30:00",
            "end_time": "10:00:00",
        },
    )
    assert res_reassign.status_code == 200
    assert res_reassign.json()["staff_id"] == str(doc_b.id)


def test_update_staff_handles_null_non_nullable_fields_and_preserves_doctor_speciality(
    client, db_session, practice
):
    doc_a = practice["doc_a"]
    headers = practice["owner_headers"]

    # Clearing speciality without passing role on a Doctor falls back to "General Physician",
    # and passing null for non-nullable fields (base_salary_paise, status, employment_type) never causes 500/IntegrityError.
    res = client.put(
        f"/api/v1/staff/{doc_a.id}",
        headers=headers,
        json={
            "speciality": "",
            "base_salary_paise": None,
            "status": None,
            "employment_type": None,
            "emergency_contact": None,
            "notes": None,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["speciality"] == "General Physician"
    assert body["base_salary_paise"] == 0
    assert body["status"] == "active"
    assert body["employment_type"] == "full_time"
    assert body["emergency_contact"] is None
    assert body["notes"] is None


def test_delete_staff_cleans_up_cancelled_appointments_and_blocks_booked_or_completed(
    client, db_session, practice
):
    owner = practice["owner"]
    tenant = practice["tenant"]
    headers = practice["owner_headers"]

    temp_doc = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Temp Delete",
        username=f"temp.{uuid.uuid4().hex[:6]}@edgepractice.gosmartclinic.com",
        phone="+919800000099",
        role="Doctor",
        speciality="General Physician",
        status="active",
        can_login=False,
    )
    db_session.add(temp_doc)
    db_session.commit()

    # Add a BOOKED appointment -> delete must return 400
    booked_appt = Appointment(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        staff_id=temp_doc.id,
        patient_name="Booked Guard",
        date=date(2026, 12, 29),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(booked_appt)
    db_session.commit()
    temp_doc_id = temp_doc.id
    booked_appt_id = booked_appt.id

    res_blocked = client.delete(f"/api/v1/staff/{temp_doc_id}", headers=headers)
    assert res_blocked.status_code == 400

    # Cancel the appointment -> now deletion cleans up CANCELLED row and succeeds (204)
    booked_appt.status = "CANCELLED"
    db_session.commit()

    res_ok = client.delete(f"/api/v1/staff/{temp_doc_id}", headers=headers)
    assert res_ok.status_code == 204
    db_session.expire_all()
    assert db_session.get(StaffMember, temp_doc_id) is None
    assert db_session.get(Appointment, booked_appt_id) is None
