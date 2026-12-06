"""020_add_staff_avatar_url

Revision ID: 020_add_staff_avatar_url
Revises: 019_remove_primary_doctor
Create Date: 2026-12-04 18:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "020_add_staff_avatar_url"
down_revision: Union[str, None] = "019_remove_primary_doctor"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("staff_members", sa.Column("avatar_url", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("staff_members", "avatar_url")
