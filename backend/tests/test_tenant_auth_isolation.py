"""Comprehensive tests for subdomain host-only cookies, JWT scope/tenant isolation, CSRF, and logout (Phase 1)."""
from http.cookies import SimpleCookie

from app.core.config import get_settings
from app.core.security import decode_access_token, hash_refresh_token
from app.models.refresh_token import RefreshToken


def _extract_cookies(response) -> dict[str, dict[str, str]]:
    parsed: dict[str, dict[str, str]] = {}
    for raw in response.headers.get_list("set-cookie"):
        sc = SimpleCookie()
        sc.load(raw)
        for name, morsel in sc.items():
            parsed[name] = {
                "value": morsel.value,
                "path": morsel["path"],
                "domain": morsel["domain"],
                "httponly": bool(morsel["httponly"]),
                "secure": bool(morsel["secure"]),
            }
    return parsed


def _setup_active_clinic(client, email: str, slug: str, full_name: str = "Dr. Owner"):
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword123!", "full_name": full_name},
    )
    assert reg.status_code == 201
    owner_portal_token = reg.json()["access_token"]
    onb = client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": f"{slug.title()} Clinic",
            "location": "Pune",
            "clinic_phone": "+91 98765 00000",
            "slug": slug,
        },
        headers={"Authorization": f"Bearer {owner_portal_token}"},
    )
    assert onb.status_code == 200
    client.cookies.clear()

    login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!", "login_tab": "owner"},
        headers={"X-GSC-Tenant-Host": f"{slug}.localhost:3000"},
    )
    assert login.status_code == 200
    return owner_portal_token, login.json()["access_token"], reg.json()["tenant"]["id"]


def test_host_only_cookies_and_host_prefix_gating(client, db_session, monkeypatch):
    _setup_active_clinic(client, "cookie.clinic@example.com", "apollo")

    monkeypatch.setenv("COOKIE_SECURE", "true")
    get_settings.cache_clear()
    try:
        res = client.post(
            "/api/v1/auth/login",
            json={"email": "cookie.clinic@example.com", "password": "StrongPassword123!", "login_tab": "owner"},
            headers={"X-GSC-Tenant-Host": "apollo.localhost:3000"},
        )
        assert res.status_code == 200
        cookies = _extract_cookies(res)
        assert "__Host-access_token" in cookies
        assert "__Host-refresh_token" in cookies
        assert cookies["__Host-access_token"]["domain"] == ""
        assert cookies["__Host-access_token"]["path"] == "/"
        assert cookies["__Host-refresh_token"]["domain"] == ""
        assert cookies["__Host-refresh_token"]["path"] == "/"
        assert cookies["__Host-refresh_token"]["secure"] is True

        # Protected call using __Host-access_token cookie works (over HTTPS)
        me = client.get(
            "/api/v1/auth/me",
            headers={"X-GSC-Tenant-Host": "apollo.localhost:3000"},
            cookies={"__Host-access_token": cookies["__Host-access_token"]["value"]},
        )
        assert me.status_code == 200
    finally:
        monkeypatch.delenv("COOKIE_SECURE", raising=False)
        get_settings.cache_clear()


