"""RBAC, /me & /staff flag persistence, and cross-tenant isolation tests for inventory."""

from types import SimpleNamespace
import uuid

from fastapi import HTTPException
import pytest

from app.api.deps import (
    has_inventory_access,
    has_inventory_dispatch_access,
    is_clinic_owner,
    require_inventory_dispatcher,
    require_inventory_owner,
)
from app.core.security import create_access_token, hash_password
from app.models.doctor import Doctor
from app.models.inventory import InventoryBatch, InventoryItem, InventoryTransaction
from app.models.staff import StaffMember, is_doctor_role, is_pharmacist_role
from app.models.tenant import Tenant
from app.services.inventory_service import _resolve_actor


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

    # Permitted staff can view summary & items (even when service_medicine_inventory=False),
    # but owner-only mutations (POST /items) return 403 Forbidden.
    assert client.get("/api/v1/inventory/summary", headers=staff_hdrs).status_code == 200
    assert client.get("/api/v1/inventory/items", headers=staff_hdrs).status_code == 200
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
    assert create_item.status_code == 403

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


def _create_staff_member(
    db_session,
    *,
    owner: Doctor,
    tenant: Tenant,
    role: str,
    full_name: str,
    can_manage_inventory: bool = True,
    can_login: bool = True,
    status: str = "active",
    must_change_password: bool = False,
) -> StaffMember:
    staff = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name=full_name,
        username=f"staff.{uuid.uuid4().hex[:8]}@{tenant.slug}.gosmartclinic.com",
        role=role,
        department="Pharmacy" if is_pharmacist_role(role) else "Front Desk",
        can_login=can_login,
        can_manage_inventory=can_manage_inventory,
        must_change_password=must_change_password,
        hashed_password=hash_password("StrongPass@123"),
        status=status,
        token_version=1,
    )
    db_session.add(staff)
    db_session.commit()
    return staff


def _make_principal(
    *,
    is_staff: bool,
    token_scope: str = "tenant",
    role: str | None = None,
    can_manage_inventory: bool = True,
    can_login: bool = True,
    status_value: str = "active",
):
    principal = SimpleNamespace(
        id=uuid.uuid4(),
        full_name="Clinic Principal",
        _is_staff=is_staff,
        _token_scope=token_scope,
    )
    if is_staff:
        principal._current_staff = SimpleNamespace(
            id=uuid.uuid4(),
            full_name="Staff Principal",
            role=role,
            can_manage_inventory=can_manage_inventory,
            can_login=can_login,
            status=status_value,
        )
    else:
        principal._current_staff = None
    return principal


def test_pharmacist_role_classification_and_doctor_separation():
    """TC-2.1: Pharmacist role classifier matches pharmacist variants and stays disjoint from doctor roles."""
    pharmacist_variants = [
        "Pharmacist",
        "Senior Pharmacist",
        "pharmacist",
        "  Chief Pharmacist  ",
    ]
    non_pharmacist_inputs = [
        "Receptionist",
        "Nurse",
        "Lab Technician",
        "Doctor",
        "",
        "   ",
        None,
    ]

    for role in pharmacist_variants:
        assert is_pharmacist_role(role) is True
        assert is_doctor_role(role) is False
        member = StaffMember(role=role)
        assert member.is_pharmacist is True
        assert member.is_doctor is False

    for role in non_pharmacist_inputs:
        assert is_pharmacist_role(role) is False
        member = StaffMember(role=role or "")
        assert member.is_pharmacist is False


