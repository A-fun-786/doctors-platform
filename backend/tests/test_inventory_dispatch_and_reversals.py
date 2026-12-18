"""Unit, integration, concurrency, and history filter tests for Phase 3 inventory dispatch and reversals."""

from __future__ import annotations

import concurrent.futures
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import uuid

from fastapi import HTTPException
from pydantic import TypeAdapter, ValidationError
import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core import time as clinic_time
from app.core.config import get_settings
from app.core.security import create_access_token, hash_password
from app.models.audit_event import AuditEvent
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.inventory import InventoryBatch, InventoryItem, InventoryTransaction
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.inventory import (
    InventoryDispatchRequest,
    InventoryTransactionDirectionFilter,
    InventoryTransactionReverseRequest,
)
from app.services import inventory_service
from tests.conftest import test_engine


def _setup_owner_and_pharmacist(
    db_session,
    *,
    email: str = "disp.owner@example.com",
    slug: str = "disp-clinic",
):
    owner = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name="Dr. Dispatch Owner",
        auth_provider="email",
        hashed_password=hash_password("StrongPass@123"),
        is_active=True,
        email_verified=True,
        onboarding_completed=True,
    )
    db_session.add(owner)
    db_session.flush()
    tenant = Tenant(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        slug=slug,
        clinic_name=f"Clinic {slug}",
        status="active",
    )
    db_session.add(tenant)
    db_session.flush()

    pharmacist = StaffMember(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        full_name="Pharmacist Meera",
        username=f"meera.{uuid.uuid4().hex[:6]}@{slug}.gosmartclinic.com",
        role="Pharmacist",
        department="Pharmacy",
        can_login=True,
        can_manage_inventory=True,
        must_change_password=False,
        hashed_password=hash_password("StrongPass@123"),
        status="active",
        token_version=1,
    )
    db_session.add(pharmacist)
    db_session.commit()

    owner_token = create_access_token(
        subject=str(owner.id),
        token_version=owner.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
    )
    pharm_token = create_access_token(
        subject=str(pharmacist.id),
        token_version=pharmacist.token_version,
        tenant_id=str(tenant.id),
        scope="tenant",
        claims={"user_type": "staff", "doctor_id": str(owner.id)},
    )
    return (
        owner,
        tenant,
        pharmacist,
        {"Authorization": f"Bearer {owner_token}"},
        {"Authorization": f"Bearer {pharm_token}"},
    )


def _create_item(client, headers, *, name: str, is_expiry_controlled: bool = True):
    res = client.post(
        "/api/v1/inventory/items",
        json={
            "name": name,
            "category": "Medicines",
            "unit": "Strip",
            "min_stock_threshold": "2",
            "is_expiry_controlled": is_expiry_controlled,
        },
        headers=headers,
    )
    assert res.status_code == 201
    return res.json()


def _receive_batch(
    client,
    headers,
    *,
    item_id: str,
    quantity: str,
    expiry_date: str | None = None,
    batch_number: str | None = None,
    purchase_price_paise: int = 1000,
    transaction_type: str = "STOCK_RECEIVED",
):
    payload: dict = {
        "item_id": item_id,
        "transaction_type": transaction_type,
        "quantity": quantity,
        "purchase_price_paise": purchase_price_paise,
    }
    if expiry_date is not None:
        payload["expiry_date"] = expiry_date
    if batch_number is not None:
        payload["batch_number"] = batch_number
    res = client.post("/api/v1/inventory/stock/receive", json=payload, headers=headers)
    assert res.status_code == 201
    return res.json()


# ---------------------------------------------------------------------------
# TC-3.1: Schema validation for dispatch, reversal, and history direction
# ---------------------------------------------------------------------------


def test_dispatch_reversal_and_direction_schema_validation():
    """TC-3.1: Valid & invalid payloads for dispatch, reversal, and direction filter."""
    item_a = uuid.uuid4()
    item_b = uuid.uuid4()

    valid_dispatch = InventoryDispatchRequest(
        items=[
            {"item_id": item_a, "quantity": Decimal("2.500")},
            {"item_id": item_b, "quantity": Decimal("1")},
        ],
        reference_number="  RX-104  ",
        reason="  OPD dispensing  ",
        notes="   ",
    )
    assert len(valid_dispatch.items) == 2
    assert valid_dispatch.reference_number == "RX-104"
    assert valid_dispatch.reason == "OPD dispensing"
    assert valid_dispatch.notes is None

    max_items = [{"item_id": uuid.uuid4(), "quantity": "1"} for _ in range(100)]
    assert len(InventoryDispatchRequest(items=max_items).items) == 100

    for bad_dispatch in (
        {"items": []},
        {"items": [{"item_id": uuid.uuid4(), "quantity": "1"} for _ in range(101)]},
        {"items": [{"item_id": item_a, "quantity": "1"}, {"item_id": item_a, "quantity": "2"}]},
        {"items": [{"item_id": item_a, "quantity": "0"}]},
        {"items": [{"item_id": item_a, "quantity": "-1"}]},
        {"items": [{"item_id": item_a, "quantity": "1.2345"}]},
    ):
        with pytest.raises(ValidationError):
            InventoryDispatchRequest(**bad_dispatch)

    rev_full = InventoryTransactionReverseRequest(reason="  Patient declined  ")
    assert rev_full.return_quantity is None
    assert rev_full.reason == "Patient declined"

    rev_partial = InventoryTransactionReverseRequest(
        return_quantity=Decimal("3.125"),
        reason="Strip count corrected",
    )
    assert rev_partial.return_quantity == Decimal("3.125")

    for bad_rev in (
        {"return_quantity": "0", "reason": "Valid reason"},
        {"return_quantity": "-2", "reason": "Valid reason"},
        {"return_quantity": "1.1234", "reason": "Valid reason"},
        {"reason": ""},
        {"reason": "   "},
        {"reason": "x" * 256},
    ):
        with pytest.raises(ValidationError):
            InventoryTransactionReverseRequest(**bad_rev)

    direction_adapter = TypeAdapter(InventoryTransactionDirectionFilter)
    for valid_dir in ("all", "dispatched", "added", "returns", "adjustments"):
        assert direction_adapter.validate_python(valid_dir) == valid_dir
    with pytest.raises(ValidationError):
        direction_adapter.validate_python("unknown")


