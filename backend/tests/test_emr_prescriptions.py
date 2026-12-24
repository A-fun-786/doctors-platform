"""Integration tests for EMR prescriptions, repeat last Rx, and medicine autocomplete."""

from datetime import datetime, timedelta, timezone
import uuid

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.core.emr_access import get_clinic_today
from app.core.security import create_access_token, hash_password
from app.models import (
    Doctor,
    EmrEncounter,
    EmrPrescription,
    EmrPrescriptionItem,
    InventoryCatalogueItem,
    InventoryItem,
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


def _seed_clinic(db_session, slug: str):
    owner = Doctor(
        id=uuid.uuid4(),
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        qualification="MBBS, MD",
        registration_number=f"NMC-{slug}-1",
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
    triage = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Nurse Priya",
        role="Nurse",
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
    patient = Patient(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code=f"PT-{slug}-1",
        full_name="Asha Verma",
        phone="9876500111",
        allergies_status="NKDA",
        is_active=True,
    )
    db_session.add_all([doc_a, doc_b, triage, lab, pharmacist, patient])
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "doc_a": doc_a,
        "doc_b": doc_b,
        "triage": triage,
        "lab": lab,
        "pharmacist": pharmacist,
        "patient": patient,
        "owner_headers": _headers_for_doctor(owner, tenant),
        "doc_a_headers": _headers_for_staff(doc_a, tenant),
        "doc_b_headers": _headers_for_staff(doc_b, tenant),
        "triage_headers": _headers_for_staff(triage, tenant),
        "lab_headers": _headers_for_staff(lab, tenant),
        "pharma_headers": _headers_for_staff(pharmacist, tenant),
    }


def _create_walkin_encounter(client, headers, patient_id, attending_staff_id=None):
    payload = {
        "visit_type": "WALK_IN",
        "patient_id": str(patient_id),
    }
    if attending_staff_id is not None:
        payload["attending_staff_id"] = str(attending_staff_id)
    res = client.post("/api/v1/emr/encounters", json=payload, headers=headers)
    assert res.status_code == 201, res.text
    return res.json()


def test_upsert_prescription_snapshots_credentials_and_preserves_version(client, db_session):
    c1 = _seed_clinic(db_session, "rx-c1")
    c2 = _seed_clinic(db_session, "rx-c2")

    local_med = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c1["owner"].id,
        tenant_id=c1["tenant"].id,
        name="Paracetamol 500mg",
        category="Medicines",
        unit="Strip",
        generic_name="Paracetamol",
        strength="500mg",
        is_active=True,
    )
    inactive_med = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c1["owner"].id,
        tenant_id=c1["tenant"].id,
        name="Old Paracetamol",
        category="Medicines",
        unit="Strip",
        is_active=False,
    )
    foreign_med = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c2["owner"].id,
        tenant_id=c2["tenant"].id,
        name="Foreign Med",
        category="Medicines",
        unit="Strip",
        is_active=True,
    )
    db_session.add_all([local_med, inactive_med, foreign_med])
    db_session.commit()

    # 1. Draft assigned to doc_a: even if OWNER writes Rx, prescriber snapshot comes from doc_a.
    staff_enc = _create_walkin_encounter(
        client,
        c1["owner_headers"],
        c1["patient"].id,
        attending_staff_id=c1["doc_a"].id,
    )
    initial_version = staff_enc["version"]

    rx_payload = {
        "general_instructions": "Drink warm water and rest.",
        "items": [
            {
                "inventory_item_id": None,
                "medicine_name": "Custom Vitamin C Chewable",
                "dosage": "500mg",
                "frequency": "1-0-0",
                "meal_timing": "After Food",
                "duration": "7 days",
                "notes": "Chew well",
                "sort_order": 10,
            },
            {
                "inventory_item_id": str(local_med.id),
                "medicine_name": "Paracetamol 500mg",
                "dosage": "1 tab",
                "frequency": "1-0-1",
                "meal_timing": "Before Food",
                "duration": "3 days",
                "sort_order": 2,
            },
        ],
    }
    res = client.put(
        f"/api/v1/emr/encounters/{staff_enc['id']}/prescription",
        json=rx_payload,
        headers=c1["owner_headers"],
    )
    assert res.status_code == 200, res.text
    rx_data = res.json()
    assert rx_data["prescribed_by_id"] == str(c1["doc_a"].id)
    assert rx_data["prescribed_by_name"] == c1["doc_a"].full_name
    assert rx_data["prescribed_by_qualification"] == "MBBS"
    assert rx_data["prescribed_by_registration_no"] == c1["doc_a"].registration_number
    assert rx_data["general_instructions"] == "Drink warm water and rest."
    # Ordered by sort_order ASC (2 before 10)
    assert [it["medicine_name"] for it in rx_data["items"]] == [
        "Paracetamol 500mg",
        "Custom Vitamin C Chewable",
    ]
    assert rx_data["items"][0]["inventory_item_id"] == str(local_med.id)
    assert rx_data["items"][1]["inventory_item_id"] is None

    # 2. Encounter.version must NOT be incremented by PUT /prescription so PATCH /notes succeeds.
    notes_res = client.patch(
        f"/api/v1/emr/encounters/{staff_enc['id']}/notes",
        json={"version": initial_version, "chief_complaint": "Mild fever"},
        headers=c1["doc_a_headers"],
    )
    assert notes_res.status_code == 200, notes_res.text
    assert notes_res.json()["version"] == initial_version + 1
    assert len(notes_res.json()["prescription"]["items"]) == 2

    # 3. Empty items list clears prescription items cleanly.
    clear_res = client.put(
        f"/api/v1/emr/encounters/{staff_enc['id']}/prescription",
        json={"general_instructions": None, "items": []},
        headers=c1["doc_a_headers"],
    )
    assert clear_res.status_code == 200, clear_res.text
    assert clear_res.json()["items"] == []

    # 4. Owner-attended draft (attending_staff_id=None) snapshots owner Doctor credentials.
    owner_enc = _create_walkin_encounter(client, c1["owner_headers"], c1["patient"].id)
    owner_rx = client.put(
        f"/api/v1/emr/encounters/{owner_enc['id']}/prescription",
        json={
            "items": [
                {
                    "medicine_name": "Cetirizine 10mg",
                    "frequency": "0-0-1",
                    "meal_timing": "Anytime",
                    "duration": "5 days",
                }
            ]
        },
        headers=c1["owner_headers"],
    )
    assert owner_rx.status_code == 200, owner_rx.text
    assert owner_rx.json()["prescribed_by_id"] == str(c1["owner"].id)
    assert owner_rx.json()["prescribed_by_qualification"] == "MBBS, MD"
    assert owner_rx.json()["prescribed_by_registration_no"] == c1["owner"].registration_number

    # 5. Foreign-tenant and inactive inventory_item_id rejected with 400.
    bad_foreign = client.put(
        f"/api/v1/emr/encounters/{owner_enc['id']}/prescription",
        json={"items": [{"inventory_item_id": str(foreign_med.id), "medicine_name": "Foreign Med"}]},
        headers=c1["owner_headers"],
    )
    assert bad_foreign.status_code == 400

    bad_inactive = client.put(
        f"/api/v1/emr/encounters/{owner_enc['id']}/prescription",
        json={"items": [{"inventory_item_id": str(inactive_med.id), "medicine_name": "Old"}]},
        headers=c1["owner_headers"],
    )
    assert bad_inactive.status_code == 400

    # 6. Validation checks: invalid meal_timing, negative sort_order, blank medicine_name -> 422.
    for invalid_item in (
        {"medicine_name": "   "},
        {"medicine_name": "Med", "meal_timing": "With Coffee"},
        {"medicine_name": "Med", "sort_order": -1},
    ):
        bad_val = client.put(
            f"/api/v1/emr/encounters/{owner_enc['id']}/prescription",
            json={"items": [invalid_item]},
            headers=c1["owner_headers"],
        )
        assert bad_val.status_code == 422


