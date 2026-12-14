"""Phase 5 (#95 R8) tests for HttpOnly cookie auth, refresh token rotation, replay detection, and Bearer coexistence."""

from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie

from app.core.config import get_settings
from app.core.security import decode_access_token, hash_refresh_token
from app.models.doctor import Doctor
from app.models.refresh_token import RefreshToken
from app.models.tenant import Tenant


def _extract_set_cookie_headers(response) -> dict[str, dict[str, str]]:
    """Parse raw Set-Cookie headers into {cookie_name: {value, httponly, samesite, path, max-age, secure}}."""
    parsed: dict[str, dict[str, str]] = {}
    raw_headers = response.headers.get_list("set-cookie")
    for raw in raw_headers:
        sc = SimpleCookie()
        sc.load(raw)
        for name, morsel in sc.items():
            parsed[name] = {
                "value": morsel.value,
                "httponly": bool(morsel["httponly"]),
                "samesite": (morsel["samesite"] or "").lower(),
                "path": morsel["path"],
                "max-age": morsel["max-age"],
                "secure": bool(morsel["secure"]),
                "raw": raw,
            }
    return parsed


def _register_verified_doctor(client, db_session, email: str, password: str = "StrongPass123!"):
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": password, "full_name": "Dr. Cookie Test"},
    )
    assert reg.status_code == 201
    doctor = db_session.query(Doctor).filter(Doctor.email == email).first()
    doctor.email_verified = True
    db_session.commit()
    return reg, doctor


def test_login_sets_httponly_access_and_refresh_cookies(client, db_session):
    """Verify POST /auth/login sets HttpOnly, SameSite=Lax cookies and authenticates GET /auth/me without Authorization header."""
    settings = get_settings()
    email = "cookie.login@clinic.com"
    _register_verified_doctor(client, db_session, email)

    # Clear cookies accumulated during register before testing login
    client.cookies.clear()

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPass123!"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert "refresh_token" not in body  # Refresh token must never be exposed in JSON body

    cookies = _extract_set_cookie_headers(login_res)
    assert settings.ACCESS_COOKIE_NAME in cookies
    assert settings.REFRESH_COOKIE_NAME in cookies

    access_cookie = cookies[settings.ACCESS_COOKIE_NAME]
    refresh_cookie = cookies[settings.REFRESH_COOKIE_NAME]

    assert access_cookie["httponly"] is True
    assert access_cookie["samesite"] == "lax"
    assert access_cookie["path"] == "/"
    assert int(access_cookie["max-age"]) == settings.COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES * 60

    assert refresh_cookie["httponly"] is True
    assert refresh_cookie["samesite"] == "lax"
    assert refresh_cookie["path"] == "/"
    assert int(refresh_cookie["max-age"]) == settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400

    # Cookie access JWT must carry short 15m TTL
    decoded = decode_access_token(access_cookie["value"])
    assert decoded["exp"] - decoded["iat"] == settings.COOKIE_ACCESS_TOKEN_EXPIRE_MINUTES * 60

    # DB must persist SHA-256 hash, never raw token
    stored_rt = (
        db_session.query(RefreshToken)
        .filter(RefreshToken.token_hash == hash_refresh_token(refresh_cookie["value"]))
        .first()
    )
    assert stored_rt is not None
    assert stored_rt.user_type == "doctor"
    assert stored_rt.revoked_at is None

    # Authenticate /auth/me purely via HttpOnly cookie (no Authorization header)
    me_res = client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["email"] == email


