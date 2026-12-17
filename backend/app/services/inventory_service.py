"""Business logic, O(1) aggregations, concurrency locking, and idempotency for inventory."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, List, Optional, Tuple
import uuid

from fastapi import HTTPException, Request, status
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import time as clinic_time
from app.core.database import set_db_tenant_context
from app.core.logging import get_logger
from app.models.doctor import Doctor
from app.models.inventory import (
    InventoryBatch,
    InventoryCatalogueItem,
    InventoryItem,
    InventoryTransaction,
)
from app.models.tenant import Tenant
from app.schemas.inventory import (
    InventoryBatchListResponse,
    InventoryBatchResponse,
    InventoryCatalogueItemResponse,
    InventoryCatalogueListResponse,
    InventoryItemCreate,
    InventoryItemDetailResponse,
    InventoryItemListResponse,
    InventoryItemResponse,
    InventoryItemUpdate,
    InventoryStockAdjustRequest,
    InventoryStockMutationResponse,
    InventoryStockReceiveRequest,
    InventoryStockStatus,
    InventorySummaryResponse,
    InventoryTransactionListResponse,
    InventoryTransactionResponse,
)
from app.services import idempotency_service
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

logger = get_logger("inventory")

EXPIRING_SOON_DAYS = 30
ENDPOINT_RECEIVE = "POST:/inventory/stock/receive"
ENDPOINT_ADJUST = "POST:/inventory/stock/adjust"


def _to_decimal(value: Any) -> Decimal:
    if value is None:
        return Decimal("0")
    if isinstance(value, Decimal):
        return value
    if isinstance(value, float):
        return Decimal(f"{value:.3f}")
    return Decimal(str(value))


def _utc_now(now: Optional[datetime] = None) -> datetime:
    if now is None:
        return datetime.now(timezone.utc)
    if now.tzinfo is None:
        return now.replace(tzinfo=timezone.utc)
    return now.astimezone(timezone.utc)


def _escape_like(token: str) -> str:
    return token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _resolve_tenant_id(db: Session, current_doctor: Doctor) -> uuid.UUID:
    tenant_id: Optional[uuid.UUID] = None
    if current_doctor.tenant is not None:
        tenant_id = current_doctor.tenant.id
    elif getattr(current_doctor, "_jwt_tenant_id", None) is not None:
        tenant_id = current_doctor._jwt_tenant_id
    else:
        tenant_id = db.scalar(
            select(Tenant.id).where(Tenant.doctor_id == current_doctor.id)
        )
    if tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Clinic workspace is not active.",
        )
    set_db_tenant_context(db, tenant_id)
    return tenant_id


def _resolve_actor(current_doctor: Doctor) -> Tuple[str, uuid.UUID, str, str]:
    if getattr(current_doctor, "_is_staff", False):
        staff = getattr(current_doctor, "_current_staff", None)
        if staff is not None:
            return (
                "staff",
                staff.id,
                (staff.full_name or "Staff")[:120],
                (staff.role or "Staff")[:50],
            )
    return (
        "doctor",
        current_doctor.id,
        (current_doctor.full_name or "Clinic Admin")[:120],
        "Clinic Admin",
    )


def compute_stock_status(
    usable_quantity: Decimal,
    min_stock_threshold: Decimal,
) -> InventoryStockStatus:
    if usable_quantity <= Decimal("0"):
        return "OUT_OF_STOCK"
    if usable_quantity <= min_stock_threshold:
        return "LOW_STOCK"
    return "IN_STOCK"


def _serialize_batch(
    batch: InventoryBatch,
    clinic_today: date,
) -> InventoryBatchResponse:
    soon_cutoff = clinic_today + timedelta(days=EXPIRING_SOON_DAYS)
    is_expired = bool(
        batch.expiry_date is not None and batch.expiry_date < clinic_today
    )
    is_expiring_soon = bool(
        batch.expiry_date is not None
        and not is_expired
        and batch.expiry_date <= soon_cutoff
    )
    return InventoryBatchResponse(
        id=batch.id,
        item_id=batch.item_id,
        batch_number=batch.batch_number,
        expiry_date=batch.expiry_date,
        purchase_price_paise=int(batch.purchase_price_paise or 0),
        supplier=batch.supplier,
        invoice_number=batch.invoice_number,
        initial_quantity=_to_decimal(batch.initial_quantity),
        remaining_quantity=_to_decimal(batch.remaining_quantity),
        received_at=batch.received_at,
        is_expired=is_expired,
        is_expiring_soon=is_expiring_soon,
        created_at=batch.created_at,
        updated_at=batch.updated_at,
    )


def _serialize_transaction(
    tx: InventoryTransaction,
    item_name: Optional[str] = None,
    item_unit: Optional[str] = None,
    batch_number: Optional[str] = None,
    expiry_date: Optional[date] = None,
) -> InventoryTransactionResponse:
    return InventoryTransactionResponse(
        id=tx.id,
        item_id=tx.item_id,
        item_name=item_name,
        item_unit=item_unit,
        batch_id=tx.batch_id,
        batch_number=batch_number,
        expiry_date=expiry_date,
        transaction_type=tx.transaction_type,
        quantity_delta=_to_decimal(tx.quantity_delta),
        balance_after_batch=_to_decimal(tx.balance_after_batch),
        unit_price_paise=tx.unit_price_paise,
        reason=tx.reason,
        reference_number=tx.reference_number,
        performed_by_type=tx.performed_by_type,
        performed_by_id=tx.performed_by_id,
        performed_by_name=tx.performed_by_name,
        created_at=tx.created_at,
    )


def _build_batch_and_tx_subqueries(
    doctor_id: uuid.UUID,
    clinic_today: date,
):
    soon_cutoff = clinic_today + timedelta(days=EXPIRING_SOON_DAYS)

    usable_expr = func.coalesce(
        func.sum(
            case(
                (
                    or_(
                        InventoryBatch.expiry_date.is_(None),
                        InventoryBatch.expiry_date >= clinic_today,
                    ),
                    InventoryBatch.remaining_quantity,
                ),
                else_=0,
            )
        ),
        0,
    ).label("usable_qty")

    expired_expr = func.coalesce(
        func.sum(
            case(
                (
                    and_(
                        InventoryBatch.expiry_date.isnot(None),
                        InventoryBatch.expiry_date < clinic_today,
                    ),
                    InventoryBatch.remaining_quantity,
                ),
                else_=0,
            )
        ),
        0,
    ).label("expired_qty")

    expiring_soon_expr = func.coalesce(
        func.sum(
            case(
                (
                    and_(
                        InventoryBatch.expiry_date.isnot(None),
                        InventoryBatch.expiry_date >= clinic_today,
                        InventoryBatch.expiry_date <= soon_cutoff,
                    ),
                    InventoryBatch.remaining_quantity,
                ),
                else_=0,
            )
        ),
        0,
    ).label("expiring_soon_qty")

    nearest_expiry_expr = func.min(
        case(
            (
                and_(
                    InventoryBatch.remaining_quantity > 0,
                    InventoryBatch.expiry_date.isnot(None),
                    InventoryBatch.expiry_date >= clinic_today,
                ),
                InventoryBatch.expiry_date,
            ),
            else_=None,
        )
    ).label("nearest_expiry_date")

    batch_count_expr = func.count(InventoryBatch.id).label("batch_count")

    batch_agg = (
        select(
            InventoryBatch.item_id.label("item_id"),
            usable_expr,
            expired_expr,
            expiring_soon_expr,
            nearest_expiry_expr,
            batch_count_expr,
        )
        .where(InventoryBatch.doctor_id == doctor_id)
        .group_by(InventoryBatch.item_id)
        .subquery("batch_agg")
    )

    tx_agg = (
        select(
            InventoryTransaction.item_id.label("item_id"),
            func.count(InventoryTransaction.id).label("tx_count"),
        )
        .where(InventoryTransaction.doctor_id == doctor_id)
        .group_by(InventoryTransaction.item_id)
        .subquery("tx_agg")
    )

    return batch_agg, tx_agg


def _serialize_aggregated_item(row: Any) -> InventoryItemResponse:
    item: InventoryItem = row[0]
    usable_qty = _to_decimal(row[1])
    expired_qty = _to_decimal(row[2])
    expiring_soon_qty = _to_decimal(row[3])
    nearest_expiry_date = row[4]
    batch_count = int(row[5] or 0)
    tx_count = int(row[6] or 0)
    threshold = _to_decimal(item.min_stock_threshold)

    return InventoryItemResponse(
        id=item.id,
        doctor_id=item.doctor_id,
        tenant_id=item.tenant_id,
        catalogue_item_id=item.catalogue_item_id,
        name=item.name,
        category=item.category,
        unit=item.unit,
        brand=item.brand,
        sku=item.sku,
        min_stock_threshold=threshold,
        is_expiry_controlled=bool(item.is_expiry_controlled),
        description=item.description,
        generic_name=item.generic_name,
        composition=item.composition,
        strength=item.strength,
        formulation=item.formulation,
        is_active=bool(item.is_active),
        usable_quantity=usable_qty,
        expired_quantity=expired_qty,
        total_quantity=usable_qty + expired_qty,
        expiring_soon_quantity=expiring_soon_qty,
        stock_status=compute_stock_status(usable_qty, threshold),
        nearest_expiry_date=nearest_expiry_date,
        batch_count=batch_count,
        transaction_count=tx_count,
        created_at=item.created_at,
        updated_at=item.updated_at,
    )


def _fetch_aggregated_item_row(
    db: Session,
    doctor_id: uuid.UUID,
    item_id: uuid.UUID,
    clinic_today: date,
) -> Optional[Any]:
    batch_agg, tx_agg = _build_batch_and_tx_subqueries(doctor_id, clinic_today)
    return (
        db.query(
            InventoryItem,
            func.coalesce(batch_agg.c.usable_qty, 0),
            func.coalesce(batch_agg.c.expired_qty, 0),
            func.coalesce(batch_agg.c.expiring_soon_qty, 0),
            batch_agg.c.nearest_expiry_date,
            func.coalesce(batch_agg.c.batch_count, 0),
            func.coalesce(tx_agg.c.tx_count, 0),
        )
        .outerjoin(batch_agg, batch_agg.c.item_id == InventoryItem.id)
        .outerjoin(tx_agg, tx_agg.c.item_id == InventoryItem.id)
        .filter(InventoryItem.doctor_id == doctor_id, InventoryItem.id == item_id)
        .first()
    )


def list_catalogue(
    db: Session,
    current_doctor: Doctor,
    q: Optional[str] = None,
    category: Optional[str] = None,
    page: int = 1,
    page_size: int = 20,
) -> InventoryCatalogueListResponse:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    query = db.query(InventoryCatalogueItem)

    if category:
        query = query.filter(InventoryCatalogueItem.category == category)

    if q and q.strip():
        for token in q.strip().lower().split():
            escaped = _escape_like(token)
            query = query.filter(
                InventoryCatalogueItem.search_text.like(f"%{escaped}%", escape="\\")
            )

    total = int(query.with_entities(func.count(InventoryCatalogueItem.id)).scalar() or 0)
    offset = max(0, (page - 1) * page_size)
    rows = (
        query.order_by(
            InventoryCatalogueItem.name.asc(),
            InventoryCatalogueItem.catalogue_code.asc(),
        )
        .offset(offset)
        .limit(page_size)
        .all()
    )

    existing_by_cat_id: dict[uuid.UUID, uuid.UUID] = {}
    if rows:
        cat_ids = [row.id for row in rows]
        set_db_tenant_context(db, tenant_id)
        linked_rows = (
            db.query(
                InventoryItem.catalogue_item_id,
                InventoryItem.id,
                InventoryItem.is_active,
            )
            .filter(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.catalogue_item_id.in_(cat_ids),
            )
            .order_by(InventoryItem.is_active.desc(), InventoryItem.created_at.asc())
            .all()
        )
        for cat_id, item_id, _is_active in linked_rows:
            if cat_id is not None and cat_id not in existing_by_cat_id:
                existing_by_cat_id[cat_id] = item_id

    items = []
    for row in rows:
        dto = InventoryCatalogueItemResponse.model_validate(row)
        existing_id = existing_by_cat_id.get(row.id)
        dto.already_added = existing_id is not None
        dto.existing_item_id = existing_id
        items.append(dto)

    return InventoryCatalogueListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
    )


def get_summary(
    db: Session,
    current_doctor: Doctor,
    now: Optional[datetime] = None,
) -> InventorySummaryResponse:
    _resolve_tenant_id(db, current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    batch_agg, _ = _build_batch_and_tx_subqueries(current_doctor.id, clinic_today)
    usable_col = func.coalesce(batch_agg.c.usable_qty, 0)
    expired_col = func.coalesce(batch_agg.c.expired_qty, 0)
    expiring_soon_col = func.coalesce(batch_agg.c.expiring_soon_qty, 0)

    row = (
        db.query(
            func.coalesce(
                func.sum(case((InventoryItem.is_active.is_(True), 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((InventoryItem.is_active.is_(False), 1), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((InventoryItem.is_active.is_(True), usable_col), else_=0)),
                0,
            ),
            func.coalesce(
                func.sum(
                    case((InventoryItem.is_active.is_(True), expired_col), else_=0)
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            and_(
                                InventoryItem.is_active.is_(True),
                                usable_col > InventoryItem.min_stock_threshold,
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            and_(
                                InventoryItem.is_active.is_(True),
                                usable_col > 0,
                                usable_col <= InventoryItem.min_stock_threshold,
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            and_(
                                InventoryItem.is_active.is_(True),
                                usable_col <= 0,
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            and_(
                                InventoryItem.is_active.is_(True),
                                expiring_soon_col > 0,
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
        )
        .select_from(InventoryItem)
        .outerjoin(batch_agg, batch_agg.c.item_id == InventoryItem.id)
        .filter(InventoryItem.doctor_id == current_doctor.id)
        .first()
    )

    if row is None:
        return InventorySummaryResponse(
            total_items=0,
            inactive_items=0,
            total_available_stock=Decimal("0"),
            total_expired_stock=Decimal("0"),
            in_stock_count=0,
            low_stock_count=0,
            out_of_stock_count=0,
            expiring_soon_count=0,
        )

    return InventorySummaryResponse(
        total_items=int(row[0] or 0),
        inactive_items=int(row[1] or 0),
        total_available_stock=_to_decimal(row[2]),
        total_expired_stock=_to_decimal(row[3]),
        in_stock_count=int(row[4] or 0),
        low_stock_count=int(row[5] or 0),
        out_of_stock_count=int(row[6] or 0),
        expiring_soon_count=int(row[7] or 0),
    )


def list_items(
    db: Session,
    current_doctor: Doctor,
    search: Optional[str] = None,
    category: Optional[str] = None,
    stock_status: Optional[InventoryStockStatus] = None,
    include_inactive: bool = False,
    page: int = 1,
    page_size: int = 20,
    now: Optional[datetime] = None,
) -> InventoryItemListResponse:
    _resolve_tenant_id(db, current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    batch_agg, tx_agg = _build_batch_and_tx_subqueries(current_doctor.id, clinic_today)
    usable_col = func.coalesce(batch_agg.c.usable_qty, 0)

    query = (
        db.query(
            InventoryItem,
            usable_col,
            func.coalesce(batch_agg.c.expired_qty, 0),
            func.coalesce(batch_agg.c.expiring_soon_qty, 0),
            batch_agg.c.nearest_expiry_date,
            func.coalesce(batch_agg.c.batch_count, 0),
            func.coalesce(tx_agg.c.tx_count, 0),
        )
        .outerjoin(batch_agg, batch_agg.c.item_id == InventoryItem.id)
        .outerjoin(tx_agg, tx_agg.c.item_id == InventoryItem.id)
        .filter(InventoryItem.doctor_id == current_doctor.id)
    )

    if not include_inactive:
        query = query.filter(InventoryItem.is_active.is_(True))

    if category:
        query = query.filter(InventoryItem.category == category)

    if search and search.strip():
        for token in search.strip().lower().split():
            escaped = _escape_like(token)
            pattern = f"%{escaped}%"
            query = query.filter(
                or_(
                    InventoryItem.name.ilike(pattern, escape="\\"),
                    InventoryItem.brand.ilike(pattern, escape="\\"),
                    InventoryItem.generic_name.ilike(pattern, escape="\\"),
                    InventoryItem.composition.ilike(pattern, escape="\\"),
                    InventoryItem.sku.ilike(pattern, escape="\\"),
                )
            )

    if stock_status == "OUT_OF_STOCK":
        query = query.filter(usable_col <= 0)
    elif stock_status == "LOW_STOCK":
        query = query.filter(
            and_(usable_col > 0, usable_col <= InventoryItem.min_stock_threshold)
        )
    elif stock_status == "IN_STOCK":
        query = query.filter(usable_col > InventoryItem.min_stock_threshold)

    total = int(query.with_entities(func.count(InventoryItem.id)).scalar() or 0)
    offset = max(0, (page - 1) * page_size)
    rows = (
        query.order_by(
            InventoryItem.is_active.desc(),
            InventoryItem.name.asc(),
            InventoryItem.id.asc(),
        )
        .offset(offset)
        .limit(page_size)
        .all()
    )

    return InventoryItemListResponse(
        items=[_serialize_aggregated_item(row) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
    )


def create_item(
    db: Session,
    current_doctor: Doctor,
    payload: InventoryItemCreate,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryItemResponse:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, _, _ = _resolve_actor(current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()

    if payload.catalogue_item_id is not None:
        catalogue_item = (
            db.query(InventoryCatalogueItem)
            .filter(InventoryCatalogueItem.id == payload.catalogue_item_id)
            .first()
        )
        if catalogue_item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Referenced catalogue item was not found.",
            )

    if payload.sku is not None:
        dup = db.scalar(
            select(InventoryItem.id).where(
                InventoryItem.doctor_id == current_doctor.id,
                func.lower(InventoryItem.sku) == payload.sku.lower(),
            )
        )
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An inventory item with this SKU already exists in your clinic.",
            )

    item = InventoryItem(
        doctor_id=current_doctor.id,
        tenant_id=tenant_id,
        catalogue_item_id=payload.catalogue_item_id,
        name=payload.name,
        category=payload.category,
        unit=payload.unit,
        brand=payload.brand,
        sku=payload.sku,
        min_stock_threshold=payload.min_stock_threshold,
        is_expiry_controlled=payload.is_expiry_controlled,
        description=payload.description,
        generic_name=payload.generic_name,
        composition=payload.composition,
        strength=payload.strength,
        formulation=payload.formulation,
        is_active=True,
    )
    db.add(item)
    try:
        db.flush()
    except IntegrityError as exc:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        err_msg = str(getattr(exc, "orig", exc)).lower()
        if "uq_inventory_items_doctor_sku_lower" in err_msg or "unique" in err_msg or "duplicate" in err_msg:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An inventory item with this SKU already exists in your clinic.",
            )
        raise

    record_audit_event(
        db,
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="INVENTORY_ITEM_CREATED",
        request=request,
        metadata={
            "item_id": str(item.id),
            "name": item.name,
            "category": item.category,
            "unit": item.unit,
            "sku": item.sku,
            "catalogue_item_id": str(item.catalogue_item_id) if item.catalogue_item_id else None,
        },
    )
    db.commit()
    set_db_tenant_context(db, tenant_id)
    row = _fetch_aggregated_item_row(db, current_doctor.id, item.id, clinic_today)
    return _serialize_aggregated_item(row)


def get_item_detail(
    db: Session,
    current_doctor: Doctor,
    item_id: uuid.UUID,
    now: Optional[datetime] = None,
) -> InventoryItemDetailResponse:
    _resolve_tenant_id(db, current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    row = _fetch_aggregated_item_row(db, current_doctor.id, item_id, clinic_today)
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inventory item not found.",
        )

    base = _serialize_aggregated_item(row)
    batches = (
        db.query(InventoryBatch)
        .filter(
            InventoryBatch.doctor_id == current_doctor.id,
            InventoryBatch.item_id == item_id,
        )
        .order_by(
            InventoryBatch.expiry_date.asc().nulls_last(),
            InventoryBatch.received_at.asc(),
            InventoryBatch.id.asc(),
        )
        .all()
    )
    return InventoryItemDetailResponse(
        **base.model_dump(),
        batches=[_serialize_batch(b, clinic_today) for b in batches],
    )


def update_item(
    db: Session,
    current_doctor: Doctor,
    item_id: uuid.UUID,
    payload: InventoryItemUpdate,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryItemDetailResponse:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, _, _ = _resolve_actor(current_doctor)

    item = (
        db.query(InventoryItem)
        .filter(
            InventoryItem.doctor_id == current_doctor.id,
            InventoryItem.id == item_id,
        )
        .first()
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inventory item not found.",
        )

    update_dict = payload.model_dump(exclude_unset=True)
    if "sku" in update_dict and update_dict["sku"] is not None:
        dup = db.scalar(
            select(InventoryItem.id).where(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.id != item.id,
                func.lower(InventoryItem.sku) == update_dict["sku"].lower(),
            )
        )
        if dup is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An inventory item with this SKU already exists in your clinic.",
            )

    was_active = bool(item.is_active)
    for field_name, value in update_dict.items():
        setattr(item, field_name, value)

    if was_active and item.is_active is False:
        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_ITEM_DEACTIVATED",
            request=request,
            metadata={
                "item_id": str(item.id),
                "name": item.name,
            },
        )

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        err_msg = str(getattr(exc, "orig", exc)).lower()
        if "uq_inventory_items_doctor_sku_lower" in err_msg or "unique" in err_msg or "duplicate" in err_msg:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An inventory item with this SKU already exists in your clinic.",
            )
        raise

    set_db_tenant_context(db, tenant_id)
    return get_item_detail(db, current_doctor, item.id, now=now)


def delete_item(
    db: Session,
    current_doctor: Doctor,
    item_id: uuid.UUID,
) -> None:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    lock_doctor_for_scheduling(db, current_doctor.id)

    item = (
        db.query(InventoryItem)
        .filter(
            InventoryItem.doctor_id == current_doctor.id,
            InventoryItem.id == item_id,
        )
        .first()
    )
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inventory item not found.",
        )

    has_tx = db.scalar(
        select(InventoryTransaction.id)
        .where(
            InventoryTransaction.doctor_id == current_doctor.id,
            InventoryTransaction.item_id == item.id,
        )
        .limit(1)
    )
    has_batch = db.scalar(
        select(InventoryBatch.id)
        .where(
            InventoryBatch.doctor_id == current_doctor.id,
            InventoryBatch.item_id == item.id,
        )
        .limit(1)
    )
    if has_tx is not None or has_batch is not None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete an inventory item with stock batches or transaction history. Deactivate it instead.",
        )

    db.delete(item)
    db.commit()
    set_db_tenant_context(db, tenant_id)


def list_batches(
    db: Session,
    current_doctor: Doctor,
    item_id: uuid.UUID,
    include_empty: bool = False,
    now: Optional[datetime] = None,
) -> InventoryBatchListResponse:
    _resolve_tenant_id(db, current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()

    exists = db.scalar(
        select(InventoryItem.id).where(
            InventoryItem.doctor_id == current_doctor.id,
            InventoryItem.id == item_id,
        )
    )
    if exists is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inventory item not found.",
        )

    query = db.query(InventoryBatch).filter(
        InventoryBatch.doctor_id == current_doctor.id,
        InventoryBatch.item_id == item_id,
    )
    if not include_empty:
        query = query.filter(InventoryBatch.remaining_quantity > 0)

    rows = query.order_by(
        InventoryBatch.expiry_date.asc().nulls_last(),
        InventoryBatch.received_at.asc(),
        InventoryBatch.id.asc(),
    ).all()

    return InventoryBatchListResponse(
        items=[_serialize_batch(b, clinic_today) for b in rows],
        total=len(rows),
    )


def list_transactions(
    db: Session,
    current_doctor: Doctor,
    item_id: Optional[uuid.UUID] = None,
    transaction_type: Optional[str] = None,
    page: int = 1,
    page_size: int = 25,
) -> InventoryTransactionListResponse:
    _resolve_tenant_id(db, current_doctor)

    if item_id is not None:
        exists = db.scalar(
            select(InventoryItem.id).where(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.id == item_id,
            )
        )
        if exists is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory item not found.",
            )

    query = (
        db.query(
            InventoryTransaction,
            InventoryItem.name,
            InventoryItem.unit,
            InventoryBatch.batch_number,
            InventoryBatch.expiry_date,
        )
        .join(InventoryItem, InventoryItem.id == InventoryTransaction.item_id)
        .join(InventoryBatch, InventoryBatch.id == InventoryTransaction.batch_id)
        .filter(InventoryTransaction.doctor_id == current_doctor.id)
    )
    if item_id is not None:
        query = query.filter(InventoryTransaction.item_id == item_id)
    if transaction_type:
        query = query.filter(InventoryTransaction.transaction_type == transaction_type)

    total = int(query.with_entities(func.count(InventoryTransaction.id)).scalar() or 0)
    offset = max(0, (page - 1) * page_size)
    rows = (
        query.order_by(
            InventoryTransaction.created_at.desc(),
            InventoryTransaction.id.desc(),
        )
        .offset(offset)
        .limit(page_size)
        .all()
    )

    items = [
        _serialize_transaction(
            tx,
            item_name=item_name,
            item_unit=item_unit,
            batch_number=batch_number,
            expiry_date=expiry_date,
        )
        for tx, item_name, item_unit, batch_number, expiry_date in rows
    ]
    return InventoryTransactionListResponse(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
    )


def _purge_idempotency_best_effort(
    db: Session,
    tenant_id: uuid.UUID,
    now: Optional[datetime] = None,
) -> None:
    try:
        if idempotency_service.maybe_purge_expired_idempotency_records(db=db, now=now) > 0:
            db.commit()
            set_db_tenant_context(db, tenant_id)
    except Exception:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        logger.warning("Best-effort idempotency purge failed", exc_info=True)


def _reserve_idempotency_record(
    db: Session,
    *,
    doctor_id: uuid.UUID,
    tenant_id: uuid.UUID,
    endpoint: str,
    idempotency_key: Optional[str],
    payload: Any,
    status_code: int,
    now: Optional[datetime] = None,
) -> Tuple[Optional[str], Optional[str], Any, Optional[InventoryStockMutationResponse]]:
    """Lookup or reserve an Idempotency-Key record before a stock mutation."""
    normalized_key = idempotency_service.normalize_idempotency_key(idempotency_key)
    if normalized_key is None:
        return None, None, None, None

    request_hash = idempotency_service.compute_request_hash(payload)
    existing = idempotency_service.lookup_idempotency_record(
        db=db,
        doctor_id=doctor_id,
        endpoint=endpoint,
        idempotency_key=normalized_key,
        request_hash=request_hash,
        now=now,
    )
    if existing is not None:
        return (
            normalized_key,
            request_hash,
            None,
            InventoryStockMutationResponse.model_validate(existing.response_body),
        )

    idem_record = idempotency_service.build_idempotency_record(
        doctor_id=doctor_id,
        tenant_id=tenant_id,
        endpoint=endpoint,
        idempotency_key=normalized_key,
        request_hash=request_hash,
        status_code=status_code,
        now=now,
    )
    db.add(idem_record)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        existing = idempotency_service.lookup_idempotency_record(
            db=db,
            doctor_id=doctor_id,
            endpoint=endpoint,
            idempotency_key=normalized_key,
            request_hash=request_hash,
            now=now,
        )
        if existing is not None:
            return (
                normalized_key,
                request_hash,
                None,
                InventoryStockMutationResponse.model_validate(existing.response_body),
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Concurrent request conflict for Idempotency-Key; please retry.",
        )

    return normalized_key, request_hash, idem_record, None


def _recover_idempotency_or_raise_conflict(
    db: Session,
    *,
    doctor_id: uuid.UUID,
    tenant_id: uuid.UUID,
    endpoint: str,
    normalized_key: Optional[str],
    request_hash: Optional[str],
    now: Optional[datetime],
    exc: IntegrityError,
    action_label: str,
    conflict_detail: str,
) -> InventoryStockMutationResponse:
    """Replay a concurrent idempotent response on IntegrityError or raise HTTP 409."""
    db.rollback()
    set_db_tenant_context(db, tenant_id)
    if normalized_key is not None and request_hash is not None:
        existing = idempotency_service.lookup_idempotency_record(
            db=db,
            doctor_id=doctor_id,
            endpoint=endpoint,
            idempotency_key=normalized_key,
            request_hash=request_hash,
            now=now,
        )
        if existing is not None:
            return InventoryStockMutationResponse.model_validate(
                existing.response_body
            )
    logger.warning("IntegrityError in %s: %s", action_label, exc)
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=conflict_detail,
    )


def receive_stock(
    db: Session,
    current_doctor: Doctor,
    payload: InventoryStockReceiveRequest,
    idempotency_key: Optional[str] = None,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryStockMutationResponse:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, actor_name, actor_role = _resolve_actor(current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    utc_now = _utc_now(now)

    normalized_key, request_hash, idem_record, replay_response = (
        _reserve_idempotency_record(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=ENDPOINT_RECEIVE,
            idempotency_key=idempotency_key,
            payload=payload,
            status_code=status.HTTP_201_CREATED,
            now=now,
        )
    )
    if replay_response is not None:
        return replay_response

    try:
        lock_doctor_for_scheduling(db, current_doctor.id)

        item = (
            db.query(InventoryItem)
            .filter(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.id == payload.item_id,
            )
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory item not found.",
            )
        if not item.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot receive stock for an inactive inventory item.",
            )
        if item.is_expiry_controlled and payload.expiry_date is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Expiry date is required when receiving stock for expiry-controlled items.",
            )

        batch = InventoryBatch(
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            item_id=item.id,
            batch_number=payload.batch_number,
            expiry_date=payload.expiry_date,
            purchase_price_paise=payload.purchase_price_paise,
            supplier=payload.supplier,
            invoice_number=payload.invoice_number,
            initial_quantity=payload.quantity,
            remaining_quantity=payload.quantity,
            received_at=utc_now,
        )
        db.add(batch)
        db.flush()

        tx_kwargs: dict[str, Any] = {
            "doctor_id": current_doctor.id,
            "tenant_id": tenant_id,
            "item_id": item.id,
            "batch_id": batch.id,
            "transaction_type": payload.transaction_type,
            "quantity_delta": payload.quantity,
            "balance_after_batch": payload.quantity,
            "unit_price_paise": payload.purchase_price_paise,
            "reason": payload.reason or payload.notes,
            "reference_number": payload.invoice_number,
            "performed_by_type": actor_type,
            "performed_by_id": actor_id,
            "performed_by_name": actor_name,
            "performed_by_role": actor_role,
        }
        if now is not None:
            tx_kwargs["created_at"] = utc_now
        tx = InventoryTransaction(**tx_kwargs)
        db.add(tx)

        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_STOCK_RECEIVED",
            request=request,
            metadata={
                "item_id": str(item.id),
                "batch_id": str(batch.id),
                "transaction_type": payload.transaction_type,
                "quantity_delta": str(payload.quantity),
                "purchase_price_paise": int(payload.purchase_price_paise),
                "expiry_date": payload.expiry_date.isoformat() if payload.expiry_date else None,
            },
        )
        db.flush()
        db.refresh(batch)
        db.refresh(tx)

        agg_row = _fetch_aggregated_item_row(
            db, current_doctor.id, item.id, clinic_today
        )
        response_data = InventoryStockMutationResponse(
            item=_serialize_aggregated_item(agg_row),
            batch=_serialize_batch(batch, clinic_today),
            transaction=_serialize_transaction(
                tx,
                item_name=item.name,
                item_unit=item.unit,
                batch_number=batch.batch_number,
                expiry_date=batch.expiry_date,
            ),
        )
        if idem_record is not None:
            idem_record.response_body = response_data.model_dump(mode="json")

        db.commit()
        set_db_tenant_context(db, tenant_id)
    except HTTPException:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise
    except IntegrityError as exc:
        return _recover_idempotency_or_raise_conflict(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=ENDPOINT_RECEIVE,
            normalized_key=normalized_key,
            request_hash=request_hash,
            now=now,
            exc=exc,
            action_label="receive_stock",
            conflict_detail="Could not complete stock receipt due to a concurrent update or constraint conflict.",
        )

    _purge_idempotency_best_effort(db, tenant_id, now=now)
    return response_data


def _select_target_batch(
    db: Session,
    doctor_id: uuid.UUID,
    item_id: uuid.UUID,
    payload: InventoryStockAdjustRequest,
    clinic_today: date,
) -> InventoryBatch:
    bind = db.get_bind()
    use_for_update = bind is not None and bind.dialect.name == "postgresql"

    query = db.query(InventoryBatch).filter(
        InventoryBatch.doctor_id == doctor_id,
        InventoryBatch.item_id == item_id,
    )
    if payload.batch_id is not None:
        query = query.filter(InventoryBatch.id == payload.batch_id)
        if use_for_update:
            query = query.with_for_update()
        batch = query.first()
        if batch is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target inventory batch not found.",
            )
        return batch

    if payload.transaction_type == "EXPIRED_STOCK":
        query = query.filter(
            InventoryBatch.expiry_date.isnot(None),
            InventoryBatch.expiry_date < clinic_today,
            InventoryBatch.remaining_quantity > 0,
        ).order_by(InventoryBatch.expiry_date.asc(), InventoryBatch.received_at.asc())
    elif payload.quantity_delta < Decimal("0"):
        query = query.filter(
            or_(
                InventoryBatch.expiry_date.is_(None),
                InventoryBatch.expiry_date >= clinic_today,
            ),
            InventoryBatch.remaining_quantity > 0,
        ).order_by(
            InventoryBatch.expiry_date.asc().nulls_last(),
            InventoryBatch.received_at.asc(),
        )
    else:
        query = query.filter(
            or_(
                InventoryBatch.expiry_date.is_(None),
                InventoryBatch.expiry_date >= clinic_today,
            ),
        ).order_by(
            InventoryBatch.expiry_date.asc().nulls_last(),
            InventoryBatch.received_at.desc(),
        )

    if use_for_update:
        query = query.with_for_update()
    batch = query.first()
    if batch is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No eligible batch found for this stock adjustment.",
        )
    return batch


def adjust_stock(
    db: Session,
    current_doctor: Doctor,
    payload: InventoryStockAdjustRequest,
    idempotency_key: Optional[str] = None,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryStockMutationResponse:
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, actor_name, actor_role = _resolve_actor(current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    utc_now = _utc_now(now)

    normalized_key, request_hash, idem_record, replay_response = (
        _reserve_idempotency_record(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=ENDPOINT_ADJUST,
            idempotency_key=idempotency_key,
            payload=payload,
            status_code=status.HTTP_200_OK,
            now=now,
        )
    )
    if replay_response is not None:
        return replay_response

    try:
        lock_doctor_for_scheduling(db, current_doctor.id)

        item = (
            db.query(InventoryItem)
            .filter(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.id == payload.item_id,
            )
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory item not found.",
            )

        batch = _select_target_batch(
            db, current_doctor.id, item.id, payload, clinic_today
        )
        is_batch_expired = (
            batch.expiry_date is not None and batch.expiry_date < clinic_today
        )

        if payload.transaction_type == "DAMAGED_STOCK" and is_batch_expired:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot record damaged stock against an already-expired batch. Use Expired Stock write-off instead.",
            )

        if payload.transaction_type == "EXPIRED_STOCK" and batch.expiry_date is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Expired stock write-off requires a batch with an expiry date.",
            )

        current_remaining = _to_decimal(batch.remaining_quantity)
        qty_delta = payload.quantity_delta
        if current_remaining + qty_delta < Decimal("0"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient quantity in target batch. "
                    f"Available: {current_remaining}, requested deduction: {abs(qty_delta)}."
                ),
            )

        updated_rows = (
            db.query(InventoryBatch)
            .filter(
                InventoryBatch.id == batch.id,
                InventoryBatch.doctor_id == current_doctor.id,
                InventoryBatch.remaining_quantity + qty_delta >= 0,
            )
            .update(
                {
                    InventoryBatch.remaining_quantity: InventoryBatch.remaining_quantity
                    + qty_delta,
                    InventoryBatch.updated_at: utc_now,
                },
                synchronize_session=False,
            )
        )
        if updated_rows == 0:
            db.refresh(batch)
            latest_remaining = _to_decimal(batch.remaining_quantity)
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Insufficient quantity in target batch. "
                    f"Available: {latest_remaining}, requested deduction: {abs(qty_delta)}."
                ),
            )
        db.refresh(batch)
        new_remaining = _to_decimal(batch.remaining_quantity)

        tx_kwargs: dict[str, Any] = {
            "doctor_id": current_doctor.id,
            "tenant_id": tenant_id,
            "item_id": item.id,
            "batch_id": batch.id,
            "transaction_type": payload.transaction_type,
            "quantity_delta": qty_delta,
            "balance_after_batch": new_remaining,
            "unit_price_paise": batch.purchase_price_paise,
            "reason": payload.reason,
            "reference_number": payload.reference_number,
            "performed_by_type": actor_type,
            "performed_by_id": actor_id,
            "performed_by_name": actor_name,
            "performed_by_role": actor_role,
        }
        if now is not None:
            tx_kwargs["created_at"] = utc_now
        tx = InventoryTransaction(**tx_kwargs)
        db.add(tx)

        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_STOCK_ADJUSTED",
            request=request,
            metadata={
                "item_id": str(item.id),
                "batch_id": str(batch.id),
                "transaction_type": payload.transaction_type,
                "quantity_delta": str(qty_delta),
                "balance_after_batch": str(new_remaining),
                "reason": payload.reason,
            },
        )
        db.flush()
        db.refresh(batch)
        db.refresh(tx)

        agg_row = _fetch_aggregated_item_row(
            db, current_doctor.id, item.id, clinic_today
        )
        response_data = InventoryStockMutationResponse(
            item=_serialize_aggregated_item(agg_row),
            batch=_serialize_batch(batch, clinic_today),
            transaction=_serialize_transaction(
                tx,
                item_name=item.name,
                item_unit=item.unit,
                batch_number=batch.batch_number,
                expiry_date=batch.expiry_date,
            ),
        )
        if idem_record is not None:
            idem_record.response_body = response_data.model_dump(mode="json")

        db.commit()
        set_db_tenant_context(db, tenant_id)
    except HTTPException:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise
    except IntegrityError as exc:
        return _recover_idempotency_or_raise_conflict(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=ENDPOINT_ADJUST,
            normalized_key=normalized_key,
            request_hash=request_hash,
            now=now,
            exc=exc,
            action_label="adjust_stock",
            conflict_detail="Could not complete stock adjustment due to a concurrent update or constraint conflict.",
        )

    _purge_idempotency_best_effort(db, tenant_id, now=now)
    return response_data