# ---------------------------------------------------------------------------
# TC-3.2: Multi-item FEFO batch splitting & clinic-today expiry boundary
# ---------------------------------------------------------------------------


def test_multi_item_fefo_dispatch_splits_batches_and_respects_clinic_today(
    client, db_session, monkeypatch
):
    """TC-3.2: Automatic FEFO splits batches, ignores expired/empty, and logs audit."""
    monkeypatch.setenv("CLINIC_TIMEZONE", "Asia/Kolkata")
    get_settings.cache_clear()
    try:
        # 2026-06-15 20:00 UTC == 2026-06-16 01:30 IST -> clinic_today = 2026-06-16
        fixed_utc = datetime(2026, 6, 15, 20, 0, 0, tzinfo=timezone.utc)
        monkeypatch.setattr(
            clinic_time,
            "get_clinic_now",
            lambda now=None: (now or fixed_utc).astimezone(clinic_time.get_clinic_timezone()),
        )
        clinic_today = date(2026, 6, 16)

        _owner, tenant, pharmacist, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
            db_session, email="fefo.owner@example.com", slug="fefo-clinic"
        )
        item1 = _create_item(client, owner_hdrs, name="Amoxicillin 500mg", is_expiry_controlled=False)
        item2 = _create_item(client, owner_hdrs, name="Surgical Gloves", is_expiry_controlled=False)

        # Item 1 batches:
        # Expired yesterday (qty 5)
        b_expired = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="5",
            expiry_date=(clinic_today - timedelta(days=1)).isoformat(),
            batch_number="EXP-1",
        )["batch"]
        # Empty batch (qty 2, then fully deducted via adjust)
        b_empty = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="2",
            expiry_date=(clinic_today + timedelta(days=2)).isoformat(),
            batch_number="EMPTY-1",
        )["batch"]
        adj_empty = client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item1["id"],
                "batch_id": b_empty["id"],
                "transaction_type": "STOCK_ADJUSTMENT",
                "quantity_delta": "-2",
                "reason": "Clear empty batch",
            },
            headers=owner_hdrs,
        )
        assert adj_empty.status_code == 200

        # Batch A: expires clinic_today (usable), qty 4, price 1000
        b_a = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="4",
            expiry_date=clinic_today.isoformat(),
            batch_number="BATCH-A",
            purchase_price_paise=1000,
        )["batch"]
        # Batch B: expires +30d, earlier received_at, qty 3, price 1200
        b_b = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="3",
            expiry_date=(clinic_today + timedelta(days=30)).isoformat(),
            batch_number="BATCH-B",
            purchase_price_paise=1200,
        )["batch"]
        # Batch C: expires +30d, later received_at, qty 5
        b_c = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="5",
            expiry_date=(clinic_today + timedelta(days=30)).isoformat(),
            batch_number="BATCH-C",
            purchase_price_paise=1300,
        )["batch"]
        # Batch D: no expiry, qty 5 (must be last after dated batches)
        b_d = _receive_batch(
            client,
            owner_hdrs,
            item_id=item1["id"],
            quantity="5",
            expiry_date=None,
            batch_number="BATCH-D",
            purchase_price_paise=900,
        )["batch"]

        # Deterministic tie-break on received_at between Batch B and Batch C
        db_b = db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(b_b["id"])).one()
        db_c = db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(b_c["id"])).one()
        db_b.received_at = datetime(2026, 6, 1, 9, 0, tzinfo=timezone.utc)
        db_c.received_at = datetime(2026, 6, 1, 10, 0, tzinfo=timezone.utc)
        db_session.commit()

        # Item 2 Batch E: no expiry, qty 8
        b_e = _receive_batch(
            client,
            owner_hdrs,
            item_id=item2["id"],
            quantity="8",
            expiry_date=None,
            batch_number="BATCH-E",
            purchase_price_paise=500,
        )["batch"]

        res = client.post(
            "/api/v1/inventory/dispatch",
            json={
                "items": [
                    {"item_id": item1["id"], "quantity": "10"},
                    {"item_id": item2["id"], "quantity": "3"},
                ],
                "reference_number": "RX-2026-01",
                "reason": "Counter pickup",
                "notes": "OPD window 2",
            },
            headers=pharm_hdrs,
        )
        assert res.status_code == 201
        body = res.json()
        group_id = body["dispatch_group_id"]
        assert len(body["transactions"]) == 4
        assert all(tx["transaction_type"] == "STOCK_DISPATCHED" for tx in body["transactions"])
        assert all(tx["dispatch_group_id"] == group_id for tx in body["transactions"])
        assert all(tx["reason"] == "Counter pickup — OPD window 2" for tx in body["transactions"])
        assert all(tx["performed_by_role"] == "Pharmacist" for tx in body["transactions"])
        assert all(tx["performed_by_id"] == str(pharmacist.id) for tx in body["transactions"])
        assert all(tx["reversal_status"] == "ACTIVE" for tx in body["transactions"])

        splits = [(tx["batch_id"], float(tx["quantity_delta"])) for tx in body["transactions"]]
        assert splits == [
            (b_a["id"], -4.0),
            (b_b["id"], -3.0),
            (b_c["id"], -3.0),
            (b_e["id"], -3.0),
        ]

        # Item aggregations reflect exact usable stock (Item1: 2+5 = 7, Item2: 5)
        items_by_id = {it["id"]: it for it in body["items"]}
        assert float(items_by_id[item1["id"]]["usable_quantity"]) == 7.0
        assert float(items_by_id[item1["id"]]["expired_quantity"]) == 5.0
        assert float(items_by_id[item2["id"]]["usable_quantity"]) == 5.0

        # Untouched batches verify FEFO ordering
        db_session.expire_all()
        assert float(db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(b_expired["id"])).one().remaining_quantity) == 5.0
        assert float(db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(b_empty["id"])).one().remaining_quantity) == 0.0
        assert float(db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(b_d["id"])).one().remaining_quantity) == 5.0

        audit = (
            db_session.query(AuditEvent)
            .filter(
                AuditEvent.tenant_id == tenant.id,
                AuditEvent.action == "INVENTORY_STOCK_DISPATCHED",
            )
            .one()
        )
        assert audit.actor_id == pharmacist.id
        assert audit.metadata_json["dispatch_group_id"] == group_id
    finally:
        get_settings.cache_clear()


