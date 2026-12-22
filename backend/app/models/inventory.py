"""SQLAlchemy models for clinic inventory management and global medicine/supply catalogue."""

from datetime import date, datetime, timezone
from decimal import Decimal
import uuid
from typing import List, Optional

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    text,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

INVENTORY_CATEGORIES = (
    "Medicines",
    "Medical Consumables",
    "Procedure Supplies",
    "Lab Supplies",
    "General Supplies",
)

INVENTORY_UNITS = (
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
)

INVENTORY_TRANSACTION_TYPES = (
    "OPENING_STOCK",
    "STOCK_RECEIVED",
    "STOCK_DISPATCHED",
    "STOCK_ADJUSTMENT",
    "DAMAGED_STOCK",
    "EXPIRED_STOCK",
    "STOCK_RETURN",
)


class InventoryCatalogueItem(Base, TimestampMixin):
    """Global shared reference catalogue of medicines and clinic supplies (not tenant-scoped)."""

    __tablename__ = "inventory_catalogue_items"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    catalogue_code: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(
        String(200),
        nullable=False,
        index=True,
    )
    category: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        index=True,
    )
    default_unit: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
    )
    brand: Mapped[Optional[str]] = mapped_column(
        String(120),
        nullable=True,
    )
    generic_name: Mapped[Optional[str]] = mapped_column(
        String(200),
        nullable=True,
    )
    composition: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    strength: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    formulation: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    synonyms: Mapped[Optional[List[str]]] = mapped_column(
        JSON().with_variant(JSONB(astext_type=Text()), "postgresql"),
        nullable=True,
    )
    is_expiry_controlled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    description: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    search_text: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        default="",
        server_default=text("''"),
    )

    __table_args__ = (
        UniqueConstraint(
            "catalogue_code",
            name="uq_inventory_catalogue_items_catalogue_code",
        ),
        Index("ix_inventory_catalogue_items_search_text", "search_text"),
    )


class InventoryItem(Base, TimestampMixin):
    """Clinic-owned inventory item definition (stock balances derive from batches/ledger)."""

    __tablename__ = "inventory_items"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("doctors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    catalogue_item_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey("inventory_catalogue_items.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    name: Mapped[str] = mapped_column(
        String(200),
        nullable=False,
    )
    category: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
    )
    unit: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
    )
    brand: Mapped[Optional[str]] = mapped_column(
        String(120),
        nullable=True,
    )
    sku: Mapped[Optional[str]] = mapped_column(
        String(64),
        nullable=True,
    )
    min_stock_threshold: Mapped[Decimal] = mapped_column(
        Numeric(12, 3),
        nullable=False,
        default=Decimal("0.000"),
        server_default=text("0"),
    )
    is_expiry_controlled: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    pack_size: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default=text("1"),
    )
    allow_loose_sale: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    purchase_price_paise: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    selling_price_paise: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    description: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    generic_name: Mapped[Optional[str]] = mapped_column(
        String(200),
        nullable=True,
    )
    composition: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    strength: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    formulation: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )

    catalogue_item: Mapped[Optional["InventoryCatalogueItem"]] = relationship(
        "InventoryCatalogueItem"
    )
    batches: Mapped[List["InventoryBatch"]] = relationship(
        "InventoryBatch",
        back_populates="item",
    )

    __table_args__ = (
        CheckConstraint(
            "min_stock_threshold >= 0",
            name="ck_inventory_items_min_stock_non_negative",
        ),
        CheckConstraint(
            "pack_size >= 1",
            name="ck_inventory_items_pack_size_positive",
        ),
        CheckConstraint(
            "purchase_price_paise >= 0",
            name="ck_inventory_items_purchase_price_non_negative",
        ),
        CheckConstraint(
            "selling_price_paise >= 0",
            name="ck_inventory_items_selling_price_non_negative",
        ),
        Index(
            "uq_inventory_items_doctor_sku_lower",
            "doctor_id",
            func.lower(sku),
            unique=True,
            postgresql_where=sku.isnot(None),
            sqlite_where=sku.isnot(None),
        ),
        Index(
            "ix_inventory_items_tenant_active_cat",
            "tenant_id",
            "is_active",
            "category",
        ),
        Index(
            "ix_inventory_items_doctor_name",
            "doctor_id",
            "name",
        ),
    )


