"""Integration tests for Phase 2 EMR PDF router, clinic-timezone RBAC, and PHI-free audit logging."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import json
import re
import uuid

import pytest

from app.core import emr_access
from app.core.config import get_settings
from app.core.security import create_access_token
from app.models import (
    AuditEvent,
    Doctor,
    EmrAttachment,
    EmrEncounter,
    EmrPrescription,
    EmrPrescriptionItem,
    EmrVitals,
    Patient,
    StaffMember,
    Tenant,
)


def _assert_valid_pdf(pdf_bytes: bytes) -> None:
    assert isinstance(pdf_bytes, bytes)
    assert pdf_bytes.startswith(b"%PDF-")
    assert pdf_bytes.rstrip().endswith(b"%%EOF")
    assert len(pdf_bytes) > 800


def _extract_mediabox(pdf_bytes: bytes) -> tuple[float, float]:
    match = re.search(
        rb"/MediaBox\s*\[\s*0(?:\.0+)?\s+0(?:\.0+)?\s+([0-9]+(?:\.[0-9]+)?)\s+([0-9]+(?:\.[0-9]+)?)\s*\]",
        pdf_bytes,
    )
    assert match is not None, "MediaBox not found in PDF bytes"
    return float(match.group(1)), float(match.group(2))


def _owner_headers(
    doctor: Doctor,
    tenant: Tenant,
    *,
    scope: str = "tenant",
) -> dict[str, str]:
    token = create_access_token(
        subject=str(doctor.id),
        token_version=int(doctor.token_version or 1),
        tenant_id=str(tenant.id),
        scope=scope,
        claims={"doctor_id": str(doctor.id), "role": "Doctor", "user_type": "doctor"},
    )
    return {"Authorization": f"Bearer {token}"}


def _staff_headers(staff: StaffMember, doctor: Doctor, tenant: Tenant) -> dict[str, str]:
    token = create_access_token(
        subject=str(staff.id),
        token_version=int(staff.token_version or 1),
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={
            "doctor_id": str(doctor.id),
            "staff_id": str(staff.id),
            "role": staff.role,
            "user_type": "staff",
        },
    )
    return {"Authorization": f"Bearer {token}"}


def _seed_clinic_fixture(
    db,
    *,
    slug: str,
    tz: str = "Asia/Kolkata",
    patient_code: str = "PT-0042",
    visit_date: date | None = None,
):
    doc = Doctor(
        email=f"owner-{slug}-{uuid.uuid4().hex[:6]}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        qualification="MBBS, MD",
        registration_number="NMC-12345",
        is_active=True,
    )
    db.add(doc)
    db.flush()

    tenant = Tenant(
        doctor_id=doc.id,
        slug=slug,
        status="active",
        clinic_name=f"Clinic {slug}",
        clinic_phone="+91 98765 00001",
        timezone=tz,
        vitals_temp_unit="F",
        rx_paper_size="A4",
        rx_letterhead_mode="digital",
        rx_letterhead_top_margin_mm=35,
    )
    db.add(tenant)
    db.flush()
    doc.tenant = tenant

    staff_doc = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff Alpha",
        role="Junior Doctor",
        speciality="General Physician",
        qualification="MBBS",
        registration_number="SMC-1001",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"drstaff@{slug}.test",
    )
    other_staff_doc = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff Beta",
        role="Doctor",
        speciality="Pediatrician",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"drother@{slug}.test",
    )
    triage_nurse = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Nurse Meera",
        role="Nurse",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"nurse@{slug}.test",
    )
    triage_reception = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Recep Priya",
        role="Receptionist",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"recep@{slug}.test",
    )
    lab_tech = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Tech Ravi",
        role="Lab Technician",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"lab@{slug}.test",
    )
    pharmacist = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Pharm Kiran",
        role="Pharmacist",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"pharm@{slug}.test",
    )
    billing_clerk = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Billing Arjun",
        role="Billing Clerk",
        can_login=True,
        status="active",
        must_change_password=False,
        username=f"billing@{slug}.test",
    )
    must_change_staff = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Pending Change",
        role="Junior Doctor",
        speciality="General Physician",
        can_login=True,
        status="active",
        must_change_password=True,
        username=f"pending@{slug}.test",
    )
    db.add_all(
        [
            staff_doc,
            other_staff_doc,
            triage_nurse,
            triage_reception,
            lab_tech,
            pharmacist,
            billing_clerk,
            must_change_staff,
        ]
    )
    db.flush()

    patient = Patient(
        tenant_id=tenant.id,
        doctor_id=doc.id,
        patient_code=patient_code,
        full_name="Ananya Deshmukh",
        phone="9876543210",
        gender="Female",
        age_years=32,
        allergies_status="RECORDED",
        allergies=["Penicillin"],
        chronic_conditions=["Migraine"],
    )
    db.add(patient)
    db.flush()

    today = visit_date or emr_access.get_clinic_today(tenant)
    encounter = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=doc.id,
        patient_id=patient.id,
        attending_staff_id=staff_doc.id,
        visit_type="APPOINTMENT",
        visit_date=today,
        status="LOCKED",
        chief_complaint="Persistent headache",
        clinical_findings="Normal neurological exam",
        diagnosis="Tension-type headache",
        advice="Hydrate and rest",
    )
    db.add(encounter)
    db.flush()

    vitals = EmrVitals(
        tenant_id=tenant.id,
        encounter_id=encounter.id,
        patient_id=patient.id,
        bp_systolic=120,
        bp_diastolic=80,
        pulse_bpm=74,
        temperature_c=Decimal("37.0"),
        spo2_pct=99,
        weight_kg=Decimal("58.5"),
    )
    rx = EmrPrescription(
        tenant_id=tenant.id,
        encounter_id=encounter.id,
        patient_id=patient.id,
        prescribed_by_id=staff_doc.id,
        prescribed_by_name=staff_doc.full_name,
        prescribed_by_qualification=staff_doc.qualification,
        prescribed_by_registration_no=staff_doc.registration_number,
        general_instructions="Avoid bright screens before sleep",
    )
    db.add_all([vitals, rx])
    db.flush()

    rx_item = EmrPrescriptionItem(
        tenant_id=tenant.id,
        prescription_id=rx.id,
        sort_order=0,
        medicine_name="Paracetamol 500mg",
        dosage="500 mg",
        frequency="1-0-1",
        meal_timing="After food",
        duration="3 days",
        notes="Take with water",
    )
    attachment = EmrAttachment(
        tenant_id=tenant.id,
        encounter_id=encounter.id,
        patient_id=patient.id,
        category="LAB_REPORT",
        title="CBC Report",
        original_filename="cbc.pdf",
        mime_type="application/pdf",
        file_size_bytes=2048,
        storage_key=f"emr_attachments/{tenant.id}/{patient.id}/cbc.pdf",
    )
    db.add_all([rx_item, attachment])
    db.commit()

    return {
        "doctor": doc,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "other_staff_doc": other_staff_doc,
        "triage_nurse": triage_nurse,
        "triage_reception": triage_reception,
        "lab_tech": lab_tech,
        "pharmacist": pharmacist,
        "billing_clerk": billing_clerk,
        "must_change_staff": must_change_staff,
        "patient": patient,
        "encounter": encounter,
        "rx": rx,
        "rx_item": rx_item,
        "today": today,
    }


def _add_encounter(
    db,
    data: dict,
    *,
    visit_date: date,
    status: str,
    attending_staff_id=None,
    amendment_reason: str | None = None,
    void_reason: str | None = None,
) -> EmrEncounter:
    enc = EmrEncounter(
        tenant_id=data["tenant"].id,
        doctor_id=data["doctor"].id,
        patient_id=data["patient"].id,
        attending_staff_id=attending_staff_id,
        visit_type="WALK_IN",
        visit_date=visit_date,
        status=status,
        chief_complaint="Follow-up visit",
        diagnosis="Migraine follow-up",
        amendment_reason=amendment_reason,
        void_reason=void_reason,
    )
    db.add(enc)
    db.flush()
    rx = EmrPrescription(
        tenant_id=data["tenant"].id,
        encounter_id=enc.id,
        patient_id=data["patient"].id,
        prescribed_by_name="Dr. Prescriber",
    )
    db.add(rx)
    db.flush()
    db.add(
        EmrPrescriptionItem(
            tenant_id=data["tenant"].id,
            prescription_id=rx.id,
            sort_order=0,
            medicine_name="Sumatriptan 50mg",
            dosage="50 mg",
            frequency="SOS",
            duration="5 days",
        )
    )
    db.commit()
    return enc


def test_rx_pdf_happy_path_headers_cors_and_clinic_defaults(client, db_session):
    data = _seed_clinic_fixture(db_session, slug="rx-happy")
    headers = _owner_headers(data["doctor"], data["tenant"])
    cors_origins = get_settings().CORS_ORIGINS
    if cors_origins:
        headers["Origin"] = cors_origins[0]

    resp = client.get(
        f"/api/v1/emr/encounters/{data['encounter'].id}/prescription/pdf",
        headers=headers,
    )
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "application/pdf"
    assert resp.headers["cache-control"] == "private, no-store"
    assert resp.headers["pragma"] == "no-cache"
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert (
        resp.headers["content-disposition"]
        == f'attachment; filename="rx-PT-0042-{data["today"].isoformat()}.pdf"'
    )
    if cors_origins:
        expose = resp.headers.get("access-control-expose-headers", "")
        assert "content-disposition" in expose.lower()

    _assert_valid_pdf(resp.content)
    width, height = _extract_mediabox(resp.content)
    assert abs(width - 595.28) < 2.0
    assert abs(height - 841.89) < 2.0

    # AMENDED encounter is also printable
    amended = _add_encounter(
        db_session,
        data,
        visit_date=data["today"] - timedelta(days=5),
        status="AMENDED",
        attending_staff_id=data["staff_doc"].id,
        amendment_reason="Corrected dosage",
    )
    resp_amended = client.get(
        f"/api/v1/emr/encounters/{amended.id}/prescription/pdf",
        headers=_owner_headers(data["doctor"], data["tenant"]),
    )
    assert resp_amended.status_code == 200
    _assert_valid_pdf(resp_amended.content)


def test_rx_pdf_filename_sanitizes_malformed_patient_code(client, db_session):
    data = _seed_clinic_fixture(
        db_session,
        slug="rx-sanitize",
        patient_code='PT 0042"\r\n/evil<>',
    )
    headers = _owner_headers(data["doctor"], data["tenant"])
    resp = client.get(
        f"/api/v1/emr/encounters/{data['encounter'].id}/prescription/pdf",
        headers=headers,
    )
    assert resp.status_code == 200
    disp = resp.headers["content-disposition"]
    assert "\r" not in disp and "\n" not in disp and "/" not in disp
    assert disp == f'attachment; filename="rx-PT-0042-evil-{data["today"].isoformat()}.pdf"'
    assert data["patient"].full_name not in disp
    assert data["patient"].phone not in disp


def test_rx_pdf_query_overrides_and_validation(client, db_session):
    data = _seed_clinic_fixture(db_session, slug="rx-overrides")
    headers = _owner_headers(data["doctor"], data["tenant"])
    enc_id = data["encounter"].id

    # A5 + preprinted letterhead + hide vitals
    res_a5 = client.get(
        f"/api/v1/emr/encounters/{enc_id}/prescription/pdf?paper=A5&letterhead=true&include_vitals=false",
        headers=headers,
    )
    assert res_a5.status_code == 200
    _assert_valid_pdf(res_a5.content)
    w_a5, h_a5 = _extract_mediabox(res_a5.content)
    assert abs(w_a5 - 419.53) < 2.0
    assert abs(h_a5 - 595.28) < 2.0

    # A4 + digital letterhead
    res_a4 = client.get(
        f"/api/v1/emr/encounters/{enc_id}/prescription/pdf?paper=A4&letterhead=false",
        headers=headers,
    )
    assert res_a4.status_code == 200
    _assert_valid_pdf(res_a4.content)
    w_a4, h_a4 = _extract_mediabox(res_a4.content)
    assert abs(w_a4 - 595.28) < 2.0
    assert abs(h_a4 - 841.89) < 2.0

    # Invalid query params -> 422
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_id}/prescription/pdf?paper=B5",
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_id}/prescription/pdf?paper=Letter",
            headers=headers,
        ).status_code
        == 422
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_id}/prescription/pdf?letterhead=maybe",
            headers=headers,
        ).status_code
        == 422
    )


def test_rx_pdf_five_role_rbac_and_403_before_400_precedence(client, db_session):
    data = _seed_clinic_fixture(db_session, slug="rx-rbac")
    today = data["today"]
    past_date = today - timedelta(days=2)

    today_own_locked = data["encounter"]
    past_own_locked = _add_encounter(
        db_session,
        data,
        visit_date=past_date,
        status="LOCKED",
        attending_staff_id=data["staff_doc"].id,
    )
    past_own_draft = _add_encounter(
        db_session,
        data,
        visit_date=past_date,
        status="DRAFT",
        attending_staff_id=data["staff_doc"].id,
    )
    today_other_locked = _add_encounter(
        db_session,
        data,
        visit_date=today,
        status="LOCKED",
        attending_staff_id=data["other_staff_doc"].id,
    )
    today_other_draft = _add_encounter(
        db_session,
        data,
        visit_date=today,
        status="DRAFT",
        attending_staff_id=data["other_staff_doc"].id,
    )

    doc = data["doctor"]
    tenant = data["tenant"]

    # Unauthenticated -> 401
    assert (
        client.get(f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf").status_code
        == 401
    )

    # Owner: 200 on today & past locked
    owner_hdr = _owner_headers(doc, tenant)
    assert (
        client.get(
            f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf",
            headers=owner_hdr,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{past_own_locked.id}/prescription/pdf",
            headers=owner_hdr,
        ).status_code
        == 200
    )

    # owner_portal scope -> 403
    portal_hdr = _owner_headers(doc, tenant, scope="owner_portal")
    assert (
        client.get(
            f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf",
            headers=portal_hdr,
        ).status_code
        == 403
    )

    # Staff Doctor: 200 own today, 403 past locked, 403 past DRAFT (403-before-400!), 403 other doctor's
    staff_doc_hdr = _staff_headers(data["staff_doc"], doc, tenant)
    assert (
        client.get(
            f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf",
            headers=staff_doc_hdr,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{past_own_locked.id}/prescription/pdf",
            headers=staff_doc_hdr,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{past_own_draft.id}/prescription/pdf",
            headers=staff_doc_hdr,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{today_other_locked.id}/prescription/pdf",
            headers=staff_doc_hdr,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{today_other_draft.id}/prescription/pdf",
            headers=staff_doc_hdr,
        ).status_code
        == 403
    )

    # Triage (Nurse & Receptionist): 200 today, 403 past locked, 403 past DRAFT (403-before-400!)
    for triage_staff in (data["triage_nurse"], data["triage_reception"]):
        triage_hdr = _staff_headers(triage_staff, doc, tenant)
        assert (
            client.get(
                f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf",
                headers=triage_hdr,
            ).status_code
            == 200
        )
        assert (
            client.get(
                f"/api/v1/emr/encounters/{past_own_locked.id}/prescription/pdf",
                headers=triage_hdr,
            ).status_code
            == 403
        )
        assert (
            client.get(
                f"/api/v1/emr/encounters/{past_own_draft.id}/prescription/pdf",
                headers=triage_hdr,
            ).status_code
            == 403
        )

    # Lab Tech, Pharmacist, Billing Clerk, must_change_password=True -> 403
    for blocked_staff in (
        data["lab_tech"],
        data["pharmacist"],
        data["billing_clerk"],
        data["must_change_staff"],
    ):
        hdr = _staff_headers(blocked_staff, doc, tenant)
        assert (
            client.get(
                f"/api/v1/emr/encounters/{today_own_locked.id}/prescription/pdf",
                headers=hdr,
            ).status_code
            == 403
        )


def test_rx_pdf_clinic_timezone_midnight_boundary(client, db_session, monkeypatch):
    # At 20:30 UTC on 2026-12-24:
    # - Asia/Kolkata (UTC+5:30) is 2026-12-25 02:00
    # - America/New_York (UTC-5) is 2026-12-24 15:30
    fixed_utc = datetime(2026, 12, 24, 20, 30, 0, tzinfo=timezone.utc)

    class _FrozenDateTime:
        @staticmethod
        def now(tz=None):
            return fixed_utc if tz is not None else fixed_utc.replace(tzinfo=None)

    monkeypatch.setattr(emr_access, "datetime", _FrozenDateTime)

    ist_data = _seed_clinic_fixture(
        db_session,
        slug="tz-ist",
        tz="Asia/Kolkata",
        visit_date=date(2026, 12, 25),
    )
    ist_prev_enc = _add_encounter(
        db_session,
        ist_data,
        visit_date=date(2026, 12, 24),
        status="LOCKED",
        attending_staff_id=ist_data["staff_doc"].id,
    )
    ist_staff_hdr = _staff_headers(ist_data["staff_doc"], ist_data["doctor"], ist_data["tenant"])
    ist_triage_hdr = _staff_headers(ist_data["triage_nurse"], ist_data["doctor"], ist_data["tenant"])
    assert (
        client.get(
            f"/api/v1/emr/encounters/{ist_data['encounter'].id}/prescription/pdf",
            headers=ist_staff_hdr,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{ist_prev_enc.id}/prescription/pdf",
            headers=ist_triage_hdr,
        ).status_code
        == 403
    )

    ny_data = _seed_clinic_fixture(
        db_session,
        slug="tz-ny",
        tz="America/New_York",
        visit_date=date(2026, 12, 24),
    )
    ny_next_enc = _add_encounter(
        db_session,
        ny_data,
        visit_date=date(2026, 12, 25),
        status="LOCKED",
        attending_staff_id=ny_data["staff_doc"].id,
    )
    ny_staff_hdr = _staff_headers(ny_data["staff_doc"], ny_data["doctor"], ny_data["tenant"])
    ny_triage_hdr = _staff_headers(ny_data["triage_nurse"], ny_data["doctor"], ny_data["tenant"])
    assert (
        client.get(
            f"/api/v1/emr/encounters/{ny_data['encounter'].id}/prescription/pdf",
            headers=ny_triage_hdr,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{ny_next_enc.id}/prescription/pdf",
            headers=ny_staff_hdr,
        ).status_code
        == 403
    )


def test_rx_pdf_draft_voided_and_cross_tenant_isolation(client, db_session):
    tenant_a = _seed_clinic_fixture(db_session, slug="rx-iso-a")
    tenant_b = _seed_clinic_fixture(db_session, slug="rx-iso-b")

    draft_enc = _add_encounter(
        db_session,
        tenant_a,
        visit_date=tenant_a["today"],
        status="DRAFT",
        attending_staff_id=tenant_a["staff_doc"].id,
    )
    voided_enc = _add_encounter(
        db_session,
        tenant_a,
        visit_date=tenant_a["today"],
        status="VOIDED",
        attending_staff_id=tenant_a["staff_doc"].id,
        void_reason="Duplicate visit",
    )

    owner_a_hdr = _owner_headers(tenant_a["doctor"], tenant_a["tenant"])
    staff_a_hdr = _staff_headers(tenant_a["staff_doc"], tenant_a["doctor"], tenant_a["tenant"])
    triage_a_hdr = _staff_headers(tenant_a["triage_nurse"], tenant_a["doctor"], tenant_a["tenant"])

    for hdr in (owner_a_hdr, staff_a_hdr, triage_a_hdr):
        assert (
            client.get(
                f"/api/v1/emr/encounters/{draft_enc.id}/prescription/pdf",
                headers=hdr,
            ).status_code
            == 400
        )
        assert (
            client.get(
                f"/api/v1/emr/encounters/{voided_enc.id}/prescription/pdf",
                headers=hdr,
            ).status_code
            == 400
        )

    # Unknown UUID -> 404
    assert (
        client.get(
            f"/api/v1/emr/encounters/{uuid.uuid4()}/prescription/pdf",
            headers=owner_a_hdr,
        ).status_code
        == 404
    )
    # Tenant A requesting Tenant B's encounter -> 404
    assert (
        client.get(
            f"/api/v1/emr/encounters/{tenant_b['encounter'].id}/prescription/pdf",
            headers=owner_a_hdr,
        ).status_code
        == 404
    )


def test_chart_export_rbac_headers_and_tenant_isolation(client, db_session):
    tenant_a = _seed_clinic_fixture(db_session, slug="chart-a")
    tenant_b = _seed_clinic_fixture(db_session, slug="chart-b")

    patient_id = tenant_a["patient"].id
    doc = tenant_a["doctor"]
    tenant = tenant_a["tenant"]

    # Unauthenticated -> 401
    assert client.get(f"/api/v1/patients/{patient_id}/export/pdf").status_code == 401

    # Owner -> 200 with security headers & valid PDF
    owner_hdr = _owner_headers(doc, tenant)
    res = client.get(f"/api/v1/patients/{patient_id}/export/pdf", headers=owner_hdr)
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.headers["cache-control"] == "private, no-store"
    assert res.headers["pragma"] == "no-cache"
    assert res.headers["x-content-type-options"] == "nosniff"
    assert res.headers["content-disposition"] == 'attachment; filename="chart-PT-0042.pdf"'
    _assert_valid_pdf(res.content)

    # All non-owner roles & owner_portal scope -> 403
    assert (
        client.get(
            f"/api/v1/patients/{patient_id}/export/pdf",
            headers=_owner_headers(doc, tenant, scope="owner_portal"),
        ).status_code
        == 403
    )
    for staff_member in (
        tenant_a["staff_doc"],
        tenant_a["triage_nurse"],
        tenant_a["triage_reception"],
        tenant_a["lab_tech"],
        tenant_a["pharmacist"],
        tenant_a["billing_clerk"],
        tenant_a["must_change_staff"],
    ):
        assert (
            client.get(
                f"/api/v1/patients/{patient_id}/export/pdf",
                headers=_staff_headers(staff_member, doc, tenant),
            ).status_code
            == 403
        )

    # Unknown & cross-tenant patient -> 404
    assert (
        client.get(
            f"/api/v1/patients/{uuid.uuid4()}/export/pdf",
            headers=owner_hdr,
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/patients/{tenant_b['patient'].id}/export/pdf",
            headers=owner_hdr,
        ).status_code
        == 404
    )


def test_pdf_audit_logging_phi_free_and_not_emitted_on_failure(client, db_session):
    data = _seed_clinic_fixture(db_session, slug="pdf-audit")
    draft_enc = _add_encounter(
        db_session,
        data,
        visit_date=data["today"],
        status="DRAFT",
        attending_staff_id=data["staff_doc"].id,
    )

    doc = data["doctor"]
    tenant = data["tenant"]
    owner_hdr = _owner_headers(doc, tenant)
    staff_hdr = _staff_headers(data["staff_doc"], doc, tenant)
    lab_hdr = _staff_headers(data["lab_tech"], doc, tenant)

    # Failed calls (403, 400, 404, 422) must NOT emit RX_PRINTED or CHART_EXPORTED audit events
    assert (
        client.get(
            f"/api/v1/emr/encounters/{data['encounter'].id}/prescription/pdf",
            headers=lab_hdr,
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{draft_enc.id}/prescription/pdf",
            headers=owner_hdr,
        ).status_code
        == 400
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{uuid.uuid4()}/prescription/pdf",
            headers=owner_hdr,
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{data['encounter'].id}/prescription/pdf?paper=Letter",
            headers=owner_hdr,
        ).status_code
        == 422
    )
    assert (
        client.get(
            f"/api/v1/patients/{data['patient'].id}/export/pdf",
            headers=staff_hdr,
        ).status_code
        == 403
    )
    assert (
        db_session.query(AuditEvent)
        .filter(AuditEvent.action.in_(["RX_PRINTED", "CHART_EXPORTED"]))
        .count()
        == 0
    )

    # Successful Rx print by Staff Doctor
    assert (
        client.get(
            f"/api/v1/emr/encounters/{data['encounter'].id}/prescription/pdf?paper=A5&letterhead=true&include_vitals=false",
            headers=staff_hdr,
        ).status_code
        == 200
    )
    # Successful Chart Export by Owner
    assert (
        client.get(
            f"/api/v1/patients/{data['patient'].id}/export/pdf",
            headers=owner_hdr,
        ).status_code
        == 200
    )

    events = (
        db_session.query(AuditEvent)
        .filter(AuditEvent.action.in_(["RX_PRINTED", "CHART_EXPORTED"]))
        .order_by(AuditEvent.created_at.asc())
        .all()
    )
    assert len(events) == 2

    rx_evt = next(e for e in events if e.action == "RX_PRINTED")
    assert rx_evt.tenant_id == tenant.id
    assert rx_evt.actor_type == "staff"
    assert rx_evt.actor_id == data["staff_doc"].id
    assert rx_evt.metadata_json == {
        "encounter_id": str(data["encounter"].id),
        "patient_id": str(data["patient"].id),
        "prescription_id": str(data["rx"].id),
        "actor_role": "STAFF_DOCTOR",
        "paper_size": "A5",
        "letterhead_mode": "preprinted",
        "include_vitals": False,
    }

    chart_evt = next(e for e in events if e.action == "CHART_EXPORTED")
    assert chart_evt.tenant_id == tenant.id
    assert chart_evt.actor_type == "doctor"
    assert chart_evt.actor_id == doc.id
    assert chart_evt.metadata_json == {
        "patient_id": str(data["patient"].id),
        "actor_role": "OWNER",
        "encounter_count": 2,
        "attachment_count": 1,
    }

    # Verify zero PHI anywhere in serialized metadata_json
    phi_tokens = [
        data["patient"].full_name,
        data["patient"].phone,
        data["patient"].patient_code,
        data["encounter"].diagnosis,
        data["encounter"].chief_complaint,
        data["rx_item"].medicine_name,
    ]
    for evt in events:
        serialized = json.dumps(evt.metadata_json or {})
        for phi in phi_tokens:
            assert phi not in serialized
