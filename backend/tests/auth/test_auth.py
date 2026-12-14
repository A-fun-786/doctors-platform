import uuid
import pytest

from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.core.security import create_access_token
from app.services.auth_service import generate_unique_tenant_slug, slugify
from app.schemas.auth import validate_email_id
from app.services.email_service import email_service, MemoryEmailBackend


@pytest.fixture(autouse=True)
def setup_memory_email():
    """Ensure tests run hermetically with memory email backend."""
    prev_backend = email_service.backend
    email_service.set_backend(MemoryEmailBackend())
    yield
    email_service.set_backend(prev_backend)


def test_slugify_helper():
    assert slugify("Dr. Ahmed Khan") == "dr-ahmed-khan"
    assert slugify("Dr. Sarah O'Connor, MD") == "dr-sarah-oconnor-md"
    assert slugify("   Specialist Clinic #1  ") == "specialist-clinic-1"
    assert slugify("") == "doctor"


def test_unique_tenant_slug_generation(db_session):
    # Setup initial doctor & tenant
    doc1 = Doctor(
        email="doc1@example.com",
        full_name="Dr. Jane Smith",
        auth_provider="google",
    )
    db_session.add(doc1)
    db_session.flush()

    tenant1 = Tenant(doctor_id=doc1.id, slug="dr-jane-smith")
    db_session.add(tenant1)
    db_session.commit()

    # Second slug generation should detect collision and append -2
    slug2 = generate_unique_tenant_slug(db_session, "Dr. Jane Smith")
    assert slug2 == "dr-jane-smith-2"

    # Add second tenant and check third
    doc2 = Doctor(
        email="doc2@example.com",
        full_name="Dr. Jane Smith",
        auth_provider="google",
    )
    db_session.add(doc2)
    db_session.flush()
    tenant2 = Tenant(doctor_id=doc2.id, slug=slug2)
    db_session.add(tenant2)
    db_session.commit()

    slug3 = generate_unique_tenant_slug(db_session, "Dr. Jane Smith")
    assert slug3 == "dr-jane-smith-3"


def test_google_auth_new_doctor_registration(client, db_session):
    # Use development mock token format: mock-google-token:email:name:provider_id:avatar_url
    mock_token = "mock-google-token:ahmed@example.com:Dr. Ahmed Khan:google-sub-101:https://lh3.googleusercontent.com/photo.jpg"
    
    response = client.post(
        "/api/v1/auth/google",
        json={"credential": mock_token},
    )
    assert response.status_code == 200
    data = response.json()

    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["doctor"]["email"] == "ahmed@example.com"
    assert data["doctor"]["full_name"] == "Dr. Ahmed Khan"
    assert data["doctor"]["avatar_url"] == "https://lh3.googleusercontent.com/photo.jpg"
    assert data["doctor"]["auth_provider"] == "google"
    assert data["tenant"]["slug"].startswith("pending-")
    assert data["tenant"]["status"] == "pending"

    # Verify DB persistence
    doctor = db_session.query(Doctor).filter(Doctor.email == "ahmed@example.com").first()
    assert doctor is not None
    assert doctor.provider_id == "google-sub-101"
    assert doctor.tenant is not None
    assert doctor.tenant.slug == data["tenant"]["slug"]


def test_google_auth_existing_doctor_login(client, db_session):
    # 1. Register first
    mock_token = "mock-google-token:existing@example.com:Dr. Existing:google-sub-202:https://example.com/p1.jpg"
    res1 = client.post("/api/v1/auth/google", json={"credential": mock_token})
    assert res1.status_code == 200
    doc_id = res1.json()["doctor"]["id"]
    tenant_slug = res1.json()["tenant"]["slug"]

    # 2. Login again with same email (possibly updated avatar)
    updated_token = "mock-google-token:existing@example.com:Dr. Existing:google-sub-202:https://example.com/p2.jpg"
    res2 = client.post("/api/v1/auth/google", json={"credential": updated_token})
    assert res2.status_code == 200
    data2 = res2.json()

    assert data2["doctor"]["id"] == doc_id
    assert data2["tenant"]["slug"] == tenant_slug
    assert data2["doctor"]["avatar_url"] == "https://example.com/p2.jpg"

    # Ensure no duplicate doctor or tenant was created
    assert db_session.query(Doctor).count() == 1
    assert db_session.query(Tenant).count() == 1


