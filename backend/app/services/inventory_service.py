"""Business logic, O(1) aggregations, concurrency locking, and idempotency for inventory."""

from __future__ import annotations

from datetime import date, datetime, time as datetime_time, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple, Type, TypeVar
import uuid

from fastapi import HTTPException, Request, status
from pydantic import BaseModel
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
    InventoryBatchMutationResponse,
    InventoryBatchResponse,
    InventoryBatchUpdateRequest,
    InventoryCatalogueItemResponse,
    InventoryCatalogueListResponse,
    InventoryDispatchRequest,
    InventoryDispatchResponse,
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
    InventoryTransactionDirectionFilter,
    InventoryTransactionListResponse,
    InventoryTransactionResponse,
    InventoryTransactionReversalStatus,
    InventoryTransactionReverseRequest,
    InventoryTransactionReverseResponse,
)
from app.services import idempotency_service
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

logger = get_logger("inventory")

EXPIRING_SOON_DAYS = 30
ENDPOINT_RECEIVE = "POST:/inventory/stock/receive"
ENDPOINT_ADJUST = "POST:/inventory/stock/adjust"
ENDPOINT_DISPATCH = "POST:/inventory/dispatch"

TResponse = TypeVar("TResponse", bound=BaseModel)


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
                ((staff.full_name or "").strip() or "Staff")[:120],
                ((staff.role or "").strip() or "Staff")[:50],
            )
    return (
        "doctor",
        current_doctor.id,
        ((current_doctor.full_name or "").strip() or "Clinic Admin")[:120],
        "Clinic Admin",
    )


def _resolve_tx_role(tx: InventoryTransaction) -> str:
    if tx.performed_by_role and tx.performed_by_role.strip():
        return tx.performed_by_role
    return "Clinic Admin" if tx.performed_by_type == "doctor" else "Staff"


def _compute_dispatch_reversal_summary(
    quantity_delta: Any,
    reversed_quantity: Decimal,
) -> Tuple[Decimal, InventoryTransactionReversalStatus]:
    delta = _to_decimal(quantity_delta)
    dispatched_qty = abs(delta)
    net_delta = delta + reversed_quantity
    if reversed_quantity <= Decimal("0"):
        reversal_status: InventoryTransactionReversalStatus = "ACTIVE"
    elif reversed_quantity < dispatched_qty:
        reversal_status = "PARTIALLY_REVERSED"
    else:
        reversal_status = "REVERSED"
    return net_delta, reversal_status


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
    reversed_quantity: Decimal = Decimal("0"),
    net_quantity_delta: Optional[Decimal] = None,
    reversal_status: Optional[InventoryTransactionReversalStatus] = None,
    child_reversal_ids: Optional[List[uuid.UUID]] = None,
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
        dispatch_group_id=tx.dispatch_group_id,
        parent_transaction_id=tx.parent_transaction_id,
        performed_by_type=tx.performed_by_type,
        performed_by_id=tx.performed_by_id,
        performed_by_name=tx.performed_by_name,
        performed_by_role=_resolve_tx_role(tx),
        reversed_quantity=reversed_quantity,
        net_quantity_delta=net_quantity_delta,
        reversal_status=reversal_status,
        child_reversal_ids=list(child_reversal_ids) if child_reversal_ids else [],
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


def _fetch_aggregated_items_map(
    db: Session,
    doctor_id: uuid.UUID,
    item_ids: List[uuid.UUID],
    clinic_today: date,
) -> Dict[uuid.UUID, InventoryItemResponse]:
    """Fetch aggregated InventoryItemResponse records for a list of item IDs in one query."""
    if not item_ids:
        return {}
    batch_agg, tx_agg = _build_batch_and_tx_subqueries(doctor_id, clinic_today)
    rows = (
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
        .filter(
            InventoryItem.doctor_id == doctor_id,
            InventoryItem.id.in_(item_ids),
        )
        .all()
    )
    return {row[0].id: _serialize_aggregated_item(row) for row in rows}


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


