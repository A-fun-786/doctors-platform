import uuid
from datetime import date, time
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.main import app
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.models.appointment import Appointment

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
def test_doctor_and_auth(db_session):
    doctor = Doctor(
        id=uuid.uuid4(),
        email="doctor.sharma@apollo.com",
        full_name="Dr. Rajesh Sharma",
        phone="+919876543210",
        speciality="Cardiology",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        clinic_name="Apollo Heart Clinic",
        slug=f"apollo-{uuid.uuid4().hex[:6]}",
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(doctor)

    token = create_access_token(str(doctor.id))
    headers = {"Authorization": f"Bearer {token}"}
    return doctor, headers


@pytest.fixture
def other_doctor_and_auth(db_session):
    doctor = Doctor(
        id=uuid.uuid4(),
        email="doctor.verma@fortis.com",
        full_name="Dr. Anita Verma",
        phone="+919876543211",
        speciality="Pediatrics",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.flush()

    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        clinic_name="Fortis Care",
        slug=f"fortis-{uuid.uuid4().hex[:6]}",
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(doctor)

    token = create_access_token(str(doctor.id))
    headers = {"Authorization": f"Bearer {token}"}
    return doctor, headers


# ---------------------------------------------------------------------------
# Test Suite: Staff Roster CRUD & Multi-Tenant Isolation
# ---------------------------------------------------------------------------
def test_create_doctor_staff_member(client, test_doctor_and_auth):
    doctor, headers = test_doctor_and_auth

    payload = {
        "full_name": "Dr. Sameer Joshi",
        "email": "dr.sameer@apollo.com",
        "phone": "+919876599999",
        "role": "Doctor",
        "department": "Clinical",
        "employment_type": "full_time",
        "status": "active",
        "base_salary_paise": 12000000,  # ₹1,20,000
    }

    res = client.post("/api/v1/staff", json=payload, headers=headers)
    assert res.status_code == 201
    data = res.json()
    assert data["role"] == "Doctor"
    assert data["department"] == "Clinical"
    assert data["full_name"] == "Dr. Sameer Joshi"
    assert data["doctor_id"] == str(doctor.id)


def test_create_and_list_staff(client, test_doctor_and_auth):
    doctor, headers = test_doctor_and_auth

    payload = {
        "full_name": "Priya Patel",
        "email": "priya.p@apollo.com",
        "phone": "+919876500001",
        "role": "Nurse",
        "department": "Nursing",
        "employment_type": "full_time",
        "status": "active",
        "base_salary_paise": 2800000,  # ₹28,000
        "emergency_contact": "Ramesh Patel (+919876500002)",
        "notes": "Senior triage nurse with ICU experience",
    }

    res = client.post("/api/v1/staff", json=payload, headers=headers)
    assert res.status_code == 201
    data = res.json()
    assert data["full_name"] == "Priya Patel"
    assert data["role"] == "Nurse"
    assert data["base_salary_paise"] == 2800000
    assert data["doctor_id"] == str(doctor.id)

    # List staff
    list_res = client.get("/api/v1/staff", headers=headers)
    assert list_res.status_code == 200
    staff_list = list_res.json()
    assert len(staff_list) == 1
    assert staff_list[0]["id"] == data["id"]


def test_staff_search_and_filter(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # Add 2 staff members
    client.post(
        "/api/v1/staff",
        json={"full_name": "Kavita Rao", "phone": "+919876511111", "role": "Receptionist", "department": "Front Desk"},
        headers=headers,
    )
    client.post(
        "/api/v1/staff",
        json={"full_name": "Dr. Suresh Kumar", "phone": "+919876522222", "role": "Doctor", "department": "Clinical"},
        headers=headers,
    )

    # Filter by department
    res_front = client.get("/api/v1/staff?department=Front Desk", headers=headers)
    assert res_front.status_code == 200
    assert len(res_front.json()) == 1
    assert res_front.json()[0]["full_name"] == "Kavita Rao"

    # Search by keyword
    res_search = client.get("/api/v1/staff?search=Suresh", headers=headers)
    assert res_search.status_code == 200
    assert len(res_search.json()) == 1
    assert res_search.json()[0]["role"] == "Doctor"


def test_staff_update_and_delete(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # Create
    res = client.post(
        "/api/v1/staff",
        json={"full_name": "Amit Sen", "phone": "+919876533333", "role": "Receptionist"},
        headers=headers,
    )
    staff_id = res.json()["id"]

    # Update
    update_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"full_name": "Amit Kumar Sen", "role": "Billing Executive"},
        headers=headers,
    )
    assert update_res.status_code == 200
    assert update_res.json()["full_name"] == "Amit Kumar Sen"
    assert update_res.json()["role"] == "Billing Executive"

    # Delete
    del_res = client.delete(f"/api/v1/staff/{staff_id}", headers=headers)
    assert del_res.status_code == 204

    # Verify not found
    get_res = client.get(f"/api/v1/staff/{staff_id}", headers=headers)
    assert get_res.status_code == 404


def _provision_staff_password_via_code(
    client,
    headers,
    staff_id: str,
    username: str,
    password: str,
    sub_hdr: dict | None = None,
) -> None:
    """Provision or reset a staff member's password via the Issue #97 one-time code flow."""
    code_res = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=headers)
    assert code_res.status_code == 200, code_res.text
    code = code_res.json()["code"]
    req_hdr = sub_hdr or {"X-GSC-Tenant-Host": username.split("@", 1)[1]}
    reset_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": username, "code": code, "new_password": password},
        headers=req_hdr,
    )
    assert reset_res.status_code == 200, reset_res.text