# ---------------------------------------------------------------------------
# TC-3.3: Atomic multi-item dispatch rollback on failure
# ---------------------------------------------------------------------------


def test_atomic_multi_item_dispatch_rollback_on_shortage_inactive_missing_duplicate(
    client, db_session
):
    """TC-3.3: Shortage, expired-only, inactive, missing, or duplicate items roll back atomically."""
    _owner, tenant, _pharm, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
        db_session, email="rollback.owner@example.com", slug="rollback-clinic"
    )
    today = clinic_time.get_clinic_now().date()
    item1 = _create_item(client, owner_hdrs, name="Item One", is_expiry_controlled=False)
    _receive_batch(client, owner_hdrs, item_id=item1["id"], quantity="10", batch_number="I1-B1")

    # (a) Item 2a: 5 total stock where 3 expired -> usable = 2, request 4 -> 409
    item2a = _create_item(client, owner_hdrs, name="Item Two-A", is_expiry_controlled=False)
    _receive_batch(
        client,
        owner_hdrs,
        item_id=item2a["id"],
        quantity="3",
        expiry_date=(today - timedelta(days=2)).isoformat(),
        batch_number="I2A-EXP",
    )
    _receive_batch(
        client,
        owner_hdrs,
        item_id=item2a["id"],
        quantity="2",
        expiry_date=(today + timedelta(days=10)).isoformat(),
        batch_number="I2A-OK",
    )

    # (b) Item 2b: 0 usable stock -> 409
    item2b = _create_item(client, owner_hdrs, name="Item Two-B", is_expiry_controlled=False)

    # (c) Item 2c: inactive -> 400
    item2c = _create_item(client, owner_hdrs, name="Item Two-C", is_expiry_controlled=False)
    _receive_batch(client, owner_hdrs, item_id=item2c["id"], quantity="10", batch_number="I2C-OK")
    assert (
        client.patch(
            f"/api/v1/inventory/items/{item2c['id']}",
            json={"is_active": False},
            headers=owner_hdrs,
        ).status_code
        == 200
    )

    cases = [
        (
            [
                {"item_id": item1["id"], "quantity": "3"},
                {"item_id": item2a["id"], "quantity": "4"},
            ],
            (409,),
        ),
        (
            [
                {"item_id": item1["id"], "quantity": "3"},
                {"item_id": item2b["id"], "quantity": "1"},
            ],
            (409,),
        ),
        (
            [
                {"item_id": item1["id"], "quantity": "3"},
                {"item_id": item2c["id"], "quantity": "1"},
            ],
            (400, 404),
        ),
        (
            [
                {"item_id": item1["id"], "quantity": "3"},
                {"item_id": str(uuid.uuid4()), "quantity": "1"},
            ],
            (404,),
        ),
        (
            [
                {"item_id": item1["id"], "quantity": "3"},
                {"item_id": item1["id"], "quantity": "2"},
            ],
            (422,),
        ),
    ]

    for cart_items, expected_statuses in cases:
        res = client.post(
            "/api/v1/inventory/dispatch",
            json={"items": cart_items},
            headers=pharm_hdrs,
        )
        assert res.status_code in expected_statuses

    # Verify zero mutations on Item 1, zero STOCK_DISPATCHED rows, zero dispatch audit events
    item1_detail = client.get(f"/api/v1/inventory/items/{item1['id']}", headers=owner_hdrs).json()
    assert float(item1_detail["usable_quantity"]) == 10.0
    assert (
        db_session.query(InventoryTransaction)
        .filter(
            InventoryTransaction.tenant_id == tenant.id,
            InventoryTransaction.transaction_type == "STOCK_DISPATCHED",
        )
        .count()
        == 0
    )
    assert (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_STOCK_DISPATCHED",
        )
        .count()
        == 0
    )


# ---------------------------------------------------------------------------
# TC-3.4: Idempotency across dispatch, reversal, and legacy endpoints
# ---------------------------------------------------------------------------


