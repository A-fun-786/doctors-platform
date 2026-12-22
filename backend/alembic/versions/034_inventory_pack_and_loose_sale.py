"""Add pack_size and allow_loose_sale to inventory_items.

Revision ID: 034_inventory_pack_and_loose_sale
Revises: 033_inventory_dispatch_and_reversals
Create Date: 2026-12-23
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "034_inventory_pack_and_loose_sale"
down_revision: Union[str, None] = "033_inventory_dispatch_and_reversals"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("inventory_items") as batch_op:
        batch_op.add_column(
            sa.Column(
                "pack_size",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("1"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "allow_loose_sale",
                sa.Boolean(),
                nullable=False,
                server_default=sa.true(),
            )
        )


def downgrade() -> None:
    with op.batch_alter_table("inventory_items") as batch_op:
        batch_op.drop_column("allow_loose_sale")
        batch_op.drop_column("pack_size")
