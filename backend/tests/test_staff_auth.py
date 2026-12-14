import uuid
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.models.staff import StaffMember

TEST_DATABASE_URL = "sqlite:///:memory:"
test_engine = create_engine(
    TEST_DATABASE_URL,
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=test_engine)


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


@pytest.fixture(autouse=True)
def reset_limiter():
    limiter.reset()
    yield
    limiter.reset()


@pytest.fixture
def doctor_fixture(db_session):
    doctor = Doctor(
        id=uuid.uuid4(),
        email="clinic.head@example.com",
        full_name="Dr. Sameer Clinic Head",
        phone="+919876543210",
        speciality="General Medicine",
        is_active=True,
        email_verified=True,
        hashed_password=hash_password("DoctorPass123!"),
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        doctor_id=doctor.id,
        clinic_name="LifeCare Clinic",
        slug="lifecare-clinic",
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(doctor)

    token = create_access_token(
        subject=str(doctor.id),
        claims={"doctor_id": str(doctor.id), "role": "Doctor", "user_type": "doctor"},
    )
    headers = {"Authorization": f"Bearer {token}"}
    return doctor, headers


SUB_DOMAIN = "lifecare-clinic.localhost:3000"
SUB_HDR = {"X-GSC-Tenant-Host": SUB_DOMAIN}


def _provision_staff_password_via_code(client, headers, staff_id: str, username: str, password: str) -> None:
    """Provision or reset a staff member's password via the Issue #97 one-time code flow."""
    code_res = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=headers)
    assert code_res.status_code == 200, code_res.text
    code = code_res.json()["code"]
    reset_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": username, "code": code, "new_password": password},
        headers=SUB_HDR,
    )
    assert reset_res.status_code == 200, reset_res.text


def test_create_staff_with_login_credentials(client, doctor_fixture, db_session):
    doctor, headers = doctor_fixture

    payload = {
        "full_name": "Priya Sharma",
        "email": "priya.nurse@example.com",
        "phone": "+91 98765 11111",
        "role": "Nurse",
        "department": "Nursing",
        "can_login": True,
    }

    response = client.post("/api/v1/staff", json=payload, headers=headers)
    assert response.status_code == 201
    data = response.json()
    assert data["full_name"] == "Priya Sharma"
    assert data["can_login"] is True
    assert data["has_password"] is False
    assert data["must_change_password"] is False
    # Sensitive hashed_password must never be returned in API response
    assert "password" not in data
    assert "hashed_password" not in data

    # Verify staff was created in DB without owner-set password
    staff_db = db_session.query(StaffMember).filter(StaffMember.email == "priya.nurse@example.com").first()
    assert staff_db is not None
    assert staff_db.can_login is True
    assert staff_db.hashed_password is None
    assert staff_db.must_change_password is False

    # Sending password on create or update must be rejected with 422 (extra="forbid")
    reject_create = client.post(
        "/api/v1/staff",
        json={**payload, "email": "priya2@example.com", "phone": "+91 98765 11112", "password": "SecurePassword123!"},
        headers=headers,
    )
    assert reject_create.status_code == 422

    reject_update = client.put(
        f"/api/v1/staff/{data['id']}",
        json={"password": "SecurePassword123!"},
        headers=headers,
    )
    assert reject_update.status_code == 422

    reject_mcp = client.put(
        f"/api/v1/staff/{data['id']}",
        json={"must_change_password": True},
        headers=headers,
    )
    assert reject_mcp.status_code == 422


def test_create_staff_login_validation_failures(client, doctor_fixture, db_session):
    doctor, headers = doctor_fixture

    # 1. can_login=True without email or password succeeds and assigns auto-generated User ID
    res1 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "John Doe",
            "phone": "+91 99999 00000",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=headers,
    )
    assert res1.status_code == 201
    staff_data = res1.json()
    expected_username = f"john.doe@{SUB_DOMAIN}"
    assert staff_data["username"] == expected_username
    assert staff_data["email"] is None
    assert staff_data["has_password"] is False
    assert staff_data["must_change_password"] is False

    # Login before password setup fails with generic 401
    unset_login = client.post(
        "/api/v1/auth/login",
        json={
            "email": expected_username,
            "password": "ValidPassword123",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert unset_login.status_code == 401
    assert "Invalid credentials" in unset_login.json()["detail"]

    # Once staff sets a password, login succeeds and has_password reflects True
    _provision_staff_password_via_code(client, headers, staff_data["id"], expected_username, "ValidPassword@123")
    get_res = client.get(f"/api/v1/staff/{staff_data['id']}", headers=headers)
    assert get_res.status_code == 200
    assert get_res.json()["has_password"] is True
    assert "hashed_password" not in get_res.json()

    login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": expected_username,
            "password": "ValidPassword@123",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login_res.status_code == 200
    assert login_res.json()["doctor"]["username"] == expected_username

    # 2. Sending password on create must fail with 422 (owner-set passwords removed)
    res2 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Jane Smith",
            "email": "jane@example.com",
            "phone": "+91 99999 00001",
            "role": "Receptionist",
            "can_login": True,
            "password": "OwnerPassword123!",
        },
        headers=headers,
    )
    assert res2.status_code == 422


