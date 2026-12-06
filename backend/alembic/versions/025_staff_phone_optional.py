"""025_staff_phone_optional

Revision ID: 025_staff_phone_optional
Revises: 024_add_staff_avatar_url
Create Date: 2026-12-04 18:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "025_staff_phone_optional"
down_revision: Union[str, None] = "024_add_staff_avatar_url"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column("phone", existing_type=sa.String(30), nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column("phone", existing_type=sa.String(30), nullable=False)