_DIRECTION_TYPE_MAP: Dict[str, Tuple[str, ...]] = {
    "dispatched": ("STOCK_DISPATCHED",),
    "added": ("OPENING_STOCK", "STOCK_RECEIVED"),
    "returns": ("STOCK_RETURN",),
    "adjustments": ("STOCK_ADJUSTMENT", "DAMAGED_STOCK", "EXPIRED_STOCK"),
}


def list_transactions(
    db: Session,
    current_doctor: Doctor,
    item_id: Optional[uuid.UUID] = None,
    transaction_type: Optional[str] = None,
    direction: Optional[InventoryTransactionDirectionFilter] = None,
    search: Optional[str] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    performed_by_id: Optional[uuid.UUID] = None,
    dispatch_group_id: Optional[uuid.UUID] = None,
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
    if direction and direction != "all":
        allowed_types = _DIRECTION_TYPE_MAP.get(direction)
        if allowed_types:
            query = query.filter(InventoryTransaction.transaction_type.in_(allowed_types))
    if performed_by_id is not None:
        query = query.filter(InventoryTransaction.performed_by_id == performed_by_id)
    if dispatch_group_id is not None:
        query = query.filter(InventoryTransaction.dispatch_group_id == dispatch_group_id)

    if date_from is not None or date_to is not None:
        clinic_tz = clinic_time.get_clinic_timezone()
        if date_from is not None:
            start_utc = datetime.combine(
                date_from, datetime_time.min, tzinfo=clinic_tz
            ).astimezone(timezone.utc)
            query = query.filter(InventoryTransaction.created_at >= start_utc)
        if date_to is not None and date_to < date.max:
            end_utc = datetime.combine(
                date_to + timedelta(days=1), datetime_time.min, tzinfo=clinic_tz
            ).astimezone(timezone.utc)
            query = query.filter(InventoryTransaction.created_at < end_utc)

    if search and search.strip():
        for token in search.strip().lower().split():
            escaped = _escape_like(token)
            pattern = f"%{escaped}%"
            query = query.filter(
                or_(
                    InventoryItem.name.ilike(pattern, escape="\\"),
                    InventoryBatch.batch_number.ilike(pattern, escape="\\"),
                    InventoryTransaction.reason.ilike(pattern, escape="\\"),
                    InventoryTransaction.reference_number.ilike(pattern, escape="\\"),
                    InventoryTransaction.performed_by_name.ilike(pattern, escape="\\"),
                )
            )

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

    dispatch_tx_ids = [
        tx.id for tx, *_ in rows if tx.transaction_type == "STOCK_DISPATCHED"
    ]
    reversals_by_parent: Dict[uuid.UUID, Tuple[Decimal, List[uuid.UUID]]] = {}
    if dispatch_tx_ids:
        reversal_rows = (
            db.query(
                InventoryTransaction.parent_transaction_id,
                InventoryTransaction.id,
                InventoryTransaction.quantity_delta,
            )
            .filter(
                InventoryTransaction.doctor_id == current_doctor.id,
                InventoryTransaction.parent_transaction_id.in_(dispatch_tx_ids),
                InventoryTransaction.transaction_type == "STOCK_RETURN",
                InventoryTransaction.quantity_delta > 0,
            )
            .order_by(
                InventoryTransaction.created_at.asc(),
                InventoryTransaction.id.asc(),
            )
            .all()
        )
        for parent_id, rev_id, qty_delta in reversal_rows:
            prev_qty, prev_ids = reversals_by_parent.get(
                parent_id, (Decimal("0"), [])
            )
            prev_ids.append(rev_id)
            reversals_by_parent[parent_id] = (
                prev_qty + _to_decimal(qty_delta),
                prev_ids,
            )

    items: List[InventoryTransactionResponse] = []
    for tx, item_name, item_unit, batch_number, expiry_date in rows:
        if tx.transaction_type == "STOCK_DISPATCHED":
            reversed_qty, child_ids = reversals_by_parent.get(
                tx.id, (Decimal("0"), [])
            )
            net_delta, rev_status = _compute_dispatch_reversal_summary(
                tx.quantity_delta, reversed_qty
            )
        else:
            reversed_qty = Decimal("0")
            net_delta = None
            rev_status = None
            child_ids = []
        items.append(
            _serialize_transaction(
                tx,
                item_name=item_name,
                item_unit=item_unit,
                batch_number=batch_number,
                expiry_date=expiry_date,
                reversed_quantity=reversed_qty,
                net_quantity_delta=net_delta,
                reversal_status=rev_status,
                child_reversal_ids=child_ids,
            )
        )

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
    response_model: Type[TResponse] = InventoryStockMutationResponse,
) -> Tuple[Optional[str], Optional[str], Any, Optional[TResponse]]:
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
            response_model.model_validate(existing.response_body),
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
                response_model.model_validate(existing.response_body),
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
    response_model: Type[TResponse] = InventoryStockMutationResponse,
) -> TResponse:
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
            return response_model.model_validate(existing.response_body)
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
    clinic_now = clinic_time.get_clinic_now(now)
    if clinic_now.tzinfo is None:
        clinic_now = clinic_now.replace(tzinfo=clinic_time.get_clinic_timezone())
    clinic_today = clinic_now.date()
    utc_now = _utc_now(now) if now is not None else clinic_now.astimezone(timezone.utc)

    if payload.received_date is not None and payload.received_date != clinic_today:
        received_at = datetime.combine(
            payload.received_date,
            datetime_time(12, 0),
            tzinfo=clinic_time.get_clinic_timezone(),
        ).astimezone(timezone.utc)
    else:
        received_at = utc_now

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
            received_at=received_at,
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


