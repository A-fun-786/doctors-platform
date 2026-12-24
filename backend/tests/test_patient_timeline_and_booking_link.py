"""Integration tests for Phase 2: eager-loaded patient timeline API and booking patient-linking."""

from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
import json
import uuid

from sqlalchemy import event

from app.core.emr_access import get_clinic_today
from app.core.security import create_access_token, hash_password
from app.models.appointment import Appointment
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.emr import (
    EmrAttachment,
    EmrEncounter,
    EmrEncounterAmendment,
    EmrPrescription,
    EmrPrescriptionItem,
    EmrVitals,
)
from app.models.patient import Patient
from app.models.staff import StaffMember
from app.models.tenant import Tenant


def _owner_headers(owner: Doctor, tenant: Tenant, scope: str = "tenant") -> dict[str, str]:
    token = create_access_token(
        subject=str(owner.id),
        token_version=owner.token_version,
        tenant_id=str(tenant.id),
        scope=scope,
    )
    return {"Authorization": f"Bearer {token}"}


def _staff_headers(staff: StaffMember, tenant: Tenant) -> dict[str, str]:
    token = create_access_token(
        subject=str(staff.id),
        claims={
            "user_type": "staff",
            "doctor_id": str(staff.doctor_id),
            "staff_id": str(staff.id),
            "role": staff.role,
            "token_version": staff.token_version,
        },
        tenant_id=str(tenant.id),
        scope="tenant",
    )
    return {"Authorization": f"Bearer {token}"}


def _seed_clinic(
    db_session,
    *,
    slug: str,
    timezone_name: str = "Asia/Kolkata",
    vitals_temp_unit: str = "F",
):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        speciality="Internal Medicine",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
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
        timezone=timezone_name,
        vitals_temp_unit=vitals_temp_unit,
        service_appointment=True,
    )
    db_session.add(tenant)
    db_session.flush()

    staff_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Junior Rao",
        role="Junior Doctor",
        speciality="General Physician",
        can_login=True,
        status="active",
        username=f"jrdoc@{slug}.gosmartclinic.com",
    )
    other_staff_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Senior Iyer",
        role="Consultant Doctor",
        speciality="Cardiology",
        can_login=True,
        status="active",
        username=f"srdoc@{slug}.gosmartclinic.com",
    )
    triage_staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Nurse Priya",
        role="Receptionist",
        can_login=True,
        status="active",
        username=f"triage@{slug}.gosmartclinic.com",
    )
    lab_staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Tech Ravi",
        role="Lab Technician",
        can_login=True,
        status="active",
        username=f"lab@{slug}.gosmartclinic.com",
    )
    pharmacist_staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Pharm Neha",
        role="Pharmacist",
        can_login=True,
        status="active",
        username=f"pharm@{slug}.gosmartclinic.com",
    )
    db_session.add_all([staff_doc, other_staff_doc, triage_staff, lab_staff, pharmacist_staff])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "other_staff_doc": other_staff_doc,
        "triage": triage_staff,
        "lab": lab_staff,
        "pharmacist": pharmacist_staff,
        "owner_headers": _owner_headers(owner, tenant, scope="tenant"),
        "owner_portal_headers": _owner_headers(owner, tenant, scope="owner_portal"),
        "staff_doc_headers": _staff_headers(staff_doc, tenant),
        "other_staff_doc_headers": _staff_headers(other_staff_doc, tenant),
        "triage_headers": _staff_headers(triage_staff, tenant),
        "lab_headers": _staff_headers(lab_staff, tenant),
        "pharmacist_headers": _staff_headers(pharmacist_staff, tenant),
    }


def _create_patient_record(
    db_session,
    clinic: dict,
    *,
    patient_code: str = "PT-0001",
    full_name: str = "Aarav Sharma",
    phone: str = "9876543210",
    is_active: bool = True,
) -> Patient:
    patient = Patient(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_code=patient_code,
        full_name=full_name,
        phone=phone,
        gender="Male",
        age_years=34,
        blood_group="O+",
        allergies_status="RECORDED",
        allergies=["Penicillin"],
        chronic_conditions=["Hypertension"],
        medical_history_notes="Sensitive clinical note",
        is_active=is_active,
        created_by_id=clinic["owner"].id,
    )
    db_session.add(patient)
    db_session.commit()
    db_session.refresh(patient)
    return patient