def test_staff_login_and_me_endpoint(client, doctor_fixture, db_session):
    doctor, doc_headers = doctor_fixture

    # 1. Provision a Nurse with login (no owner-set password)
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Sunita",
            "email": "sunita.nurse@example.com",
            "phone": "+91 98765 22222",
            "role": "Nurse",
            "department": "Triage",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    assert create_res.json()["has_password"] is False
    nurse_username = create_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, create_res.json()["id"], nurse_username, "NursePassword123!")

    # 2. Attempt login using @nurse_username -> Rejected (Staff must use exact User ID without @)
    at_login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": f"@{nurse_username}",
            "password": "NursePassword123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert at_login_res.status_code == 422
    assert "invalid user id or password" in str(at_login_res.json()).lower()

    # 3. Authenticate Nurse via /api/v1/auth/login using exact User ID on clinic subdomain
    login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": nurse_username,
            "password": "NursePassword123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login_res.status_code == 200
    auth_data = login_res.json()
    assert "access_token" in auth_data
    assert auth_data["doctor"]["full_name"] == "Nurse Sunita"
    assert auth_data["doctor"]["user_type"] == "staff"
    assert auth_data["doctor"]["role"] == "Nurse"
    assert auth_data["tenant"]["slug"] == "lifecare-clinic"

    nurse_token = auth_data["access_token"]
    nurse_headers = {"Authorization": f"Bearer {nurse_token}"}

    # 4. Call /api/v1/auth/me with Nurse token
    me_res = client.get("/api/v1/auth/me", headers=nurse_headers)
    assert me_res.status_code == 200
    me_data = me_res.json()
    assert me_data["full_name"] == "Nurse Sunita"
    assert me_data["user_type"] == "staff"
    assert me_data["role"] == "Nurse"
    assert me_data["can_manage_staff"] is False
    assert me_data["must_change_password"] is False
    assert me_data["tenant"]["slug"] == "lifecare-clinic"


