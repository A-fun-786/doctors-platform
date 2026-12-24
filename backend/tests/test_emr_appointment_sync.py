"""Integration tests for Appointment <-> EMR lifecycle sync and calendar enrichment."""

from datetime import date, datetime, time, timedelta
from decimal import Decimal
import uuid

from sqlalchemy import event

from app.core import time as clinic_time
from app.core.security import create_access_token, hash_password
from app.models import (
    Appointment,
    AuditEvent,
    Doctor,
    EmrAttachment,
    EmrEncounter,
    EmrEncounterAmendment,
    EmrPrescription,
    EmrPrescriptionItem,
    EmrVitals,
    Patient,
    Schedule,
    StaffMember,
    Tenant,
)
from app.services import appointment_service


def _headers_for_doctor(doctor: Doctor, tenant: Tenant) -> dict[str, str]:
    token = create_access_token(
        subject=str(doctor.id),
        token_version=doctor.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
    )
    return {"Authorization": f"Bearer {token}"}


def _headers_for_staff(staff: StaffMember, tenant: Tenant) -> dict[str, str]:
    token = create_access_token(
        subject=str(staff.id),
        token_version=staff.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(staff.doctor_id)},
    )
    return {"Authorization": f"Bearer {token}"}


def _seed_clinic(db_session, slug: str):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        qualification="MBBS, MD",
        registration_number=f"NMC-{slug}",
        is_active=True,
        email_verified=True,
        onboarding_completed=True,
    )
    db_session.add(owner)
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        slug=slug,
        clinic_name=f"Clinic {slug}",
        status="active",
        timezone="Asia/Kolkata",
        vitals_temp_unit="F",
    )
    db_session.add(tenant)
    db_session.flush()

    doc_a = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff A",
        role="Junior Doctor",
        speciality="General Physician",
        qualification="MBBS",
        registration_number=f"SMC-{slug}-A",
        can_login=True,
        status="active",
        username=f"doca@{slug}.gosmartclinic.com",
    )
    doc_b = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff B",
        role="Doctor",
        speciality="Pediatrician",
        qualification="MBBS, DCH",
        registration_number=f"SMC-{slug}-B",
        can_login=True,
        status="active",
        username=f"docb@{slug}.gosmartclinic.com",
    )
    receptionist = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Maya Reception",
        role="Receptionist",
        can_login=True,
        status="active",
        username=f"maya@{slug}.gosmartclinic.com",
    )
    patient = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code="PT-1001",
        full_name="Rohan Mehta",
        phone="9876512345",
        gender="Male",
        age_years=32,
        is_active=True,
    )
    db_session.add_all([doc_a, doc_b, receptionist, patient])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "doc_a": doc_a,
        "doc_b": doc_b,
        "receptionist": receptionist,
        "patient": patient,
        "owner_headers": _headers_for_doctor(owner, tenant),
        "reception_headers": _headers_for_staff(receptionist, tenant),
    }


def test_cancel_appointment_auto_voids_empty_draft_even_with_vitals_and_attachments(
    client, db_session, monkeypatch
):
    clinic = _seed_clinic(db_session, "sync-cancel-empty")
    visit_date = date(2026, 12, 26)
    monkeypatch.setattr(
        clinic_time,
        "get_clinic_now",
        lambda now=None: now or datetime(2026, 12, 25, 9, 0),
    )

    appt = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.flush()

    encounter = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="DRAFT",
        chief_complaint="   ",
    )
    db_session.add(encounter)
    db_session.flush()

    # Vitals, attachment, and an empty prescription header (0 items) do NOT block cancel
    vitals = EmrVitals(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        encounter_id=encounter.id,
        patient_id=clinic["patient"].id,
        bp_systolic=120,
        bp_diastolic=80,
        temperature_c=Decimal("36.8"),
    )
    attachment = EmrAttachment(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        encounter_id=encounter.id,
        patient_id=clinic["patient"].id,
        uploaded_by_id=clinic["receptionist"].id,
        category="LAB_REPORT",
        title="CBC Report",
        original_filename="cbc.pdf",
        mime_type="application/pdf",
        file_size_bytes=1024,
        storage_key=f"emr/{clinic['tenant'].id}/{encounter.id}/cbc.pdf",
    )
    empty_rx = EmrPrescription(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        encounter_id=encounter.id,
        patient_id=clinic["patient"].id,
    )
    db_session.add_all([vitals, attachment, empty_rx])
    db_session.commit()

    resp = client.post(
        f"/api/v1/doctor/appointments/{appt.id}/cancel",
        headers=clinic["reception_headers"],
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "CANCELLED"
    assert body["emr_encounter_id"] is None
    assert body["emr_encounter_status"] is None

    db_session.expire_all()
    refreshed_enc = db_session.query(EmrEncounter).filter(EmrEncounter.id == encounter.id).one()
    assert refreshed_enc.status == "VOIDED"
    assert refreshed_enc.void_reason == "Appointment cancelled"
    assert refreshed_enc.voided_by_id == clinic["receptionist"].id
    assert refreshed_enc.voided_at is not None

    amendments = (
        db_session.query(EmrEncounterAmendment)
        .filter(EmrEncounterAmendment.encounter_id == encounter.id)
        .all()
    )
    assert len(amendments) == 1
    assert amendments[0].action == "VOID"
    assert amendments[0].reason == "Appointment cancelled"

    audit = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == clinic["tenant"].id,
            AuditEvent.action == "EMR_VOIDED",
        )
        .one()
    )
    assert audit.actor_type == "staff"
    assert audit.actor_id == clinic["receptionist"].id
    assert audit.metadata_json["encounter_id"] == str(encounter.id)
    assert audit.metadata_json["appointment_id"] == str(appt.id)


