"""Integration and concurrency tests for Phase 1 /api/v1/patients backend."""

from concurrent.futures import ThreadPoolExecutor
from datetime import date, time, timedelta
import json
import uuid

from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core.emr_access import get_clinic_today
from app.core.security import create_access_token, hash_password
from app.models.appointment import Appointment
from app.models.audit_event import AuditEvent
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.emr import EmrEncounter
from app.models.patient import Patient
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.patient import PatientCreateRequest
from app.services import patient_service


def _create_clinic_with_staff(db_session, *, slug: str, timezone: str = "Asia/Kolkata"):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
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
        timezone=timezone,
    )
    db_session.add(tenant)
    db_session.flush()

    staff_doc = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Junior",
        role="Junior Doctor",
        speciality="General Physician",
        can_login=True,
        status="active",
        username=f"jrdoc@{slug}.gosmartclinic.com",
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
    db_session.add_all([staff_doc, triage_staff, lab_staff, pharmacist_staff])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "triage": triage_staff,
        "lab": lab_staff,
        "pharmacist": pharmacist_staff,
        "owner_headers": _owner_headers(owner, tenant, scope="tenant"),
        "owner_portal_headers": _owner_headers(owner, tenant, scope="owner_portal"),
        "staff_doc_headers": _staff_headers(staff_doc, tenant),
        "triage_headers": _staff_headers(triage_staff, tenant),
        "lab_headers": _staff_headers(lab_staff, tenant),
        "pharmacist_headers": _staff_headers(pharmacist_staff, tenant),
    }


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
        token_version=staff.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(staff.doctor_id)},
    )
    return {"Authorization": f"Bearer {token}"}


def test_patient_code_sequence_independent_across_tenants(client, db_session):
    clinic_a = _create_clinic_with_staff(db_session, slug="seq-a")
    clinic_b = _create_clinic_with_staff(db_session, slug="seq-b")

    res_a1 = client.post(
        "/api/v1/patients",
        json={"full_name": "Aarav One", "phone": "9876543210"},
        headers=clinic_a["owner_headers"],
    )
    res_a2 = client.post(
        "/api/v1/patients",
        json={"full_name": "Diya Two", "phone": "9876543211"},
        headers=clinic_a["owner_headers"],
    )
    res_b1 = client.post(
        "/api/v1/patients",
        json={"full_name": "Kabir B", "phone": "9876500001"},
        headers=clinic_b["owner_headers"],
    )

    assert res_a1.status_code == 201
    assert res_a2.status_code == 201
    assert res_b1.status_code == 201
    assert res_a1.json()["patient_code"] == "PT-0001"
    assert res_a2.json()["patient_code"] == "PT-0002"
    assert res_b1.json()["patient_code"] == "PT-0001"


