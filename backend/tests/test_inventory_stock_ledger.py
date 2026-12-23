"""Integration tests for stock receipts, adjustments, FEFO batches, immutable ledger, and O(1) queries."""

from datetime import date, datetime, timedelta, timezone
import uuid

from sqlalchemy import event

from app.core import time as clinic_time
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.inventory import InventoryBatch, InventoryTransaction
from app.models.tenant import Tenant
from tests.conftest import test_engine


def _setup_owner(db_session, *, email="ledger.owner@example.com", slug="ledger-clinic"):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name="Dr. Ledger Owner",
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
        clinic_name="Ledger Clinic",
        status="active",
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


def test_stock_receive_and_adjust_lifecycle_all_transaction_types(client, db_session):
    _doctor, tenant, headers = _setup_owner(db_session)
    today = clinic_time.get_clinic_now().date()

    # Expiry-controlled medicine
    med = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Amoxicillin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "min_stock_threshold": "5",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    # Missing expiry_date rejected (422) for expiry-controlled item
    no_exp = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": med["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "10",
            "purchase_price_paise": 5000,
        },
        headers=headers,
    )
    assert no_exp.status_code == 422

    # 1) OPENING_STOCK on non-expired batch (earlier expiry)
    exp_soon = (today + timedelta(days=20)).isoformat()
    op = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": med["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "10",
            "purchase_price_paise": 4500,
            "expiry_date": exp_soon,
            "batch_number": "BATCH-SOON",
            "supplier": "MedSupply Co",
            "invoice_number": "INV-001",
            "notes": "Initial count",
        },
        headers=headers,
    )
    assert op.status_code == 201
    batch_soon = op.json()["batch"]
    assert batch_soon["is_expired"] is False
    assert batch_soon["is_expiring_soon"] is True
    assert op.json()["transaction"]["transaction_type"] == "OPENING_STOCK"
    assert op.json()["transaction"]["reason"] == "Initial count"

    # 2) STOCK_RECEIVED on later expiry batch
    exp_later = (today + timedelta(days=180)).isoformat()
    rcv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": med["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "15",
            "purchase_price_paise": 4800,
            "expiry_date": exp_later,
            "batch_number": "BATCH-LATER",
        },
        headers=headers,
    )
    assert rcv.status_code == 201

    # 3) Receive an already-expired batch (historical lot)
    exp_past = (today - timedelta(days=5)).isoformat()
    rcv_expired = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": med["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "4",
            "purchase_price_paise": 4000,
            "expiry_date": exp_past,
            "batch_number": "BATCH-PAST",
        },
        headers=headers,
    )
    assert rcv_expired.status_code == 201
    batch_past = rcv_expired.json()["batch"]
    assert batch_past["is_expired"] is True

    # FEFO sorting on batches: past -> soon -> later
    batches = client.get(
        f"/api/v1/inventory/items/{med['id']}/batches", headers=headers
    ).json()
    assert [b["batch_number"] for b in batches["items"]] == [
        "BATCH-PAST",
        "BATCH-SOON",
        "BATCH-LATER",
    ]

    # Mandatory reason check
    missing_reason = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_soon["id"],
            "transaction_type": "DAMAGED_STOCK",
            "quantity_delta": "-2",
            "reason": "   ",
        },
        headers=headers,
    )
    assert missing_reason.status_code == 422

    # Positive delta rejected for DAMAGED_STOCK, EXPIRED_STOCK, STOCK_RETURN
    for ttype in ("DAMAGED_STOCK", "EXPIRED_STOCK", "STOCK_RETURN"):
        pos_rej = client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": med["id"],
                "batch_id": batch_soon["id"],
                "transaction_type": ttype,
                "quantity_delta": "2",
                "reason": "Invalid direction",
            },
            headers=headers,
        )
        assert pos_rej.status_code == 422

    # DAMAGED_STOCK rejects already-expired batch (400)
    dmg_expired = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_past["id"],
            "transaction_type": "DAMAGED_STOCK",
            "quantity_delta": "-1",
            "reason": "Broken blister",
        },
        headers=headers,
    )
    assert dmg_expired.status_code == 400

    # Valid DAMAGED_STOCK on non-expired batch
    dmg_ok = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_soon["id"],
            "transaction_type": "DAMAGED_STOCK",
            "quantity_delta": "-2",
            "reason": "Water damage",
        },
        headers=headers,
    )
    assert dmg_ok.status_code == 200
    assert float(dmg_ok.json()["batch"]["remaining_quantity"]) == 8.0

    # Valid STOCK_RETURN
    ret_ok = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_soon["id"],
            "transaction_type": "STOCK_RETURN",
            "quantity_delta": "-3",
            "reason": "Returned to distributor",
            "reference_number": "RET-99",
        },
        headers=headers,
    )
    assert ret_ok.status_code == 200
    assert float(ret_ok.json()["batch"]["remaining_quantity"]) == 5.0

    # Valid STOCK_ADJUSTMENT (+ and -)
    adj_plus = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_soon["id"],
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "1",
            "reason": "Cycle count found 1 extra strip",
        },
        headers=headers,
    )
    assert adj_plus.status_code == 200
    assert float(adj_plus.json()["batch"]["remaining_quantity"]) == 6.0

    # Negative adjustment exceeding batch remaining_quantity rejected (400)
    over_deduct = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_soon["id"],
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "-7",
            "reason": "Too big deduction",
        },
        headers=headers,
    )
    assert over_deduct.status_code == 400

    # Valid EXPIRED_STOCK write-off on expired batch
    exp_writeoff = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": med["id"],
            "batch_id": batch_past["id"],
            "transaction_type": "EXPIRED_STOCK",
            "quantity_delta": "-4",
            "reason": "Disposed per bio-medical protocol",
        },
        headers=headers,
    )
    assert exp_writeoff.status_code == 200
    assert float(exp_writeoff.json()["batch"]["remaining_quantity"]) == 0.0
    assert float(exp_writeoff.json()["item"]["expired_quantity"]) == 0.0
    assert float(exp_writeoff.json()["item"]["usable_quantity"]) == 21.0

    # Empty batches excluded by default, included with include_empty=True
    non_empty = client.get(
        f"/api/v1/inventory/items/{med['id']}/batches", headers=headers
    ).json()
    assert len(non_empty["items"]) == 2
    all_batches = client.get(
        f"/api/v1/inventory/items/{med['id']}/batches",
        params={"include_empty": True},
        headers=headers,
    ).json()
    assert len(all_batches["items"]) == 3

    # Ledger entries exist and are immutable (no PUT/PATCH/DELETE endpoints)
    txs = client.get(
        f"/api/v1/inventory/items/{med['id']}/transactions", headers=headers
    ).json()
    assert txs["total"] == 7
    assert client.get("/api/v1/inventory/transactions", headers=headers).json()["total"] == 7
    assert client.delete(f"/api/v1/inventory/transactions/{txs['items'][0]['id']}", headers=headers).status_code in (404, 405)

    # Audit events emitted
    actions = {
        row[0]
        for row in db_session.query(AuditEvent.action)
        .filter(AuditEvent.tenant_id == tenant.id)
        .all()
    }
    assert "INVENTORY_STOCK_RECEIVED" in actions
    assert "INVENTORY_STOCK_ADJUSTED" in actions