def test_staff_login_wrong_password_and_inactive(client, doctor_fixture, db_session):
    doctor, doc_headers = doctor_fixture

    # Provision Receptionist
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Rohan FrontDesk",
            "email": "rohan.frontdesk@example.com",
            "phone": "+91 98765 33333",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    staff_id = create_res.json()["id"]
    rohan_user = create_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, staff_id, rohan_user, "RohanSecretPassword123!")

    # Test wrong password
    bad_login = client.post(
        "/api/v1/auth/login",
        json={"email": rohan_user, "password": "WrongPassword!", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert bad_login.status_code == 401

    # Deactivate staff member
    update_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"status": "inactive"},
        headers=doc_headers,
    )
    assert update_res.status_code == 200

    # Inactive staff login must be rejected
    inactive_login = client.post(
        "/api/v1/auth/login",
        json={"email": rohan_user, "password": "RohanSecretPassword123!", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert inactive_login.status_code == 401
    assert "inactive" in inactive_login.json()["detail"].lower()


def test_staff_cannot_perform_admin_mutations(client, doctor_fixture, db_session):
    doctor, doc_headers = doctor_fixture

    # Provision Staff
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Junior Dr. Rahul",
            "email": "rahul.jr@example.com",
            "phone": "+91 98765 44444",
            "role": "Junior Doctor",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    staff_id = create_res.json()["id"]
    rahul_user = create_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, staff_id, rahul_user, "JuniorPassword123!")

    # Log in as Rahul
    auth_res = client.post(
        "/api/v1/auth/login",
        json={"email": rahul_user, "password": "JuniorPassword123!", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert auth_res.status_code == 200
    assert auth_res.json()["doctor"]["must_change_password"] is False
    staff_token = auth_res.json()["access_token"]
    staff_headers = {"Authorization": f"Bearer {staff_token}"}

    # Staff CAN read clinic roster, but sensitive compensation and personal data are masked (#33)
    list_res = client.get("/api/v1/staff", headers=staff_headers)
    assert list_res.status_code == 200
    roster = list_res.json()
    assert len(roster) > 0
    for member in roster:
        assert member["base_salary_paise"] is None
        assert member["emergency_contact"] is None
        assert member["notes"] is None

    # Individual staff get is also masked for staff accounts (#33)
    single_res = client.get(f"/api/v1/staff/{staff_id}", headers=staff_headers)
    assert single_res.status_code == 200
    assert single_res.json()["base_salary_paise"] is None
    assert single_res.json()["emergency_contact"] is None
    assert single_res.json()["notes"] is None

    # Staff CANNOT create staff (forbidden 403)
    post_res = client.post(
        "/api/v1/staff",
        json={"full_name": "Hacker", "phone": "123", "role": "Nurse"},
        headers=staff_headers,
    )
    assert post_res.status_code == 403
    assert "restricted to clinic administrator" in post_res.json()["detail"].lower()

    # Staff CANNOT delete staff (forbidden 403)
    del_res = client.delete(f"/api/v1/staff/{staff_id}", headers=staff_headers)
    assert del_res.status_code == 403

    # Staff CANNOT update clinic profile (forbidden 403)
    profile_res = client.put(
        "/api/v1/doctor/profile",
        json={"clinic_name": "Hacked Clinic Name"},
        headers=staff_headers,
    )
    assert profile_res.status_code == 403

    # Staff CANNOT read clinic owner personal profile (forbidden 403; staff use /auth/me)
    get_profile_res = client.get("/api/v1/doctor/profile", headers=staff_headers)
    assert get_profile_res.status_code == 403

    # Staff CANNOT trigger Android app compilation (forbidden 403)
    build_res = client.post("/api/v1/doctor/app/build", headers=staff_headers)
    assert build_res.status_code == 403


def test_doctor_admin_reset_staff_password_removed(client, doctor_fixture):
    """Issue #97 Phase 2: Owner-triggered password reset endpoint is removed."""
    doctor, doc_headers = doctor_fixture

    # Create Staff
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Amina Reception",
            "email": "amina.reception@example.com",
            "phone": "+91 98765 55555",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    staff_id = create_res.json()["id"]

    # Legacy POST /api/v1/staff/{id}/reset-password route must no longer exist
    reset_res = client.post(
        f"/api/v1/staff/{staff_id}/reset-password",
        json={"new_password": "NewFreshPassword456!"},
        headers=doc_headers,
    )
    assert reset_res.status_code in (404, 405)


def test_portal_type_strict_enforcement(client, doctor_fixture, db_session):
    doctor, doc_headers = doctor_fixture

    # 1. Create Staff
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Maya",
            "email": "maya.nurse@example.com",
            "phone": "+91 98765 66666",
            "role": "Nurse",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    maya_username = create_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, create_res.json()["id"], maya_username, "MayaPassword123!")

    # 2. Staff tries to log in via "admin" portal using email -> Unregistered doctor email returns 401
    staff_on_admin = client.post(
        "/api/v1/auth/login",
        json={
            "email": "maya.nurse@example.com",
            "password": "MayaPassword123!",
            "portal_type": "admin",
        },
    )
    assert staff_on_admin.status_code in (401, 403)

    # 3. Staff tries to log in via "staff" tab using personal email -> Rejected on subdomain
    staff_email_rejected = client.post(
        "/api/v1/auth/login",
        json={
            "email": "maya.nurse@example.com",
            "password": "MayaPassword123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert staff_email_rejected.status_code == 400
    assert "doesn't belong to this clinic" in str(staff_email_rejected.json()).lower()

    # 4. Staff logs in via "staff" tab on clinic subdomain using User ID -> Success 200
    staff_on_staff = client.post(
        "/api/v1/auth/login",
        json={
            "email": maya_username,
            "password": "MayaPassword123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert staff_on_staff.status_code == 200

    # 5. Doctor owner tries to log in via "staff" tab using personal email -> Rejected
    doc_on_staff = client.post(
        "/api/v1/auth/login",
        json={
            "email": "clinic.head@example.com",
            "password": "DoctorPass123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert doc_on_staff.status_code == 400
    assert "doesn't belong to this clinic" in str(doc_on_staff.json()).lower()

    # 6. Doctor owner logs in via "admin" portal -> Success 200
    doc_on_admin = client.post(
        "/api/v1/auth/login",
        json={
            "email": "clinic.head@example.com",
            "password": "DoctorPass123!",
            "portal_type": "admin",
        },
    )
    assert doc_on_admin.status_code == 200


def test_staff_username_candidate_generator():
    from app.services.staff_service import generate_username_candidates

    # Dr. John Doe at City Care Clinic -> name@clinicname.gosmartclinic.com + incremental numbers
    candidates = generate_username_candidates("Dr. John Doe", clinic_name="City Care Clinic")
    assert candidates[0] == "john.doe@citycareclinic.gosmartclinic.com"
    assert candidates[1] == "john.doe1@citycareclinic.gosmartclinic.com"
    assert candidates[2] == "john.doe2@citycareclinic.gosmartclinic.com"

    # Single name
    single_candidates = generate_username_candidates("Rita", clinic_name="LifeCare")
    assert single_candidates[0] == "rita@lifecare.gosmartclinic.com"
    assert single_candidates[1] == "rita1@lifecare.gosmartclinic.com"
    assert single_candidates[2] == "rita2@lifecare.gosmartclinic.com"


def test_staff_username_collision_resolution(client, doctor_fixture):
    doctor, doc_headers = doctor_fixture

    # Create 4 staff members all named "John Doe" in the same clinic
    created_usernames = []
    for i in range(4):
        res = client.post(
            "/api/v1/staff",
            json={
                "full_name": "John Doe",
                "phone": f"+91 99999 {10000 + i}",
                "role": "Doctor",
                "can_login": True,
            },
            headers=doc_headers,
        )
        assert res.status_code == 201, res.json()
        created_usernames.append(res.json()["username"])

    # Verify subdomain-locked sequence: default, then incremental numbers
    assert created_usernames[0] == f"john.doe@{SUB_DOMAIN}"
    assert created_usernames[1] == f"john.doe1@{SUB_DOMAIN}"
    assert created_usernames[2] == f"john.doe2@{SUB_DOMAIN}"
    assert created_usernames[3] == f"john.doe3@{SUB_DOMAIN}"

    # All generated usernames are unique
    assert len(set(created_usernames)) == 4


def test_custom_username_validation_and_collision(client, doctor_fixture):
    doctor, doc_headers = doctor_fixture

    # 1. Custom valid username (locked to @{tenant.slug}.{TENANT_BASE_DOMAIN})
    res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Alice Wonderland",
            "username": "alice.w",
            "phone": "+91 88888 11111",
            "role": "Nurse",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert res.status_code == 201
    assert res.json()["username"] == f"alice.w@{SUB_DOMAIN}"

    # 2. Collision with existing custom username
    res_dup = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Alice Williams",
            "username": "alice.w",
            "phone": "+91 88888 22222",
            "role": "Nurse",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert res_dup.status_code == 400
    assert "user id already exists" in res_dup.json()["detail"].lower()

    # 3. Invalid characters rejected at schema validation layer
    res_invalid = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Bob Builder",
            "username": "bob@builder!",
            "phone": "+91 88888 33333",
            "role": "Pharmacist",
        },
        headers=doc_headers,
    )
    assert res_invalid.status_code == 422


def test_token_version_invalidation_on_password_reset(client, doctor_fixture, db_session):
    doctor, doc_headers = doctor_fixture

    # 1. Create staff
    staff_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Karan Sharma",
            "phone": "+91 77777 11111",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert staff_res.status_code == 201
    staff_id = staff_res.json()["id"]
    username = staff_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, staff_id, username, "InitialPass123!")

    # 2. Staff logs in with User ID on clinic subdomain
    login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": username,
            "password": "InitialPass123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login_res.status_code == 200
    initial_token = login_res.json()["access_token"]
    staff_headers = {"Authorization": f"Bearer {initial_token}"}

    # 3. /me succeeds with initial token
    me_res = client.get("/api/v1/auth/me", headers=staff_headers)
    assert me_res.status_code == 200
    assert me_res.json()["username"] == username

    # 4. Self-service password change increments token_version and rotates session
    cp_res = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "InitialPass123!", "new_password": "NewSecretPass456!"},
        headers=staff_headers,
    )
    assert cp_res.status_code == 200
    new_token = cp_res.json()["access_token"]
    new_headers = {"Authorization": f"Bearer {new_token}"}

    # 5. Old token is immediately revoked
    revoked_me = client.get("/api/v1/auth/me", headers=staff_headers)
    assert revoked_me.status_code == 401
    assert "credentials have changed" in revoked_me.json()["detail"].lower()

    # 6. New token succeeds
    me_again = client.get("/api/v1/auth/me", headers=new_headers)
    assert me_again.status_code == 200

    # 7. Disabling can_login (True -> False) increments token_version and revokes active JWT (Issue #81)
    disable_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": False},
        headers=doc_headers,
    )
    assert disable_res.status_code == 200
    assert disable_res.json()["can_login"] is False
    assert disable_res.json()["token_version"] == 4

    revoked_after_disable = client.get("/api/v1/auth/me", headers=new_headers)
    assert revoked_after_disable.status_code == 401

    # 8. Repeated can_login=False while already off does not increment token_version further
    repeat_disable = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": False},
        headers=doc_headers,
    )
    assert repeat_disable.status_code == 200
    assert repeat_disable.json()["token_version"] == 4


def test_staff_token_without_token_version_claim_rejected(client, doctor_fixture, db_session):
    """
    Issue #34: Staff tokens without token_version claim must be rejected with 401.
    Prevents pre-revocation legacy or stripped tokens from bypassing session invalidation.
    """
    doctor, doc_headers = doctor_fixture

    # 1. Create staff member
    staff_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Aman Verma",
            "phone": "+91 98888 22222",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert staff_res.status_code == 201
    staff_id = staff_res.json()["id"]

    # 2. Mint token with user_type='staff' but OMIT token_version claim
    stripped_token = create_access_token(
        subject=staff_id,
        claims={
            "doctor_id": str(doctor.id),
            "user_type": "staff",
            "role": "Receptionist",
            "staff_id": staff_id,
            # token_version intentionally omitted
        },
    )
    stripped_headers = {"Authorization": f"Bearer {stripped_token}"}

    # 3. Access must be rejected with 401
    res = client.get("/api/v1/auth/me", headers=stripped_headers)
    assert res.status_code == 401
    assert "credentials have changed" in res.json()["detail"].lower()

    # 4. Mint token with explicit token_version=None
    null_token = create_access_token(
        subject=staff_id,
        claims={
            "doctor_id": str(doctor.id),
            "user_type": "staff",
            "role": "Receptionist",
            "staff_id": staff_id,
            "token_version": None,
        },
    )
    null_headers = {"Authorization": f"Bearer {null_token}"}

    res_null = client.get("/api/v1/auth/me", headers=null_headers)
    assert res_null.status_code == 401
    assert "credentials have changed" in res_null.json()["detail"].lower()

    # 5. Mint token with valid matching token_version=1
    valid_token = create_access_token(
        subject=staff_id,
        claims={
            "doctor_id": str(doctor.id),
            "user_type": "staff",
            "role": "Receptionist",
            "staff_id": staff_id,
            "token_version": 1,
        },
    )
    valid_headers = {"Authorization": f"Bearer {valid_token}"}

    res_valid = client.get("/api/v1/auth/me", headers=valid_headers)
    assert res_valid.status_code == 200
    assert res_valid.json()["id"] == staff_id


def test_staff_case_insensitive_login_resolution(client, doctor_fixture, db_session):
    """
    Issue #35: Staff login by User ID (with or without leading @) or email
    must resolve uniquely and case-insensitively.
    """
    doctor, doc_headers = doctor_fixture

    # 1. Create staff with User ID PoojaShah and email Pooja.Shah@Clinic.com
    staff_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Pooja Shah",
            "phone": "+91 97777 33333",
            "role": "Receptionist",
            "username": "PoojaShah",
            "email": "Pooja.Shah@Clinic.com",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert staff_res.status_code == 201
    staff_id = staff_res.json()["id"]
    _provision_staff_password_via_code(client, doc_headers, staff_id, staff_res.json()["username"], "LoginSecret123!")

    # 2. Login using @poojashah -> Rejected (must NOT use @)
    pooja_uid = staff_res.json()["username"]
    login1 = client.post(
        "/api/v1/auth/login",
        json={
            "email": f"@{pooja_uid}",
            "password": "LoginSecret123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login1.status_code == 422
    assert "invalid user id or password" in str(login1.json()).lower()

    # 3. Login using exact lowercase poojashah@{SUB_DOMAIN}
    login2 = client.post(
        "/api/v1/auth/login",
        json={
            "email": pooja_uid.lower(),
            "password": "LoginSecret123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login2.status_code == 200
    assert login2.json()["doctor"]["id"] == staff_id

    # 4. Login using uppercase POOJASHAH@{SUB_DOMAIN}
    login3 = client.post(
        "/api/v1/auth/login",
        json={
            "email": pooja_uid.upper(),
            "password": "LoginSecret123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login3.status_code == 200
    assert login3.json()["doctor"]["id"] == staff_id

    # 5. Attempt login using email pooja.shah@clinic.com on Staff tab -> Rejected cleanly
    login4 = client.post(
        "/api/v1/auth/login",
        json={
            "email": "pooja.shah@clinic.com",
            "password": "LoginSecret123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login4.status_code == 400
    assert "doesn't belong to this clinic" in str(login4.json()).lower()

    # 6. Login using mixed-case User ID PoojaShah@{SUB_DOMAIN}
    login5 = client.post(
        "/api/v1/auth/login",
        json={
            "email": f"PoojaShah@{SUB_DOMAIN}",
            "password": "LoginSecret123!",
            "portal_type": "staff",
        },
        headers=SUB_HDR,
    )
    assert login5.status_code == 200
    assert login5.json()["doctor"]["id"] == staff_id


def test_must_change_password_enforcement_and_clearance(client, doctor_fixture, db_session):
    """
    Test Issue #37 (legacy must_change_password=True compatibility):
    1. New provisioning sets must_change_password=False; legacy records with must_change_password=True remain enforced.
    2. Login returns must_change_password=True for legacy records.
    3. Accessing protected non-auth routes returns 403 Forbidden.
    4. Accessing /auth/me succeeds.
    5. Self-service password change validates current password and strength.
    6. Successful password change clears must_change_password to False and increments token_version.
    7. Old session token is invalidated.
    8. New session token can access all protected routes cleanly.
    """
    doctor, doc_headers = doctor_fixture

    # 1. Provision staff member (new flow starts without password and with must_change_password=False)
    prov_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Maya Roy",
            "email": "maya.roy@hospital.com",
            "phone": "+91 98765 11111",
            "role": "Nurse",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert prov_res.status_code == 201
    assert prov_res.json()["must_change_password"] is False
    assert prov_res.json()["has_password"] is False
    maya_user = prov_res.json()["username"]
    _provision_staff_password_via_code(client, doc_headers, prov_res.json()["id"], maya_user, "TempPass@123")
    # Simulate legacy must_change_password=True record in DB (Issue #37 compatibility)
    maya_row = db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(prov_res.json()["id"])).one()
    maya_row.must_change_password = True
    db_session.commit()

    # 2. Login as Maya Roy
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": maya_user, "password": "TempPass@123", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert login_res.status_code == 200
    auth_data = login_res.json()
    assert auth_data["doctor"]["must_change_password"] is True
    temp_token = auth_data["access_token"]
    temp_headers = {"Authorization": f"Bearer {temp_token}"}

    # 3. Accessing /auth/me succeeds even with must_change_password=True
    me_res = client.get("/api/v1/auth/me", headers=temp_headers)
    assert me_res.status_code == 200
    assert me_res.json()["must_change_password"] is True

    # 4. Accessing protected non-auth routes is blocked with 403
    blocked_res = client.get("/api/v1/staff", headers=temp_headers)
    assert blocked_res.status_code == 403
    assert "Password change required" in blocked_res.json()["detail"]

    # 5. Password change with wrong current password fails
    wrong_curr = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "WrongPassword!", "new_password": "NewSecretPass@456"},
        headers=temp_headers,
    )
    assert wrong_curr.status_code == 400
    assert "Current password is incorrect" in wrong_curr.json()["detail"]

    # 6. Password change with same password fails
    same_pass = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "TempPass@123", "new_password": "TempPass@123"},
        headers=temp_headers,
    )
    assert same_pass.status_code == 400
    assert "cannot be the same" in same_pass.json()["detail"]

    # 7. Password change with short new password fails (schema validator)
    short_pass = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "TempPass@123", "new_password": "123"},
        headers=temp_headers,
    )
    assert short_pass.status_code == 422

    # 8. Successful password change
    change_res = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "TempPass@123", "new_password": "MayaPrivatePass@789"},
        headers=temp_headers,
    )
    assert change_res.status_code == 200
    new_auth = change_res.json()
    assert new_auth["doctor"]["must_change_password"] is False
    new_token = new_auth["access_token"]
    new_headers = {"Authorization": f"Bearer {new_token}"}

    # 9. Old token is immediately invalidated (token_version incremented)
    old_token_res = client.get("/api/v1/auth/me", headers=temp_headers)
    assert old_token_res.status_code == 401
    assert "Credentials have changed" in old_token_res.json()["detail"]

    # 10. New token can access protected routes cleanly
    unblocked_res = client.get("/api/v1/staff", headers=new_headers)
    assert unblocked_res.status_code == 200

    # 11. Subsequent login with old password fails
    old_login = client.post(
        "/api/v1/auth/login",
        json={"email": maya_user, "password": "TempPass@123", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert old_login.status_code == 401

    # 12. Login with new password succeeds and must_change_password is False
    new_login = client.post(
        "/api/v1/auth/login",
        json={"email": maya_user, "password": "MayaPrivatePass@789", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert new_login.status_code == 200
    assert new_login.json()["doctor"]["must_change_password"] is False

    # 13. Once must_change_password is False, subsequent password changes require current_password
    no_curr_res = client.post(
        "/api/v1/auth/change-password",
        json={"new_password": "AnotherStrongPass@999"},
        headers=new_headers,
    )
    assert no_curr_res.status_code == 400
    assert "current password is required" in no_curr_res.json()["detail"].lower()


def test_can_login_toggle_without_password_and_code_invalidation(client, doctor_fixture, db_session):
    """Phase 2: can_login off->on needs no password; on->off bumps token_version and invalidates reset codes."""
    from app.core.security import current_reset_code, verify_staff_reset_code

    _, doc_headers = doctor_fixture

    # 1. Create staff without portal login
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Meera Nair",
            "phone": "+91 98765 77777",
            "role": "Receptionist",
            "can_login": False,
        },
        headers=doc_headers,
    )
    assert create_res.status_code == 201
    staff_id = create_res.json()["id"]
    assert create_res.json()["can_login"] is False
    assert create_res.json()["has_password"] is False
    assert create_res.json()["must_change_password"] is False
    assert create_res.json()["token_version"] == 1

    # 2. Enable portal login (off -> on) without password succeeds and ensures username exists
    enable_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": True},
        headers=doc_headers,
    )
    assert enable_res.status_code == 200
    enabled = enable_res.json()
    assert enabled["can_login"] is True
    assert enabled["username"] == f"meera.nair@{SUB_DOMAIN}"
    assert enabled["has_password"] is False
    assert enabled["token_version"] == 1

    # 3. Compute reset code while token_version == 1
    staff_obj = db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(staff_id)).one()
    code, _ = current_reset_code(staff_obj)
    assert verify_staff_reset_code(staff_obj, code) is True

    # 4. Disable portal login (on -> off) increments token_version and invalidates the old code
    disable_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": False},
        headers=doc_headers,
    )
    assert disable_res.status_code == 200
    assert disable_res.json()["can_login"] is False
    assert disable_res.json()["token_version"] == 2

    db_session.refresh(staff_obj)
    assert verify_staff_reset_code(staff_obj, code) is False


