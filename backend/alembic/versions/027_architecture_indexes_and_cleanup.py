"""027_architecture_indexes_and_cleanup

Revision ID: 027_architecture_indexes_and_cleanup
Revises: 026_widen_staff_username
Create Date: 2026-12-09 16:20:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "027_architecture_indexes_and_cleanup"
down_revision: Union[str, Sequence[str], None] = "026_widen_staff_username"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Token purge and lookup composite indexes (#87 S5)
    op.create_index(
        "ix_email_verification_tokens_expires_at",
        "email_verification_tokens",
        ["expires_at"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_evt_doctor_purpose_expires",
        "email_verification_tokens",
        ["doctor_id", "purpose", "expires_at"],
        unique=False,
        if_not_exists=True,
    )

    # Align remaining model-declared FK indexes so `alembic check` passes cleanly (#38)
    op.create_index(
        "ix_appointments_staff_id",
        "appointments",
        ["staff_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index(
        "ix_staff_members_doctor_id",
        "staff_members",
        ["doctor_id"],
        unique=False,
        if_not_exists=True,
    )

    # SQLite batch_alter_table in 025/026 rebuilds staff_members without expression indexes from 020;
    # recreate them idempotently if missing.
    if op.get_context().dialect.name == "sqlite":
        op.execute(
            sa.text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_username_lower "
                "ON staff_members (LOWER(username))"
            )
        )
        op.execute(
            sa.text(
                "CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_login_email_lower "
                "ON staff_members (LOWER(email)) "
                "WHERE can_login = 1 AND email IS NOT NULL"
            )
        )


def downgrade() -> None:
    op.drop_index(
        "ix_staff_members_doctor_id",
        table_name="staff_members",
        if_exists=True,
    )
    op.drop_index(
        "ix_appointments_staff_id",
        table_name="appointments",
        if_exists=True,
    )
    op.drop_index(
        "ix_evt_doctor_purpose_expires",
        table_name="email_verification_tokens",
        if_exists=True,
    )
    op.drop_index(
        "ix_email_verification_tokens_expires_at",
        table_name="email_verification_tokens",
        if_exists=True,
    )