def test_get_current_doctor_me(client, db_session):
    # Create doctor and tenant
    doctor = Doctor(
        email="dr.sarah@example.com",
        full_name="Dr. Sarah Connor",
        auth_provider="google",
        provider_id="google-sub-303",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        doctor_id=doctor.id,
        slug="dr-sarah-connor",
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()

    # Generate token
    token = create_access_token(subject=str(doctor.id))

    # Access /me
    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200
    data = response.json()
    assert data["email"] == "dr.sarah@example.com"
    assert data["full_name"] == "Dr. Sarah Connor"
    assert data["tenant"]["slug"] == "dr-sarah-connor"


def test_get_me_unauthorized_invalid_token(client):
    response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": "Bearer invalid.jwt.token"},
    )
    assert response.status_code == 401


def test_get_me_missing_token(client):
    response = client.get("/api/v1/auth/me")
    assert response.status_code == 401


def test_inactive_doctor_cannot_authenticate(client, db_session):
    doctor = Doctor(
        email="inactive@example.com",
        full_name="Dr. Inactive",
        auth_provider="google",
        is_active=False,
    )
    db_session.add(doctor)
    db_session.commit()

    mock_token = "mock-google-token:inactive@example.com:Dr. Inactive:sub-999:"
    response = client.post("/api/v1/auth/google", json={"credential": mock_token})
    assert response.status_code == 401
    assert "Inactive" in response.json()["detail"]


def test_email_registration_and_login_flow(client, db_session):
    # 1. Register with email & password
    reg_response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "dr.smith@example.com",
            "password": "strongpassword123",
        },
    )
    assert reg_response.status_code == 201
    data = reg_response.json()
    assert "access_token" in data
    assert data["token_type"] == "bearer"
    assert data["doctor"]["email"] == "dr.smith@example.com"
    assert data["doctor"]["auth_provider"] == "email"
    assert "dr-smith" in data["tenant"]["slug"]

    # 2a. Re-registration before email verification succeeds (re-issues OTP without 'already exists' error)
    re_reg_response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "dr.smith@example.com",
            "password": "strongpassword123",
        },
    )
    assert re_reg_response.status_code == 201

    # Mark doctor as verified (completed account creation via OTP)
    doctor = db_session.query(Doctor).filter(Doctor.email == "dr.smith@example.com").first()
    doctor.email_verified = True
    db_session.commit()

    # 2b. Duplicate registration after account verification and creation fails with 400
    dup_response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "dr.smith@example.com",
            "password": "strongpassword123",
        },
    )
    assert dup_response.status_code == 400
    assert "already exists" in dup_response.json()["detail"]

    # 3. Login with wrong password should fail
    bad_login = client.post(
        "/api/v1/auth/login",
        json={
            "email": "dr.smith@example.com",
            "password": "wrongpassword",
        },
    )
    assert bad_login.status_code == 401

    # 4. Login with correct password should succeed
    login_response = client.post(
        "/api/v1/auth/login",
        json={
            "email": "dr.smith@example.com",
            "password": "strongpassword123",
        },
    )
    assert login_response.status_code == 200
    login_data = login_response.json()
    assert "access_token" in login_data
    assert login_data["doctor"]["email"] == "dr.smith@example.com"

    # 5. Access /me with the issued JWT
    token = login_data["access_token"]
    me_response = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert me_response.status_code == 200
    assert me_response.json()["email"] == "dr.smith@example.com"


def test_bcrypt_hashing_and_verification():
    from app.core.security import hash_password, verify_password, needs_rehash

    raw_pw = "DoctorSecurePass2026!"
    hashed = hash_password(raw_pw)

    # Standard bcrypt prefix is $2b$
    assert hashed.startswith("$2b$")
    assert verify_password(raw_pw, hashed) is True
    assert verify_password("IncorrectPassword", hashed) is False
    assert needs_rehash(hashed) is False


def test_legacy_pbkdf2_compatibility_and_transparent_rehash(client, db_session):
    import hashlib
    import secrets
    from app.core.security import verify_password, needs_rehash
    from app.models.doctor import Doctor

    # 1. Synthesize legacy PBKDF2 hash (format: <hex_salt>$<hex_key>)
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac(
        "sha256",
        "LegacyPass123!".encode("utf-8"),
        bytes.fromhex(salt),
        100000,
    )
    legacy_hash = f"{salt}${key.hex()}"

    assert verify_password("LegacyPass123!", legacy_hash) is True
    assert verify_password("WrongPassword", legacy_hash) is False
    assert needs_rehash(legacy_hash) is True

    # 2. Insert doctor with legacy hash into database
    legacy_doc = Doctor(
        email="dr.legacy@example.com",
        full_name="Dr. Legacy Doctor",
        auth_provider="email",
        hashed_password=legacy_hash,
        is_active=True,
        email_verified=True,
    )
    db_session.add(legacy_doc)
    db_session.commit()
    db_session.refresh(legacy_doc)

    # 3. Log in with legacy doctor credentials
    login_resp = client.post(
        "/api/v1/auth/login",
        json={
            "email": "dr.legacy@example.com",
            "password": "LegacyPass123!",
        },
    )
    assert login_resp.status_code == 200

    # 4. Verify password was transparently upgraded to bcrypt in the DB
    db_session.refresh(legacy_doc)
    assert legacy_doc.hashed_password.startswith("$2b$")
    assert needs_rehash(legacy_doc.hashed_password) is False

    # 5. Subsequent login with new bcrypt hash still succeeds
    subsequent_resp = client.post(
        "/api/v1/auth/login",
        json={
            "email": "dr.legacy@example.com",
            "password": "LegacyPass123!",
        },
    )
    assert subsequent_resp.status_code == 200