def test_concurrent_patient_creation_allocates_unique_sequential_codes(tmp_path):
    db_file = tmp_path / "patient_code_concur.db"
    concur_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"timeout": 15, "check_same_thread": False},
    )

    @event.listens_for(concur_engine, "connect")
    def _enable_fk(dbapi_conn, _conn_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.close()

    Base.metadata.create_all(bind=concur_engine)
    ConcurSession = sessionmaker(autocommit=False, autoflush=False, bind=concur_engine)

    seed_db = ConcurSession()
    try:
        owner = Doctor(
            id=uuid.uuid4(),
            email="concur.owner@example.com",
            full_name="Dr. Concur",
            auth_provider="email",
            hashed_password=hash_password("StrongPass@123"),
            is_active=True,
            email_verified=True,
            onboarding_completed=True,
        )
        seed_db.add(owner)
        seed_db.flush()
        tenant = Tenant(
            id=uuid.uuid4(),
            doctor_id=owner.id,
            slug="concur-clinic",
            clinic_name="Concur Clinic",
            status="active",
        )
        seed_db.add(tenant)
        seed_db.commit()
        owner_id = owner.id
        tenant_id = tenant.id
    finally:
        seed_db.close()

    def _create_one(idx: int) -> str:
        thread_db = ConcurSession()
        try:
            doc = thread_db.query(Doctor).filter(Doctor.id == owner_id).first()
            doc._is_staff = False
            doc._token_scope = "tenant"
            doc._jwt_tenant_id = tenant_id
            payload = PatientCreateRequest(
                full_name=f"Concurrent Patient {idx}",
                phone=f"98765001{idx:02d}",
            )
            created = patient_service.create_patient(db=thread_db, current_doctor=doc, payload=payload)
            return created.patient_code
        finally:
            thread_db.close()

    with ThreadPoolExecutor(max_workers=4) as pool:
        codes = list(pool.map(_create_one, range(8)))

    assert len(set(codes)) == 8
    assert sorted(codes) == [f"PT-{i:04d}" for i in range(1, 9)]
    concur_engine.dispose()


def test_shared_family_phone_soft_duplicate_and_lightweight_lookup(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="lookup-clinic")

    # Register first family member with formatted phone
    r1 = client.post(
        "/api/v1/patients",
        json={
            "full_name": "Rahul Sharma",
            "phone": "+91 98765-43210",
            "age_years": 34,
            "gender": "Male",
            "blood_group": "B+",
            "address": "12 MG Road",
            "allergies_status": "RECORDED",
            "allergies": ["Penicillin"],
            "chronic_conditions": ["Hypertension"],
            "medical_history_notes": "Sensitive clinical note",
        },
        headers=clinic["owner_headers"],
    )
    assert r1.status_code == 201
    assert r1.json()["duplicate_warning"] is None

    # Shared family phone with different name -> allowed, no duplicate warning
    r2 = client.post(
        "/api/v1/patients",
        json={
            "full_name": "Priya Sharma",
            "phone": "9876543210",
            "age_years": 31,
            "gender": "Female",
        },
        headers=clinic["triage_headers"],
    )
    assert r2.status_code == 201
    assert r2.json()["duplicate_warning"] is None

    # Inactive patient with same phone must be excluded from lookup
    r3 = client.post(
        "/api/v1/patients",
        json={"full_name": "Inactive Relative", "phone": "9876543210"},
        headers=clinic["owner_headers"],
    )
    assert r3.status_code == 201
    deact = client.patch(
        f"/api/v1/patients/{r3.json()['id']}/deactivate",
        headers=clinic["owner_headers"],
    )
    assert deact.status_code == 200
    assert deact.json()["is_active"] is False

    # Lookup by 10-digit phone variant matches +91 stored phone & omits clinical fields
    lookup = client.get(
        "/api/v1/patients/lookup",
        params={"phone": "9876543210", "name": "rahul sharma"},
        headers=clinic["triage_headers"],
    )
    assert lookup.status_code == 200
    body = lookup.json()
    assert body["has_exact_duplicate"] is True
    names = [item["full_name"] for item in body["items"]]
    assert names == ["Rahul Sharma", "Priya Sharma"]
    assert "Inactive Relative" not in names

    # Verify strictly non-clinical projection
    first_item = body["items"][0]
    for forbidden_key in (
        "chronic_conditions",
        "medical_history_notes",
        "allergies",
        "allergies_status",
        "emergency_contact",
    ):
        assert forbidden_key not in first_item

    # Lookup with formatted phone variant when searching exact duplicate
    lookup_fmt = client.get(
        "/api/v1/patients/lookup",
        params={"phone": "+91 98765-43210", "name": "PRIYA SHARMA"},
        headers=clinic["owner_headers"],
    )
    assert lookup_fmt.status_code == 200
    assert lookup_fmt.json()["has_exact_duplicate"] is True

    # Creating exact phone + case-insensitive name sets duplicate_warning without 409
    r_dup = client.post(
        "/api/v1/patients",
        json={"full_name": "rahul sharma", "phone": "9876543210"},
        headers=clinic["triage_headers"],
    )
    assert r_dup.status_code == 201
    assert r_dup.json()["duplicate_warning"] is not None
    assert "PT-0001" in r_dup.json()["duplicate_warning"]


def test_five_role_rbac_matrix_field_patch_and_triage_redaction(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="rbac-emr")
    clinic_b = _create_clinic_with_staff(db_session, slug="foreign-emr")
    clinic_today = get_clinic_today(clinic["tenant"])

    created = client.post(
        "/api/v1/patients",
        json={
            "full_name": "Ananya Iyer",
            "phone": "9988776655",
            "age_years": 29,
            "gender": "Female",
            "blood_group": "O+",
            "allergies_status": "RECORDED",
            "allergies": ["Sulfa"],
            "chronic_conditions": ["Asthma"],
            "medical_history_notes": "Uses inhaler PRN",
        },
        headers=clinic["owner_headers"],
    )
    assert created.status_code == 201
    pid = created.json()["id"]

    # owner_portal scope token -> 403 across all patient routes
    for method, url, kw in [
        ("get", "/api/v1/patients", {}),
        ("get", "/api/v1/patients/lookup?phone=9988776655", {}),
        ("post", "/api/v1/patients", {"json": {"full_name": "X", "phone": "9988776600"}}),
        ("get", f"/api/v1/patients/{pid}", {}),
        ("patch", f"/api/v1/patients/{pid}", {"json": {"full_name": "Updated"}}),
        ("patch", f"/api/v1/patients/{pid}/deactivate", {}),
    ]:
        resp = getattr(client, method)(url, headers=clinic["owner_portal_headers"], **kw)
        assert resp.status_code == 403

    # LAB_TECH and PHARMACIST -> 403 on all endpoints (including nonexistent UUIDs: no existence oracle)
    nonexistent_pid = str(uuid.uuid4())
    for bad_headers in (clinic["lab_headers"], clinic["pharmacist_headers"]):
        assert client.get("/api/v1/patients", headers=bad_headers).status_code == 403
        assert (
            client.get("/api/v1/patients/lookup", params={"phone": "9988776655"}, headers=bad_headers).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/patients",
                json={"full_name": "Blocked", "phone": "9988776611"},
                headers=bad_headers,
            ).status_code
            == 403
        )
        assert client.get(f"/api/v1/patients/{pid}", headers=bad_headers).status_code == 403
        assert client.get(f"/api/v1/patients/{nonexistent_pid}", headers=bad_headers).status_code == 403
        assert (
            client.patch(
                f"/api/v1/patients/{pid}",
                json={"blood_group": "A+"},
                headers=bad_headers,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/v1/patients/{nonexistent_pid}",
                json={"blood_group": "A+"},
                headers=bad_headers,
            ).status_code
            == 403
        )
        assert client.patch(f"/api/v1/patients/{pid}/deactivate", headers=bad_headers).status_code == 403

    # TRIAGE: blocked on directory & deactivate & setting chronic/history; allowed lookup/create/demographics+allergy
    assert client.get("/api/v1/patients", headers=clinic["triage_headers"]).status_code == 403
    assert client.patch(f"/api/v1/patients/{pid}/deactivate", headers=clinic["triage_headers"]).status_code == 403
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Blocked Chronic", "phone": "9988776622", "chronic_conditions": ["Asthma"]},
            headers=clinic["triage_headers"],
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Blocked Notes", "phone": "9988776623", "medical_history_notes": "Notes"},
            headers=clinic["triage_headers"],
        ).status_code
        == 403
    )

    triage_read = client.get(f"/api/v1/patients/{pid}", headers=clinic["triage_headers"])
    assert triage_read.status_code == 200
    assert triage_read.json()["allergies"] == ["Sulfa"]
    assert triage_read.json()["chronic_conditions"] == []
    assert triage_read.json()["medical_history_notes"] is None
    assert triage_read.json()["can_edit_demographics"] is True
    assert triage_read.json()["can_edit_clinical_background"] is False
    assert triage_read.json()["can_view_timeline"] is False

    # TRIAGE PATCH demographics + blood_group + allergies allowed; chronic/notes -> 403
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"blood_group": "AB+", "address": "New Street", "allergies": ["Sulfa", "Latex"], "allergies_status": "RECORDED"},
            headers=clinic["triage_headers"],
        ).status_code
        == 200
    )
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"chronic_conditions": ["COPD"]},
            headers=clinic["triage_headers"],
        ).status_code
        == 403
    )
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"medical_history_notes": "Attempt overwrite"},
            headers=clinic["triage_headers"],
        ).status_code
        == 403
    )

    # STAFF_DOCTOR: blocked on directory, lookup, create, deactivate; blocked on profile/patch without active visit today
    assert client.get("/api/v1/patients", headers=clinic["staff_doc_headers"]).status_code == 403
    assert (
        client.get(
            "/api/v1/patients/lookup",
            params={"phone": "9988776655"},
            headers=clinic["staff_doc_headers"],
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Blocked Doc", "phone": "9988776624"},
            headers=clinic["staff_doc_headers"],
        ).status_code
        == 403
    )
    assert client.patch(f"/api/v1/patients/{pid}/deactivate", headers=clinic["staff_doc_headers"]).status_code == 403
    assert client.get(f"/api/v1/patients/{pid}", headers=clinic["staff_doc_headers"]).status_code == 403
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"chronic_conditions": ["Migraine"]},
            headers=clinic["staff_doc_headers"],
        ).status_code
        == 403
    )

    # Assign an appointment to STAFF_DOCTOR on clinic_today -> now profile-read & clinical PATCH allowed, demographics -> 403
    appt_today = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=uuid.UUID(pid),
        patient_name="Ananya Iyer",
        date=clinic_today,
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(appt_today)
    db_session.commit()

    doc_read = client.get(f"/api/v1/patients/{pid}", headers=clinic["staff_doc_headers"])
    assert doc_read.status_code == 200
    assert doc_read.json()["chronic_conditions"] == ["Asthma"]
    assert doc_read.json()["medical_history_notes"] == "Uses inhaler PRN"
    assert doc_read.json()["can_edit_demographics"] is False
    assert doc_read.json()["can_edit_clinical_background"] is True

    doc_patch_clinical = client.patch(
        f"/api/v1/patients/{pid}",
        json={"chronic_conditions": ["Asthma", "Allergic Rhinitis"], "medical_history_notes": "Updated clinical note"},
        headers=clinic["staff_doc_headers"],
    )
    assert doc_patch_clinical.status_code == 200
    assert doc_patch_clinical.json()["chronic_conditions"] == ["Asthma", "Allergic Rhinitis"]

    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"full_name": "Should Fail"},
            headers=clinic["staff_doc_headers"],
        ).status_code
        == 403
    )

    # Cross-tenant isolation -> 404 (fail closed)
    assert client.get(f"/api/v1/patients/{pid}", headers=clinic_b["owner_headers"]).status_code == 404
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"full_name": "Cross Tenant"},
            headers=clinic_b["owner_headers"],
        ).status_code
        == 404
    )
    assert client.patch(f"/api/v1/patients/{pid}/deactivate", headers=clinic_b["owner_headers"]).status_code == 404
    assert client.get("/api/v1/patients", headers=clinic_b["owner_headers"]).json()["items"] == []


