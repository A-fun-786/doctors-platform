"""Comprehensive tests for append-only per-tenant security audit log (FR-16)."""
from datetime import datetime, timedelta, timezone


def test_audit_log_records_lifecycle_and_enforces_owner_only_access(client, db_session):
    # 1. Register & onboard
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": "audit.owner@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Audit"},
    )
    assert reg.status_code == 201
    portal_tok = reg.json()["access_token"]
    assert client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Audit Clinic",
            "location": "Pune",
            "clinic_phone": "+91 98765 88888",
            "slug": "audit-clinic",
        },
        headers={"Authorization": f"Bearer {portal_tok}"},
    ).status_code == 200

    # 2. Handoff to subdomain
    h_code = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    ).json()["code"]
    t_tok = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": h_code},
        headers={"X-GSC-Tenant-Host": "audit-clinic.localhost:3000"},
    ).json()["access_token"]
    sub_hdr = {"Authorization": f"Bearer {t_tok}", "X-GSC-Tenant-Host": "audit-clinic.localhost:3000"}

    # 3. Create staff, issue reset code, set password, login, change role, deactivate
    s = client.post(
        "/api/v1/staff",
        json={"full_name": "Kiran Nurse", "role": "Nurse", "can_login": True},
        headers=sub_hdr,
    )
    assert s.status_code == 201
    staff_id = s.json()["id"]
    staff_uid = s.json()["username"]

    code = client.get(f"/api/v1/staff/{staff_id}/reset-code", headers=sub_hdr).json()["code"]
    client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": staff_uid, "code": code, "new_password": "StrongStaff@123"},
        headers={"X-GSC-Tenant-Host": "audit-clinic.localhost:3000"},
    )
    staff_login = client.post(
        "/api/v1/auth/login",
        json={"email": staff_uid, "password": "StrongStaff@123", "login_tab": "staff"},
        headers={"X-GSC-Tenant-Host": "audit-clinic.localhost:3000"},
    )
    assert staff_login.status_code == 200
    staff_tok = staff_login.json()["access_token"]

    # Non-owner staff cannot read audit-events -> 403
    assert (
        client.get(
            "/api/v1/tenant/audit-events",
            headers={"Authorization": f"Bearer {staff_tok}", "X-GSC-Tenant-Host": "audit-clinic.localhost:3000"},
        ).status_code
        == 403
    )

    # Role change & deactivation
    client.put(
        f"/api/v1/staff/{staff_id}",
        json={"role": "Receptionist", "status": "inactive"},
        headers=sub_hdr,
    )

    # 4. Owner lists & filters audit events
    all_res = client.get("/api/v1/tenant/audit-events?page=1&page_size=50", headers=sub_hdr)
    assert all_res.status_code == 200
    body = all_res.json()
    actions = {item["action"] for item in body["items"]}
    assert {
        "clinic_onboarded",
        "handoff_issued",
        "handoff_redeemed",
        "staff_created",
        "staff_reset_code_issued",
        "password_changed",
        "login_succeeded",
        "staff_role_changed",
        "staff_deactivated",
    }.issubset(actions)

    # Verify `metadata` alias is serialized in response
    onb_evt = next(i for i in body["items"] if i["action"] == "clinic_onboarded")
    assert onb_evt["metadata"]["slug"] == "audit-clinic"

    # Filter by action & actor_type & UTC date (audit_service evaluates from_date/to_date in UTC)
    today_utc = datetime.now(timezone.utc).date()
    today_iso = today_utc.isoformat()
    filt_res = client.get(
        f"/api/v1/tenant/audit-events?action=staff_role_changed&actor_type=doctor&from_date={today_iso}&to_date={today_iso}",
        headers=sub_hdr,
    )
    assert filt_res.status_code == 200
    assert filt_res.json()["total"] == 1
    assert filt_res.json()["items"][0]["metadata"]["new_role"] == "Receptionist"

    # Disjoint UTC date window must exclude today's events
    tomorrow_iso = (today_utc + timedelta(days=1)).isoformat()
    empty_res = client.get(
        f"/api/v1/tenant/audit-events?action=staff_role_changed&from_date={tomorrow_iso}&to_date={tomorrow_iso}",
        headers=sub_hdr,
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["total"] == 0