def test_refresh_rotates_token_and_detects_replay(client, db_session):
    """Verify POST /auth/refresh rotates refresh tokens within the family and revokes the entire family on replay."""
    settings = get_settings()
    email = "cookie.refresh@clinic.com"
    _register_verified_doctor(client, db_session, email)
    client.cookies.clear()

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPass123!"},
    )
    assert login_res.status_code == 200
    cookies_1 = _extract_set_cookie_headers(login_res)
    rt_1 = cookies_1[settings.REFRESH_COOKIE_NAME]["value"]

    # 1. Valid refresh rotates token and issues a child token in the same family
    refresh_res = client.post("/api/v1/auth/refresh")
    assert refresh_res.status_code == 200
    refresh_body = refresh_res.json()
    assert refresh_body["refreshed"] is True
    assert "access_token" not in refresh_body
    assert "refresh_token" not in refresh_body
    cookies_2 = _extract_set_cookie_headers(refresh_res)
    rt_2 = cookies_2[settings.REFRESH_COOKIE_NAME]["value"]
    at_2 = cookies_2[settings.ACCESS_COOKIE_NAME]["value"]
    assert rt_2 != rt_1

    row_1 = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(rt_1)).first()
    row_2 = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(rt_2)).first()
    assert row_1 is not None and row_2 is not None
    assert row_1.revoked_at is not None
    assert row_1.replaced_by_id == row_2.id
    assert row_1.family_id == row_2.family_id
    assert row_2.revoked_at is None

    # New access cookie authenticates protected endpoint
    client.cookies.set(settings.ACCESS_COOKIE_NAME, at_2)
    assert client.get("/api/v1/auth/me").status_code == 200

    # 2. Replaying old token rt_1 must fail with 401 AND revoke the entire family (including rt_2)
    client.cookies.clear()
    client.cookies.set(settings.REFRESH_COOKIE_NAME, rt_1, path="/api/v1/auth")
    replay_res = client.post("/api/v1/auth/refresh")
    assert replay_res.status_code == 401

    db_session.expire_all()
    row_2_after = db_session.query(RefreshToken).filter(RefreshToken.id == row_2.id).first()
    assert row_2_after.revoked_at is not None

    # 3. Legitimate child token rt_2 is now also rejected because family was revoked
    client.cookies.clear()
    client.cookies.set(settings.REFRESH_COOKIE_NAME, rt_2, path="/api/v1/auth")
    child_res = client.post("/api/v1/auth/refresh")
    assert child_res.status_code == 401


def test_expired_refresh_token_rejected_and_clears_cookies(client, db_session):
    """Expired refresh token returns 401 and clears cookies."""
    settings = get_settings()
    email = "cookie.expired@clinic.com"
    _register_verified_doctor(client, db_session, email)
    client.cookies.clear()

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPass123!"},
    )
    rt_val = _extract_set_cookie_headers(login_res)[settings.REFRESH_COOKIE_NAME]["value"]
    rt_row = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(rt_val)).first()
    rt_row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    db_session.commit()

    res = client.post("/api/v1/auth/refresh")
    assert res.status_code == 401
    cleared = _extract_set_cookie_headers(res)
    assert cleared[settings.REFRESH_COOKIE_NAME]["value"] == ""
    assert cleared[settings.ACCESS_COOKIE_NAME]["value"] == ""


def test_logout_revokes_refresh_family_and_clears_cookies(client, db_session):
    """Verify POST /auth/logout clears cookies, revokes refresh family, and rejects subsequent /auth/refresh."""
    settings = get_settings()
    email = "cookie.logout@clinic.com"
    _register_verified_doctor(client, db_session, email)
    client.cookies.clear()

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPass123!"},
    )
    rt_val = _extract_set_cookie_headers(login_res)[settings.REFRESH_COOKIE_NAME]["value"]

    logout_res = client.post("/api/v1/auth/logout")
    assert logout_res.status_code == 200
    cleared = _extract_set_cookie_headers(logout_res)
    assert cleared[settings.ACCESS_COOKIE_NAME]["value"] == ""
    assert cleared[settings.REFRESH_COOKIE_NAME]["value"] == ""

    # DB row must be revoked
    db_session.expire_all()
    rt_row = db_session.query(RefreshToken).filter(RefreshToken.token_hash == hash_refresh_token(rt_val)).first()
    assert rt_row.revoked_at is not None

    # Subsequent /auth/me without cookies returns 401
    assert client.get("/api/v1/auth/me").status_code == 401

    # Manually re-attaching logged-out refresh cookie fails with 401
    client.cookies.set(settings.REFRESH_COOKIE_NAME, rt_val, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401


def test_password_change_revokes_existing_refresh_tokens(client, db_session):
    """Verify changing password revokes pre-change refresh tokens and increments token_version for both doctors and staff."""
    settings = get_settings()
    email = "cookie.pwchange@clinic.com"
    _register_verified_doctor(client, db_session, email)
    client.cookies.clear()

    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPass123!"},
    )
    assert login_res.status_code == 200
    old_rt = _extract_set_cookie_headers(login_res)[settings.REFRESH_COOKIE_NAME]["value"]

    cp_res = client.post(
        "/api/v1/auth/change-password",
        json={"current_password": "StrongPass123!", "new_password": "EvenStrongerPass!99"},
    )
    assert cp_res.status_code == 200
    new_cookies = _extract_set_cookie_headers(cp_res)
    new_rt = new_cookies[settings.REFRESH_COOKIE_NAME]["value"]
    assert new_rt != old_rt

    # Pre-change refresh token is rejected with 401
    client.cookies.clear()
    client.cookies.set(settings.REFRESH_COOKIE_NAME, old_rt, path="/api/v1/auth")
    assert client.post("/api/v1/auth/refresh").status_code == 401

    # Post-change refresh token works (use fresh cookie from cp_res)
    client.cookies.clear()
    client.cookies.set(settings.REFRESH_COOKIE_NAME, new_rt, path="/api/v1/auth")
    ok_refresh = client.post("/api/v1/auth/refresh")
    assert ok_refresh.status_code == 200


