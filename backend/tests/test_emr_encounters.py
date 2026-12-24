"""Unit and integration tests for EMR encounter creation, vitals, notes, lock, amend, and void."""

from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import uuid

from sqlalchemy import event

from app.core.emr_access import get_clinic_today
from app.core.security import create_access_token, hash_password
from app.models import (
    Appointment,
    AuditEvent,
    Doctor,
    EmrAttachment,
    EmrEncounter,
    EmrEncounterAmendment,
    Patient,
    StaffMember,
    Tenant,
)
from app.services.emr_encounters_service import (
    compute_bmi,
    compute_vitals_abnormal_flags,
)


def _seed_clinic(db_session, slug: str, tz: str = "Asia/Kolkata"):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        qualification="MBBS, MD",
        registration_number="NMC-10001",
        is_active=True,
        email_verified=True,
        onboarding_completed=True,
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        slug=slug,
        clinic_name=f"Clinic {slug}",
        status="active",
        timezone=tz,
        vitals_temp_unit="F",
    )
    db_session.add(tenant)
    db_session.flush()

    staff_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        tenant_id=tenant.id,
        full_name="Dr. Arjun",
        role="Junior Doctor",
        speciality="General Physician",
        qualification="MBBS",
        registration_number="SMC-20002",
        can_login=True,
        status="active",
        username=f"arjun@{slug}.gosmartclinic.com",
        hashed_password=hash_password("StrongPass@123"),
    )
    inactive_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        tenant_id=tenant.id,
        full_name="Dr. Inactive",
        role="Doctor",
        speciality="General Physician",
        can_login=True,
        status="inactive",
        username=f"inactive@{slug}.gosmartclinic.com",
    )
    nurse = StaffMember(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        tenant_id=tenant.id,
        full_name="Nurse Meera",
        role="Nurse",
        can_login=True,
        status="active",
        username=f"meera@{slug}.gosmartclinic.com",
        hashed_password=hash_password("StrongPass@123"),
    )
    patient = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=doctor.id,
        patient_code="PT-0001",
        full_name="Asha Verma",
        phone="9876500001",
        gender="Female",
        age_years=34,
        blood_group="O+",
        allergies_status="RECORDED",
        allergies=["Penicillin"],
        chronic_conditions=["Asthma"],
        medical_history_notes="Mild childhood asthma.",
        is_active=True,
    )
    inactive_patient = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=doctor.id,
        patient_code="PT-0002",
        full_name="Duplicate Patient",
        phone="9876500002",
        is_active=False,
    )
    db_session.add_all([staff_doc, inactive_doc, nurse, patient, inactive_patient])
    db_session.commit()

    owner_token = create_access_token(
        subject=str(doctor.id),
        token_version=doctor.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
    )
    staff_doc_token = create_access_token(
        subject=str(staff_doc.id),
        token_version=staff_doc.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(doctor.id)},
    )
    nurse_token = create_access_token(
        subject=str(nurse.id),
        token_version=nurse.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(doctor.id)},
    )
    return {
        "doctor": doctor,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "inactive_doc": inactive_doc,
        "nurse": nurse,
        "patient": patient,
        "inactive_patient": inactive_patient,
        "owner_headers": {"Authorization": f"Bearer {owner_token}"},
        "staff_doc_headers": {"Authorization": f"Bearer {staff_doc_token}"},
        "nurse_headers": {"Authorization": f"Bearer {nurse_token}"},
    }


