import io
import uuid
import warnings
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import sessionmaker

from app.main import app
from app.core.database import get_db
from app.core.storage import LocalStorage
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.models.staff import StaffMember
from app.core.security import create_access_token, hash_password


def _make_image_bytes(fmt: str = "PNG") -> bytes:
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), color="blue").save(buf, format=fmt)
    return buf.getvalue()

TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    storage = LocalStorage(base_dir=str(tmp_path))
    monkeypatch.setattr("app.api.routes.doctor.get_storage", lambda: storage)
    monkeypatch.setattr("app.core.storage.get_storage", lambda: storage)
    return storage


@pytest.fixture(scope="function")
def db_session():
    Base.metadata.create_all(bind=test_engine)
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=test_engine)


@pytest.fixture(scope="function")
def client(db_session):
    def override_get_db():
        try:
            yield db_session
        finally:
            pass

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _seed_clinic(db_session):
    doctor = Doctor(
        email="owner@clinic.com",
        full_name="Dr. Owner",
        phone="+91 99999 00001",
        bio="Doctor personal bio",
        app_icon_url="/uploads/icons/app_icon.png",
        onboarding_completed=False,
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.commit()
    db_session.refresh(doctor)

    tenant = Tenant(
        doctor_id=doctor.id,
        slug="owner-clinic",
        status="active",
        clinic_name="Original Clinic",
        location="Bengaluru",
        clinic_phone="+91 80 1234 5678",
        clinic_email="desk@clinic.com",
        clinic_bio="Original clinic description",
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(tenant)

    staff = StaffMember(
        doctor_id=doctor.id,
        full_name="Receptionist Rita",
        phone="+91 90000 00002",
        role="Receptionist",
        department="Front Desk",
        can_login=True,
        username="rita_desk",
        hashed_password=hash_password("Secret@123"),
        must_change_password=False,
        token_version=1,
        status="active",
    )
    db_session.add(staff)
    db_session.commit()
    db_session.refresh(staff)

    owner_token = create_access_token(str(doctor.id))
    staff_token = create_access_token(
        str(staff.id),
        claims={
            "user_type": "staff",
            "doctor_id": str(doctor.id),
            "token_version": staff.token_version,
        },
    )
    return doctor, tenant, staff, owner_token, staff_token


def test_clinic_settings_isolation_and_partial_update(client, db_session):
    doctor, tenant, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    # Update clinic settings
    res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={
            "clinic_name": "Updated Care Clinic",
            "clinic_bio": "New clinic overview",
            "clinic_phone": "+91 80 9999 8888",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["clinic_name"] == "Updated Care Clinic"
    assert data["clinic_bio"] == "New clinic overview"
    assert data["clinic_phone"] == "+91 80 9999 8888"
    # Unchanged fields preserved
    assert data["location"] == "Bengaluru"
    assert data["clinic_email"] == "desk@clinic.com"

    # Doctor personal fields and onboarding status must remain untouched
    db_session.refresh(doctor)
    assert doctor.bio == "Doctor personal bio"
    assert doctor.phone == "+91 99999 00001"
    assert doctor.app_icon_url == "/uploads/icons/app_icon.png"
    assert doctor.onboarding_completed is False


def test_clinic_settings_rejects_blank_clinic_name(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_name": "   "},
    )
    assert res.status_code == 422


def test_clinic_logo_upload_is_atomic_and_rejects_svg(client, db_session):
    _, tenant, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    # Reject SVG
    svg_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("evil.svg", io.BytesIO(b"<svg></svg>"), "image/svg+xml")},
    )
    assert svg_res.status_code == 400

    # Valid PNG upload returns URL without mutating DB yet
    png_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.png", io.BytesIO(_make_image_bytes("PNG")), "image/png")},
    )
    assert png_res.status_code == 200
    logo_url = png_res.json()["clinic_logo_url"]
    assert logo_url

    db_session.refresh(tenant)
    assert tenant.clinic_logo_url is None

    # Committing via PUT persists the logo
    save_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_logo_url": logo_url},
    )
    assert save_res.status_code == 200
    assert save_res.json()["clinic_logo_url"] == logo_url


def test_staff_can_read_clinic_settings_but_cannot_mutate(client, db_session):
    _, _, _, _, staff_token = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {staff_token}"}

    get_res = client.get("/api/v1/doctor/clinic-settings", headers=headers)
    assert get_res.status_code == 200
    data = get_res.json()
    assert data["clinic_name"] == "Original Clinic"
    assert data["clinic_phone"] == "+91 80 1234 5678"
    assert data["clinic_email"] == "desk@clinic.com"
    assert data["clinic_bio"] == "Original clinic description"

    put_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_name": "Hacked Clinic"},
    )
    assert put_res.status_code == 403

    logo_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.png", io.BytesIO(b"\x89PNG\r\n\x1a\n"), "image/png")},
    )
    assert logo_res.status_code == 403


