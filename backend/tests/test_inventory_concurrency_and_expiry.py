"""Integration and concurrency tests for clinic timezone expiry boundaries, idempotency, and race protection."""

import concurrent.futures
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
import uuid

from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.core import time as clinic_time
from app.core.security import create_access_token, hash_password
from app.models.base import Base
from app.models.doctor import Doctor
from app.models.inventory import InventoryBatch, InventoryItem, InventoryTransaction
from app.models.tenant import Tenant
from app.schemas.inventory import InventoryStockAdjustRequest
from app.services import inventory_service


def _setup_owner(db_session, *, email="concur.owner@example.com", slug="concur-clinic"):
    doctor = Doctor(
        id=uuid.uuid4(),
        email=email,
        full_name="Dr. Concurrency Owner",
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
        clinic_name="Concurrency Clinic",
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


def test_clinic_timezone_expiry_boundary_and_stock_status_transitions(client, db_session, monkeypatch):
    monkeypatch.setenv("CLINIC_TIMEZONE", "Asia/Kolkata")
    from app.core.config import get_settings

    get_settings.cache_clear()
    try:
        # 2026-06-15 20:00 UTC == 2026-06-16 01:30 IST -> clinic_today is 2026-06-16
        fixed_utc = datetime(2026, 6, 15, 20, 0, 0, tzinfo=timezone.utc)
        monkeypatch.setattr(
            clinic_time,
            "get_clinic_now",
            lambda now=None: (now or fixed_utc).astimezone(clinic_time.get_clinic_timezone()),
        )

        _doctor, _tenant, headers = _setup_owner(db_session)

        item = client.post(
            "/api/v1/inventory/items",
            json={
                "name": "Insulin Pen",
                "category": "Medicines",
                "unit": "Piece",
                "min_stock_threshold": "5",
                "is_expiry_controlled": True,
            },
            headers=headers,
        ).json()

        # Batch 1: expired on 2026-06-15 in IST (even though UTC date is 2026-06-15)
        r1 = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "OPENING_STOCK",
                "quantity": "4",
                "purchase_price_paise": 30000,
                "expiry_date": "2026-06-15",
                "batch_number": "IST-EXPIRED",
            },
            headers=headers,
        )
        assert r1.status_code == 201
        assert r1.json()["batch"]["is_expired"] is True
        assert float(r1.json()["item"]["usable_quantity"]) == 0.0
        assert float(r1.json()["item"]["expired_quantity"]) == 4.0
        assert r1.json()["item"]["stock_status"] == "OUT_OF_STOCK"

        # Batch 2: expires today in IST (2026-06-16) -> usable (not expired!) and LOW_STOCK (5 <= 5)
        r2 = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "5",
                "purchase_price_paise": 31000,
                "expiry_date": "2026-06-16",
                "batch_number": "IST-TODAY",
            },
            headers=headers,
        )
        assert r2.status_code == 201
        assert r2.json()["batch"]["is_expired"] is False
        assert r2.json()["batch"]["is_expiring_soon"] is True
        assert float(r2.json()["item"]["usable_quantity"]) == 5.0
        assert float(r2.json()["item"]["expired_quantity"]) == 4.0
        assert r2.json()["item"]["stock_status"] == "LOW_STOCK"

        # Batch 3: expires in 45 days -> IN_STOCK (8 > 5), not expiring_soon
        r3 = client.post(
            "/api/v1/inventory/stock/receive",
            json={
                "item_id": item["id"],
                "transaction_type": "STOCK_RECEIVED",
                "quantity": "3",
                "purchase_price_paise": 32000,
                "expiry_date": "2026-07-31",
                "batch_number": "IST-LATER",
            },
            headers=headers,
        )
        assert r3.status_code == 201
        assert r3.json()["batch"]["is_expiring_soon"] is False
        assert float(r3.json()["item"]["usable_quantity"]) == 8.0
        assert r3.json()["item"]["stock_status"] == "IN_STOCK"

        summary = client.get("/api/v1/inventory/summary", headers=headers).json()
        assert summary["total_items"] == 1
        assert float(summary["total_available_stock"]) == 8.0
        assert float(summary["total_expired_stock"]) == 4.0
        assert summary["in_stock_count"] == 1
        assert summary["expiring_soon_count"] == 1
    finally:
        get_settings.cache_clear()