def test_inventory_owner_and_dispatcher_guards():
    """TC-2.2: Owner, dispatcher, and fail-closed dependency guards enforce strict RBAC."""
    owner = _make_principal(is_staff=False, token_scope="tenant")
    assert is_clinic_owner(owner) is True
    assert has_inventory_dispatch_access(owner) is True
    assert require_inventory_owner(owner) is owner
    assert require_inventory_dispatcher(owner) is owner

    for role in ("Pharmacist", "Senior Pharmacist"):
        pharm = _make_principal(is_staff=True, token_scope="tenant", role=role)
        assert is_clinic_owner(pharm) is False
        assert has_inventory_dispatch_access(pharm) is True
        assert require_inventory_dispatcher(pharm) is pharm
        with pytest.raises(HTTPException) as exc:
            require_inventory_owner(pharm)
        assert exc.value.status_code == 403

    for role in ("Receptionist", "Nurse", "Doctor"):
        non_pharm = _make_principal(is_staff=True, token_scope="tenant", role=role)
        assert is_clinic_owner(non_pharm) is False
        assert has_inventory_dispatch_access(non_pharm) is False
        for guard in (require_inventory_owner, require_inventory_dispatcher):
            with pytest.raises(HTTPException) as exc:
                guard(non_pharm)
            assert exc.value.status_code == 403

    fail_closed_pharmacists = [
        _make_principal(
            is_staff=True, token_scope="tenant", role="Pharmacist", can_manage_inventory=False
        ),
        _make_principal(
            is_staff=True, token_scope="tenant", role="Pharmacist", can_login=False
        ),
        _make_principal(
            is_staff=True, token_scope="tenant", role="Pharmacist", status_value="inactive"
        ),
        _make_principal(
            is_staff=True, token_scope="tenant", role="Pharmacist", status_value="on_leave"
        ),
    ]
    for blocked in fail_closed_pharmacists:
        assert has_inventory_dispatch_access(blocked) is False
        for guard in (require_inventory_owner, require_inventory_dispatcher):
            with pytest.raises(HTTPException) as exc:
                guard(blocked)
            assert exc.value.status_code == 403

    portal_owner = _make_principal(is_staff=False, token_scope="owner_portal")
    portal_staff = _make_principal(is_staff=True, token_scope="owner_portal", role="Pharmacist")
    for portal_principal in (portal_owner, portal_staff):
        assert has_inventory_dispatch_access(portal_principal) is False
        for guard in (require_inventory_owner, require_inventory_dispatcher):
            with pytest.raises(HTTPException) as exc:
                guard(portal_principal)
            assert exc.value.status_code == 403


def test_resolve_actor_and_performed_by_role_persistence(client, db_session):
    """TC-2.3: _resolve_actor returns 4-tuple roles and stock mutations persist performed_by_role."""
    owner, _tenant, owner_headers = _create_clinic(
        db_session, email="actor.owner@example.com", slug="actor-clinic"
    )
    assert _resolve_actor(owner) == (
        "doctor",
        owner.id,
        (owner.full_name or "Clinic Admin")[:120],
        "Clinic Admin",
    )

    for raw_role, expected_role in (
        ("Pharmacist", "Pharmacist"),
        ("  Pharmacist  ", "Pharmacist"),
        ("A" * 60, "A" * 50),
        ("", "Staff"),
        ("   ", "Staff"),
        ("\t\n", "Staff"),
    ):
        staff_id = uuid.uuid4()
        principal = SimpleNamespace(
            id=owner.id,
            _is_staff=True,
            _current_staff=SimpleNamespace(
                id=staff_id,
                full_name="Staff Actor",
                role=raw_role,
            ),
        )
        assert _resolve_actor(principal) == ("staff", staff_id, "Staff Actor", expected_role)

    create_res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Amoxicillin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    item_id = create_res.json()["id"]

    patch_res = client.patch(
        f"/api/v1/inventory/items/{item_id}",
        json={"min_stock_threshold": "5"},
        headers=owner_headers,
    )
    assert patch_res.status_code == 200

    receive_res = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_id,
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "20",
            "purchase_price_paise": 1200,
        },
        headers=owner_headers,
    )
    assert receive_res.status_code == 201
    receive_tx_id = uuid.UUID(receive_res.json()["transaction"]["id"])
    batch_id = receive_res.json()["batch"]["id"]

    adjust_res = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item_id,
            "batch_id": batch_id,
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "-2",
            "reason": "Count verification",
        },
        headers=owner_headers,
    )
    assert adjust_res.status_code == 200
    adjust_tx_id = uuid.UUID(adjust_res.json()["transaction"]["id"])

    receive_tx = db_session.query(InventoryTransaction).filter(InventoryTransaction.id == receive_tx_id).one()
    adjust_tx = db_session.query(InventoryTransaction).filter(InventoryTransaction.id == adjust_tx_id).one()
    assert receive_tx.performed_by_role == "Clinic Admin"
    assert adjust_tx.performed_by_role == "Clinic Admin"