def _serialize_audit_diff_value(value: Any) -> Any:
    if isinstance(value, date):
        return value.isoformat()
    return value


def _format_clean_decimal(val: Decimal) -> str:
    if val == Decimal("0"):
        return "0"
    normalized = format(val.normalize(), "f")
    return normalized if normalized != "-0" else "0"


def update_batch_metadata(
    db: Session,
    current_doctor: Doctor,
    batch_id: uuid.UUID,
    payload: InventoryBatchUpdateRequest,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryBatchMutationResponse:
    """Update editable intake details on an inventory batch with auditable quantity corrections."""
    if not payload.model_fields_set:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="At least one batch metadata field must be provided.",
        )
    for non_null_field in ("purchase_price_paise", "initial_quantity", "received_date"):
        if (
            non_null_field in payload.model_fields_set
            and getattr(payload, non_null_field) is None
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"{non_null_field} cannot be null.",
            )

    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, actor_name, actor_role = _resolve_actor(current_doctor)
    clinic_tz = clinic_time.get_clinic_timezone()
    clinic_now = clinic_time.get_clinic_now(now)
    if clinic_now.tzinfo is None:
        clinic_now = clinic_now.replace(tzinfo=clinic_tz)
    clinic_today = clinic_now.date()
    utc_now = _utc_now(now) if now is not None else clinic_now.astimezone(timezone.utc)

    try:
        lock_doctor_for_scheduling(db, current_doctor.id)

        bind = db.get_bind()
        use_for_update = bind is not None and bind.dialect.name == "postgresql"
        batch_query = db.query(InventoryBatch).filter(
            InventoryBatch.doctor_id == current_doctor.id,
            InventoryBatch.id == batch_id,
        )
        if use_for_update:
            batch_query = batch_query.with_for_update()
        batch = batch_query.first()
        if batch is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory batch not found.",
            )

        item = (
            db.query(InventoryItem)
            .filter(
                InventoryItem.doctor_id == current_doctor.id,
                InventoryItem.id == batch.item_id,
            )
            .first()
        )
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory item not found.",
            )

        if (
            "expiry_date" in payload.model_fields_set
            and payload.expiry_date is None
            and item.is_expiry_controlled
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Expiry date is required for expiry-controlled items.",
            )

        changes: Dict[str, Dict[str, Any]] = {}
        editable_fields = (
            "batch_number",
            "expiry_date",
            "purchase_price_paise",
            "supplier",
            "invoice_number",
        )
        for field_name in editable_fields:
            if field_name not in payload.model_fields_set:
                continue
            old_val = getattr(batch, field_name)
            new_val = getattr(payload, field_name)
            if old_val != new_val:
                changes[field_name] = {
                    "before": _serialize_audit_diff_value(old_val),
                    "after": _serialize_audit_diff_value(new_val),
                }
            setattr(batch, field_name, new_val)

        if (
            "received_date" in payload.model_fields_set
            and payload.received_date is not None
        ):
            prev_received = batch.received_at
            if prev_received.tzinfo is None:
                prev_received = prev_received.replace(tzinfo=timezone.utc)
            old_received_date = prev_received.astimezone(clinic_tz).date()
            if payload.received_date != old_received_date:
                batch.received_at = datetime.combine(
                    payload.received_date,
                    datetime_time(12, 0),
                    tzinfo=clinic_tz,
                ).astimezone(timezone.utc)
                changes["received_date"] = {
                    "before": old_received_date.isoformat(),
                    "after": payload.received_date.isoformat(),
                }

        if (
            "initial_quantity" in payload.model_fields_set
            and payload.initial_quantity is not None
        ):
            old_initial = Decimal(str(batch.initial_quantity)).quantize(Decimal("0.001"))
            new_initial = payload.initial_quantity.quantize(Decimal("0.001"))
            qty_diff = (new_initial - old_initial).quantize(Decimal("0.001"))
            if qty_diff != Decimal("0.000"):
                old_remaining = Decimal(str(batch.remaining_quantity)).quantize(
                    Decimal("0.001")
                )
                new_remaining = (old_remaining + qty_diff).quantize(Decimal("0.001"))
                if new_remaining < Decimal("0.000"):
                    used_qty = (old_initial - old_remaining).quantize(Decimal("0.001"))
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=(
                            f"Cannot reduce received quantity below already used stock "
                            f"({_format_clean_decimal(used_qty)} {item.unit} already used)."
                        ),
                    )
                batch.initial_quantity = new_initial
                batch.remaining_quantity = new_remaining
                changes["initial_quantity"] = {
                    "before": str(old_initial),
                    "after": str(new_initial),
                }
                changes["remaining_quantity"] = {
                    "before": str(old_remaining),
                    "after": str(new_remaining),
                }

                tx_kwargs: dict[str, Any] = {
                    "doctor_id": current_doctor.id,
                    "tenant_id": tenant_id,
                    "item_id": item.id,
                    "batch_id": batch.id,
                    "transaction_type": "STOCK_ADJUSTMENT",
                    "quantity_delta": qty_diff,
                    "balance_after_batch": new_remaining,
                    "unit_price_paise": batch.purchase_price_paise,
                    "reason": (
                        f"Corrected stock intake quantity "
                        f"({_format_clean_decimal(old_initial)} -> {_format_clean_decimal(new_initial)} {item.unit})"
                    ),
                    "reference_number": batch.invoice_number,
                    "performed_by_type": actor_type,
                    "performed_by_id": actor_id,
                    "performed_by_name": actor_name,
                    "performed_by_role": actor_role,
                    "created_at": utc_now,
                }
                db.add(InventoryTransaction(**tx_kwargs))

        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_BATCH_UPDATED",
            request=request,
            metadata={
                "item_id": str(item.id),
                "batch_id": str(batch.id),
                "changes": changes,
            },
        )
        db.flush()
        db.refresh(batch)

        agg_row = _fetch_aggregated_item_row(
            db, current_doctor.id, item.id, clinic_today
        )
        response_data = InventoryBatchMutationResponse(
            item=_serialize_aggregated_item(agg_row),
            batch=_serialize_batch(batch, clinic_today),
        )
        db.commit()
        set_db_tenant_context(db, tenant_id)
        return response_data
    except HTTPException:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise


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