def test_cancel_appointment_blocks_with_409_when_draft_has_notes_or_rx_items(
    client, db_session
):
    clinic = _seed_clinic(db_session, "sync-cancel-block")
    visit_date = date(2026, 12, 27)

    # 1. Appointment with clinical notes on DRAFT
    appt_notes = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    # 2. Appointment with Rx item (and no notes) on DRAFT
    appt_rx = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="BOOKED",
    )
    # 3. Appointment with follow_up_date-only DRAFT
    appt_followup = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(11, 30),
        end_time=time(12, 0),
        status="BOOKED",
    )
    # 4. Appointments with LOCKED and AMENDED encounters
    appt_locked = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(12, 0),
        end_time=time(12, 30),
        status="BOOKED",
    )
    appt_amended = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(12, 30),
        end_time=time(13, 0),
        status="BOOKED",
    )
    # 5. Appointment with no encounter (verifies backward-compatible service signature)
    appt_plain = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=visit_date,
        start_time=time(13, 0),
        end_time=time(13, 30),
        status="BOOKED",
    )
    db_session.add_all([appt_notes, appt_rx, appt_followup, appt_locked, appt_amended, appt_plain])
    db_session.flush()

    enc_notes = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_notes.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="DRAFT",
        chief_complaint="Fever for 2 days",
    )
    enc_rx = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_rx.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="DRAFT",
    )
    enc_followup = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_followup.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="DRAFT",
        follow_up_date=visit_date + timedelta(days=5),
    )
    enc_locked = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_locked.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="LOCKED",
    )
    enc_amended = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_amended.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=visit_date,
        status="AMENDED",
    )
    db_session.add_all([enc_notes, enc_rx, enc_followup, enc_locked, enc_amended])
    db_session.flush()

    rx = EmrPrescription(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        encounter_id=enc_rx.id,
        patient_id=clinic["patient"].id,
    )
    db_session.add(rx)
    db_session.flush()
    db_session.add(
        EmrPrescriptionItem(
            id=uuid.uuid4(),
            tenant_id=clinic["tenant"].id,
            prescription_id=rx.id,
            medicine_name="Paracetamol 500mg",
            sort_order=0,
        )
    )
    db_session.commit()

    resp_notes = client.post(
        f"/api/v1/doctor/appointments/{appt_notes.id}/cancel",
        headers=clinic["owner_headers"],
    )
    assert resp_notes.status_code == 409

    resp_rx = client.post(
        f"/api/v1/doctor/appointments/{appt_rx.id}/cancel",
        headers=clinic["reception_headers"],
    )
    assert resp_rx.status_code == 409

    resp_followup = client.post(
        f"/api/v1/doctor/appointments/{appt_followup.id}/cancel",
        headers=clinic["owner_headers"],
    )
    assert resp_followup.status_code == 409

    resp_locked = client.post(
        f"/api/v1/doctor/appointments/{appt_locked.id}/cancel",
        headers=clinic["owner_headers"],
    )
    assert resp_locked.status_code == 409

    resp_amended = client.post(
        f"/api/v1/doctor/appointments/{appt_amended.id}/cancel",
        headers=clinic["owner_headers"],
    )
    assert resp_amended.status_code == 409

    db_session.expire_all()
    assert db_session.query(Appointment).filter(Appointment.id == appt_notes.id).one().status == "BOOKED"
    assert db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_notes.id).one().status == "DRAFT"
    assert db_session.query(Appointment).filter(Appointment.id == appt_rx.id).one().status == "BOOKED"
    assert db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_rx.id).one().status == "DRAFT"
    assert db_session.query(Appointment).filter(Appointment.id == appt_followup.id).one().status == "BOOKED"
    assert db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_followup.id).one().status == "DRAFT"
    assert db_session.query(Appointment).filter(Appointment.id == appt_locked.id).one().status == "BOOKED"
    assert db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_locked.id).one().status == "LOCKED"
    assert db_session.query(Appointment).filter(Appointment.id == appt_amended.id).one().status == "BOOKED"
    assert db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_amended.id).one().status == "AMENDED"

    # Backward-compatible 3-arg service call still works
    cancelled_plain = appointment_service.cancel_appointment(
        clinic["owner"].id, appt_plain.id, db_session
    )
    assert cancelled_plain.status == "CANCELLED"