def test_expired_stock_allowed_when_usable_quantity_is_zero_and_inactive_receive_blocked(client, db_session):
    _doctor, _tenant, headers = _setup_owner(db_session)
    today = clinic_time.get_clinic_now().date()

    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cough Syrup",
            "category": "Medicines",
            "unit": "Bottle",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    rcv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "3",
            "purchase_price_paise": 9000,
            "expiry_date": (today - timedelta(days=2)).isoformat(),
            "batch_number": "OLD-LOT",
        },
        headers=headers,
    )
    assert rcv.status_code == 201
    assert float(rcv.json()["item"]["usable_quantity"]) == 0.0
    assert float(rcv.json()["item"]["expired_quantity"]) == 3.0
    assert rcv.json()["item"]["stock_status"] == "OUT_OF_STOCK"

    # EXPIRED_STOCK still allowed when usable_quantity == 0
    writeoff = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item["id"],
            "batch_id": rcv.json()["batch"]["id"],
            "transaction_type": "EXPIRED_STOCK",
            "quantity_delta": "-3",
            "reason": "Expired stock cleared",
        },
        headers=headers,
    )
    assert writeoff.status_code == 200
    assert float(writeoff.json()["item"]["expired_quantity"]) == 0.0

    # Deactivate item -> receiving stock rejected with 400
    client.patch(
        f"/api/v1/inventory/items/{item['id']}",
        json={"is_active": False},
        headers=headers,
    )
    blocked = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "5",
            "purchase_price_paise": 9000,
            "expiry_date": (today + timedelta(days=60)).isoformat(),
        },
        headers=headers,
    )
    assert blocked.status_code == 400


def test_o1_sql_aggregation_query_count_for_list_and_summary(client, db_session):
    _doctor, _tenant, headers = _setup_owner(db_session)
    today = clinic_time.get_clinic_now().date()

    def _seed_items(count: int) -> None:
        for idx in range(count):
            it = client.post(
                "/api/v1/inventory/items",
                json={
                    "name": f"Supply Item {uuid.uuid4().hex[:6]}-{idx}",
                    "category": "General Supplies",
                    "unit": "Piece",
                    "min_stock_threshold": "5",
                    "is_expiry_controlled": False,
                },
                headers=headers,
            ).json()
            for b in range(2):
                client.post(
                    "/api/v1/inventory/stock/receive",
                    json={
                        "item_id": it["id"],
                        "transaction_type": "STOCK_RECEIVED",
                        "quantity": "4",
                        "purchase_price_paise": 1000,
                        "expiry_date": (today + timedelta(days=10 + b)).isoformat(),
                    },
                    headers=headers,
                )

    def _count_queries(fn):
        queries = []

        def listener(_conn, _cursor, statement, _params, _ctx, _executemany):
            queries.append(statement)

        event.listen(test_engine, "before_cursor_execute", listener)
        try:
            res = fn()
        finally:
            event.remove(test_engine, "before_cursor_execute", listener)
        return res, len(queries)

    _seed_items(2)
    list_res_small, q_list_small = _count_queries(
        lambda: client.get("/api/v1/inventory/items", params={"page_size": 50}, headers=headers)
    )
    sum_res_small, q_sum_small = _count_queries(
        lambda: client.get("/api/v1/inventory/summary", headers=headers)
    )
    assert list_res_small.status_code == 200
    assert sum_res_small.status_code == 200

    _seed_items(10)
    list_res_large, q_list_large = _count_queries(
        lambda: client.get("/api/v1/inventory/items", params={"page_size": 50}, headers=headers)
    )
    sum_res_large, q_sum_large = _count_queries(
        lambda: client.get("/api/v1/inventory/summary", headers=headers)
    )
    assert list_res_large.status_code == 200
    assert list_res_large.json()["total"] == 12
    assert sum_res_large.status_code == 200
    assert sum_res_large.json()["total_items"] == 12
    assert q_list_large == q_list_small
    assert q_sum_large == q_sum_small