def test_clinic_settings_rejects_invalid_email_and_unsafe_logo_url(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    bad_email_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_email": "not-an-email"},
    )
    assert bad_email_res.status_code == 422

    bad_logo_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_logo_url": "javascript:alert(1)"},
    )
    assert bad_logo_res.status_code == 422


def test_clinic_logo_ignores_spoofed_filename_extension(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("evil.svg", io.BytesIO(_make_image_bytes("PNG")), "image/png")},
    )
    assert res.status_code == 200
    logo_url = res.json()["clinic_logo_url"]
    assert logo_url.endswith(".png")


def test_clinic_logo_rejects_empty_file_and_spoofed_magic_bytes(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    empty_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("empty.png", io.BytesIO(b""), "image/png")},
    )
    assert empty_res.status_code == 400

    spoofed_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("fake.png", io.BytesIO(b"<script>alert(1)</script>"), "image/png")},
    )
    assert spoofed_res.status_code == 400

    jpg_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.jpg", io.BytesIO(_make_image_bytes("JPEG")), "image/jpeg")},
    )
    assert jpg_res.status_code == 200
    assert jpg_res.json()["clinic_logo_url"].endswith(".jpg")

    webp_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.webp", io.BytesIO(_make_image_bytes("WEBP")), "image/webp")},
    )
    assert webp_res.status_code == 200
    assert webp_res.json()["clinic_logo_url"].endswith(".webp")


def test_clinic_settings_rejects_path_traversal_logo_url(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    for bad_url in [
        "/uploads/../etc/passwd",
        "/uploads/%2e%2e/etc/passwd",
        "https://",
        "http://foo bar",
    ]:
        res = client.put(
            "/api/v1/doctor/clinic-settings",
            headers=headers,
            json={"clinic_logo_url": bad_url},
        )
        assert res.status_code == 422, f"Expected 422 for {bad_url}"


def test_clinic_logo_rejects_oversized_file_and_accepts_parameterized_content_type(client, db_session, isolated_storage):
    _, tenant, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    # > 2MB rejected with 413
    oversized = b"\x89PNG\r\n\x1a\n" + b"\x00" * (2 * 1024 * 1024 + 1)
    big_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("big.png", io.BytesIO(oversized), "image/png")},
    )
    assert big_res.status_code == 413

    # Parameterized Content-Type accepted
    param_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.png", io.BytesIO(_make_image_bytes("PNG")), "image/png; charset=binary")},
    )
    assert param_res.status_code == 200
    storage_path = param_res.json()["storage_path"]
    assert storage_path.startswith("clinic_logos/")

    # Save via storage_path, then replace and verify old file is deleted
    save1 = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_logo_url": storage_path},
    )
    assert save1.status_code == 200
    db_session.refresh(tenant)
    assert tenant.clinic_logo_url == storage_path

    # Clear logo and verify previous file was deleted from storage
    clear_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_logo_url": ""},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["clinic_logo_url"] is None
    with pytest.raises(FileNotFoundError):
        isolated_storage.get_file(storage_path)


def test_clinic_settings_missing_tenant_returns_404(client, db_session):
    orphan_doc = Doctor(
        email="orphan@clinic.com",
        full_name="Dr. Orphan",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(orphan_doc)
    db_session.commit()
    db_session.refresh(orphan_doc)

    token = create_access_token(str(orphan_doc.id))
    headers = {"Authorization": f"Bearer {token}"}

    put_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_name": "No Tenant"},
    )
    assert put_res.status_code == 404

    logo_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16), "image/png")},
    )
    assert logo_res.status_code == 404


def test_clinic_settings_clear_vs_reset_phone_and_email(client, db_session):
    doctor, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    # Explicit empty string clears override without falling back to doctor.phone/email
    clear_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_phone": "", "clinic_email": ""},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["clinic_phone"] == ""
    assert clear_res.json()["clinic_email"] == ""

    # Null restores fallback to doctor.phone / doctor.email
    reset_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_phone": None, "clinic_email": None},
    )
    assert reset_res.status_code == 200
    assert reset_res.json()["clinic_phone"] == doctor.phone
    assert reset_res.json()["clinic_email"] == doctor.email

    # Invalid phone characters rejected
    bad_phone_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_phone": "call-me-now!"},
    )
    assert bad_phone_res.status_code == 422

    # Punctuation-only phone without digits rejected
    no_digit_phone_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_phone": "---()"},
    )
    assert no_digit_phone_res.status_code == 422