def _next_clinic_workday(days_ahead: int = 7) -> date:
    target = date.today() + timedelta(days=days_ahead)
    if target.weekday() == 6:
        target += timedelta(days=1)
    return target


def test_timeline_eager_loading_bounded_queries_and_payload(client, db_session):
    """AC-2.1: 10 rich encounters (vitals, 3 Rx items, 2 attachments, 1 amendment) execute <= 10 SQL queries."""
    clinic = _seed_clinic(db_session, slug="timeline-n1", vitals_temp_unit="C")
    patient = _create_patient_record(db_session, clinic)
    base_day = get_clinic_today(clinic["tenant"])

    for idx in range(10):
        visit_day = base_day - timedelta(days=idx)
        appt = Appointment(
            id=uuid.uuid4(),
            doctor_id=clinic["owner"].id,
            tenant_id=clinic["tenant"].id,
            staff_id=clinic["staff_doc"].id,
            patient_id=patient.id,
            patient_name=patient.full_name,
            patient_contact=patient.phone,
            date=visit_day,
            start_time=time(10, 0),
            end_time=time(10, 30),
            status="COMPLETED",
        )
        db_session.add(appt)
        db_session.flush()

        enc = EmrEncounter(
            id=uuid.uuid4(),
            tenant_id=clinic["tenant"].id,
            doctor_id=clinic["owner"].id,
            patient_id=patient.id,
            appointment_id=appt.id,
            attending_staff_id=clinic["staff_doc"].id,
            visit_type="APPOINTMENT",
            visit_date=visit_day,
            status="AMENDED" if idx == 0 else "LOCKED",
            chief_complaint=f"Fever day {idx}",
            clinical_findings=f"Mild throat congestion {idx}",
            diagnosis=f"Viral URI {idx}",
            advice="Hydration and rest",
            created_at=datetime.now(timezone.utc) - timedelta(hours=idx),
        )
        db_session.add(enc)
        db_session.flush()

        db_session.add(
            EmrVitals(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc.id,
                patient_id=patient.id,
                bp_systolic=120 + idx,
                bp_diastolic=80,
                pulse_bpm=76,
                temperature_c=Decimal("37.5"),
                spo2_pct=98,
                weight_kg=Decimal("70.25"),
                height_cm=Decimal("175.00"),
                bmi=Decimal("22.94"),
                respiratory_rate=16,
                recorded_by_id=clinic["triage"].id,
                recorded_by_role="TRIAGE",
            )
        )

        rx = EmrPrescription(
            id=uuid.uuid4(),
            tenant_id=clinic["tenant"].id,
            encounter_id=enc.id,
            patient_id=patient.id,
            prescribed_by_id=clinic["staff_doc"].id,
            prescribed_by_name=clinic["staff_doc"].full_name,
            general_instructions="After meals",
        )
        db_session.add(rx)
        db_session.flush()
        for sort_idx in (2, 0, 1):
            db_session.add(
                EmrPrescriptionItem(
                    id=uuid.uuid4(),
                    tenant_id=clinic["tenant"].id,
                    prescription_id=rx.id,
                    medicine_name=f"Med-{idx}-{sort_idx}",
                    dosage="500mg",
                    frequency="BD",
                    duration="5 days",
                    sort_order=sort_idx,
                )
            )

        for att_idx in range(2):
            db_session.add(
                EmrAttachment(
                    id=uuid.uuid4(),
                    tenant_id=clinic["tenant"].id,
                    encounter_id=enc.id,
                    patient_id=patient.id,
                    category="LAB_REPORT",
                    title=f"CBC-{idx}-{att_idx}",
                    original_filename=f"cbc_{idx}_{att_idx}.pdf",
                    mime_type="application/pdf",
                    file_size_bytes=1024 + att_idx,
                    storage_key=f"emr/{clinic['tenant'].id}/{enc.id}/{att_idx}.pdf",
                    uploaded_by_id=clinic["lab"].id,
                    uploaded_by_role="LAB_TECH",
                )
            )

        db_session.add(
            EmrEncounterAmendment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc.id,
                action="AMEND",
                actor_id=clinic["owner"].id,
                reason=f"Clarified dosage {idx}",
                before_snapshot={"advice": "Rest"},
                after_snapshot={"advice": "Hydration and rest"},
            )
        )
    db_session.commit()

    patient_id = patient.id
    owner_headers = clinic["owner_headers"]
    bind = db_session.get_bind()
    sql_statements: list[str] = []

    def _count_sql(_conn, _cursor, statement, _parameters, _context, _executemany):
        sql_statements.append(statement)

    event.listen(bind, "before_cursor_execute", _count_sql)
    try:
        resp = client.get(
            f"/api/v1/patients/{patient_id}/timeline",
            params={"page": 1, "page_size": 20},
            headers=owner_headers,
        )
    finally:
        event.remove(bind, "before_cursor_execute", _count_sql)

    assert resp.status_code == 200
    assert len(sql_statements) <= 10, f"Expected <= 10 SQL statements, got {len(sql_statements)}"
    assert not any("FROM emr_prescriptions " in stmt for stmt in sql_statements), (
        "1-to-1 EmrEncounter.prescription should use joinedload rather than a separate SELECT"
    )

    body = resp.json()
    assert body["total"] == 10
    assert body["page"] == 1
    assert body["page_size"] == 20
    assert body["vitals_temp_unit"] == "C"
    assert len(body["items"]) == 10

    first = body["items"][0]
    assert first["visit_date"] == base_day.isoformat()
    assert first["attending_doctor_name"] == "Dr. Junior Rao"
    assert first["attending_doctor_speciality"] == "General Physician"
    assert first["appointment_start_time"] == "10:00:00"
    assert first["appointment_end_time"] == "10:30:00"
    assert first["vitals"]["temperature_c"] == 37.5
    assert [m["sort_order"] for m in first["prescription"]["items"]] == [0, 1, 2]
    assert len(first["attachments"]) == 2
    assert len(first["amendments"]) == 1

    # Pagination respects deterministic descending order
    page_resp = client.get(
        f"/api/v1/patients/{patient.id}/timeline",
        params={"page": 2, "page_size": 4},
        headers=clinic["owner_headers"],
    )
    assert page_resp.status_code == 200
    page_data = page_resp.json()
    assert page_data["total"] == 10
    assert len(page_data["items"]) == 4
    assert page_data["items"][0]["visit_date"] == (base_day - timedelta(days=4)).isoformat()


