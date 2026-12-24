"""5-role EMR permission matrix, walk-in scoping, clinic-timezone boundary, and cross-tenant isolation tests."""

from datetime import timedelta
import uuid

from app.core.emr_access import get_clinic_today
from app.core.security import create_access_token, hash_password
from app.models import (
    Doctor,
    EmrAttachment,
    EmrEncounter,
    EmrPrescription,
    EmrPrescriptionItem,
    Patient,
    StaffMember,
    Tenant,
)


def _headers_for_doctor(doctor: Doctor, tenant: Tenant, scope: str = "tenant") -> dict[str, str]:
    token = create_access_token(
        subject=str(doctor.id),
        token_version=doctor.token_version,
        tenant_id=str(tenant.id),
        scope=scope,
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


def _seed_full_clinic(db_session, slug: str):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        qualification="MBBS, MD",
        registration_number="NMC-55555",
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
        can_login=True,
        status="active",
        username=f"docb@{slug}.gosmartclinic.com",
    )
    triage = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Nurse Priya",
        role="Receptionist",
        can_login=True,
        status="active",
        username=f"triage@{slug}.gosmartclinic.com",
    )
    lab = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Lab Tech Vikram",
        role="Lab Technician",
        can_login=True,
        status="active",
        username=f"lab@{slug}.gosmartclinic.com",
    )
    pharmacist = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Pharmacist Neha",
        role="Pharmacist",
        can_login=True,
        status="active",
        username=f"pharma@{slug}.gosmartclinic.com",
    )
    patient_1 = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code="PT-0101",
        full_name="Rohan Kapoor",
        phone="9999911111",
        gender="Male",
        age_years=40,
        blood_group="B+",
        allergies_status="RECORDED",
        allergies=["Sulfa drugs"],
        chronic_conditions=["Diabetes Type 2"],
        medical_history_notes="On metformin.",
        is_active=True,
    )
    patient_2 = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code="PT-0102",
        full_name="Meena Iyer",
        phone="9999922222",
        allergies_status="NKDA",
        is_active=True,
    )
    db_session.add_all([doc_a, doc_b, triage, lab, pharmacist, patient_1, patient_2])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "doc_a": doc_a,
        "doc_b": doc_b,
        "triage": triage,
        "lab": lab,
        "pharmacist": pharmacist,
        "patient_1": patient_1,
        "patient_2": patient_2,
        "owner_headers": _headers_for_doctor(owner, tenant),
        "owner_portal_headers": _headers_for_doctor(owner, tenant, scope="owner_portal"),
        "doc_a_headers": _headers_for_staff(doc_a, tenant),
        "doc_b_headers": _headers_for_staff(doc_b, tenant),
        "triage_headers": _headers_for_staff(triage, tenant),
        "lab_headers": _headers_for_staff(lab, tenant),
        "pharma_headers": _headers_for_staff(pharmacist, tenant),
    }


def test_walk_in_queue_role_scoping_and_voided_exclusion(client, db_session):
    c = _seed_full_clinic(db_session, "walkin-rbac")
    today = get_clinic_today(c["tenant"])

    enc_a = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c["tenant"].id,
        doctor_id=c["owner"].id,
        patient_id=c["patient_1"].id,
        attending_staff_id=c["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="DRAFT",
    )
    enc_b = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c["tenant"].id,
        doctor_id=c["owner"].id,
        patient_id=c["patient_2"].id,
        attending_staff_id=c["doc_b"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="DRAFT",
    )
    enc_voided = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c["tenant"].id,
        doctor_id=c["owner"].id,
        patient_id=c["patient_2"].id,
        attending_staff_id=c["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="VOIDED",
        void_reason="Duplicate",
    )
    db_session.add_all([enc_a, enc_b, enc_voided])
    db_session.commit()

    # Pharmacist / NONE gets 403
    assert client.get(f"/api/v1/emr/walk-ins?date={today}", headers=c["pharma_headers"]).status_code == 403

    # OWNER, TRIAGE, LAB_TECH see both non-voided walk-ins (LAB_TECH has phone masked)
    for role_key in ("owner_headers", "triage_headers", "lab_headers"):
        res = client.get(f"/api/v1/emr/walk-ins?date={today}", headers=c[role_key])
        assert res.status_code == 200
        body = res.json()
        ids = {item["id"] for item in body["items"]}
        assert ids == {str(enc_a.id), str(enc_b.id)}
        if role_key == "lab_headers":
            assert all(item["patient_phone"] is None for item in body["items"])

    # STAFF_DOCTOR sees ONLY their own assigned walk-in
    res_doc_a = client.get(f"/api/v1/emr/walk-ins?date={today}", headers=c["doc_a_headers"])
    assert res_doc_a.status_code == 200
    assert [item["id"] for item in res_doc_a.json()["items"]] == [str(enc_a.id)]


