
from datetime import date, timedelta
from app.core.config import get_settings
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.core.security import create_access_token


def test_doctor_profile_flow_and_public_sync(client, db_session, monkeypatch):
    # 1. Seed doctor and tenant
    target_date = date.today() + timedelta(days=7)
    if target_date.weekday() == 6:
        target_date += timedelta(days=1)
    future_date = target_date.isoformat()
    doctor = Doctor(
        email="dr.khan@example.com",
        full_name="Dr. Ahmed Khan",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.commit()
    db_session.refresh(doctor)

    tenant = Tenant(
        doctor_id=doctor.id,
        slug="dr-ahmed-khan",
        status="active",
        service_appointment=True,
        service_video_consultation=True,
        service_medicine_inventory=False,
        service_lab_reports=False,
    )
    db_session.add(tenant)

    from app.models.staff import StaffMember
    staff_doc = StaffMember(
        doctor_id=doctor.id,
        full_name="Dr. Ahmed Khan",
        phone="+91-9876543210",
        role="Doctor",
        speciality="Cardiologist",
        department="Clinical",
        status="active",
    )
    db_session.add(staff_doc)
    db_session.commit()
    db_session.refresh(staff_doc)

    token = create_access_token(str(doctor.id))
    headers = {"Authorization": f"Bearer {token}"}

    # 2. GET /doctor/profile
    res = client.get("/api/v1/doctor/profile", headers=headers)
    assert res.status_code == 200
    data = res.json()
    assert data["full_name"] == "Dr. Ahmed Khan"
    assert data["tenant_slug"] == "dr-ahmed-khan"
    assert data["onboarding_completed"] is False
    assert data["services"]["appointment"] is True
    assert data["services"]["medicine_inventory"] is False

    # 3. PUT /doctor/profile (Doctor onboarding / updating practice details)
    update_payload = {
        "full_name": "Dr. Ahmed Khan, MD",
        "clinic_name": "Apex Cardiology Clinic",
        "location": "400 Medical Center Blvd, Suite 300",
        "speciality": "Cardiologist",
        "bio": "Fellow of American College of Cardiology. Specialized in preventive heart care.",
        "phone": "+1 (555) 987-6543",
        "services": {
            "appointment": True,
            "video_consultation": True,
            "medicine_inventory": True,
            "lab_reports": True,
        },
        "onboarding_completed": True,
    }
    put_res = client.put("/api/v1/doctor/profile", headers=headers, json=update_payload)
    assert put_res.status_code == 200
    put_data = put_res.json()
    assert put_data["full_name"] == "Dr. Ahmed Khan, MD"
    assert put_data["clinic_name"] == "Apex Cardiology Clinic"
    assert put_data["speciality"] == "Cardiologist"
    assert put_data["onboarding_completed"] is True
    assert put_data["services"]["medicine_inventory"] is True
    assert put_data["services"]["lab_reports"] is True

    # 4. GET /public/tenants/{slug} (Patient visits webpage - experimental clinical stubs hidden by default)
    pub_res = client.get("/api/v1/public/tenants/dr-ahmed-khan")
    assert pub_res.status_code == 200
    pub_data = pub_res.json()
    assert pub_data["full_name"] == "Dr. Ahmed Khan, MD"
    assert pub_data["clinic_name"] == "Apex Cardiology Clinic"
    assert pub_data["location"] == "400 Medical Center Blvd, Suite 300"
    assert pub_data["speciality"] == "Cardiologist"
    assert pub_data["services"]["appointment"] is True
    assert pub_data["services"]["medicine_inventory"] is False
    assert pub_data["services"]["lab_reports"] is False

    # 5. Real Persisted Public Patient Appointment Booking
    apt_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/appointments",
        headers={"Idempotency-Key": "test-public-booking-key-1"},
        json={
            "patient_name": "John Doe",
            "patient_email": "john@example.com",
            "patient_phone": "+1 555-111-2222",
            "appointment_date": future_date,
            "appointment_time": "10:00 AM",
            "start_time": "10:00",
            "end_time": "10:30",
            "appointment_type": "in_clinic",
            "notes": "Routine cardiovascular screening",
        },
    )
    assert apt_res.status_code == 201
    apt_data = apt_res.json()
    assert apt_data["booking_id"].startswith("APT-")
    assert apt_data["status"] == "BOOKED"
    assert apt_data["staff_id"] == str(staff_doc.id)
    assert apt_data["staff_name"] == staff_doc.full_name
    persisted = db_session.query(Appointment).filter(Appointment.doctor_id == doctor.id).first()
    assert persisted is not None
    assert persisted.patient_name == "John Doe"

    # Duplicate slot booking without same idempotency key returns 409 Conflict
    dup_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/appointments",
        json={
            "patient_name": "Another Patient",
            "patient_email": "other@example.com",
            "patient_phone": "+1 555-333-4444",
            "appointment_date": future_date,
            "appointment_time": "10:00 AM",
            "appointment_type": "in_clinic",
        },
    )
    assert dup_res.status_code == 409

    # 6. Experimental clinical stubs return 501 Not Implemented by default in production posture
    med_disabled_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/medicine-orders",
        json={
            "patient_name": "John Doe",
            "patient_phone": "+1 555-111-2222",
            "delivery_address": "742 Evergreen Terrace, Springfield",
            "medicines": "Atorvastatin 20mg - 30 tablets",
        },
    )
    assert med_disabled_res.status_code == 501

    rep_disabled_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/reports",
        json={
            "patient_name": "John Doe",
            "patient_phone": "+1 555-111-2222",
            "report_type": "Blood Work & Pathology",
            "file_name": "lipid_panel_results.pdf",
            "notes": "Fasting lipid panel done yesterday",
        },
    )
    assert rep_disabled_res.status_code == 501

    # 7. When experimental flag is explicitly enabled, medicine orders & lab reports succeed
    monkeypatch.setattr(get_settings(), "ENABLE_EXPERIMENTAL_CLINICAL_SERVICES", True)
    med_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/medicine-orders",
        json={
            "patient_name": "John Doe",
            "patient_phone": "+1 555-111-2222",
            "delivery_address": "742 Evergreen Terrace, Springfield",
            "medicines": "Atorvastatin 20mg - 30 tablets",
        },
    )
    assert med_res.status_code == 201
    med_data = med_res.json()
    assert med_data["status"] == "received"
    assert med_data["order_id"].startswith("MED-")

    rep_res = client.post(
        "/api/v1/public/tenants/dr-ahmed-khan/reports",
        json={
            "patient_name": "John Doe",
            "patient_phone": "+1 555-111-2222",
            "report_type": "Blood Work & Pathology",
            "file_name": "lipid_panel_results.pdf",
            "notes": "Fasting lipid panel done yesterday",
        },
    )
    assert rep_res.status_code == 201
    rep_data = rep_res.json()
    assert rep_data["status"] == "received"
    assert rep_data["report_id"].startswith("REP-")


