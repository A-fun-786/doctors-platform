"""022_add_appointments_doctor_date_status_index

Revision ID: 022_add_appointments_doctor_date_status_index
Revises: 021_add_clinic_settings_to_tenants
Create Date: 2026-12-02 18:35:00.000000

"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "022_add_appointments_doctor_date_status_index"
down_revision: Union[str, None] = "021_add_clinic_settings_to_tenants"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_index(
        "ix_appointments_doctor_date_status",
        "appointments",
        ["doctor_id", "date", "status"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index(
        "ix_appointments_doctor_date_status",
        table_name="appointments",
        if_exists=True,
    )