def test_transactions_query_filter_by_transaction_type(client, db_session):
    _doctor, _tenant, headers = _setup_owner(
        db_session, email="ledger.filter@example.com", slug="ledger-filter-clinic"
    )
    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Gauze Roll",
            "category": "Medical Consumables",
            "unit": "Piece",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()

    assert (
        client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "OPENING_STOCK",
                "quantity": "20",
                "purchase_price_paise": 1500,
            },
            headers=headers,
        ).status_code
        == 201
    )
    assert (
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "transaction_type": "DAMAGED_STOCK",
                "quantity_delta": "-3",
                "reason": "Water damage",
            },
            headers=headers,
        ).status_code
        == 200
    )

    dmg_global = client.get(
        "/api/v1/inventory/transactions",
        params={"transaction_type": "DAMAGED_STOCK"},
        headers=headers,
    )
    assert dmg_global.status_code == 200
    assert dmg_global.json()["total"] == 1
    assert dmg_global.json()["items"][0]["transaction_type"] == "DAMAGED_STOCK"

    op_global = client.get(
        "/api/v1/inventory/transactions",
        params={"transaction_type": "OPENING_STOCK"},
        headers=headers,
    )
    assert op_global.status_code == 200
    assert op_global.json()["total"] == 1
    assert op_global.json()["items"][0]["transaction_type"] == "OPENING_STOCK"


def test_inventory_transaction_orm_constants_and_metadata():
    """TC-1.1: Verify STOCK_DISPATCHED constant and Phase 1 ORM columns/constraints/indexes."""
    import sqlalchemy as sa
    from app.models.inventory import INVENTORY_TRANSACTION_TYPES, InventoryTransaction

    expected_types = {
        "OPENING_STOCK",
        "STOCK_RECEIVED",
        "STOCK_DISPATCHED",
        "STOCK_ADJUSTMENT",
        "DAMAGED_STOCK",
        "EXPIRED_STOCK",
        "STOCK_RETURN",
    }
    assert set(INVENTORY_TRANSACTION_TYPES) == expected_types
    assert len(INVENTORY_TRANSACTION_TYPES) == 7

    tbl = InventoryTransaction.__table__
    for col_name in ("dispatch_group_id", "parent_transaction_id", "performed_by_role"):
        assert col_name in tbl.c
        assert tbl.c[col_name].nullable is True

    assert isinstance(tbl.c.dispatch_group_id.type, sa.Uuid)
    assert isinstance(tbl.c.parent_transaction_id.type, sa.Uuid)
    assert isinstance(tbl.c.performed_by_role.type, sa.String)
    assert tbl.c.performed_by_role.type.length == 50

    parent_fks = [
        fk
        for fk in tbl.foreign_keys
        if fk.parent.name == "parent_transaction_id"
    ]
    assert len(parent_fks) == 1
    assert parent_fks[0].column.table.name == "inventory_transactions"
    assert parent_fks[0].column.name == "id"
    assert parent_fks[0].ondelete == "RESTRICT"
    assert parent_fks[0].constraint.name == "fk_inventory_tx_parent_tx_id"

    check_names = {
        c.name
        for c in tbl.constraints
        if isinstance(c, sa.CheckConstraint)
    }
    assert "ck_inventory_tx_parent_not_self" in check_names

    idx_map = {idx.name: [col.name for col in idx.columns] for idx in tbl.indexes}
    assert idx_map["ix_inventory_tx_tenant_dispatch_group"] == ["tenant_id", "dispatch_group_id"]
    assert idx_map["ix_inventory_tx_parent_tx_id"] == ["parent_transaction_id"]
    assert idx_map["ix_inventory_tx_tenant_type_created"] == [
        "tenant_id",
        "transaction_type",
        "created_at",
    ]


