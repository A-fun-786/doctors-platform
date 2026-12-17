"""RBAC, /me & /staff flag persistence, and cross-tenant isolation tests for inventory."""

import uuid

from app.api.deps import has_inventory_access
from app.core.security import create_access_token, hash_password
from app.models.doctor import Doctor
from app.models.staff import StaffMember
from app.models.tenant import Tenant


def _create_clinic(db_session, *, email: str, slug: str, service_medicine_inventory: bool = False):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name=f"Dr. {slug}",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        is_active=True,
        email_verified=True,
        onboarding_completed=True,
    )
    db_session.add(doctor)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        slug=slug,
        clinic_name=f"Clinic {slug}",
        status="active",
        service_medicine_inventory=service_medicine_inventory,
    )
    db_session.add(tenant)
    db_session.commit()
    token = create_access_token(
        subject=str(doctor.id),
        token_version=doctor.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
    )
    return doctor, tenant, {"Authorization": f"Bearer {token}"}


def _staff_headers(staff: StaffMember, tenant: Tenant) -> dict[str, str]:
    token = create_access_token(
        subject=str(staff.id),
        token_version=staff.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(staff.doctor_id)},
    )
    return {"Authorization": f"Bearer {token}"}


def test_staff_can_manage_inventory_flag_persistence_and_me_surface(client, db_session):
    _owner, tenant, owner_headers = _create_clinic(
        db_session,
        email="rbac.owner@example.com",
        slug="rbac-clinic",
        service_medicine_inventory=False,  # Independent of public portal toggle
    )

    # Owner /me always has can_manage_inventory=True in tenant scope
    owner_me = client.get("/api/v1/auth/me", headers=owner_headers)
    assert owner_me.status_code == 200
    assert owner_me.json()["can_manage_inventory"] is True

    # Create staff with can_manage_inventory=True via /api/v1/staff
    create_res = client.post(
        "/api/v1/staff",
        json={
            "full_name": "Pharmacist Priya",
            "phone": "+91 98765 43210",
            "role": "Other",
            "department": "Pharmacy",
            "can_login": True,
            "can_manage_inventory": True,
        },
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    staff_data = create_res.json()
    assert staff_data["can_manage_inventory"] is True

    staff = db_session.query(StaffMember).filter(StaffMember.id == uuid.UUID(staff_data["id"])).first()
    staff_hdrs = _staff_headers(staff, tenant)

    # Staff /me reflects can_manage_inventory=True
    staff_me = client.get("/api/v1/auth/me", headers=staff_hdrs)
    assert staff_me.status_code == 200
    assert staff_me.json()["can_manage_inventory"] is True

    # Permitted staff can create items and view summary (even when service_medicine_inventory=False)
    create_item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Bandage",
            "category": "Procedure Supplies",
            "unit": "Roll",
            "is_expiry_controlled": False,
        },
        headers=staff_hdrs,
    )
    assert create_item.status_code == 201

    # Revoke inventory permission via PUT /api/v1/staff/{id}
    upd_res = client.put(
        f"/api/v1/staff/{staff.id}",
        json={"can_manage_inventory": False},
        headers=owner_headers,
    )
    assert upd_res.status_code == 200
    assert upd_res.json()["can_manage_inventory"] is False

    # Next request immediately reflects revoked permission
    staff_me_after = client.get("/api/v1/auth/me", headers=staff_hdrs)
    assert staff_me_after.status_code == 200
    assert staff_me_after.json()["can_manage_inventory"] is False

    assert client.get("/api/v1/inventory/summary", headers=staff_hdrs).status_code == 403
    assert client.get("/api/v1/inventory/items", headers=staff_hdrs).status_code == 403
    assert (
        client.post(
            "/api/v1/inventory/items",
            json={"name": "Blocked", "category": "General Supplies", "unit": "Piece"},
            headers=staff_hdrs,
        ).status_code
        == 403
    )


