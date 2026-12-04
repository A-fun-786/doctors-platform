"""020_staff_phone_optional

Revision ID: 020_staff_phone_optional
Revises: 019_remove_primary_doctor
Create Date: 2026-12-04 18:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "020_staff_phone_optional"
down_revision: Union[str, None] = "019_remove_primary_doctor"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column("phone", existing_type=sa.String(30), nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.alter_column("phone", existing_type=sa.String(30), nullable=False)