def test_reschedule_appointment_syncs_draft_visit_date_and_staff_without_touching_voided(
    client, db_session, monkeypatch
):
    clinic = _seed_clinic(db_session, "sync-reschedule")
    monkeypatch.setattr(
        clinic_time,
        "get_clinic_now",
        lambda now=None: now or datetime(2026, 12, 24, 8, 0),
    )

    orig_date = date(2026, 12, 26)
    new_date = date(2026, 12, 28)
    db_session.add_all(
        [
            Schedule(
                doctor_id=clinic["owner"].id,
                date=orig_date,
                start_time=time(9, 0),
                end_time=time(13, 0),
                type="AVAILABLE",
            ),
            Schedule(
                doctor_id=clinic["owner"].id,
                date=new_date,
                start_time=time(9, 0),
                end_time=time(13, 0),
                type="AVAILABLE",
            ),
        ]
    )

    appt_draft = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=orig_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    appt_voided = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=orig_date,
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="BOOKED",
    )
    db_session.add_all([appt_draft, appt_voided])
    db_session.flush()

    enc_draft = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_draft.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=orig_date,
        status="DRAFT",
    )
    enc_voided = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_voided.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=orig_date,
        status="VOIDED",
        void_reason="Old voided draft",
    )
    db_session.add_all([enc_draft, enc_voided])
    db_session.commit()

    resp = client.patch(
        f"/api/v1/doctor/appointments/{appt_draft.id}",
        json={
            "date": new_date.isoformat(),
            "start_time": "10:30:00",
            "end_time": "11:00:00",
            "staff_id": str(clinic["doc_b"].id),
        },
        headers=clinic["owner_headers"],
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["date"] == new_date.isoformat()
    assert body["staff_id"] == str(clinic["doc_b"].id)
    assert body["emr_encounter_id"] == str(enc_draft.id)
    assert body["emr_encounter_status"] == "DRAFT"

    # Reschedule appointment with VOIDED encounter — must not mutate VOIDED encounter
    resp_voided = client.patch(
        f"/api/v1/doctor/appointments/{appt_voided.id}",
        json={
            "date": new_date.isoformat(),
            "start_time": "11:30:00",
            "end_time": "12:00:00",
            "staff_id": str(clinic["doc_b"].id),
        },
        headers=clinic["owner_headers"],
    )
    assert resp_voided.status_code == 200
    assert resp_voided.json()["emr_encounter_id"] is None
    assert resp_voided.json()["emr_encounter_status"] is None

    db_session.expire_all()
    refreshed_draft = db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_draft.id).one()
    assert refreshed_draft.visit_date == new_date
    assert refreshed_draft.attending_staff_id == clinic["doc_b"].id

    refreshed_voided = db_session.query(EmrEncounter).filter(EmrEncounter.id == enc_voided.id).one()
    assert refreshed_voided.status == "VOIDED"
    assert refreshed_voided.visit_date == orig_date
    assert refreshed_voided.attending_staff_id == clinic["doc_a"].id


