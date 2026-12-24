"""Unit, integration, and mocked S3 tests for Phase 2 EMR attachments RBAC, service, and router."""

from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
import io
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
import uuid

from PIL import Image
import pytest

from app.core.config import get_settings
from app.core.emr_access import (
    EmrActorRole,
    can_delete_emr_attachment,
    can_list_encounter_attachments,
    get_clinic_today,
)
from app.core.security import create_access_token
from app.core.storage import (
    PrivateS3Storage,
    reset_private_storage,
    reset_storage,
)
from app.models import (
    Appointment,
    AuditEvent,
    Doctor,
    EmrAttachment,
    EmrEncounter,
    Patient,
    StaffMember,
    Tenant,
)
from app.services import emr_attachment_service


def _make_minimal_pdf(tag: bytes = b"test") -> bytes:
    return (
        b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Tag ("
        + tag
        + b") >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"
    )


def _make_jpeg_with_exif_and_gps(size: tuple[int, int] = (40, 20)) -> bytes:
    img = Image.new("RGB", size, color=(80, 140, 200))
    exif = Image.Exif()
    exif[0x0112] = 6  # Orientation: Rotate 90 CW -> transposed size becomes (20, 40)
    exif[0x8825] = {
        1: "N",
        2: (Fraction(12, 1), Fraction(58, 1), Fraction(18, 1)),
        3: "E",
        4: (Fraction(77, 1), Fraction(35, 1), Fraction(40, 1)),
    }
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def _seed_clinic_data(db_session, slug: str, tz: str = "Asia/Kolkata"):
    owner = Doctor(
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        is_active=True,
        email_verified=True,
        qualification="MBBS, MD",
        registration_number=f"NMC-{slug}",
    )
    db_session.add(owner)
    db_session.flush()

    tenant = Tenant(
        doctor_id=owner.id,
        slug=slug,
        status="active",
        clinic_name=f"Clinic {slug}",
        timezone=tz,
    )
    db_session.add(tenant)
    db_session.flush()
    owner.tenant = tenant

    staff_doc = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Assigned",
        role="Junior Doctor",
        speciality="General Physician",
        can_login=True,
        status="active",
        username=f"doc1@{slug}.test",
    )
    other_staff_doc = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Dr. Other",
        role="Doctor",
        speciality="Dermatologist",
        can_login=True,
        status="active",
        username=f"doc2@{slug}.test",
    )
    triage_staff = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Nurse Triage",
        role="Nurse",
        can_login=True,
        status="active",
        username=f"nurse@{slug}.test",
    )
    lab_staff = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Tech Lab",
        role="Lab Technician",
        can_login=True,
        status="active",
        username=f"lab@{slug}.test",
    )
    pharmacist_staff = StaffMember(
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Pharma User",
        role="Pharmacist",
        can_login=True,
        status="active",
        username=f"pharma@{slug}.test",
    )
    db_session.add_all(
        [staff_doc, other_staff_doc, triage_staff, lab_staff, pharmacist_staff]
    )
    db_session.flush()

    patient_a = Patient(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code="PT-0001",
        full_name="Patient Alpha Sensitive",
        phone="9876543210",
    )
    patient_b = Patient(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_code="PT-0002",
        full_name="Patient Beta Unassigned",
        phone="9876543211",
    )
    db_session.add_all([patient_a, patient_b])
    db_session.flush()

    clinic_today = get_clinic_today(tenant)

    draft_assigned = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_id=patient_a.id,
        visit_type="WALK_IN",
        visit_date=clinic_today,
        attending_staff_id=staff_doc.id,
        status="DRAFT",
    )
    draft_other_doc = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_id=patient_b.id,
        visit_type="WALK_IN",
        visit_date=clinic_today,
        attending_staff_id=other_staff_doc.id,
        status="DRAFT",
    )
    past_locked_patient_a = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_id=patient_a.id,
        visit_type="WALK_IN",
        visit_date=clinic_today - timedelta(days=5),
        attending_staff_id=other_staff_doc.id,
        status="LOCKED",
    )
    past_draft_patient_b = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=owner.id,
        patient_id=patient_b.id,
        visit_type="WALK_IN",
        visit_date=clinic_today - timedelta(days=1),
        attending_staff_id=staff_doc.id,
        status="DRAFT",
    )
    db_session.add_all(
        [draft_assigned, draft_other_doc, past_locked_patient_a, past_draft_patient_b]
    )
    db_session.commit()

    return {
        "owner": owner,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "other_staff_doc": other_staff_doc,
        "triage": triage_staff,
        "lab": lab_staff,
        "pharmacist": pharmacist_staff,
        "patient_a": patient_a,
        "patient_b": patient_b,
        "clinic_today": clinic_today,
        "draft_assigned": draft_assigned,
        "draft_other_doc": draft_other_doc,
        "past_locked_patient_a": past_locked_patient_a,
        "past_draft_patient_b": past_draft_patient_b,
    }