def test_staff_edit_profile_comprehensive(client, test_doctor_and_auth, db_session):
    doc, headers = test_doctor_and_auth
    expected_domain = f"{doc.tenant.slug}.localhost:3000"
    sub_hdr = {"X-GSC-Tenant-Host": expected_domain}

    # 1. Create a staff member with initial details
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Rohit Sharma",
            "phone": "+919876599991",
            "role": "Doctor",
            "department": "Clinical",
            "employment_type": "full_time",
            "base_salary_paise": 6500000,
            "emergency_contact": "Ritika (+919876599992)",
            "notes": "General OPD surgeon",
            "can_login": True,
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    staff_data = create_res.json()
    staff_id = staff_data["id"]
    initial_username = staff_data["username"]
    assert initial_username == f"rohit.sharma@{expected_domain}"
    assert staff_data["has_password"] is False
    assert staff_data["must_change_password"] is False

    _provision_staff_password_via_code(client, headers, staff_id, initial_username, "InitialPass@123", sub_hdr)

    # 2. Edit Profile: Update personal, contact, compensation, and notes
    rohit_senior_uid = f"rohit.senior@{expected_domain}"
    edit_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={
            "full_name": "Dr. Rohit S. Sharma",
            "phone": "+919876588888",
            "role": "Senior Consultant",
            "department": "Surgery",
            "status": "on_leave",
            "base_salary_paise": 8500000,
            "emergency_contact": "Ritika S (+919876588889)",
            "notes": "Promoted to Senior Consultant, currently on scheduled leave",
            "username": "rohit.senior",
        },
        headers=headers,
    )
    assert edit_res.status_code == 200
    updated = edit_res.json()
    assert updated["full_name"] == "Dr. Rohit S. Sharma"
    assert updated["phone"] == "+919876588888"
    assert updated["role"] == "Senior Consultant"
    assert updated["department"] == "Surgery"
    assert updated["status"] == "on_leave"
    assert updated["base_salary_paise"] == 8500000
    assert updated["emergency_contact"] == "Ritika S (+919876588889)"
    assert updated["notes"] == "Promoted to Senior Consultant, currently on scheduled leave"
    assert updated["username"] == rohit_senior_uid
    assert updated["has_password"] is True

    # 3. Verify login is rejected while on_leave
    on_leave_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": rohit_senior_uid,
            "password": "InitialPass@123",
            "portal_type": "staff",
        },
        headers=sub_hdr,
    )
    assert on_leave_res.status_code == 401
    assert "Staff account is inactive" in on_leave_res.json()["detail"]

    # 4. Set status back to active and reset password via code flow
    client.put(
        f"/api/v1/staff/{staff_id}",
        json={"status": "active"},
        headers=headers,
    )
    _provision_staff_password_via_code(client, headers, staff_id, rohit_senior_uid, "UpdatedPass@456", sub_hdr)

    # 5. Verify login succeeds with updated username and new password
    login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": rohit_senior_uid,
            "password": "UpdatedPass@456",
            "portal_type": "staff",
        },
        headers=sub_hdr,
    )
    assert login_res.status_code == 200
    assert login_res.json()["doctor"]["username"] == rohit_senior_uid
    assert login_res.json()["doctor"]["role"] == "Senior Consultant"

    # 6. Verify old password fails
    old_pw_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": rohit_senior_uid,
            "password": "InitialPass@123",
            "portal_type": "staff",
        },
        headers=sub_hdr,
    )
    assert old_pw_res.status_code == 401

    # 7. Create another staff member to test username collision prevention on edit
    client.post(
        "/api/v1/staff",
        json={
            "full_name": "Suresh Raina",
            "phone": "+919876577777",
            "role": "Receptionist",
            "can_login": True,
            "username": "suresh.raina",
        },
        headers=headers,
    )

    # Attempt to edit Rohit's username to suresh.raina -> must fail with 400
    collision_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"username": "suresh.raina"},
        headers=headers,
    )
    assert collision_res.status_code == 400
    assert "User ID already exists" in collision_res.json()["detail"]

    # 8. Disable portal login access -> increments token_version
    disable_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": False},
        headers=headers,
    )
    assert disable_res.status_code == 200
    assert disable_res.json()["can_login"] is False
    # 2 code-reset provisions + status active -> on_leave + disabling can_login = token_version 5
    assert disable_res.json()["token_version"] == 5

    # Attempt login after disabling -> must be rejected (401 unauthorized)
    disabled_login_res = client.post(
        "/api/v1/auth/login",
        json={
            "email": rohit_senior_uid,
            "password": "UpdatedPass@456",
            "portal_type": "staff",
        },
        headers=sub_hdr,
    )
    assert disabled_login_res.status_code == 401
    assert "Invalid credentials" in disabled_login_res.json()["detail"]