def _format_dispatch_tx_reason(
    reason: Optional[str],
    notes: Optional[str],
) -> Optional[str]:
    if reason and notes:
        if reason == notes:
            return reason
        return f"{reason} — {notes}"[:255]
    return reason or notes


def _load_and_validate_dispatch_items(
    db: Session,
    doctor_id: uuid.UUID,
    lines: List[Any],
) -> Dict[uuid.UUID, InventoryItem]:
    requested_item_ids = [line.item_id for line in lines]
    db_items = (
        db.query(InventoryItem)
        .filter(
            InventoryItem.doctor_id == doctor_id,
            InventoryItem.id.in_(requested_item_ids),
        )
        .all()
    )
    items_by_id = {item.id: item for item in db_items}
    for line in lines:
        item = items_by_id.get(line.item_id)
        if item is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Inventory item not found.",
            )
        if not item.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot dispatch stock for an inactive inventory item.",
            )
    return items_by_id


def _allocate_fefo_batches_for_dispatch(
    db: Session,
    doctor_id: uuid.UUID,
    sorted_lines: List[Any],
    items_by_id: Dict[uuid.UUID, InventoryItem],
    clinic_today: date,
) -> Dict[uuid.UUID, List[Tuple[InventoryBatch, Decimal]]]:
    sorted_item_ids = [line.item_id for line in sorted_lines]
    bind = db.get_bind()
    use_for_update = bind is not None and bind.dialect.name == "postgresql"
    batch_query = (
        db.query(InventoryBatch)
        .filter(
            InventoryBatch.doctor_id == doctor_id,
            InventoryBatch.item_id.in_(sorted_item_ids),
            InventoryBatch.remaining_quantity > 0,
            or_(
                InventoryBatch.expiry_date.is_(None),
                InventoryBatch.expiry_date >= clinic_today,
            ),
        )
        .order_by(
            InventoryBatch.item_id.asc(),
            InventoryBatch.expiry_date.asc().nulls_last(),
            InventoryBatch.received_at.asc(),
            InventoryBatch.id.asc(),
        )
    )
    if use_for_update:
        batch_query = batch_query.with_for_update()

    batches_by_item: Dict[uuid.UUID, List[InventoryBatch]] = {}
    for batch in batch_query.all():
        batches_by_item.setdefault(batch.item_id, []).append(batch)

    allocations_by_item: Dict[uuid.UUID, List[Tuple[InventoryBatch, Decimal]]] = {}
    for line in sorted_lines:
        item = items_by_id[line.item_id]
        item_batches = batches_by_item.get(line.item_id, [])
        available_qty = sum(
            (_to_decimal(b.remaining_quantity) for b in item_batches),
            Decimal("0"),
        )
        if available_qty < line.quantity:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Insufficient usable stock for '{item.name}'. "
                    f"Available: {available_qty}, requested: {line.quantity}."
                ),
            )

        remaining_needed = line.quantity
        line_allocs: List[Tuple[InventoryBatch, Decimal]] = []
        for batch in item_batches:
            if remaining_needed <= Decimal("0"):
                break
            batch_avail = _to_decimal(batch.remaining_quantity)
            if batch_avail <= Decimal("0"):
                continue
            take_qty = min(batch_avail, remaining_needed)
            line_allocs.append((batch, take_qty))
            remaining_needed -= take_qty

        if remaining_needed > Decimal("0"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Insufficient usable stock for '{item.name}'.",
            )
        allocations_by_item[line.item_id] = line_allocs
    return allocations_by_item