def test_inventory_transaction_response_defaults_and_null_orm_tolerance():
    """TC-1.2: Verify backward-compatible defaults, STOCK_DISPATCHED, and NULL ORM fields."""
    from datetime import datetime, timezone
    from decimal import Decimal
    from app.models.inventory import InventoryTransaction
    from app.schemas.inventory import InventoryTransactionResponse

    now = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
    tx_id = uuid.uuid4()
    item_id = uuid.uuid4()
    batch_id = uuid.uuid4()
    actor_id = uuid.uuid4()

    legacy_payload = {
        "id": tx_id,
        "item_id": item_id,
        "batch_id": batch_id,
        "transaction_type": "STOCK_RECEIVED",
        "quantity_delta": Decimal("10.000"),
        "balance_after_batch": Decimal("10.000"),
        "performed_by_type": "doctor",
        "performed_by_id": actor_id,
        "performed_by_name": "Dr. Owner",
        "created_at": now,
    }
    resp_legacy = InventoryTransactionResponse.model_validate(legacy_payload)
    assert resp_legacy.dispatch_group_id is None
    assert resp_legacy.parent_transaction_id is None
    assert resp_legacy.performed_by_role is None
    assert resp_legacy.reversed_quantity == Decimal("0")
    assert resp_legacy.net_quantity_delta is None
    assert resp_legacy.reversal_status is None
    assert resp_legacy.child_reversal_ids == []

    orm_tx = InventoryTransaction(
        id=uuid.uuid4(),
        doctor_id=actor_id,
        tenant_id=uuid.uuid4(),
        item_id=item_id,
        batch_id=batch_id,
        transaction_type="STOCK_DISPATCHED",
        quantity_delta=Decimal("-2.000"),
        balance_after_batch=Decimal("8.000"),
        dispatch_group_id=None,
        parent_transaction_id=None,
        performed_by_type="staff",
        performed_by_id=actor_id,
        performed_by_name="Pharmacist One",
        performed_by_role=None,
        created_at=now,
    )
    resp_orm = InventoryTransactionResponse.model_validate(orm_tx, from_attributes=True)
    assert resp_orm.transaction_type == "STOCK_DISPATCHED"
    assert resp_orm.dispatch_group_id is None
    assert resp_orm.parent_transaction_id is None
    assert resp_orm.performed_by_role is None
    assert resp_orm.reversed_quantity == Decimal("0")
    assert resp_orm.net_quantity_delta is None
    assert resp_orm.reversal_status is None
    assert resp_orm.child_reversal_ids == []
    assert resp_orm.child_reversal_ids is not resp_legacy.child_reversal_ids

    for status in ("ACTIVE", "PARTIALLY_REVERSED", "REVERSED"):
        resp_status = InventoryTransactionResponse.model_validate(
            {**legacy_payload, "transaction_type": "STOCK_DISPATCHED", "reversal_status": status}
        )
        assert resp_status.reversal_status == status


def test_inventory_transaction_schema_rejects_invalid_literals():
    """TC-1.3: Reject invalid transaction/reversal literals and disallow STOCK_DISPATCHED on receive/adjust."""
    from datetime import datetime, timezone
    from decimal import Decimal
    import pytest
    from pydantic import ValidationError
    from app.schemas.inventory import (
        InventoryStockAdjustRequest,
        InventoryStockReceiveRequest,
        InventoryTransactionResponse,
    )

    now = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
    base_resp = {
        "id": uuid.uuid4(),
        "item_id": uuid.uuid4(),
        "batch_id": uuid.uuid4(),
        "transaction_type": "STOCK_RECEIVED",
        "quantity_delta": Decimal("5.000"),
        "balance_after_batch": Decimal("5.000"),
        "performed_by_type": "doctor",
        "performed_by_id": uuid.uuid4(),
        "performed_by_name": "Dr. Owner",
        "created_at": now,
    }

    with pytest.raises(ValidationError):
        InventoryTransactionResponse.model_validate({**base_resp, "transaction_type": "UNKNOWN"})

    with pytest.raises(ValidationError):
        InventoryTransactionResponse.model_validate({**base_resp, "reversal_status": "CANCELLED"})

    item_id = uuid.uuid4()
    with pytest.raises(ValidationError):
        InventoryStockReceiveRequest(
            item_id=item_id,
            transaction_type="STOCK_DISPATCHED",
            quantity=Decimal("2"),
            purchase_price_paise=100,
        )

    with pytest.raises(ValidationError):
        InventoryStockAdjustRequest(
            item_id=item_id,
            transaction_type="STOCK_DISPATCHED",
            quantity_delta=Decimal("-2"),
            reason="Counter dispatch",
        )

    for rx_type in ("OPENING_STOCK", "STOCK_RECEIVED"):
        req = InventoryStockReceiveRequest(
            item_id=item_id,
            transaction_type=rx_type,
            quantity=Decimal("2"),
            purchase_price_paise=100,
        )
        assert req.transaction_type == rx_type

    for adj_type, delta in (
        ("STOCK_ADJUSTMENT", Decimal("1")),
        ("DAMAGED_STOCK", Decimal("-1")),
        ("EXPIRED_STOCK", Decimal("-1")),
        ("STOCK_RETURN", Decimal("-1")),
    ):
        req = InventoryStockAdjustRequest(
            item_id=item_id,
            transaction_type=adj_type,
            quantity_delta=delta,
            reason="Valid adjustment",
        )
        assert req.transaction_type == adj_type