def test_public_practice_not_found(client, db_session):
    res = client.get("/api/v1/public/tenants/unknown-doctor-slug")
    assert res.status_code == 404
    assert "not found" in res.json()["detail"].lower()


def test_disabled_service_rejected(client, db_session):
    # Seed doctor with medicine_inventory disabled
    doctor = Doctor(email="dr.lee@example.com", full_name="Dr. Lee", auth_provider="email")
    db_session.add(doctor)
    db_session.commit()

    tenant = Tenant(
        doctor_id=doctor.id,
        slug="dr-lee",
        status="active",
        service_appointment=True,
        service_video_consultation=True,
        service_medicine_inventory=False,
    )
    db_session.add(tenant)
    db_session.commit()

    # Attempting to order medicines should fail with 400
    res = client.post(
        "/api/v1/public/tenants/dr-lee/medicine-orders",
        json={
            "patient_name": "Jane",
            "patient_phone": "555-012345",
            "delivery_address": "123 Main St",
            "medicines": "Painkiller 500mg",
        },
    )
    assert res.status_code == 400
    assert "not active" in res.json()["detail"].lower()


def _seed_clinic(
    db_session,
    *,
    email: str = "owner@clinic.test",
    slug: str = "clinic-test",
    tenant_status: str = "active",
    service_lab_reports: bool = False,
):
    doctor = Doctor(
        email=email,
        full_name="Dr. Clinic Owner",
        auth_provider="email",
        is_active=True,
    )
    db_session.add(doctor)
    db_session.commit()
    db_session.refresh(doctor)

    tenant = Tenant(
        doctor_id=doctor.id,
        slug=slug,
        status=tenant_status,
        clinic_name="Test Clinic",
        service_appointment=True,
        service_video_consultation=True,
        service_medicine_inventory=False,
        service_lab_reports=service_lab_reports,
    )
    db_session.add(tenant)
    db_session.commit()
    db_session.refresh(tenant)
    return doctor, tenant