def test_clinic_settings_rejects_null_clinic_name_and_malformed_logo_paths(client, db_session):
    from app.core.storage import normalize_storage_key

    _, _, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    null_name_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_name": None},
    )
    assert null_name_res.status_code == 422

    for bad_logo in [
        "/uploads/clinic_logos/my logo.png",
        "clinic_logos/",
        "/uploads/clinic_logos/",
        "CLINIC_LOGOS/logo.png",
        "/uploads/avatars/other.png",
    ]:
        res = client.put(
            "/api/v1/doctor/clinic-settings",
            headers=headers,
            json={"clinic_logo_url": bad_logo},
        )
        assert res.status_code == 422, f"Expected 422 for {bad_logo}"

    assert (
        normalize_storage_key(
            "https://bucket.s3.amazonaws.com/clinic_logos/logo_1.png?X-Amz-Signature=abc"
        )
        == "clinic_logos/logo_1.png"
    )
    assert (
        normalize_storage_key(
            "https://minio.example.com/my-bucket/clinic_logos/logo_1.png?X-Amz-Signature=abc"
        )
        == "clinic_logos/logo_1.png"
    )
    assert (
        normalize_storage_key("https://api.example.com/uploads/clinic_logos/logo_1.png")
        == "clinic_logos/logo_1.png"
    )
    assert (
        normalize_storage_key("https://example.com/assets/logo.png")
        == "https://example.com/assets/logo.png"
    )


def test_normalizing_legacy_logo_path_does_not_delete_active_file_and_resolves_auth_me(
    client, db_session, isolated_storage
):
    _, tenant, _, owner_token, _ = _seed_clinic(db_session)
    headers = {"Authorization": f"Bearer {owner_token}"}

    upload_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers,
        files={"file": ("logo.png", io.BytesIO(_make_image_bytes("PNG")), "image/png")},
    )
    assert upload_res.status_code == 200
    storage_path = upload_res.json()["storage_path"]
    legacy_url = upload_res.json()["clinic_logo_url"]
    assert legacy_url == f"/uploads/{storage_path}"

    # Simulate legacy DB row storing /uploads/clinic_logos/... directly
    tenant.clinic_logo_url = legacy_url
    db_session.commit()

    # Re-saving via canonical storage_path must normalize DB value without deleting the active logo
    save_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers,
        json={"clinic_logo_url": storage_path},
    )
    assert save_res.status_code == 200
    assert save_res.json()["clinic_logo_url"] == legacy_url

    db_session.refresh(tenant)
    assert tenant.clinic_logo_url == storage_path
    data, _ = isolated_storage.get_file(storage_path)
    assert data.startswith(b"\x89PNG\r\n\x1a\n")

    # /api/v1/auth/me must also resolve tenant.clinic_logo_url via resolve_storage_url
    me_res = client.get("/api/v1/auth/me", headers=headers)
    assert me_res.status_code == 200
    assert me_res.json()["tenant"]["clinic_logo_url"] == legacy_url


def test_clinic_settings_rejects_cross_tenant_logo_reference(client, db_session, isolated_storage):
    _, tenant_a, _, owner_a_token, _ = _seed_clinic(db_session)
    headers_a = {"Authorization": f"Bearer {owner_a_token}"}

    # Tenant A uploads and saves a logo
    upload_res = client.post(
        "/api/v1/doctor/clinic-logo",
        headers=headers_a,
        files={"file": ("logo.png", io.BytesIO(_make_image_bytes("PNG")), "image/png")},
    )
    assert upload_res.status_code == 200
    storage_path_a = upload_res.json()["storage_path"]
    save_a = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers_a,
        json={"clinic_logo_url": storage_path_a},
    )
    assert save_a.status_code == 200

    # Create Tenant B
    doc_b = Doctor(
        email=f"owner-b-{uuid.uuid4().hex[:6]}@clinic.com",
        full_name="Dr. Bob",
        auth_provider="email",
        hashed_password="x",
    )
    db_session.add(doc_b)
    db_session.flush()
    tenant_b = Tenant(doctor_id=doc_b.id, slug=f"clinic-b-{uuid.uuid4().hex[:6]}", clinic_name="Clinic B")
    db_session.add(tenant_b)
    db_session.commit()
    token_b = create_access_token(subject=str(doc_b.id))
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # Tenant B must be rejected with 403 when attempting to reference Tenant A's logo path
    hijack_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=headers_b,
        json={"clinic_logo_url": storage_path_a},
    )
    assert hijack_res.status_code == 403
    data, _ = isolated_storage.get_file(storage_path_a)
    assert data.startswith(b"\x89PNG\r\n\x1a\n")