def test_staff_multi_tenant_isolation(client, test_doctor_and_auth, other_doctor_and_auth):
    doc_a, headers_a = test_doctor_and_auth
    _, headers_b = other_doctor_and_auth

    # Doctor A creates a staff member
    res = client.post(
        "/api/v1/staff",
        json={"full_name": "Dr. A's Assistant", "phone": "+919876544444", "role": "Receptionist"},
        headers=headers_a,
    )
    staff_id = res.json()["id"]

    # Doctor B lists staff -> should be empty
    list_b = client.get("/api/v1/staff", headers=headers_b)
    assert list_b.status_code == 200
    assert len(list_b.json()) == 0

    # Doctor B tries to access Doctor A's staff directly -> 404
    get_b = client.get(f"/api/v1/staff/{staff_id}", headers=headers_b)
    assert get_b.status_code == 404


def test_summary_metrics(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # Add staff
    client.post(
        "/api/v1/staff",
        json={"full_name": "Dr. Specialist", "phone": "+919876577771", "role": "Doctor", "department": "Cardiology"},
        headers=headers,
    )
    client.post(
        "/api/v1/staff",
        json={"full_name": "Nurse Staff", "phone": "+919876577772", "role": "Nurse", "department": "Nursing"},
        headers=headers,
    )

    summary_res = client.get("/api/v1/staff/summary", headers=headers)
    assert summary_res.status_code == 200
    summary = summary_res.json()
    assert summary["total_staff"] == 2
    assert summary["active_staff"] == 2
    assert summary["doctors_count"] == 1
    assert summary["departments_count"] == 2


def test_staff_phone_and_email_validation(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # 1. Reject invalid phone with letters
    res_bad_phone1 = client.post(
        "/api/v1/staff",
        json={"full_name": "Test User", "phone": "invalid_phone", "role": "Receptionist"},
        headers=headers,
    )
    assert res_bad_phone1.status_code == 422

    # 2. Reject phone with too few digits (< 10)
    res_bad_phone2 = client.post(
        "/api/v1/staff",
        json={"full_name": "Test User", "phone": "12345", "role": "Receptionist"},
        headers=headers,
    )
    assert res_bad_phone2.status_code == 422

    # 2b. Reject Indian mobile numbers that are not strictly 10 valid digits starting with 6-9
    #     (including +91 bypasses via whitespace/parentheses after '+' and international repeated-digit numbers)
    for bad_in_phone in [
        "+91 987654321",
        "+91 98765432101",
        "+91 5876543210",
        "0123456789",
        "+91 9999999999",
        "+ 91 12345",
        "+(91) 12345",
        "+ 91 5876543210",
        "+44 9999999999",
        "+1 5555555555",
        "+971 555555555",
        "+1809 2222222",
    ]:
        res_bad_in = client.post(
            "/api/v1/staff",
            json={"full_name": "Test User", "phone": bad_in_phone, "role": "Receptionist"},
            headers=headers,
        )
        assert res_bad_in.status_code == 422, f"Expected 422 for invalid phone {bad_in_phone}"

    # 3. Reject invalid email format
    res_bad_email = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Test User",
            "phone": "+91 98765 43210",
            "email": "not-an-email-at-all",
            "role": "Receptionist",
        },
        headers=headers,
    )
    assert res_bad_email.status_code == 422

    # 4. Accept valid phone and email
    res_valid = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Valid Member",
            "phone": "+91 98765 43210",
            "email": "valid.staff@clinic.com",
            "role": "Receptionist",
        },
        headers=headers,
    )
    assert res_valid.status_code == 201
    staff_id = res_valid.json()["id"]

    # 5. Reject update with invalid phone
    res_bad_update_phone = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"phone": "bad-phone-xyz"},
        headers=headers,
    )
    assert res_bad_update_phone.status_code == 422

    # 6. Reject update with invalid email
    res_bad_update_email = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"email": "bad-email@"},
        headers=headers,
    )
    assert res_bad_update_email.status_code == 422

    # 7. Accept valid international mobile numbers (e.g. UK +44, and numbers ending in repeated digits)
    for idx, valid_intl in enumerate(["+44 7911123456", "+1 202 5555555", "+44 20 88888888"]):
        res_intl = client.post(
            "/api/v1/staff",
            json={
                "full_name": f"Intl Member {idx}",
                "phone": valid_intl,
                "role": "Receptionist",
            },
            headers=headers,
        )
        assert res_intl.status_code == 201, f"Expected 201 for valid phone {valid_intl}"


def test_staff_username_at_symbol_normalization(client, test_doctor_and_auth):
    doc, headers = test_doctor_and_auth
    expected_domain = f"{doc.tenant.slug}.localhost:3000"

    # Sending username with leading '@' on creation must be rejected (Issue #69 / #108)
    res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Prefix Test",
            "phone": "+91 98765 43210",
            "role": "Receptionist",
            "username": "@prefix.user",
        },
        headers=headers,
    )
    assert res.status_code == 422

    # Foreign domain must be rejected with 400
    foreign_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Prefix Test",
            "phone": "+91 98765 43210",
            "role": "Receptionist",
            "username": "prefix.user@otherclinic.gosmartclinic.com",
        },
        headers=headers,
    )
    assert foreign_res.status_code == 400

    # Creating with exact clinic-locked domain User ID succeeds
    valid_uid = f"prefix.user@{expected_domain}"
    valid_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Prefix Test",
            "phone": "+91 98765 43210",
            "role": "Receptionist",
            "username": valid_uid,
        },
        headers=headers,
    )
    assert valid_res.status_code == 201
    assert valid_res.json()["username"] == valid_uid
    staff_id = valid_res.json()["id"]

    # Updating username with leading '@' must still be rejected
    upd_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"username": "@prefix.user2"},
        headers=headers,
    )
    assert upd_res.status_code == 422