def test_prescription_and_autocomplete_rbac(client, db_session):
    c1 = _seed_clinic(db_session, "rx-rbac-1")
    c2 = _seed_clinic(db_session, "rx-rbac-2")
    clinic_today = get_clinic_today(c1["tenant"])

    enc_a = _create_walkin_encounter(
        client, c1["owner_headers"], c1["patient"].id, attending_staff_id=c1["doc_a"].id
    )
    yesterday_enc = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c1["tenant"].id,
        doctor_id=c1["owner"].id,
        patient_id=c1["patient"].id,
        attending_staff_id=c1["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=clinic_today - timedelta(days=1),
        status="DRAFT",
    )
    db_session.add(yesterday_enc)
    db_session.commit()

    payload = {"items": [{"medicine_name": "Amoxicillin 500mg"}]}

    # Non-doctors blocked from PUT /prescription and GET /medicines/autocomplete
    for non_doc_headers in (c1["triage_headers"], c1["lab_headers"], c1["pharma_headers"]):
        r_put = client.put(
            f"/api/v1/emr/encounters/{enc_a['id']}/prescription",
            json=payload,
            headers=non_doc_headers,
        )
        assert r_put.status_code == 403

        r_auto = client.get(
            "/api/v1/emr/medicines/autocomplete?q=amox",
            headers=non_doc_headers,
        )
        assert r_auto.status_code == 403

    # Unassigned staff doctor and non-today draft blocked for staff doctor
    assert (
        client.put(
            f"/api/v1/emr/encounters/{enc_a['id']}/prescription",
            json=payload,
            headers=c1["doc_b_headers"],
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/emr/encounters/{yesterday_enc.id}/prescription",
            json=payload,
            headers=c1["doc_a_headers"],
        ).status_code
        == 403
    )

    # Cross-tenant encounter returns 404
    assert (
        client.put(
            f"/api/v1/emr/encounters/{enc_a['id']}/prescription",
            json=payload,
            headers=c2["owner_headers"],
        ).status_code
        == 404
    )

    # Lock encounter: staff doctor gets 403, owner gets 400
    lock_res = client.post(
        f"/api/v1/emr/encounters/{enc_a['id']}/lock",
        headers=c1["doc_a_headers"],
    )
    assert lock_res.status_code == 200
    assert (
        client.put(
            f"/api/v1/emr/encounters/{enc_a['id']}/prescription",
            json=payload,
            headers=c1["doc_a_headers"],
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/emr/encounters/{enc_a['id']}/prescription",
            json=payload,
            headers=c1["owner_headers"],
        ).status_code
        == 400
    )


