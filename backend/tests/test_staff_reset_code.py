import uuid
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core import security
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant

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


def _create_owner(db_session, email: str, name: str, slug: str):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name=name,
        phone="+919876543210",
        speciality="General Medicine",
        is_active=True,
        hashed_password=hash_password("DoctorPass123!"),
    )
    db_session.add(doctor)
    db_session.flush()
    tenant = Tenant(
        doctor_id=doctor.id,
        clinic_name=f"{name} Clinic",
        slug=slug,
        status="active",
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(doctor)
    token = create_access_token(
        subject=str(doctor.id),
        claims={"doctor_id": str(doctor.id), "role": "Doctor", "user_type": "doctor"},
    )
    return doctor, {"Authorization": f"Bearer {token}"}


def _create_staff_via_api(client, headers, **overrides):
    payload = {
        "full_name": "Riya Desk",
        "phone": "+91 98765 43210",
        "role": "Receptionist",
        "department": "Front Desk",
        "can_login": True,
        "username": f"staff.{uuid.uuid4().hex[:6]}",
        **overrides,
    }
    res = client.post("/api/v1/staff", json=payload, headers=headers)
    assert res.status_code == 201, res.text
    return res.json()


SUB_DOMAIN = "owner-clinic.localhost:3000"
SUB_HDR = {"X-GSC-Tenant-Host": SUB_DOMAIN}


def _staff_headers(staff_dict: dict, clinic_doctor_id: uuid.UUID, token_version: int = 1):
    token = create_access_token(
        subject=staff_dict["id"],
        claims={
            "doctor_id": str(clinic_doctor_id),
            "role": staff_dict["role"],
            "user_type": "staff",
            "staff_id": staff_dict["id"],
            "username": staff_dict["username"],
            "token_version": token_version,
        },
    )
    return {"Authorization": f"Bearer {token}"}


def test_reset_code_per_person_isolation_and_no_store(client, db_session, monkeypatch):
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    owner_a, headers_a = _create_owner(db_session, "ownera@example.com", "Dr. Owner A", "owner-a")
    owner_b, headers_b = _create_owner(db_session, "ownerb@example.com", "Dr. Owner B", "owner-b")

    staff_a1 = _create_staff_via_api(client, headers_a, username="riya.desk", phone="+91 98765 00001")
    staff_a2 = _create_staff_via_api(client, headers_a, username="amit.desk", phone="+91 98765 00002")
    staff_b1 = _create_staff_via_api(client, headers_b, username="neha.desk", phone="+91 98765 00003")

    res_a1 = client.get(f"/api/v1/staff/{staff_a1['id']}/reset-code", headers=headers_a)
    res_a2 = client.get(f"/api/v1/staff/{staff_a2['id']}/reset-code", headers=headers_a)
    assert res_a1.status_code == 200
    assert res_a2.status_code == 200
    assert res_a1.headers.get("Cache-Control") == "no-store"
    body1 = res_a1.json()
    body2 = res_a2.json()
    assert len(body1["code"]) == 6 and body1["code"].isdigit()
    assert body1["step_seconds"] == 300
    assert body1["expires_at"] == 1_700_000_400
    assert body1["code"] != body2["code"]

    # Owner A must never get Owner B's staff reset code
    cross_res = client.get(f"/api/v1/staff/{staff_b1['id']}/reset-code", headers=headers_a)
    assert cross_res.status_code == 404


def test_reset_code_permissions_and_eligibility(client, db_session):
    owner, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")

    receptionist = _create_staff_via_api(
        client, owner_headers, username="rec.user", role="Receptionist", phone="+91 98765 00011"
    )
    staff_doc = _create_staff_via_api(
        client, owner_headers, username="doc.user", role="Doctor", phone="+91 98765 00012"
    )
    no_login = _create_staff_via_api(
        client, owner_headers, username=None, can_login=False, phone="+91 98765 00013"
    )
    inactive_staff = _create_staff_via_api(
        client, owner_headers, username="inactive.user", status="inactive", phone="+91 98765 00014"
    )

    rec_headers = _staff_headers(receptionist, owner.id)
    doc_headers = _staff_headers(staff_doc, owner.id)

    assert client.get(f"/api/v1/staff/{receptionist['id']}/reset-code").status_code in (401, 403)
    assert client.get(f"/api/v1/staff/{staff_doc['id']}/reset-code", headers=rec_headers).status_code == 403
    assert client.get(f"/api/v1/staff/{receptionist['id']}/reset-code", headers=doc_headers).status_code == 403

    assert client.get(f"/api/v1/staff/{no_login['id']}/reset-code", headers=owner_headers).status_code == 400
    assert client.get(f"/api/v1/staff/{inactive_staff['id']}/reset-code", headers=owner_headers).status_code == 400


def test_happy_path_initial_setup_and_login(client, db_session, monkeypatch):
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")

    staff = _create_staff_via_api(client, owner_headers, username="riya.desk", phone="+91 98765 00021")
    assert staff["has_password"] is False

    code_res = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers)
    assert code_res.status_code == 200
    code = code_res.json()["code"]

    reset_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": f"Riya.Desk@{SUB_DOMAIN}", "code": code, "new_password": "RiyaStrongPass@123"},
        headers=SUB_HDR,
    )
    assert reset_res.status_code == 200
    assert reset_res.json() == {"detail": "Password set. Please log in."}
    assert "access_token" not in reset_res.json()

    staff_detail = client.get(f"/api/v1/staff/{staff['id']}", headers=owner_headers).json()
    assert staff_detail["has_password"] is True
    assert staff_detail["must_change_password"] is False
    assert staff_detail["token_version"] == 2

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": f"riya.desk@{SUB_DOMAIN}", "password": "RiyaStrongPass@123", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert login_res.status_code == 200
    assert login_res.json()["doctor"]["id"] == staff["id"]