def test_schema_and_allergy_invariants(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="schema-inv")

    # Non-empty allergies with default UNASSESSED or explicit NKDA -> 422
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Bad Allergy 1", "phone": "9876543210", "allergies": ["Peanuts"]},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={
                "full_name": "Bad Allergy 2",
                "phone": "9876543210",
                "allergies_status": "NKDA",
                "allergies": ["Peanuts"],
            },
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    # Negative age, blank full_name, invalid gender, short phone -> 422
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Neg Age", "phone": "9876543210", "age_years": -1},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "   ", "phone": "9876543210"},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Bad Gender", "phone": "9876543210", "gender": "Unknown"},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/patients",
            json={"full_name": "Short Phone", "phone": "12345"},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )

    ok = client.post(
        "/api/v1/patients",
        json={
            "full_name": "Valid Allergy",
            "phone": "9876543210",
            "allergies_status": "RECORDED",
            "allergies": ["Penicillin"],
        },
        headers=clinic["owner_headers"],
    )
    assert ok.status_code == 201
    pid = ok.json()["id"]

    # Switching to NKDA without clearing allergies -> 422; clearing allergies -> 200
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={"allergies_status": "NKDA"},
            headers=clinic["owner_headers"],
        ).status_code
        == 422
    )
    cleared = client.patch(
        f"/api/v1/patients/{pid}",
        json={"allergies_status": "NKDA", "allergies": []},
        headers=clinic["owner_headers"],
    )
    assert cleared.status_code == 200
    assert cleared.json()["allergies_status"] == "NKDA"
    assert cleared.json()["allergies"] == []


