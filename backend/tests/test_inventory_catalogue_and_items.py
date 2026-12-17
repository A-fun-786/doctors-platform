"""Integration tests for global inventory catalogue search and clinic item CRUD."""

import uuid

from app.core.security import create_access_token, hash_password
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.services.inventory_seed import seed_global_catalogue


def _create_clinic_owner(db_session, *, email="inv.owner@example.com", slug="inv-clinic"):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name="Dr. Inventory Owner",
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
        clinic_name="Inventory Clinic",
        status="active",
        service_medicine_inventory=False,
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


def test_catalogue_search_synonyms_category_pagination_and_already_added(client, db_session):
    seed_res = seed_global_catalogue(db_session, commit=True)
    assert seed_res["total"] >= 180

    _doctor, _tenant, headers = _create_clinic_owner(db_session)

    # Search by common medicine / synonym / strength
    res = client.get(
        "/api/v1/inventory/catalogue",
        params={"q": "paracetamol 650", "category": "Medicines", "page": 1, "page_size": 10},
        headers=headers,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["total"] >= 1
    assert body["page"] == 1
    assert body["page_size"] == 10
    first_cat = body["items"][0]
    assert first_cat["already_added"] is False
    assert first_cat["existing_item_id"] is None

    # Synonym search (e.g. "PCM" or "bandage")
    syn_res = client.get(
        "/api/v1/inventory/catalogue",
        params={"q": "PCM"},
        headers=headers,
    )
    assert syn_res.status_code == 200
    assert syn_res.json()["total"] >= 1

    # Pagination check
    page1 = client.get(
        "/api/v1/inventory/catalogue",
        params={"page": 1, "page_size": 5},
        headers=headers,
    ).json()
    page2 = client.get(
        "/api/v1/inventory/catalogue",
        params={"page": 2, "page_size": 5},
        headers=headers,
    ).json()
    assert len(page1["items"]) == 5
    assert len(page2["items"]) == 5
    assert {i["id"] for i in page1["items"]}.isdisjoint({i["id"] for i in page2["items"]})

    # Add item linked to catalogue entry -> catalogue search reflects already_added=True
    create_res = client.post(
        "/api/v1/inventory/items",
        json={
            "catalogue_item_id": first_cat["id"],
            "name": first_cat["name"],
            "category": first_cat["category"],
            "unit": first_cat["default_unit"],
            "brand": first_cat["brand"],
            "generic_name": first_cat["generic_name"],
            "strength": first_cat["strength"],
            "formulation": first_cat["formulation"],
            "is_expiry_controlled": first_cat["is_expiry_controlled"],
            "min_stock_threshold": "10",
        },
        headers=headers,
    )
    assert create_res.status_code == 201
    created_id = create_res.json()["id"]

    res_after = client.get(
        "/api/v1/inventory/catalogue",
        params={"q": "paracetamol 650", "category": "Medicines"},
        headers=headers,
    )
    assert res_after.status_code == 200
    matched = [i for i in res_after.json()["items"] if i["id"] == first_cat["id"]][0]
    assert matched["already_added"] is True
    assert matched["existing_item_id"] == created_id


def test_create_item_at_zero_stock_and_validation_boundaries(client, db_session):
    doctor, tenant, headers = _create_clinic_owner(db_session)

    # Extra unknown field forbidden
    bad_extra = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Surgical Gloves",
            "category": "Medical Consumables",
            "unit": "Pair",
            "unknown_field": "nope",
        },
        headers=headers,
    )
    assert bad_extra.status_code == 422

    # Blank name rejected
    bad_blank = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "   ",
            "category": "Medical Consumables",
            "unit": "Pair",
        },
        headers=headers,
    )
    assert bad_blank.status_code == 422

    # Invalid category / unit rejected
    bad_cat = client.post(
        "/api/v1/inventory/items",
        json={"name": "Item", "category": "InvalidCat", "unit": "Pair"},
        headers=headers,
    )
    assert bad_cat.status_code == 422

    bad_unit = client.post(
        "/api/v1/inventory/items",
        json={"name": "Item", "category": "Medical Consumables", "unit": "Gallon"},
        headers=headers,
    )
    assert bad_unit.status_code == 422

    # Valid custom item creation starts at 0 stock
    ok_res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "  Sterile Examination Gloves  ",
            "category": "Medical Consumables",
            "unit": "Pair",
            "brand": "  SafeCare  ",
            "sku": "GLV-001",
            "min_stock_threshold": "20",
            "is_expiry_controlled": False,
        },
        headers=headers,
    )
    assert ok_res.status_code == 201
    item = ok_res.json()
    assert item["name"] == "Sterile Examination Gloves"
    assert item["brand"] == "SafeCare"
    assert item["sku"] == "GLV-001"
    assert float(item["usable_quantity"]) == 0.0
    assert float(item["expired_quantity"]) == 0.0
    assert float(item["total_quantity"]) == 0.0
    assert item["stock_status"] == "OUT_OF_STOCK"
    assert item["batch_count"] == 0
    assert item["transaction_count"] == 0
    assert item["is_active"] is True

    # Audit event emitted
    audit = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_ITEM_CREATED",
        )
        .first()
    )
    assert audit is not None
    assert audit.actor_id == doctor.id
    assert audit.metadata_json["item_id"] == item["id"]