def test_reset_revokes_old_password_jwt_and_used_code(client, db_session, monkeypatch):
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")
    staff = _create_staff_via_api(client, owner_headers, username="arjun.nurse", phone="+91 98765 00031")

    arjun_uid = staff["username"]
    code1 = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": arjun_uid, "code": code1, "new_password": "FirstPassword@123"},
            headers=SUB_HDR,
        ).status_code
        == 200
    )

    # Reusing the same code after token_version incremented must fail
    reuse_code_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": arjun_uid, "code": code1, "new_password": "SecondPassword@123"},
        headers=SUB_HDR,
    )
    assert reuse_code_res.status_code == 400
    assert reuse_code_res.json() == {"detail": "Invalid User ID or code"}

    # Log in to get JWT before second reset
    login1 = client.post(
        "/api/v1/auth/login",
        json={"email": arjun_uid, "password": "FirstPassword@123", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert login1.status_code == 200
    old_jwt_headers = {"Authorization": f"Bearer {login1.json()['access_token']}"}
    assert client.get("/api/v1/auth/me", headers=old_jwt_headers).status_code == 200

    # Fetch fresh code after token_version bump
    code2 = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    assert code2 != code1

    # Reusing current password with valid code must be rejected
    same_pw_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": arjun_uid, "code": code2, "new_password": "FirstPassword@123"},
        headers=SUB_HDR,
    )
    assert same_pw_res.status_code == 400
    assert "cannot be the same" in same_pw_res.json()["detail"]

    # Reset to new password
    reset2 = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": arjun_uid, "code": code2, "new_password": "SecondPassword@123"},
        headers=SUB_HDR,
    )
    assert reset2.status_code == 200

    # Old JWT is immediately invalidated
    old_me = client.get("/api/v1/auth/me", headers=old_jwt_headers)
    assert old_me.status_code == 401
    assert "Credentials have changed" in old_me.json()["detail"]

    # Old password fails, new password succeeds
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": arjun_uid, "password": "FirstPassword@123", "portal_type": "staff"},
            headers=SUB_HDR,
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/api/v1/auth/login",
            json={"email": arjun_uid, "password": "SecondPassword@123", "portal_type": "staff"},
            headers=SUB_HDR,
        ).status_code
        == 200
    )


def test_reset_code_time_window_acceptance_and_expiry(client, db_session, monkeypatch):
    t0 = 1_700_000_100.0
    monkeypatch.setattr(security, "_now", lambda: t0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")
    staff = _create_staff_via_api(client, owner_headers, username="window.user", phone="+91 98765 00041")
    window_uid = staff["username"]
    code_w0 = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]

    # Two windows later (600s): code_w0 must be rejected
    monkeypatch.setattr(security, "_now", lambda: t0 + 600.0)
    expired_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": window_uid, "code": code_w0, "new_password": "WindowPass@123"},
        headers=SUB_HDR,
    )
    assert expired_res.status_code == 400
    assert expired_res.json() == {"detail": "Invalid User ID or code"}

    # One window later (300s): code_w0 is in previous window and must be accepted
    monkeypatch.setattr(security, "_now", lambda: t0 + 300.0)
    prev_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": window_uid, "code": code_w0, "new_password": "WindowPass@123"},
        headers=SUB_HDR,
    )
    assert prev_res.status_code == 200