def test_staff_can_only_edit_own_avatar_and_nothing_else(client, doctor_fixture, db_session, tmp_path, monkeypatch):
    """Each staff member can upload and remove only their own profile image, and cannot mutate any other profile fields."""
    from app.core.storage import LocalStorage

    storage = LocalStorage(base_dir=str(tmp_path))
    monkeypatch.setattr("app.api.routes.auth.get_storage", lambda: storage)

    doctor, doc_headers = doctor_fixture
    original_doctor_avatar = doctor.avatar_url

    # Provision two staff members
    res_a = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Neha Sharma",
            "phone": "+91 98765 61111",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert res_a.status_code == 201
    staff_a = res_a.json()
    _provision_staff_password_via_code(client, doc_headers, staff_a["id"], staff_a["username"], "StrongPass123!")

    res_b = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Vikram Rao",
            "phone": "+91 98765 62222",
            "role": "Nurse",
            "can_login": True,
        },
        headers=doc_headers,
    )
    assert res_b.status_code == 201
    staff_b = res_b.json()
    _provision_staff_password_via_code(client, doc_headers, staff_b["id"], staff_b["username"], "StrongPass123!")

    login_a = client.post(
        "/api/v1/auth/login",
        json={"email": staff_a["username"], "password": "StrongPass123!", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert login_a.status_code == 200
    headers_a = {"Authorization": f"Bearer {login_a.json()['access_token']}"}

    # Invalid file type rejected
    bad_res = client.post(
        "/api/v1/auth/avatar",
        files={"file": ("note.txt", b"not-an-image", "text/plain")},
        headers=headers_a,
    )
    assert bad_res.status_code == 400

    # Valid PNG accepted for Staff A
    import io as _io
    from PIL import Image

    img_buf = _io.BytesIO()
    Image.new("RGB", (4, 4), color="green").save(img_buf, format="PNG")
    png_bytes = img_buf.getvalue()
    upload_res = client.post(
        "/api/v1/auth/avatar",
        files={"file": ("neha.png", png_bytes, "image/png")},
        headers=headers_a,
    )
    assert upload_res.status_code == 200
    new_avatar_url = upload_res.json()["avatar_url"]
    assert f"staff_{staff_a['id']}_" in new_avatar_url

    # /auth/me reflects Staff A's own avatar_url, while Staff B and Doctor remain untouched
    me_a = client.get("/api/v1/auth/me", headers=headers_a)
    assert me_a.status_code == 200
    assert me_a.json()["avatar_url"] == new_avatar_url

    db_session.refresh(doctor)
    assert doctor.avatar_url == original_doctor_avatar

    staff_b_obj = db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(staff_b["id"])).one()
    assert staff_b_obj.avatar_url is None

    # Staff A still cannot edit profile fields, clinic settings, or owner avatar
    assert client.put("/api/v1/doctor/profile", json={"full_name": "Hacked"}, headers=headers_a).status_code == 403
    assert client.post("/api/v1/doctor/avatar", files={"file": ("neha.png", png_bytes, "image/png")}, headers=headers_a).status_code == 403
    assert client.put(f"/api/v1/staff/{staff_a['id']}", json={"full_name": "Hacked"}, headers=headers_a).status_code == 403

    # Staff A can remove only their own avatar
    del_res = client.delete("/api/v1/auth/avatar", headers=headers_a)
    assert del_res.status_code == 200
    assert del_res.json()["avatar_url"] is None

    me_a_after = client.get("/api/v1/auth/me", headers=headers_a)
    assert me_a_after.status_code == 200
    assert me_a_after.json()["avatar_url"] is None


def test_staff_login_per_account_lockout_and_reset_unlock(client, db_session, doctor_fixture, monkeypatch):
    """Repeated failed staff login attempts lock the account across IPs and clear on reset code issuance."""
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)
    doctor, owner_headers = doctor_fixture
    staff_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Lockout Staff",
            "role": "Receptionist",
            "department": "Front Desk",
            "phone": "+919876543210",
            "can_login": True,
            "username": "lockout.staff",
        },
        headers=owner_headers,
    )
    assert staff_res.status_code == 201
    staff_id = staff_res.json()["id"]
    lockout_uid = staff_res.json()["username"]

    code_res = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=owner_headers)
    assert code_res.status_code == 200
    reset_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={
            "username": lockout_uid,
            "code": code_res.json()["code"],
            "new_password": "StrongStaff@123",
        },
        headers=SUB_HDR,
    )
    assert reset_res.status_code == 200

    # 5 failed login attempts from distinct IPs trigger per-account lockout on 6th attempt
    for i in range(5):
        res = client.post(
            "/api/v1/auth/login",
            json={"email": lockout_uid, "password": "WrongPassword@1", "portal_type": "staff"},
            headers={"X-Forwarded-For": f"198.51.100.{i + 10}", **SUB_HDR},
        )
        assert res.status_code == 401

    locked_res = client.post(
        "/api/v1/auth/login",
        json={"email": lockout_uid, "password": "StrongStaff@123", "portal_type": "staff"},
        headers={"X-Forwarded-For": "198.51.100.99", **SUB_HDR},
    )
    assert locked_res.status_code == 403
    assert "temporarily locked" in locked_res.json()["detail"].lower()

    # Clinic owner issuing a fresh reset code unlocks the staff account
    unlock_code_res = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=owner_headers)
    assert unlock_code_res.status_code == 200

    ok_res = client.post(
        "/api/v1/auth/login",
        json={"email": lockout_uid, "password": "StrongStaff@123", "portal_type": "staff"},
        headers={"X-Forwarded-For": "198.51.100.100", **SUB_HDR},
    )
    assert ok_res.status_code == 200