def test_timeline_rbac_and_clinic_timezone_midnight_boundary(client, db_session, monkeypatch):
    """AC-2.2: Strict RBAC across all roles, cross-tenant 404, and clinic_today midnight revocation."""
    clinic_a = _seed_clinic(db_session, slug="tl-rbac-a", timezone_name="Asia/Kolkata")
    clinic_b = _seed_clinic(db_session, slug="tl-rbac-b", timezone_name="Asia/Kolkata")

    patient_a = _create_patient_record(db_session, clinic_a, patient_code="PT-0001")
    patient_b = _create_patient_record(db_session, clinic_b, patient_code="PT-0001")

    # 2026-12-24 18:29:00 UTC == 2026-12-24 23:59:00 IST (same clinic day in Asia/Kolkata)
    # 2026-12-24 18:30:00 UTC == 2026-12-25 00:00:00 IST (next clinic day in Asia/Kolkata)
    before_midnight_utc = datetime(2026, 12, 24, 18, 29, tzinfo=timezone.utc)
    after_midnight_utc = datetime(2026, 12, 24, 18, 30, tzinfo=timezone.utc)
    visit_day_ist = get_clinic_today(clinic_a["tenant"], now_utc=before_midnight_utc)
    assert visit_day_ist == date(2026, 12, 24)

    # Assigned LOCKED encounter for staff_doc on visit_day_ist
    locked_encounter = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic_a["tenant"].id,
        doctor_id=clinic_a["owner"].id,
        patient_id=patient_a.id,
        attending_staff_id=clinic_a["staff_doc"].id,
        visit_type="WALK_IN",
        visit_date=visit_day_ist,
        status="LOCKED",
        diagnosis="Migraine",
    )
    db_session.add(locked_encounter)
    db_session.commit()

    monkeypatch.setattr(
        "app.services.patient_service.get_clinic_today",
        lambda tenant, now_utc=None: get_clinic_today(tenant, now_utc=before_midnight_utc),
    )

    # OWNER allowed anytime
    assert (
        client.get(
            f"/api/v1/patients/{patient_a.id}/timeline",
            headers=clinic_a["owner_headers"],
        ).status_code
        == 200
    )

    # Assigned STAFF_DOCTOR allowed on clinic_today even when encounter is LOCKED
    staff_ok = client.get(
        f"/api/v1/patients/{patient_a.id}/timeline",
        headers=clinic_a["staff_doc_headers"],
    )
    assert staff_ok.status_code == 200
    assert len(staff_ok.json()["items"]) == 1

    # Unassigned STAFF_DOCTOR denied (403)
    assert (
        client.get(
            f"/api/v1/patients/{patient_a.id}/timeline",
            headers=clinic_a["other_staff_doc_headers"],
        ).status_code
        == 403
    )

    # TRIAGE, LAB_TECH, PHARMACIST, and owner_portal scope denied (403)
    for bad_headers in (
        clinic_a["triage_headers"],
        clinic_a["lab_headers"],
        clinic_a["pharmacist_headers"],
        clinic_a["owner_portal_headers"],
    ):
        assert (
            client.get(
                f"/api/v1/patients/{patient_a.id}/timeline",
                headers=bad_headers,
            ).status_code
            == 403
        )

    # Cross-tenant patient returns 404 for OWNER and STAFF_DOCTOR
    assert (
        client.get(
            f"/api/v1/patients/{patient_b.id}/timeline",
            headers=clinic_a["owner_headers"],
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/patients/{patient_b.id}/timeline",
            headers=clinic_a["staff_doc_headers"],
        ).status_code
        == 404
    )

    # Advance past Asia/Kolkata midnight -> clinic_today + 1 -> STAFF_DOCTOR loses access
    monkeypatch.setattr(
        "app.services.patient_service.get_clinic_today",
        lambda tenant, now_utc=None: get_clinic_today(tenant, now_utc=after_midnight_utc),
    )
    assert (
        client.get(
            f"/api/v1/patients/{patient_a.id}/timeline",
            headers=clinic_a["staff_doc_headers"],
        ).status_code
        == 403
    )
    # OWNER retains access after midnight
    assert (
        client.get(
            f"/api/v1/patients/{patient_a.id}/timeline",
            headers=clinic_a["owner_headers"],
        ).status_code
        == 200
    )