def test_unit_vitals_bmi_and_abnormal_flag_thresholds():
    assert compute_bmi(Decimal("70"), Decimal("175")) == Decimal("22.86")
    assert compute_bmi(None, Decimal("175")) is None
    assert compute_bmi(Decimal("70"), Decimal("0")) is None

    # Fever boundary: 37.9°C vs 38.0°C
    assert compute_vitals_abnormal_flags(temperature_c=Decimal("37.9")).fever is False
    assert compute_vitals_abnormal_flags(temperature_c=Decimal("38.0")).fever is True

    # BP high boundary: 139/89 vs 140/90
    assert compute_vitals_abnormal_flags(bp_systolic=139, bp_diastolic=89).bp_high is False
    assert compute_vitals_abnormal_flags(bp_systolic=140, bp_diastolic=90).bp_high is True
    assert compute_vitals_abnormal_flags(bp_systolic=140, bp_diastolic=80).bp_high is True
    assert compute_vitals_abnormal_flags(bp_systolic=120, bp_diastolic=90).bp_high is True

    # BP low boundary: 89/60, 90/59 vs 90/60
    assert compute_vitals_abnormal_flags(bp_systolic=89, bp_diastolic=60).bp_low is True
    assert compute_vitals_abnormal_flags(bp_systolic=90, bp_diastolic=59).bp_low is True
    assert compute_vitals_abnormal_flags(bp_systolic=90, bp_diastolic=60).bp_low is False

    # SpO2 boundary: 94 vs 95
    assert compute_vitals_abnormal_flags(spo2_pct=94).low_spo2 is True
    assert compute_vitals_abnormal_flags(spo2_pct=95).low_spo2 is False

    # Pulse boundaries: 49, 50, 110, 111
    assert compute_vitals_abnormal_flags(pulse_bpm=49).pulse_abnormal is True
    assert compute_vitals_abnormal_flags(pulse_bpm=50).pulse_abnormal is False
    assert compute_vitals_abnormal_flags(pulse_bpm=110).pulse_abnormal is False
    assert compute_vitals_abnormal_flags(pulse_bpm=111).pulse_abnormal is True


def test_create_appointment_and_walk_in_encounters_idempotency_and_validation(client, db_session):
    clinic = _seed_clinic(db_session, "alpha")
    today = get_clinic_today(clinic["tenant"])

    # Unlinked BOOKED appointment with free-text weight/height hints
    appt_unlinked = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["doctor"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=None,
        patient_name="Asha Verma",
        patient_weight="70 kg",
        patient_height="5 ft 8 in",
        date=today,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    appt_cancelled = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["doctor"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=clinic["patient"].id,
        patient_name="Asha Verma",
        date=today,
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="CANCELLED",
    )
    db_session.add_all([appt_unlinked, appt_cancelled])
    db_session.commit()

    # Unlinked appointment requires patient_id
    res_missing_patient = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt_unlinked.id)},
        headers=clinic["owner_headers"],
    )
    assert res_missing_patient.status_code == 400

    # Linking inactive patient is rejected
    res_inactive_patient = client.post(
        "/api/v1/emr/encounters",
        json={
            "visit_type": "APPOINTMENT",
            "appointment_id": str(appt_unlinked.id),
            "patient_id": str(clinic["inactive_patient"].id),
        },
        headers=clinic["owner_headers"],
    )
    assert res_inactive_patient.status_code == 400

    # Cancelled appointment is rejected
    res_cancelled = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt_cancelled.id)},
        headers=clinic["owner_headers"],
    )
    assert res_cancelled.status_code == 400

    # Creating encounter links patient_id atomically and parses seed hints safely
    res_create = client.post(
        "/api/v1/emr/encounters",
        json={
            "visit_type": "APPOINTMENT",
            "appointment_id": str(appt_unlinked.id),
            "patient_id": str(clinic["patient"].id),
        },
        headers=clinic["staff_doc_headers"],
    )
    assert res_create.status_code == 201
    created_data = res_create.json()
    assert created_data["status"] == "DRAFT"
    assert created_data["visit_type"] == "APPOINTMENT"
    assert created_data["attending_staff_id"] == str(clinic["staff_doc"].id)
    assert created_data["patient_id"] == str(clinic["patient"].id)
    assert Decimal(created_data["vitals_seed_hint"]["weight_kg"]) == Decimal("70.00")
    assert created_data["vitals_seed_hint"]["height_cm"] is None

    db_session.refresh(appt_unlinked)
    assert appt_unlinked.patient_id == clinic["patient"].id

    # Idempotent second call returns existing encounter with 200
    res_idempotent = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt_unlinked.id)},
        headers=clinic["owner_headers"],
    )
    assert res_idempotent.status_code == 200
    assert res_idempotent.json()["id"] == created_data["id"]

    # Walk-in creation: rejects non-doctor and inactive staff
    res_non_doc = client.post(
        "/api/v1/emr/encounters",
        json={
            "visit_type": "WALK_IN",
            "patient_id": str(clinic["patient"].id),
            "attending_staff_id": str(clinic["nurse"].id),
        },
        headers=clinic["owner_headers"],
    )
    assert res_non_doc.status_code == 400

    res_inactive_doc = client.post(
        "/api/v1/emr/encounters",
        json={
            "visit_type": "WALK_IN",
            "patient_id": str(clinic["patient"].id),
            "attending_staff_id": str(clinic["inactive_doc"].id),
        },
        headers=clinic["owner_headers"],
    )
    assert res_inactive_doc.status_code == 400

    # Owner walk-in (attending_staff_id=None) succeeds
    res_walkin_owner = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "WALK_IN", "patient_id": str(clinic["patient"].id)},
        headers=clinic["owner_headers"],
    )
    assert res_walkin_owner.status_code == 201
    assert res_walkin_owner.json()["attending_staff_id"] is None
    assert res_walkin_owner.json()["visit_type"] == "WALK_IN"