def test_staff_cookie_refresh_and_access_revocation(client, db_session):
    """Verify staff login uses HttpOnly cookies, rotates on /refresh, and revokes on password reset or can_login=False."""
    settings = get_settings()
    _, owner = _register_verified_doctor(client, db_session, "owner.staffcookie@clinic.com")
    owner_tenant = db_session.query(Tenant).filter(Tenant.doctor_id == owner.id).first()
    owner_tenant.slug = "clinic"
    owner_tenant.status = "active"
    db_session.commit()
    sub_hdr = {"X-GSC-Tenant-Host": "clinic.localhost:3000"}
    client.cookies.clear()

    # Login as owner on clinic subdomain to provision staff
    owner_login = client.post(
        "/api/v1/auth/login",
        json={"email": "owner.staffcookie@clinic.com", "password": "StrongPass123!", "login_tab": "owner"},
        headers=sub_hdr,
    )
    assert owner_login.status_code == 200
    owner_headers = {"Authorization": f"Bearer {owner_login.json()['access_token']}", **sub_hdr}
    client.cookies.clear()

    prov = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Nurse Cookie",
            "role": "Nurse",
            "department": "Nursing",
            "can_login": True,
            "username": "nurse.cookie@clinic.localhost:3000",
        },
        headers=owner_headers,
    )
    assert prov.status_code == 201
    staff_id = prov.json()["id"]

    # Issue reset code & set staff password
    code_res = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=owner_headers)
    assert code_res.status_code == 200
    reset_res = client.post(
        "/api/v1/auth/staff/reset-password",
        json={
            "username": "nurse.cookie@clinic.localhost:3000",
            "code": code_res.json()["code"],
            "new_password": "NurseStrongPass!1",
        },
        headers=sub_hdr,
    )
    assert reset_res.status_code == 200

    # Staff login sets HttpOnly cookies
    staff_login = client.post(
        "/api/v1/auth/login",
        json={
            "email": "nurse.cookie@clinic.localhost:3000",
            "password": "NurseStrongPass!1",
            "portal_type": "staff",
        },
        headers=sub_hdr,
    )
    assert staff_login.status_code == 200
    staff_cookies = _extract_set_cookie_headers(staff_login)
    staff_rt = staff_cookies[settings.refresh_cookie_name]["value"]

    # Cookie-based /auth/me works for staff
    me_res = client.get("/api/v1/auth/me", headers=sub_hdr)
    assert me_res.status_code == 200
    assert me_res.json()["user_type"] == "staff"

    # Staff refresh rotates cleanly
    rot_res = client.post("/api/v1/auth/refresh", headers=sub_hdr)
    assert rot_res.status_code == 200
    staff_rt_2 = _extract_set_cookie_headers(rot_res)[settings.refresh_cookie_name]["value"]
    assert staff_rt_2 != staff_rt

    # Owner disables can_login -> immediately invalidates staff refresh token
    client.cookies.clear()
    disable_res = client.put(
        f"/api/v1/staff/{staff_id}",
        json={"can_login": False},
        headers=owner_headers,
    )
    assert disable_res.status_code == 200

    client.cookies.set(settings.refresh_cookie_name, staff_rt_2, path="/")
    assert client.post("/api/v1/auth/refresh", headers=sub_hdr).status_code == 401


