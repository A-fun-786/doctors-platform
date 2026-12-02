"""017_add_clinic_settings_to_tenants

Revision ID: 017_add_clinic_settings_to_tenants
Revises: 016_align_doctor_working_hours_closed_days
Create Date: 2026-11-30 19:16:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "017_add_clinic_settings_to_tenants"
down_revision: Union[str, None] = "016_align_doctor_working_hours_closed_days"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("tenants") as batch_op:
        batch_op.add_column(sa.Column("clinic_phone", sa.String(length=50), nullable=True))
        batch_op.add_column(sa.Column("clinic_email", sa.String(length=255), nullable=True))
        batch_op.add_column(sa.Column("clinic_bio", sa.Text(), nullable=True))
        batch_op.add_column(sa.Column("clinic_logo_url", sa.Text(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("tenants") as batch_op:
        batch_op.drop_column("clinic_logo_url")
        batch_op.drop_column("clinic_bio")
        batch_op.drop_column("clinic_email")
        batch_op.drop_column("clinic_phone")