def test_calendar_and_appointment_endpoints_include_non_voided_emr_summary_in_o1_queries(
    client, db_session, monkeypatch
):
    clinic = _seed_clinic(db_session, "sync-calendar-enrich")
    q_date = date(2026, 12, 26)
    monkeypatch.setattr(
        clinic_time,
        "get_clinic_now",
        lambda now=None: now or datetime(2026, 12, 24, 8, 0),
    )

    db_session.add(
        Schedule(
            doctor_id=clinic["owner"].id,
            date=q_date,
            start_time=time(9, 0),
            end_time=time(13, 0),
            type="AVAILABLE",
        )
    )

    appt_draft = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name="Draft Patient",
        date=q_date,
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    appt_voided = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name="Voided Patient",
        date=q_date,
        start_time=time(9, 30),
        end_time=time(10, 0),
        status="BOOKED",
    )
    appt_none = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name="Plain Patient",
        date=q_date,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    appt_locked = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name="Locked Patient",
        date=q_date,
        start_time=time(10, 30),
        end_time=time(11, 0),
        status="COMPLETED",
    )
    db_session.add_all([appt_draft, appt_voided, appt_none, appt_locked])
    db_session.flush()

    enc_draft = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_draft.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=q_date,
        status="DRAFT",
    )
    enc_voided = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_voided.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=q_date,
        status="VOIDED",
    )
    enc_locked = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt_locked.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=q_date,
        status="LOCKED",
    )
    db_session.add_all([enc_draft, enc_voided, enc_locked])
    db_session.commit()

    query_count = 0
    engine = db_session.get_bind()

    def _count_queries(_conn, _cursor, _stmt, _params, _ctx, _executemany):
        nonlocal query_count
        query_count += 1

    event.listen(engine, "before_cursor_execute", _count_queries)
    try:
        cal_resp = client.get(
            f"/api/v1/doctor/calendar?from={q_date.isoformat()}&to={q_date.isoformat()}",
            headers=clinic["owner_headers"],
        )
    finally:
        event.remove(engine, "before_cursor_execute", _count_queries)

    assert cal_resp.status_code == 200
    assert query_count <= 9, f"Expected O(1) bounded calendar queries, got {query_count}"
    events = cal_resp.json()["dates"][0]["events"]
    appt_events = {ev["appointment_id"]: ev for ev in events if ev["type"] == "APPOINTMENT"}

    assert appt_events[str(appt_draft.id)]["emr_encounter_id"] == str(enc_draft.id)
    assert appt_events[str(appt_draft.id)]["emr_encounter_status"] == "DRAFT"

    assert appt_events[str(appt_locked.id)]["emr_encounter_id"] == str(enc_locked.id)
    assert appt_events[str(appt_locked.id)]["emr_encounter_status"] == "LOCKED"

    assert "emr_encounter_id" not in appt_events[str(appt_voided.id)]
    assert "emr_encounter_status" not in appt_events[str(appt_voided.id)]

    assert "emr_encounter_id" not in appt_events[str(appt_none.id)]
    assert "emr_encounter_status" not in appt_events[str(appt_none.id)]

    # Single appointment detail endpoints
    get_draft = client.get(
        f"/api/v1/doctor/appointments/{appt_draft.id}",
        headers=clinic["owner_headers"],
    )
    assert get_draft.status_code == 200
    assert get_draft.json()["emr_encounter_id"] == str(enc_draft.id)
    assert get_draft.json()["emr_encounter_status"] == "DRAFT"

    get_voided = client.get(
        f"/api/v1/doctor/appointments/{appt_voided.id}",
        headers=clinic["owner_headers"],
    )
    assert get_voided.status_code == 200
    assert get_voided.json()["emr_encounter_id"] is None
    assert get_voided.json()["emr_encounter_status"] is None

    get_none = client.get(
        f"/api/v1/doctor/appointments/{appt_none.id}",
        headers=clinic["owner_headers"],
    )
    assert get_none.status_code == 200
    assert get_none.json()["emr_encounter_id"] is None
    assert get_none.json()["emr_encounter_status"] is None

    # List endpoint also returns encounter summaries
    list_resp = client.get(
        f"/api/v1/doctor/appointments?from={q_date.isoformat()}&to={q_date.isoformat()}",
        headers=clinic["owner_headers"],
    )
    assert list_resp.status_code == 200
    by_id = {item["id"]: item for item in list_resp.json()["items"]}
    assert by_id[str(appt_draft.id)]["emr_encounter_id"] == str(enc_draft.id)
    assert by_id[str(appt_draft.id)]["emr_encounter_status"] == "DRAFT"
    assert by_id[str(appt_voided.id)]["emr_encounter_id"] is None


def test_get_doctor_calendar_direct_call_sets_tenant_context(db_session, monkeypatch):
    from app.services import calendar_service

    clinic = _seed_clinic(db_session, "sync-cal-rls")
    q_date = date(2026, 12, 30)
    appt = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["doc_a"].id,
        patient_id=clinic["patient"].id,
        patient_name=clinic["patient"].full_name,
        date=q_date,
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.flush()
    enc = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient"].id,
        appointment_id=appt.id,
        attending_staff_id=clinic["doc_a"].id,
        visit_type="APPOINTMENT",
        visit_date=q_date,
        status="DRAFT",
    )
    db_session.add(enc)
    db_session.commit()

    recorded_tenants = []
    orig_set_ctx = calendar_service.set_db_tenant_context

    def _spy_set_ctx(db, tenant_id):
        recorded_tenants.append(tenant_id)
        return orig_set_ctx(db, tenant_id)

    monkeypatch.setattr(calendar_service, "set_db_tenant_context", _spy_set_ctx)
    cal = calendar_service.get_doctor_calendar(
        doctor_id=clinic["owner"].id,
        from_date=q_date,
        to_date=q_date,
        db=db_session,
        doctor=clinic["owner"],
    )
    assert clinic["tenant"].id in recorded_tenants
    events = cal["dates"][0]["events"]
    appt_ev = next(ev for ev in events if ev["type"] == "APPOINTMENT")
    assert appt_ev["emr_encounter_id"] == str(enc.id)
    assert appt_ev["emr_encounter_status"] == "DRAFT"