def test_staff_update_email_collision_prevented(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # Create Staff 1 with can_login=True and email
    res1 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Staff One",
            "phone": "+91 98765 11111",
            "role": "Receptionist",
            "email": "staff.one@clinic.com",
            "can_login": True,
        },
        headers=headers,
    )
    assert res1.status_code == 201

    # Create Staff 2 with can_login=True and different email
    res2 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Staff Two",
            "phone": "+91 98765 22222",
            "role": "Nurse",
            "email": "staff.two@clinic.com",
            "can_login": True,
        },
        headers=headers,
    )
    assert res2.status_code == 201
    staff2_id = res2.json()["id"]

    # Updating Staff 2's email to Staff 1's email must be rejected with 400
    res_collide = client.put(
        f"/api/v1/staff/{staff2_id}",
        json={"email": "staff.one@clinic.com"},
        headers=headers,
    )
    assert res_collide.status_code == 400
    assert "already exists" in res_collide.json()["detail"]


def test_staff_doctor_speciality_creation_and_update(client, test_doctor_and_auth):
    _, headers = test_doctor_and_auth

    # 1. Create Doctor with explicit speciality
    res_doc = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Aarav Mehta",
            "phone": "+91 98765 77777",
            "role": "Doctor",
            "speciality": "Cardiologist",
        },
        headers=headers,
    )
    assert res_doc.status_code == 201
    doc_data = res_doc.json()
    assert doc_data["speciality"] == "Cardiologist"
    doc_id = doc_data["id"]

    # 2. Update Doctor's speciality
    res_update = client.put(
        f"/api/v1/staff/{doc_id}",
        json={"speciality": "Neurologist"},
        headers=headers,
    )
    assert res_update.status_code == 200
    assert res_update.json()["speciality"] == "Neurologist"

    # 3. Create Doctor without speciality -> defaults to General Physician
    res_default = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Maya Sen",
            "phone": "+91 98765 88888",
            "role": "Junior Doctor",
        },
        headers=headers,
    )
    assert res_default.status_code == 201
    assert res_default.json()["speciality"] == "General Physician"

    # 4. Create non-doctor -> speciality is None
    res_nurse = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Sunita",
            "phone": "+91 98765 99999",
            "role": "Nurse",
        },
        headers=headers,
    )
    assert res_nurse.status_code == 201
    assert res_nurse.json()["speciality"] is None

    # 5. Role downgrade: change doctor to receptionist -> speciality cleared
    res_downgrade = client.put(
        f"/api/v1/staff/{doc_id}",
        json={"role": "Receptionist"},
        headers=headers,
    )
    assert res_downgrade.status_code == 200
    assert res_downgrade.json()["role"] == "Receptionist"
    assert res_downgrade.json()["speciality"] is None


def test_delete_staff_with_active_appointments_blocked(client, test_doctor_and_auth, db_session):
    """Test (#26): Cannot delete a staff member who has active (BOOKED) appointments."""
    doctor, headers = test_doctor_and_auth

    # 1. Create a staff doctor
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Ananya Roy",
            "phone": "+91 98765 11122",
            "role": "Doctor",
            "speciality": "Pediatrician",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    staff_id = uuid.UUID(create_res.json()["id"])

    # 2. Add an active appointment for this staff doctor
    appt = Appointment(
        doctor_id=doctor.id,
        staff_id=staff_id,
        patient_name="Baby John",
        date=date(2026, 12, 1),
        start_time=time(10, 0),
        end_time=time(10, 30),
        status="BOOKED",
    )
    db_session.add(appt)
    db_session.commit()

    # 3. Attempt to delete the staff doctor -> must be rejected with 400
    del_res = client.delete(f"/api/v1/staff/{staff_id}", headers=headers)
    assert del_res.status_code == 400
    assert "active appointment" in del_res.json()["detail"].lower()
    assert "reassign" in del_res.json()["detail"].lower()

    # Verify staff still exists
    get_res = client.get(f"/api/v1/staff/{staff_id}", headers=headers)
    assert get_res.status_code == 200


def test_delete_staff_with_completed_appointments_blocked(client, test_doctor_and_auth, db_session):
    """Test (#26): Cannot delete a staff member who has completed consultations to preserve clinical records."""
    doctor, headers = test_doctor_and_auth

    # 1. Create a staff doctor
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Vikram Seth",
            "phone": "+91 98765 33344",
            "role": "Doctor",
            "speciality": "Cardiologist",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    staff_id = uuid.UUID(create_res.json()["id"])

    # 2. Add a completed appointment for this staff doctor
    appt = Appointment(
        doctor_id=doctor.id,
        staff_id=staff_id,
        patient_name="Senior Patient",
        date=date(2026, 11, 1),
        start_time=time(11, 0),
        end_time=time(11, 30),
        status="COMPLETED",
    )
    db_session.add(appt)
    db_session.commit()

    # 3. Attempt to delete -> must be rejected with 400
    del_res = client.delete(f"/api/v1/staff/{staff_id}", headers=headers)
    assert del_res.status_code == 400
    assert "completed consultation record" in del_res.json()["detail"].lower()
    assert "inactive" in del_res.json()["detail"].lower()

    # 4. Deactivating (setting status to inactive) succeeds
    update_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"status": "inactive"},
        headers=headers,
    )
    assert update_res.status_code == 200
    assert update_res.json()["status"] == "inactive"


