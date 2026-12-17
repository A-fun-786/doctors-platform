"""033_inventory_dispatch_and_reversals

Revision ID: 033_inventory_dispatch_and_reversals
Revises: 032_inventory_management
Create Date: 2026-12-17 22:55:00.000000

Extends inventory_transactions for multi-item FEFO counter dispatches,
immutable dispatch reversals, and role attribution:
- dispatch_group_id (Uuid, nullable)
- parent_transaction_id (Uuid, nullable, self-FK ON DELETE RESTRICT)
- performed_by_role (String(50), nullable)
- ck_inventory_tx_parent_not_self CHECK constraint
- ix_inventory_tx_tenant_dispatch_group, ix_inventory_tx_parent_tx_id,
  ix_inventory_tx_tenant_type_created indexes
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = "033_inventory_dispatch_and_reversals"
down_revision: Union[str, Sequence[str], None] = "032_inventory_management"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("inventory_transactions") as batch_op:
        batch_op.add_column(sa.Column("dispatch_group_id", sa.Uuid(), nullable=True))
        batch_op.add_column(sa.Column("parent_transaction_id", sa.Uuid(), nullable=True))
        batch_op.add_column(sa.Column("performed_by_role", sa.String(length=50), nullable=True))
        batch_op.create_foreign_key(
            "fk_inventory_tx_parent_tx_id",
            "inventory_transactions",
            ["parent_transaction_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch_op.create_check_constraint(
            "ck_inventory_tx_parent_not_self",
            "parent_transaction_id IS NULL OR parent_transaction_id != id",
        )

    op.create_index(
        "ix_inventory_tx_tenant_dispatch_group",
        "inventory_transactions",
        ["tenant_id", "dispatch_group_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_tx_parent_tx_id",
        "inventory_transactions",
        ["parent_transaction_id"],
        unique=False,
    )
    op.create_index(
        "ix_inventory_tx_tenant_type_created",
        "inventory_transactions",
        ["tenant_id", "transaction_type", "created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_inventory_tx_tenant_type_created",
        table_name="inventory_transactions",
        if_exists=True,
    )
    op.drop_index(
        "ix_inventory_tx_parent_tx_id",
        table_name="inventory_transactions",
        if_exists=True,
    )
    op.drop_index(
        "ix_inventory_tx_tenant_dispatch_group",
        table_name="inventory_transactions",
        if_exists=True,
    )

    with op.batch_alter_table("inventory_transactions") as batch_op:
        batch_op.drop_constraint("ck_inventory_tx_parent_not_self", type_="check")
        batch_op.drop_constraint("fk_inventory_tx_parent_tx_id", type_="foreignkey")
        batch_op.drop_column("performed_by_role")
        batch_op.drop_column("parent_transaction_id")
        batch_op.drop_column("dispatch_group_id")