def _auth_headers(
    owner: Doctor,
    tenant: Tenant,
    staff: StaffMember | None = None,
    scope: str = "tenant",
) -> dict[str, str]:
    if staff is not None:
        token = create_access_token(
            subject=str(staff.id),
            token_version=int(staff.token_version or 1),
            tenant_id=str(tenant.id),
            scope=scope,
            claims={
                "user_type": "staff",
                "doctor_id": str(owner.id),
                "staff_id": str(staff.id),
            },
        )
    else:
        token = create_access_token(
            subject=str(owner.id),
            token_version=int(owner.token_version or 1),
            tenant_id=str(tenant.id),
            scope=scope,
            claims={"user_type": "doctor"},
        )
    return {"Authorization": f"Bearer {token}"}


def _as_actor(
    owner: Doctor,
    tenant: Tenant,
    staff: StaffMember | None = None,
    scope: str = "tenant",
):
    return SimpleNamespace(
        id=owner.id,
        tenant=tenant,
        _tenant_id=tenant.id,
        _is_staff=staff is not None,
        _current_staff=staff,
        _token_scope=scope,
    )


@pytest.fixture(autouse=True)
def _isolated_private_storage(tmp_path, monkeypatch):
    private_dir = tmp_path / "private_emr"
    public_dir = tmp_path / "public_uploads"
    private_dir.mkdir(parents=True, exist_ok=True)
    public_dir.mkdir(parents=True, exist_ok=True)

    monkeypatch.setenv("STORAGE_BACKEND", "local")
    monkeypatch.setenv("STORAGE_LOCAL_DIR", str(public_dir))
    monkeypatch.setenv("PRIVATE_STORAGE_BACKEND", "local")
    monkeypatch.setenv("PRIVATE_STORAGE_LOCAL_DIR", str(private_dir))
    monkeypatch.setenv("EMR_S3_BUCKET", "")
    monkeypatch.setenv("S3_BUCKET_NAME", "")
    monkeypatch.setenv("S3_PUBLIC_CUSTOM_DOMAIN", "")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "")
    monkeypatch.setenv("ALLOW_MOCK_AUTH", "false")
    get_settings.cache_clear()
    reset_storage()
    reset_private_storage()
    yield private_dir
    reset_private_storage()
    reset_storage()
    get_settings.cache_clear()


# ---------------------------------------------------------------------------
# Unit tests: can_delete_emr_attachment & can_list_encounter_attachments
# ---------------------------------------------------------------------------