def test_idempotency_replay_mismatch_blank_key_and_legacy_regression(client, db_session):
    """TC-3.4: Blank key 400, replay identical, mismatch 422 on dispatch, reverse, receive, adjust."""
    _owner, _tenant, _pharm, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
        db_session, email="idem.owner@example.com", slug="idem-clinic"
    )
    item = _create_item(client, owner_hdrs, name="Idempotent Syrup", is_expiry_controlled=False)
    recv = _receive_batch(
        client, owner_hdrs, item_id=item["id"], quantity="20", batch_number="IDEM-01"
    )
    batch_id = recv["batch"]["id"]

    # Legacy receive idempotency regression
    recv_payload = {
        "item_id": item["id"],
        "transaction_type": "STOCK_RECEIVED",
        "quantity": "5",
        "purchase_price_paise": 500,
    }
    lr1 = client.post(
        "/api/v1/inventory/stock/receive",
        json=recv_payload,
        headers={**owner_hdrs, "Idempotency-Key": "legacy-recv-1"},
    )
    lr2 = client.post(
        "/api/v1/inventory/stock/receive",
        json=recv_payload,
        headers={**owner_hdrs, "Idempotency-Key": "legacy-recv-1"},
    )
    assert lr1.status_code == 201 and lr2.status_code == 201
    assert lr1.json()["transaction"]["id"] == lr2.json()["transaction"]["id"]

    # Legacy adjust idempotency regression
    adj_payload = {
        "item_id": item["id"],
        "batch_id": batch_id,
        "transaction_type": "STOCK_ADJUSTMENT",
        "quantity_delta": "-2",
        "reason": "Sample test",
    }
    la1 = client.post(
        "/api/v1/inventory/stock/adjust",
        json=adj_payload,
        headers={**owner_hdrs, "Idempotency-Key": "legacy-adj-1"},
    )
    la2 = client.post(
        "/api/v1/inventory/stock/adjust",
        json=adj_payload,
        headers={**owner_hdrs, "Idempotency-Key": "legacy-adj-1"},
    )
    assert la1.status_code == 200 and la2.status_code == 200
    assert la1.json()["transaction"]["id"] == la2.json()["transaction"]["id"]

    # Dispatch blank key -> 400
    disp_payload = {
        "items": [{"item_id": item["id"], "quantity": "6"}],
        "reference_number": "RX-IDEM",
    }
    assert (
        client.post(
            "/api/v1/inventory/dispatch",
            json=disp_payload,
            headers={**pharm_hdrs, "Idempotency-Key": "   "},
        ).status_code
        == 400
    )

    # Dispatch replay & mismatch
    d1 = client.post(
        "/api/v1/inventory/dispatch",
        json=disp_payload,
        headers={**pharm_hdrs, "Idempotency-Key": "disp-key-1"},
    )
    d2 = client.post(
        "/api/v1/inventory/dispatch",
        json=disp_payload,
        headers={**pharm_hdrs, "Idempotency-Key": "disp-key-1"},
    )
    assert d1.status_code == 201 and d2.status_code == 201
    assert d1.json()["dispatch_group_id"] == d2.json()["dispatch_group_id"]
    assert d1.json()["transactions"][0]["id"] == d2.json()["transactions"][0]["id"]
    assert float(d2.json()["items"][0]["usable_quantity"]) == 17.0  # 20 + 5 - 2 - 6

    d_mismatch = client.post(
        "/api/v1/inventory/dispatch",
        json={**disp_payload, "items": [{"item_id": item["id"], "quantity": "7"}]},
        headers={**pharm_hdrs, "Idempotency-Key": "disp-key-1"},
    )
    assert d_mismatch.status_code == 422

    # Reverse blank key -> 400, replay & mismatch
    tx_id = d1.json()["transactions"][0]["id"]
    rev_payload = {"return_quantity": "2", "reason": "Returned strip"}
    assert (
        client.post(
            f"/api/v1/inventory/transactions/{tx_id}/reverse",
            json=rev_payload,
            headers={**pharm_hdrs, "Idempotency-Key": "   "},
        ).status_code
        == 400
    )
    rv1 = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json=rev_payload,
        headers={**pharm_hdrs, "Idempotency-Key": "rev-key-1"},
    )
    rv2 = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json=rev_payload,
        headers={**pharm_hdrs, "Idempotency-Key": "rev-key-1"},
    )
    assert rv1.status_code == 200 and rv2.status_code == 200
    assert rv1.json()["reversal_transaction"]["id"] == rv2.json()["reversal_transaction"]["id"]
    assert float(rv2.json()["item"]["usable_quantity"]) == 19.0

    rv_mismatch = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json={"return_quantity": "3", "reason": "Returned strip"},
        headers={**pharm_hdrs, "Idempotency-Key": "rev-key-1"},
    )
    assert rv_mismatch.status_code == 422


# ---------------------------------------------------------------------------
# TC-3.5: Concurrent multi-threaded dispatch prevents negative / partial commits
# ---------------------------------------------------------------------------


def test_concurrent_multi_item_dispatch_prevents_negative_and_partial_commits(tmp_path):
    """TC-3.5: Two concurrent multi-item dispatches -> one 201, one 409, balances at 3.000."""
    db_file = tmp_path / "dispatch_concurrency.db"
    concur_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"timeout": 15, "check_same_thread": False},
        isolation_level="SERIALIZABLE",
    )

    @event.listens_for(concur_engine, "begin")
    def _begin_immediate(conn):
        conn.exec_driver_sql("BEGIN IMMEDIATE")

    Base.metadata.create_all(bind=concur_engine)
    ConcurSession = sessionmaker(autocommit=False, autoflush=False, bind=concur_engine)

    seed_db = ConcurSession()
    try:
        doctor = Doctor(
            id=uuid.uuid4(),
            email="concur.disp@example.com",
            full_name="Dr. Concur",
            auth_provider="email",
            hashed_password=hash_password("StrongPass@123"),
            is_active=True,
            email_verified=True,
            onboarding_completed=True,
        )
        seed_db.add(doctor)
        seed_db.flush()
        tenant = Tenant(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            slug="concur-disp-clinic",
            status="active",
        )
        seed_db.add(tenant)
        seed_db.flush()
        item1 = InventoryItem(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            name="Concur Item 1",
            category="Medicines",
            unit="Strip",
            is_expiry_controlled=False,
            is_active=True,
        )
        item2 = InventoryItem(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            name="Concur Item 2",
            category="Medicines",
            unit="Strip",
            is_expiry_controlled=False,
            is_active=True,
        )
        seed_db.add_all([item1, item2])
        seed_db.flush()
        b1 = InventoryBatch(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            item_id=item1.id,
            initial_quantity=Decimal("10.000"),
            remaining_quantity=Decimal("10.000"),
        )
        b2 = InventoryBatch(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            item_id=item2.id,
            initial_quantity=Decimal("10.000"),
            remaining_quantity=Decimal("10.000"),
        )
        seed_db.add_all([b1, b2])
        seed_db.commit()
        doctor_id = doctor.id
        item1_id = item1.id
        item2_id = item2.id
        b1_id = b1.id
        b2_id = b2.id
    finally:
        seed_db.close()

    def _attempt_dispatch():
        thread_db = ConcurSession()
        try:
            doc = thread_db.query(Doctor).filter(Doctor.id == doctor_id).first()
            doc._is_staff = False
            doc._token_scope = "tenant"
            payload = inventory_service.InventoryDispatchRequest(
                items=[
                    {"item_id": item1_id, "quantity": Decimal("7")},
                    {"item_id": item2_id, "quantity": Decimal("7")},
                ],
                reason="Concurrent counter sale",
            )
            res = inventory_service.dispatch_stock(db=thread_db, current_doctor=doc, payload=payload)
            return ("ok", str(res.dispatch_group_id))
        except HTTPException as exc:
            return ("err", exc.status_code)
        finally:
            thread_db.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(_attempt_dispatch)
        f2 = executor.submit(_attempt_dispatch)
        results = [f1.result(), f2.result()]

    ok_results = [r for r in results if r[0] == "ok"]
    err_results = [r for r in results if r[0] == "err"]
    assert len(ok_results) == 1
    assert err_results == [("err", 409)]

    verify_db = ConcurSession()
    try:
        rb1 = verify_db.query(InventoryBatch).filter(InventoryBatch.id == b1_id).one()
        rb2 = verify_db.query(InventoryBatch).filter(InventoryBatch.id == b2_id).one()
        txs = verify_db.query(InventoryTransaction).filter(InventoryTransaction.doctor_id == doctor_id).all()
        assert rb1.remaining_quantity == Decimal("3.000")
        assert rb2.remaining_quantity == Decimal("3.000")
        assert len(txs) == 2
        assert len({str(tx.dispatch_group_id) for tx in txs}) == 1
    finally:
        verify_db.close()
        concur_engine.dispose()