def test_duplicate_sku_case_insensitive_and_multiple_null_skus_allowed(client, db_session):
    _doctor, _tenant, headers = _create_clinic_owner(db_session)

    res1 = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cotton Swab",
            "category": "Medical Consumables",
            "unit": "Pack",
            "sku": "CSW-100",
        },
        headers=headers,
    )
    assert res1.status_code == 201

    # Case-insensitive duplicate SKU rejected with 400
    dup = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cotton Swab Large",
            "category": "Medical Consumables",
            "unit": "Pack",
            "sku": "csw-100",
        },
        headers=headers,
    )
    assert dup.status_code == 400

    # Multiple NULL SKUs allowed
    null1 = client.post(
        "/api/v1/inventory/items",
        json={"name": "Gauze Pad", "category": "Procedure Supplies", "unit": "Pack", "sku": "   "},
        headers=headers,
    )
    null2 = client.post(
        "/api/v1/inventory/items",
        json={"name": "Bandage Roll", "category": "Procedure Supplies", "unit": "Roll"},
        headers=headers,
    )
    assert null1.status_code == 201
    assert null1.json()["sku"] is None
    assert null2.status_code == 201
    assert null2.json()["sku"] is None

    # Updating another item to conflicting SKU also returns 400
    upd_dup = client.patch(
        f"/api/v1/inventory/items/{null2.json()['id']}",
        json={"sku": "CSW-100"},
        headers=headers,
    )
    assert upd_dup.status_code == 400