def test_rbac_predicates_delete_and_list_matrix(db_session):
    clinic_a = _seed_clinic_data(db_session, "clinic-rbac-a")
    clinic_b = _seed_clinic_data(db_session, "clinic-rbac-b")

    today = clinic_a["clinic_today"]
    tenant = clinic_a["tenant"]
    enc_draft = clinic_a["draft_assigned"]
    enc_other_doc = clinic_a["draft_other_doc"]
    enc_past_locked = clinic_a["past_locked_patient_a"]
    enc_past_draft = clinic_a["past_draft_patient_b"]

    att_triage = EmrAttachment(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        encounter_id=enc_draft.id,
        patient_id=enc_draft.patient_id,
        category="LAB_REPORT",
        storage_key="emr/a/p/e/triage.pdf",
        uploaded_by_id=clinic_a["triage"].id,
        uploaded_by_role="Nurse",
    )
    att_lab = EmrAttachment(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        encounter_id=enc_draft.id,
        patient_id=enc_draft.patient_id,
        category="SCAN_IMAGING",
        storage_key="emr/a/p/e/lab.pdf",
        uploaded_by_id=clinic_a["lab"].id,
        uploaded_by_role="Lab Technician",
    )
    att_past_locked = EmrAttachment(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        encounter_id=enc_past_locked.id,
        patient_id=enc_past_locked.patient_id,
        category="OLD_PRESCRIPTION",
        storage_key="emr/a/p/e/old.pdf",
        uploaded_by_id=clinic_a["triage"].id,
        uploaded_by_role="Nurse",
    )
    att_deleted = EmrAttachment(
        id=uuid.uuid4(),
        tenant_id=tenant.id,
        encounter_id=enc_draft.id,
        patient_id=enc_draft.patient_id,
        category="OTHER",
        storage_key="emr/a/p/e/deleted.pdf",
        uploaded_by_id=clinic_a["owner"].id,
        uploaded_by_role="Clinic Admin",
        deleted_at=datetime.now(timezone.utc),
    )

    owner_actor = _as_actor(clinic_a["owner"], tenant)
    owner_portal_actor = _as_actor(clinic_a["owner"], tenant, scope="owner_portal")
    doc_actor = _as_actor(clinic_a["owner"], tenant, clinic_a["staff_doc"])
    other_doc_actor = _as_actor(clinic_a["owner"], tenant, clinic_a["other_staff_doc"])
    triage_actor = _as_actor(clinic_a["owner"], tenant, clinic_a["triage"])
    lab_actor = _as_actor(clinic_a["owner"], tenant, clinic_a["lab"])
    pharma_actor = _as_actor(clinic_a["owner"], tenant, clinic_a["pharmacist"])
    foreign_owner_actor = _as_actor(clinic_b["owner"], clinic_b["tenant"])

    # List permissions
    assert can_list_encounter_attachments(db_session, owner_actor, enc_draft, today) is True
    assert can_list_encounter_attachments(db_session, owner_actor, enc_past_locked, today) is True
    assert can_list_encounter_attachments(db_session, owner_portal_actor, enc_draft, today) is False
    assert can_list_encounter_attachments(db_session, foreign_owner_actor, enc_draft, today) is False
    assert can_list_encounter_attachments(db_session, pharma_actor, enc_draft, today) is False

    # Staff doctor has active assigned visit for patient_a today (draft_assigned), not patient_b today
    assert can_list_encounter_attachments(db_session, doc_actor, enc_draft, today) is True
    assert can_list_encounter_attachments(db_session, doc_actor, enc_past_locked, today) is True
    assert can_list_encounter_attachments(db_session, doc_actor, enc_other_doc, today) is False
    assert can_list_encounter_attachments(db_session, doc_actor, enc_past_draft, today) is False

    # Triage & Lab Tech can list today's DRAFT only
    assert can_list_encounter_attachments(db_session, triage_actor, enc_draft, today) is True
    assert can_list_encounter_attachments(db_session, lab_actor, enc_draft, today) is True
    assert can_list_encounter_attachments(db_session, triage_actor, enc_past_locked, today) is False
    assert can_list_encounter_attachments(db_session, lab_actor, enc_past_draft, today) is False

    # Delete permissions
    assert can_delete_emr_attachment(owner_actor, att_triage, enc_draft, today) is True
    assert can_delete_emr_attachment(owner_actor, att_past_locked, enc_past_locked, today) is True
    assert can_delete_emr_attachment(owner_actor, att_deleted, enc_draft, today) is False
    assert can_delete_emr_attachment(foreign_owner_actor, att_triage, enc_draft, today) is False
    assert can_delete_emr_attachment(owner_portal_actor, att_triage, enc_draft, today) is False
    assert can_delete_emr_attachment(pharma_actor, att_triage, enc_draft, today) is False

    # Staff doctor: own today draft only
    assert can_delete_emr_attachment(doc_actor, att_triage, enc_draft, today) is True
    assert can_delete_emr_attachment(other_doc_actor, att_triage, enc_draft, today) is False
    assert can_delete_emr_attachment(doc_actor, att_past_locked, enc_past_locked, today) is False

    # Triage & Lab Tech: uploader-only on today's DRAFT
    assert can_delete_emr_attachment(triage_actor, att_triage, enc_draft, today) is True
    assert can_delete_emr_attachment(triage_actor, att_lab, enc_draft, today) is False
    assert can_delete_emr_attachment(lab_actor, att_lab, enc_draft, today) is True
    assert can_delete_emr_attachment(lab_actor, att_triage, enc_draft, today) is False
    assert can_delete_emr_attachment(triage_actor, att_past_locked, enc_past_locked, today) is False

    # Mismatched encounter / tenant safety check
    assert can_delete_emr_attachment(owner_actor, att_triage, enc_other_doc, today) is False


# ---------------------------------------------------------------------------
# Integration: Upload -> List -> Stream Download -> Soft-Delete lifecycle
# ---------------------------------------------------------------------------


