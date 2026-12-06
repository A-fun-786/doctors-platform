"""021_widen_staff_username

Revision ID: 021_widen_staff_username
Revises: 020_staff_phone_optional
Create Date: 2026-12-04 23:15:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "021_widen_staff_username"
down_revision: Union[str, Sequence[str], None] = ("020_staff_phone_optional", "020_add_staff_avatar_url")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column(
            "username",
            existing_type=sa.String(60),
            type_=sa.String(150),
            existing_nullable=True,
        )


def downgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column(
            "username",
            existing_type=sa.String(150),
            type_=sa.String(60),
            existing_nullable=True,
        )
