"""Comprehensive tests for clinic subdomain slug validation, onboarding, rename, 90d redirect/hold, and cleanup (Phase 0 & Phase 3)."""
from datetime import datetime, timedelta, timezone
import uuid

from app.core.config import get_settings
from app.core.security import verify_staff_reset_code
from app.core.slugs import is_slug_available, suggest_available_slugs, validate_slug_format
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain


def _register_owner(client, email: str, full_name: str = "Dr. Apollo") -> tuple[str, dict]:
    res = client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "StrongPassword123!", "full_name": full_name},
    )
    assert res.status_code == 201, res.text
    data = res.json()
    return data["access_token"], data


def _handoff_to_tenant(client, owner_portal_token: str, slug: str) -> str:
    h_res = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {owner_portal_token}"},
    )
    assert h_res.status_code == 200, h_res.text
    code = h_res.json()["code"]
    r_res = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": code},
        headers={"X-GSC-Tenant-Host": f"{slug}.localhost:3000"},
    )
    assert r_res.status_code == 200, r_res.text
    return r_res.json()["access_token"]


def test_slug_validation_rules():
    assert validate_slug_format("Apollo-Clinic") == (True, "apollo-clinic", None)
    assert validate_slug_format("a1b") == (True, "a1b", None)

    for bad in [
        "",
        "ab",
        "a" * 41,
        "-apollo",
        "apollo-",
        "apollo--clinic",
        "apollo_clinic",
        "café-clinic",
        "www",
        "api",
        "portal",
        "insights",
        "dashboard",
        "gosmartclinic",
        "apollo-gosmartclinic",
        "pending-xyz",
        "deleted-xyz",
    ]:
        ok, _, reason = validate_slug_format(bad)
        assert ok is False, f"Expected {bad!r} to be rejected"
        assert reason


def test_backend_slug_validation_rejects_privacy_terms_legal():
    for reserved in ["privacy", "Privacy", "terms", "TERMS", "legal", "Legal"]:
        ok, norm, reason = validate_slug_format(reserved)
        assert ok is False, f"Expected reserved slug {reserved!r} to be rejected"
        assert norm == reserved.lower()
        assert reason and "reserved" in reason.lower()


def test_slug_auto_suggestion_collision_chain(db_session):
    doc1 = Doctor(email="s1@clinic.com", full_name="Dr. One", auth_provider="email", is_active=True)
    doc2 = Doctor(email="s2@clinic.com", full_name="Dr. Two", auth_provider="email", is_active=True)
    db_session.add_all([doc1, doc2])
    db_session.flush()

    t1 = Tenant(doctor_id=doc1.id, slug="apollo-clinic", status="active")
    t2 = Tenant(doctor_id=doc2.id, slug="apollo-clinic-pune", status="active")
    db_session.add_all([t1, t2])
    db_session.flush()

    db_session.add_all([
        TenantDomain(tenant_id=t1.id, hostname="apollo-clinic.localhost:3000", type="primary"),
        TenantDomain(tenant_id=t2.id, hostname="apollo-clinic-pune.localhost:3000", type="primary"),
    ])
    db_session.commit()

    suggestions = suggest_available_slugs(db_session, "Apollo Clinic", location="Pune, Maharashtra", count=3)
    assert suggestions == ["apollo-clinic-pune-2", "apollo-clinic-pune-3", "apollo-clinic-pune-4"]


def test_onboarding_activates_tenant_and_primary_domain(client, db_session):
    owner_token, reg_data = _register_owner(client, "onboard@apollo.com")
    assert reg_data["tenant"]["status"] == "pending"
    assert reg_data["tenant"]["slug"].startswith("pending-")

    # Pending subdomain must return 404 on internal resolver
    res_pending = client.get(f"/api/v1/internal/tenant-resolve?host={reg_data['tenant']['slug']}.localhost:3000")
    assert res_pending.status_code == 404

    onb_res = client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Apollo Heart Care",
            "location": "Pune, India",
            "clinic_phone": "+91 98765 43210",
            "slug": "apollo-heart",
        },
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert onb_res.status_code == 200, onb_res.text
    onb_data = onb_res.json()
    assert onb_data["status"] == "active"
    assert onb_data["slug"] == "apollo-heart"
    assert onb_data["clinic_url"] == "http://apollo-heart.localhost:3000"

    res_active = client.get("/api/v1/internal/tenant-resolve?host=apollo-heart.localhost:3000")
    assert res_active.status_code == 200
    assert res_active.json()["host_type"] == "primary"
    assert res_active.json()["status"] == "active"
    assert res_active.json()["branding"]["clinic_name"] == "Apollo Heart Care"

    # PATCH /owner/onboarding must NOT allow changing slug once active (must use PATCH /tenant/slug)
    bypass_res = client.patch(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Apollo Heart Care",
            "location": "Pune, India",
            "clinic_phone": "+91 98765 43210",
            "slug": "apollo-bypass",
        },
        headers={"Authorization": f"Bearer {owner_token}"},
    )
    assert bypass_res.status_code == 400


