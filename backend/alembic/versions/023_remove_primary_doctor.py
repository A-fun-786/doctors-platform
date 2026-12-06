"""023_remove_primary_doctor

Revision ID: 023_remove_primary_doctor
Revises: 022_add_appointments_doctor_date_status_index
Create Date: 2026-12-03 18:20:00.000000

"""
from datetime import date, datetime, timezone
from typing import Sequence, Union
import uuid

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "023_remove_primary_doctor"
down_revision: Union[str, None] = "022_add_appointments_doctor_date_status_index"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _backfill_legacy_primary_appointments(conn: sa.Connection) -> None:
    """Create a non-login StaffMember doctor for clinics with legacy staff_id IS NULL bookings."""
    doctors_tbl = sa.table(
        "doctors",
        sa.column("id", sa.Uuid()),
        sa.column("full_name", sa.String()),
        sa.column("speciality", sa.String()),
        sa.column("phone", sa.String()),
    )
    staff_tbl = sa.table(
        "staff_members",
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("full_name", sa.String()),
        sa.column("email", sa.String()),
        sa.column("phone", sa.String()),
        sa.column("role", sa.String()),
        sa.column("speciality", sa.String()),
        sa.column("department", sa.String()),
        sa.column("employment_type", sa.String()),
        sa.column("status", sa.String()),
        sa.column("joining_date", sa.Date()),
        sa.column("base_salary_paise", sa.Integer()),
        sa.column("username", sa.String()),
        sa.column("can_login", sa.Boolean()),
        sa.column("must_change_password", sa.Boolean()),
        sa.column("token_version", sa.Integer()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    appts_tbl = sa.table(
        "appointments",
        sa.column("doctor_id", sa.Uuid()),
        sa.column("staff_id", sa.Uuid()),
    )

    legacy_doctor_ids = list(
        conn.execute(
            sa.select(sa.distinct(appts_tbl.c.doctor_id)).where(
                appts_tbl.c.staff_id.is_(None)
            )
        ).scalars()
    )

    now = datetime.now(timezone.utc)
    today = date.today()

    for doc_id in legacy_doctor_ids:
        doc_row = conn.execute(
            sa.select(
                doctors_tbl.c.full_name,
                doctors_tbl.c.speciality,
                doctors_tbl.c.phone,
            ).where(doctors_tbl.c.id == doc_id)
        ).first()
        if not doc_row:
            continue

        new_staff_id = uuid.uuid4()
        phone_val = (doc_row.phone or "").strip() or "0000000000"
        speciality_val = (doc_row.speciality or "").strip() or "General Physician"

        conn.execute(
            staff_tbl.insert().values(
                id=new_staff_id,
                doctor_id=doc_id,
                full_name=doc_row.full_name,
                email=None,
                phone=phone_val,
                role="Doctor",
                speciality=speciality_val,
                department="Clinical",
                employment_type="full_time",
                status="active",
                joining_date=today,
                base_salary_paise=0,
                username=None,
                can_login=False,
                must_change_password=False,
                token_version=1,
                created_at=now,
                updated_at=now,
            )
        )
        conn.execute(
            appts_tbl.update()
            .where(
                appts_tbl.c.doctor_id == doc_id,
                appts_tbl.c.staff_id.is_(None),
            )
            .values(staff_id=new_staff_id)
        )


def upgrade() -> None:
    conn = op.get_bind()
    dialect_name = op.get_context().dialect.name

    # 1. Drop legacy overlap constraints/triggers before backfilling and altering staff_id
    if dialect_name == "postgresql":
        op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS uq_primary_doctor_no_overlap;")
        op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS uq_staff_doctor_no_overlap;")
    elif dialect_name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")

    # 2. Backfill any legacy appointments with staff_id IS NULL
    _backfill_legacy_primary_appointments(conn)

    # 3. Inspect existing FK name on appointments.staff_id (differs between create_all and 012)
    inspector = sa.inspect(conn)
    staff_fk_names = [
        fk["name"]
        for fk in inspector.get_foreign_keys("appointments")
        if fk.get("constrained_columns") == ["staff_id"] and fk.get("name")
    ]
    existing_indexes = {idx["name"] for idx in inspector.get_indexes("appointments")}

    # 4. Enforce staff_id NOT NULL, ON DELETE RESTRICT, and single staff partial unique index
    with op.batch_alter_table("appointments") as batch_op:
        if "uq_primary_doctor_active_slot" in existing_indexes:
            batch_op.drop_index("uq_primary_doctor_active_slot")
        if "uq_staff_doctor_active_slot" in existing_indexes:
            batch_op.drop_index("uq_staff_doctor_active_slot")
        for fk_name in staff_fk_names:
            batch_op.drop_constraint(fk_name, type_="foreignkey")

        batch_op.alter_column("staff_id", existing_type=sa.Uuid(), nullable=False)
        batch_op.create_foreign_key(
            "fk_appointments_staff_id",
            "staff_members",
            ["staff_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        batch_op.create_index(
            "uq_staff_doctor_active_slot",
            ["doctor_id", "staff_id", "date", "start_time"],
            unique=True,
            postgresql_where=sa.text("status != 'CANCELLED'"),
            sqlite_where=sa.text("status != 'CANCELLED'"),
        )

    # 5. Recreate overlap exclusion constraints/triggers without staff_id IS NULL branches
    if dialect_name == "postgresql":
        op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist;")
        op.execute("""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname = 'uq_staff_doctor_no_overlap'
                ) THEN
                    ALTER TABLE appointments ADD CONSTRAINT uq_staff_doctor_no_overlap
                    EXCLUDE USING gist (
                        doctor_id WITH =,
                        staff_id WITH =,
                        (tsrange(date + start_time, date + end_time, '[)')) WITH &&
                    ) WHERE (status != 'CANCELLED');
                END IF;
            END $$;
        """)
    elif dialect_name == "sqlite":
        op.execute("""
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
        """)
        op.execute("""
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
        """)


def downgrade() -> None:
    dialect_name = op.get_context().dialect.name
    if dialect_name == "postgresql":
        op.execute("ALTER TABLE appointments DROP CONSTRAINT IF EXISTS uq_staff_doctor_no_overlap;")
    elif dialect_name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")

    with op.batch_alter_table("appointments") as batch_op:
        batch_op.drop_index("uq_staff_doctor_active_slot")
        batch_op.drop_constraint("fk_appointments_staff_id", type_="foreignkey")
        batch_op.alter_column("staff_id", existing_type=sa.Uuid(), nullable=True)
        batch_op.create_foreign_key(
            "fk_appointments_staff_id",
            "staff_members",
            ["staff_id"],
            ["id"],
            ondelete="SET NULL",
        )
        batch_op.create_index(
            "uq_primary_doctor_active_slot",
            ["doctor_id", "date", "start_time"],
            unique=True,
            postgresql_where=sa.text("status != 'CANCELLED' AND staff_id IS NULL"),
            sqlite_where=sa.text("status != 'CANCELLED' AND staff_id IS NULL"),
        )
        batch_op.create_index(
            "uq_staff_doctor_active_slot",
            ["doctor_id", "staff_id", "date", "start_time"],
            unique=True,
            postgresql_where=sa.text("status != 'CANCELLED' AND staff_id IS NOT NULL"),
            sqlite_where=sa.text("status != 'CANCELLED' AND staff_id IS NOT NULL"),
        )

    if dialect_name == "postgresql":
        op.execute("""
            DO $$
            BEGIN
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname = 'uq_primary_doctor_no_overlap'
                ) THEN
                    ALTER TABLE appointments ADD CONSTRAINT uq_primary_doctor_no_overlap
                    EXCLUDE USING gist (
                        doctor_id WITH =,
                        (tsrange(date + start_time, date + end_time, '[)')) WITH &&
                    ) WHERE (status != 'CANCELLED' AND staff_id IS NULL);
                END IF;
                IF NOT EXISTS (
                    SELECT 1 FROM pg_constraint WHERE conname = 'uq_staff_doctor_no_overlap'
                ) THEN
                    ALTER TABLE appointments ADD CONSTRAINT uq_staff_doctor_no_overlap
                    EXCLUDE USING gist (
                        doctor_id WITH =,
                        staff_id WITH =,
                        (tsrange(date + start_time, date + end_time, '[)')) WITH &&
                    ) WHERE (status != 'CANCELLED' AND staff_id IS NOT NULL);
                END IF;
            END $$;
        """)
    elif dialect_name == "sqlite":
        op.execute("""
            CREATE TRIGGER IF NOT EXISTS trg_appointment_no_overlap_insert
            BEFORE INSERT ON appointments
            FOR EACH ROW
            WHEN NEW.status != 'CANCELLED'
            BEGIN
                SELECT RAISE(ABORT, 'Slot overlap detected: practitioner already booked')
                WHERE EXISTS (
                    SELECT 1 FROM appointments
                    WHERE doctor_id = NEW.doctor_id
                      AND date = NEW.date
                      AND status != 'CANCELLED'
                      AND start_time < NEW.end_time
                      AND end_time > NEW.start_time
                      AND (
                          (NEW.staff_id IS NULL AND staff_id IS NULL)
                          OR (NEW.staff_id IS NOT NULL AND staff_id = NEW.staff_id)
                      )
                );
            END;
        """)
        op.execute("""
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
                      AND date = NEW.date
                      AND status != 'CANCELLED'
                      AND start_time < NEW.end_time
                      AND end_time > NEW.start_time
                      AND (
                          (NEW.staff_id IS NULL AND staff_id IS NULL)
                          OR (NEW.staff_id IS NOT NULL AND staff_id = NEW.staff_id)
                      )
                );
            END;
        """)