def test_generic_400_errors_and_weak_passwords(client, db_session, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")

    active_staff = _create_staff_via_api(client, owner_headers, username="active.user", phone="+91 98765 00051")
    no_login_staff = _create_staff_via_api(
        client, owner_headers, username="nologin.user", can_login=False, phone="+91 98765 00052"
    )
    inactive_staff = _create_staff_via_api(
        client, owner_headers, username="inactive.u", status="inactive", phone="+91 98765 00053"
    )

    valid_code = client.get(f"/api/v1/staff/{active_staff['id']}/reset-code", headers=owner_headers).json()["code"]
    wrong_code = "000000" if valid_code != "000000" else "999999"

    active_uid = active_staff["username"]
    bad_cases = [
        {"username": active_uid, "code": wrong_code, "new_password": "StrongPass@123"},
        {"username": active_uid, "code": "123", "new_password": "StrongPass@123"},
        {"username": f"unknown.user@{SUB_DOMAIN}", "code": "123456", "new_password": "StrongPass@123"},
        {"username": f"@{active_uid}", "code": valid_code, "new_password": "StrongPass@123"},
        {"username": no_login_staff["username"], "code": "123456", "new_password": "StrongPass@123"},
        {"username": inactive_staff["username"], "code": "123456", "new_password": "StrongPass@123"},
    ]
    bodies = []
    for idx, payload in enumerate(bad_cases):
        res = client.post(
            "/api/v1/auth/staff/reset-password",
            json=payload,
            headers={"X-Forwarded-For": f"10.0.1.{idx + 1}", **SUB_HDR},
        )
        assert res.status_code == 400, f"Case {payload} returned {res.status_code}: {res.text}"
        bodies.append(res.json())

    for body in bodies:
        assert body == {"detail": "Invalid User ID or code"}

    # Weak passwords must return 400
    for idx, weak_pw in enumerate(["short", "alllowercase1!", "ALLUPPERCASE1!", "NoNumbers!", "NoSpecial123", "password123"]):
        res = client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": active_uid, "code": valid_code, "new_password": weak_pw},
            headers={"X-Forwarded-For": f"10.0.2.{idx + 1}", **SUB_HDR},
        )
        assert res.status_code == 400


def test_rate_limits_per_ip_and_per_username_across_ips(client, db_session, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")
    staff = _create_staff_via_api(client, owner_headers, username="target.user", phone="+91 98765 00061")
    target_uid = staff["username"]
    valid_code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    wrong_code = "000000" if valid_code != "000000" else "999999"

    # 1. Per-User-ID lockout across 5 different IPs
    for idx in range(5):
        res = client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": target_uid.upper(), "code": wrong_code, "new_password": "StrongPass@123"},
            headers={"X-Forwarded-For": f"192.168.1.{idx + 1}", **SUB_HDR},
        )
        assert res.status_code == 400

    # 6th attempt from yet another IP must be blocked with 429 even with the valid code
    locked_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": target_uid, "code": valid_code, "new_password": "StrongPass@123"},
        headers={"X-Forwarded-For": "192.168.1.99", **SUB_HDR},
    )
    assert locked_res.status_code == 429

    # 2. Reset limiter, verify success clears failure count
    limiter.reset()
    for idx in range(4):
        assert (
            client.post(
                "/api/v1/auth/staff/reset-password",
                json={"username": target_uid, "code": wrong_code, "new_password": "StrongPass@123"},
                headers={"X-Forwarded-For": f"192.168.2.{idx + 1}", **SUB_HDR},
            ).status_code
            == 400
        )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": target_uid, "code": valid_code, "new_password": "StrongPass@123"},
            headers={"X-Forwarded-For": "192.168.2.50", **SUB_HDR},
        ).status_code
        == 200
    )

    # After success cleared the counter, 5 more failed attempts are allowed before 429
    for idx in range(5):
        assert (
            client.post(
                "/api/v1/auth/staff/reset-password",
                json={"username": target_uid, "code": wrong_code, "new_password": "StrongPass@123"},
                headers={"X-Forwarded-For": f"192.168.3.{idx + 1}", **SUB_HDR},
            ).status_code
            == 400
        )

    # 3. Per-IP rate limit (5/minute) across distinct usernames
    limiter.reset()
    for idx in range(5):
        res = client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": f"ip.user.{idx}@{SUB_DOMAIN}", "code": "123456", "new_password": "StrongPass@123"},
            headers={"X-Forwarded-For": "203.0.113.10", **SUB_HDR},
        )
        assert res.status_code == 400

    ip_429 = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": f"ip.user.5@{SUB_DOMAIN}", "code": "123456", "new_password": "StrongPass@123"},
        headers={"X-Forwarded-For": "203.0.113.10", **SUB_HDR},
    )
    assert ip_429.status_code == 429


