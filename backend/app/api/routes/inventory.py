"""API routes for clinic inventory management and global medicine/supply catalogue."""

from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Header, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import require_inventory_access, require_inventory_owner
from app.core.database import get_db
from app.models.doctor import Doctor
from app.schemas.inventory import (
    InventoryBatchListResponse,
    InventoryCatalogueListResponse,
    InventoryCategory,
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
    InventoryTransactionType,
)
from app.services import inventory_service

router = APIRouter(prefix="/inventory", tags=["Inventory Management"])


@router.get(
    "/catalogue",
    response_model=InventoryCatalogueListResponse,
    summary="Search Global Medicine & Supply Catalogue",
)
def get_inventory_catalogue(
    q: Optional[str] = Query(None, max_length=200),
    category: Optional[InventoryCategory] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.list_catalogue(
        db=db,
        current_doctor=current_doctor,
        q=q,
        category=category,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/summary",
    response_model=InventorySummaryResponse,
    summary="Get Clinic Inventory KPI Summary",
)
def get_inventory_summary(
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.get_summary(db=db, current_doctor=current_doctor)


@router.get(
    "/items",
    response_model=InventoryItemListResponse,
    summary="List Clinic Inventory Items",
)
def list_inventory_items(
    search: Optional[str] = Query(None, max_length=200),
    category: Optional[InventoryCategory] = Query(None),
    stock_status: Optional[InventoryStockStatus] = Query(None),
    include_inactive: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.list_items(
        db=db,
        current_doctor=current_doctor,
        search=search,
        category=category,
        stock_status=stock_status,
        include_inactive=include_inactive,
        page=page,
        page_size=page_size,
    )


@router.post(
    "/items",
    response_model=InventoryItemResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Clinic Inventory Item at Zero Stock",
)
def create_inventory_item(
    request: Request,
    payload: InventoryItemCreate,
    current_doctor: Doctor = Depends(require_inventory_owner),
    db: Session = Depends(get_db),
):
    return inventory_service.create_item(
        db=db,
        current_doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.get(
    "/items/{item_id}",
    response_model=InventoryItemDetailResponse,
    summary="Get Clinic Inventory Item Details",
)
def get_inventory_item(
    item_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.get_item_detail(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
    )


@router.patch(
    "/items/{item_id}",
    response_model=InventoryItemDetailResponse,
    summary="Update Clinic Inventory Item",
)
def update_inventory_item(
    request: Request,
    item_id: uuid.UUID,
    payload: InventoryItemUpdate,
    current_doctor: Doctor = Depends(require_inventory_owner),
    db: Session = Depends(get_db),
):
    return inventory_service.update_item(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
        payload=payload,
        request=request,
    )


@router.delete(
    "/items/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Unused Clinic Inventory Item",
)
def delete_inventory_item(
    item_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_inventory_owner),
    db: Session = Depends(get_db),
):
    inventory_service.delete_item(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/stock/receive",
    response_model=InventoryStockMutationResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Receive Stock / Record Opening Stock Batch",
)
def receive_inventory_stock(
    request: Request,
    payload: InventoryStockReceiveRequest,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_doctor: Doctor = Depends(require_inventory_owner),
    db: Session = Depends(get_db),
):
    return inventory_service.receive_stock(
        db=db,
        current_doctor=current_doctor,
        payload=payload,
        idempotency_key=idempotency_key,
        request=request,
    )


@router.post(
    "/stock/adjust",
    response_model=InventoryStockMutationResponse,
    status_code=status.HTTP_200_OK,
    summary="Adjust, Write Off, or Return Batch Stock",
)
def adjust_inventory_stock(
    request: Request,
    payload: InventoryStockAdjustRequest,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_doctor: Doctor = Depends(require_inventory_owner),
    db: Session = Depends(get_db),
):
    return inventory_service.adjust_stock(
        db=db,
        current_doctor=current_doctor,
        payload=payload,
        idempotency_key=idempotency_key,
        request=request,
    )


@router.get(
    "/items/{item_id}/batches",
    response_model=InventoryBatchListResponse,
    summary="List FEFO-Ordered Batches for an Inventory Item",
)
def list_inventory_item_batches(
    item_id: uuid.UUID,
    include_empty: bool = Query(False),
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.list_batches(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
        include_empty=include_empty,
    )


@router.get(
    "/items/{item_id}/transactions",
    response_model=InventoryTransactionListResponse,
    summary="List Immutable Ledger Transactions for an Inventory Item",
)
def list_inventory_item_transactions(
    item_id: uuid.UUID,
    transaction_type: Optional[InventoryTransactionType] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.list_transactions(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
        transaction_type=transaction_type,
        page=page,
        page_size=page_size,
    )


@router.get(
    "/transactions",
    response_model=InventoryTransactionListResponse,
    summary="List Clinic-Wide Inventory Ledger Transactions",
)
def list_inventory_transactions(
    item_id: Optional[uuid.UUID] = Query(None),
    transaction_type: Optional[InventoryTransactionType] = Query(None),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    current_doctor: Doctor = Depends(require_inventory_access),
    db: Session = Depends(get_db),
):
    return inventory_service.list_transactions(
        db=db,
        current_doctor=current_doctor,
        item_id=item_id,
        transaction_type=transaction_type,
        page=page,
        page_size=page_size,
    )