def test_update_soft_deactivate_reactivate_and_hard_delete_rules(client, db_session):
    _doctor, tenant, headers = _create_clinic_owner(db_session)

    # Create item with 0 transactions
    item_res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Disposable Syringe 5ml",
            "category": "Medical Consumables",
            "unit": "Piece",
            "min_stock_threshold": "10",
            "is_expiry_controlled": False,
        },
        headers=headers,
    )
    assert item_res.status_code == 201
    item_id = item_res.json()["id"]

    # Update item
    patch_res = client.patch(
        f"/api/v1/inventory/items/{item_id}",
        json={"name": "Disposable Syringe 5ml Luer Lock", "min_stock_threshold": "25"},
        headers=headers,
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["name"] == "Disposable Syringe 5ml Luer Lock"
    assert float(patch_res.json()["min_stock_threshold"]) == 25.0

    # Soft deactivate
    deact_res = client.patch(
        f"/api/v1/inventory/items/{item_id}",
        json={"is_active": False},
        headers=headers,
    )
    assert deact_res.status_code == 200
    assert deact_res.json()["is_active"] is False

    deact_audit = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_ITEM_DEACTIVATED",
        )
        .first()
    )
    assert deact_audit is not None

    # Hidden from default list, visible with include_inactive=True
    default_list = client.get("/api/v1/inventory/items", headers=headers).json()
    assert default_list["total"] == 0
    incl_list = client.get(
        "/api/v1/inventory/items", params={"include_inactive": True}, headers=headers
    ).json()
    assert incl_list["total"] == 1

    # Reactivate
    react_res = client.patch(
        f"/api/v1/inventory/items/{item_id}",
        json={"is_active": True},
        headers=headers,
    )
    assert react_res.status_code == 200
    assert react_res.json()["is_active"] is True

    # Delete allowed when 0 transactions exist
    del_ok = client.delete(f"/api/v1/inventory/items/{item_id}", headers=headers)
    assert del_ok.status_code == 204
    assert client.get(f"/api/v1/inventory/items/{item_id}", headers=headers).status_code == 404

    # Create another item and receive stock -> hard delete blocked (400)
    item2 = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Alcohol Swab",
            "category": "Medical Consumables",
            "unit": "Box",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()
    recv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item2["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "5",
            "purchase_price_paise": 12000,
        },
        headers=headers,
    )
    assert recv.status_code == 201

    del_blocked = client.delete(f"/api/v1/inventory/items/{item2['id']}", headers=headers)
    assert del_blocked.status_code == 400
    assert "transaction history" in del_blocked.json()["detail"].lower()


def test_items_query_filters_search_category_and_stock_status(client, db_session):
    _doctor, _tenant, headers = _create_clinic_owner(
        db_session, email="inv.filters@example.com", slug="inv-filters-clinic"
    )

    med_in = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Azithromycin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "brand": "Azithral",
            "sku": "MED-AZI-500",
            "min_stock_threshold": "5",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()
    med_low = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cefixime 200mg",
            "category": "Medicines",
            "unit": "Strip",
            "sku": "MED-CEF-200",
            "min_stock_threshold": "10",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()
    consumable_out = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Nitrile Examination Gloves",
            "category": "Medical Consumables",
            "unit": "Box",
            "sku": "CON-GLV-01",
            "min_stock_threshold": "2",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()

    assert (
        client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": med_in["id"],
                "transaction_type": "OPENING_STOCK",
                "quantity": "15",
                "purchase_price_paise": 8000,
            },
            headers=headers,
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": med_low["id"],
                "transaction_type": "OPENING_STOCK",
                "quantity": "4",
                "purchase_price_paise": 6500,
            },
            headers=headers,
        ).status_code
        == 201
    )

    # Search by name/SKU
    by_sku = client.get(
        "/api/v1/inventory/items", params={"search": "AZI-500"}, headers=headers
    )
    assert by_sku.status_code == 200
    assert [i["id"] for i in by_sku.json()["items"]] == [med_in["id"]]

    # Category filter
    by_cat = client.get(
        "/api/v1/inventory/items",
        params={"category": "Medical Consumables"},
        headers=headers,
    )
    assert by_cat.status_code == 200
    assert [i["id"] for i in by_cat.json()["items"]] == [consumable_out["id"]]

    # Stock status filter
    by_low = client.get(
        "/api/v1/inventory/items", params={"stock_status": "LOW_STOCK"}, headers=headers
    )
    assert by_low.status_code == 200
    assert [i["id"] for i in by_low.json()["items"]] == [med_low["id"]]

    by_out = client.get(
        "/api/v1/inventory/items",
        params={"stock_status": "OUT_OF_STOCK"},
        headers=headers,
    )
    assert by_out.status_code == 200
    assert [i["id"] for i in by_out.json()["items"]] == [consumable_out["id"]]

    by_in = client.get(
        "/api/v1/inventory/items", params={"stock_status": "IN_STOCK"}, headers=headers
    )
    assert by_in.status_code == 200
    assert [i["id"] for i in by_in.json()["items"]] == [med_in["id"]]