def test_inventory_batch_update_and_receive_date_schemas():
    """TC-4.1: Validate InventoryStockReceiveRequest.received_date, InventoryBatchUpdateRequest, and InventoryBatchMutationResponse."""
    from decimal import Decimal
    import pytest
    from pydantic import ValidationError
    from app.schemas.inventory import (
        MAX_PAISE_INT,
        InventoryBatchMutationResponse,
        InventoryBatchUpdateRequest,
        InventoryStockReceiveRequest,
    )

    item_id = uuid.uuid4()
    omitted_req = InventoryStockReceiveRequest(
        item_id=item_id,
        quantity=Decimal("5"),
    )
    assert omitted_req.received_date is None

    dated_req = InventoryStockReceiveRequest(
        item_id=item_id,
        quantity=Decimal("5"),
        received_date=date(2026, 5, 1),
    )
    assert dated_req.received_date == date(2026, 5, 1)

    with pytest.raises(ValidationError):
        InventoryStockReceiveRequest(
            item_id=item_id,
            quantity=Decimal("5"),
            received_date="not-a-date",
        )

    patch_req = InventoryBatchUpdateRequest(
        batch_number="  B-200  ",
        expiry_date=date(2027, 1, 15),
        purchase_price_paise=1250,
        supplier="  MedCorp  ",
        invoice_number="  INV-9  ",
        initial_quantity=Decimal("12.5"),
        received_date=date(2026, 5, 2),
    )
    assert patch_req.batch_number == "B-200"
    assert patch_req.expiry_date == date(2027, 1, 15)
    assert patch_req.purchase_price_paise == 1250
    assert patch_req.supplier == "MedCorp"
    assert patch_req.invoice_number == "INV-9"
    assert patch_req.initial_quantity == Decimal("12.5")
    assert patch_req.received_date == date(2026, 5, 2)

    clear_req = InventoryBatchUpdateRequest(
        batch_number=None,
        expiry_date=None,
        supplier="   ",
    )
    assert clear_req.batch_number is None
    assert clear_req.expiry_date is None
    assert clear_req.supplier is None

    for bad_payload in (
        {},
        {"purchase_price_paise": None},
        {"purchase_price_paise": -1},
        {"purchase_price_paise": MAX_PAISE_INT + 1},
        {"initial_quantity": None},
        {"initial_quantity": "0"},
        {"initial_quantity": "-5"},
        {"received_date": None},
        {"remaining_quantity": "10"},
        {"item_id": str(item_id)},
        {"doctor_id": str(uuid.uuid4())},
    ):
        with pytest.raises(ValidationError):
            InventoryBatchUpdateRequest(**bad_payload)

    now = datetime(2026, 5, 1, 10, 0, tzinfo=timezone.utc)
    mut_resp = InventoryBatchMutationResponse.model_validate(
        {
            "item": {
                "id": item_id,
                "doctor_id": uuid.uuid4(),
                "tenant_id": uuid.uuid4(),
                "catalogue_item_id": None,
                "name": "Paracetamol 500mg",
                "category": "Medicines",
                "unit": "Strip",
                "sku": None,
                "description": None,
                "min_stock_threshold": Decimal("5.000"),
                "is_expiry_controlled": True,
                "is_active": True,
                "usable_quantity": Decimal("10.000"),
                "expired_quantity": Decimal("0.000"),
                "expiring_soon_quantity": Decimal("0.000"),
                "nearest_expiry_date": date(2027, 1, 15),
                "stock_status": "IN_STOCK",
                "batch_count": 1,
                "transaction_count": 1,
                "created_at": now,
                "updated_at": now,
            },
            "batch": {
                "id": uuid.uuid4(),
                "item_id": item_id,
                "batch_number": "B-200",
                "expiry_date": date(2027, 1, 15),
                "purchase_price_paise": 1250,
                "supplier": "MedCorp",
                "invoice_number": "INV-9",
                "initial_quantity": Decimal("10.000"),
                "remaining_quantity": Decimal("10.000"),
                "received_at": now,
                "is_expired": False,
                "is_expiring_soon": False,
                "created_at": now,
                "updated_at": now,
            },
        }
    )
    assert mut_resp.item.id == item_id
    assert mut_resp.batch.batch_number == "B-200"