def test_validate_email_id_logic():
    """Unit test for validate_email_id validator."""
    valid_emails = [
        "doctor@example.com",
        "dr.ahmed@clinic.health",
        "test.user+tag@domain.co.uk",
        "doc123@hospital.org",
        "  dr.smith@example.com  ",
    ]
    for email in valid_emails:
        cleaned = validate_email_id(email)
        assert "@" in cleaned
        assert cleaned == email.strip().lower()

    invalid_emails = [
        "notanemail",
        "doctor@",
        "@example.com",
        "doctor@localhost",
        "doctor@example",
        "doctor@.com",
        "doctor@example..com",
        "doctor name@example.com",
        "",
        "   ",
    ]
    for email in invalid_emails:
        with pytest.raises(ValueError) as exc_info:
            validate_email_id(email)
        assert "Invalid email address format" in str(exc_info.value)


def test_login_rejects_invalid_email_ids(client):
    """Test that login endpoint rejects invalid email formats with 422 validation error."""
    invalid_emails = [
        "invalid-email",
        "doctor@",
        "doctor@domain",
        "@missinguser.com",
        "doctor space@example.com",
    ]
    for bad_email in invalid_emails:
        resp = client.post(
            "/api/v1/auth/login",
            json={"email": bad_email, "password": "AnyPassword123!"},
        )
        assert resp.status_code == 422
        assert "Invalid email address format" in str(resp.json())


def test_register_rejects_invalid_email_ids(client):
    """Test that register endpoint rejects invalid email formats with 422 validation error."""
    resp = client.post(
        "/api/v1/auth/register",
        json={"email": "not-a-valid-email", "password": "ValidPassword123!"},
    )
    assert resp.status_code == 422
    assert "Invalid email address format" in str(resp.json())


def test_login_authentication_with_valid_and_invalid_credentials(client, db_session):
    """Test login authenticates valid email IDs and rejects unregistered/incorrect credentials."""
    # Register valid doctor
    reg_resp = client.post(
        "/api/v1/auth/register",
        json={"email": "verified.doc@example.com", "password": "SecurePassword123!"},
    )
    assert reg_resp.status_code == 201

    # Mark doctor as verified so login credentials test can authenticate
    doc = db_session.query(Doctor).filter(Doctor.email == "verified.doc@example.com").first()
    doc.email_verified = True
    db_session.commit()

    # Login with non-existent valid email ID returns 401 Unauthorized
    not_found = client.post(
        "/api/v1/auth/login",
        json={"email": "nonexistent.doc@example.com", "password": "SecurePassword123!"},
    )
    assert not_found.status_code == 401
    assert "Invalid credentials" in not_found.json()["detail"]

    # Login with existing email ID but wrong password returns 401 Unauthorized
    wrong_pw = client.post(
        "/api/v1/auth/login",
        json={"email": "verified.doc@example.com", "password": "WrongPassword999!"},
    )
    assert wrong_pw.status_code == 401
    assert "Invalid credentials" in wrong_pw.json()["detail"]

    # Login with mixed-case and padded whitespace succeeds (normalized properly)
    success_resp = client.post(
        "/api/v1/auth/login",
        json={"email": "  Verified.DOC@Example.Com  ", "password": "SecurePassword123!"},
    )
    assert success_resp.status_code == 200
    data = success_resp.json()
    assert "access_token" in data
    assert data["doctor"]["email"] == "verified.doc@example.com"


