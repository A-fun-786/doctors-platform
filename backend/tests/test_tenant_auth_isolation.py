"""Comprehensive tests for subdomain host-only cookies, JWT scope/tenant isolation, CSRF, and logout."""
from contextlib import contextmanager
from http.cookies import SimpleCookie

from fastapi import Request

from app.core.config import get_settings
from app.core.host_context import build_host_context, classify_hostname
from app.core.rate_limit import limiter
from app.core.security import decode_access_token, hash_refresh_token
from app.models.refresh_token import RefreshToken


_TEST_PROXY_SECRET = "edge-proxy-secret-min-32-characters"


@contextmanager
def _isolated_proxy_env(
    monkeypatch,
    *,
    base_domain: str = "gosmartclinic.com",
    proxy_secret: str = _TEST_PROXY_SECRET,
    cookie_secure: str = "true",
    environment: str = "test",
    cors_origins: str = "http://localhost:3000",
    frontend_url: str = "http://localhost:3000",
    cookie_domain: str = "",
    cookie_samesite: str = "lax",
):
    monkeypatch.setenv("TENANT_BASE_DOMAIN", base_domain)
    monkeypatch.setenv("PROXY_SHARED_SECRET", proxy_secret)
    monkeypatch.setenv("COOKIE_SECURE", cookie_secure)
    monkeypatch.setenv("ENVIRONMENT", environment)
    monkeypatch.setenv("CORS_ORIGINS", cors_origins)
    monkeypatch.setenv("FRONTEND_URL", frontend_url)
    monkeypatch.setenv("COOKIE_DOMAIN", cookie_domain)
    monkeypatch.setenv("COOKIE_SAMESITE", cookie_samesite)
    get_settings.cache_clear()
    try:
        yield
    finally:
        for key in (
            "TENANT_BASE_DOMAIN",
            "PROXY_SHARED_SECRET",
            "COOKIE_SECURE",
            "ENVIRONMENT",
            "CORS_ORIGINS",
            "FRONTEND_URL",
            "COOKIE_DOMAIN",
            "COOKIE_SAMESITE",
        ):
            monkeypatch.delenv(key, raising=False)
        get_settings.cache_clear()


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

        # tenant token rejected on /api/v1/owner/portal -> 403
        tenant_on_owner = client.get(
            "/api/v1/owner/portal",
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


def test_proxied_subdomain_requests_succeed_with_railway_upstream_host(client, db_session, monkeypatch):
    """
    When Edge middleware strips client `Host` on /api/v1/* rewrites, Railway delivers
    `Host: api.gosmartclinic.com` or `Host: <service>.up.railway.app` while tenant identity
    is carried in `X-GSC-Tenant-Host` + `X-GSC-Proxy-Secret`.
    """
    with _isolated_proxy_env(monkeypatch, base_domain="gosmartclinic.com"):
        apex_hdr = {
            "Host": "api.gosmartclinic.com",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "gosmartclinic.com",
        }
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "railway.sub@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Apollo"},
            headers=apex_hdr,
        )
        assert reg.status_code == 201
        portal_tok = reg.json()["access_token"]
        onb = client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": "Apollo Clinic",
                "location": "Pune",
                "clinic_phone": "+91 98765 00000",
                "slug": "apollo",
            },
            headers={"Authorization": f"Bearer {portal_tok}", **apex_hdr},
        )
        assert onb.status_code == 200
        assert onb.json()["clinic_url"] == "https://apollo.gosmartclinic.com"
        client.cookies.clear()

        for upstream_host in ("api.gosmartclinic.com", "backend-production.up.railway.app"):
            sub_hdr = {
                "Host": upstream_host,
                "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
                "X-GSC-Tenant-Host": "apollo.gosmartclinic.com",
            }
            branding = client.get("/api/v1/public/tenant-branding", headers=sub_hdr)
            assert branding.status_code == 200, branding.text
            assert branding.json()["slug"] == "apollo"
            assert branding.json()["clinic_name"] == "Apollo Clinic"

            pub_profile = client.get("/api/v1/public/tenants/apollo", headers=sub_hdr)
            assert pub_profile.status_code == 200, pub_profile.text
            assert pub_profile.json()["slug"] == "apollo"

            client.cookies.clear()
            login = client.post(
                "/api/v1/auth/login",
                json={"email": "railway.sub@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
                headers=sub_hdr,
            )
            assert login.status_code == 200, login.text
            cookies = _extract_cookies(login)
            assert "__Host-access_token" in cookies
            assert "__Host-refresh_token" in cookies
            assert cookies["__Host-access_token"]["secure"] is True

            # Use HttpOnly cookies only (no Authorization Bearer header) to exercise cookie auth + CSRF
            client.cookies.clear()
            client.cookies.set("__Host-access_token", cookies["__Host-access_token"]["value"], path="/")
            client.cookies.set("__Host-refresh_token", cookies["__Host-refresh_token"]["value"], path="/")

            me = client.get("/api/v1/auth/me", headers=sub_hdr)
            assert me.status_code == 200, me.text

            csrf_headers = {**sub_hdr, "Origin": "https://apollo.gosmartclinic.com"}
            prof = client.put(
                "/api/v1/doctor/profile",
                json={"bio": f"Updated via {upstream_host}"},
                headers=csrf_headers,
            )
            assert prof.status_code == 200, prof.text
            assert prof.json()["bio"] == f"Updated via {upstream_host}"

            refresh = client.post("/api/v1/auth/refresh", headers=csrf_headers)
            assert refresh.status_code == 200, refresh.text
            assert refresh.json()["refreshed"] is True

            # Update cookies with rotated tokens for Referer-only & cookie-CSRF logout checks
            rotated_cookies = _extract_cookies(refresh)
            client.cookies.clear()
            client.cookies.set("__Host-access_token", rotated_cookies["__Host-access_token"]["value"], path="/")
            client.cookies.set("__Host-refresh_token", rotated_cookies["__Host-refresh_token"]["value"], path="/")

            # Valid Referer (without Origin) for verified X-GSC-Tenant-Host succeeds
            prof_ref = client.put(
                "/api/v1/doctor/profile",
                json={"bio": f"Referer via {upstream_host}"},
                headers={**sub_hdr, "Referer": "https://apollo.gosmartclinic.com/dashboard"},
            )
            assert prof_ref.status_code == 200, prof_ref.text

            # Cookie-authenticated logout under Railway Host + CSRF Origin succeeds and revokes tokens
            logout_res = client.post("/api/v1/auth/logout", headers=csrf_headers)
            assert logout_res.status_code == 200, logout_res.text
            cleared = _extract_cookies(logout_res)
            assert cleared["__Host-access_token"]["value"] == ""
            assert cleared["__Host-refresh_token"]["value"] == ""
            assert db_session.query(RefreshToken).filter(RefreshToken.revoked_at.is_(None)).count() == 0

    # Also verify staging domain + .up.railway.app Host compatibility
    with _isolated_proxy_env(monkeypatch, base_domain="staging.gosmartclinic.com"):
        staging_hdr = {
            "Host": "backend-staging.up.railway.app",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "apollo.staging.gosmartclinic.com",
        }
        client.cookies.clear()
        branding = client.get("/api/v1/public/tenant-branding", headers=staging_hdr)
        assert branding.status_code == 200, branding.text
        assert branding.json()["slug"] == "apollo"

        login = client.post(
            "/api/v1/auth/login",
            json={"email": "railway.sub@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
            headers=staging_hdr,
        )
        assert login.status_code == 200, login.text
        cookies = _extract_cookies(login)
        client.cookies.clear()
        client.cookies.set("__Host-access_token", cookies["__Host-access_token"]["value"], path="/")
        prof = client.put(
            "/api/v1/doctor/profile",
            json={"bio": "Updated via staging"},
            headers={**staging_hdr, "Origin": "https://apollo.staging.gosmartclinic.com"},
        )
        assert prof.status_code == 200, prof.text


def test_proxied_apex_requests_succeed_with_railway_upstream_host(client, db_session, monkeypatch):
    """
    Apex owner-portal auth, onboarding, cookie auth, and CSRF must resolve `kind == 'apex'`
    strictly from `X-GSC-Tenant-Host` even when Railway sets `Host: api.gosmartclinic.com`
    or `Host: backend-production.up.railway.app`.
    """
    with _isolated_proxy_env(monkeypatch, base_domain="gosmartclinic.com"):
        cfg = get_settings()
        assert "https://gosmartclinic.com" not in cfg.CORS_ORIGINS
        assert "https://www.gosmartclinic.com" not in cfg.CORS_ORIGINS

        apex_api_hdr = {
            "Host": "api.gosmartclinic.com",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "gosmartclinic.com",
        }
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "railway.apex@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Apex"},
            headers=apex_api_hdr,
        )
        assert reg.status_code == 201, reg.text
        cookies = _extract_cookies(reg)
        assert "__Host-access_token" in cookies
        assert "__Host-refresh_token" in cookies

        client.cookies.clear()
        client.cookies.set("__Host-access_token", cookies["__Host-access_token"]["value"], path="/")
        client.cookies.set("__Host-refresh_token", cookies["__Host-refresh_token"]["value"], path="/")

        portal = client.get("/api/v1/owner/portal", headers=apex_api_hdr)
        assert portal.status_code == 200, portal.text

        csrf_apex_hdr = {**apex_api_hdr, "Origin": "https://gosmartclinic.com"}
        onb = client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": "Apex Care",
                "location": "Bengaluru",
                "clinic_phone": "+91 98765 11111",
                "slug": "apex-care",
            },
            headers=csrf_apex_hdr,
        )
        assert onb.status_code == 200, onb.text
        assert onb.json()["clinic_url"] == "https://apex-care.gosmartclinic.com"

        railway_apex_hdr = {
            "Host": "backend-production.up.railway.app",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "gosmartclinic.com",
            "Origin": "https://gosmartclinic.com",
        }
        svc = client.patch(
            "/api/v1/owner/services",
            json={"service_video_consultation": False},
            headers=railway_apex_hdr,
        )
        assert svc.status_code == 200, svc.text
        assert svc.json()["service_video_consultation"] is False

        refresh = client.post("/api/v1/auth/refresh", headers=csrf_apex_hdr)
        assert refresh.status_code == 200, refresh.text
        assert refresh.json()["refreshed"] is True

        www_portal = client.get(
            "/api/v1/owner/portal",
            headers={
                "Host": "api.gosmartclinic.com",
                "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
                "X-GSC-Tenant-Host": "www.gosmartclinic.com",
            },
        )
        assert www_portal.status_code == 200, www_portal.text

        www_svc = client.patch(
            "/api/v1/owner/services",
            json={"service_video_consultation": True},
            headers={
                "Host": "api.gosmartclinic.com",
                "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
                "X-GSC-Tenant-Host": "www.gosmartclinic.com",
                "Origin": "https://www.gosmartclinic.com",
            },
        )
        assert www_svc.status_code == 200, www_svc.text
        assert www_svc.json()["service_video_consultation"] is True