# ---------------------------------------------------------------------------
# TC-3.6: Partial & sequential full reversal, over-return blocked
# ---------------------------------------------------------------------------


def test_partial_and_sequential_full_reversal_and_over_return_blocked(client, db_session):
    """TC-3.6: Partial + full reversal links child STOCK_RETURN and blocks over-return (409)."""
    _owner, tenant, _pharm, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
        db_session, email="rev.owner@example.com", slug="rev-clinic"
    )
    item = _create_item(client, owner_hdrs, name="Reversible Tablet", is_expiry_controlled=False)
    recv = _receive_batch(
        client, owner_hdrs, item_id=item["id"], quantity="15", batch_number="REV-B1"
    )
    batch_id = recv["batch"]["id"]

    disp = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "10"}], "reference_number": "RX-99"},
        headers=pharm_hdrs,
    )
    assert disp.status_code == 201
    group_id = disp.json()["dispatch_group_id"]
    tx_id = disp.json()["transactions"][0]["id"]
    assert float(disp.json()["items"][0]["usable_quantity"]) == 5.0

    # (a) Partial reversal of 4
    r_part = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json={"return_quantity": "4", "reason": "Wrong strip count"},
        headers=pharm_hdrs,
    )
    assert r_part.status_code == 200
    part_body = r_part.json()
    rev1_id = part_body["reversal_transaction"]["id"]
    assert part_body["reversal_transaction"]["transaction_type"] == "STOCK_RETURN"
    assert float(part_body["reversal_transaction"]["quantity_delta"]) == 4.0
    assert part_body["reversal_transaction"]["parent_transaction_id"] == tx_id
    assert part_body["reversal_transaction"]["dispatch_group_id"] == group_id
    assert float(part_body["batch"]["remaining_quantity"]) == 9.0
    assert float(part_body["original_transaction"]["reversed_quantity"]) == 4.0
    assert float(part_body["original_transaction"]["net_quantity_delta"]) == -6.0
    assert part_body["original_transaction"]["reversal_status"] == "PARTIALLY_REVERSED"
    assert part_body["original_transaction"]["child_reversal_ids"] == [rev1_id]

    assert (
        db_session.query(AuditEvent)
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "INVENTORY_DISPATCH_REVERSED",
        )
        .count()
        == 1
    )

    # (b) Over-return (7 > 6 remaining) -> 409 with no state change
    r_over = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json={"return_quantity": "7", "reason": "Too many"},
        headers=pharm_hdrs,
    )
    assert r_over.status_code == 409
    assert float(
        db_session.query(InventoryBatch).filter(InventoryBatch.id == uuid.UUID(batch_id)).one().remaining_quantity
    ) == 9.0

    # (c) Full remaining reversal (return_quantity omitted -> 6)
    r_full = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json={"reason": "Remaining return"},
        headers=pharm_hdrs,
    )
    assert r_full.status_code == 200
    full_body = r_full.json()
    rev2_id = full_body["reversal_transaction"]["id"]
    assert float(full_body["reversal_transaction"]["quantity_delta"]) == 6.0
    assert float(full_body["batch"]["remaining_quantity"]) == 15.0
    assert float(full_body["original_transaction"]["reversed_quantity"]) == 10.0
    assert float(full_body["original_transaction"]["net_quantity_delta"]) == 0.0
    assert full_body["original_transaction"]["reversal_status"] == "REVERSED"
    assert full_body["original_transaction"]["child_reversal_ids"] == [rev1_id, rev2_id]

    # (d) Subsequent reversal after full -> 409
    r_after = client.post(
        f"/api/v1/inventory/transactions/{tx_id}/reverse",
        json={"reason": "Duplicate reversal"},
        headers=pharm_hdrs,
    )
    assert r_after.status_code == 409


# ---------------------------------------------------------------------------
# TC-3.7: Non-dispatch reversal 400, concurrent double-reversal, /stock/adjust intact
# ---------------------------------------------------------------------------