def test_clinic_owner_full_inventory_read_and_mutation_access(client, db_session):
    """TC-2.4: Clinic Owner retains full read, create/update/delete, receive, and adjust access."""
    _owner, _tenant, owner_headers = _create_clinic(
        db_session, email="owner.full@example.com", slug="owner-full-clinic"
    )

    create_res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Paracetamol 650mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    )
    assert create_res.status_code == 201
    item_id = create_res.json()["id"]

    unused_res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Disposable Gloves",
            "category": "Procedure Supplies",
            "unit": "Pair",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    )
    assert unused_res.status_code == 201
    unused_id = unused_res.json()["id"]

    assert client.get("/api/v1/inventory/items", headers=owner_headers).status_code == 200
    assert client.get(f"/api/v1/inventory/items/{item_id}", headers=owner_headers).status_code == 200
    assert (
        client.patch(
            f"/api/v1/inventory/items/{item_id}",
            json={"description": "Updated by owner"},
            headers=owner_headers,
        ).status_code
        == 200
    )

    receive_res = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_id,
            "transaction_type": "OPENING_STOCK",
            "quantity": "30",
            "purchase_price_paise": 2500,
        },
        headers=owner_headers,
    )
    assert receive_res.status_code == 201
    batch_id = receive_res.json()["batch"]["id"]

    adjust_res = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item_id,
            "batch_id": batch_id,
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "-3",
            "reason": "Sample audit",
        },
        headers=owner_headers,
    )
    assert adjust_res.status_code == 200

    assert client.get(f"/api/v1/inventory/items/{item_id}/batches", headers=owner_headers).status_code == 200
    assert (
        client.get(f"/api/v1/inventory/items/{item_id}/transactions", headers=owner_headers).status_code
        == 200
    )
    assert client.get("/api/v1/inventory/transactions", headers=owner_headers).status_code == 200
    assert client.get("/api/v1/inventory/summary", headers=owner_headers).status_code == 200
    assert client.get("/api/v1/inventory/catalogue", headers=owner_headers).status_code == 200
    assert client.delete(f"/api/v1/inventory/items/{unused_id}", headers=owner_headers).status_code == 204


