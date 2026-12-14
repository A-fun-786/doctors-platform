"""Comprehensive tests for single-use atomic owner handoff (FR-9 / AC #5)."""

from app.core.rate_limit import limiter
from app.services import handoff_service


def _register_and_onboard(client, email: str, slug: str, status_target: str | None = None):
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword123!", "full_name": "Dr. Handoff"},
    )
    assert reg.status_code == 201
    portal_tok = reg.json()["access_token"]
    if slug:
        onb = client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": f"{slug.title()} Clinic",
                "location": "Pune",
                "clinic_phone": "+91 98765 55555",
                "slug": slug,
            },
            headers={"Authorization": f"Bearer {portal_tok}"},
        )
        assert onb.status_code == 200
    if status_target == "suspended":
        client.post(
            "/api/v1/owner/status",
            json={"status": "suspended"},
            headers={"Authorization": f"Bearer {portal_tok}"},
        )
    return portal_tok


def test_handoff_forward_reverse_single_use_and_security_guards(client, db_session, monkeypatch):
    handoff_service.reset_handoff_store_for_tests()
    portal_tok = _register_and_onboard(client, "handoff.owner@clinic.com", "apollo")
    _register_and_onboard(client, "other.owner@clinic.com", "fortis")

    ua_hdr = {"User-Agent": "TestBrowser/1.0"}

    # 1. Forward handoff apex -> apollo
    fwd = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}", **ua_hdr},
    )
    assert fwd.status_code == 200
    code = fwd.json()["code"]
    assert "apollo.localhost:3000/auth/handoff#code=" in fwd.json()["redirect_url"]

    # Wrong User-Agent rejected (and single-use code is consumed so replay also fails)
    bad_ua = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": code},
        headers={"X-GSC-Tenant-Host": "apollo.localhost:3000", "User-Agent": "AttackerUA/9.9"},
    )
    assert bad_ua.status_code == 401

    # Fresh code redeemed on WRONG subdomain host (fortis) rejected
    fwd2 = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}", **ua_hdr},
    )
    code2 = fwd2.json()["code"]
    wrong_host = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": code2},
        headers={"X-GSC-Tenant-Host": "fortis.localhost:3000", **ua_hdr},
    )
    assert wrong_host.status_code == 401

    # Fresh code redeemed on correct host succeeds once; replay returns 401
    fwd3 = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}", **ua_hdr},
    )
    code3 = fwd3.json()["code"]
    ok_redeem = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": code3},
        headers={"X-GSC-Tenant-Host": "apollo.localhost:3000", **ua_hdr},
    )
    assert ok_redeem.status_code == 200
    tenant_tok = ok_redeem.json()["access_token"]

    replay_redeem = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": code3},
        headers={"X-GSC-Tenant-Host": "apollo.localhost:3000", **ua_hdr},
    )
    assert replay_redeem.status_code == 401

    # 2. Reverse handoff apollo -> apex
    rev = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "owner_portal"},
        headers={"Authorization": f"Bearer {tenant_tok}", "X-GSC-Tenant-Host": "apollo.localhost:3000", **ua_hdr},
    )
    assert rev.status_code == 200
    assert rev.json()["redirect_url"].startswith("http://localhost:3000/auth/handoff#code=")
    rev_redeem = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": rev.json()["code"]},
        headers={"X-GSC-Tenant-Host": "localhost:3000", **ua_hdr},
    )
    assert rev_redeem.status_code == 200

    # 3. TTL expiry (> 60s) rejected
    limiter.reset()
    t_now = [1000.0]
    monkeypatch.setattr(handoff_service, "_now_monotonic", lambda: t_now[0])
    fwd_ttl = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}", **ua_hdr},
    )
    t_now[0] += 61.0
    expired_redeem = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": fwd_ttl.json()["code"]},
        headers={"X-GSC-Tenant-Host": "apollo.localhost:3000", **ua_hdr},
    )
    assert expired_redeem.status_code == 401

    # 4. Logout everywhere invalidates unredeemed handoff codes (token_version mismatch)
    fwd_tv = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}", **ua_hdr},
    )
    client.post("/api/v1/auth/logout", headers={"Authorization": f"Bearer {portal_tok}"})
    tv_redeem = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": fwd_tv.json()["code"]},
        headers={"X-GSC-Tenant-Host": "apollo.localhost:3000", **ua_hdr},
    )
    assert tv_redeem.status_code == 401


def test_pending_and_suspended_tenants_block_forward_handoff(client, db_session):
    handoff_service.reset_handoff_store_for_tests()
    pending_tok = _register_and_onboard(client, "pending.h@clinic.com", slug="")
    assert (
        client.post(
            "/api/v1/auth/handoff",
            json={"target_scope": "tenant"},
            headers={"Authorization": f"Bearer {pending_tok}"},
        ).status_code
        == 400
    )

    susp_tok = _register_and_onboard(client, "susp.h@clinic.com", slug="susp-clinic", status_target="suspended")
    assert (
        client.post(
            "/api/v1/auth/handoff",
            json={"target_scope": "tenant"},
            headers={"Authorization": f"Bearer {susp_tok}"},
        ).status_code
        == 403
    )