def test_idempotency_key_replay_and_payload_mismatch_422(client, db_session):
    _doctor, _tenant, headers = _setup_owner(db_session)
    today = clinic_time.get_clinic_now().date()

    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Paracetamol Syrup",
            "category": "Medicines",
            "unit": "Bottle",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    # Blank Idempotency-Key rejected
    blank_res = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "10",
            "purchase_price_paise": 4500,
            "expiry_date": (today.replace(year=today.year + 1)).isoformat(),
        },
        headers={**headers, "Idempotency-Key": "   "},
    )
    assert blank_res.status_code == 400

    receive_payload = {
        "item_id": item["id"],
        "transaction_type": "STOCK_RECEIVED",
        "quantity": "10",
        "purchase_price_paise": 4500,
        "expiry_date": (today.replace(year=today.year + 1)).isoformat(),
        "batch_number": "IDEM-B1",
    }
    r1 = client.post(
        "/api/v1/inventory/stock/receive",
        json=receive_payload,
        headers={**headers, "Idempotency-Key": "recv-key-001"},
    )
    assert r1.status_code == 201
    r2 = client.post(
        "/api/v1/inventory/stock/receive",
        json=receive_payload,
        headers={**headers, "Idempotency-Key": "recv-key-001"},
    )
    assert r2.status_code == 201
    assert r2.json()["batch"]["id"] == r1.json()["batch"]["id"]
    assert r2.json()["transaction"]["id"] == r1.json()["transaction"]["id"]
    assert float(r2.json()["item"]["usable_quantity"]) == 10.0

    # Different payload with same Idempotency-Key -> 422
    mismatch_recv = client.post(
        "/api/v1/inventory/stock/receive",
        json={**receive_payload, "quantity": "20"},
        headers={**headers, "Idempotency-Key": "recv-key-001"},
    )
    assert mismatch_recv.status_code == 422

    # Same idempotency replay & mismatch on POST /stock/adjust
    batch_id = r1.json()["batch"]["id"]
    adjust_payload = {
        "item_id": item["id"],
        "batch_id": batch_id,
        "transaction_type": "STOCK_ADJUSTMENT",
        "quantity_delta": "-3",
        "reason": "Dispensed during audit check",
    }
    a1 = client.post(
        "/api/v1/inventory/stock/adjust",
        json=adjust_payload,
        headers={**headers, "Idempotency-Key": "adj-key-001"},
    )
    assert a1.status_code == 200
    a2 = client.post(
        "/api/v1/inventory/stock/adjust",
        json=adjust_payload,
        headers={**headers, "Idempotency-Key": "adj-key-001"},
    )
    assert a2.status_code == 200
    assert a2.json()["transaction"]["id"] == a1.json()["transaction"]["id"]
    assert float(a2.json()["batch"]["remaining_quantity"]) == 7.0

    mismatch_adj = client.post(
        "/api/v1/inventory/stock/adjust",
        json={**adjust_payload, "quantity_delta": "-4"},
        headers={**headers, "Idempotency-Key": "adj-key-001"},
    )
    assert mismatch_adj.status_code == 422


def test_concurrent_stock_deduction_prevents_negative_balance_and_lost_updates(tmp_path):
    db_file = tmp_path / "inventory_concurrency.db"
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
            email="race.owner@example.com",
            full_name="Dr. Race",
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
            slug="race-clinic",
            status="active",
        )
        seed_db.add(tenant)
        seed_db.flush()
        item = InventoryItem(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            name="Test Vial",
            category="Medicines",
            unit="Vial",
            is_expiry_controlled=False,
            is_active=True,
        )
        seed_db.add(item)
        seed_db.flush()
        batch = InventoryBatch(
            id=uuid.uuid4(),
            doctor_id=doctor.id,
            tenant_id=tenant.id,
            item_id=item.id,
            initial_quantity=Decimal("10.000"),
            remaining_quantity=Decimal("10.000"),
        )
        seed_db.add(batch)
        seed_db.commit()
        doctor_id = doctor.id
        item_id = item.id
        batch_id = batch.id
    finally:
        seed_db.close()

    def _attempt_deduct():
        thread_db = ConcurSession()
        try:
            doc = thread_db.query(Doctor).filter(Doctor.id == doctor_id).first()
            doc._is_staff = False
            doc._token_scope = "tenant"
            payload = InventoryStockAdjustRequest(
                item_id=item_id,
                batch_id=batch_id,
                transaction_type="STOCK_RETURN",
                quantity_delta=Decimal("-7"),
                reason="Concurrent return attempt",
            )
            res = inventory_service.adjust_stock(db=thread_db, current_doctor=doc, payload=payload)
            return ("ok", float(res.batch.remaining_quantity))
        except HTTPException as exc:
            return ("err", exc.status_code)
        finally:
            thread_db.close()

    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
        f1 = executor.submit(_attempt_deduct)
        f2 = executor.submit(_attempt_deduct)
        results = [f1.result(), f2.result()]

    assert sorted(results) == [("err", 400), ("ok", 3.0)]

    verify_db = ConcurSession()
    try:
        refreshed_batch = verify_db.query(InventoryBatch).filter(InventoryBatch.id == batch_id).first()
        tx_count = verify_db.query(InventoryTransaction).filter(InventoryTransaction.batch_id == batch_id).count()
        assert float(refreshed_batch.remaining_quantity) == 3.0
        assert tx_count == 1
    finally:
        verify_db.close()
        concur_engine.dispose()