def test_permitted_pharmacist_and_non_pharmacist_staff_read_only_on_owner_routes(client, db_session):
    """TC-2.5 & TC-2.6: Permitted Pharmacist, Receptionist, and Nurse retain GETs and receive 403 on owner mutations."""
    owner, tenant, owner_headers = _create_clinic(
        db_session, email="staff.ro@example.com", slug="staff-ro-clinic"
    )

    seeded_item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Azithromycin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    ).json()
    item_id = seeded_item["id"]

    seeded_receive = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_id,
            "transaction_type": "OPENING_STOCK",
            "quantity": "15",
            "purchase_price_paise": 4500,
        },
        headers=owner_headers,
    ).json()
    batch_id = seeded_receive["batch"]["id"]

    unused_item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cotton Swabs",
            "category": "General Supplies",
            "unit": "Pack",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    ).json()
    unused_id = unused_item["id"]

    roles = [
        ("Pharmacist", "Priya Pharmacist"),
        ("Receptionist", "Rhea Receptionist"),
        ("Nurse", "Neha Nurse"),
    ]
    for role, name in roles:
        staff = _create_staff_member(
            db_session,
            owner=owner,
            tenant=tenant,
            role=role,
            full_name=name,
            can_manage_inventory=True,
        )
        hdrs = _staff_headers(staff, tenant)

        for read_path in (
            "/api/v1/inventory/summary",
            "/api/v1/inventory/catalogue",
            "/api/v1/inventory/items",
            f"/api/v1/inventory/items/{item_id}",
            f"/api/v1/inventory/items/{item_id}/batches",
            f"/api/v1/inventory/items/{item_id}/transactions",
            "/api/v1/inventory/transactions",
        ):
            assert client.get(read_path, headers=hdrs).status_code == 200

        item_count_before = db_session.query(InventoryItem).count()
        batch_count_before = db_session.query(InventoryBatch).count()
        tx_count_before = db_session.query(InventoryTransaction).count()

        assert (
            client.post(
                "/api/v1/inventory/items",
                json={"name": f"Blocked {role}", "category": "Medicines", "unit": "Strip"},
                headers=hdrs,
            ).status_code
            == 403
        )
        assert (
            client.patch(
                f"/api/v1/inventory/items/{item_id}",
                json={"name": "Mutated Name"},
                headers=hdrs,
            ).status_code
            == 403
        )
        assert client.delete(f"/api/v1/inventory/items/{unused_id}", headers=hdrs).status_code == 403
        assert (
            client.post(
                "/api/v1/inventory/stock/receive",
                json={
                    "item_id": item_id,
                    "transaction_type": "STOCK_RECEIVED",
                    "quantity": "10",
                    "purchase_price_paise": 1000,
                },
                headers=hdrs,
            ).status_code
            == 403
        )
        assert (
            client.post(
                "/api/v1/inventory/stock/adjust",
                json={
                    "item_id": item_id,
                    "batch_id": batch_id,
                    "transaction_type": "STOCK_ADJUSTMENT",
                    "quantity_delta": "-1",
                    "reason": "Blocked staff adjust",
                },
                headers=hdrs,
            ).status_code
            == 403
        )

        assert db_session.query(InventoryItem).count() == item_count_before
        assert db_session.query(InventoryBatch).count() == batch_count_before
        assert db_session.query(InventoryTransaction).count() == tx_count_before
        unchanged = db_session.query(InventoryItem).filter(InventoryItem.id == uuid.UUID(item_id)).one()
        assert unchanged.name == "Azithromycin 500mg"