def test_slug_rename_transaction_redirect_staff_rewrite_and_rate_limit(client, db_session, monkeypatch):
    owner_token, _ = _register_owner(client, "rename.owner@clinic.com")
    client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Apollo Clinic",
            "location": "Pune",
            "clinic_phone": "+91 98765 11111",
            "slug": "apollo",
        },
        headers={"Authorization": f"Bearer {owner_token}"},
    )

    tenant_token = _handoff_to_tenant(client, owner_token, "apollo")
    t_hdr = {"Authorization": f"Bearer {tenant_token}", "X-GSC-Tenant-Host": "apollo.localhost:3000"}

    # Create two staff members with login enabled
    s1 = client.post(
        "/api/v1/staff",
        json={"full_name": "Ravi Kumar", "role": "Receptionist", "can_login": True},
        headers=t_hdr,
    )
    assert s1.status_code == 201
    assert s1.json()["username"] == "ravi.kumar@apollo.localhost:3000"

    s2 = client.post(
        "/api/v1/staff",
        json={"full_name": "Dr. Meera Iyer", "role": "Doctor", "can_login": True},
        headers=t_hdr,
    )
    assert s2.status_code == 201

    # Issue a reset code for Ravi before rename
    ravi_code = client.get(f"/api/v1/staff/{s1.json()['id']}/reset-code", headers=t_hdr).json()["code"]

    # Check pre-confirm availability payload
    avail = client.get("/api/v1/tenant/slug-availability?slug=apollo-care", headers=t_hdr)
    assert avail.status_code == 200
    assert avail.json()["available"] is True
    assert avail.json()["affected_staff_count"] == 2
    assert avail.json()["has_android_build"] is False

    # Execute slug rename: apollo -> apollo-care
    rename_res = client.patch(
        "/api/v1/tenant/slug",
        json={"slug": "apollo-care"},
        headers=t_hdr,
    )
    assert rename_res.status_code == 200, rename_res.text
    rdata = rename_res.json()
    assert rdata["old_slug"] == "apollo"
    assert rdata["new_slug"] == "apollo-care"
    assert rdata["affected_staff_count"] == 2
    rewritten_uids = {item["new_username"] for item in rdata["staff_rewrites"]}
    assert "ravi.kumar@apollo-care.localhost:3000" in rewritten_uids
    assert "dr.meera.iyer@apollo-care.localhost:3000" in rewritten_uids or "meera.iyer@apollo-care.localhost:3000" in rewritten_uids

    # Old staff reset code is immediately invalidated because token_version incremented
    ravi_obj = db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(s1.json()["id"])).one()
    assert ravi_obj.token_version == 2
    assert verify_staff_reset_code(ravi_obj, ravi_code) is False

    # Old hostname resolves as 90-day redirect
    old_res = client.get("/api/v1/internal/tenant-resolve?host=apollo.localhost:3000")
    assert old_res.status_code == 200
    assert old_res.json()["host_type"] == "redirect"
    assert old_res.json()["redirect_to_host"] == "apollo-care.localhost:3000"

    # Old slug is blocked for another clinic while redirect is active
    ok_now, _, _ = is_slug_available(db_session, "apollo")
    assert ok_now is False

    # Simulate day 91 (redirect expired): old host returns 404 & slug becomes claimable again
    future_now = datetime.now(timezone.utc) + timedelta(days=91)
    old_dom = db_session.query(TenantDomain).filter(TenantDomain.hostname == "apollo.localhost:3000").one()
    old_dom.expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    db_session.commit()

    assert client.get("/api/v1/internal/tenant-resolve?host=apollo.localhost:3000").status_code == 404
    ok_day91, _, _ = is_slug_available(db_session, "apollo", now=future_now)
    assert ok_day91 is True

    # New host works and re-claiming expired slug via 2 more renames hits the 3-per-30d limit on 4th
    t_hdr_new = {"Authorization": f"Bearer {tenant_token}", "X-GSC-Tenant-Host": "apollo-care.localhost:3000"}
    assert client.patch("/api/v1/tenant/slug", json={"slug": "apollo"}, headers=t_hdr_new).status_code == 200
    t_hdr_apollo = {"Authorization": f"Bearer {tenant_token}", "X-GSC-Tenant-Host": "apollo.localhost:3000"}
    assert client.patch("/api/v1/tenant/slug", json={"slug": "apollo-two"}, headers=t_hdr_apollo).status_code == 200
    t_hdr_two = {"Authorization": f"Bearer {tenant_token}", "X-GSC-Tenant-Host": "apollo-two.localhost:3000"}
    rate_limited = client.patch("/api/v1/tenant/slug", json={"slug": "apollo-three"}, headers=t_hdr_two)
    assert rate_limited.status_code == 429