def test_no_sensitive_data_logged_and_unset_login_generic_401(client, db_session, monkeypatch, caplog):
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")
    staff = _create_staff_via_api(client, owner_headers, username="audit.user", phone="+91 98765 00071")
    audit_uid = staff["username"]

    # Login before password is set returns generic 401
    unset_login = client.post(
        "/api/v1/auth/login",
        json={"email": audit_uid, "password": "SomePassword@123", "portal_type": "staff"},
        headers=SUB_HDR,
    )
    assert unset_login.status_code == 401
    assert unset_login.json()["detail"] == "Invalid credentials"

    caplog.clear()
    code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    wrong_code = "000000" if code != "000000" else "999999"
    secret_pw = "UniqueAuditSecret@987"

    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": audit_uid, "code": wrong_code, "new_password": secret_pw},
            headers=SUB_HDR,
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": audit_uid, "code": code, "new_password": secret_pw},
            headers=SUB_HDR,
        ).status_code
        == 200
    )

    log_blob = "\n".join(rec.getMessage() for rec in caplog.records)
    assert code not in log_blob
    assert wrong_code not in log_blob
    assert secret_pw not in log_blob


def test_edge_cases_status_clinic_validation_oracle_and_lockout_clear(client, db_session, monkeypatch):
    from app.core.config import get_settings

    monkeypatch.setattr(get_settings(), "TRUSTED_PROXY_COUNT", 1)
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    owner, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")

    # 1. on_leave and terminated accounts cannot receive or use reset codes
    on_leave_staff = _create_staff_via_api(
        client, owner_headers, username="leave.user", status="on_leave", phone="+91 98765 00081"
    )
    terminated_staff = _create_staff_via_api(
        client, owner_headers, username="term.user", status="terminated", phone="+91 98765 00082"
    )
    assert client.get(f"/api/v1/staff/{on_leave_staff['id']}/reset-code", headers=owner_headers).status_code == 400
    assert client.get(f"/api/v1/staff/{terminated_staff['id']}/reset-code", headers=owner_headers).status_code == 400
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": on_leave_staff["username"], "code": "123456", "new_password": "StrongPass@123"},
            headers=SUB_HDR,
        ).json()
        == {"detail": "Invalid User ID or code"}
    )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": terminated_staff["username"], "code": "123456", "new_password": "StrongPass@123"},
            headers=SUB_HDR,
        ).json()
        == {"detail": "Invalid User ID or code"}
    )

    # 2. Deactivating then reactivating revokes previously issued code
    staff = _create_staff_via_api(client, owner_headers, username="toggle.status", phone="+91 98765 00083")
    toggle_uid = staff["username"]
    old_code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    assert client.put(f"/api/v1/staff/{staff['id']}", json={"status": "inactive"}, headers=owner_headers).status_code == 200
    assert client.put(f"/api/v1/staff/{staff['id']}", json={"status": "active"}, headers=owner_headers).status_code == 200
    revoked_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": toggle_uid, "code": old_code, "new_password": "StrongPass@123"},
        headers={"X-Forwarded-For": "10.0.5.1", **SUB_HDR},
    )
    assert revoked_res.status_code == 400
    assert revoked_res.json() == {"detail": "Invalid User ID or code"}

    # 3. Strict code whitespace rejection, extra="forbid", and >72-byte password rejection
    fresh_code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": f" {fresh_code}\n", "new_password": "StrongPass@123"},
            headers={"X-Forwarded-For": "10.0.5.2", **SUB_HDR},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": fresh_code, "new_password": "StrongPass@123", "extra": "x"},
            headers={"X-Forwarded-For": "10.0.5.3", **SUB_HDR},
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": fresh_code, "new_password": "Aa1!" + ("x" * 70)},
            headers={"X-Forwarded-For": "10.0.5.4", **SUB_HDR},
        ).status_code
        == 400
    )

    # 4. Set password, then verify password-reuse oracle is blocked on wrong code
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": fresh_code, "new_password": "CurrentSecret@123"},
            headers={"X-Forwarded-For": "10.0.5.5", **SUB_HDR},
        ).status_code
        == 200
    )
    code_after = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    wrong_code = "000000" if code_after != "000000" else "999999"
    oracle_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": toggle_uid, "code": wrong_code, "new_password": "CurrentSecret@123"},
        headers={"X-Forwarded-For": "10.0.5.6", **SUB_HDR},
    )
    assert oracle_res.status_code == 400
    assert oracle_res.json() == {"detail": "Invalid User ID or code"}

    # 5. Lockout after 5 failures is cleared when clinic owner generates a fresh code
    for idx in range(5):
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": wrong_code, "new_password": "NextSecret@123"},
            headers={"X-Forwarded-For": f"10.0.6.{idx + 1}", **SUB_HDR},
        )
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": code_after, "new_password": "NextSecret@123"},
            headers={"X-Forwarded-For": "10.0.6.99", **SUB_HDR},
        ).status_code
        == 429
    )
    unblocked_code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    assert (
        client.post(
            "/api/v1/auth/staff/reset-password",
            json={"username": toggle_uid, "code": unblocked_code, "new_password": "NextSecret@123"},
            headers={"X-Forwarded-For": "10.0.6.100", **SUB_HDR},
        ).status_code
        == 200
    )

    # 6. Inactive clinic doctor blocks staff code reset with generic 400
    code_before_clinic_disable = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]
    owner.is_active = False
    db_session.commit()
    inactive_clinic_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": toggle_uid, "code": code_before_clinic_disable, "new_password": "ThirdSecret@123"},
        headers={"X-Forwarded-For": "10.0.7.1", **SUB_HDR},
    )
    assert inactive_clinic_res.status_code == 400
    assert inactive_clinic_res.json() == {"detail": "Invalid User ID or code"}