def test_fail_closed_pharmacist_and_owner_portal_inventory_guards(client, db_session):
    """TC-2.7: owner_portal scope, revoked flag, pending password change, disabled login, and inactive status fail closed."""
    owner, tenant, owner_headers = _create_clinic(
        db_session, email="failclosed.owner@example.com", slug="failclosed-clinic"
    )
    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Metformin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    ).json()
    item_id = item["id"]
    batch_id = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_id,
            "transaction_type": "OPENING_STOCK",
            "quantity": "10",
            "purchase_price_paise": 1500,
        },
        headers=owner_headers,
    ).json()["batch"]["id"]

    def _assert_endpoints_status(hdrs: dict[str, str], expected_status: int):
        assert client.get("/api/v1/inventory/summary", headers=hdrs).status_code == expected_status
        assert client.get("/api/v1/inventory/items", headers=hdrs).status_code == expected_status
        assert (
            client.post(
                "/api/v1/inventory/items",
                json={"name": "Probe", "category": "Medicines", "unit": "Strip"},
                headers=hdrs,
            ).status_code
            == expected_status
        )
        assert (
            client.post(
                "/api/v1/inventory/stock/receive",
                json={
                    "item_id": item_id,
                    "transaction_type": "STOCK_RECEIVED",
                    "quantity": "2",
                    "purchase_price_paise": 500,
                },
                headers=hdrs,
            ).status_code
            == expected_status
        )
        assert (
            client.post(
                "/api/v1/inventory/stock/adjust",
                json={
                    "item_id": item_id,
                    "batch_id": batch_id,
                    "transaction_type": "STOCK_ADJUSTMENT",
                    "quantity_delta": "-1",
                    "reason": "Probe",
                },
                headers=hdrs,
            ).status_code
            == expected_status
        )

    # (a) Owner owner_portal token -> 403 on all inventory routes, /me reports False
    portal_token = create_access_token(
        subject=str(owner.id),
        token_version=owner.token_version,
        tenant_id=str(tenant.id),
        scope="owner_portal",
    )
    portal_hdrs = {"Authorization": f"Bearer {portal_token}"}
    assert client.get("/api/v1/auth/me", headers=portal_hdrs).json()["can_manage_inventory"] is False
    _assert_endpoints_status(portal_hdrs, 403)

    # (b) Pharmacist whose can_manage_inventory is toggled True -> False via PUT /api/v1/staff/{id}
    pharm = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Revoked Pharmacist",
        can_manage_inventory=True,
    )
    pharm_hdrs = _staff_headers(pharm, tenant)
    assert client.get("/api/v1/inventory/summary", headers=pharm_hdrs).status_code == 200
    revoke_res = client.put(
        f"/api/v1/staff/{pharm.id}",
        json={"can_manage_inventory": False},
        headers=owner_headers,
    )
    assert revoke_res.status_code == 200
    me_after_revoke = client.get("/api/v1/auth/me", headers=pharm_hdrs)
    assert me_after_revoke.status_code == 200
    assert me_after_revoke.json()["can_manage_inventory"] is False
    _assert_endpoints_status(pharm_hdrs, 403)

    # (c) Pharmacist with can_manage_inventory=True and must_change_password=True -> 403
    pharm_pw = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Pending Pw Pharmacist",
        can_manage_inventory=True,
        must_change_password=True,
    )
    _assert_endpoints_status(_staff_headers(pharm_pw, tenant), 403)

    # (d1) Pharmacist with can_manage_inventory=True and can_login=False -> 401
    pharm_no_login = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Disabled Login Pharmacist",
        can_manage_inventory=True,
        can_login=False,
    )
    _assert_endpoints_status(_staff_headers(pharm_no_login, tenant), 401)

    # (d2) Pharmacist with can_manage_inventory=True and status="inactive" -> 401
    pharm_inactive = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Inactive Pharmacist",
        can_manage_inventory=True,
        can_login=True,
        status="inactive",
    )
    _assert_endpoints_status(_staff_headers(pharm_inactive, tenant), 401)