def test_last_prescription_returns_latest_locked_or_amended_only(client, db_session):
    c1 = _seed_clinic(db_session, "rx-last-1")
    c2 = _seed_clinic(db_session, "rx-last-2")
    clinic_today = get_clinic_today(c1["tenant"])

    # Empty state when patient has no prior LOCKED/AMENDED prescription
    empty_res = client.get(
        f"/api/v1/emr/patients/{c1['patient'].id}/last-prescription",
        headers=c1["owner_headers"],
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["has_previous"] is False
    assert empty_res.json()["items"] == []

    # Seed older LOCKED, newer AMENDED, and even newer VOIDED + DRAFT encounters
    def _make_enc_with_rx(days_ago: int, status_val: str, med_name: str):
        enc = EmrEncounter(
            id=uuid.uuid4(),
            tenant_id=c1["tenant"].id,
            doctor_id=c1["owner"].id,
            patient_id=c1["patient"].id,
            visit_type="WALK_IN",
            visit_date=clinic_today - timedelta(days=days_ago),
            status=status_val,
        )
        db_session.add(enc)
        db_session.flush()
        rx = EmrPrescription(
            id=uuid.uuid4(),
            tenant_id=c1["tenant"].id,
            encounter_id=enc.id,
            patient_id=c1["patient"].id,
            prescribed_by_id=c1["owner"].id,
            prescribed_by_name=c1["owner"].full_name,
            general_instructions=f"Instr {med_name}",
        )
        db_session.add(rx)
        db_session.flush()
        db_session.add(
            EmrPrescriptionItem(
                id=uuid.uuid4(),
                tenant_id=c1["tenant"].id,
                prescription_id=rx.id,
                medicine_name=med_name,
                dosage="500mg",
                frequency="1-0-1",
                meal_timing="After Food",
                duration="5 days",
                sort_order=0,
            )
        )
        return enc, rx

    _old_locked, _ = _make_enc_with_rx(10, "LOCKED", "Older Locked Med")
    latest_amended, latest_rx = _make_enc_with_rx(3, "AMENDED", "Latest Amended Med")
    _voided, _ = _make_enc_with_rx(1, "VOIDED", "Voided Med")
    draft_today = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c1["tenant"].id,
        doctor_id=c1["owner"].id,
        patient_id=c1["patient"].id,
        attending_staff_id=c1["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=clinic_today,
        status="DRAFT",
    )
    db_session.add(draft_today)
    db_session.flush()
    draft_rx = EmrPrescription(
        id=uuid.uuid4(),
        tenant_id=c1["tenant"].id,
        encounter_id=draft_today.id,
        patient_id=c1["patient"].id,
    )
    db_session.add(draft_rx)
    db_session.flush()
    db_session.add(
        EmrPrescriptionItem(
            id=uuid.uuid4(),
            tenant_id=c1["tenant"].id,
            prescription_id=draft_rx.id,
            medicine_name="Today Draft Med",
            sort_order=0,
        )
    )
    db_session.commit()

    # Owner and assigned Staff Doctor today can read latest AMENDED Rx
    for headers in (c1["owner_headers"], c1["doc_a_headers"]):
        res = client.get(
            f"/api/v1/emr/patients/{c1['patient'].id}/last-prescription",
            headers=headers,
        )
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["has_previous"] is True
        assert body["source_encounter_id"] == str(latest_amended.id)
        assert body["general_instructions"] == "Instr Latest Amended Med"
        assert [it["medicine_name"] for it in body["items"]] == ["Latest Amended Med"]

    # Unassigned Staff Doctor and non-doctors are blocked (403); cross-tenant gets 404
    for blocked_headers in (
        c1["doc_b_headers"],
        c1["triage_headers"],
        c1["lab_headers"],
        c1["pharma_headers"],
    ):
        assert (
            client.get(
                f"/api/v1/emr/patients/{c1['patient'].id}/last-prescription",
                headers=blocked_headers,
            ).status_code
            == 403
        )
    assert (
        client.get(
            f"/api/v1/emr/patients/{c1['patient'].id}/last-prescription",
            headers=c2["owner_headers"],
        ).status_code
        == 404
    )

    # Copying into today's draft leaves historical prescription untouched
    copy_res = client.put(
        f"/api/v1/emr/encounters/{draft_today.id}/prescription",
        json={
            "general_instructions": "Updated today",
            "items": [
                {
                    "medicine_name": "Latest Amended Med",
                    "dosage": "250mg",
                    "frequency": "1-0-0",
                    "meal_timing": "Before Food",
                    "duration": "2 days",
                }
            ],
        },
        headers=c1["doc_a_headers"],
    )
    assert copy_res.status_code == 200
    db_session.refresh(latest_rx)
    assert latest_rx.general_instructions == "Instr Latest Amended Med"
    assert latest_rx.items[0].dosage == "500mg"


def test_medicine_autocomplete_ranking_dedup_and_isolation(client, db_session):
    c1 = _seed_clinic(db_session, "rx-auto-1")
    c2 = _seed_clinic(db_session, "rx-auto-2")

    cat_linked = InventoryCatalogueItem(
        id=uuid.uuid4(),
        catalogue_code="CAT-PARA-500",
        name="Paracetamol 500mg Tablet",
        category="Medicines",
        default_unit="Strip",
        generic_name="Paracetamol",
        composition="Paracetamol IP 500mg",
        strength="500mg",
        synonyms=["PCM", "Acetaminophen"],
        search_text="paracetamol 500mg tablet pcm acetaminophen",
    )
    cat_unlinked = InventoryCatalogueItem(
        id=uuid.uuid4(),
        catalogue_code="CAT-PARA-650",
        name="Paracetamol 650mg Tablet",
        category="Medicines",
        default_unit="Strip",
        generic_name="Paracetamol",
        composition="Paracetamol IP 650mg",
        strength="650mg",
        synonyms=["Dolo", "Acetaminophen"],
        search_text="paracetamol 650mg tablet dolo acetaminophen",
    )
    cat_inactive_link = InventoryCatalogueItem(
        id=uuid.uuid4(),
        catalogue_code="CAT-PARA-SYR",
        name="Paracetamol Oral Suspension",
        category="Medicines",
        default_unit="Bottle",
        generic_name="Paracetamol",
        search_text="paracetamol oral suspension syrup",
    )
    db_session.add_all([cat_linked, cat_unlinked, cat_inactive_link])
    db_session.flush()

    inv_active_linked = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c1["owner"].id,
        tenant_id=c1["tenant"].id,
        catalogue_item_id=cat_linked.id,
        name="Clinic Paracetamol 500",
        category="Medicines",
        unit="Strip",
        generic_name="Paracetamol",
        strength="500mg",
        is_active=True,
    )
    inv_inactive = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c1["owner"].id,
        tenant_id=c1["tenant"].id,
        catalogue_item_id=cat_inactive_link.id,
        name="Inactive Paracetamol Syrup",
        category="Medicines",
        unit="Bottle",
        is_active=False,
    )
    inv_foreign = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=c2["owner"].id,
        tenant_id=c2["tenant"].id,
        name="Foreign Clinic Paracetamol",
        category="Medicines",
        unit="Strip",
        is_active=True,
    )
    db_session.add_all([inv_active_linked, inv_inactive, inv_foreign])
    db_session.commit()

    # Blank / whitespace q returns empty list
    blank_res = client.get(
        "/api/v1/emr/medicines/autocomplete?q=%20%20",
        headers=c1["doc_a_headers"],
    )
    assert blank_res.status_code == 200
    assert blank_res.json()["items"] == []
    assert blank_res.json()["total"] == 0

    # Active clinic inventory appears before catalogue; linked catalogue item is deduplicated;
    # inactive and foreign inventory items are excluded; inactive clinic link does not hide cat_inactive_link.
    res = client.get(
        "/api/v1/emr/medicines/autocomplete?q=para",
        headers=c1["doc_a_headers"],
    )
    assert res.status_code == 200, res.text
    items = res.json()["items"]
    assert len(items) == 3
    assert items[0]["source"] == "inventory"
    assert items[0]["inventory_item_id"] == str(inv_active_linked.id)
    assert items[0]["name"] == "Clinic Paracetamol 500"

    catalogue_names = [it["name"] for it in items[1:]]
    assert all(it["source"] == "catalogue" for it in items[1:])
    assert "Paracetamol 500mg Tablet" not in catalogue_names
    assert "Paracetamol 650mg Tablet" in catalogue_names
    assert "Paracetamol Oral Suspension" in catalogue_names
    assert all("Foreign" not in it["name"] and "Inactive" not in it["name"] for it in items)

    # Synonym / generic name match
    syn_res = client.get(
        "/api/v1/emr/medicines/autocomplete?q=acetaminophen",
        headers=c1["owner_headers"],
    )
    assert syn_res.status_code == 200
    syn_names = [it["name"] for it in syn_res.json()["items"]]
    assert "Paracetamol 500mg Tablet" in syn_names
    assert "Paracetamol 650mg Tablet" in syn_names


