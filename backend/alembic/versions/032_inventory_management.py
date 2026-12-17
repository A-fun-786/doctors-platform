"""032_inventory_management

Revision ID: 032_inventory_management
Revises: 031_rls_cross_tenant_helpers
Create Date: 2026-12-17 11:20:00.000000

Adds clinic inventory management schema, staff permission flag, CHECK constraints,
PostgreSQL FORCE ROW LEVEL SECURITY policies, and idempotent global catalogue seed:
- staff_members.can_manage_inventory (Boolean, server_default false)
- inventory_catalogue_items (global shared reference table, outside RLS)
- inventory_items (tenant-isolated under FORCE RLS)
- inventory_batches (tenant-isolated under FORCE RLS)
- inventory_transactions (immutable append-only ledger under FORCE RLS)
"""
from typing import Sequence, Union

from alembic import context, op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql
from sqlalchemy.orm import Session

from app.services.inventory_seed import seed_global_catalogue

# revision identifiers, used by Alembic.
revision: str = "032_inventory_management"
down_revision: Union[str, Sequence[str], None] = "031_rls_cross_tenant_helpers"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

INVENTORY_RLS_TABLES = (
    "inventory_items",
    "inventory_batches",
    "inventory_transactions",
)


def upgrade() -> None:
    dialect_name = op.get_context().dialect.name

    # 1. Staff inventory permission flag
    op.add_column(
        "staff_members",
        sa.Column(
            "can_manage_inventory",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )

    # 2. Global shared reference catalogue (outside RLS)
    op.create_table(
        "inventory_catalogue_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("catalogue_code", sa.String(length=64), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=50), nullable=False),
        sa.Column("default_unit", sa.String(length=30), nullable=False),
        sa.Column("brand", sa.String(length=120), nullable=True),
        sa.Column("generic_name", sa.String(length=200), nullable=True),
        sa.Column("composition", sa.Text(), nullable=True),
        sa.Column("strength", sa.String(length=100), nullable=True),
        sa.Column("formulation", sa.String(length=100), nullable=True),
        sa.Column(
            "synonyms",
            sa.JSON().with_variant(
                postgresql.JSONB(astext_type=sa.Text()),
                "postgresql",
            ),
            nullable=True,
        ),
        sa.Column(
            "is_expiry_controlled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column(
            "search_text",
            sa.Text(),
            nullable=False,
            server_default=sa.text("''"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "catalogue_code",
            name="uq_inventory_catalogue_items_catalogue_code",
        ),
    )
    op.create_index(
        "ix_inventory_catalogue_items_name",
        "inventory_catalogue_items",
        ["name"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_catalogue_items_category",
        "inventory_catalogue_items",
        ["category"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_catalogue_items_search_text",
        "inventory_catalogue_items",
        ["search_text"],
        unique=False,
    )

    # 3. Clinic-owned inventory items
    op.create_table(
        "inventory_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("catalogue_item_id", sa.Uuid(), nullable=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("category", sa.String(length=50), nullable=False),
        sa.Column("unit", sa.String(length=30), nullable=False),
        sa.Column("brand", sa.String(length=120), nullable=True),
        sa.Column("sku", sa.String(length=64), nullable=True),
        sa.Column(
            "min_stock_threshold",
            sa.Numeric(precision=12, scale=3),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column(
            "is_expiry_controlled",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("generic_name", sa.String(length=200), nullable=True),
        sa.Column("composition", sa.Text(), nullable=True),
        sa.Column("strength", sa.String(length=100), nullable=True),
        sa.Column("formulation", sa.String(length=100), nullable=True),
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "min_stock_threshold >= 0",
            name="ck_inventory_items_min_stock_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["catalogue_item_id"],
            ["inventory_catalogue_items.id"],
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(["doctor_id"], ["doctors.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_inventory_items_doctor_id",
        "inventory_items",
        ["doctor_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_items_tenant_id",
        "inventory_items",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_items_catalogue_item_id",
        "inventory_items",
        ["catalogue_item_id"],
        unique=False,
    )
    op.create_index(
        "uq_inventory_items_doctor_sku_lower",
        "inventory_items",
        ["doctor_id", sa.text("LOWER(sku)")],
        unique=True,
        postgresql_where=sa.text("sku IS NOT NULL"),
        sqlite_where=sa.text("sku IS NOT NULL"),
    )
    op.create_index(
        "ix_inventory_items_tenant_active_cat",
        "inventory_items",
        ["tenant_id", "is_active", "category"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_items_doctor_name",
        "inventory_items",
        ["doctor_id", "name"],
        unique=False,
    )

    # 4. Inventory batches
    op.create_table(
        "inventory_batches",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("batch_number", sa.String(length=100), nullable=True),
        sa.Column("expiry_date", sa.Date(), nullable=True),
        sa.Column(
            "purchase_price_paise",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
        sa.Column("supplier", sa.String(length=200), nullable=True),
        sa.Column("invoice_number", sa.String(length=100), nullable=True),
        sa.Column("initial_quantity", sa.Numeric(precision=12, scale=3), nullable=False),
        sa.Column("remaining_quantity", sa.Numeric(precision=12, scale=3), nullable=False),
        sa.Column(
            "received_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "purchase_price_paise >= 0",
            name="ck_inventory_batches_price_non_negative",
        ),
        sa.CheckConstraint(
            "initial_quantity > 0",
            name="ck_inventory_batches_initial_qty_positive",
        ),
        sa.CheckConstraint(
            "remaining_quantity >= 0",
            name="ck_inventory_batches_remaining_qty_non_negative",
        ),
        sa.ForeignKeyConstraint(["doctor_id"], ["doctors.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["item_id"], ["inventory_items.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_inventory_batches_doctor_id",
        "inventory_batches",
        ["doctor_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_batches_tenant_id",
        "inventory_batches",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_batches_item_id",
        "inventory_batches",
        ["item_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_batches_tenant_item_expiry",
        "inventory_batches",
        ["tenant_id", "item_id", "expiry_date"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_batches_item_remaining",
        "inventory_batches",
        ["item_id", "remaining_quantity"],
        unique=False,
    )

    # 5. Immutable inventory stock ledger
    op.create_table(
        "inventory_transactions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("item_id", sa.Uuid(), nullable=False),
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("transaction_type", sa.String(length=30), nullable=False),
        sa.Column("quantity_delta", sa.Numeric(precision=12, scale=3), nullable=False),
        sa.Column("balance_after_batch", sa.Numeric(precision=12, scale=3), nullable=False),
        sa.Column("unit_price_paise", sa.Integer(), nullable=True),
        sa.Column("reason", sa.String(length=255), nullable=True),
        sa.Column("reference_number", sa.String(length=100), nullable=True),
        sa.Column("performed_by_type", sa.String(length=20), nullable=False),
        sa.Column("performed_by_id", sa.Uuid(), nullable=False),
        sa.Column("performed_by_name", sa.String(length=120), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "quantity_delta != 0",
            name="ck_inventory_tx_quantity_delta_nonzero",
        ),
        sa.CheckConstraint(
            "balance_after_batch >= 0",
            name="ck_inventory_tx_balance_non_negative",
        ),
        sa.CheckConstraint(
            "unit_price_paise IS NULL OR unit_price_paise >= 0",
            name="ck_inventory_tx_unit_price_non_negative",
        ),
        sa.ForeignKeyConstraint(["batch_id"], ["inventory_batches.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["doctor_id"], ["doctors.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["item_id"], ["inventory_items.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_inventory_transactions_doctor_id",
        "inventory_transactions",
        ["doctor_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_transactions_tenant_id",
        "inventory_transactions",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_transactions_item_id",
        "inventory_transactions",
        ["item_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_transactions_batch_id",
        "inventory_transactions",
        ["batch_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_tx_tenant_item_created",
        "inventory_transactions",
        ["tenant_id", "item_id", "created_at"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_tx_tenant_created",
        "inventory_transactions",
        ["tenant_id", "created_at"],
        unique=False,
    )

    # 6. PostgreSQL Row-Level Security on tenant-scoped inventory tables
    if dialect_name == "postgresql":
        for table_name in INVENTORY_RLS_TABLES:
            op.execute(f"ALTER TABLE {table_name} ENABLE ROW LEVEL SECURITY;")
            op.execute(f"ALTER TABLE {table_name} FORCE ROW LEVEL SECURITY;")
            op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
            op.execute(
                f"""
                CREATE POLICY tenant_isolation ON {table_name}
                  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
                """
            )

    # 7. Seed curated global inventory catalogue idempotently during online upgrades
    if not context.is_offline_mode():
        bind = op.get_bind()
        session = Session(bind=bind)
        try:
            seed_global_catalogue(session, commit=False)
        finally:
            session.close()


def downgrade() -> None:
    dialect_name = op.get_context().dialect.name

    if dialect_name == "postgresql":
        for table_name in reversed(INVENTORY_RLS_TABLES):
            op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
            op.execute(f"ALTER TABLE {table_name} NO FORCE ROW LEVEL SECURITY;")
            op.execute(f"ALTER TABLE {table_name} DISABLE ROW LEVEL SECURITY;")

    op.drop_index("ix_inventory_tx_tenant_created", table_name="inventory_transactions", if_exists=True)
    op.drop_index("ix_inventory_tx_tenant_item_created", table_name="inventory_transactions", if_exists=True)
    op.drop_index("ix_inventory_transactions_batch_id", table_name="inventory_transactions", if_exists=True)
    op.drop_index("ix_inventory_transactions_item_id", table_name="inventory_transactions", if_exists=True)
    op.drop_index("ix_inventory_transactions_tenant_id", table_name="inventory_transactions", if_exists=True)
    op.drop_index("ix_inventory_transactions_doctor_id", table_name="inventory_transactions", if_exists=True)
    op.drop_table("inventory_transactions")

    op.drop_index("ix_inventory_batches_item_remaining", table_name="inventory_batches", if_exists=True)
    op.drop_index("ix_inventory_batches_tenant_item_expiry", table_name="inventory_batches", if_exists=True)
    op.drop_index("ix_inventory_batches_item_id", table_name="inventory_batches", if_exists=True)
    op.drop_index("ix_inventory_batches_tenant_id", table_name="inventory_batches", if_exists=True)
    op.drop_index("ix_inventory_batches_doctor_id", table_name="inventory_batches", if_exists=True)
    op.drop_table("inventory_batches")

    op.drop_index("ix_inventory_items_doctor_name", table_name="inventory_items", if_exists=True)
    op.drop_index("ix_inventory_items_tenant_active_cat", table_name="inventory_items", if_exists=True)
    op.execute(sa.text("DROP INDEX IF EXISTS uq_inventory_items_doctor_sku_lower"))
    op.drop_index("ix_inventory_items_catalogue_item_id", table_name="inventory_items", if_exists=True)
    op.drop_index("ix_inventory_items_tenant_id", table_name="inventory_items", if_exists=True)
    op.drop_index("ix_inventory_items_doctor_id", table_name="inventory_items", if_exists=True)
    op.drop_table("inventory_items")

    op.drop_index("ix_inventory_catalogue_items_search_text", table_name="inventory_catalogue_items", if_exists=True)
    op.drop_index("ix_inventory_catalogue_items_category", table_name="inventory_catalogue_items", if_exists=True)
    op.drop_index("ix_inventory_catalogue_items_name", table_name="inventory_catalogue_items", if_exists=True)
    op.drop_table("inventory_catalogue_items")

    op.drop_column("staff_members", "can_manage_inventory")