def test_deactivate_guards_booked_and_draft_and_never_hard_deletes(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="deact-emr")
    clinic_today = get_clinic_today(clinic["tenant"])

    res = client.post(
        "/api/v1/patients",
        json={"full_name": "Guard Patient", "phone": "9123456780"},
        headers=clinic["owner_headers"],
    )
    assert res.status_code == 201
    pid = uuid.UUID(res.json()["id"])

    appt = Appointment(
        id=uuid.uuid4(),
        doctor_id=clinic["owner"].id,
        tenant_id=clinic["tenant"].id,
        staff_id=clinic["staff_doc"].id,
        patient_id=pid,
        patient_name="Guard Patient",
        date=clinic_today,
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    blocked_appt = client.patch(
        f"/api/v1/patients/{pid}/deactivate",
        headers=clinic["owner_headers"],
    )
    assert blocked_appt.status_code == 400

    appt.status = "COMPLETED"
    enc = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=pid,
        appointment_id=appt.id,
        attending_staff_id=clinic["staff_doc"].id,
        visit_type="APPOINTMENT",
        visit_date=clinic_today,
        status="DRAFT",
    )
    db_session.add(enc)
    db_session.commit()

    blocked_draft = client.patch(
        f"/api/v1/patients/{pid}/deactivate",
        headers=clinic["owner_headers"],
    )
    assert blocked_draft.status_code == 400

    enc.status = "LOCKED"
    db_session.commit()

    ok = client.patch(
        f"/api/v1/patients/{pid}/deactivate",
        headers=clinic["owner_headers"],
    )
    assert ok.status_code == 200
    assert ok.json()["is_active"] is False

    # Confirm row still exists in DB (never hard-deleted)
    db_row = db_session.query(Patient).filter(Patient.id == pid).first()
    assert db_row is not None
    assert db_row.is_active is False