def test_attachment_full_lifecycle_exif_strip_and_private_isolation(
    client, db_session, _isolated_private_storage
):
    clinic = _seed_clinic_data(db_session, "clinic-lifecycle")
    headers = _auth_headers(clinic["owner"], clinic["tenant"])
    enc = clinic["draft_assigned"]

    jpeg_bytes = _make_jpeg_with_exif_and_gps((40, 20))
    res = client.post(
        f"/api/v1/emr/encounters/{enc.id}/attachments",
        headers=headers,
        data={"category": "SCAN_IMAGING", "title": "  Chest X-Ray Sensitive  "},
        files={"file": ('../../x ray"quote.jpg', jpeg_bytes, "image/jpeg")},
    )
    assert res.status_code == 201, res.text
    created = res.json()
    assert "storage_key" not in created
    assert created["category"] == "SCAN_IMAGING"
    assert created["title"] == "Chest X-Ray Sensitive"
    # httpx percent-encodes '"' as '%22' in multipart headers before server-side filename sanitization
    assert created["original_filename"] == "x_ray_22quote.jpg"
    assert created["mime_type"] == "image/jpeg"
    assert created["uploaded_by_role"] == "Clinic Admin"
    assert created["can_download"] is True
    assert created["can_delete"] is True

    att_row = (
        db_session.query(EmrAttachment)
        .filter(EmrAttachment.id == uuid.UUID(created["id"]))
        .first()
    )
    assert att_row is not None
    assert (_isolated_private_storage / att_row.storage_key).is_file()

    # Static /uploads mount must NEVER serve private EMR files
    static_resp = client.get(f"/uploads/{att_row.storage_key}")
    assert static_resp.status_code == 404

    # List endpoint
    list_res = client.get(
        f"/api/v1/emr/encounters/{enc.id}/attachments",
        headers=headers,
    )
    assert list_res.status_code == 200
    list_data = list_res.json()
    assert list_data["total"] == 1
    assert list_data["max_attachments"] == 10
    assert "storage_key" not in list_data["items"][0]

    # Stream download inline & attachment disposition + EXIF removal verification
    dl_res = client.get(
        f"/api/v1/emr/attachments/{created['id']}/download",
        headers=headers,
    )
    assert dl_res.status_code == 200
    assert dl_res.headers["cache-control"] == "private, no-store"
    assert dl_res.headers["x-content-type-options"] == "nosniff"
    assert dl_res.headers["content-disposition"] == 'inline; filename="x_ray_22quote.jpg"'
    assert dl_res.headers["content-type"].startswith("image/jpeg")

    with Image.open(io.BytesIO(dl_res.content)) as out_img:
        assert out_img.size == (20, 40)  # Orientation=6 transposed
        assert len(out_img.getexif()) == 0
        assert not out_img.getexif().get(0x8825)

    dl_att = client.get(
        f"/api/v1/emr/attachments/{created['id']}/download?disposition=attachment",
        headers=headers,
    )
    assert dl_att.status_code == 200
    assert dl_att.headers["content-disposition"] == 'attachment; filename="x_ray_22quote.jpg"'

    # Soft-delete on DRAFT succeeds without reason
    del_res = client.delete(
        f"/api/v1/emr/attachments/{created['id']}",
        headers=headers,
    )
    assert del_res.status_code == 200
    del_data = del_res.json()
    assert del_data["id"] == created["id"]
    assert del_data["deleted_at"] is not None

    # Subsequent download, delete, and list reflect soft-delete
    assert (
        client.get(
            f"/api/v1/emr/attachments/{created['id']}/download",
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{created['id']}",
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc.id}/attachments",
            headers=headers,
        ).json()["total"]
        == 0
    )

    # Audit events check: valid actor_type and zero PHI
    events = (
        db_session.query(AuditEvent)
        .filter(AuditEvent.tenant_id == clinic["tenant"].id)
        .order_by(AuditEvent.created_at.asc())
        .all()
    )
    actions = [e.action for e in events]
    assert actions == [
        "ATTACHMENT_UPLOADED",
        "ATTACHMENT_DOWNLOADED",
        "ATTACHMENT_DOWNLOADED",
        "ATTACHMENT_DELETED",
    ]
    for evt in events:
        assert evt.actor_type == "doctor"
        assert evt.actor_id == clinic["owner"].id
        meta = evt.metadata_json or {}
        serialized = str(meta)
        assert meta["attachment_id"] == created["id"]
        assert meta["encounter_id"] == str(enc.id)
        assert meta["patient_id"] == str(enc.patient_id)
        assert meta["actor_role"] == EmrActorRole.OWNER.value
        for forbidden in ("x_rayquote", "Chest X-Ray", "Patient Alpha Sensitive"):
            assert forbidden not in serialized


# ---------------------------------------------------------------------------
# Integration: Full 5-role RBAC matrix & non-draft deletion rules
# ---------------------------------------------------------------------------