def test_vitals_conversion_and_validation(client, db_session):
    clinic = _seed_clinic(db_session, "vitals")
    res_enc = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "WALK_IN", "patient_id": str(clinic["patient"].id)},
        headers=clinic["owner_headers"],
    )
    enc_id = res_enc.json()["id"]

    # Out-of-range vitals rejected with 422
    bad_spo2 = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={"spo2_pct": 105},
        headers=clinic["nurse_headers"],
    )
    assert bad_spo2.status_code == 422

    bad_bp = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={"bp_systolic": 80, "bp_diastolic": 90},
        headers=clinic["nurse_headers"],
    )
    assert bad_bp.status_code == 422

    # °F -> °C conversion + BMI + abnormal flags
    res_vitals = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={
            "bp_systolic": 142,
            "bp_diastolic": 88,
            "pulse_bpm": 112,
            "temperature": "100.4",
            "temperature_unit": "F",
            "spo2_pct": 94,
            "weight_kg": "70",
            "height_cm": "175",
            "respiratory_rate": 18,
        },
        headers=clinic["nurse_headers"],
    )
    assert res_vitals.status_code == 200
    v = res_vitals.json()
    assert Decimal(v["temperature_c"]) == Decimal("38.00")
    assert Decimal(v["bmi"]) == Decimal("22.86")
    assert v["abnormal_flags"]["fever"] is True
    assert v["abnormal_flags"]["bp_high"] is True
    assert v["abnormal_flags"]["bp_low"] is False
    assert v["abnormal_flags"]["low_spo2"] is True
    assert v["abnormal_flags"]["pulse_abnormal"] is True
    assert v["abnormal_flags"]["has_any"] is True