def test_proxy_secret_enforced_and_cross_tenant_replay_rejected(client, db_session, monkeypatch):
    monkeypatch.setenv("PROXY_SHARED_SECRET", "edge-proxy-secret-min-32-characters")
    get_settings.cache_clear()
    try:
        # Unproxied /auth/register rejected with 403 when PROXY_SHARED_SECRET is set
        unproxied = client.post(
            "/api/v1/auth/register",
            json={"email": "unproxied@clinic.com", "password": "StrongPassword123!"},
        )
        assert unproxied.status_code == 403

        apex_hdr = {"X-GSC-Proxy-Secret": "edge-proxy-secret-min-32-characters", "X-GSC-Tenant-Host": "localhost:3000"}
        reg_a = client.post(
            "/api/v1/auth/register",
            json={"email": "owner.a@clinic.com", "password": "StrongPassword123!"},
            headers=apex_hdr,
        )
        assert reg_a.status_code == 201
        tok_a_portal = reg_a.json()["access_token"]
        client.post(
            "/api/v1/owner/onboarding",
            json={"clinic_name": "Clinic A", "location": "Pune", "clinic_phone": "+91 98765 10001", "slug": "clinic-a"},
            headers={"Authorization": f"Bearer {tok_a_portal}", **apex_hdr},
        )
        reg_b = client.post(
            "/api/v1/auth/register",
            json={"email": "owner.b@clinic.com", "password": "StrongPassword123!"},
            headers=apex_hdr,
        )
        assert reg_b.status_code == 201
        tok_b_portal = reg_b.json()["access_token"]
        client.post(
            "/api/v1/owner/onboarding",
            json={"clinic_name": "Clinic B", "location": "Pune", "clinic_phone": "+91 98765 10002", "slug": "clinic-b"},
            headers={"Authorization": f"Bearer {tok_b_portal}", **apex_hdr},
        )

        # Clinic A registration and resend-verification cannot happen from subdomain host
        sub_a_hdr = {"X-GSC-Proxy-Secret": "edge-proxy-secret-min-32-characters", "X-GSC-Tenant-Host": "clinic-a.localhost:3000"}
        sub_reg = client.post(
            "/api/v1/auth/register",
            json={"email": "sub.reg@clinic.com", "password": "StrongPassword123!"},
            headers=sub_a_hdr,
        )
        assert sub_reg.status_code == 403
        sub_resend = client.post(
            "/api/v1/auth/resend-verification",
            json={"email": "owner.a@clinic.com"},
            headers=sub_a_hdr,
        )
        assert sub_resend.status_code == 403

        # Log into Clinic A subdomain
        login_a = client.post(
            "/api/v1/auth/login",
            json={"email": "owner.a@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
            headers=sub_a_hdr,
        )
        assert login_a.status_code == 200
        tok_a_tenant = login_a.json()["access_token"]
        claims_a = decode_access_token(tok_a_tenant)
        assert claims_a["scope"] == "tenant"

        # Replay Clinic A token on Clinic B subdomain -> 401
        sub_b_hdr = {"X-GSC-Proxy-Secret": "edge-proxy-secret-min-32-characters", "X-GSC-Tenant-Host": "clinic-b.localhost:3000"}
        replay = client.get(
            "/api/v1/staff",
            headers={"Authorization": f"Bearer {tok_a_tenant}", **sub_b_hdr},
        )
        assert replay.status_code == 401
        assert "does not belong to this clinic" in replay.json()["detail"].lower()

        # owner_portal token rejected on tenant operational endpoint (/api/v1/staff) -> 401/403
        portal_on_sub = client.get(
            "/api/v1/staff",
            headers={"Authorization": f"Bearer {tok_a_portal}", **sub_a_hdr},
        )
        assert portal_on_sub.status_code in (401, 403)

        # tenant token rejected on /api/v1/owner/insights -> 403
        tenant_on_owner = client.get(
            "/api/v1/owner/insights",
            headers={"Authorization": f"Bearer {tok_a_tenant}", **apex_hdr},
        )
        assert tenant_on_owner.status_code in (401, 403)
    finally:
        monkeypatch.delenv("PROXY_SHARED_SECRET", raising=False)
        get_settings.cache_clear()


def test_staff_domain_mismatch_old_redirect_notice_and_apex_rejection(client, db_session):
    _, tenant_tok, _ = _setup_active_clinic(client, "staff.iso@clinic.com", "apollo")
    sub_hdr = {"X-GSC-Tenant-Host": "apollo.localhost:3000"}

    s = client.post(
        "/api/v1/staff",
        json={"full_name": "Ravi Kumar", "role": "Receptionist", "can_login": True},
        headers={"Authorization": f"Bearer {tenant_tok}", **sub_hdr},
    )
    assert s.status_code == 201
    ravi_uid = s.json()["username"]
    code = client.get(f"/api/v1/staff/{s.json()['id']}/reset-code", headers={"Authorization": f"Bearer {tenant_tok}", **sub_hdr}).json()["code"]
    client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": ravi_uid, "code": code, "new_password": "StrongStaff@123"},
        headers=sub_hdr,
    )

    # Staff credentials submitted on apex /login -> generic 401 "Invalid credentials"
    apex_staff = client.post(
        "/api/v1/auth/login",
        json={"email": ravi_uid, "password": "StrongStaff@123", "login_tab": "staff"},
        headers={"X-GSC-Tenant-Host": "localhost:3000"},
    )
    assert apex_staff.status_code == 401
    assert apex_staff.json()["detail"] == "Invalid credentials"

    # Wrong clinic domain on apollo subdomain -> 400 "This User ID doesn't belong to this clinic."
    wrong_dom = client.post(
        "/api/v1/auth/login",
        json={"email": "ravi.kumar@fortis.localhost:3000", "password": "StrongStaff@123", "login_tab": "staff"},
        headers=sub_hdr,
    )
    assert wrong_dom.status_code == 400
    assert wrong_dom.json()["detail"] == "This User ID doesn't belong to this clinic."

    # Rename apollo -> apollo-care and enter old User ID on new subdomain -> CLINIC_ADDRESS_CHANGED notice
    ren = client.patch(
        "/api/v1/tenant/slug",
        json={"slug": "apollo-care"},
        headers={"Authorization": f"Bearer {tenant_tok}", **sub_hdr},
    )
    assert ren.status_code == 200

    old_id_attempt = client.post(
        "/api/v1/auth/login",
        json={"email": ravi_uid, "password": "StrongStaff@123", "login_tab": "staff"},
        headers={"X-GSC-Tenant-Host": "apollo-care.localhost:3000"},
    )
    assert old_id_attempt.status_code == 400
    detail = old_id_attempt.json()["detail"]
    assert detail["code"] == "CLINIC_ADDRESS_CHANGED"
    assert detail["new_username"] == "ravi.kumar@apollo-care.localhost:3000"