class InventoryBatch(Base, TimestampMixin):
    """Stock receipt lot / batch with remaining quantity and expiry traceability."""

    __tablename__ = "inventory_batches"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("doctors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("inventory_items.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    batch_number: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    expiry_date: Mapped[Optional[date]] = mapped_column(
        Date,
        nullable=True,
    )
    purchase_price_paise: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default=text("0"),
    )
    supplier: Mapped[Optional[str]] = mapped_column(
        String(200),
        nullable=True,
    )
    invoice_number: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    initial_quantity: Mapped[Decimal] = mapped_column(
        Numeric(12, 3),
        nullable=False,
    )
    remaining_quantity: Mapped[Decimal] = mapped_column(
        Numeric(12, 3),
        nullable=False,
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
    )

    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem",
        back_populates="batches",
    )

    __table_args__ = (
        CheckConstraint(
            "purchase_price_paise >= 0",
            name="ck_inventory_batches_price_non_negative",
        ),
        CheckConstraint(
            "initial_quantity > 0",
            name="ck_inventory_batches_initial_qty_positive",
        ),
        CheckConstraint(
            "remaining_quantity >= 0",
            name="ck_inventory_batches_remaining_qty_non_negative",
        ),
        Index(
            "ix_inventory_batches_tenant_item_expiry",
            "tenant_id",
            "item_id",
            "expiry_date",
        ),
        Index(
            "ix_inventory_batches_item_remaining",
            "item_id",
            "remaining_quantity",
        ),
    )


class InventoryTransaction(Base):
    """Immutable append-only stock ledger entry referencing item and batch."""

    __tablename__ = "inventory_transactions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("doctors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("inventory_items.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    batch_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("inventory_batches.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    transaction_type: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
    )
    quantity_delta: Mapped[Decimal] = mapped_column(
        Numeric(12, 3),
        nullable=False,
    )
    balance_after_batch: Mapped[Decimal] = mapped_column(
        Numeric(12, 3),
        nullable=False,
    )
    unit_price_paise: Mapped[Optional[int]] = mapped_column(
        Integer,
        nullable=True,
    )
    reason: Mapped[Optional[str]] = mapped_column(
        String(255),
        nullable=True,
    )
    reference_number: Mapped[Optional[str]] = mapped_column(
        String(100),
        nullable=True,
    )
    dispatch_group_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        nullable=True,
    )
    parent_transaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey(
            "inventory_transactions.id",
            name="fk_inventory_tx_parent_tx_id",
            ondelete="RESTRICT",
        ),
        nullable=True,
    )
    performed_by_type: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )
    performed_by_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        nullable=False,
    )
    performed_by_name: Mapped[str] = mapped_column(
        String(120),
        nullable=False,
    )
    performed_by_role: Mapped[Optional[str]] = mapped_column(
        String(50),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    item: Mapped["InventoryItem"] = relationship("InventoryItem")
    batch: Mapped["InventoryBatch"] = relationship("InventoryBatch")

    __table_args__ = (
        CheckConstraint(
            "quantity_delta != 0",
            name="ck_inventory_tx_quantity_delta_nonzero",
        ),
        CheckConstraint(
            "balance_after_batch >= 0",
            name="ck_inventory_tx_balance_non_negative",
        ),
        CheckConstraint(
            "unit_price_paise IS NULL OR unit_price_paise >= 0",
            name="ck_inventory_tx_unit_price_non_negative",
        ),
        CheckConstraint(
            "parent_transaction_id IS NULL OR parent_transaction_id != id",
            name="ck_inventory_tx_parent_not_self",
        ),
        Index(
            "ix_inventory_tx_tenant_item_created",
            "tenant_id",
            "item_id",
            "created_at",
        ),
        Index(
            "ix_inventory_tx_tenant_created",
            "tenant_id",
            "created_at",
        ),
        Index(
            "ix_inventory_tx_tenant_dispatch_group",
            "tenant_id",
            "dispatch_group_id",
        ),
        Index(
            "ix_inventory_tx_parent_tx_id",
            "parent_transaction_id",
        ),
        Index(
            "ix_inventory_tx_tenant_type_created",
            "tenant_id",
            "transaction_type",
            "created_at",
        ),
    )