def test_owner_portal_inactive_disabled_and_must_change_password_blocks(client, db_session):
    owner, tenant, _owner_headers = _create_clinic(
        db_session,
        email="guard.owner@example.com",
        slug="guard-clinic",
    )

    # owner_portal token rejected with 403 on all inventory routes and /me returns False
    portal_token = create_access_token(
        subject=str(owner.id),
        token_version=owner.token_version,
        tenant_id=str(tenant.id),
        scope="owner_portal",
    )
    portal_hdrs = {"Authorization": f"Bearer {portal_token}"}
    assert client.get("/api/v1/auth/me", headers=portal_hdrs).json()["can_manage_inventory"] is False
    assert client.get("/api/v1/inventory/summary", headers=portal_hdrs).status_code == 403
    assert client.get("/api/v1/inventory/catalogue", headers=portal_hdrs).status_code == 403

    # Staff with must_change_password=True is blocked (403) until password is changed
    staff_pending_pw = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Pending Password Staff",
        username=f"pending.{uuid.uuid4().hex[:6]}@guard-clinic.gosmartclinic.com",
        role="Receptionist",
        department="Front Desk",
        can_login=True,
        can_manage_inventory=True,
        must_change_password=True,
        hashed_password=hash_password("TempPass@123"),
        status="active",
        token_version=1,
    )
    db_session.add(staff_pending_pw)
    db_session.commit()
    assert (
        client.get("/api/v1/inventory/items", headers=_staff_headers(staff_pending_pw, tenant)).status_code
        == 403
    )

    # Staff with can_manage_inventory=True but can_login=False cannot authenticate (401) and guard returns False
    staff_no_login = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="No Login Staff",
        username=f"nologin.{uuid.uuid4().hex[:6]}@guard-clinic.gosmartclinic.com",
        role="Nurse",
        department="Nursing",
        can_login=False,
        can_manage_inventory=True,
        status="active",
        token_version=1,
    )
    db_session.add(staff_no_login)
    db_session.commit()
    assert (
        client.get("/api/v1/inventory/items", headers=_staff_headers(staff_no_login, tenant)).status_code
        == 401
    )

    owner._is_staff = True
    owner._token_scope = "tenant"
    owner._current_staff = staff_no_login
    assert has_inventory_access(owner) is False

    # Inactive staff with can_manage_inventory=True and can_login=True also denied
    staff_no_login.can_login = True
    staff_no_login.status = "inactive"
    db_session.commit()
    assert has_inventory_access(owner) is False
    assert (
        client.get("/api/v1/inventory/items", headers=_staff_headers(staff_no_login, tenant)).status_code
        == 401
    )


def test_cross_tenant_isolation_across_clinics(client, db_session):
    _doc_a, _ten_a, hdrs_a = _create_clinic(
        db_session, email="clinic.a@example.com", slug="clinic-a"
    )
    _doc_b, _ten_b, hdrs_b = _create_clinic(
        db_session, email="clinic.b@example.com", slug="clinic-b"
    )

    item_a = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Clinic A Secret Medicine",
            "category": "Medicines",
            "unit": "Strip",
            "sku": "SHARED-SKU-01",
            "is_expiry_controlled": False,
        },
        headers=hdrs_a,
    ).json()

    rcv_a = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_a["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "12",
            "purchase_price_paise": 5000,
        },
        headers=hdrs_a,
    )
    assert rcv_a.status_code == 201
    batch_a_id = rcv_a.json()["batch"]["id"]

    # Clinic B can create an item with the same SKU independently
    item_b = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Clinic B Own Medicine",
            "category": "Medicines",
            "unit": "Strip",
            "sku": "SHARED-SKU-01",
            "is_expiry_controlled": False,
        },
        headers=hdrs_b,
    )
    assert item_b.status_code == 201

    # Clinic B cannot read, update, delete, receive, adjust, or list batches/txs for Clinic A's item/batch
    assert client.get(f"/api/v1/inventory/items/{item_a['id']}", headers=hdrs_b).status_code == 404
    assert (
        client.patch(
            f"/api/v1/inventory/items/{item_a['id']}",
            json={"name": "Hijacked"},
            headers=hdrs_b,
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/inventory/items/{item_a['id']}", headers=hdrs_b).status_code == 404
    assert client.get(f"/api/v1/inventory/items/{item_a['id']}/batches", headers=hdrs_b).status_code == 404
    assert (
        client.get(f"/api/v1/inventory/items/{item_a['id']}/transactions", headers=hdrs_b).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item_a["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "5",
                "purchase_price_paise": 1000,
            },
            headers=hdrs_b,
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item_a["id"],
                "batch_id": batch_a_id,
                "transaction_type": "STOCK_ADJUSTMENT",
                "quantity_delta": "-1",
                "reason": "Cross-tenant probe",
            },
            headers=hdrs_b,
        ).status_code
        == 404
    )

    # Clinic B's item_id with Clinic A's batch_id also returns 404
    assert (
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item_b.json()["id"],
                "batch_id": batch_a_id,
                "transaction_type": "STOCK_ADJUSTMENT",
                "quantity_delta": "-1",
                "reason": "Mixed ID probe",
            },
            headers=hdrs_b,
        ).status_code
        == 404
    )

    # Clinic B summary & transactions only show Clinic B (0 stock, 0 transactions)
    sum_b = client.get("/api/v1/inventory/summary", headers=hdrs_b).json()
    assert sum_b["total_items"] == 1
    assert float(sum_b["total_available_stock"]) == 0.0
    assert client.get("/api/v1/inventory/transactions", headers=hdrs_b).json()["total"] == 0