def test_dispatch_and_reversal_rbac_boundaries(client, db_session):
    """TC-3.10: Owner & permitted Pharmacists can dispatch/reverse; non-pharmacists/portal/revoked get 403; disabled get 401."""
    owner, tenant, owner_headers = _create_clinic(
        db_session,
        email="disp.rbac.owner@example.com",
        slug="disp-rbac-clinic",
    )
    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "RBAC Dispatch Tab",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=owner_headers,
    ).json()
    recv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "30",
            "purchase_price_paise": 1000,
        },
        headers=owner_headers,
    ).json()
    batch_id = uuid.UUID(recv["batch"]["id"])

    # (a) Clinic Owner succeeds on dispatch & reverse
    owner_disp = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "3"}]},
        headers=owner_headers,
    )
    assert owner_disp.status_code == 201
    assert owner_disp.json()["transactions"][0]["performed_by_role"] == "Clinic Admin"
    owner_tx_id = owner_disp.json()["transactions"][0]["id"]
    owner_rev = client.post(
        f"/api/v1/inventory/transactions/{owner_tx_id}/reverse",
        json={"return_quantity": "1", "reason": "Owner correction"},
        headers=owner_headers,
    )
    assert owner_rev.status_code == 200
    assert owner_rev.json()["reversal_transaction"]["performed_by_role"] == "Clinic Admin"

    # (b) Active permitted Pharmacist & Senior Pharmacist succeed with matching performed_by_role
    active_tx_id = owner_tx_id
    for role in ("Pharmacist", "Senior Pharmacist"):
        pharm = _create_staff_member(
            db_session,
            owner=owner,
            tenant=tenant,
            role=role,
            full_name=f"Staff {role}",
            can_manage_inventory=True,
        )
        hdrs = _staff_headers(pharm, tenant)
        d_res = client.post(
            "/api/v1/inventory/dispatch",
            json={"items": [{"item_id": item["id"], "quantity": "4"}]},
            headers=hdrs,
        )
        assert d_res.status_code == 201
        assert d_res.json()["transactions"][0]["performed_by_role"] == role
        active_tx_id = d_res.json()["transactions"][0]["id"]

        rv_res = client.post(
            f"/api/v1/inventory/transactions/{active_tx_id}/reverse",
            json={"return_quantity": "1", "reason": f"{role} correction"},
            headers=hdrs,
        )
        assert rv_res.status_code == 200
        assert rv_res.json()["reversal_transaction"]["performed_by_role"] == role

    remaining_before_rejects = db_session.query(InventoryBatch).filter(InventoryBatch.id == batch_id).one().remaining_quantity
    tx_count_before_rejects = db_session.query(InventoryTransaction).filter(InventoryTransaction.tenant_id == tenant.id).count()

    def _assert_rejected(hdrs, expected_status: int):
        d = client.post(
            "/api/v1/inventory/dispatch",
            json={"items": [{"item_id": item["id"], "quantity": "2"}]},
            headers=hdrs,
        )
        assert d.status_code == expected_status
        rv = client.post(
            f"/api/v1/inventory/transactions/{active_tx_id}/reverse",
            json={"return_quantity": "1", "reason": "Blocked"},
            headers=hdrs,
        )
        assert rv.status_code == expected_status

    # (c) Permitted Receptionist / Nurse / Doctor -> 403
    for role in ("Receptionist", "Nurse", "Doctor"):
        non_pharm = _create_staff_member(
            db_session,
            owner=owner,
            tenant=tenant,
            role=role,
            full_name=f"Staff {role}",
            can_manage_inventory=True,
        )
        _assert_rejected(_staff_headers(non_pharm, tenant), 403)

    # (d) Pharmacist with can_manage_inventory=False or must_change_password=True -> 403
    pharm_no_perm = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Unpermitted Pharm",
        can_manage_inventory=False,
    )
    _assert_rejected(_staff_headers(pharm_no_perm, tenant), 403)

    pharm_pw = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Pending Pw Pharm",
        can_manage_inventory=True,
        must_change_password=True,
    )
    _assert_rejected(_staff_headers(pharm_pw, tenant), 403)

    # (e) Owner with scope="owner_portal" -> 403; Pharmacist with scope="owner_portal" -> 401 (staff tokens require tenant scope)
    owner_portal_token = create_access_token(
        subject=str(owner.id),
        token_version=owner.token_version,
        tenant_id=str(tenant.id),
        scope="owner_portal",
    )
    _assert_rejected({"Authorization": f"Bearer {owner_portal_token}"}, 403)

    pharm_ok = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Portal Pharm",
        can_manage_inventory=True,
    )
    pharm_portal_token = create_access_token(
        subject=str(pharm_ok.id),
        token_version=pharm_ok.token_version,
        tenant_id=str(tenant.id),
        scope="owner_portal",
        claims={"user_type": "staff", "doctor_id": str(owner.id)},
    )
    _assert_rejected({"Authorization": f"Bearer {pharm_portal_token}"}, 401)

    # (f) Pharmacist with can_login=False or status="inactive" -> 401
    pharm_disabled = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Disabled Pharm",
        can_manage_inventory=True,
        can_login=False,
    )
    _assert_rejected(_staff_headers(pharm_disabled, tenant), 401)

    pharm_inactive = _create_staff_member(
        db_session,
        owner=owner,
        tenant=tenant,
        role="Pharmacist",
        full_name="Inactive Pharm",
        can_manage_inventory=True,
        status="inactive",
    )
    _assert_rejected(_staff_headers(pharm_inactive, tenant), 401)

    # Zero stock or ledger mutations from rejected calls
    db_session.expire_all()
    assert db_session.query(InventoryBatch).filter(InventoryBatch.id == batch_id).one().remaining_quantity == remaining_before_rejects
    assert db_session.query(InventoryTransaction).filter(InventoryTransaction.tenant_id == tenant.id).count() == tx_count_before_rejects