def _staff_headers(db_session, doctor_id, *, role: str = "Receptionist", status: str = "active", username: str = "rec.user"):
    from app.models.staff import StaffMember

    staff = StaffMember(
        doctor_id=doctor_id,
        full_name=f"Staff {username}",
        phone="+91-9876543210",
        role=role,
        department="Clinical" if role == "Doctor" else "Front Desk",
        status=status,
        username=username,
        can_login=True,
        token_version=1,
        must_change_password=False,
    )
    db_session.add(staff)
    db_session.commit()
    db_session.refresh(staff)

    token = create_access_token(
        subject=str(staff.id),
        claims={
            "user_type": "staff",
            "doctor_id": str(doctor_id),
            "role": staff.role,
            "token_version": staff.token_version,
        },
    )
    return staff, {"Authorization": f"Bearer {token}"}


def test_profile_mutations_require_clinic_owner_and_auth(client, db_session):
    doctor, _ = _seed_clinic(db_session)
    _, staff_hdrs = _staff_headers(db_session, doctor.id, role="Receptionist", username="rec.ownercheck")

    # Unauthenticated requests must be rejected
    assert client.get("/api/v1/doctor/profile").status_code == 401
    assert client.put("/api/v1/doctor/profile", json={"full_name": "Anon"}).status_code == 401

    # Staff member cannot read or mutate owner's personal profile/avatar (403)
    get_res = client.get("/api/v1/doctor/profile", headers=staff_hdrs)
    assert get_res.status_code == 403

    put_res = client.put("/api/v1/doctor/profile", headers=staff_hdrs, json={"clinic_name": "Hijacked Clinic"})
    assert put_res.status_code == 403

    avatar_res = client.post(
        "/api/v1/doctor/avatar",
        headers=staff_hdrs,
        files={"file": ("avatar.png", b"\x89PNG\r\n\x1a\n", "image/png")},
    )
    assert avatar_res.status_code == 403


def test_profile_update_trims_whitespace_and_validates_avatar_mime(client, db_session):
    doctor, _ = _seed_clinic(db_session)
    owner_hdrs = {"Authorization": f"Bearer {create_access_token(str(doctor.id))}"}

    # Omitting onboarding_completed auto-completes onboarding and trims whitespace
    put_res = client.put(
        "/api/v1/doctor/profile",
        headers=owner_hdrs,
        json={
            "full_name": "  Dr. Trimmed Name  ",
            "clinic_name": "  Trimmed Clinic  ",
            "location": "  Mumbai, India  ",
        },
    )
    assert put_res.status_code == 200
    body = put_res.json()
    assert body["full_name"] == "Dr. Trimmed Name"
    assert body["clinic_name"] == "Trimmed Clinic"
    assert body["location"] == "Mumbai, India"
    assert body["onboarding_completed"] is True

    # Non-image file upload must be rejected with 400
    bad_upload = client.post(
        "/api/v1/doctor/avatar",
        headers=owner_hdrs,
        files={"file": ("malicious.txt", b"not an image", "text/plain")},
    )
    assert bad_upload.status_code == 400
    assert "image" in bad_upload.json()["detail"].lower()


def test_inactive_tenant_and_disabled_reports_rejected_on_public_routes(client, db_session):
    _seed_clinic(db_session, email="inactive@clinic.test", slug="inactive-clinic", tenant_status="suspended")
    _seed_clinic(db_session, email="nolab@clinic.test", slug="nolab-clinic", tenant_status="active", service_lab_reports=False)

    # Suspended/inactive tenant must return 404 across all public endpoints
    assert client.get("/api/v1/public/tenants/inactive-clinic").status_code == 404
    assert client.get("/api/v1/public/tenants/inactive-clinic/practitioners").status_code == 404
    assert client.post(
        "/api/v1/public/tenants/inactive-clinic/reports",
        json={"patient_name": "Alice", "patient_phone": "9876543210", "report_type": "CBC", "file_name": "cbc.pdf"},
    ).status_code == 404

    # Case-insensitive slug lookup works for active tenant
    assert client.get("/api/v1/public/tenants/NOLAB-CLINIC").status_code == 200

    # Disabled lab reports service returns 400
    rep_res = client.post(
        "/api/v1/public/tenants/nolab-clinic/reports",
        json={"patient_name": "Alice", "patient_phone": "9876543210", "report_type": "CBC", "file_name": "cbc.pdf"},
    )
    assert rep_res.status_code == 400
    assert "not active" in rep_res.json()["detail"].lower()