def test_deleted_tenant_90_day_hold_and_maintenance_cleanup(client, db_session, monkeypatch):
    monkeypatch.setenv("INTERNAL_MAINTENANCE_SECRET", "maint-secret-123")
    get_settings.cache_clear()
    try:
        owner_token, reg_data = _register_owner(client, "delete.owner@clinic.com")
        client.post(
            "/api/v1/owner/onboarding",
            json={
                "clinic_name": "Sunrise Clinic",
                "location": "Delhi",
                "clinic_phone": "+91 98765 22222",
                "slug": "sunrise-clinic",
            },
            headers={"Authorization": f"Bearer {owner_token}"},
        )

        # Add an old redirect domain on the same tenant to confirm delete purges all affected hosts
        tenant_id = uuid.UUID(reg_data["tenant"]["id"])
        db_session.add(
            TenantDomain(
                tenant_id=tenant_id,
                hostname="sunrise-old.localhost:3000",
                type="redirect",
                expires_at=datetime.now(timezone.utc) + timedelta(days=30),
            )
        )
        db_session.commit()

        reval_calls = []
        import app.services.owner_portal_service as ops
        monkeypatch.setattr(
            ops,
            "trigger_public_clinic_revalidation",
            lambda slug, old_slug=None, hosts=None: reval_calls.append((slug, list(hosts or []))),
        )

        del_res = client.post(
            "/api/v1/owner/status",
            json={"status": "deleted", "reason": "Closing clinic"},
            headers={"Authorization": f"Bearer {owner_token}"},
        )
        assert del_res.status_code == 200
        assert del_res.json()["status"] == "deleted"
        assert del_res.json()["hold_expires_at"] is not None
        assert reval_calls
        assert set(reval_calls[-1][1]) >= {
            "sunrise-clinic.localhost:3000",
            "sunrise-old.localhost:3000",
        }

        # Deleted slug returns 404 immediately and cannot be claimed for 90 days
        assert client.get("/api/v1/internal/tenant-resolve?host=sunrise-clinic.localhost:3000").status_code == 404
        ok_hold, _, _ = is_slug_available(db_session, "sunrise-clinic")
        assert ok_hold is False

        # Expire hold row + seed an old >365d audit event
        hold_row = db_session.query(TenantDomain).filter(TenantDomain.hostname == "sunrise-clinic.localhost:3000").one()
        assert hold_row.type == "hold"
        hold_row.expires_at = datetime.now(timezone.utc) - timedelta(days=1)

        tenant_id = uuid.UUID(reg_data["tenant"]["id"])
        db_session.add(
            AuditEvent(
                tenant_id=tenant_id,
                actor_type="system",
                action="legacy_event",
                created_at=datetime.now(timezone.utc) - timedelta(days=400),
            )
        )
        db_session.commit()

        # Unauthorized cleanup rejected
        assert client.post("/api/v1/internal/maintenance/cleanup").status_code == 401

        # Authorized cleanup prunes expired domain hold & >365d audit event
        clean_res = client.post(
            "/api/v1/internal/maintenance/cleanup",
            headers={"X-GSC-Internal-Secret": "maint-secret-123"},
        )
        assert clean_res.status_code == 200
        assert clean_res.json()["deleted_expired_domains"] == 1
        assert clean_res.json()["deleted_old_audit_events"] == 1

        ok_after, _, _ = is_slug_available(db_session, "sunrise-clinic")
        assert ok_after is True
    finally:
        monkeypatch.delenv("INTERNAL_MAINTENANCE_SECRET", raising=False)
        get_settings.cache_clear()


def test_internal_tenant_resolve_secret_guard(client, monkeypatch):
    _owner_token, _ = _register_owner(client, "guard@apollo.com")
    onb_res = client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Guard Clinic",
            "location": "Pune, India",
            "clinic_phone": "+91 98765 43211",
            "slug": "guard-clinic",
        },
        headers={"Authorization": f"Bearer {_owner_token}"},
    )
    assert onb_res.status_code == 200, onb_res.text

    try:
        # Configured secret enforces constant-time header match
        monkeypatch.setenv("PROXY_SHARED_SECRET", "proxy-secret-min-32-chars-test-ok")
        get_settings.cache_clear()
        assert (
            client.get("/api/v1/internal/tenant-resolve?host=guard-clinic.localhost:3000").status_code
            == 401
        )
        assert (
            client.get(
                "/api/v1/internal/tenant-resolve?host=guard-clinic.localhost:3000",
                headers={"X-GSC-Proxy-Secret": "wrong-secret"},
            ).status_code
            == 401
        )
        ok_res = client.get(
            "/api/v1/internal/tenant-resolve?host=guard-clinic.localhost:3000",
            headers={"X-GSC-Proxy-Secret": "proxy-secret-min-32-chars-test-ok"},
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["slug"] == "guard-clinic"

        # Non-dev/test environments fail closed when PROXY_SHARED_SECRET is unset
        monkeypatch.delenv("PROXY_SHARED_SECRET", raising=False)
        monkeypatch.setenv("ENVIRONMENT", "preview")
        get_settings.cache_clear()
        assert (
            client.get("/api/v1/internal/tenant-resolve?host=guard-clinic.localhost:3000").status_code
            == 401
        )
    finally:
        monkeypatch.delenv("PROXY_SHARED_SECRET", raising=False)
        monkeypatch.setenv("ENVIRONMENT", "test")
        get_settings.cache_clear()