def test_timeline_voided_amendments_soft_deleted_attachments_and_phi_free_audit(client, db_session):
    """AC-2.3: Voided/amendment visibility per role, soft-deleted attachments excluded, PHI-free audit."""
    clinic = _seed_clinic(db_session, slug="tl-voided")
    patient = _create_patient_record(
        db_session,
        clinic,
        full_name="Meera Krishnan",
        phone="9123456789",
    )
    today = get_clinic_today(clinic["tenant"])

    enc_active = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=patient.id,
        attending_staff_id=clinic["staff_doc"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="AMENDED",
        chief_complaint="Persistent cough SECRET_PHI",
        diagnosis="Bronchitis SECRET_DIAG",
    )
    enc_voided = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=patient.id,
        attending_staff_id=clinic["staff_doc"].id,
        visit_type="WALK_IN",
        visit_date=today - timedelta(days=1),
        status="VOIDED",
        chief_complaint="Duplicate entry",
        voided_at=datetime.now(timezone.utc),
        void_reason="Entered on wrong chart",
    )
    db_session.add_all([enc_active, enc_voided])
    db_session.flush()

    db_session.add_all(
        [
            EmrEncounterAmendment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc_active.id,
                action="AMEND",
                actor_id=clinic["owner"].id,
                reason="Updated diagnosis",
                before_snapshot={"diagnosis": "URI"},
                after_snapshot={"diagnosis": "Bronchitis SECRET_DIAG"},
            ),
            EmrEncounterAmendment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc_voided.id,
                action="VOID",
                actor_id=clinic["owner"].id,
                reason="Entered on wrong chart",
            ),
            EmrAttachment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc_active.id,
                patient_id=patient.id,
                category="LAB_REPORT",
                title="Active X-Ray",
                original_filename="xray_active.png",
                mime_type="image/png",
                file_size_bytes=512,
                storage_key="emr/active.png",
            ),
            EmrAttachment(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                encounter_id=enc_active.id,
                patient_id=patient.id,
                category="LAB_REPORT",
                title="Deleted X-Ray",
                original_filename="xray_deleted.png",
                mime_type="image/png",
                file_size_bytes=512,
                storage_key="emr/deleted.png",
                deleted_at=datetime.now(timezone.utc),
                deleted_by_id=clinic["owner"].id,
                delete_reason="Wrong patient",
            ),
        ]
    )
    db_session.commit()

    # OWNER with default include_voided=False: excludes VOIDED, includes amendments, excludes deleted attachment
    owner_default = client.get(
        f"/api/v1/patients/{patient.id}/timeline",
        headers=clinic["owner_headers"],
    )
    assert owner_default.status_code == 200
    owner_default_json = owner_default.json()
    assert owner_default_json["total"] == 1
    assert len(owner_default_json["items"]) == 1
    assert owner_default_json["items"][0]["status"] == "AMENDED"
    assert len(owner_default_json["items"][0]["amendments"]) == 1
    assert [a["title"] for a in owner_default_json["items"][0]["attachments"]] == ["Active X-Ray"]

    # OWNER with include_voided=True: sees VOIDED encounter and its VOID amendment
    owner_voided = client.get(
        f"/api/v1/patients/{patient.id}/timeline",
        params={"include_voided": True},
        headers=clinic["owner_headers"],
    )
    assert owner_voided.status_code == 200
    owner_voided_json = owner_voided.json()
    assert owner_voided_json["total"] == 2
    statuses = [row["status"] for row in owner_voided_json["items"]]
    assert statuses == ["AMENDED", "VOIDED"]
    assert owner_voided_json["items"][1]["amendments"][0]["action"] == "VOID"

    # STAFF_DOCTOR even with include_voided=True: VOIDED excluded, amendments stripped, deleted attachment excluded
    staff_resp = client.get(
        f"/api/v1/patients/{patient.id}/timeline",
        params={"include_voided": True},
        headers=clinic["staff_doc_headers"],
    )
    assert staff_resp.status_code == 200
    staff_json = staff_resp.json()
    assert staff_json["total"] == 1
    assert staff_json["items"][0]["status"] == "AMENDED"
    assert staff_json["items"][0]["amendments"] == []
    assert [a["title"] for a in staff_json["items"][0]["attachments"]] == ["Active X-Ray"]

    # Audit events logged for EMR_VIEWED with accurate actors and zero PHI
    audit_rows = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == clinic["tenant"].id,
            AuditEvent.action == "EMR_VIEWED",
        )
        .order_by(AuditEvent.created_at.asc())
        .all()
    )
    assert len(audit_rows) == 3
    assert audit_rows[0].actor_type == "doctor"
    assert audit_rows[0].actor_id == clinic["owner"].id
    assert audit_rows[2].actor_type == "staff"
    assert audit_rows[2].actor_id == clinic["staff_doc"].id
    for row in audit_rows:
        serialized = json.dumps(row.metadata_json or {})
        assert str(patient.id) in serialized
        for phi in ("Meera Krishnan", "9123456789", "SECRET_PHI", "SECRET_DIAG"):
            assert phi not in serialized