def test_staff_clinic_settings_does_not_leak_owner_personal_contact_when_unset(client, db_session):
    _, tenant, _, _, staff_token = _seed_clinic(db_session)
    tenant.clinic_phone = None
    tenant.clinic_email = None
    db_session.commit()

    res = client.get(
        "/api/v1/doctor/clinic-settings",
        headers={"Authorization": f"Bearer {staff_token}"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["clinic_phone"] is None
    assert data["clinic_email"] is None


def test_clinic_settings_rejects_foreign_tenant_logo_key(
    client, db_session, isolated_storage
):
    _, tenant_a, _, token_a, _ = _seed_clinic(db_session)
    foreign_key = "clinic_logos/clinic_logo_00000000-0000-0000-0000-000000000000_abcdef.png"
    res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers={"Authorization": f"Bearer {token_a}"},
        json={"clinic_logo_url": foreign_key},
    )
    assert res.status_code == 403
    db_session.refresh(tenant_a)
    assert tenant_a.clinic_logo_url is None


def test_clinic_emr_settings_defaults_and_partial_updates(client, db_session):
    _, _, _, owner_token, staff_token = _seed_clinic(db_session)
    owner_headers = {"Authorization": f"Bearer {owner_token}"}
    staff_headers = {"Authorization": f"Bearer {staff_token}"}

    # AC-1.1: Default EMR values on GET /clinic-settings and GET /auth/me
    for hdrs in (owner_headers, staff_headers):
        res = client.get("/api/v1/doctor/clinic-settings", headers=hdrs)
        assert res.status_code == 200
        data = res.json()
        assert data["timezone"] == "Asia/Kolkata"
        assert data["vitals_temp_unit"] == "F"
        assert data["rx_paper_size"] == "A4"
        assert data["rx_letterhead_mode"] == "digital"
        assert data["rx_letterhead_top_margin_mm"] == 35

        me_res = client.get("/api/v1/auth/me", headers=hdrs)
        assert me_res.status_code == 200
        tenant_me = me_res.json()["tenant"]
        assert tenant_me["timezone"] == "Asia/Kolkata"
        assert tenant_me["vitals_temp_unit"] == "F"
        assert tenant_me["rx_paper_size"] == "A4"
        assert tenant_me["rx_letterhead_mode"] == "digital"
        assert tenant_me["rx_letterhead_top_margin_mm"] == 35

    # AC-1.2: Full EMR update leaves clinic profile fields untouched
    full_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=owner_headers,
        json={
            "timezone": "America/New_York",
            "vitals_temp_unit": "C",
            "rx_paper_size": "A5",
            "rx_letterhead_mode": "preprinted",
            "rx_letterhead_top_margin_mm": 0,
        },
    )
    assert full_res.status_code == 200
    full_data = full_res.json()
    assert full_data["timezone"] == "America/New_York"
    assert full_data["vitals_temp_unit"] == "C"
    assert full_data["rx_paper_size"] == "A5"
    assert full_data["rx_letterhead_mode"] == "preprinted"
    assert full_data["rx_letterhead_top_margin_mm"] == 0
    assert full_data["clinic_name"] == "Original Clinic"
    assert full_data["location"] == "Bengaluru"
    assert full_data["clinic_phone"] == "+91 80 1234 5678"
    assert full_data["clinic_email"] == "desk@clinic.com"
    assert full_data["clinic_bio"] == "Original clinic description"

    # Partial update at upper margin boundary (120) preserves other EMR & profile fields
    partial_res = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=owner_headers,
        json={"rx_letterhead_top_margin_mm": 120},
    )
    assert partial_res.status_code == 200
    partial_data = partial_res.json()
    assert partial_data["rx_letterhead_top_margin_mm"] == 120
    assert partial_data["timezone"] == "America/New_York"
    assert partial_data["vitals_temp_unit"] == "C"
    assert partial_data["rx_paper_size"] == "A5"
    assert partial_data["rx_letterhead_mode"] == "preprinted"

    # Reverse partial update: clinic profile edit preserves EMR settings
    profile_edit = client.put(
        "/api/v1/doctor/clinic-settings",
        headers=owner_headers,
        json={"clinic_bio": "Updated description"},
    )
    assert profile_edit.status_code == 200
    assert profile_edit.json()["timezone"] == "America/New_York"
    assert profile_edit.json()["rx_letterhead_top_margin_mm"] == 120

    # Staff GET /clinic-settings and GET /auth/me reflect saved EMR values
    staff_get = client.get("/api/v1/doctor/clinic-settings", headers=staff_headers)
    assert staff_get.status_code == 200
    assert staff_get.json()["timezone"] == "America/New_York"
    assert staff_get.json()["rx_letterhead_top_margin_mm"] == 120

    staff_me = client.get("/api/v1/auth/me", headers=staff_headers)
    assert staff_me.status_code == 200
    assert staff_me.json()["tenant"]["rx_paper_size"] == "A5"
    assert staff_me.json()["tenant"]["rx_letterhead_mode"] == "preprinted"