def _apply_dispatch_allocations(
    db: Session,
    *,
    doctor_id: uuid.UUID,
    tenant_id: uuid.UUID,
    sorted_lines: List[Any],
    items_by_id: Dict[uuid.UUID, InventoryItem],
    allocations_by_item: Dict[uuid.UUID, List[Tuple[InventoryBatch, Decimal]]],
    actor_type: str,
    actor_id: uuid.UUID,
    actor_name: str,
    actor_role: str,
    dispatch_group_id: uuid.UUID,
    tx_reason: Optional[str],
    reference_number: Optional[str],
    utc_now: datetime,
) -> Dict[uuid.UUID, List[Tuple[InventoryTransaction, InventoryItem, InventoryBatch]]]:
    tx_records_by_item: Dict[
        uuid.UUID, List[Tuple[InventoryTransaction, InventoryItem, InventoryBatch]]
    ] = {}
    for line in sorted_lines:
        item = items_by_id[line.item_id]
        for batch, take_qty in allocations_by_item[line.item_id]:
            updated_rows = (
                db.query(InventoryBatch)
                .filter(
                    InventoryBatch.id == batch.id,
                    InventoryBatch.doctor_id == doctor_id,
                    InventoryBatch.remaining_quantity >= take_qty,
                )
                .update(
                    {
                        InventoryBatch.remaining_quantity: InventoryBatch.remaining_quantity
                        - take_qty,
                        InventoryBatch.updated_at: utc_now,
                    },
                    synchronize_session=False,
                )
            )
            if updated_rows == 0:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=f"Insufficient usable stock for '{item.name}' due to a concurrent update.",
                )
            new_remaining = _to_decimal(batch.remaining_quantity) - take_qty
            tx = InventoryTransaction(
                id=uuid.uuid4(),
                doctor_id=doctor_id,
                tenant_id=tenant_id,
                item_id=item.id,
                batch_id=batch.id,
                transaction_type="STOCK_DISPATCHED",
                quantity_delta=-take_qty,
                balance_after_batch=new_remaining,
                unit_price_paise=batch.purchase_price_paise,
                reason=tx_reason,
                reference_number=reference_number,
                dispatch_group_id=dispatch_group_id,
                parent_transaction_id=None,
                performed_by_type=actor_type,
                performed_by_id=actor_id,
                performed_by_name=actor_name,
                performed_by_role=actor_role,
                created_at=utc_now,
            )
            db.add(tx)
            tx_records_by_item.setdefault(item.id, []).append((tx, item, batch))
    return tx_records_by_item