def _as_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def test_stock_receive_received_date_normalization_and_idempotency(
    client, db_session, monkeypatch
):
    """TC-4.2: Unified POST /stock/receive normalizes received_date in clinic timezone and preserves idempotency."""
    monkeypatch.setenv("CLINIC_TIMEZONE", "Asia/Kolkata")
    get_settings.cache_clear()
    try:
        # 2026-05-10T20:00:00Z == 2026-05-11 01:30 IST -> clinic_today is 2026-05-11
        fixed_utc = datetime(2026, 5, 10, 20, 0, 0, tzinfo=timezone.utc)
        monkeypatch.setattr(
            clinic_time,
            "get_clinic_now",
            lambda now=None: (now or fixed_utc).astimezone(clinic_time.get_clinic_timezone()),
        )

        _doctor, _tenant, headers = _setup_owner(
            db_session, email="recv.date@example.com", slug="recv-date-clinic"
        )
        item = client.post(
            "/api/v1/inventory/items",
            json={
                "name": "Gauze Bandage",
                "category": "Medical Consumables",
                "unit": "Roll",
                "is_expiry_controlled": False,
            },
            headers=headers,
        ).json()

        # (a) received_date omitted -> utc_now (2026-05-10T20:00:00Z)
        r_omitted = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "5",
                "purchase_price_paise": 200,
                "batch_number": "R-OMIT",
            },
            headers=headers,
        )
        assert r_omitted.status_code == 201, r_omitted.text
        assert _as_utc(
            datetime.fromisoformat(r_omitted.json()["batch"]["received_at"])
        ) == fixed_utc

        # (b) received_date == clinic_today (2026-05-11) -> utc_now (2026-05-10T20:00:00Z)
        r_today = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "5",
                "purchase_price_paise": 200,
                "batch_number": "R-TODAY",
                "received_date": "2026-05-11",
            },
            headers=headers,
        )
        assert r_today.status_code == 201, r_today.text
        assert _as_utc(
            datetime.fromisoformat(r_today.json()["batch"]["received_at"])
        ) == fixed_utc

        # (c) received_date != clinic_today (2026-05-08) -> 12:00 IST == 2026-05-08T06:30:00Z
        expected_past_utc = datetime(2026, 5, 8, 6, 30, 0, tzinfo=timezone.utc)
        r_past = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "7",
                "purchase_price_paise": 250,
                "batch_number": "R-PAST",
                "received_date": "2026-05-08",
            },
            headers={**headers, "Idempotency-Key": "recv-date-idem-1"},
        )
        assert r_past.status_code == 201, r_past.text
        past_batch_id = r_past.json()["batch"]["id"]
        assert _as_utc(
            datetime.fromisoformat(r_past.json()["batch"]["received_at"])
        ) == expected_past_utc

        db_batch = db_session.get(InventoryBatch, uuid.UUID(past_batch_id))
        assert db_batch is not None
        assert _as_utc(db_batch.received_at) == expected_past_utc

        # (d) Idempotent replay with same key & payload returns identical batch.id & received_at
        r_replay = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "7",
                "purchase_price_paise": 250,
                "batch_number": "R-PAST",
                "received_date": "2026-05-08",
            },
            headers={**headers, "Idempotency-Key": "recv-date-idem-1"},
        )
        assert r_replay.status_code == 201
        assert r_replay.json()["batch"]["id"] == past_batch_id
        assert _as_utc(
            datetime.fromisoformat(r_replay.json()["batch"]["received_at"])
        ) == expected_past_utc

        tx_count = (
            db_session.query(InventoryTransaction)
            .filter(InventoryTransaction.item_id == uuid.UUID(item["id"]))
            .count()
        )
        assert tx_count == 3

        # (e) Reusing key with modified received_date fails with 422
        r_mismatch = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "7",
                "purchase_price_paise": 250,
                "batch_number": "R-PAST",
                "received_date": "2026-05-07",
            },
            headers={**headers, "Idempotency-Key": "recv-date-idem-1"},
        )
        assert r_mismatch.status_code == 422
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_patch_batch_metadata_preserves_quantities_and_records_audit_diff(
    client, db_session
):
    """TC-4.3: PATCH /batches/{batch_id} updates metadata, preserves quantities/omitted fields, and audits diff."""
    doctor, tenant, headers = _setup_owner(
        db_session, email="batch.edit@example.com", slug="batch-edit-clinic"
    )
    today = clinic_time.get_clinic_now().date()
    orig_expiry = (today + timedelta(days=60)).isoformat()

    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cefixime 200mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    recv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "20",
            "purchase_price_paise": 1500,
            "expiry_date": orig_expiry,
            "batch_number": "B-100",
            "supplier": "MedSupply",
            "invoice_number": "INV-1",
        },
        headers=headers,
    )
    assert recv.status_code == 201
    batch_id = recv.json()["batch"]["id"]
    orig_received_at = _as_utc(
        datetime.fromisoformat(recv.json()["batch"]["received_at"])
    )

    adj = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item["id"],
            "batch_id": batch_id,
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "-8",
            "reason": "Sample correction",
        },
        headers=headers,
    )
    assert adj.status_code == 200

    p1 = client.patch(
        f"/api/v1/inventory/batches/{batch_id}",
        json={
            "batch_number": " B-101 ",
            "purchase_price_paise": 1750,
            "supplier": "NewVendor",
        },
        headers=headers,
    )
    assert p1.status_code == 200, p1.text
    b1 = p1.json()["batch"]
    assert b1["batch_number"] == "B-101"
    assert b1["purchase_price_paise"] == 1750
    assert b1["supplier"] == "NewVendor"
    assert b1["invoice_number"] == "INV-1"
    assert b1["expiry_date"] == orig_expiry
    assert b1["initial_quantity"] == "20.000"
    assert b1["remaining_quantity"] == "12.000"
    assert _as_utc(datetime.fromisoformat(b1["received_at"])) == orig_received_at

    p2 = client.patch(
        f"/api/v1/inventory/batches/{batch_id}",
        json={"invoice_number": None},
        headers=headers,
    )
    assert p2.status_code == 200, p2.text
    b2 = p2.json()["batch"]
    assert b2["invoice_number"] is None
    assert b2["batch_number"] == "B-101"
    assert b2["purchase_price_paise"] == 1750
    assert b2["supplier"] == "NewVendor"
    assert b2["expiry_date"] == orig_expiry
    assert b2["initial_quantity"] == "20.000"
    assert b2["remaining_quantity"] == "12.000"

    db_batch = db_session.get(InventoryBatch, uuid.UUID(batch_id))
    assert db_batch is not None
    assert db_batch.item_id == uuid.UUID(item["id"])
    assert db_batch.doctor_id == doctor.id
    assert _as_utc(db_batch.received_at) == orig_received_at

    audit_events = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_BATCH_UPDATED",
        )
        .order_by(AuditEvent.created_at.asc())
        .all()
    )
    assert len(audit_events) == 2
    assert audit_events[0].metadata_json["batch_id"] == batch_id
    assert audit_events[0].metadata_json["changes"]["batch_number"] == {
        "before": "B-100",
        "after": "B-101",
    }
    assert audit_events[0].metadata_json["changes"]["purchase_price_paise"] == {
        "before": 1500,
        "after": 1750,
    }
    assert audit_events[0].metadata_json["changes"]["supplier"] == {
        "before": "MedSupply",
        "after": "NewVendor",
    }
    assert audit_events[1].metadata_json["changes"]["invoice_number"] == {
        "before": "INV-1",
        "after": None,
    }