def test_reversal_rejects_non_dispatch_and_preserves_vendor_stock_return(
    client, db_session, tmp_path
):
    """TC-3.7: Non-dispatch -> 400, unknown -> 404, concurrent double-reverse -> one 200/one 409, /stock/adjust preserved."""
    _owner, _tenant, _pharm, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
        db_session, email="nondisp.owner@example.com", slug="nondisp-clinic"
    )
    item = _create_item(client, owner_hdrs, name="Guard Item", is_expiry_controlled=False)
    recv = _receive_batch(client, owner_hdrs, item_id=item["id"], quantity="20", batch_number="G-1")
    recv_tx_id = recv["transaction"]["id"]
    batch_id = recv["batch"]["id"]

    adj = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item["id"],
            "batch_id": batch_id,
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "-2",
            "reason": "Audit writeoff",
        },
        headers=owner_hdrs,
    )
    assert adj.status_code == 200
    adj_tx_id = adj.json()["transaction"]["id"]

    disp = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "10"}]},
        headers=pharm_hdrs,
    )
    disp_tx_id = disp.json()["transactions"][0]["id"]

    rev = client.post(
        f"/api/v1/inventory/transactions/{disp_tx_id}/reverse",
        json={"return_quantity": "2", "reason": "Partial return"},
        headers=pharm_hdrs,
    )
    assert rev.status_code == 200
    child_return_tx_id = rev.json()["reversal_transaction"]["id"]

    # Non-dispatch rows -> 400
    for bad_tx_id in (recv_tx_id, adj_tx_id, child_return_tx_id):
        res = client.post(
            f"/api/v1/inventory/transactions/{bad_tx_id}/reverse",
            json={"reason": "Invalid target"},
            headers=pharm_hdrs,
        )
        assert res.status_code == 400

    # Unknown UUID -> 404
    assert (
        client.post(
            f"/api/v1/inventory/transactions/{uuid.uuid4()}/reverse",
            json={"reason": "Missing"},
            headers=pharm_hdrs,
        ).status_code
        == 404
    )

    # /stock/adjust vendor STOCK_RETURN contract preserved: positive rejected (422), negative accepted (200)
    assert (
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "batch_id": batch_id,
                "transaction_type": "STOCK_RETURN",
                "quantity_delta": "2",
                "reason": "Invalid positive adjust return",
            },
            headers=owner_hdrs,
        ).status_code
        == 422
    )
    assert (
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "batch_id": batch_id,
                "transaction_type": "STOCK_RETURN",
                "quantity_delta": "-1",
                "reason": "Vendor return",
            },
            headers=owner_hdrs,
        ).status_code
        == 200
    )

    # Concurrent double-reversal race on isolated file-backed SQLite
    db_file = tmp_path / "reverse_concurrency.db"
    concur_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"timeout": 15, "check_same_thread": False},
        isolation_level="SERIALIZABLE",
    )

    @event.listens_for(concur_engine, "begin")
    def _begin_immediate(conn):
        conn.exec_driver_sql("BEGIN IMMEDIATE")

    Base.metadata.create_all(bind=concur_engine)
    ConcurSession = sessionmaker(autocommit=False, autoflush=False, bind=concur_engine)

    seed_db = ConcurSession()
    try:
        doc = Doctor(
            id=uuid.uuid4(),
            email="concur.rev@example.com",
            full_name="Dr. Concur Rev",
            auth_provider="email",
            hashed_password=hash_password("StrongPass@123"),
            is_active=True,
            email_verified=True,
            onboarding_completed=True,
        )
        seed_db.add(doc)
        seed_db.flush()
        ten = Tenant(id=uuid.uuid4(), doctor_id=doc.id, slug="concur-rev", status="active")
        seed_db.add(ten)
        seed_db.flush()
        it = InventoryItem(
            id=uuid.uuid4(),
            doctor_id=doc.id,
            tenant_id=ten.id,
            name="Race Rev Item",
            category="Medicines",
            unit="Strip",
            is_expiry_controlled=False,
            is_active=True,
        )
        seed_db.add(it)
        seed_db.flush()
        bat = InventoryBatch(
            id=uuid.uuid4(),
            doctor_id=doc.id,
            tenant_id=ten.id,
            item_id=it.id,
            initial_quantity=Decimal("10.000"),
            remaining_quantity=Decimal("0.000"),
        )
        seed_db.add(bat)
        seed_db.flush()
        disp_tx = InventoryTransaction(
            id=uuid.uuid4(),
            doctor_id=doc.id,
            tenant_id=ten.id,
            item_id=it.id,
            batch_id=bat.id,
            transaction_type="STOCK_DISPATCHED",
            quantity_delta=Decimal("-10.000"),
            balance_after_batch=Decimal("0.000"),
            performed_by_type="doctor",
            performed_by_id=doc.id,
            performed_by_name="Dr. Concur Rev",
            performed_by_role="Clinic Admin",
        )
        seed_db.add(disp_tx)
        seed_db.commit()
        doc_id, bat_id, target_tx_id = doc.id, bat.id, disp_tx.id
    finally:
        seed_db.close()

    def _attempt_reverse():
        thread_db = ConcurSession()
        try:
            d = thread_db.query(Doctor).filter(Doctor.id == doc_id).first()
            d._is_staff = False
            d._token_scope = "tenant"
            res = inventory_service.reverse_dispatch_transaction(
                db=thread_db,
                current_doctor=d,
                tx_id=target_tx_id,
                payload=InventoryTransactionReverseRequest(
                    return_quantity=Decimal("6"),
                    reason="Concurrent reversal race",
                ),
            )
            return ("ok", float(res.batch.remaining_quantity))
        except HTTPException as exc:
            return ("err", exc.status_code)
        finally:
            thread_db.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(_attempt_reverse)
        f2 = executor.submit(_attempt_reverse)
        outcomes = [f1.result(), f2.result()]

    assert sorted(outcomes) == [("err", 409), ("ok", 6.0)]
    verify_db = ConcurSession()
    try:
        refreshed = verify_db.query(InventoryBatch).filter(InventoryBatch.id == bat_id).one()
        assert float(refreshed.remaining_quantity) == 6.0
    finally:
        verify_db.close()
        concur_engine.dispose()


# ---------------------------------------------------------------------------
# TC-3.8: Reversal summary hydration, legacy NULL role fallback & O(1) queries
# ---------------------------------------------------------------------------