def test_atomic_sql_guard_blocks_midflight_overdeduction(db_session, monkeypatch):
    doctor, tenant, _headers = _setup_owner(db_session, email="cas@example.com", slug="cas-clinic")
    item = InventoryItem(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        tenant_id=tenant.id,
        name="CAS Syringe",
        category="Medical Consumables",
        unit="Piece",
        is_expiry_controlled=False,
        is_active=True,
    )
    db_session.add(item)
    db_session.flush()
    batch = InventoryBatch(
        id=uuid.uuid4(),
        doctor_id=doctor.id,
        tenant_id=tenant.id,
        item_id=item.id,
        initial_quantity=Decimal("10.000"),
        remaining_quantity=Decimal("10.000"),
    )
    db_session.add(batch)
    db_session.commit()

    real_select = inventory_service._select_target_batch

    def _racing_select(db, doctor_id, item_id, payload, clinic_today):
        selected = real_select(db, doctor_id, item_id, payload, clinic_today)
        # Simulate another concurrent writer deducting 6 after our initial read
        db.query(InventoryBatch).filter(InventoryBatch.id == selected.id).update(
            {InventoryBatch.remaining_quantity: Decimal("4.000")},
            synchronize_session=False,
        )
        db.flush()
        return selected

    monkeypatch.setattr(inventory_service, "_select_target_batch", _racing_select)
    doctor._is_staff = False
    doctor._token_scope = "tenant"

    try:
        inventory_service.adjust_stock(
            db=db_session,
            current_doctor=doctor,
            payload=InventoryStockAdjustRequest(
                item_id=item.id,
                batch_id=batch.id,
                transaction_type="STOCK_ADJUSTMENT",
                quantity_delta=Decimal("-7"),
                reason="Mid-flight race test",
            ),
        )
        assert False, "Expected HTTPException 400 when concurrent deduction left insufficient stock"
    except HTTPException as exc:
        assert exc.status_code == 400


def test_positive_stock_adjustment_autoselect_skips_expired_batches(client, db_session):
    _doctor, _tenant, headers = _setup_owner(
        db_session, email="pos.adj@example.com", slug="pos-adj-clinic"
    )
    today = clinic_time.get_clinic_now().date()
    item = client.post(
        "/api/v1/inventory/items",
        json={
            "name": "Cough Syrup 100ml",
            "category": "Medicines",
            "unit": "Bottle",
            "is_expiry_controlled": True,
        },
        headers=headers,
    ).json()

    # Receive an already-expired batch (earlier expiry_date)
    expired_lot = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "OPENING_STOCK",
            "quantity": "2",
            "purchase_price_paise": 5000,
            "expiry_date": (today - timedelta(days=10)).isoformat(),
            "batch_number": "LOT-OLD-EXPIRED",
        },
        headers=headers,
    )
    assert expired_lot.status_code == 201
    expired_batch_id = expired_lot.json()["batch"]["id"]

    # When only expired batches exist, positive STOCK_ADJUSTMENT with batch_id=None must fail (400)
    only_expired_res = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "3",
            "reason": "Count correction",
        },
        headers=headers,
    )
    assert only_expired_res.status_code == 400

    # Receive a non-expired batch (later expiry_date)
    valid_lot = client.post(
        "/api/v1/inventory/stock/receive",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_RECEIVED",
            "quantity": "4",
            "purchase_price_paise": 5200,
            "expiry_date": (today + timedelta(days=90)).isoformat(),
            "batch_number": "LOT-VALID",
        },
        headers=headers,
    )
    assert valid_lot.status_code == 201
    valid_batch_id = valid_lot.json()["batch"]["id"]

    # Positive STOCK_ADJUSTMENT without batch_id must skip the expired batch and credit the valid lot
    pos_adj = client.post(
        "/api/v1/inventory/stock/adjust",
        json={
            "item_id": item["id"],
            "transaction_type": "STOCK_ADJUSTMENT",
            "quantity_delta": "3",
            "reason": "Found 3 extra valid bottles",
        },
        headers=headers,
    )
    assert pos_adj.status_code == 200
    body = pos_adj.json()
    assert body["batch"]["id"] == valid_batch_id
    assert body["batch"]["id"] != expired_batch_id
    assert float(body["item"]["usable_quantity"]) == 7.0
    assert float(body["item"]["expired_quantity"]) == 2.0