def test_patch_batch_expiry_control_and_dynamic_aggregation_recalculation(
    client, db_session, monkeypatch
):
    """TC-4.4: PATCH /batches/{batch_id} enforces expiry control and recomputes parent item aggregations."""
    from decimal import Decimal

    monkeypatch.setenv("CLINIC_TIMEZONE", "Asia/Kolkata")
    get_settings.cache_clear()
    try:
        _doctor, tenant, headers = _setup_owner(
            db_session, email="batch.expiry@example.com", slug="batch-expiry-clinic"
        )
        clinic_today = clinic_time.get_clinic_now().date()

        exp_item = client.post(
            "/api/v1/inventory/items",
            json={
                "name": "Azithromycin 500mg",
                "category": "Medicines",
                "unit": "Strip",
                "min_stock_threshold": "5",
                "is_expiry_controlled": True,
            },
            headers=headers,
        ).json()

        b1_id = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": exp_item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "10",
                "purchase_price_paise": 500,
                "expiry_date": (clinic_today + timedelta(days=60)).isoformat(),
                "batch_number": "EXP-1",
            },
            headers=headers,
        ).json()["batch"]["id"]

        client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": exp_item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "4",
                "purchase_price_paise": 500,
                "expiry_date": (clinic_today + timedelta(days=90)).isoformat(),
                "batch_number": "EXP-2",
            },
            headers=headers,
        )

        non_exp_item = client.post(
            "/api/v1/inventory/items",
            json={
                "name": "Cotton Roll",
                "category": "Medical Consumables",
                "unit": "Roll",
                "is_expiry_controlled": False,
            },
            headers=headers,
        ).json()
        b3_id = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": non_exp_item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "6",
                "purchase_price_paise": 300,
                "expiry_date": (clinic_today + timedelta(days=30)).isoformat(),
                "batch_number": "NON-EXP-3",
            },
            headers=headers,
        ).json()["batch"]["id"]

        # (a) Clearing expiry_date on expiry-controlled item fails with 422
        r_clear_blocked = client.patch(
            f"/api/v1/inventory/batches/{b1_id}",
            json={"expiry_date": None},
            headers=headers,
        )
        assert r_clear_blocked.status_code == 422
        assert (
            db_session.query(AuditEvent)
            .filter(
                AuditEvent.tenant_id == tenant.id,
                AuditEvent.action == "INVENTORY_BATCH_UPDATED",
            )
            .count()
            == 0
        )

        # (b) Moving Batch 1 to expired yesterday flips item to LOW_STOCK and shifts nearest_expiry_date to Batch 2
        r_expired = client.patch(
            f"/api/v1/inventory/batches/{b1_id}",
            json={"expiry_date": (clinic_today - timedelta(days=1)).isoformat()},
            headers=headers,
        )
        assert r_expired.status_code == 200, r_expired.text
        d_exp = r_expired.json()
        assert d_exp["batch"]["is_expired"] is True
        assert Decimal(d_exp["item"]["expired_quantity"]) == Decimal("10.000")
        assert Decimal(d_exp["item"]["usable_quantity"]) == Decimal("4.000")
        assert d_exp["item"]["nearest_expiry_date"] == (
            clinic_today + timedelta(days=90)
        ).isoformat()
        assert d_exp["item"]["stock_status"] == "LOW_STOCK"

        # (c) Moving Batch 1 to +5d marks expiring_soon and restores IN_STOCK
        soon_date = (clinic_today + timedelta(days=5)).isoformat()
        r_soon = client.patch(
            f"/api/v1/inventory/batches/{b1_id}",
            json={"expiry_date": soon_date},
            headers=headers,
        )
        assert r_soon.status_code == 200, r_soon.text
        d_soon = r_soon.json()
        assert d_soon["batch"]["is_expired"] is False
        assert d_soon["batch"]["is_expiring_soon"] is True
        assert Decimal(d_soon["item"]["usable_quantity"]) == Decimal("14.000")
        assert Decimal(d_soon["item"]["expired_quantity"]) == Decimal("0.000")
        assert Decimal(d_soon["item"]["expiring_soon_quantity"]) == Decimal("10.000")
        assert d_soon["item"]["nearest_expiry_date"] == soon_date
        assert d_soon["item"]["stock_status"] == "IN_STOCK"

        # (d) Clearing expiry_date on non-expiry-controlled item succeeds
        r_non_exp = client.patch(
            f"/api/v1/inventory/batches/{b3_id}",
            json={"expiry_date": None},
            headers=headers,
        )
        assert r_non_exp.status_code == 200, r_non_exp.text
        assert r_non_exp.json()["batch"]["expiry_date"] is None
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