def dispatch_stock(
    db: Session,
    current_doctor: Doctor,
    payload: InventoryDispatchRequest,
    idempotency_key: Optional[str] = None,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryDispatchResponse:
    """Atomically deduct multi-item quantities across usable batches in FEFO order."""
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, actor_name, actor_role = _resolve_actor(current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    utc_now = _utc_now(now)

    normalized_key, request_hash, idem_record, replay_response = (
        _reserve_idempotency_record(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=ENDPOINT_DISPATCH,
            idempotency_key=idempotency_key,
            payload=payload,
            status_code=status.HTTP_201_CREATED,
            now=now,
            response_model=InventoryDispatchResponse,
        )
    )
    if replay_response is not None:
        return replay_response

    try:
        lock_doctor_for_scheduling(db, current_doctor.id)
        items_by_id = _load_and_validate_dispatch_items(
            db, current_doctor.id, payload.items
        )
        sorted_lines = sorted(payload.items, key=lambda line: str(line.item_id))
        allocations_by_item = _allocate_fefo_batches_for_dispatch(
            db, current_doctor.id, sorted_lines, items_by_id, clinic_today
        )

        dispatch_group_id = uuid.uuid4()
        tx_reason = _format_dispatch_tx_reason(payload.reason, payload.notes)
        tx_records_by_item = _apply_dispatch_allocations(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            sorted_lines=sorted_lines,
            items_by_id=items_by_id,
            allocations_by_item=allocations_by_item,
            actor_type=actor_type,
            actor_id=actor_id,
            actor_name=actor_name,
            actor_role=actor_role,
            dispatch_group_id=dispatch_group_id,
            tx_reason=tx_reason,
            reference_number=payload.reference_number,
            utc_now=utc_now,
        )

        ordered_tx_records: List[
            Tuple[InventoryTransaction, InventoryItem, InventoryBatch]
        ] = []
        for line in payload.items:
            ordered_tx_records.extend(tx_records_by_item.get(line.item_id, []))

        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_STOCK_DISPATCHED",
            request=request,
            metadata={
                "dispatch_group_id": str(dispatch_group_id),
                "item_count": len(payload.items),
                "transaction_count": len(ordered_tx_records),
                "reference_number": payload.reference_number,
                "items": [
                    {"item_id": str(line.item_id), "quantity": str(line.quantity)}
                    for line in payload.items
                ],
            },
        )
        db.flush()

        agg_items_map = _fetch_aggregated_items_map(
            db,
            current_doctor.id,
            [line.item_id for line in payload.items],
            clinic_today,
        )
        serialized_txs: List[InventoryTransactionResponse] = []
        for tx, item, batch in ordered_tx_records:
            net_delta, rev_status = _compute_dispatch_reversal_summary(
                tx.quantity_delta, Decimal("0")
            )
            serialized_txs.append(
                _serialize_transaction(
                    tx,
                    item_name=item.name,
                    item_unit=item.unit,
                    batch_number=batch.batch_number,
                    expiry_date=batch.expiry_date,
                    reversed_quantity=Decimal("0"),
                    net_quantity_delta=net_delta,
                    reversal_status=rev_status,
                    child_reversal_ids=[],
                )
            )

        response_data = InventoryDispatchResponse(
            dispatch_group_id=dispatch_group_id,
            items=[agg_items_map[line.item_id] for line in payload.items],
            transactions=serialized_txs,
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
            endpoint=ENDPOINT_DISPATCH,
            normalized_key=normalized_key,
            request_hash=request_hash,
            now=now,
            exc=exc,
            action_label="dispatch_stock",
            conflict_detail="Could not complete stock dispatch due to a concurrent update or constraint conflict.",
            response_model=InventoryDispatchResponse,
        )

    _purge_idempotency_best_effort(db, tenant_id, now=now)
    return response_data


def _load_locked_reversal_target(
    db: Session,
    doctor_id: uuid.UUID,
    tx_id: uuid.UUID,
) -> Tuple[InventoryTransaction, InventoryBatch, InventoryItem]:
    bind = db.get_bind()
    use_for_update = bind is not None and bind.dialect.name == "postgresql"

    tx_query = db.query(InventoryTransaction).filter(
        InventoryTransaction.doctor_id == doctor_id,
        InventoryTransaction.id == tx_id,
    )
    if use_for_update:
        tx_query = tx_query.with_for_update()
    orig_tx = tx_query.first()
    if orig_tx is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Inventory transaction not found.",
        )
    if orig_tx.transaction_type != "STOCK_DISPATCHED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only STOCK_DISPATCHED transactions can be reversed.",
        )

    batch_query = db.query(InventoryBatch).filter(
        InventoryBatch.doctor_id == doctor_id,
        InventoryBatch.id == orig_tx.batch_id,
    )
    if use_for_update:
        batch_query = batch_query.with_for_update()
    batch = batch_query.first()
    item = (
        db.query(InventoryItem)
        .filter(
            InventoryItem.doctor_id == doctor_id,
            InventoryItem.id == orig_tx.item_id,
        )
        .first()
    )
    if batch is None or item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Target batch or item not found.",
        )
    return orig_tx, batch, item