def test_delete_staff_after_cancellation_or_no_appointments_succeeds(client, test_doctor_and_auth, db_session):
    """Test (#26): Deleting a staff doctor with only cancelled appointments (or 0 appointments) succeeds."""
    doctor, headers = test_doctor_and_auth

    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Temp Doctor",
            "phone": "+91 98765 55566",
            "role": "Doctor",
            "speciality": "General Physician",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    staff_id = uuid.UUID(create_res.json()["id"])

    # Add a cancelled appointment
    appt = Appointment(
        doctor_id=doctor.id,
        staff_id=staff_id,
        patient_name="Cancelled Patient",
        date=date(2026, 12, 10),
        start_time=time(9, 0),
        end_time=time(9, 30),
        status="CANCELLED",
    )
    db_session.add(appt)
    db_session.commit()

    # Delete succeeds with 204
    del_res = client.delete(f"/api/v1/staff/{staff_id}", headers=headers)
    assert del_res.status_code == 204


def test_clinic_owner_sees_compensation_and_notes(client, test_doctor_and_auth):
    """Test (#33): Clinic owner can view compensation, emergency contact, and notes."""
    _, headers = test_doctor_and_auth

    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Dr. Confidential Staff",
            "phone": "+91 98765 77788",
            "role": "Doctor",
            "speciality": "Cardiologist",
            "base_salary_paise": 9500000,
            "emergency_contact": "Spouse (+919876500011)",
            "notes": "Highly confidential HR evaluation notes",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    staff_id = create_res.json()["id"]

    # Owner GET list -> fields are present
    list_res = client.get("/api/v1/staff", headers=headers)
    assert list_res.status_code == 200
    target = next((s for s in list_res.json() if s["id"] == staff_id), None)
    assert target is not None
    assert target["base_salary_paise"] == 9500000
    assert target["emergency_contact"] == "Spouse (+919876500011)"
    assert target["notes"] == "Highly confidential HR evaluation notes"

    # Owner GET single -> fields are present
    single_res = client.get(f"/api/v1/staff/{staff_id}", headers=headers)
    assert single_res.status_code == 200
    data = single_res.json()
    assert data["base_salary_paise"] == 9500000
    assert data["emergency_contact"] == "Spouse (+919876500011)"
    assert data["notes"] == "Highly confidential HR evaluation notes"


def test_case_insensitive_username_uniqueness_enforced(client, test_doctor_and_auth):
    """
    Issue #35 & #69: Staff username uniqueness must be strictly case-insensitive,
    and '@' in usernames must be rejected on create/update.
    """
    doc, headers = test_doctor_and_auth
    expected_domain = f"{doc.tenant.slug}.localhost:3000"

    # 0. Attempt to create staff with '@' in username -> rejected with 422
    res_at = client.post(
        "/api/v1/staff",
        json={
            "full_name": "John Doe",
            "phone": "+91 99999 00000",
            "role": "Receptionist",
            "username": "@JohnDoe",
        },
        headers=headers,
    )
    assert res_at.status_code == 422

    # 1. Create staff with mixed-case username JohnDoe (locked to clinic domain)
    res1 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "John Doe",
            "phone": "+91 99999 11111",
            "role": "Receptionist",
            "username": "JohnDoe",
            "can_login": True,
        },
        headers=headers,
    )
    assert res1.status_code == 201
    assert res1.json()["username"] == f"johndoe@{expected_domain}"

    # 2. Attempt to create another staff with lowercase johndoe
    res2 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Johnny Junior",
            "phone": "+91 99999 22222",
            "role": "Nurse",
            "username": "johndoe",
        },
        headers=headers,
    )
    assert res2.status_code == 400
    assert "already exists" in res2.json()["detail"].lower()

    # 3. Attempt to create another staff with uppercase JOHNDOE
    res3 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Big John",
            "phone": "+91 99999 33333",
            "role": "Nurse",
            "username": "JOHNDOE",
        },
        headers=headers,
    )
    assert res3.status_code == 400
    assert "already exists" in res3.json()["detail"].lower()

    # 4. Create another staff with distinct username
    res4 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Alice Smith",
            "phone": "+91 99999 44444",
            "role": "Nurse",
            "username": "alicesmith",
        },
        headers=headers,
    )
    assert res4.status_code == 201
    staff2_id = res4.json()["id"]

    # 5. Attempt to update Alice's username to JOHNDOE -> must fail with 400
    res_update = client.put(
        f"/api/v1/staff/{staff2_id}",
        json={"username": "JOHNDOE"},
        headers=headers,
    )
    assert res_update.status_code == 400
    assert "already exists" in res_update.json()["detail"].lower()


