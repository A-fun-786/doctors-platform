"""Comprehensive tests for Owner Insights KPIs, Clinic Suspension, Android APK redirect grace, and Email URLs (Phase 2 & Phase 3)."""
from datetime import date, datetime, time
import uuid

from app.core import time as clinic_time
from app.models.appointment import Appointment
from app.models.staff import StaffMember
from app.services.email_service import MemoryEmailBackend, email_service


def test_owner_insights_kpis_and_services_and_suspension(client, db_session, monkeypatch):
    fixed_now = datetime(2026, 12, 10, 10, 0)
    monkeypatch.setattr(clinic_time, "get_clinic_now", lambda now=None: now or fixed_now)

    reg = client.post(
        "/api/v1/auth/register",
        json={"email": "insights.owner@clinic.com", "password": "StrongPassword123!", "full_name": "Dr. Insights"},
    )
    assert reg.status_code == 201
    portal_tok = reg.json()["access_token"]
    doc_id = uuid.UUID(reg.json()["doctor"]["id"])
    tenant_id = uuid.UUID(reg.json()["tenant"]["id"])

    onb = client.post(
        "/api/v1/owner/onboarding",
        json={
            "clinic_name": "Insights Care",
            "location": "Bengaluru",
            "clinic_phone": "+91 98765 99999",
            "slug": "insights-care",
        },
        headers={"Authorization": f"Bearer {portal_tok}"},
    )
    assert onb.status_code == 200

    # Handoff to tenant to create staff & appointments
    h_code = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    ).json()["code"]
    tenant_tok = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": h_code},
        headers={"X-GSC-Tenant-Host": "insights-care.localhost:3000"},
    ).json()["access_token"]
    sub_hdr = {"Authorization": f"Bearer {tenant_tok}", "X-GSC-Tenant-Host": "insights-care.localhost:3000"}

    staff_doc = StaffMember(
        doctor_id=doc_id,
        tenant_id=tenant_id,
        full_name="Dr. Staff One",
        role="Doctor",
        status="active",
        can_login=True,
        username="staff.one@insights-care.localhost:3000",
    )
    staff_rec = StaffMember(
        doctor_id=doc_id,
        tenant_id=tenant_id,
        full_name="Rita Desk",
        role="Receptionist",
        status="active",
        can_login=True,
        username="rita.desk@insights-care.localhost:3000",
    )
    db_session.add_all([staff_doc, staff_rec])
    db_session.flush()

    # Seed appointments: 2 today (1 BOOKED, 1 COMPLETED), 1 at -3d (COMPLETED), 1 at -20d (CANCELLED)
    db_session.add_all([
        Appointment(
            doctor_id=doc_id,
            tenant_id=tenant_id,
            staff_id=staff_doc.id,
            patient_name="P1",
            date=date(2026, 12, 10),
            start_time=time(9, 0),
            end_time=time(9, 30),
            status="BOOKED",
        ),
        Appointment(
            doctor_id=doc_id,
            tenant_id=tenant_id,
            staff_id=staff_doc.id,
            patient_name="P2",
            date=date(2026, 12, 10),
            start_time=time(9, 30),
            end_time=time(10, 0),
            status="COMPLETED",
        ),
        Appointment(
            doctor_id=doc_id,
            tenant_id=tenant_id,
            staff_id=staff_doc.id,
            patient_name="P3",
            date=date(2026, 12, 7),
            start_time=time(10, 0),
            end_time=time(10, 30),
            status="COMPLETED",
        ),
        Appointment(
            doctor_id=doc_id,
            tenant_id=tenant_id,
            staff_id=staff_doc.id,
            patient_name="P4",
            date=date(2026, 11, 20),
            start_time=time(11, 0),
            end_time=time(11, 30),
            status="CANCELLED",
        ),
    ])
    db_session.commit()

    # Read /api/v1/owner/insights from apex
    ins_res = client.get("/api/v1/owner/insights", headers={"Authorization": f"Bearer {portal_tok}"})
    assert ins_res.status_code == 200
    ins = ins_res.json()
    assert ins["status"] == "active"
    assert ins["kpis"]["appointments_today"] == 2
    assert ins["kpis"]["appointments_7d"] == 3
    assert ins["kpis"]["appointments_30d"] == 3
    assert ins["kpis"]["booked_30d"] == 1
    assert ins["kpis"]["completed_30d"] == 2
    assert ins["kpis"]["cancelled_30d"] == 1
    assert ins["kpis"]["completion_rate_30d"] == 66.7
    assert ins["kpis"]["active_staff_count"] == 2
    assert ins["kpis"]["active_doctors_count"] == 1

    # Toggle services
    svc_res = client.patch(
        "/api/v1/owner/services",
        json={"service_video_consultation": False},
        headers={"Authorization": f"Bearer {portal_tok}"},
    )
    assert svc_res.status_code == 200
    assert svc_res.json()["service_video_consultation"] is False

    # Suspend clinic
    susp_res = client.post(
        "/api/v1/owner/status",
        json={"status": "suspended", "reason": "Billing hold"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    )
    assert susp_res.status_code == 200
    assert susp_res.json()["status"] == "suspended"

    # Operational tenant API returns 403 while suspended
    assert client.get("/api/v1/staff", headers=sub_hdr).status_code == 403

    # /auth/me still returns owner role + suspended status for owner redirect
    me_res = client.get("/api/v1/auth/me", headers=sub_hdr)
    assert me_res.status_code == 200
    assert me_res.json()["tenant"]["status"] == "suspended"

    # /public/tenant-branding still returns clinic name + phone + suspended status
    brand_res = client.get(
        "/api/v1/public/tenant-branding",
        headers={"X-GSC-Tenant-Host": "insights-care.localhost:3000"},
    )
    assert brand_res.status_code == 200
    assert brand_res.json()["status"] == "suspended"
    assert brand_res.json()["clinic_name"] == "Insights Care"
    assert brand_res.json()["clinic_phone"] == "+91 98765 99999"

    # Staff password reset & staff login blocked with "Service not available"
    rst_blocked = client.post(
        "/api/v1/auth/staff/reset-password",
        json={"username": "rita.desk@insights-care.localhost:3000", "code": "123456", "new_password": "StrongPassword123!"},
        headers={"X-GSC-Tenant-Host": "insights-care.localhost:3000"},
    )
    assert rst_blocked.status_code == 403
    assert "Service not available" in rst_blocked.json()["detail"]

    login_blocked = client.post(
        "/api/v1/auth/login",
        json={"email": "rita.desk@insights-care.localhost:3000", "password": "StrongPassword123!", "login_tab": "staff"},
        headers={"X-GSC-Tenant-Host": "insights-care.localhost:3000"},
    )
    assert login_blocked.status_code == 403
    assert "Service not available" in login_blocked.json()["detail"]

    # Reactivate clinic -> operational API restored
    react_res = client.post(
        "/api/v1/owner/status",
        json={"status": "active"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    )
    assert react_res.status_code == 200
    assert client.get("/api/v1/staff", headers=sub_hdr).status_code == 200


def test_android_apk_public_redirect_grace_and_web_proxy_slug_validation(client, db_session):
    reg = client.post(
        "/api/v1/auth/register",
        json={"email": "apk.owner@clinic.com", "password": "StrongPassword123!"},
    )
    portal_tok = reg.json()["access_token"]
    client.post(
        "/api/v1/owner/onboarding",
        json={"clinic_name": "Old APK Clinic", "location": "Mumbai", "clinic_phone": "+91 98765 77777", "slug": "old-apk"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    )
    h_code = client.post(
        "/api/v1/auth/handoff",
        json={"target_scope": "tenant"},
        headers={"Authorization": f"Bearer {portal_tok}"},
    ).json()["code"]
    t_tok = client.post(
        "/api/v1/auth/handoff/redeem",
        json={"code": h_code},
        headers={"X-GSC-Tenant-Host": "old-apk.localhost:3000"},
    ).json()["access_token"]

    # Rename old-apk -> new-apk
    assert client.patch(
        "/api/v1/tenant/slug",
        json={"slug": "new-apk"},
        headers={"Authorization": f"Bearer {t_tok}", "X-GSC-Tenant-Host": "old-apk.localhost:3000"},
    ).status_code == 200

    # Non-proxied Android APK calling /api/v1/public/tenants/old-apk still resolves via 90-day redirect
    apk_res = client.get("/api/v1/public/tenants/old-apk")
    assert apk_res.status_code == 200
    assert apk_res.json()["slug"] == "new-apk"

    # Web-proxied request with mismatched host slug rejected with 400
    bad_proxy = client.get(
        "/api/v1/public/tenants/old-apk",
        headers={"X-GSC-Tenant-Host": "new-apk.localhost:3000"},
    )
    assert bad_proxy.status_code == 400


def test_transactional_email_urls_split_apex_vs_subdomain():
    prev = email_service.backend
    mem = MemoryEmailBackend()
    email_service.set_backend(mem)
    try:
        email_service.send_verification_email(
            to_email="owner@clinic.com",
            doctor_name="Dr. Owner",
            otp="123456",
            token="tok-abc",
            tenant_slug="apollo",
        )
        assert "http://localhost:3000/verify-email" in mem.outbox[-1]["text"]

        email_service.send_appointment_confirmation_email(
            to_email="patient@example.com",
            patient_name="Asha",
            clinic_name="Apollo Clinic",
            doctor_name="Dr. Owner",
            appointment_date="2026-12-20",
            appointment_time="10:00 AM",
            tenant_slug="apollo",
        )
        assert "http://apollo.localhost:3000/" in mem.outbox[-1]["text"]
    finally:
        email_service.set_backend(prev)
