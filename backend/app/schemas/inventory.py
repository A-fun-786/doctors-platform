"""Pydantic schemas for clinic inventory management and global medicine/supply catalogue."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import List, Literal, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

InventoryCategory = Literal[
    "Medicines",
    "Medical Consumables",
    "Procedure Supplies",
    "Lab Supplies",
    "General Supplies",
]

InventoryUnit = Literal[
    "Piece",
    "Box",
    "Strip",
    "Bottle",
    "Pack",
    "Vial",
    "Tube",
    "ml",
    "Litre",
    "Pair",
    "Roll",
]

InventoryTransactionType = Literal[
    "OPENING_STOCK",
    "STOCK_RECEIVED",
    "STOCK_DISPATCHED",
    "STOCK_ADJUSTMENT",
    "DAMAGED_STOCK",
    "EXPIRED_STOCK",
    "STOCK_RETURN",
]

InventoryTransactionReversalStatus = Literal[
    "ACTIVE",
    "PARTIALLY_REVERSED",
    "REVERSED",
]

InventoryReceiveType = Literal["OPENING_STOCK", "STOCK_RECEIVED"]
InventoryAdjustType = Literal[
    "STOCK_ADJUSTMENT",
    "DAMAGED_STOCK",
    "EXPIRED_STOCK",
    "STOCK_RETURN",
]
InventoryStockStatus = Literal["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]
InventoryTransactionDirectionFilter = Literal[
    "all",
    "dispatched",
    "added",
    "returns",
    "adjustments",
]

MAX_NUMERIC_12_3 = Decimal("999999999.999")
MAX_PAISE_INT = 2_000_000_000


def _normalize_required_text(value: str, field_name: str) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError(f"{field_name} cannot be blank.")
    return cleaned


def _normalize_optional_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("Value must be a string.")
    cleaned = value.strip()
    return cleaned if cleaned else None


def _validate_decimal_12_3(value: Decimal, field_name: str) -> Decimal:
    if not value.is_finite():
        raise ValueError(f"{field_name} must be a finite number.")
    if abs(value) > MAX_NUMERIC_12_3:
        raise ValueError(f"{field_name} exceeds maximum supported precision.")
    exp = value.as_tuple().exponent
    if isinstance(exp, int) and exp < -3:
        raise ValueError(f"{field_name} supports at most 3 decimal places.")
    return value


class InventoryCatalogueItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    catalogue_code: str
    name: str
    category: InventoryCategory
    default_unit: InventoryUnit
    brand: Optional[str] = None
    generic_name: Optional[str] = None
    composition: Optional[str] = None
    strength: Optional[str] = None
    formulation: Optional[str] = None
    synonyms: Optional[List[str]] = None
    is_expiry_controlled: bool = True
    description: Optional[str] = None
    already_added: bool = False
    existing_item_id: Optional[uuid.UUID] = None


class InventoryCatalogueListResponse(BaseModel):
    items: List[InventoryCatalogueItemResponse]
    total: int
    page: int
    page_size: int


class InventoryItemCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    catalogue_item_id: Optional[uuid.UUID] = None
    name: str = Field(..., min_length=1, max_length=200)
    category: InventoryCategory
    unit: InventoryUnit
    brand: Optional[str] = Field(None, max_length=120)
    sku: Optional[str] = Field(None, max_length=64)
    min_stock_threshold: Decimal = Field(Decimal("0"), ge=Decimal("0"))
    is_expiry_controlled: bool = True
    pack_size: int = Field(default=1, ge=1, le=1000)
    allow_loose_sale: bool = True
    purchase_price_paise: int = Field(default=0, ge=0, le=MAX_PAISE_INT)
    selling_price_paise: int = Field(default=0, ge=0, le=MAX_PAISE_INT)
    description: Optional[str] = Field(None, max_length=2000)
    generic_name: Optional[str] = Field(None, max_length=200)
    composition: Optional[str] = Field(None, max_length=2000)
    strength: Optional[str] = Field(None, max_length=100)
    formulation: Optional[str] = Field(None, max_length=100)

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, v: str) -> str:
        return _normalize_required_text(v, "name")

    @field_validator(
        "brand",
        "sku",
        "description",
        "generic_name",
        "composition",
        "strength",
        "formulation",
        mode="before",
    )
    @classmethod
    def check_optional_texts(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)

    @field_validator("min_stock_threshold")
    @classmethod
    def check_min_stock_threshold(cls, v: Decimal) -> Decimal:
        return _validate_decimal_12_3(v, "min_stock_threshold")


class InventoryItemUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    category: Optional[InventoryCategory] = None
    unit: Optional[InventoryUnit] = None
    brand: Optional[str] = Field(None, max_length=120)
    sku: Optional[str] = Field(None, max_length=64)
    min_stock_threshold: Optional[Decimal] = Field(None, ge=Decimal("0"))
    is_expiry_controlled: Optional[bool] = None
    pack_size: Optional[int] = Field(None, ge=1, le=1000)
    allow_loose_sale: Optional[bool] = None
    purchase_price_paise: Optional[int] = Field(None, ge=0, le=MAX_PAISE_INT)
    selling_price_paise: Optional[int] = Field(None, ge=0, le=MAX_PAISE_INT)
    description: Optional[str] = Field(None, max_length=2000)
    generic_name: Optional[str] = Field(None, max_length=200)
    composition: Optional[str] = Field(None, max_length=2000)
    strength: Optional[str] = Field(None, max_length=100)
    formulation: Optional[str] = Field(None, max_length=100)
    is_active: Optional[bool] = None

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return _normalize_required_text(v, "name")

    @field_validator(
        "brand",
        "sku",
        "description",
        "generic_name",
        "composition",
        "strength",
        "formulation",
        mode="before",
    )
    @classmethod
    def check_optional_texts(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)

    @field_validator("min_stock_threshold")
    @classmethod
    def check_min_stock_threshold(cls, v: Optional[Decimal]) -> Optional[Decimal]:
        if v is None:
            return None
        return _validate_decimal_12_3(v, "min_stock_threshold")

    @model_validator(mode="after")
    def reject_explicit_nulls_on_non_nullable_fields(self) -> "InventoryItemUpdate":
        for field_name in (
            "name",
            "category",
            "unit",
            "min_stock_threshold",
            "is_expiry_controlled",
            "pack_size",
            "allow_loose_sale",
            "purchase_price_paise",
            "selling_price_paise",
            "is_active",
        ):
            if field_name in self.model_fields_set and getattr(self, field_name) is None:
                raise ValueError(f"{field_name} cannot be null.")
        return self


class InventoryBatchResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    item_id: uuid.UUID
    batch_number: Optional[str] = None
    expiry_date: Optional[date] = None
    purchase_price_paise: int
    supplier: Optional[str] = None
    invoice_number: Optional[str] = None
    initial_quantity: Decimal
    remaining_quantity: Decimal
    received_at: datetime
    is_expired: bool = False
    is_expiring_soon: bool = False
    created_at: datetime
    updated_at: datetime


class InventoryBatchListResponse(BaseModel):
    items: List[InventoryBatchResponse]
    total: int


class InventoryItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    doctor_id: uuid.UUID
    tenant_id: uuid.UUID
    catalogue_item_id: Optional[uuid.UUID] = None
    name: str
    category: InventoryCategory
    unit: InventoryUnit
    brand: Optional[str] = None
    sku: Optional[str] = None
    min_stock_threshold: Decimal
    is_expiry_controlled: bool
    pack_size: int = 1
    allow_loose_sale: bool = True
    purchase_price_paise: int = 0
    selling_price_paise: int = 0
    description: Optional[str] = None
    generic_name: Optional[str] = None
    composition: Optional[str] = None
    strength: Optional[str] = None
    formulation: Optional[str] = None
    is_active: bool
    usable_quantity: Decimal = Decimal("0")
    expired_quantity: Decimal = Decimal("0")
    total_quantity: Decimal = Decimal("0")
    expiring_soon_quantity: Decimal = Decimal("0")
    stock_status: InventoryStockStatus = "OUT_OF_STOCK"
    nearest_expiry_date: Optional[date] = None
    batch_count: int = 0
    transaction_count: int = 0
    created_at: datetime
    updated_at: datetime


class InventoryItemDetailResponse(InventoryItemResponse):
    batches: List[InventoryBatchResponse] = Field(default_factory=list)


class InventoryItemListResponse(BaseModel):
    items: List[InventoryItemResponse]
    total: int
    page: int
    page_size: int


class InventorySummaryResponse(BaseModel):
    total_items: int
    inactive_items: int
    total_available_stock: Decimal
    total_expired_stock: Decimal
    in_stock_count: int
    low_stock_count: int
    out_of_stock_count: int
    expiring_soon_count: int


class InventoryStockReceiveRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: uuid.UUID
    transaction_type: InventoryReceiveType = "STOCK_RECEIVED"
    quantity: Decimal = Field(..., gt=Decimal("0"))
    purchase_price_paise: int = Field(0, ge=0, le=MAX_PAISE_INT)
    expiry_date: Optional[date] = None
    received_date: Optional[date] = None
    batch_number: Optional[str] = Field(None, max_length=100)
    supplier: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)
    reason: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = Field(None, max_length=255)

    @field_validator("quantity")
    @classmethod
    def check_quantity(cls, v: Decimal) -> Decimal:
        return _validate_decimal_12_3(v, "quantity")

    @field_validator(
        "batch_number",
        "supplier",
        "invoice_number",
        "reason",
        "notes",
        mode="before",
    )
    @classmethod
    def check_optional_texts(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)


class InventoryStockAdjustRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: uuid.UUID
    batch_id: Optional[uuid.UUID] = None
    transaction_type: InventoryAdjustType
    quantity_delta: Decimal
    reason: str = Field(..., min_length=1, max_length=255)
    reference_number: Optional[str] = Field(None, max_length=100)

    @field_validator("quantity_delta")
    @classmethod
    def check_quantity_delta(cls, v: Decimal) -> Decimal:
        validated = _validate_decimal_12_3(v, "quantity_delta")
        if validated == Decimal("0"):
            raise ValueError("quantity_delta must be non-zero.")
        return validated

    @field_validator("reason", mode="before")
    @classmethod
    def check_reason(cls, v: str) -> str:
        return _normalize_required_text(v, "reason")

    @field_validator("reference_number", mode="before")
    @classmethod
    def check_reference_number(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)

    @model_validator(mode="after")
    def check_direction_matches_type(self) -> "InventoryStockAdjustRequest":
        if (
            self.transaction_type in ("DAMAGED_STOCK", "EXPIRED_STOCK", "STOCK_RETURN")
            and self.quantity_delta > Decimal("0")
        ):
            raise ValueError(
                f"{self.transaction_type} requires a negative quantity_delta."
            )
        return self


class InventoryTransactionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    item_id: uuid.UUID
    item_name: Optional[str] = None
    item_unit: Optional[str] = None
    batch_id: uuid.UUID
    batch_number: Optional[str] = None
    expiry_date: Optional[date] = None
    transaction_type: InventoryTransactionType
    quantity_delta: Decimal
    balance_after_batch: Decimal
    unit_price_paise: Optional[int] = None
    reason: Optional[str] = None
    reference_number: Optional[str] = None
    dispatch_group_id: Optional[uuid.UUID] = None
    parent_transaction_id: Optional[uuid.UUID] = None
    performed_by_type: str
    performed_by_id: uuid.UUID
    performed_by_name: str
    performed_by_role: Optional[str] = None
    reversed_quantity: Decimal = Decimal("0")
    net_quantity_delta: Optional[Decimal] = None
    reversal_status: Optional[InventoryTransactionReversalStatus] = None
    child_reversal_ids: List[uuid.UUID] = Field(default_factory=list)
    created_at: datetime


class InventoryTransactionListResponse(BaseModel):
    items: List[InventoryTransactionResponse]
    total: int
    page: int
    page_size: int


class InventoryStockMutationResponse(BaseModel):
    item: InventoryItemResponse
    batch: InventoryBatchResponse
    transaction: InventoryTransactionResponse


class InventoryDispatchLineRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: uuid.UUID
    quantity: Decimal = Field(..., gt=Decimal("0"))

    @field_validator("quantity")
    @classmethod
    def check_quantity(cls, v: Decimal) -> Decimal:
        return _validate_decimal_12_3(v, "quantity")


class InventoryDispatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: List[InventoryDispatchLineRequest] = Field(..., min_length=1, max_length=100)
    reference_number: Optional[str] = Field(None, max_length=100)
    reason: Optional[str] = Field(None, max_length=255)
    notes: Optional[str] = Field(None, max_length=255)

    @field_validator("reference_number", "reason", "notes", mode="before")
    @classmethod
    def check_optional_texts(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)

    @model_validator(mode="after")
    def check_unique_item_ids(self) -> "InventoryDispatchRequest":
        seen: set[uuid.UUID] = set()
        for line in self.items:
            if line.item_id in seen:
                raise ValueError("Duplicate item_id entries are not allowed in a dispatch request.")
            seen.add(line.item_id)
        return self


class InventoryDispatchResponse(BaseModel):
    dispatch_group_id: uuid.UUID
    items: List[InventoryItemResponse]
    transactions: List[InventoryTransactionResponse]


class InventoryTransactionReverseRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    return_quantity: Optional[Decimal] = Field(None, gt=Decimal("0"))
    reason: str = Field(..., min_length=1, max_length=255)

    @field_validator("return_quantity")
    @classmethod
    def check_return_quantity(cls, v: Optional[Decimal]) -> Optional[Decimal]:
        if v is None:
            return None
        return _validate_decimal_12_3(v, "return_quantity")

    @field_validator("reason", mode="before")
    @classmethod
    def check_reason(cls, v: str) -> str:
        return _normalize_required_text(v, "reason")


class InventoryTransactionReverseResponse(BaseModel):
    item: InventoryItemResponse
    batch: InventoryBatchResponse
    reversal_transaction: InventoryTransactionResponse
    original_transaction: InventoryTransactionResponse


class InventoryBatchUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    batch_number: Optional[str] = Field(None, max_length=100)
    expiry_date: Optional[date] = None
    purchase_price_paise: Optional[int] = Field(None, ge=0, le=MAX_PAISE_INT)
    supplier: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)

    @field_validator("batch_number", "supplier", "invoice_number", mode="before")
    @classmethod
    def check_optional_texts(cls, v: Optional[str]) -> Optional[str]:
        return _normalize_optional_text(v)

    @model_validator(mode="after")
    def check_patch_fields(self) -> "InventoryBatchUpdateRequest":
        if not self.model_fields_set:
            raise ValueError("At least one batch metadata field must be provided.")
        if "purchase_price_paise" in self.model_fields_set and self.purchase_price_paise is None:
            raise ValueError("purchase_price_paise cannot be null.")
        return self


class InventoryBatchMutationResponse(BaseModel):
    item: InventoryItemResponse
    batch: InventoryBatchResponse