def test_patch_batch_rejects_invalid_payloads_and_unknown_batch(client, db_session):
    """TC-4.5: PATCH /batches/{batch_id} rejects invalid/empty/extra payloads and unknown IDs atomically."""
    _doctor, tenant, headers = _setup_owner(
        db_session, email="batch.invalid@example.com", slug="batch-invalid-clinic"
    )
    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Surgical Gloves",
            "category": "Medical Consumables",
            "unit": "Pair",
            "is_expiry_controlled": False,
        },
        headers=headers,
    ).json()
    batch = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "15",
            "purchase_price_paise": 800,
            "batch_number": "GLV-1",
            "supplier": "GloveCo",
        },
        headers=headers,
    ).json()["batch"]

    for bad_body in (
        {},
        {"remaining_quantity": "99"},
        {"initial_quantity": "0"},
        {"initial_quantity": "-5"},
        {"initial_quantity": None},
        {"received_date": None},
        {"purchase_price_paise": None},
        {"purchase_price_paise": -5},
    ):
        resp = client.patch(
            f"/api/v1/inventory/batches/{batch['id']}",
            json=bad_body,
            headers=headers,
        )
        assert resp.status_code == 422

    r_missing = client.patch(
        f"/api/v1/inventory/batches/{uuid.uuid4()}",
        json={"supplier": "Ghost"},
        headers=headers,
    )
    assert r_missing.status_code == 404

    db_batch = db_session.get(InventoryBatch, uuid.UUID(batch["id"]))
    assert db_batch is not None
    assert db_batch.batch_number == "GLV-1"
    assert db_batch.supplier == "GloveCo"
    assert db_batch.purchase_price_paise == 800
    assert float(db_batch.remaining_quantity) == 15.0
    assert (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_BATCH_UPDATED",
        )
        .count()
        == 0
    )


def test_patch_batch_edits_initial_quantity_and_received_date_with_audit_and_guard(
    client, db_session
):
    """Owner can correct received quantity and received_date on a stock-added batch with immutable ledger audit and consumed-stock guard."""
    _doctor, tenant, headers = _setup_owner(
        db_session, email="batch.qty.edit@example.com", slug="batch-qty-edit-clinic"
    )
    today = clinic_time.get_clinic_now().date()
    exp_date = (today + timedelta(days=120)).isoformat()

    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Metformin 500mg",
            "category": "Medicines",
            "unit": "Strip",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    recv = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "20",
            "purchase_price_paise": 2500,
            "expiry_date": exp_date,
            "received_date": (today - timedelta(days=1)).isoformat(),
            "batch_number": "MET-1",
            "supplier": "PharmaCo",
            "invoice_number": "INV-500",
        },
        headers=headers,
    )
    assert recv.status_code == 201
    batch_id = recv.json()["batch"]["id"]

    # Dispatch 6 units -> remaining becomes 14 (used = 6)
    disp = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "6"}]},
        headers=headers,
    )
    assert disp.status_code == 201

    # (a) Reject reducing initial_quantity below already-used 6 units -> 409 Conflict
    r_too_low = client.patch(
        f"/api/v1/inventory/batches/{batch_id}",
        json={"initial_quantity": "4"},
        headers=headers,
    )
    assert r_too_low.status_code == 409
    assert "6 Strip already used" in r_too_low.json()["detail"]

    # (b) Correct initial_quantity from 20 -> 10 (remaining 14 -> 4) and update received_date
    new_recv_date = (today - timedelta(days=3)).isoformat()
    r_fix = client.patch(
        f"/api/v1/inventory/batches/{batch_id}",
        json={
            "initial_quantity": "10",
            "received_date": new_recv_date,
            "purchase_price_paise": 2200,
        },
        headers=headers,
    )
    assert r_fix.status_code == 200, r_fix.text
    fixed = r_fix.json()
    assert fixed["batch"]["initial_quantity"] == "10.000"
    assert fixed["batch"]["remaining_quantity"] == "4.000"
    assert fixed["batch"]["purchase_price_paise"] == 2200
    assert fixed["item"]["usable_quantity"] == "4.000"

    # Ledger has STOCK_RECEIVED (+20), STOCK_DISPATCHED (-6), and STOCK_ADJUSTMENT (-10)
    tx_list = client.get(
        f"/api/v1/inventory/items/{item['id']}/transactions",
        headers=headers,
    ).json()["items"]
    assert len(tx_list) == 3
    latest_tx = tx_list[0]
    assert latest_tx["transaction_type"] == "STOCK_ADJUSTMENT"
    assert latest_tx["quantity_delta"] == "-10.000"
    assert latest_tx["balance_after_batch"] == "4.000"
    assert "20 -> 10 Strip" in latest_tx["reason"]

    audit = (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_BATCH_UPDATED",
        )
        .one()
    )
    assert audit.metadata_json["changes"]["initial_quantity"] == {
        "before": "20.000",
        "after": "10.000",
    }
    assert audit.metadata_json["changes"]["remaining_quantity"] == {
        "before": "14.000",
        "after": "4.000",
    }
    assert audit.metadata_json["changes"]["received_date"]["after"] == new_recv_date