def test_public_practitioners_filters_non_doctors_and_inactive_staff(client, db_session):
    doctor, _ = _seed_clinic(db_session, email="prac@clinic.test", slug="prac-clinic")
    _staff_headers(db_session, doctor.id, role="Doctor", status="active", username="doc.active")
    _staff_headers(db_session, doctor.id, role="Doctor", status="on_leave", username="doc.leave")
    _staff_headers(db_session, doctor.id, role="Receptionist", status="active", username="rec.active")

    res = client.get("/api/v1/public/tenants/prac-clinic/practitioners")
    assert res.status_code == 200
    practitioners = res.json()
    names = [p["name"] for p in practitioners]

    assert "Dr. Clinic Owner" not in names
    assert "Staff doc.active" in names
    assert "Staff doc.leave" not in names
    assert "Staff rec.active" not in names

    # Ensure no sensitive fields are exposed in public response
    for p in practitioners:
        assert "email" not in p
        assert "phone" not in p
        assert "base_salary_paise" not in p


def test_public_booking_practitioner_selection_and_idempotency(client, db_session):
    """Verify Issue #99 multi-doctor guards, malformed staff_id 400, DB idempotency replay, and cancel-rebook."""
    future_date = date.today() + timedelta(days=7)
    if future_date.weekday() == 6:
        future_date = date.today() + timedelta(days=8)
    date_str = future_date.isoformat()

    doctor, _ = _seed_clinic(db_session, email="multi.public@clinic.test", slug="multi-public")
    owner_hdrs = {"Authorization": f"Bearer {create_access_token(str(doctor.id))}"}

    # 1. Zero active practitioners -> 400
    res_zero = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        json={
            "patient_name": "Zero Doc Patient",
            "patient_phone": "+1 555-000-0001",
            "appointment_date": date_str,
            "appointment_time": "10:00",
            "appointment_type": "in_clinic",
        },
    )
    assert res_zero.status_code == 400
    assert "no active clinical practitioners" in res_zero.json()["detail"].lower()

    # 2. Malformed staff_id -> 400
    res_bad_uuid = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        json={
            "staff_id": "not-a-uuid",
            "patient_name": "Bad UUID Patient",
            "patient_phone": "+1 555-000-0002",
            "appointment_date": date_str,
            "appointment_time": "10:00",
            "appointment_type": "in_clinic",
        },
    )
    assert res_bad_uuid.status_code == 400
    assert "invalid practitioner staff id" in res_bad_uuid.json()["detail"].lower()

    # 3. Multiple (>1) active practitioners without staff_id -> 400
    doc1, _ = _staff_headers(db_session, doctor.id, role="Doctor", status="active", username="doc.one")
    doc2, _ = _staff_headers(db_session, doctor.id, role="Doctor", status="active", username="doc.two")

    res_ambiguous = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        json={
            "patient_name": "Ambiguous Patient",
            "patient_phone": "+1 555-000-0003",
            "appointment_date": date_str,
            "appointment_time": "10:00",
            "appointment_type": "in_clinic",
        },
    )
    assert res_ambiguous.status_code == 400
    assert "multiple practitioners" in res_ambiguous.json()["detail"].lower()

    # 4. Booking with explicit staff_id + Idempotency-Key -> 201 and DB replay returns same appointment
    booking_payload = {
        "staff_id": str(doc1.id),
        "patient_name": "Idempotent Public Patient",
        "patient_phone": "+1 555-000-0004",
        "appointment_date": date_str,
        "appointment_time": "10:00",
        "appointment_type": "in_clinic",
    }
    res_first = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        headers={"Idempotency-Key": "public-idem-key-1"},
        json=booking_payload,
    )
    assert res_first.status_code == 201
    first_data = res_first.json()
    assert first_data["staff_id"] == str(doc1.id)
    assert first_data["staff_name"] == doc1.full_name

    res_replay = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        headers={"Idempotency-Key": "public-idem-key-1"},
        json=booking_payload,
    )
    assert res_replay.status_code == 201
    assert res_replay.json()["appointment_id"] == first_data["appointment_id"]
    assert db_session.query(Appointment).filter(Appointment.doctor_id == doctor.id).count() == 1

    # 5. Cancel appointment and re-book same slot with a fresh Idempotency-Key -> 201 new booking
    cancel_res = client.post(
        f"/api/v1/doctor/appointments/{first_data['appointment_id']}/cancel",
        headers=owner_hdrs,
    )
    assert cancel_res.status_code == 200

    res_rebook = client.post(
        "/api/v1/public/tenants/multi-public/appointments",
        headers={"Idempotency-Key": "public-idem-key-2"},
        json=booking_payload,
    )
    assert res_rebook.status_code == 201
    assert res_rebook.json()["appointment_id"] != first_data["appointment_id"]
    assert db_session.query(Appointment).filter(Appointment.doctor_id == doctor.id).count() == 2