def _compute_reversal_return_qty(
    db: Session,
    doctor_id: uuid.UUID,
    orig_tx: InventoryTransaction,
    requested_return_qty: Optional[Decimal],
) -> Tuple[List[InventoryTransaction], Decimal, Decimal]:
    existing_reversals = (
        db.query(InventoryTransaction)
        .filter(
            InventoryTransaction.doctor_id == doctor_id,
            InventoryTransaction.parent_transaction_id == orig_tx.id,
            InventoryTransaction.transaction_type == "STOCK_RETURN",
            InventoryTransaction.quantity_delta > 0,
        )
        .order_by(
            InventoryTransaction.created_at.asc(),
            InventoryTransaction.id.asc(),
        )
        .all()
    )
    already_reversed = sum(
        (_to_decimal(r.quantity_delta) for r in existing_reversals),
        Decimal("0"),
    )
    dispatched_qty = abs(_to_decimal(orig_tx.quantity_delta))
    remaining_reversible = dispatched_qty - already_reversed

    if remaining_reversible <= Decimal("0"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This dispatch transaction has already been fully reversed.",
        )

    return_qty = (
        requested_return_qty
        if requested_return_qty is not None
        else remaining_reversible
    )
    if return_qty > remaining_reversible:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Return quantity {return_qty} exceeds remaining reversible "
                f"quantity {remaining_reversible}."
            ),
        )
    return existing_reversals, already_reversed, return_qty