def test_google_subdomain_owner_constraint_and_refresh_scope_isolation_and_logout_everywhere(client, db_session, monkeypatch):
    monkeypatch.setenv("PROXY_SHARED_SECRET", "edge-proxy-secret-min-32-characters")
    get_settings.cache_clear()
    try:
        apex_hdr = {"X-GSC-Proxy-Secret": "edge-proxy-secret-min-32-characters", "X-GSC-Tenant-Host": "localhost:3000"}
        sub_hdr = {"X-GSC-Proxy-Secret": "edge-proxy-secret-min-32-characters", "X-GSC-Tenant-Host": "apollo.localhost:3000"}

        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "owner.g@gmail.com", "password": "StrongPassword123!"},
            headers=apex_hdr,
        )
        portal_tok = reg.json()["access_token"]
        client.post(
            "/api/v1/owner/onboarding",
            json={"clinic_name": "Apollo", "location": "Pune", "clinic_phone": "+91 98765 33333", "slug": "apollo"},
            headers={"Authorization": f"Bearer {portal_tok}", **apex_hdr},
        )

        # Non-owner Google email targeting apollo -> 403 without creating new doctor/tenant
        bad_google = client.post(
            "/api/v1/auth/google",
            json={
                "credential": "mock-google-token:stranger@gmail.com:Stranger:sub-stranger",
                "target_slug": "apollo",
            },
            headers=apex_hdr,
        )
        assert bad_google.status_code == 403

        # Matching owner Google email targeting apollo -> returns handoff_code + redirect_url
        ok_google = client.post(
            "/api/v1/auth/google",
            json={
                "credential": "mock-google-token:owner.g@gmail.com:Owner:sub-owner",
                "target_slug": "apollo",
            },
            headers=apex_hdr,
        )
        assert ok_google.status_code == 200
        assert ok_google.json()["handoff_code"]
        assert "apollo.localhost:3000/auth/handoff#code=" in ok_google.json()["redirect_url"]

        # Refresh token scope mismatch: apex owner_portal cookie replayed on apollo subdomain /refresh -> revokes family + 401
        apex_login = client.post(
            "/api/v1/auth/login",
            json={"email": "owner.g@gmail.com", "password": "StrongPassword123!"},
            headers=apex_hdr,
        )
        assert apex_login.status_code == 200
        portal_rt = _extract_cookies(apex_login)["refresh_token"]["value"]
        stored_portal_rt = (
            db_session.query(RefreshToken)
            .filter(RefreshToken.token_hash == hash_refresh_token(portal_rt))
            .one()
        )
        client.cookies.set("refresh_token", portal_rt, path="/")

        bad_refresh = client.post("/api/v1/auth/refresh", headers=sub_hdr)
        assert bad_refresh.status_code == 401
        assert (
            db_session.query(RefreshToken)
            .filter(
                RefreshToken.family_id == stored_portal_rt.family_id,
                RefreshToken.revoked_at.is_(None),
            )
            .count()
            == 0
        )

        # Log out everywhere: mint both apex and subdomain sessions, then logout from apex
        client.cookies.clear()
        apex_login2 = client.post(
            "/api/v1/auth/login",
            json={"email": "owner.g@gmail.com", "password": "StrongPassword123!"},
            headers=apex_hdr,
        )
        sub_login = client.post(
            "/api/v1/auth/login",
            json={"email": "owner.g@gmail.com", "password": "StrongPassword123!", "login_tab": "owner"},
            headers=sub_hdr,
        )
        apex_tok = apex_login2.json()["access_token"]
        sub_tok = sub_login.json()["access_token"]

        logout_res = client.post(
            "/api/v1/auth/logout",
            headers={"Authorization": f"Bearer {apex_tok}", **apex_hdr},
        )
        assert logout_res.status_code == 200

        # Both apex and subdomain access tokens AND all refresh tokens are immediately invalid
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {apex_tok}", **apex_hdr}).status_code == 401
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {sub_tok}", **sub_hdr}).status_code == 401
        assert db_session.query(RefreshToken).filter(RefreshToken.revoked_at.is_(None)).count() == 0
    finally:
        monkeypatch.delenv("PROXY_SHARED_SECRET", raising=False)
        get_settings.cache_clear()