def test_doctor_registration_rejects_existing_staff_email(client, db_session):
    """Test that doctor email registration rejects emails already registered to login-enabled staff (Issue #36)."""
    # 1. Create a doctor to host the staff member
    host_doc_resp = client.post(
        "/api/v1/auth/register",
        json={"email": "host.doctor@clinic.com", "password": "ClinicSecure123!"},
    )
    assert host_doc_resp.status_code == 201
    host_doc_id = host_doc_resp.json()["doctor"]["id"]
    host_tenant = db_session.query(Tenant).filter(Tenant.doctor_id == uuid.UUID(host_doc_id)).first()
    host_tenant.status = "active"
    host_tenant.slug = "host-clinic"
    db_session.commit()
    host_token = create_access_token(host_doc_id)
    host_headers = {"Authorization": f"Bearer {host_token}"}

    # 2. Add a staff member with can_login=True and a specific email
    staff_resp = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Sunita Rao",
            "email": "sunita.rao@hospital.com",
            "phone": "+91 98765 43210",
            "role": "Nurse",
            "can_login": True,
        },
        headers=host_headers,
    )
    assert staff_resp.status_code == 201

    # 3. Attempt to register a new doctor with the same staff email -> Rejected with 400
    dup_reg = client.post(
        "/api/v1/auth/register",
        json={
            "email": "Sunita.Rao@Hospital.COM",  # Mixed case to verify case-insensitivity
            "password": "NewDoctorPassword123!",
        },
    )
    assert dup_reg.status_code == 400
    assert "clinic staff" in dup_reg.json()["detail"].lower()


def test_doctor_google_auth_rejects_existing_staff_email(client, db_session):
    """Test that Google OAuth auto-registration rejects emails registered to login-enabled staff (Issue #36)."""
    # 1. Create host doctor
    host_doc_resp = client.post(
        "/api/v1/auth/register",
        json={"email": "host2.doctor@clinic.com", "password": "HostPassword123!"},
    )
    assert host_doc_resp.status_code == 201
    host_doc_id = host_doc_resp.json()["doctor"]["id"]
    host_tenant = db_session.query(Tenant).filter(Tenant.doctor_id == uuid.UUID(host_doc_id)).first()
    host_tenant.status = "active"
    host_tenant.slug = "host2-clinic"
    db_session.commit()
    host_token = create_access_token(host_doc_id)
    host_headers = {"Authorization": f"Bearer {host_token}"}

    # 2. Add a staff member with can_login=True
    staff_resp = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Alice Morgan",
            "email": "alice.staff@gmail.com",
            "phone": "+91 98765 88888",
            "role": "Doctor",
            "can_login": True,
        },
        headers=host_headers,
    )
    assert staff_resp.status_code == 201

    # 3. Attempt Google OAuth sign-in with Alice's email
    mock_token = "mock-google-token:Alice.Staff@Gmail.com:Dr. Alice Morgan:google-sub-alice:https://example.com/alice.jpg"
    google_resp = client.post("/api/v1/auth/google", json={"credential": mock_token})
    assert google_resp.status_code == 409
    assert "clinic staff" in google_resp.json()["detail"].lower()


def test_doctor_change_password_requires_current_password(client, db_session):
    """Test that doctors (and any account where must_change_password is False) must provide current_password."""
    reg_resp = client.post(
        "/api/v1/auth/register",
        json={"email": "cp.doctor@clinic.com", "password": "InitialPassword123!"},
    )
    assert reg_resp.status_code == 201
    token = reg_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Missing current_password -> 400
    missing_curr = client.post(
        "/api/v1/auth/change-password",
        json={"new_password": "UpdatedStrongPass@456"},
        headers=headers,
    )
    assert missing_curr.status_code == 400
    assert "current password is required" in missing_curr.json()["detail"].lower()

    # 2. Wrong current_password -> 400
    wrong_curr = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "WrongPassword123!", "new_password": "UpdatedStrongPass@456"},
        headers=headers,
    )
    assert wrong_curr.status_code == 400
    assert "current password is incorrect" in wrong_curr.json()["detail"].lower()

    # 3. Valid current_password -> 200
    ok_res = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "InitialPassword123!", "new_password": "UpdatedStrongPass@456"},
        headers=headers,
    )
    assert ok_res.status_code == 200

    # 4. Google OAuth doctor without password cannot bypass current_password check
    mock_google = "mock-google-token:google.doc@clinic.com:Dr. Google:google-sub-doc:https://example.com/g.jpg"
    g_resp = client.post("/api/v1/auth/google", json={"credential": mock_google})
    assert g_resp.status_code == 200
    g_headers = {"Authorization": f"Bearer {g_resp.json()['access_token']}"}
    g_cp = client.post(
        "/api/v1/auth/change-password",
        json={"new_password": "UpdatedStrongPass@456"},
        headers=g_headers,
    )
    assert g_cp.status_code == 400
    assert "current password is required" in g_cp.json()["detail"].lower()