def test_audit_events_actor_attribution_and_zero_phi(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="audit-emr")

    phi_strings = [
        "Secret Patient Name",
        "9999888877",
        "Secret Street Address 42",
        "Secret Peanut Allergy",
        "Secret Diabetes History",
        "Secret Clinical History Paragraph",
    ]

    create_res = client.post(
        "/api/v1/patients",
        json={
            "full_name": "Secret Patient Name",
            "phone": "9999888877",
            "address": "Secret Street Address 42",
            "allergies_status": "RECORDED",
            "allergies": ["Secret Peanut Allergy"],
        },
        headers=clinic["triage_headers"],
    )
    assert create_res.status_code == 201
    pid = create_res.json()["id"]

    # Triage updates address
    upd_triage = client.patch(
        f"/api/v1/patients/{pid}",
        json={"address": "Updated Secret Address 99"},
        headers=clinic["triage_headers"],
    )
    assert upd_triage.status_code == 200

    # Owner reads profile -> EMR_VIEWED, updates chronic -> PATIENT_UPDATED, deactivates -> PATIENT_DEACTIVATED
    assert client.get(f"/api/v1/patients/{pid}", headers=clinic["owner_headers"]).status_code == 200
    assert (
        client.patch(
            f"/api/v1/patients/{pid}",
            json={
                "chronic_conditions": ["Secret Diabetes History"],
                "medical_history_notes": "Secret Clinical History Paragraph",
            },
            headers=clinic["owner_headers"],
        ).status_code
        == 200
    )
    assert client.patch(f"/api/v1/patients/{pid}/deactivate", headers=clinic["owner_headers"]).status_code == 200

    events = (
        db_session.query(AuditEvent)
        .filter(AuditEvent.tenant_id == clinic["tenant"].id)
        .order_by(AuditEvent.created_at.asc())
        .all()
    )
    actions = [e.action for e in events]
    assert actions == [
        "PATIENT_CREATED",
        "PATIENT_UPDATED",
        "EMR_VIEWED",
        "PATIENT_UPDATED",
        "PATIENT_DEACTIVATED",
    ]

    # Verify staff actor attribution vs owner actor attribution
    assert events[0].actor_type == "staff"
    assert events[0].actor_id == clinic["triage"].id
    assert events[1].actor_type == "staff"
    assert events[1].actor_id == clinic["triage"].id
    assert events[1].metadata_json["changed_fields"] == ["address"]

    assert events[2].actor_type == "doctor"
    assert events[2].actor_id == clinic["owner"].id
    assert events[3].actor_type == "doctor"
    assert events[3].actor_id == clinic["owner"].id
    assert events[3].metadata_json["changed_fields"] == [
        "chronic_conditions",
        "medical_history_notes",
    ]
    assert events[4].actor_type == "doctor"
    assert events[4].actor_id == clinic["owner"].id

    for evt in events:
        serialized = json.dumps(evt.metadata_json or {})
        for phi in phi_strings:
            assert phi not in serialized
            assert phi.lower() not in serialized.lower()