def test_cross_tenant_isolation_on_dispatch_reversal_and_history(client, db_session):
    """TC-3.11: Clinic B owner & pharmacist cannot dispatch, reverse, or query Clinic A inventory."""
    doc_a, _ten_a, hdrs_a = _create_clinic(
        db_session, email="iso.a@example.com", slug="iso-clinic-a"
    )
    doc_b, ten_b, hdrs_b = _create_clinic(
        db_session, email="iso.b@example.com", slug="iso-clinic-b"
    )
    pharm_b = _create_staff_member(
        db_session,
        owner=doc_b,
        tenant=ten_b,
        role="Pharmacist",
        full_name="Clinic B Pharm",
        can_manage_inventory=True,
    )
    pharm_b_hdrs = _staff_headers(pharm_b, ten_b)

    item_a = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Clinic A Item",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=hdrs_a,
    ).json()
    client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_a["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "10",
            "purchase_price_paise": 1000,
        },
        headers=hdrs_a,
    )
    disp_a = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item_a["id"], "quantity": "4"}]},
        headers=hdrs_a,
    ).json()
    tx_a_id = disp_a["transactions"][0]["id"]
    group_a_id = disp_a["dispatch_group_id"]

    item_b = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Clinic B Item",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=hdrs_b,
    ).json()
    client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_b["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "8",
            "purchase_price_paise": 1000,
        },
        headers=hdrs_b,
    )

    for caller_hdrs in (hdrs_b, pharm_b_hdrs):
        # Dispatch with Clinic A's item alone -> 404
        assert (
            client.post(
                "/api/v1/inventory/dispatch",
                json={"items": [{"item_id": item_a["id"], "quantity": "1"}]},
                headers=caller_hdrs,
            ).status_code
            == 404
        )
        # Dispatch pairing Clinic B's item + Clinic A's item -> 404, leaving Clinic B's stock untouched
        assert (
            client.post(
                "/api/v1/inventory/dispatch",
                json={
                    "items": [
                        {"item_id": item_b["id"], "quantity": "2"},
                        {"item_id": item_a["id"], "quantity": "1"},
                    ]
                },
                headers=caller_hdrs,
            ).status_code
            == 404
        )
        # Reverse Clinic A's tx -> 404
        assert (
            client.post(
                f"/api/v1/inventory/transactions/{tx_a_id}/reverse",
                json={"reason": "Cross tenant probe"},
                headers=caller_hdrs,
            ).status_code
            == 404
        )
        # Item-scoped history for Clinic A's item -> 404
        assert (
            client.get(
                f"/api/v1/inventory/items/{item_a['id']}/transactions",
                headers=caller_hdrs,
            ).status_code
            == 404
        )
        # Global history filtered by Clinic A's dispatch_group_id or actor -> empty total=0
        grp_probe = client.get(
            "/api/v1/inventory/transactions",
            params={"dispatch_group_id": group_a_id},
            headers=caller_hdrs,
        )
        assert grp_probe.status_code == 200
        assert grp_probe.json()["total"] == 0

        actor_probe = client.get(
            "/api/v1/inventory/transactions",
            params={"performed_by_id": str(doc_a.id)},
            headers=caller_hdrs,
        )
        assert actor_probe.status_code == 200
        assert actor_probe.json()["total"] == 0

    item_b_detail = client.get(f"/api/v1/inventory/items/{item_b['id']}", headers=hdrs_b).json()
    assert float(item_b_detail["usable_quantity"]) == 8.0