def test_clinic_emr_settings_validation_rejects_invalid_and_null_values(client, db_session):
    _, _, _, owner_token, _ = _seed_clinic(db_session)
    owner_headers = {"Authorization": f"Bearer {owner_token}"}

    invalid_payloads = [
        {"timezone": ""},
        {"timezone": "   "},
        {"timezone": "Mars/Olympus"},
        {"timezone": "IST"},
        {"timezone": "../etc/passwd"},
        {"vitals_temp_unit": "K"},
        {"vitals_temp_unit": "f"},
        {"rx_paper_size": "Letter"},
        {"rx_paper_size": "a4"},
        {"rx_letterhead_mode": "custom"},
        {"rx_letterhead_top_margin_mm": -1},
        {"rx_letterhead_top_margin_mm": 121},
        {"rx_letterhead_top_margin_mm": True},
        {"rx_letterhead_top_margin_mm": False},
        {"rx_letterhead_top_margin_mm": "abc"},
        {"rx_letterhead_top_margin_mm": 12.5},
    ]
    null_payloads = [
        {"timezone": None},
        {"vitals_temp_unit": None},
        {"rx_paper_size": None},
        {"rx_letterhead_mode": None},
        {"rx_letterhead_top_margin_mm": None},
    ]

    for payload in invalid_payloads:
        res = client.put("/api/v1/doctor/clinic-settings", headers=owner_headers, json=payload)
        assert res.status_code == 422, f"Expected 422 for {payload}, got {res.status_code}: {res.text}"

    with warnings.catch_warnings(record=True) as caught_warnings:
        warnings.simplefilter("always", DeprecationWarning)
        for payload in null_payloads:
            res = client.put("/api/v1/doctor/clinic-settings", headers=owner_headers, json=payload)
            assert res.status_code == 422, f"Expected 422 for {payload}, got {res.status_code}: {res.text}"

    entity_deprecations = [
        w for w in caught_warnings if "HTTP_422_UNPROCESSABLE_ENTITY" in str(w.message)
    ]
    assert not entity_deprecations, f"Unexpected deprecated 422 constant warning: {entity_deprecations}"

    # Persisted defaults must remain intact
    get_res = client.get("/api/v1/doctor/clinic-settings", headers=owner_headers)
    assert get_res.status_code == 200
    data = get_res.json()
    assert data["timezone"] == "Asia/Kolkata"
    assert data["vitals_temp_unit"] == "F"
    assert data["rx_paper_size"] == "A4"
    assert data["rx_letterhead_mode"] == "digital"
    assert data["rx_letterhead_top_margin_mm"] == 35


def test_clinic_emr_settings_rbac_blocks_non_owner_staff_mutations(client, db_session):
    doctor, _, _, owner_token, staff_token = _seed_clinic(db_session)
    staff_doc = StaffMember(
        doctor_id=doctor.id,
        full_name="Dr. Junior",
        role="Junior Doctor",
        department="Clinical",
        can_login=True,
        username="dr_junior",
        hashed_password=hash_password("Secret@123"),
        must_change_password=False,
        token_version=1,
        status="active",
    )
    db_session.add(staff_doc)
    db_session.commit()
    db_session.refresh(staff_doc)
    staff_doc_token = create_access_token(
        str(staff_doc.id),
        claims={
            "user_type": "staff",
            "doctor_id": str(doctor.id),
            "token_version": staff_doc.token_version,
        },
    )

    for token in (staff_token, staff_doc_token):
        res = client.put(
            "/api/v1/doctor/clinic-settings",
            headers={"Authorization": f"Bearer {token}"},
            json={"vitals_temp_unit": "C", "rx_paper_size": "A5"},
        )
        assert res.status_code == 403

    owner_get = client.get(
        "/api/v1/doctor/clinic-settings",
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert owner_get.status_code == 200
    assert owner_get.json()["vitals_temp_unit"] == "F"
    assert owner_get.json()["rx_paper_size"] == "A4"