def test_case_insensitive_login_email_uniqueness_enforced(client, test_doctor_and_auth):
    """
    Issue #35: Staff login-enabled emails must be strictly case-insensitive unique.
    Updates that keep or disable login cannot claim an active login email.
    """
    _, headers = test_doctor_and_auth

    # 1. Create staff with mixed-case email Nurse.Joy@Hospital.com and can_login=True
    res1 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Joy",
            "email": "Nurse.Joy@Hospital.com",
            "phone": "+91 88888 11111",
            "role": "Nurse",
            "can_login": True,
        },
        headers=headers,
    )
    assert res1.status_code == 201
    assert res1.json()["email"] == "nurse.joy@hospital.com"

    # 2. Attempt to create another staff with lowercase nurse.joy@hospital.com and can_login=True
    res2 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Joy Sister",
            "email": "nurse.joy@hospital.com",
            "phone": "+91 88888 22222",
            "role": "Nurse",
            "can_login": True,
        },
        headers=headers,
    )
    assert res2.status_code == 400
    assert "login email already exists" in res2.json()["detail"].lower()

    # 3. Create staff without login
    res3 = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Officer Jenny",
            "email": "jenny@police.com",
            "phone": "+91 88888 33333",
            "role": "Receptionist",
            "can_login": False,
        },
        headers=headers,
    )
    assert res3.status_code == 201
    staff3_id = res3.json()["id"]

    # 4. Attempt to update Officer Jenny's email to NURSE.JOY@HOSPITAL.COM (with can_login=False)
    # Must reject because nurse.joy@hospital.com is an active login account
    res_update = client.put(
        f"/api/v1/staff/{staff3_id}",
        json={"email": "NURSE.JOY@HOSPITAL.COM"},
        headers=headers,
    )
    assert res_update.status_code == 400
    assert "login email already exists" in res_update.json()["detail"].lower()


def test_create_and_update_staff_rejects_existing_doctor_email(client, test_doctor_and_auth):
    """Test that creating or updating a staff member rejects emails of registered doctors (Issue #36)."""
    doctor, headers = test_doctor_and_auth
    # doctor.email is known (from doctor_fixture)

    # 1. Attempt to create staff with doctor's email
    res_create = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Duplicate Email Staff",
            "email": doctor.email.upper(),  # Test case-insensitivity
            "phone": "+91 88888 44444",
            "role": "Nurse",
            "can_login": True,
        },
        headers=headers,
    )
    assert res_create.status_code == 400
    assert "clinic administrator" in res_create.json()["detail"].lower()

    # 2. Create a valid staff member
    res_valid = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Valid Member X",
            "email": "unique.member@clinic.com",
            "phone": "+91 88888 55555",
            "role": "Receptionist",
            "can_login": True,
        },
        headers=headers,
    )
    assert res_valid.status_code == 201
    valid_id = res_valid.json()["id"]

    # 3. Attempt to update staff's email to doctor.email
    res_update = client.put(
        f"/api/v1/staff/{valid_id}",
        json={"email": doctor.email},
        headers=headers,
    )
    assert res_update.status_code == 400
    assert "clinic administrator" in res_update.json()["detail"].lower()


def test_migration_015_deduplicates_case_colliding_usernames_and_login_emails():
    """Test that Migration 015 upgrade() safely drops idx_staff_username first and deduplicates collisions."""
    import importlib.util
    from pathlib import Path
    import sqlalchemy as sa
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    mig_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "020_staff_case_insensitive_unique_indexes.py"
    )
    spec = importlib.util.spec_from_file_location("mig_015", mig_path)
    mig_015 = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mig_015)

    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE staff_members ("
                "id TEXT PRIMARY KEY, "
                "username TEXT, "
                "email TEXT, "
                "can_login BOOLEAN NOT NULL DEFAULT 0, "
                "created_at TEXT NOT NULL"
                ")"
            )
        )
        # Pre-015 case-sensitive unique index
        conn.execute(sa.text("CREATE UNIQUE INDEX idx_staff_username ON staff_members (username)"))

        # Insert case-colliding usernames and login-enabled emails that were allowed before Migration 015
        conn.execute(
            sa.text(
                "INSERT INTO staff_members (id, username, email, can_login, created_at) VALUES "
                "('11111111-1111-1111-1111-111111111111', 'John.Doe', 'Nurse@Clinic.com', 1, '2026-01-01T00:00:00Z'), "
                "('22222222-2222-2222-2222-222222222222', 'john.doe', 'nurse@clinic.com', 1, '2026-01-02T00:00:00Z')"
            )
        )

        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            mig_015.upgrade()

        rows = conn.execute(
            sa.text("SELECT id, username, email FROM staff_members ORDER BY created_at ASC")
        ).fetchall()
        assert rows[0] == ("11111111-1111-1111-1111-111111111111", "john.doe", "nurse@clinic.com")
        assert rows[1][1] == "john.doe.222222"
        assert rows[1][2] is None





def test_staff_optional_phone_create_and_clear(client, test_doctor_and_auth):
    """Issue #105: Staff can be created without phone and phone can be cleared on update."""
    _, headers = test_doctor_and_auth

    # 1. Create with omitted phone
    res1 = client.post(
        "/api/v1/staff",
        json={"full_name": "No Phone Staff", "role": "Receptionist"},
        headers=headers,
    )
    assert res1.status_code == 201
    assert res1.json()["phone"] is None

    # 2. Create with null and empty string phone
    res2 = client.post(
        "/api/v1/staff",
        json={"full_name": "Null Phone Staff", "role": "Nurse", "phone": None},
        headers=headers,
    )
    assert res2.status_code == 201
    assert res2.json()["phone"] is None

    res3 = client.post(
        "/api/v1/staff",
        json={"full_name": "Empty Phone Staff", "role": "Nurse", "phone": ""},
        headers=headers,
    )
    assert res3.status_code == 201
    assert res3.json()["phone"] is None

    # 3. Create with phone then clear it to null on update
    res4 = client.post(
        "/api/v1/staff",
        json={"full_name": "Clear Phone Staff", "role": "Nurse", "phone": "+91 98765 43210"},
        headers=headers,
    )
    assert res4.status_code == 201
    staff_id = res4.json()["id"]

    upd = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"phone": None},
        headers=headers,
    )
    assert upd.status_code == 200
    assert upd.json()["phone"] is None