def test_dashboard_booking_patient_linking_and_validation(client, db_session):
    """AC-2.4: Dashboard booking links active same-tenant patient_id, rejects foreign/missing (404) & inactive (400), preserves NULL when omitted."""
    clinic_a = _seed_clinic(db_session, slug="book-link-a")
    clinic_b = _seed_clinic(db_session, slug="book-link-b")

    active_patient = _create_patient_record(
        db_session, clinic_a, patient_code="PT-0001", full_name="Linked Patient"
    )
    inactive_patient = _create_patient_record(
        db_session, clinic_a, patient_code="PT-0002", full_name="Inactive Patient", is_active=False
    )
    foreign_patient = _create_patient_record(
        db_session, clinic_b, patient_code="PT-0001", full_name="Foreign Patient"
    )

    slot_day = _next_clinic_workday(7)

    # 1. Valid active same-tenant patient_id -> linked (tested via triage/receptionist too)
    linked_res = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(clinic_a["staff_doc"].id),
            "patient_id": str(active_patient.id),
            "patient_name": active_patient.full_name,
            "patient_contact": active_patient.phone,
            "date": slot_day.isoformat(),
            "start_time": "10:00",
            "end_time": "10:30",
            "reason": "Follow-up",
        },
        headers=clinic_a["triage_headers"],
    )
    assert linked_res.status_code == 201
    linked_data = linked_res.json()
    assert linked_data["patient_id"] == str(active_patient.id)

    db_appt = (
        db_session.query(Appointment)
        .filter(Appointment.id == uuid.UUID(linked_data["id"]))
        .one()
    )
    assert db_appt.patient_id == active_patient.id

    # 2. Omitted patient_id -> backward-compatible NULL
    unlinked_res = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(clinic_a["staff_doc"].id),
            "patient_name": "Walk-in Caller",
            "patient_contact": "9998887776",
            "date": slot_day.isoformat(),
            "start_time": "10:30",
            "end_time": "11:00",
        },
        headers=clinic_a["owner_headers"],
    )
    assert unlinked_res.status_code == 201
    assert unlinked_res.json()["patient_id"] is None

    # 3. Nonexistent UUID patient_id -> 404
    missing_res = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(clinic_a["staff_doc"].id),
            "patient_id": str(uuid.uuid4()),
            "patient_name": "Missing Patient",
            "date": slot_day.isoformat(),
            "start_time": "11:00",
            "end_time": "11:30",
        },
        headers=clinic_a["owner_headers"],
    )
    assert missing_res.status_code == 404

    # 4. Cross-tenant foreign patient_id -> 404
    foreign_res = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(clinic_a["staff_doc"].id),
            "patient_id": str(foreign_patient.id),
            "patient_name": "Foreign Patient",
            "date": slot_day.isoformat(),
            "start_time": "11:30",
            "end_time": "12:00",
        },
        headers=clinic_a["owner_headers"],
    )
    assert foreign_res.status_code == 404

    # 5. Inactive same-tenant patient_id -> 400
    inactive_res = client.post(
        "/api/v1/doctor/appointments",
        json={
            "staff_id": str(clinic_a["staff_doc"].id),
            "patient_id": str(inactive_patient.id),
            "patient_name": "Inactive Patient",
            "date": slot_day.isoformat(),
            "start_time": "12:00",
            "end_time": "12:30",
        },
        headers=clinic_a["owner_headers"],
    )
    assert inactive_res.status_code == 400


def test_public_booking_keeps_patient_id_null(client, db_session):
    """AC-2.5: Public booking always creates appointments with patient_id=None even when matching patient exists."""
    clinic = _seed_clinic(db_session, slug="pub-unlinked")
    _create_patient_record(
        db_session,
        clinic,
        full_name="Public Caller",
        phone="9876500000",
    )
    slot_day = _next_clinic_workday(10)

    res = client.post(
        f"/api/v1/public/tenants/{clinic['tenant'].slug}/appointments",
        json={
            "staff_id": str(clinic["staff_doc"].id),
            "patient_name": "Public Caller",
            "patient_phone": "9876500000",
            "appointment_date": slot_day.isoformat(),
            "appointment_time": "10:00",
            "appointment_type": "in_clinic",
        },
    )
    assert res.status_code == 201
    appt_id = uuid.UUID(res.json()["appointment_id"])
    db_appt = db_session.query(Appointment).filter(Appointment.id == appt_id).one()
    assert db_appt.patient_id is None
