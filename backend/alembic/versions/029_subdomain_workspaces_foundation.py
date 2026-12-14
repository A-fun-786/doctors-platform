"""029_subdomain_workspaces_foundation

Revision ID: 029_subdomain_workspaces_foundation
Revises: 028_add_refresh_tokens
Create Date: 2026-12-13 00:15:00.000000

"""
import os
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = "029_subdomain_workspaces_foundation"
down_revision: Union[str, Sequence[str], None] = "028_add_refresh_tokens"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

DOCTOR_SCOPED_TABLES = (
    "staff_members",
    "appointments",
    "schedules",
    "idempotency_records",
    "email_verification_tokens",
)


def _recreate_sqlite_staff_expression_indexes() -> None:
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


def _recreate_sqlite_appointment_triggers() -> None:
    op.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_appointment_no_overlap_insert
        BEFORE INSERT ON appointments
        FOR EACH ROW
        WHEN NEW.status != 'CANCELLED'
        BEGIN
            SELECT RAISE(ABORT, 'Slot overlap detected: practitioner already booked')
            WHERE EXISTS (
                SELECT 1 FROM appointments
                WHERE doctor_id = NEW.doctor_id
                  AND staff_id = NEW.staff_id
                  AND date = NEW.date
                  AND status != 'CANCELLED'
                  AND start_time < NEW.end_time
                  AND end_time > NEW.start_time
            );
        END;
        """
    )
    op.execute(
        """
        CREATE TRIGGER IF NOT EXISTS trg_appointment_no_overlap_update
        BEFORE UPDATE ON appointments
        FOR EACH ROW
        WHEN NEW.status != 'CANCELLED'
        BEGIN
            SELECT RAISE(ABORT, 'Slot overlap detected: practitioner already booked')
            WHERE EXISTS (
                SELECT 1 FROM appointments
                WHERE id != NEW.id
                  AND doctor_id = NEW.doctor_id
                  AND staff_id = NEW.staff_id
                  AND date = NEW.date
                  AND status != 'CANCELLED'
                  AND start_time < NEW.end_time
                  AND end_time > NEW.start_time
            );
        END;
        """
    )


def upgrade() -> None:
    dialect_name = op.get_context().dialect.name

    # 1. tenants.slug_changed_at
    op.add_column(
        "tenants",
        sa.Column("slug_changed_at", sa.DateTime(timezone=True), nullable=True),
    )

    # 2. tenant_domains
    op.create_table(
        "tenant_domains",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("hostname", sa.String(length=255), nullable=False),
        sa.Column("type", sa.String(length=30), nullable=False),
        sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("hostname", name="uq_tenant_domains_hostname"),
    )
    op.create_index(
        "ix_tenant_domains_tenant_id",
        "tenant_domains",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_tenant_domains_tenant_type",
        "tenant_domains",
        ["tenant_id", "type"],
        unique=False,
    )
    op.create_index(
        "ix_tenant_domains_type_expires",
        "tenant_domains",
        ["type", "expires_at"],
        unique=False,
    )

    # Backfill primary tenant_domains row for any pre-existing active/suspended tenants
    tenant_base_domain = (
        os.getenv("TENANT_BASE_DOMAIN", "gosmartclinic.com")
        .strip()
        .lower()
        .lstrip(".")
        or "gosmartclinic.com"
    )
    op.execute(
        sa.text(
            "INSERT INTO tenant_domains (id, tenant_id, hostname, type, created_at, updated_at) "
            "SELECT id, id, LOWER(slug) || :domain_suffix, 'primary', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP "
            "FROM tenants "
            "WHERE status IN ('active', 'suspended') "
            "AND NOT EXISTS (SELECT 1 FROM tenant_domains td WHERE td.tenant_id = tenants.id AND td.type = 'primary')"
        ).bindparams(domain_suffix=f".{tenant_base_domain}")
    )

    # 3. audit_events
    op.create_table(
        "audit_events",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("actor_type", sa.String(length=20), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=True),
        sa.Column("action", sa.String(length=100), nullable=False),
        sa.Column("ip", sa.String(length=64), nullable=True),
        sa.Column("user_agent", sa.Text(), nullable=True),
        sa.Column(
            "metadata_json",
            sa.JSON().with_variant(postgresql.JSONB(astext_type=sa.Text()), "postgresql"),
            nullable=True,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("CURRENT_TIMESTAMP"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_audit_events_tenant_id", "audit_events", ["tenant_id"], unique=False)
    op.create_index("ix_audit_events_created_at", "audit_events", ["created_at"], unique=False)
    op.create_index(
        "ix_audit_events_tenant_created",
        "audit_events",
        ["tenant_id", "created_at"],
        unique=False,
    )

    # 4. Add & backfill tenant_id on doctor-scoped tables
    for tbl in DOCTOR_SCOPED_TABLES:
        op.add_column(tbl, sa.Column("tenant_id", sa.Uuid(), nullable=True))
        op.execute(
            sa.text(
                f"UPDATE {tbl} SET tenant_id = ("
                f"SELECT tenants.id FROM tenants WHERE tenants.doctor_id = {tbl}.doctor_id"
                f") WHERE tenant_id IS NULL"
            )
        )
        op.execute(sa.text(f"DELETE FROM {tbl} WHERE tenant_id IS NULL"))

        if dialect_name == "sqlite":
            if tbl == "appointments":
                op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
                op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")

            with op.batch_alter_table(tbl) as batch_op:
                batch_op.alter_column("tenant_id", existing_type=sa.Uuid(), nullable=False)
                batch_op.create_foreign_key(
                    f"fk_{tbl}_tenant_id",
                    "tenants",
                    ["tenant_id"],
                    ["id"],
                    ondelete="CASCADE",
                )
                batch_op.create_index(f"ix_{tbl}_tenant_id", ["tenant_id"], unique=False)
                if tbl == "appointments":
                    batch_op.create_index(
                        "ix_appointments_tenant_date_status",
                        ["tenant_id", "date", "status"],
                        unique=False,
                    )

            if tbl == "staff_members":
                _recreate_sqlite_staff_expression_indexes()
            elif tbl == "appointments":
                _recreate_sqlite_appointment_triggers()
        else:
            op.alter_column(tbl, "tenant_id", existing_type=sa.Uuid(), nullable=False)
            op.create_foreign_key(
                f"fk_{tbl}_tenant_id",
                tbl,
                "tenants",
                ["tenant_id"],
                ["id"],
                ondelete="CASCADE",
            )
            op.create_index(f"ix_{tbl}_tenant_id", tbl, ["tenant_id"], unique=False)
            if tbl == "appointments":
                op.create_index(
                    "ix_appointments_tenant_date_status",
                    "appointments",
                    ["tenant_id", "date", "status"],
                    unique=False,
                )

    # 5. Add & backfill tenant_id + scope on refresh_tokens
    op.add_column("refresh_tokens", sa.Column("tenant_id", sa.Uuid(), nullable=True))
    op.add_column("refresh_tokens", sa.Column("scope", sa.String(length=20), nullable=True))

    op.execute(
        sa.text(
            "UPDATE refresh_tokens SET tenant_id = ("
            "SELECT tenants.id FROM tenants WHERE tenants.doctor_id = refresh_tokens.user_id"
            ") WHERE user_type = 'doctor' AND tenant_id IS NULL"
        )
    )
    op.execute(
        sa.text(
            "UPDATE refresh_tokens SET tenant_id = ("
            "SELECT staff_members.tenant_id FROM staff_members WHERE staff_members.id = refresh_tokens.user_id"
            ") WHERE user_type = 'staff' AND tenant_id IS NULL"
        )
    )
    op.execute(sa.text("DELETE FROM refresh_tokens WHERE tenant_id IS NULL"))
    op.execute(sa.text("UPDATE refresh_tokens SET scope = 'tenant' WHERE scope IS NULL"))

    if dialect_name == "sqlite":
        with op.batch_alter_table("refresh_tokens") as batch_op:
            batch_op.alter_column("tenant_id", existing_type=sa.Uuid(), nullable=False)
            batch_op.alter_column("scope", existing_type=sa.String(length=20), nullable=False)
            batch_op.create_foreign_key(
                "fk_refresh_tokens_tenant_id",
                "tenants",
                ["tenant_id"],
                ["id"],
                ondelete="CASCADE",
            )
            batch_op.create_index("ix_refresh_tokens_tenant_id", ["tenant_id"], unique=False)
            batch_op.create_index(
                "ix_refresh_tokens_tenant_scope",
                ["tenant_id", "scope"],
                unique=False,
            )
    else:
        op.alter_column("refresh_tokens", "tenant_id", existing_type=sa.Uuid(), nullable=False)
        op.alter_column("refresh_tokens", "scope", existing_type=sa.String(length=20), nullable=False)
        op.create_foreign_key(
            "fk_refresh_tokens_tenant_id",
            "refresh_tokens",
            "tenants",
            ["tenant_id"],
            ["id"],
            ondelete="CASCADE",
        )
        op.create_index("ix_refresh_tokens_tenant_id", "refresh_tokens", ["tenant_id"], unique=False)
        op.create_index(
            "ix_refresh_tokens_tenant_scope",
            "refresh_tokens",
            ["tenant_id", "scope"],
            unique=False,
        )


def downgrade() -> None:
    dialect_name = op.get_context().dialect.name

    # 1. Revert refresh_tokens
    if dialect_name == "sqlite":
        with op.batch_alter_table("refresh_tokens") as batch_op:
            batch_op.drop_index("ix_refresh_tokens_tenant_scope")
            batch_op.drop_index("ix_refresh_tokens_tenant_id")
            batch_op.drop_constraint("fk_refresh_tokens_tenant_id", type_="foreignkey")
            batch_op.drop_column("scope")
            batch_op.drop_column("tenant_id")
    else:
        op.drop_index("ix_refresh_tokens_tenant_scope", table_name="refresh_tokens", if_exists=True)
        op.drop_index("ix_refresh_tokens_tenant_id", table_name="refresh_tokens", if_exists=True)
        op.drop_constraint("fk_refresh_tokens_tenant_id", "refresh_tokens", type_="foreignkey")
        op.drop_column("refresh_tokens", "scope")
        op.drop_column("refresh_tokens", "tenant_id")

    # 2. Revert doctor-scoped tables
    for tbl in reversed(DOCTOR_SCOPED_TABLES):
        if dialect_name == "sqlite":
            if tbl == "appointments":
                op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
                op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")

            with op.batch_alter_table(tbl) as batch_op:
                if tbl == "appointments":
                    batch_op.drop_index("ix_appointments_tenant_date_status")
                batch_op.drop_index(f"ix_{tbl}_tenant_id")
                batch_op.drop_constraint(f"fk_{tbl}_tenant_id", type_="foreignkey")
                batch_op.drop_column("tenant_id")

            if tbl == "staff_members":
                _recreate_sqlite_staff_expression_indexes()
            elif tbl == "appointments":
                _recreate_sqlite_appointment_triggers()
        else:
            if tbl == "appointments":
                op.drop_index("ix_appointments_tenant_date_status", table_name="appointments", if_exists=True)
            op.drop_index(f"ix_{tbl}_tenant_id", table_name=tbl, if_exists=True)
            op.drop_constraint(f"fk_{tbl}_tenant_id", tbl, type_="foreignkey")
            op.drop_column(tbl, "tenant_id")

    # 3. Drop audit_events
    op.drop_index("ix_audit_events_tenant_created", table_name="audit_events", if_exists=True)
    op.drop_index("ix_audit_events_created_at", table_name="audit_events", if_exists=True)
    op.drop_index("ix_audit_events_tenant_id", table_name="audit_events", if_exists=True)
    op.drop_table("audit_events")

    # 4. Drop tenant_domains
    op.drop_index("ix_tenant_domains_type_expires", table_name="tenant_domains", if_exists=True)
    op.drop_index("ix_tenant_domains_tenant_type", table_name="tenant_domains", if_exists=True)
    op.drop_index("ix_tenant_domains_tenant_id", table_name="tenant_domains", if_exists=True)
    op.drop_table("tenant_domains")

    # 5. Drop tenants.slug_changed_at
    if dialect_name == "sqlite":
        with op.batch_alter_table("tenants") as batch_op:
            batch_op.drop_column("slug_changed_at")
    else:
        op.drop_column("tenants", "slug_changed_at")