def reverse_dispatch_transaction(
    db: Session,
    current_doctor: Doctor,
    tx_id: uuid.UUID,
    payload: InventoryTransactionReverseRequest,
    idempotency_key: Optional[str] = None,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> InventoryTransactionReverseResponse:
    """Create an immutable positive STOCK_RETURN linked to a STOCK_DISPATCHED row."""
    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, actor_name, actor_role = _resolve_actor(current_doctor)
    clinic_today = clinic_time.get_clinic_now(now).date()
    utc_now = _utc_now(now)
    endpoint = f"POST:/inventory/transactions/{tx_id}/reverse"

    normalized_key, request_hash, idem_record, replay_response = (
        _reserve_idempotency_record(
            db,
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            endpoint=endpoint,
            idempotency_key=idempotency_key,
            payload=payload,
            status_code=status.HTTP_200_OK,
            now=now,
            response_model=InventoryTransactionReverseResponse,
        )
    )
    if replay_response is not None:
        return replay_response

    try:
        lock_doctor_for_scheduling(db, current_doctor.id)
        orig_tx, batch, item = _load_locked_reversal_target(
            db, current_doctor.id, tx_id
        )
        existing_reversals, already_reversed, return_qty = (
            _compute_reversal_return_qty(
                db, current_doctor.id, orig_tx, payload.return_quantity
            )
        )

        updated_rows = (
            db.query(InventoryBatch)
            .filter(
                InventoryBatch.id == batch.id,
                InventoryBatch.doctor_id == current_doctor.id,
            )
            .update(
                {
                    InventoryBatch.remaining_quantity: InventoryBatch.remaining_quantity
                    + return_qty,
                    InventoryBatch.updated_at: utc_now,
                },
                synchronize_session=False,
            )
        )
        if updated_rows == 0:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Could not update batch balance due to a concurrent conflict.",
            )
        db.refresh(batch)
        new_remaining = _to_decimal(batch.remaining_quantity)

        rev_tx = InventoryTransaction(
            id=uuid.uuid4(),
            doctor_id=current_doctor.id,
            tenant_id=tenant_id,
            item_id=item.id,
            batch_id=batch.id,
            transaction_type="STOCK_RETURN",
            quantity_delta=return_qty,
            balance_after_batch=new_remaining,
            unit_price_paise=(
                orig_tx.unit_price_paise
                if orig_tx.unit_price_paise is not None
                else batch.purchase_price_paise
            ),
            reason=payload.reason,
            reference_number=orig_tx.reference_number,
            dispatch_group_id=orig_tx.dispatch_group_id,
            parent_transaction_id=orig_tx.id,
            performed_by_type=actor_type,
            performed_by_id=actor_id,
            performed_by_name=actor_name,
            performed_by_role=actor_role,
            created_at=utc_now,
        )
        db.add(rev_tx)

        record_audit_event(
            db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="INVENTORY_DISPATCH_REVERSED",
            request=request,
            metadata={
                "original_transaction_id": str(orig_tx.id),
                "dispatch_group_id": (
                    str(orig_tx.dispatch_group_id)
                    if orig_tx.dispatch_group_id
                    else None
                ),
                "item_id": str(item.id),
                "batch_id": str(batch.id),
                "return_quantity": str(return_qty),
                "balance_after_batch": str(new_remaining),
                "reason": payload.reason,
            },
        )
        db.flush()

        total_reversed = already_reversed + return_qty
        net_delta, rev_status = _compute_dispatch_reversal_summary(
            orig_tx.quantity_delta, total_reversed
        )
        child_ids = [r.id for r in existing_reversals] + [rev_tx.id]

        agg_row = _fetch_aggregated_item_row(
            db, current_doctor.id, item.id, clinic_today
        )
        response_data = InventoryTransactionReverseResponse(
            item=_serialize_aggregated_item(agg_row),
            batch=_serialize_batch(batch, clinic_today),
            reversal_transaction=_serialize_transaction(
                rev_tx,
                item_name=item.name,
                item_unit=item.unit,
                batch_number=batch.batch_number,
                expiry_date=batch.expiry_date,
            ),
            original_transaction=_serialize_transaction(
                orig_tx,
                item_name=item.name,
                item_unit=item.unit,
                batch_number=batch.batch_number,
                expiry_date=batch.expiry_date,
                reversed_quantity=total_reversed,
                net_quantity_delta=net_delta,
                reversal_status=rev_status,
                child_reversal_ids=child_ids,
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
            endpoint=endpoint,
            normalized_key=normalized_key,
            request_hash=request_hash,
            now=now,
            exc=exc,
            action_label="reverse_dispatch_transaction",
            conflict_detail="Could not reverse dispatch transaction due to a concurrent update or constraint conflict.",
            response_model=InventoryTransactionReverseResponse,
        )

    _purge_idempotency_best_effort(db, tenant_id, now=now)
    return response_data