def test_notes_optimistic_locking_lock_amend_and_void_audit_invariants(client, db_session):
    clinic = _seed_clinic(db_session, "lifecycle")
    today = get_clinic_today(clinic["tenant"])
    appt = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["doctor"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=clinic["patient"].id,
        patient_name="Asha Verma",
        date=today,
        start_time=time(14, 0),
        end_time=time(14, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    enc_res = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt.id)},
        headers=clinic["staff_doc_headers"],
    )
    assert enc_res.status_code == 201
    enc_id = enc_res.json()["id"]
    assert enc_res.json()["version"] == 1

    # Optimistic update succeeds and bumps version
    patch_ok = client.patch(
        f"/api/v1/emr/encounters/{enc_id}/notes",
        json={
            "version": 1,
            "chief_complaint": "Persistent dry cough",
            "diagnosis": "Acute Bronchitis",
            "advice": "Steam inhalation twice daily",
        },
        headers=clinic["staff_doc_headers"],
    )
    assert patch_ok.status_code == 200
    assert patch_ok.json()["version"] == 2
    assert patch_ok.json()["diagnosis"] == "Acute Bronchitis"

    # Stale version returns 409 without mutating DB
    patch_stale = client.patch(
        f"/api/v1/emr/encounters/{enc_id}/notes",
        json={"version": 1, "diagnosis": "Should Not Overwrite"},
        headers=clinic["staff_doc_headers"],
    )
    assert patch_stale.status_code == 409
    db_session.expire_all()
    db_enc = db_session.query(EmrEncounter).filter(EmrEncounter.id == uuid.UUID(enc_id)).one()
    assert db_enc.diagnosis == "Acute Bronchitis"
    assert db_enc.version == 2

    # Amending a DRAFT is rejected
    amend_draft = client.post(
        f"/api/v1/emr/encounters/{enc_id}/amend",
        json={"version": 2, "amendment_reason": "Early amend", "diagnosis": "Other"},
        headers=clinic["owner_headers"],
    )
    assert amend_draft.status_code == 400

    # Lock transitions DRAFT -> LOCKED and marks BOOKED appointment COMPLETED
    lock_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/lock",
        headers=clinic["staff_doc_headers"],
    )
    assert lock_res.status_code == 200
    locked_data = lock_res.json()
    assert locked_data["status"] == "LOCKED"
    assert locked_data["locked_by_id"] == str(clinic["staff_doc"].id)

    db_session.refresh(appt)
    assert appt.status == "COMPLETED"

    # Re-locking a LOCKED encounter fails
    relock_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/lock",
        headers=clinic["owner_headers"],
    )
    assert relock_res.status_code == 409

    # Blank amendment reason fails 422
    blank_amend = client.post(
        f"/api/v1/emr/encounters/{enc_id}/amend",
        json={"version": locked_data["version"], "amendment_reason": "   ", "diagnosis": "Updated"},
        headers=clinic["owner_headers"],
    )
    assert blank_amend.status_code == 422

    # Owner amends LOCKED -> AMENDED with immutable snapshot & PHI-free audit log
    amend_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/amend",
        json={
            "version": locked_data["version"],
            "amendment_reason": "Corrected diagnosis after lab review",
            "diagnosis": "Viral Upper Respiratory Infection",
            "vitals": {"pulse_bpm": 84},
        },
        headers=clinic["owner_headers"],
    )
    assert amend_res.status_code == 200
    amended = amend_res.json()
    assert amended["status"] == "AMENDED"
    assert amended["diagnosis"] == "Viral Upper Respiratory Infection"
    assert len(amended["amendments"]) == 1
    am = amended["amendments"][0]
    assert am["action"] == "AMEND"
    assert am["before_snapshot"]["diagnosis"] == "Acute Bronchitis"
    assert am["after_snapshot"]["diagnosis"] == "Viral Upper Respiratory Infection"
    assert am["after_snapshot"]["vitals"]["pulse_bpm"] == 84

    # Blank void reason fails 422
    blank_void = client.post(
        f"/api/v1/emr/encounters/{enc_id}/void",
        json={"void_reason": "   "},
        headers=clinic["owner_headers"],
    )
    assert blank_void.status_code == 422

    # Owner voids encounter
    void_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/void",
        json={"void_reason": "Entered under duplicate profile"},
        headers=clinic["owner_headers"],
    )
    assert void_res.status_code == 200
    assert void_res.json()["status"] == "VOIDED"

    # Re-voiding fails 400
    revoid_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/void",
        json={"void_reason": "Again"},
        headers=clinic["owner_headers"],
    )
    assert revoid_res.status_code == 400

    # Re-opening voided appointment encounter returns 409 cleanly
    reopen_voided = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt.id)},
        headers=clinic["owner_headers"],
    )
    assert reopen_voided.status_code == 409

    # Verify audit_events contain EMR_LOCKED, EMR_AMENDED, EMR_VOIDED with ZERO PHI
    events = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == clinic["tenant"].id,
            AuditEvent.action.in_(["EMR_LOCKED", "EMR_AMENDED", "EMR_VOIDED"]),
        )
        .all()
    )
    actions = {e.action for e in events}
    assert actions == {"EMR_LOCKED", "EMR_AMENDED", "EMR_VOIDED"}
    for evt in events:
        serialized_meta = str(evt.metadata_json or "")
        assert "Acute Bronchitis" not in serialized_meta
        assert "Viral Upper Respiratory Infection" not in serialized_meta
        assert "Persistent dry cough" not in serialized_meta
        assert "Asha Verma" not in serialized_meta
        assert "Corrected diagnosis" not in serialized_meta
        assert "duplicate profile" not in serialized_meta


def test_lock_rejects_cancelled_appointment(client, db_session):
    clinic = _seed_clinic(db_session, "cancelled-lock")
    today = get_clinic_today(clinic["tenant"])
    appt = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["doctor"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=clinic["patient"].id,
        patient_name="Asha Verma",
        date=today,
        start_time=time(16, 0),
        end_time=time(16, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    enc_res = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "APPOINTMENT", "appointment_id": str(appt.id)},
        headers=clinic["owner_headers"],
    )
    enc_id = enc_res.json()["id"]

    # Simulate appointment cancellation outside EMR
    appt.status = "CANCELLED"
    db_session.commit()

    lock_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/lock",
        headers=clinic["owner_headers"],
    )
    assert lock_res.status_code == 409