def test_prescription_bounds_autocomplete_query_cap_and_integrity_conflict(
    client, db_session, monkeypatch
):
    c1 = _seed_clinic(db_session, "rx-bounds")
    clinic_today = get_clinic_today(c1["tenant"])

    enc = _create_walkin_encounter(
        client, c1["owner_headers"], c1["patient"].id, attending_staff_id=c1["doc_a"].id
    )

    # 1. Overly long autocomplete query (>120 chars) rejected with 422
    long_q = "a" * 121
    res_long = client.get(
        f"/api/v1/emr/medicines/autocomplete?q={long_q}",
        headers=c1["owner_headers"],
    )
    assert res_long.status_code == 422

    # 2. >100 prescription items rejected with 422
    too_many_items = [{"medicine_name": f"Med {i}"} for i in range(101)]
    res_many = client.put(
        f"/api/v1/emr/encounters/{enc['id']}/prescription",
        json={"items": too_many_items},
        headers=c1["owner_headers"],
    )
    assert res_many.status_code == 422

    # 3. Simulated IntegrityError on concurrent first-time Rx insert returns 409 cleanly
    from app.services import emr_prescriptions_service

    original_commit = db_session.commit

    def _raise_integrity_once():
        raise IntegrityError("INSERT", {}, Exception("uq_emr_prescriptions_encounter_id"))

    monkeypatch.setattr(db_session, "commit", _raise_integrity_once)
    try:
        try:
            emr_prescriptions_service.upsert_prescription(
                db=db_session,
                current_doctor=c1["owner"],
                encounter_id=uuid.UUID(enc["id"]),
                payload=emr_prescriptions_service.PrescriptionUpsertRequest(
                    items=[{"medicine_name": "Paracetamol 500mg"}]
                ),
            )
            assert False, "Expected HTTPException 409"
        except HTTPException as exc:
            assert exc.status_code == 409
    finally:
        monkeypatch.setattr(db_session, "commit", original_commit)

    # 4. get_last_prescription_for_patient prefers non-null locked_at over NULL locked_at on same visit_date
    enc_null_locked = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c1["tenant"].id,
        doctor_id=c1["owner"].id,
        patient_id=c1["patient"].id,
        attending_staff_id=c1["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=clinic_today,
        status="LOCKED",
        locked_at=None,
    )
    enc_with_locked = EmrEncounter(
        id=uuid.uuid4(),
        tenant_id=c1["tenant"].id,
        doctor_id=c1["owner"].id,
        patient_id=c1["patient"].id,
        attending_staff_id=c1["doc_a"].id,
        visit_type="WALK_IN",
        visit_date=clinic_today,
        status="LOCKED",
        locked_at=datetime.now(timezone.utc),
    )
    db_session.add_all([enc_null_locked, enc_with_locked])
    db_session.flush()
    db_session.add_all(
        [
            EmrPrescription(
                id=uuid.uuid4(),
                tenant_id=c1["tenant"].id,
                encounter_id=enc_null_locked.id,
                patient_id=c1["patient"].id,
                general_instructions="Old NULL locked_at",
            ),
            EmrPrescription(
                id=uuid.uuid4(),
                tenant_id=c1["tenant"].id,
                encounter_id=enc_with_locked.id,
                patient_id=c1["patient"].id,
                general_instructions="Properly locked",
            ),
        ]
    )
    db_session.commit()

    last_res = client.get(
        f"/api/v1/emr/patients/{c1['patient'].id}/last-prescription",
        headers=c1["owner_headers"],
    )
    assert last_res.status_code == 200
    assert last_res.json()["source_encounter_id"] == str(enc_with_locked.id)
    assert last_res.json()["general_instructions"] == "Properly locked"