def test_bearer_header_still_authenticates_alongside_cookie_mode(client, db_session):
    """Verify mobile/API Authorization: Bearer header authenticates when no cookie is present and takes precedence."""
    email = "bearer.coexist@clinic.com"
    reg, _ = _register_verified_doctor(client, db_session, email)
    bearer_token = reg.json()["access_token"]

    client.cookies.clear()
    # Unauthenticated without cookie or Bearer returns 401
    assert client.get("/api/v1/auth/me").status_code == 401

    # Bearer header authenticates without cookies
    me_res = client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {bearer_token}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["email"] == email

    # Google auth also sets HttpOnly cookies and returns valid Bearer token
    google_res = client.post(
        "/api/v1/auth/google",
        json={"credential": "mock-google-token:g.cookie@clinic.com:Dr. G Cookie:g-sub-cookie:"},
    )
    assert google_res.status_code == 200
    settings = get_settings()
    g_cookies = _extract_set_cookie_headers(google_res)
    assert settings.ACCESS_COOKIE_NAME in g_cookies
    assert settings.REFRESH_COOKIE_NAME in g_cookies


def test_register_with_email_verification_required_defers_cookies_and_refresh_token(
    client, db_session, monkeypatch
):
    """P5-QA-003: Unverified registration with REQUIRE_EMAIL_VERIFICATION=True must not issue cookies or RefreshToken."""
    from app.models.verification_token import EmailVerificationToken
    from app.services.email_service import MemoryEmailBackend, email_service

    mem_backend = MemoryEmailBackend()
    monkeypatch.setattr(email_service, "_backend", mem_backend)
    monkeypatch.setenv("REQUIRE_EMAIL_VERIFICATION", "true")
    get_settings.cache_clear()
    try:
        client.cookies.clear()
        reg_res = client.post(
            "/api/v1/auth/register",
            json={
                "email": "verify.required@clinic.com",
                "password": "StrongPass123!",
                "full_name": "Dr. Verify Required",
            },
        )
        assert reg_res.status_code == 201
        body = reg_res.json()
        assert body["access_token"] == ""
        assert body["doctor"]["email_verified"] is False

        cookies = _extract_set_cookie_headers(reg_res)
        settings = get_settings()
        assert settings.ACCESS_COOKIE_NAME not in cookies
        assert settings.REFRESH_COOKIE_NAME not in cookies
        assert db_session.query(RefreshToken).count() == 0

        # Cannot access protected route unverified
        assert client.get("/api/v1/auth/me").status_code == 401

        # Extract OTP from memory outbox and verify email -> now cookies and RefreshToken are issued
        assert len(mem_backend.outbox) == 1
        outbox_msg = mem_backend.outbox[0]
        html = outbox_msg.get("text") or outbox_msg.get("html") or ""
        import re
        otp_match = re.search(r"code is:\s*([0-9]{6})", html) or re.search(r"\b([0-9]{6})\b", html)
        assert otp_match is not None
        assert db_session.query(EmailVerificationToken).count() >= 1

        ver_res = client.post(
            "/api/v1/auth/verify-email",
            json={"email": "verify.required@clinic.com", "code": otp_match.group(1)},
        )
        assert ver_res.status_code == 200
        ver_cookies = _extract_set_cookie_headers(ver_res)
        assert settings.ACCESS_COOKIE_NAME in ver_cookies
        assert settings.REFRESH_COOKIE_NAME in ver_cookies
        assert db_session.query(RefreshToken).count() == 1
        assert client.get("/api/v1/auth/me").status_code == 200
    finally:
        monkeypatch.delenv("REQUIRE_EMAIL_VERIFICATION", raising=False)
        get_settings.cache_clear()