def test_suggest_staff_username_and_edge_cases(client, test_doctor_and_auth):
    """Issue #108 + Subdomain Lock: Automatic & unique Staff User ID generation locked to tenant slug."""
    doc, headers = test_doctor_and_auth
    expected_domain = f"{doc.tenant.slug}.localhost:3000"

    # 1. Suggest username for a standard name
    s1 = client.get(
        "/api/v1/staff/suggest-username",
        params={"full_name": "Dr. Priya Nair"},
        headers=headers,
    )
    assert s1.status_code == 200
    assert s1.json()["username"] == f"priya.nair@{expected_domain}"

    # 2. Create first Priya Nair (auto-generated username)
    c1 = client.post(
        "/api/v1/staff",
        json={"full_name": "Dr. Priya Nair", "role": "Nurse", "can_login": True},
        headers=headers,
    )
    assert c1.status_code == 201
    assert c1.json()["username"] == f"priya.nair@{expected_domain}"
    priya_id = c1.json()["id"]

    # 3. Suggest again -> must avoid collision and append incremental number (priya.nair1@...)
    s2 = client.get(
        "/api/v1/staff/suggest-username",
        params={"full_name": "Priya Nair"},
        headers=headers,
    )
    assert s2.status_code == 200
    assert s2.json()["username"] == f"priya.nair1@{expected_domain}"

    # 4. Suggest with exclude_staff_id=priya_id -> returns priya.nair@... (own ID not a collision)
    s3 = client.get(
        "/api/v1/staff/suggest-username",
        params={"full_name": "Priya Nair", "exclude_staff_id": priya_id},
        headers=headers,
    )
    assert s3.status_code == 200
    assert s3.json()["username"] == f"priya.nair@{expected_domain}"

    # 5. Edge cases: short names (<3 chars), punctuation-only, very long names
    for edge_name in ["Li", "A", "A B", "...", "VeryLongFirstNameExceedingThirtyChars VeryLongLastNameExceedingThirtyChars"]:
        res = client.get(
            "/api/v1/staff/suggest-username",
            params={"full_name": edge_name},
            headers=headers,
        )
        assert res.status_code == 200
        uname = res.json()["username"]
        assert 3 <= len(uname) <= 150, f"Invalid length for {edge_name!r}: {uname!r}"
        assert uname.endswith(f"@{expected_domain}")

        created = client.post(
            "/api/v1/staff",
            json={"full_name": edge_name, "role": "Receptionist", "can_login": True},
            headers=headers,
        )
        assert created.status_code == 201
        assert 3 <= len(created.json()["username"]) <= 150
        assert created.json()["username"].endswith(f"@{expected_domain}")


def test_create_staff_integrity_retry_rebinds_rls_and_records_audit(db_session, test_doctor_and_auth, monkeypatch):
    """On auto-generated username collision retry after rollback, re-bind RLS tenant context and re-record audit event."""
    from sqlalchemy.exc import IntegrityError
    from app.models.audit_event import AuditEvent
    from app.schemas.staff import StaffMemberCreate
    from app.services import staff_service as staff_service_mod
    from app.services.staff_service import StaffService

    doctor, _ = test_doctor_and_auth
    tenant = db_session.query(Tenant).filter(Tenant.doctor_id == doctor.id).one()
    svc = StaffService(db_session)

    rls_calls = []
    orig_set_ctx = staff_service_mod.set_db_tenant_context

    def tracked_set_ctx(db, tid):
        rls_calls.append(tid)
        return orig_set_ctx(db, tid)

    monkeypatch.setattr(staff_service_mod, "set_db_tenant_context", tracked_set_ctx)

    orig_commit = db_session.commit
    commit_state = {"calls": 0}

    def commit_with_first_conflict():
        commit_state["calls"] += 1
        if commit_state["calls"] == 1:
            raise IntegrityError("INSERT INTO staff_members ...", {}, Exception("uq_staff_username_lower"))
        return orig_commit()

    monkeypatch.setattr(db_session, "commit", commit_with_first_conflict)

    created = svc.create_staff(
        doctor.id,
        StaffMemberCreate(full_name="Retry Nurse", role="Nurse", can_login=True),
    )

    assert commit_state["calls"] == 2
    assert created.username.startswith("staff.")
    # Initial bind, post-rollback retry bind before commit, and post-commit bind before refresh
    assert rls_calls.count(tenant.id) >= 3

    audits = (
        db_session.query(AuditEvent)
        .filter(AuditEvent.tenant_id == tenant.id, AuditEvent.action == "staff_created")
        .all()
    )
    assert len(audits) == 1
    assert audits[0].metadata_json["username"] == created.username