def test_concurrent_token_version_cas_blocks_second_reset(client, db_session, monkeypatch):
    monkeypatch.setattr(security, "_now", lambda: 1_700_000_100.0)
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")
    staff = _create_staff_via_api(client, owner_headers, username="race.user", phone="+91 98765 00091")
    code = client.get(f"/api/v1/staff/{staff['id']}/reset-code", headers=owner_headers).json()["code"]

    from app.services import auth_service as auth_service_module

    real_hash_password = auth_service_module.hash_password

    def racing_hash(pw: str) -> str:
        # Simulate another concurrent request committing token_version + 1 mid-hash
        db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(staff["id"])).update(
            {StaffMember.token_version: 2}, synchronize_session=False
        )
        db_session.commit()
        return real_hash_password(pw)

    monkeypatch.setattr(auth_service_module, "hash_password", racing_hash)
    res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": staff["username"], "code": code, "new_password": "RacePassword@123"},
        headers=SUB_HDR,
    )
    assert res.status_code == 400
    assert res.json() == {"detail": "Invalid User ID or code"}


def test_create_and_update_with_password_rejected_422(client, db_session):
    _, owner_headers = _create_owner(db_session, "owner@example.com", "Dr. Owner", "owner-clinic")

    create_with_pw = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Legacy Client",
            "phone": "+91 98765 00095",
            "role": "Receptionist",
            "can_login": True,
            "password": "OwnerSetPassword@123",
        },
        headers=owner_headers,
    )
    assert create_with_pw.status_code == 422

    staff = _create_staff_via_api(client, owner_headers, username="valid.staff", phone="+91 98765 00096")
    update_with_pw = client.put(
        f"/api/v1/staff/{staff['id']}",
        json={"password": "OwnerSetPassword@123"},
        headers=owner_headers,
    )
    assert update_with_pw.status_code == 422
    update_with_flag = client.put(
        f"/api/v1/staff/{staff['id']}",
        json={"must_change_password": True},
        headers=owner_headers,
    )
    assert update_with_flag.status_code == 422