def test_history_reversal_summary_legacy_role_fallback_and_o1_queries(client, db_session):
    """TC-3.8: Reversal summaries, NULL performed_by_role fallback, and O(1) SQL count."""
    owner, tenant, pharmacist, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
        db_session, email="o1.owner@example.com", slug="o1-clinic"
    )
    item = _create_item(client, owner_hdrs, name="O1 Tablet", is_expiry_controlled=False)
    recv = _receive_batch(client, owner_hdrs, item_id=item["id"], quantity="500", batch_number="O1-B1")
    batch_id = uuid.UUID(recv["batch"]["id"])
    item_uuid = uuid.UUID(item["id"])

    # Seed legacy NULL performed_by_role rows directly
    legacy_doc_tx = InventoryTransaction(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        item_id=item_uuid,
        batch_id=batch_id,
        transaction_type="STOCK_RECEIVED",
        quantity_delta=Decimal("5.000"),
        balance_after_batch=Decimal("505.000"),
        performed_by_type="doctor",
        performed_by_id=owner.id,
        performed_by_name="Legacy Owner",
        performed_by_role=None,
    )
    legacy_staff_tx = InventoryTransaction(
        id=uuid.uuid4(),
        doctor_id=owner.id,
        tenant_id=tenant.id,
        item_id=item_uuid,
        batch_id=batch_id,
        transaction_type="STOCK_ADJUSTMENT",
        quantity_delta=Decimal("-1.000"),
        balance_after_batch=Decimal("504.000"),
        performed_by_type="staff",
        performed_by_id=pharmacist.id,
        performed_by_name="Legacy Staff",
        performed_by_role=None,
    )
    db_session.add_all([legacy_doc_tx, legacy_staff_tx])
    db_session.commit()

    def _seed_dispatch_with_reversals(count: int, reversals_each: int):
        for _ in range(count):
            d = client.post(
                "/api/v1/inventory/dispatch",
                json={"items": [{"item_id": item["id"], "quantity": "4"}]},
                headers=pharm_hdrs,
            )
            assert d.status_code == 201
            tx_id = d.json()["transactions"][0]["id"]
            for _r in range(reversals_each):
                rv = client.post(
                    f"/api/v1/inventory/transactions/{tx_id}/reverse",
                    json={"return_quantity": "1", "reason": "Part return"},
                    headers=pharm_hdrs,
                )
                assert rv.status_code == 200

    # Small dataset: 2 dispatch rows (1 unreversed ACTIVE, 1 reversed PARTIALLY_REVERSED + 1 REVERSED)
    d_active = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "3"}]},
        headers=pharm_hdrs,
    ).json()["transactions"][0]["id"]
    d_partial = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "4"}]},
        headers=pharm_hdrs,
    ).json()["transactions"][0]["id"]
    rv_p = client.post(
        f"/api/v1/inventory/transactions/{d_partial}/reverse",
        json={"return_quantity": "1", "reason": "Partial"},
        headers=pharm_hdrs,
    ).json()
    d_full = client.post(
        "/api/v1/inventory/dispatch",
        json={"items": [{"item_id": item["id"], "quantity": "2"}]},
        headers=pharm_hdrs,
    ).json()["transactions"][0]["id"]
    rv_f = client.post(
        f"/api/v1/inventory/transactions/{d_full}/reverse",
        json={"reason": "Full"},
        headers=pharm_hdrs,
    ).json()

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

    small_global, q_global_small = _count_queries(
        lambda: client.get("/api/v1/inventory/transactions", params={"page_size": 100}, headers=owner_hdrs)
    )
    small_item, q_item_small = _count_queries(
        lambda: client.get(
            f"/api/v1/inventory/items/{item['id']}/transactions",
            params={"page_size": 100},
            headers=owner_hdrs,
        )
    )
    assert small_global.status_code == 200 and small_item.status_code == 200

    by_id = {row["id"]: row for row in small_global.json()["items"]}
    assert by_id[str(legacy_doc_tx.id)]["performed_by_role"] == "Clinic Admin"
    assert by_id[str(legacy_staff_tx.id)]["performed_by_role"] == "Staff"
    assert by_id[d_active]["reversal_status"] == "ACTIVE"
    assert float(by_id[d_active]["reversed_quantity"]) == 0.0
    assert float(by_id[d_active]["net_quantity_delta"]) == -3.0
    assert by_id[d_active]["child_reversal_ids"] == []

    assert by_id[d_partial]["reversal_status"] == "PARTIALLY_REVERSED"
    assert float(by_id[d_partial]["reversed_quantity"]) == 1.0
    assert float(by_id[d_partial]["net_quantity_delta"]) == -3.0
    assert by_id[d_partial]["child_reversal_ids"] == [rv_p["reversal_transaction"]["id"]]

    assert by_id[d_full]["reversal_status"] == "REVERSED"
    assert float(by_id[d_full]["reversed_quantity"]) == 2.0
    assert float(by_id[d_full]["net_quantity_delta"]) == 0.0
    assert by_id[d_full]["child_reversal_ids"] == [rv_f["reversal_transaction"]["id"]]

    # Scale up: 20 dispatch rows with 2 child reversals each
    _seed_dispatch_with_reversals(20, 2)

    large_global, q_global_large = _count_queries(
        lambda: client.get("/api/v1/inventory/transactions", params={"page_size": 100}, headers=owner_hdrs)
    )
    large_item, q_item_large = _count_queries(
        lambda: client.get(
            f"/api/v1/inventory/items/{item['id']}/transactions",
            params={"page_size": 100},
            headers=owner_hdrs,
        )
    )
    assert large_global.status_code == 200 and large_item.status_code == 200
    assert q_global_large == q_global_small
    assert q_item_large == q_item_small


# ---------------------------------------------------------------------------
# TC-3.9: Filtered history across clinic timezone, LIKE wildcards, actor, group, direction
# ---------------------------------------------------------------------------


