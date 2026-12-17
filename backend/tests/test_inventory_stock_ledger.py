"""Integration tests for stock receipts, adjustments, FEFO batches, immutable ledger, and O(1) queries."""

from datetime import timedelta
import uuid

from sqlalchemy import event

from app.core import time as clinic_time
from app.core.security import create_access_token, hash_password
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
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
