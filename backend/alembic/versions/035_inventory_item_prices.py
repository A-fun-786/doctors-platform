"""Add purchase_price_paise and selling_price_paise to inventory_items.

Revision ID: 035_inventory_item_prices
Revises: 034_inventory_pack_and_loose_sale
Create Date: 2026-12-23
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "035_inventory_item_prices"
down_revision: Union[str, None] = "034_inventory_pack_and_loose_sale"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("inventory_items") as batch_op:
        batch_op.add_column(
            sa.Column(
                "purchase_price_paise",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            )
        )
        batch_op.add_column(
            sa.Column(
                "selling_price_paise",
                sa.Integer(),
                nullable=False,
                server_default=sa.text("0"),
            )
        )
        batch_op.create_check_constraint(
            "ck_inventory_items_purchase_price_non_negative",
            "purchase_price_paise >= 0",
        )
        batch_op.create_check_constraint(
            "ck_inventory_items_selling_price_non_negative",
            "selling_price_paise >= 0",
        )


def downgrade() -> None:
    with op.batch_alter_table("inventory_items") as batch_op:
        batch_op.drop_constraint(
            "ck_inventory_items_selling_price_non_negative", type_="check"
        )
        batch_op.drop_constraint(
            "ck_inventory_items_purchase_price_non_negative", type_="check"
        )
        batch_op.drop_column("selling_price_paise")
        batch_op.drop_column("purchase_price_paise")