def test_staff_doctor_credentials_lifecycle_role_clearing_and_auth_me(
    client, test_doctor_and_auth
):
    doctor, owner_headers = test_doctor_and_auth

    # 1. Create staff doctor with qualification & registration_number
    create_res = client.post(
        "/api/v1/staff",
        headers=owner_headers,
        json={
            "full_name": "Dr. Kavya Rao",
            "phone": "+91 98765 44321",
            "role": "Doctor",
            "speciality": "Dermatologist",
            "qualification": "  MBBS, DDVL  ",
            "registration_number": "  KMC-98765  ",
            "can_login": True,
        },
    )
    assert create_res.status_code == 201
    doc_staff = create_res.json()
    staff_id = doc_staff["id"]
    assert doc_staff["qualification"] == "MBBS, DDVL"
    assert doc_staff["registration_number"] == "KMC-98765"

    # Surface in GET /staff and GET /staff/{id}
    list_res = client.get("/api/v1/staff", headers=owner_headers)
    assert list_res.status_code == 200
    listed = next(item for item in list_res.json() if item["id"] == staff_id)
    assert listed["qualification"] == "MBBS, DDVL"
    assert listed["registration_number"] == "KMC-98765"

    detail_res = client.get(f"/api/v1/staff/{staff_id}", headers=owner_headers)
    assert detail_res.status_code == 200
    assert detail_res.json()["qualification"] == "MBBS, DDVL"
    assert detail_res.json()["registration_number"] == "KMC-98765"

    # Surface in staff doctor's GET /auth/me alongside clinic EMR defaults
    staff_doc_token = create_access_token(
        str(staff_id),
        claims={
            "user_type": "staff",
            "doctor_id": str(doctor.id),
            "token_version": 1,
        },
    )
    staff_doc_headers = {"Authorization": f"Bearer {staff_doc_token}"}
    me_res = client.get("/api/v1/auth/me", headers=staff_doc_headers)
    assert me_res.status_code == 200
    me_data = me_res.json()
    assert me_data["qualification"] == "MBBS, DDVL"
    assert me_data["registration_number"] == "KMC-98765"
    assert me_data["tenant"]["timezone"] == "Asia/Kolkata"
    assert me_data["tenant"]["vitals_temp_unit"] == "F"
    assert me_data["tenant"]["rx_paper_size"] == "A4"
    assert me_data["tenant"]["rx_letterhead_mode"] == "digital"
    assert me_data["tenant"]["rx_letterhead_top_margin_mm"] == 35

    # Non-owner staff cannot mutate staff roster (403)
    assert (
        client.post(
            "/api/v1/staff",
            headers=staff_doc_headers,
            json={"full_name": "Unauthorized Nurse", "role": "Nurse"},
        ).status_code
        == 403
    )
    assert (
        client.put(
            f"/api/v1/staff/{staff_id}",
            headers=staff_doc_headers,
            json={"qualification": "Changed"},
        ).status_code
        == 403
    )

    # 2. Omitting credentials on PUT preserves them; blank "" / null clears them
    preserve_res = client.put(
        f"/api/v1/staff/{staff_id}",
        headers=owner_headers,
        json={"department": "OPD"},
    )
    assert preserve_res.status_code == 200
    assert preserve_res.json()["qualification"] == "MBBS, DDVL"
    assert preserve_res.json()["registration_number"] == "KMC-98765"

    clear_res = client.put(
        f"/api/v1/staff/{staff_id}",
        headers=owner_headers,
        json={"qualification": "   ", "registration_number": None},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["qualification"] is None
    assert clear_res.json()["registration_number"] is None

    # Re-populate then downgrade to Receptionist -> credentials cleared
    readd_res = client.put(
        f"/api/v1/staff/{staff_id}",
        headers=owner_headers,
        json={"qualification": "MBBS", "registration_number": "KMC-11111"},
    )
    assert readd_res.status_code == 200
    assert readd_res.json()["qualification"] == "MBBS"

    downgrade_res = client.put(
        f"/api/v1/staff/{staff_id}",
        headers=owner_headers,
        json={"role": "Receptionist"},
    )
    assert downgrade_res.status_code == 200
    assert downgrade_res.json()["qualification"] is None
    assert downgrade_res.json()["registration_number"] is None

    # 3. Non-doctor staff creation & partial update omitting role coerce credentials to None
    nurse_res = client.post(
        "/api/v1/staff",
        headers=owner_headers,
        json={
            "full_name": "Nurse Priya",
            "role": "Nurse",
            "qualification": "MBBS",
            "registration_number": "REG-999",
        },
    )
    assert nurse_res.status_code == 201
    nurse_id = nurse_res.json()["id"]
    assert nurse_res.json()["qualification"] is None
    assert nurse_res.json()["registration_number"] is None

    partial_non_doc = client.put(
        f"/api/v1/staff/{nurse_id}",
        headers=owner_headers,
        json={"qualification": "MD", "registration_number": "REG-888"},
    )
    assert partial_non_doc.status_code == 200
    assert partial_non_doc.json()["qualification"] is None
    assert partial_non_doc.json()["registration_number"] is None

    # 4. Oversized credentials return 422 on create & update
    assert (
        client.post(
            "/api/v1/staff",
            headers=owner_headers,
            json={
                "full_name": "Dr. Too Long",
                "role": "Doctor",
                "qualification": "Q" * 121,
            },
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/staff",
            headers=owner_headers,
            json={
                "full_name": "Dr. Too Long Reg",
                "role": "Doctor",
                "registration_number": "R" * 81,
            },
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"/api/v1/staff/{staff_id}",
            headers=owner_headers,
            json={"role": "Doctor", "qualification": "Q" * 121},
        ).status_code
        == 422
    )
    assert (
        client.put(
            f"/api/v1/staff/{staff_id}",
            headers=owner_headers,
            json={"role": "Doctor", "registration_number": "R" * 81},
        ).status_code
        == 422
    )