def test_batch_metadata_patch_and_received_date_rbac_and_cross_tenant_isolation(
    client, db_session
):
    """TC-4.6: Owner-only RBAC and cross-tenant isolation on PATCH /batches/{batch_id} and received_date stock intake."""
    from app.models.audit_event import AuditEvent

    doc_a, ten_a, hdrs_a = _create_clinic(
        db_session, email="batch.rbac.a@example.com", slug="batch-rbac-a"
    )
    _doc_b, _ten_b, hdrs_b = _create_clinic(
        db_session, email="batch.rbac.b@example.com", slug="batch-rbac-b"
    )

    pharm_a = _create_staff_member(
        db_session,
        owner=doc_a,
        tenant=ten_a,
        role="Pharmacist",
        full_name="Batch Pharm A",
        can_manage_inventory=True,
    )
    recep_a = _create_staff_member(
        db_session,
        owner=doc_a,
        tenant=ten_a,
        role="Receptionist",
        full_name="Batch Recep A",
        can_manage_inventory=True,
    )
    disabled_a = _create_staff_member(
        db_session,
        owner=doc_a,
        tenant=ten_a,
        role="Pharmacist",
        full_name="Disabled Pharm A",
        can_manage_inventory=True,
        can_login=False,
    )
    inactive_a = _create_staff_member(
        db_session,
        owner=doc_a,
        tenant=ten_a,
        role="Pharmacist",
        full_name="Inactive Pharm A",
        can_manage_inventory=True,
        status="inactive",
    )

    owner_portal_token = create_access_token(
        subject=str(doc_a.id),
        token_version=doc_a.token_version,
        tenant_id=str(ten_a.id),
        scope="owner_portal",
    )
    owner_portal_hdrs = {"Authorization": f"Bearer {owner_portal_token}"}

    item_a = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Metformin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": False,
        },
        headers=hdrs_a,
    ).json()
    batch_a = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item_a["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "12",
            "purchase_price_paise": 600,
            "batch_number": "MET-1",
            "supplier": "AlphaSupply",
        },
        headers=hdrs_a,
    ).json()["batch"]

    for forbidden_hdrs in (
        _staff_headers(pharm_a, ten_a),
        _staff_headers(recep_a, ten_a),
        owner_portal_hdrs,
    ):
        r_patch = client.patch(
            f"/api/v1/inventory/batches/{batch_a['id']}",
            json={"supplier": "BlockedVendor"},
            headers=forbidden_hdrs,
        )
        assert r_patch.status_code == 403

        r_recv = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item_a["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "2",
                "purchase_price_paise": 600,
                "received_date": "2026-05-01",
            },
            headers=forbidden_hdrs,
        )
        assert r_recv.status_code == 403

    for unauth_staff in (disabled_a, inactive_a):
        unauth_hdrs = _staff_headers(unauth_staff, ten_a)
        assert (
            client.patch(
                f"/api/v1/inventory/batches/{batch_a['id']}",
                json={"supplier": "BlockedVendor"},
                headers=unauth_hdrs,
            ).status_code
            == 401
        )
        assert (
            client.post(
                "/api/v1/inventory/stock/receive",
                json={
                    "item_id": item_a["id"],
                    "transaction_type": "STOCK_RECEIVED",
                    "quantity": "2",
                    "purchase_price_paise": 600,
                    "received_date": "2026-05-01",
                },
                headers=unauth_hdrs,
            ).status_code
            == 401
        )

    # Cross-tenant clinic B owner receives 404 on Clinic A's batch
    r_cross = client.patch(
        f"/api/v1/inventory/batches/{batch_a['id']}",
        json={"supplier": "CrossClinic"},
        headers=hdrs_b,
    )
    assert r_cross.status_code == 404

    db_batch_a = db_session.get(InventoryBatch, uuid.UUID(batch_a["id"]))
    assert db_batch_a is not None
    assert db_batch_a.supplier == "AlphaSupply"
    assert db_batch_a.batch_number == "MET-1"
    assert db_batch_a.purchase_price_paise == 600
    assert float(db_batch_a.remaining_quantity) == 12.0
    assert (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == ten_a.id,
            AuditEvent.action == "INVENTORY_BATCH_UPDATED",
        )
        .count()
        == 0
    )