def test_doctor_profile_credentials_lifecycle_validation_and_rbac(client, db_session):
    doctor, _ = _seed_clinic(db_session)
    owner_hdrs = {"Authorization": f"Bearer {create_access_token(str(doctor.id))}"}
    _, staff_doc_hdrs = _staff_headers(
        db_session, doctor.id, role="Doctor", username="dr.staffcheck"
    )

    # Initial credentials are None
    init_res = client.get("/api/v1/doctor/profile", headers=owner_hdrs)
    assert init_res.status_code == 200
    assert init_res.json()["qualification"] is None
    assert init_res.json()["registration_number"] is None

    # Set trimmed qualification and registration_number
    set_res = client.put(
        "/api/v1/doctor/profile",
        headers=owner_hdrs,
        json={
            "qualification": "  MBBS, MD (Medicine)  ",
            "registration_number": "  KMC-12345  ",
        },
    )
    assert set_res.status_code == 200
    assert set_res.json()["qualification"] == "MBBS, MD (Medicine)"
    assert set_res.json()["registration_number"] == "KMC-12345"

    # Omitting credentials preserves existing values
    omit_res = client.put(
        "/api/v1/doctor/profile",
        headers=owner_hdrs,
        json={"bio": "Updated clinical bio"},
    )
    assert omit_res.status_code == 200
    assert omit_res.json()["qualification"] == "MBBS, MD (Medicine)"
    assert omit_res.json()["registration_number"] == "KMC-12345"

    # GET /doctor/profile and GET /auth/me reflect credentials
    get_res = client.get("/api/v1/doctor/profile", headers=owner_hdrs)
    assert get_res.status_code == 200
    assert get_res.json()["qualification"] == "MBBS, MD (Medicine)"
    assert get_res.json()["registration_number"] == "KMC-12345"

    me_res = client.get("/api/v1/auth/me", headers=owner_hdrs)
    assert me_res.status_code == 200
    assert me_res.json()["qualification"] == "MBBS, MD (Medicine)"
    assert me_res.json()["registration_number"] == "KMC-12345"

    # Clear qualification via "" and registration_number via null
    clear_res = client.put(
        "/api/v1/doctor/profile",
        headers=owner_hdrs,
        json={"qualification": "   ", "registration_number": None},
    )
    assert clear_res.status_code == 200
    assert clear_res.json()["qualification"] is None
    assert clear_res.json()["registration_number"] is None

    # Boundary lengths succeed (120 / 80), oversized (>120 / >80) return 422
    max_res = client.put(
        "/api/v1/doctor/profile",
        headers=owner_hdrs,
        json={"qualification": "Q" * 120, "registration_number": "R" * 80},
    )
    assert max_res.status_code == 200
    assert len(max_res.json()["qualification"]) == 120
    assert len(max_res.json()["registration_number"]) == 80

    assert (
        client.put(
            "/api/v1/doctor/profile",
            headers=owner_hdrs,
            json={"qualification": "Q" * 121},
        ).status_code
        == 422
    )
    assert (
        client.put(
            "/api/v1/doctor/profile",
            headers=owner_hdrs,
            json={"registration_number": "R" * 81},
        ).status_code
        == 422
    )

    # Non-owner staff doctor cannot mutate owner profile (403)
    assert (
        client.put(
            "/api/v1/doctor/profile",
            headers=staff_doc_hdrs,
            json={"qualification": "Hijacked"},
        ).status_code
        == 403
    )