def test_admin_directory_stats_filters_and_bounded_query_count(client, db_session):
    clinic = _create_clinic_with_staff(db_session, slug="dir-emr", timezone="Asia/Kolkata")
    clinic_today = get_clinic_today(clinic["tenant"])

    # Create 6 active patients + 1 inactive patient
    pids = []
    for i in range(6):
        r = client.post(
            "/api/v1/patients",
            json={
                "full_name": f"Directory Patient {i}",
                "phone": f"980000000{i}",
                "chronic_conditions": ["Hypertension"] if i % 2 == 0 else ["Asthma"],
            },
            headers=clinic["owner_headers"],
        )
        assert r.status_code == 201
        pids.append(uuid.UUID(r.json()["id"]))

    inactive_res = client.post(
        "/api/v1/patients",
        json={"full_name": "Dormant Patient", "phone": "9800000099"},
        headers=clinic["owner_headers"],
    )
    assert client.patch(
        f"/api/v1/patients/{inactive_res.json()['id']}/deactivate",
        headers=clinic["owner_headers"],
    ).status_code == 200

    # Add today's encounters (1 DRAFT, 1 LOCKED, 1 VOIDED) + yesterday LOCKED
    db_session.add_all(
        [
            EmrEncounter(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                doctor_id=clinic["owner"].id,
                patient_id=pids[0],
                attending_staff_id=clinic["staff_doc"].id,
                visit_type="WALK_IN",
                visit_date=clinic_today,
                status="DRAFT",
            ),
            EmrEncounter(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                doctor_id=clinic["owner"].id,
                patient_id=pids[1],
                attending_staff_id=clinic["staff_doc"].id,
                visit_type="WALK_IN",
                visit_date=clinic_today,
                status="LOCKED",
            ),
            EmrEncounter(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                doctor_id=clinic["owner"].id,
                patient_id=pids[2],
                attending_staff_id=clinic["staff_doc"].id,
                visit_type="WALK_IN",
                visit_date=clinic_today,
                status="VOIDED",
            ),
            EmrEncounter(
                id=uuid.uuid4(),
                tenant_id=clinic["tenant"].id,
                doctor_id=clinic["owner"].id,
                patient_id=pids[0],
                attending_staff_id=clinic["staff_doc"].id,
                visit_type="WALK_IN",
                visit_date=clinic_today - timedelta(days=1),
                status="LOCKED",
            ),
        ]
    )
    db_session.commit()

    # Count SQL statements executed during directory endpoint
    bind = db_session.get_bind()
    sql_count = {"count": 0}

    def _count_sql(_conn, _cursor, _statement, _parameters, _context, _executemany):
        sql_count["count"] += 1

    event.listen(bind, "before_cursor_execute", _count_sql)
    try:
        resp = client.get(
            "/api/v1/patients",
            params={"page": 1, "page_size": 4},
            headers=clinic["owner_headers"],
        )
    finally:
        event.remove(bind, "before_cursor_execute", _count_sql)

    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 6
    assert len(data["items"]) == 4
    assert data["stats"] == {
        "total_patients": 6,
        "visits_today": 2,  # excludes VOIDED
        "open_drafts_count": 1,
    }
    # Auth (doctor + tenant) + paginated query + count + stats <= 8 statements total (O(1))
    assert sql_count["count"] <= 8

    # Filter checks: has_open_draft, chronic_condition, include_inactive, q by patient_code
    draft_only = client.get(
        "/api/v1/patients",
        params={"has_open_draft": "true"},
        headers=clinic["owner_headers"],
    )
    assert draft_only.status_code == 200
    assert draft_only.json()["total"] == 1
    assert draft_only.json()["items"][0]["id"] == str(pids[0])
    assert draft_only.json()["items"][0]["total_visits"] == 2
    assert draft_only.json()["items"][0]["has_open_draft"] is True

    htn_only = client.get(
        "/api/v1/patients",
        params={"chronic_condition": "Hypertension"},
        headers=clinic["owner_headers"],
    )
    assert htn_only.status_code == 200
    assert htn_only.json()["total"] == 3

    with_inactive = client.get(
        "/api/v1/patients",
        params={"include_inactive": "true"},
        headers=clinic["owner_headers"],
    )
    assert with_inactive.status_code == 200
    assert with_inactive.json()["total"] == 7

    by_code = client.get(
        "/api/v1/patients",
        params={"q": "PT-0001"},
        headers=clinic["owner_headers"],
    )
    assert by_code.status_code == 200
    assert by_code.json()["total"] == 1
    assert by_code.json()["items"][0]["patient_code"] == "PT-0001"

    # Alphanumeric query with trailing digits must not match unrelated phone numbers
    alnum_no_phone_match = client.get(
        "/api/v1/patients",
        params={"q": "Directory 0001"},
        headers=clinic["owner_headers"],
    )
    assert alnum_no_phone_match.status_code == 200
    assert alnum_no_phone_match.json()["total"] == 0

    # Formatted phone query still matches normalized stored phone digits
    by_formatted_phone = client.get(
        "/api/v1/patients",
        params={"q": "+91 98000-00001"},
        headers=clinic["owner_headers"],
    )
    assert by_formatted_phone.status_code == 200
    assert by_formatted_phone.json()["total"] == 1
    assert by_formatted_phone.json()["items"][0]["patient_code"] == "PT-0002"