def test_filtered_history_timezone_wildcards_actor_group_and_direction(
    client, db_session, monkeypatch
):
    """TC-3.9: Filter history by clinic-timezone dates, LIKE wildcards, actor, group, and direction."""
    monkeypatch.setenv("CLINIC_TIMEZONE", "Asia/Kolkata")
    get_settings.cache_clear()
    try:
        owner, tenant, pharmacist, owner_hdrs, pharm_hdrs = _setup_owner_and_pharmacist(
            db_session, email="hist.owner@example.com", slug="hist-clinic"
        )
        item = _create_item(client, owner_hdrs, name="History Med", is_expiry_controlled=False)
        b1 = _receive_batch(
            client,
            owner_hdrs,
            item_id=item["id"],
            quantity="50",
            batch_number="B_1",
            transaction_type="OPENING_STOCK",
        )["batch"]
        b2 = _receive_batch(
            client,
            owner_hdrs,
            item_id=item["id"],
            quantity="50",
            batch_number="B91",
            transaction_type="STOCK_RECEIVED",
        )["batch"]

        # Two dispatches across owner & pharmacist with distinct groups
        disp1 = client.post(
            "/api/v1/inventory/dispatch",
            json={"items": [{"item_id": item["id"], "quantity": "5"}], "reason": "50% discount rx"},
            headers=owner_hdrs,
        ).json()
        disp2 = client.post(
            "/api/v1/inventory/dispatch",
            json={"items": [{"item_id": item["id"], "quantity": "4"}], "reason": "500mg counter"},
            headers=pharm_hdrs,
        ).json()
        group1 = disp1["dispatch_group_id"]

        # Reversal STOCK_RETURN (+2) + vendor STOCK_RETURN (-1) + adjustment/damaged/expired
        client.post(
            f"/api/v1/inventory/transactions/{disp1['transactions'][0]['id']}/reverse",
            json={"return_quantity": "2", "reason": "Return \\ box"},
            headers=pharm_hdrs,
        )
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "batch_id": b2["id"],
                "transaction_type": "STOCK_RETURN",
                "quantity_delta": "-1",
                "reason": "Vendor return",
            },
            headers=owner_hdrs,
        )
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "batch_id": b2["id"],
                "transaction_type": "STOCK_ADJUSTMENT",
                "quantity_delta": "1",
                "reason": "Recount +1",
            },
            headers=owner_hdrs,
        )
        client.post(
            "/api/v1/inventory/stock/adjust",
            json={
                "item_id": item["id"],
                "batch_id": b2["id"],
                "transaction_type": "DAMAGED_STOCK",
                "quantity_delta": "-1",
                "reason": "Crushed strip",
            },
            headers=owner_hdrs,
        )

        # Backdate disp1 tx to 2026-05-10T19:00:00Z == 2026-05-11 00:30 IST (clinic date 2026-05-11)
        # Backdate disp2 tx to 2026-05-10T17:00:00Z == 2026-05-10 22:30 IST (clinic date 2026-05-10)
        tx1 = (
            db_session.query(InventoryTransaction)
            .filter(InventoryTransaction.id == uuid.UUID(disp1["transactions"][0]["id"]))
            .one()
        )
        tx2 = (
            db_session.query(InventoryTransaction)
            .filter(InventoryTransaction.id == uuid.UUID(disp2["transactions"][0]["id"]))
            .one()
        )
        tx1.created_at = datetime(2026, 5, 10, 19, 0, 0, tzinfo=timezone.utc)
        tx2.created_at = datetime(2026, 5, 10, 17, 0, 0, tzinfo=timezone.utc)
        db_session.commit()

        # Direction filters partition all transaction types cleanly
        dir_all = client.get("/api/v1/inventory/transactions", params={"direction": "all"}, headers=owner_hdrs).json()
        dir_disp = client.get("/api/v1/inventory/transactions", params={"direction": "dispatched"}, headers=owner_hdrs).json()
        dir_add = client.get("/api/v1/inventory/transactions", params={"direction": "added"}, headers=owner_hdrs).json()
        dir_ret = client.get("/api/v1/inventory/transactions", params={"direction": "returns"}, headers=owner_hdrs).json()
        dir_adj = client.get("/api/v1/inventory/transactions", params={"direction": "adjustments"}, headers=owner_hdrs).json()

        assert dir_disp["total"] == 2
        assert dir_add["total"] == 2
        assert dir_ret["total"] == 2  # positive reversal + negative vendor return
        assert dir_adj["total"] == 2  # STOCK_ADJUSTMENT + DAMAGED_STOCK
        assert dir_all["total"] == dir_disp["total"] + dir_add["total"] + dir_ret["total"] + dir_adj["total"]

        # Literal LIKE wildcard escaping: "50%" matches only disp1 (not "500mg"); "B_1" matches only b1 (not "B91")
        pct_res = client.get("/api/v1/inventory/transactions", params={"search": "50%"}, headers=owner_hdrs).json()
        assert pct_res["total"] == 1
        assert pct_res["items"][0]["id"] == disp1["transactions"][0]["id"]

        underscore_res = client.get(
            f"/api/v1/inventory/items/{item['id']}/transactions",
            params={"search": "B_1"},
            headers=owner_hdrs,
        ).json()
        assert underscore_res["total"] >= 1
        assert all(row["batch_number"] == "B_1" for row in underscore_res["items"])

        slash_res = client.get("/api/v1/inventory/transactions", params={"search": "\\"}, headers=owner_hdrs).json()
        assert slash_res["total"] == 1
        assert slash_res["items"][0]["reason"] == "Return \\ box"

        # Clinic timezone date filter: 2026-05-11 includes tx1 (19:00Z = 00:30 IST) and excludes tx2 (17:00Z = 22:30 IST)
        tz_res = client.get(
            "/api/v1/inventory/transactions",
            params={"date_from": "2026-05-11", "date_to": "2026-05-11"},
            headers=owner_hdrs,
        ).json()
        assert [row["id"] for row in tz_res["items"]] == [disp1["transactions"][0]["id"]]

        # Actor & dispatch_group_id filters
        pharm_res = client.get(
            "/api/v1/inventory/transactions",
            params={"performed_by_id": str(pharmacist.id)},
            headers=owner_hdrs,
        ).json()
        assert pharm_res["total"] == 2
        assert all(row["performed_by_id"] == str(pharmacist.id) for row in pharm_res["items"])

        grp_res = client.get(
            f"/api/v1/inventory/items/{item['id']}/transactions",
            params={"dispatch_group_id": group1},
            headers=owner_hdrs,
        ).json()
        assert grp_res["total"] == 2  # dispatch + its child reversal share dispatch_group_id
        assert all(row["dispatch_group_id"] == group1 for row in grp_res["items"])

        # date.max boundary must not raise OverflowError
        max_date_res = client.get(
            "/api/v1/inventory/transactions",
            params={"date_to": "9999-12-31"},
            headers=owner_hdrs,
        )
        assert max_date_res.status_code == 200
        assert max_date_res.json()["total"] >= 1

        # Unknown item_id -> 404
        assert (
            client.get(
                f"/api/v1/inventory/items/{uuid.uuid4()}/transactions",
                headers=owner_hdrs,
            ).status_code
            == 404
        )
    finally:
        get_settings.cache_clear()