def test_5_role_rbac_matrix_and_non_draft_delete_rules(client, db_session):
    clinic = _seed_clinic_data(db_session, "clinic-5role")
    tenant = clinic["tenant"]
    owner = clinic["owner"]

    h_owner = _auth_headers(owner, tenant)
    h_portal = _auth_headers(owner, tenant, scope="owner_portal")
    h_doc = _auth_headers(owner, tenant, clinic["staff_doc"])
    h_other_doc = _auth_headers(owner, tenant, clinic["other_staff_doc"])
    h_triage = _auth_headers(owner, tenant, clinic["triage"])
    h_lab = _auth_headers(owner, tenant, clinic["lab"])
    h_pharma = _auth_headers(owner, tenant, clinic["pharmacist"])

    enc_draft = clinic["draft_assigned"]
    enc_other_doc = clinic["draft_other_doc"]
    enc_past_locked = clinic["past_locked_patient_a"]
    enc_past_draft = clinic["past_draft_patient_b"]
    pdf_bytes = _make_minimal_pdf()

    # Pharmacist & owner_portal denied (403)
    for denied_headers in (h_pharma, h_portal):
        assert (
            client.get(
                f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
                headers=denied_headers,
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
                headers=denied_headers,
                data={"category": "LAB_REPORT"},
                files={"file": ("r.pdf", pdf_bytes, "application/pdf")},
            ).status_code
            == 403
        )

    # Triage & Lab Tech upload to today's DRAFT
    triage_up = client.post(
        f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
        headers=h_triage,
        data={"category": "LAB_REPORT"},
        files={"file": ("triage.pdf", pdf_bytes, "application/pdf")},
    )
    assert triage_up.status_code == 201
    triage_att_id = triage_up.json()["id"]

    lab_up = client.post(
        f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
        headers=h_lab,
        data={"category": "SCAN_IMAGING"},
        files={"file": ("lab.pdf", pdf_bytes, "application/pdf")},
    )
    assert lab_up.status_code == 201
    lab_att_id = lab_up.json()["id"]

    # Triage lists today's draft: sees both items, but can_download/can_delete ONLY on own upload
    triage_list = client.get(
        f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
        headers=h_triage,
    )
    assert triage_list.status_code == 200
    by_id = {item["id"]: item for item in triage_list.json()["items"]}
    assert by_id[triage_att_id]["can_download"] is True
    assert by_id[triage_att_id]["can_delete"] is True
    assert by_id[lab_att_id]["can_download"] is False
    assert by_id[lab_att_id]["can_delete"] is False

    # Triage cannot download or delete Lab Tech's upload
    assert (
        client.get(
            f"/api/v1/emr/attachments/{lab_att_id}/download",
            headers=h_triage,
        ).status_code
        == 403
    )
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{lab_att_id}",
            headers=h_triage,
        ).status_code
        == 403
    )

    # Triage cannot upload to past-date DRAFT
    assert (
        client.post(
            f"/api/v1/emr/encounters/{enc_past_draft.id}/attachments",
            headers=h_triage,
            data={"category": "LAB_REPORT"},
            files={"file": ("old.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 403
    )

    # Staff Doctor: allowed on own draft, denied on other_doc's draft, allowed to list/download past locked patient_a
    doc_up = client.post(
        f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
        headers=h_doc,
        data={"category": "OTHER"},
        files={"file": ("doc.pdf", pdf_bytes, "application/pdf")},
    )
    assert doc_up.status_code == 201

    assert (
        client.post(
            f"/api/v1/emr/encounters/{enc_other_doc.id}/attachments",
            headers=h_doc,
            data={"category": "OTHER"},
            files={"file": ("wrong.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 403
    )
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_other_doc.id}/attachments",
            headers=h_doc,
        ).status_code
        == 403
    )

    # Owner uploads to past LOCKED encounter? No -> 400!
    assert (
        client.post(
            f"/api/v1/emr/encounters/{enc_past_locked.id}/attachments",
            headers=h_owner,
            data={"category": "OLD_PRESCRIPTION"},
            files={"file": ("past.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 400
    )

    # Lock today's draft encounter -> Staff Doctor STILL has active assigned visit until midnight so can list/download,
    # receives 400 on upload (authorized role on non-DRAFT), and 403 on delete (Owner-only non-DRAFT delete)
    enc_draft.status = "LOCKED"
    db_session.commit()

    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
            headers=h_doc,
        ).status_code
        == 200
    )
    assert (
        client.get(
            f"/api/v1/emr/attachments/{lab_att_id}/download",
            headers=h_doc,
        ).status_code
        == 200
    )
    assert (
        client.post(
            f"/api/v1/emr/encounters/{enc_draft.id}/attachments",
            headers=h_doc,
            data={"category": "LAB_REPORT"},
            files={"file": ("locked.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 400
    )
    assert (
        client.request(
            "DELETE",
            f"/api/v1/emr/attachments/{lab_att_id}",
            headers=h_doc,
            json={"delete_reason": "Trying to delete locked"},
        ).status_code
        == 403
    )
    assert (
        client.request(
            "DELETE",
            f"/api/v1/emr/attachments/{triage_att_id}",
            headers=h_triage,
            json={"delete_reason": "Trying to delete locked"},
        ).status_code
        == 403
    )

    # Other doctor (unassigned to patient_a) still gets 403 on locked encounter
    assert (
        client.get(
            f"/api/v1/emr/attachments/{lab_att_id}/download",
            headers=h_other_doc,
        ).status_code
        == 403
    )

    # Owner non-draft delete requires non-blank delete_reason (400 if omitted/blank)
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{lab_att_id}",
            headers=h_owner,
        ).status_code
        == 400
    )
    assert (
        client.request(
            "DELETE",
            f"/api/v1/emr/attachments/{lab_att_id}",
            headers=h_owner,
            json={"delete_reason": "   "},
        ).status_code
        == 400
    )

    # Owner non-draft delete via JSON body succeeds and avoids PHI in audit log
    del_json = client.request(
        "DELETE",
        f"/api/v1/emr/attachments/{lab_att_id}",
        headers=h_owner,
        json={"delete_reason": "Duplicate upload for Patient Alpha Sensitive"},
    )
    assert del_json.status_code == 200
    assert del_json.json()["delete_reason"] == "Duplicate upload for Patient Alpha Sensitive"

    # Owner non-draft delete via query param also works
    del_query = client.delete(
        f"/api/v1/emr/attachments/{triage_att_id}?delete_reason=Wrong+visit+attachment",
        headers=h_owner,
    )
    assert del_query.status_code == 200
    assert del_query.json()["delete_reason"] == "Wrong visit attachment"

    # Verify staff audit events have actor_type="staff" and zero delete_reason/filename PHI
    audit_rows = (
        db_session.query(AuditEvent)
        .filter(AuditEvent.tenant_id == tenant.id)
        .all()
    )
    staff_uploads = [
        r for r in audit_rows if r.action == "ATTACHMENT_UPLOADED" and r.actor_type == "staff"
    ]
    assert len(staff_uploads) == 3
    for evt in audit_rows:
        serialized = str(evt.metadata_json or {})
        assert "Duplicate upload" not in serialized
        assert "Wrong visit attachment" not in serialized
        assert "triage.pdf" not in serialized


# ---------------------------------------------------------------------------
# Integration: Validation, 10-file limit, orphan cleanup, cross-tenant 404
# ---------------------------------------------------------------------------


def test_validation_limit_orphan_cleanup_and_cross_tenant_isolation(
    client, db_session, _isolated_private_storage
):
    clinic_a = _seed_clinic_data(db_session, "clinic-val-a")
    clinic_b = _seed_clinic_data(db_session, "clinic-val-b")

    h_a = _auth_headers(clinic_a["owner"], clinic_a["tenant"])
    h_b = _auth_headers(clinic_b["owner"], clinic_b["tenant"])
    enc_a = clinic_a["draft_assigned"]
    pdf_bytes = _make_minimal_pdf()

    # Spoofed MIME / SVG rejected with 400
    spoof_res = client.post(
        f"/api/v1/emr/encounters/{enc_a.id}/attachments",
        headers=h_a,
        data={"category": "LAB_REPORT"},
        files={"file": ("evil.pdf", b"<svg><script>alert(1)</script></svg>", "application/pdf")},
    )
    assert spoof_res.status_code == 400

    # Invalid category -> 400
    cat_res = client.post(
        f"/api/v1/emr/encounters/{enc_a.id}/attachments",
        headers=h_a,
        data={"category": "UNKNOWN_CAT"},
        files={"file": ("ok.pdf", pdf_bytes, "application/pdf")},
    )
    assert cat_res.status_code == 400

    # >10 MB -> 413
    oversize_res = client.post(
        f"/api/v1/emr/encounters/{enc_a.id}/attachments",
        headers=h_a,
        data={"category": "LAB_REPORT"},
        files={"file": ("big.pdf", b"%PDF-1.4\n" + b"A" * (10 * 1024 * 1024 + 64), "application/pdf")},
    )
    assert oversize_res.status_code == 413

    # Upload 10 files -> 11th returns 400
    uploaded_ids = []
    for idx in range(10):
        up = client.post(
            f"/api/v1/emr/encounters/{enc_a.id}/attachments",
            headers=h_a,
            data={"category": "LAB_REPORT"},
            files={"file": (f"report_{idx}.pdf", _make_minimal_pdf(str(idx).encode()), "application/pdf")},
        )
        assert up.status_code == 201
        uploaded_ids.append(up.json()["id"])

    eleventh = client.post(
        f"/api/v1/emr/encounters/{enc_a.id}/attachments",
        headers=h_a,
        data={"category": "LAB_REPORT"},
        files={"file": ("report_11.pdf", pdf_bytes, "application/pdf")},
    )
    assert eleventh.status_code == 400

    # Cross-tenant isolation: Clinic B gets 404 on Clinic A's encounter and attachments
    assert (
        client.get(
            f"/api/v1/emr/encounters/{enc_a.id}/attachments",
            headers=h_b,
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/api/v1/emr/encounters/{enc_a.id}/attachments",
            headers=h_b,
            data={"category": "LAB_REPORT"},
            files={"file": ("cross.pdf", pdf_bytes, "application/pdf")},
        ).status_code
        == 404
    )
    assert (
        client.get(
            f"/api/v1/emr/attachments/{uploaded_ids[0]}/download",
            headers=h_b,
        ).status_code
        == 404
    )
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{uploaded_ids[0]}",
            headers=h_b,
        ).status_code
        == 404
    )

    # Soft-deleting 1 frees slot so 11th upload succeeds
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{uploaded_ids[0]}",
            headers=h_a,
        ).status_code
        == 200
    )
    replacement = client.post(
        f"/api/v1/emr/encounters/{enc_a.id}/attachments",
        headers=h_a,
        data={"category": "LAB_REPORT"},
        files={"file": ("report_replacement.pdf", pdf_bytes, "application/pdf")},
    )
    assert replacement.status_code == 201

    # Orphan storage cleanup when DB commit fails after storage.save_file
    assert (
        client.delete(
            f"/api/v1/emr/attachments/{uploaded_ids[1]}",
            headers=h_a,
        ).status_code
        == 200
    )
    files_before = set(_isolated_private_storage.rglob("*"))
    with patch.object(
        emr_attachment_service,
        "record_audit_event",
        side_effect=RuntimeError("simulated DB failure"),
    ):
        with pytest.raises(RuntimeError, match="simulated DB failure"):
            client.post(
                f"/api/v1/emr/encounters/{enc_a.id}/attachments",
                headers=h_a,
                data={"category": "LAB_REPORT"},
                files={"file": ("orphan.pdf", pdf_bytes, "application/pdf")},
            )
    files_after = set(_isolated_private_storage.rglob("*"))
    assert [p for p in files_after - files_before if p.is_file()] == []


# ---------------------------------------------------------------------------
# Presigned S3 mode vs local mode & clinic timezone boundary
# ---------------------------------------------------------------------------


def test_presigned_download_s3_mock_and_local_rejection(
    client, db_session, monkeypatch
):
    clinic = _seed_clinic_data(db_session, "clinic-presigned")
    headers = _auth_headers(clinic["owner"], clinic["tenant"])
    enc = clinic["draft_assigned"]

    up = client.post(
        f"/api/v1/emr/encounters/{enc.id}/attachments",
        headers=headers,
        data={"category": "LAB_REPORT"},
        files={"file": ("scan.pdf", _make_minimal_pdf(), "application/pdf")},
    )
    assert up.status_code == 201
    att_id = up.json()["id"]

    # Local backend rejects presigned mode with 400
    local_pre = client.get(
        f"/api/v1/emr/attachments/{att_id}/download?mode=presigned",
        headers=headers,
    )
    assert local_pre.status_code == 400

    # Configure isolated PrivateS3Storage with mocked boto3 client
    monkeypatch.setenv("PRIVATE_STORAGE_BACKEND", "s3")
    monkeypatch.setenv("EMR_S3_BUCKET", "private-emr-bucket")
    monkeypatch.setenv("S3_BUCKET_NAME", "public-uploads-bucket")
    monkeypatch.setenv("S3_PUBLIC_CUSTOM_DOMAIN", "https://cdn.example.com")
    monkeypatch.setenv("S3_ACCESS_KEY_ID", "test-access-key")
    monkeypatch.setenv("S3_SECRET_ACCESS_KEY", "test-secret-key")
    monkeypatch.setenv("EMR_PRESIGNED_URL_TTL_SECONDS", "300")
    get_settings.cache_clear()
    reset_private_storage()

    mock_s3_client = MagicMock()
    mock_s3_client.generate_presigned_url.return_value = (
        "https://s3.example.com/private-emr-bucket/emr/file.pdf?X-Amz-Expires=300"
    )
    with patch.object(PrivateS3Storage, "_create_s3_client", return_value=mock_s3_client):
        s3_pre = client.get(
            f"/api/v1/emr/attachments/{att_id}/download?mode=presigned&disposition=attachment",
            headers=headers,
        )

    assert s3_pre.status_code == 200
    assert s3_pre.headers["cache-control"] == "private, no-store"
    payload = s3_pre.json()
    assert payload["delivery"] == "presigned"
    assert payload["expires_in"] == 300
    assert payload["mime_type"] == "application/pdf"
    assert payload["filename"] == "scan.pdf"
    assert "private-emr-bucket" in payload["url"]
    assert "cdn.example.com" not in payload["url"]

    call_kwargs = mock_s3_client.generate_presigned_url.call_args.kwargs
    assert call_kwargs["ExpiresIn"] == 300
    assert call_kwargs["Params"]["Bucket"] == "private-emr-bucket"
    assert call_kwargs["Params"]["ResponseCacheControl"] == "private, no-store"
    assert call_kwargs["Params"]["ResponseContentDisposition"] == 'attachment; filename="scan.pdf"'
    assert call_kwargs["Params"]["ResponseContentType"] == "application/pdf"


def test_clinic_timezone_today_boundary(client, db_session, monkeypatch):
    # 2026-12-24 20:00 UTC is already 2026-12-25 in Asia/Kolkata (+05:30).
    utc_instant = datetime(2026, 12, 24, 20, 0, tzinfo=timezone.utc)
    clinic = _seed_clinic_data(db_session, "clinic-tz", tz="Asia/Kolkata")
    kolkata_today = get_clinic_today(clinic["tenant"], now_utc=utc_instant)
    assert kolkata_today == date(2026, 12, 25)

    enc_kolkata_today = EmrEncounter(
        tenant_id=clinic["tenant"].id,
        doctor_id=clinic["owner"].id,
        patient_id=clinic["patient_a"].id,
        visit_type="WALK_IN",
        visit_date=kolkata_today,
        attending_staff_id=clinic["staff_doc"].id,
        status="DRAFT",
    )
    db_session.add(enc_kolkata_today)
    db_session.commit()

    monkeypatch.setattr(
        emr_attachment_service,
        "get_clinic_today",
        lambda tenant: get_clinic_today(tenant, now_utc=utc_instant),
    )

    h_triage = _auth_headers(clinic["owner"], clinic["tenant"], clinic["triage"])
    up = client.post(
        f"/api/v1/emr/encounters/{enc_kolkata_today.id}/attachments",
        headers=h_triage,
        data={"category": "LAB_REPORT"},
        files={"file": ("ist_midnight.pdf", _make_minimal_pdf(), "application/pdf")},
    )
    assert up.status_code == 201


def test_app_main_imports_and_orphan_cleanup_logger_works(
    client, db_session, _isolated_private_storage
):
    """Regression test for P2-001: app.main startup import and logger.error path."""
    import app.main  # noqa: F401

    assert hasattr(emr_attachment_service, "logger")
    clinic = _seed_clinic_data(db_session, "clinic-logger-reg")
    headers = _auth_headers(clinic["owner"], clinic["tenant"])
    enc = clinic["draft_assigned"]

    private_storage = emr_attachment_service.get_private_storage()
    with (
        patch.object(
            emr_attachment_service,
            "record_audit_event",
            side_effect=RuntimeError("simulated DB failure"),
        ),
        patch.object(
            private_storage,
            "delete_file",
            side_effect=OSError("simulated storage delete failure"),
        ),
        patch.object(emr_attachment_service.logger, "error") as mock_log_error,
    ):
        with pytest.raises(RuntimeError, match="simulated DB failure"):
            client.post(
                f"/api/v1/emr/encounters/{enc.id}/attachments",
                headers=headers,
                data={"category": "LAB_REPORT"},
                files={"file": ("cleanup_fail.pdf", _make_minimal_pdf(), "application/pdf")},
            )

    mock_log_error.assert_called_once()
    call_args, call_kwargs = mock_log_error.call_args
    assert call_args[0] == "orphan_emr_attachment_cleanup_failed"
    assert "storage_key" in call_kwargs
    assert "attachment_id" in call_kwargs


def test_list_encounter_attachments_avoids_n_plus_1_for_staff_doctor(
    client, db_session, _isolated_private_storage
):
    """Regression test for P2-002: STAFF_DOCTOR listing N attachments performs only 1 active-visit check."""
    from app.core import emr_access

    clinic = _seed_clinic_data(db_session, "clinic-no-n-plus-1")
    enc = clinic["draft_assigned"]
    h_doc = _auth_headers(clinic["owner"], clinic["tenant"], clinic["staff_doc"])
    pdf_bytes = _make_minimal_pdf()

    for idx in range(5):
        res = client.post(
            f"/api/v1/emr/encounters/{enc.id}/attachments",
            headers=h_doc,
            data={"category": "LAB_REPORT", "title": f"Report {idx}"},
            files={"file": (f"r{idx}.pdf", pdf_bytes, "application/pdf")},
        )
        assert res.status_code == 201

    with patch.object(
        emr_access,
        "has_active_assigned_visit",
        wraps=emr_access.has_active_assigned_visit,
    ) as mock_active_check:
        list_res = client.get(
            f"/api/v1/emr/encounters/{enc.id}/attachments",
            headers=h_doc,
        )

    assert list_res.status_code == 200
    payload = list_res.json()
    assert payload["total"] == 5
    assert all(item["can_download"] is True for item in payload["items"])
    assert mock_active_check.call_count == 1

    # Guard: if an attachment's patient_id differs from encounter.patient_id,
    # can_download_emr_attachment must NOT trust encounter-level has_active_visit=True.
    mismatched_att = EmrAttachment(
        tenant_id=clinic["tenant"].id,
        encounter_id=enc.id,
        patient_id=clinic["patient_b"].id,
        category="LAB_REPORT",
        original_filename="other.pdf",
        mime_type="application/pdf",
        file_size_bytes=123,
        storage_key=f"emr/{clinic['tenant'].id}/{enc.id}/other.pdf",
        uploaded_by_id=clinic["staff_doc"].id,
        uploaded_by_role="Doctor",
    )
    assert (
        emr_access.can_download_emr_attachment(
            db_session,
            clinic["staff_doc"],
            mismatched_att,
            enc,
            clinic["clinic_today"],
            has_active_visit=True,
        )
        is False
    )