def test_five_role_encounter_projection_and_mutations_matrix(client, db_session):
    c = _seed_full_clinic(db_session, "matrix")
    today = get_clinic_today(c["tenant"])

    enc = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c["tenant"].id,
        doctor_id=c["owner"].id,
        patient_id=c["patient_1"].id,
        attending_staff_id=c["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=today,
        status="DRAFT",
        chief_complaint="Fever and body ache",
        clinical_findings="Throat congested",
        diagnosis="Viral Fever",
        advice="Rest and fluids",
    )
    db_session.add(enc)
    db_session.flush()

    rx = EmrPrescription(
        id=uuid.uuid4(),
        tenant_id=c["tenant"].id,
        encounter_id=enc.id,
        patient_id=c["patient_1"].id,
        prescribed_by_id=c["doc_a"].id,
        prescribed_by_name=c["doc_a"].full_name,
        general_instructions="After food",
    )
    db_session.add(rx)
    db_session.flush()
    db_session.add(
        EmrPrescriptionItem(
            id=uuid.uuid4(),
            tenant_id=c["tenant"].id,
            prescription_id=rx.id,
            medicine_name="Paracetamol 500mg",
            dosage="1 tab",
            frequency="1-0-1",
            sort_order=0,
        )
    )
    db_session.add(
        EmrAttachment(
            id=uuid.uuid4(),
            tenant_id=c["tenant"].id,
            encounter_id=enc.id,
            patient_id=c["patient_1"].id,
            category="LAB_REPORT",
            title="CBC Report",
            original_filename="cbc.pdf",
            mime_type="application/pdf",
            file_size_bytes=1234,
            storage_key="private/cbc.pdf",
            uploaded_by_id=c["lab"].id,
            uploaded_by_role="LAB_TECH",
        )
    )
    db_session.commit()

    # Triage adds vitals
    assert (
        client.put(
            f"/api/v1/emr/encounters/{enc.id}/vitals",
            json={"bp_systolic": 120, "bp_diastolic": 80, "pulse_bpm": 78},
            headers=c["triage_headers"],
        ).status_code
        == 200
    )

    # NONE (Pharmacist) gets 403 on all endpoints
    assert client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["pharma_headers"]).status_code == 403
    assert client.put(f"/api/v1/emr/encounters/{enc.id}/vitals", json={"pulse_bpm": 70}, headers=c["pharma_headers"]).status_code == 403
    assert client.patch(f"/api/v1/emr/encounters/{enc.id}/notes", json={"version": 1, "diagnosis": "X"}, headers=c["pharma_headers"]).status_code == 403

    # LAB_TECH GET projection: patient header + attachments ONLY (no vitals, notes, Rx, allergies)
    lab_get = client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["lab_headers"])
    assert lab_get.status_code == 200
    lab_data = lab_get.json()
    assert lab_data["patient"]["patient_code"] == "PT-0101"
    assert lab_data["patient"]["phone"] is None
    assert lab_data["patient"]["allergies"] == []
    assert lab_data["vitals"] is None
    assert lab_data["chief_complaint"] is None
    assert lab_data["diagnosis"] is None
    assert lab_data["prescription"] is None
    assert lab_data["can_print_rx"] is False
    assert len(lab_data["attachments"]) == 1

    # LAB_TECH blocked on vitals/notes/lock/amend/void
    assert client.put(f"/api/v1/emr/encounters/{enc.id}/vitals", json={"pulse_bpm": 70}, headers=c["lab_headers"]).status_code == 403
    assert client.patch(f"/api/v1/emr/encounters/{enc.id}/notes", json={"version": 1, "diagnosis": "X"}, headers=c["lab_headers"]).status_code == 403
    assert client.post(f"/api/v1/emr/encounters/{enc.id}/lock", headers=c["lab_headers"]).status_code == 403

    # TRIAGE GET projection: allergy safety alerts + vitals + attachments, NO notes/Rx/chronic/amendments
    triage_get = client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["triage_headers"])
    assert triage_get.status_code == 200
    triage_data = triage_get.json()
    assert triage_data["patient"]["allergies"] == ["Sulfa drugs"]
    assert triage_data["patient"]["blood_group"] == "B+"
    assert triage_data["patient"]["chronic_conditions"] == []
    assert triage_data["patient"]["medical_history_notes"] is None
    assert triage_data["vitals"]["pulse_bpm"] == 78
    assert triage_data["chief_complaint"] is None
    assert triage_data["clinical_findings"] is None
    assert triage_data["diagnosis"] is None
    assert triage_data["advice"] is None
    assert triage_data["prescription"] is None
    assert triage_data["amendments"] == []
    assert triage_data["can_print_rx"] is False
    assert len(triage_data["attachments"]) == 1

    # TRIAGE blocked on notes/lock/amend/void
    assert client.patch(f"/api/v1/emr/encounters/{enc.id}/notes", json={"version": 1, "diagnosis": "X"}, headers=c["triage_headers"]).status_code == 403
    assert client.post(f"/api/v1/emr/encounters/{enc.id}/lock", headers=c["triage_headers"]).status_code == 403

    # Other STAFF_DOCTOR (doc_b) blocked on GET/vitals/notes/lock for doc_a's patient
    assert client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["doc_b_headers"]).status_code == 403
    assert client.put(f"/api/v1/emr/encounters/{enc.id}/vitals", json={"pulse_bpm": 70}, headers=c["doc_b_headers"]).status_code == 403
    assert client.patch(f"/api/v1/emr/encounters/{enc.id}/notes", json={"version": 1, "diagnosis": "X"}, headers=c["doc_b_headers"]).status_code == 403
    assert client.post(f"/api/v1/emr/encounters/{enc.id}/lock", headers=c["doc_b_headers"]).status_code == 403

    # Attending STAFF_DOCTOR (doc_a) sees full clinical context
    doc_get = client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["doc_a_headers"])
    assert doc_get.status_code == 200
    assert doc_get.json()["diagnosis"] == "Viral Fever"
    assert len(doc_get.json()["prescription"]["items"]) == 1

    # Lock encounter as doc_a -> triage can_print_rx becomes True, staff edits blocked
    assert client.post(f"/api/v1/emr/encounters/{enc.id}/lock", headers=c["doc_a_headers"]).status_code == 200
    triage_after_lock = client.get(f"/api/v1/emr/encounters/{enc.id}", headers=c["triage_headers"])
    assert triage_after_lock.status_code == 200
    assert triage_after_lock.json()["can_print_rx"] is True

    # Post-lock staff mutations blocked
    assert client.put(f"/api/v1/emr/encounters/{enc.id}/vitals", json={"pulse_bpm": 82}, headers=c["triage_headers"]).status_code == 403
    assert client.patch(f"/api/v1/emr/encounters/{enc.id}/notes", json={"version": 2, "diagnosis": "Changed"}, headers=c["doc_a_headers"]).status_code == 403

    # Non-owners blocked from amend/void
    for hdr_key in ("doc_a_headers", "triage_headers", "lab_headers", "pharma_headers"):
        assert (
            client.post(
                f"/api/v1/emr/encounters/{enc.id}/amend",
                json={"version": 2, "amendment_reason": "Trying", "diagnosis": "X"},
                headers=c[hdr_key],
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/emr/encounters/{enc.id}/void",
                json={"void_reason": "Trying"},
                headers=c[hdr_key],
            ).status_code
            == 403
        )