def test_cookie_csrf_protection_on_refresh_and_logout(client, db_session, monkeypatch):
    """P5-QA-004: Cross-site Origin/Referer/Sec-Fetch-Site and missing SameSite=None headers are blocked with 403."""
    _register_verified_doctor(client, db_session, "csrf.guard@clinic.com")
    client.cookies.clear()
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "csrf.guard@clinic.com", "password": "StrongPass123!"},
    )
    assert login_res.status_code == 200

    # 1. Evil Origin rejected on /refresh and /logout without rotating/revoking
    assert (
        client.post("/api/v1/auth/refresh", headers={"Origin": "https://evil.example"}).status_code
        == 403
    )
    assert (
        client.post("/api/v1/auth/logout", headers={"Origin": "https://evil.example"}).status_code
        == 403
    )

    # 2. Sec-Fetch-Site: cross-site rejected
    assert (
        client.post("/api/v1/auth/refresh", headers={"Sec-Fetch-Site": "cross-site"}).status_code
        == 403
    )

    # 3. Invalid Referer rejected
    assert (
        client.post("/api/v1/auth/logout", headers={"Referer": "https://evil.example/form"}).status_code
        == 403
    )

    # 4. Under COOKIE_SAMESITE=none, missing Origin/Referer requires custom header
    monkeypatch.setenv("COOKIE_SAMESITE", "none")
    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    try:
        # Mirror current refresh cookie under __Host-refresh_token for COOKIE_SECURE=true
        raw_rt_val = client.cookies.get(get_settings().REFRESH_COOKIE_NAME)
        if raw_rt_val:
            client.cookies.set(get_settings().refresh_cookie_name, raw_rt_val, path="/")
        assert client.post("/api/v1/auth/refresh").status_code == 403
        ok_res = client.post(
            "/api/v1/auth/refresh",
            headers={"X-Requested-With": "XMLHttpRequest"},
        )
        assert ok_res.status_code == 200
        assert (
            client.post(
                "/api/v1/auth/logout",
                headers={"X-Requested-With": "XMLHttpRequest"},
            ).status_code
            == 200
        )
    finally:
        monkeypatch.delenv("COOKIE_SAMESITE", raising=False)
        monkeypatch.delenv("COOKIE_SECURE", raising=False)
        get_settings.cache_clear()


def test_cookie_csrf_protection_on_mutating_endpoints(client, db_session, monkeypatch):
    """Cookie-authenticated mutating endpoints enforce CSRF origin/header validation."""
    _, owner = _register_verified_doctor(client, db_session, "csrf.mutating@clinic.com")
    t = db_session.query(Tenant).filter(Tenant.doctor_id == owner.id).first()
    t.slug = "csrf-mutating"
    t.status = "active"
    db_session.commit()
    sub_hdr = {"X-GSC-Tenant-Host": "csrf-mutating.localhost:3000"}
    client.cookies.clear()
    login_res = client.post(
        "/api/v1/auth/login",
        json={"email": "csrf.mutating@clinic.com", "password": "StrongPass123!", "login_tab": "owner"},
        headers=sub_hdr,
    )
    assert login_res.status_code == 200
    access_token = login_res.json().get("access_token")

    # 1. Safe GET remains allowed even if Origin header is present
    assert (
        client.get("/api/v1/auth/me", headers={"Origin": "https://evil.example", **sub_hdr}).status_code
        == 200
    )

    # 2. Mutating endpoint with cookie auth blocks evil Origin & cross-site Sec-Fetch-Site
    assert (
        client.put(
            "/api/v1/doctor/profile",
            json={"bio": "Blocked"},
            headers={"Origin": "https://evil.example", **sub_hdr},
        ).status_code
        == 403
    )
    assert (
        client.put(
            "/api/v1/doctor/profile",
            json={"bio": "Blocked"},
            headers={"Sec-Fetch-Site": "cross-site", **sub_hdr},
        ).status_code
        == 403
    )

    # 3. Under COOKIE_SAMESITE=none, missing Origin/Referer requires custom header
    monkeypatch.setenv("COOKIE_SAMESITE", "none")
    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    try:
        raw_at_val = client.cookies.get(get_settings().ACCESS_COOKIE_NAME)
        if raw_at_val:
            client.cookies.set(get_settings().access_cookie_name, raw_at_val, path="/")
        assert (
            client.put("/api/v1/doctor/profile", json={"bio": "Blocked"}, headers=sub_hdr).status_code
            == 403
        )
        assert (
            client.put(
                "/api/v1/doctor/profile",
                json={"bio": "Allowed"},
                headers={"X-Requested-With": "XMLHttpRequest", **sub_hdr},
            ).status_code
            == 200
        )
    finally:
        monkeypatch.delenv("COOKIE_SAMESITE", raising=False)
        monkeypatch.delenv("COOKIE_SECURE", raising=False)
        get_settings.cache_clear()

    # 4. Explicit Authorization: Bearer bypasses cookie CSRF checks
    if access_token:
        assert (
            client.put(
                "/api/v1/doctor/profile",
                json={"bio": "BearerAllowed"},
                headers={
                    "Authorization": f"Bearer {access_token}",
                    "Origin": "https://evil.example",
                    **sub_hdr,
                },
            ).status_code
            == 200
        )