def test_railway_upstream_host_fails_closed_without_valid_proxy_secret_or_tenant_host(client, db_session, monkeypatch):
    """
    With Railway upstream `Host: api.gosmartclinic.com`:
    (a) missing or wrong `X-GSC-Proxy-Secret` fails closed with 403;
    (b) missing/empty `X-GSC-Tenant-Host` classifies `api.gosmartclinic.com` (and `*.up.railway.app`)
        as `unknown` (never apex or clinic subdomain) and is rejected across tenant & owner routes;
    (c) untrusted `Origin: https://evil.com` on cookie-authenticated mutations fails closed with 403.
    """
    with _isolated_proxy_env(monkeypatch, base_domain="gosmartclinic.com"):
        cfg = get_settings()
        assert classify_hostname("api.gosmartclinic.com", cfg) == ("unknown", "api.gosmartclinic.com", None)
        assert classify_hostname("admin.gosmartclinic.com", cfg) == ("unknown", "admin.gosmartclinic.com", None)
        assert classify_hostname("backend-production.up.railway.app", cfg) == (
            "unknown",
            "backend-production.up.railway.app",
            None,
        )

        apex_hdr = {
            "Host": "api.gosmartclinic.com",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "gosmartclinic.com",
        }
        reg = client.post(
            "/api/v1/auth/register",
            json={"email": "failclosed@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Guard"},
            headers=apex_hdr,
        )
        assert reg.status_code == 201
        portal_tok = reg.json()["access_token"]
        onb = client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": "Apollo Guard",
                "location": "Pune",
                "clinic_phone": "+91 98765 22222",
                "slug": "apollo",
            },
            headers={"Authorization": f"Bearer {portal_tok}", **apex_hdr},
        )
        assert onb.status_code == 200

        # Verify second clinic ("fortis") for cross-tenant replay tests with Railway upstream Host
        reg_b = client.post(
            "/api/v1/auth/register",
            json={"email": "fortis.guard@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Fortis"},
            headers=apex_hdr,
        )
        assert reg_b.status_code == 201
        portal_b_tok = reg_b.json()["access_token"]
        onb_b = client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": "Fortis Guard",
                "location": "Mumbai",
                "clinic_phone": "+91 98765 33333",
                "slug": "fortis",
            },
            headers={"Authorization": f"Bearer {portal_b_tok}", **apex_hdr},
        )
        assert onb_b.status_code == 200

        sub_hdr = {
            "Host": "api.gosmartclinic.com",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "apollo.gosmartclinic.com",
        }
        fortis_hdr = {
            "Host": "api.gosmartclinic.com",
            "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
            "X-GSC-Tenant-Host": "fortis.gosmartclinic.com",
        }
        client.cookies.clear()
        login = client.post(
            "/api/v1/auth/login",
            json={"email": "failclosed@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
            headers=sub_hdr,
        )
        assert login.status_code == 200
        tenant_tok = login.json()["access_token"]
        cookies = _extract_cookies(login)

        # (a) Missing or wrong X-GSC-Proxy-Secret -> 403 Forbidden
        for bad_secret_hdr in (
            {"Host": "api.gosmartclinic.com", "X-GSC-Tenant-Host": "apollo.gosmartclinic.com"},
            {
                "Host": "api.gosmartclinic.com",
                "X-GSC-Tenant-Host": "apollo.gosmartclinic.com",
                "X-GSC-Proxy-Secret": "wrong-proxy-secret",
            },
        ):
            assert client.get("/api/v1/public/tenant-branding", headers=bad_secret_hdr).status_code == 403
            assert (
                client.post(
                    "/api/v1/auth/login",
                    json={"email": "failclosed@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
                    headers=bad_secret_hdr,
                ).status_code
                == 403
            )
            assert (
                client.get(
                    "/api/v1/owner/portal",
                    headers={"Authorization": f"Bearer {portal_tok}", **bad_secret_hdr},
                ).status_code
                == 403
            )

        # Wrong X-GSC-Proxy-Secret on tenant operational route also fails closed with 403
        assert (
            client.get(
                "/api/v1/staff",
                headers={
                    "Authorization": f"Bearer {tenant_tok}",
                    "Host": "api.gosmartclinic.com",
                    "X-GSC-Tenant-Host": "apollo.gosmartclinic.com",
                    "X-GSC-Proxy-Secret": "wrong-proxy-secret",
                },
            ).status_code
            == 403
        )

        # Cookie-auth mutation without X-GSC-Proxy-Secret must also fail closed (403 CSRF)
        client.cookies.clear()
        client.cookies.set("__Host-access_token", cookies["__Host-access_token"]["value"], path="/")
        client.cookies.set("__Host-refresh_token", cookies["__Host-refresh_token"]["value"], path="/")
        assert (
            client.put(
                "/api/v1/doctor/profile",
                json={"bio": "No secret"},
                headers={
                    "Host": "api.gosmartclinic.com",
                    "X-GSC-Tenant-Host": "apollo.gosmartclinic.com",
                    "Origin": "https://apollo.gosmartclinic.com",
                },
            ).status_code
            == 403
        )

        # (b) Valid X-GSC-Proxy-Secret + missing/empty X-GSC-Tenant-Host -> ALWAYS classified unknown
        #     even if incoming Host is api.gosmartclinic.com, gosmartclinic.com, backend.*, or testserver.
        for fallback_host in (
            "api.gosmartclinic.com",
            "backend-production.up.railway.app",
            "gosmartclinic.com",
            "backend.gosmartclinic.com",
            "testserver",
        ):
            scope = {
                "type": "http",
                "headers": [
                    (b"host", fallback_host.encode("utf-8")),
                    (b"x-gsc-proxy-secret", _TEST_PROXY_SECRET.encode("utf-8")),
                ],
            }
            ctx = build_host_context(Request(scope), db_session, settings_obj=cfg, require_proxy_when_configured=True)
            assert ctx.is_proxied is True
            assert ctx.kind == "unknown"
            assert ctx.hostname == ""
            assert ctx.tenant is None

        for missing_tenant_hdr in (
            {"Host": "api.gosmartclinic.com", "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET},
            {
                "Host": "api.gosmartclinic.com",
                "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET,
                "X-GSC-Tenant-Host": "",
            },
            {"Host": "backend-production.up.railway.app", "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET},
            {"Host": "gosmartclinic.com", "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET},
            {"Host": "backend.gosmartclinic.com", "X-GSC-Proxy-Secret": _TEST_PROXY_SECRET},
        ):
            limiter.reset()
            assert client.get("/api/v1/public/tenant-branding", headers=missing_tenant_hdr).status_code == 404
            assert client.get("/api/v1/public/tenants/apollo", headers=missing_tenant_hdr).status_code == 400
            assert (
                client.post(
                    "/api/v1/auth/login",
                    json={"email": "failclosed@clinic.com", "password": "StrongPassword123!", "login_tab": "owner"},
                    headers=missing_tenant_hdr,
                ).status_code
                == 404
            )
            assert (
                client.get(
                    "/api/v1/staff",
                    headers={"Authorization": f"Bearer {tenant_tok}", **missing_tenant_hdr},
                ).status_code
                == 401
            )
            assert (
                client.get(
                    "/api/v1/owner/portal",
                    headers={"Authorization": f"Bearer {portal_tok}", **missing_tenant_hdr},
                ).status_code
                in (401, 403)
            )

        # (c) Cross-tenant Bearer + Cookie replay with Host: api.gosmartclinic.com -> 401
        assert (
            client.get(
                "/api/v1/staff",
                headers={"Authorization": f"Bearer {tenant_tok}", **fortis_hdr},
            ).status_code
            == 401
        )
        assert client.get("/api/v1/auth/me", headers=fortis_hdr).status_code == 401
        assert (
            client.post(
                "/api/v1/auth/refresh",
                headers={**fortis_hdr, "Origin": "https://fortis.gosmartclinic.com"},
            ).status_code
            == 401
        )

        # (d) Untrusted Origin, Sec-Fetch-Site: cross-site, and malicious Referer on cookie mutations -> 403
        # Re-set cookies since bad refresh above cleared cookies on the 401 response
        client.cookies.clear()
        client.cookies.set("__Host-access_token", cookies["__Host-access_token"]["value"], path="/")
        client.cookies.set("__Host-refresh_token", cookies["__Host-refresh_token"]["value"], path="/")

        for bad_origin in ("https://evil.com", "https://fortis.gosmartclinic.com"):
            assert (
                client.put(
                    "/api/v1/doctor/profile",
                    json={"bio": "Evil origin"},
                    headers={**sub_hdr, "Origin": bad_origin},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/v1/auth/refresh",
                    headers={**sub_hdr, "Origin": bad_origin},
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/v1/auth/logout",
                    headers={**sub_hdr, "Origin": bad_origin},
                ).status_code
                == 403
            )

        for bad_csrf_hdr in (
            {**sub_hdr, "Sec-Fetch-Site": "cross-site"},
            {**sub_hdr, "Sec-Fetch-Site": "cross-site", "Origin": "https://apollo.gosmartclinic.com"},
            {**sub_hdr, "Referer": "https://evil.com/phish"},
            {**sub_hdr, "Referer": "https://fortis.gosmartclinic.com/dashboard"},
        ):
            assert (
                client.put(
                    "/api/v1/doctor/profile",
                    json={"bio": "Cross-site blocked"},
                    headers=bad_csrf_hdr,
                ).status_code
                == 403
            )
            assert (
                client.post(
                    "/api/v1/auth/logout",
                    headers=bad_csrf_hdr,
                ).status_code
                == 403
            )