def test_clinic_timezone_midnight_boundary_and_cross_tenant_isolation(client, db_session):
    clinic_a = _seed_full_clinic(db_session, "clinic-a")
    clinic_b = _seed_full_clinic(db_session, "clinic-b")
    yesterday = get_clinic_today(clinic_a["tenant"]) - timedelta(days=1)

    past_draft = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic_a["tenant"].id,
        doctor_id=clinic_a["owner"].id,
        patient_id=clinic_a["patient_1"].id,
        attending_staff_id=clinic_a["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=yesterday,
        status="DRAFT",
    )
    db_session.add(past_draft)
    db_session.commit()

    # Yesterday's draft is blocked for STAFF_DOCTOR & TRIAGE, allowed for OWNER
    assert client.get(f"/api/v1/emr/encounters/{past_draft.id}", headers=clinic_a["doc_a_headers"]).status_code == 403
    assert client.put(f"/api/v1/emr/encounters/{past_draft.id}/vitals", json={"pulse_bpm": 75}, headers=clinic_a["triage_headers"]).status_code == 403
    assert client.patch(f"/api/v1/emr/encounters/{past_draft.id}/notes", json={"version": 1, "diagnosis": "Late note"}, headers=clinic_a["doc_a_headers"]).status_code == 403
    assert client.get(f"/api/v1/emr/encounters/{past_draft.id}", headers=clinic_a["owner_headers"]).status_code == 200
    assert client.patch(f"/api/v1/emr/encounters/{past_draft.id}/notes", json={"version": 1, "diagnosis": "Owner note"}, headers=clinic_a["owner_headers"]).status_code == 200

    # owner_portal scope is blocked on all EMR endpoints
    assert client.get(f"/api/v1/emr/encounters/{past_draft.id}", headers=clinic_a["owner_portal_headers"]).status_code == 403

    # Cross-tenant isolation returns 404 (never leaks existence)
    assert client.get(f"/api/v1/emr/encounters/{past_draft.id}", headers=clinic_b["owner_headers"]).status_code == 404
    assert client.put(f"/api/v1/emr/encounters/{past_draft.id}/vitals", json={"pulse_bpm": 75}, headers=clinic_b["owner_headers"]).status_code == 404
    assert client.patch(f"/api/v1/emr/encounters/{past_draft.id}/notes", json={"version": 2, "diagnosis": "X"}, headers=clinic_b["owner_headers"]).status_code == 404
    assert client.post(f"/api/v1/emr/encounters/{past_draft.id}/lock", headers=clinic_b["owner_headers"]).status_code == 404
    assert client.post(f"/api/v1/emr/encounters/{past_draft.id}/amend", json={"version": 2, "amendment_reason": "X"}, headers=clinic_b["owner_headers"]).status_code == 404
    assert client.post(f"/api/v1/emr/encounters/{past_draft.id}/void", json={"void_reason": "X"}, headers=clinic_b["owner_headers"]).status_code == 404

    # Cross-tenant patient_id or attending_staff_id returns 404 on POST /encounters
    assert (
        client.post(
            "/api/v1/emr/encounters",
            json={"visit_type": "WALK_IN", "patient_id": str(clinic_a["patient_1"].id)},
            headers=clinic_b["owner_headers"],
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/emr/encounters",
            json={
                "visit_type": "WALK_IN",
                "patient_id": str(clinic_b["patient_1"].id),
                "attending_staff_id": str(clinic_a["doc_a"].id),
            },
            headers=clinic_b["owner_headers"],
        ).status_code
        == 404
    )