def test_get_encounter_bounded_queries_without_lazy_n_plus_1(client, db_session):
    clinic = _seed_clinic(db_session, "no-nplus1")
    today = get_clinic_today(clinic["tenant"])

    enc = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["doctor"].id,
        patient_id=clinic["patient"].id,
        attending_staff_id=clinic["staff_doc"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="DRAFT",
        chief_complaint="Follow-up",
    )
    db_session.add(enc)
    db_session.flush()

    for idx in range(5):
        db_session.add(
            EmrAttachment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc.id,
                patient_id=clinic["patient"].id,
                category="LAB_REPORT",
                title=f"Report {idx}",
                original_filename=f"report_{idx}.pdf",
                mime_type="application/pdf",
                file_size_bytes=1024,
                storage_key=f"emr/{clinic['tenant'].id}/{enc.id}/r{idx}.pdf",
                uploaded_by_id=clinic["staff_doc"].id,
                uploaded_by_role="STAFF_DOCTOR",
            )
        )
    db_session.commit()

    engine = db_session.get_bind()
    query_count = 0

    def _count_queries(_conn, _cursor, _statement, _parameters, _context, _executemany):
        nonlocal query_count
        query_count += 1

    event.listen(engine, "before_cursor_execute", _count_queries)
    try:
        res = client.get(
            f"/api/v1/emr/encounters/{enc.id}",
            headers=clinic["staff_doc_headers"],
        )
    finally:
        event.remove(engine, "before_cursor_execute", _count_queries)

    assert res.status_code == 200
    data = res.json()
    assert len(data["attachments"]) == 5
    assert all(att["can_download"] is True for att in data["attachments"])
    # Bounded query count (auth + encounter eager load + 1 active_visit check + audit insert), no N+1 per attachment
    assert query_count <= 14, f"Expected bounded O(1) query count without N+1, got {query_count}"


def test_amend_encounter_partial_vitals_preserves_existing_fields(client, db_session):
    clinic = _seed_clinic(db_session, "partial-amend-vitals")
    enc_res = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "WALK_IN", "patient_id": str(clinic["patient"].id)},
        headers=clinic["owner_headers"],
    )
    enc_id = enc_res.json()["id"]

    vitals_res = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={
            "bp_systolic": 120,
            "bp_diastolic": 80,
            "pulse_bpm": 72,
            "weight_kg": "70",
            "height_cm": "175",
            "respiratory_rate": 16,
        },
        headers=clinic["owner_headers"],
    )
    assert vitals_res.status_code == 200

    lock_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/lock",
        headers=clinic["owner_headers"],
    )
    assert lock_res.status_code == 200
    locked_version = lock_res.json()["version"]

    # Partial vitals amendment should only update submitted fields and preserve others
    amend_res = client.post(
        f"/api/v1/emr/encounters/{enc_id}/amend",
        json={
            "version": locked_version,
            "amendment_reason": "Corrected BP reading",
            "vitals": {"bp_systolic": 132, "bp_diastolic": 84},
        },
        headers=clinic["owner_headers"],
    )
    assert amend_res.status_code == 200, amend_res.text
    v = amend_res.json()["vitals"]
    assert v["bp_systolic"] == 132
    assert v["bp_diastolic"] == 84
    assert v["pulse_bpm"] == 72
    assert Decimal(v["weight_kg"]) == Decimal("70.00")
    assert Decimal(v["height_cm"]) == Decimal("175.00")
    assert Decimal(v["bmi"]) == Decimal("22.86")
    assert v["respiratory_rate"] == 16

    # Stale version returns 409
    stale_amend = client.post(
        f"/api/v1/emr/encounters/{enc_id}/amend",
        json={
            "version": locked_version,
            "amendment_reason": "Stale attempt",
            "diagnosis": "Should fail",
        },
        headers=clinic["owner_headers"],
    )
    assert stale_amend.status_code == 409


def test_vitals_rejects_unrealistic_height_and_bmi_overflow(client, db_session):
    clinic = _seed_clinic(db_session, "bmi-overflow")
    enc_res = client.post(
        "/api/v1/emr/encounters",
        json={"visit_type": "WALK_IN", "patient_id": str(clinic["patient"].id)},
        headers=clinic["owner_headers"],
    )
    enc_id = enc_res.json()["id"]

    too_short = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={"weight_kg": "50", "height_cm": "1"},
        headers=clinic["nurse_headers"],
    )
    assert too_short.status_code == 422

    bmi_overflow = client.put(
        f"/api/v1/emr/encounters/{enc_id}/vitals",
        json={"weight_kg": "500", "height_cm": "20"},
        headers=clinic["nurse_headers"],
    )
    assert bmi_overflow.status_code == 422
