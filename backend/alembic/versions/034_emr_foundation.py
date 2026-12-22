"""034_emr_foundation

Revision ID: 034_emr_foundation
Revises: 033_inventory_dispatch_and_reversals
Create Date: 2026-12-23 01:15:00.000000

Clean-slate EMR foundation schema:
- Adds qualification & registration_number to doctors and staff_members
- Adds timezone, vitals_temp_unit, rx_paper_size, rx_letterhead_mode,
  and rx_letterhead_top_margin_mm (+ CHECK constraints) to tenants
- Creates patients, patient_code_counters, emr_encounters,
  emr_encounter_amendments, emr_vitals, emr_prescriptions,
  emr_prescription_items, and emr_attachments
- Cleans synthetic unlinked appointments.patient_id values, adds
  fk_appointments_patient_id_patients (ON DELETE RESTRICT) and
  ix_appointments_patient_id
- Enables and forces PostgreSQL Row-Level Security (tenant_isolation)
  on all 8 new tenant-scoped EMR tables
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

# revision identifiers, used by Alembic.
revision: str = "034_emr_foundation"
down_revision: Union[str, Sequence[str], None] = "033_inventory_dispatch_and_reversals"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

EMR_RLS_TABLES = (
    "patients",
    "patient_code_counters",
    "emr_encounters",
    "emr_encounter_amendments",
    "emr_vitals",
    "emr_prescriptions",
    "emr_prescription_items",
    "emr_attachments",
)


def _json_type() -> sa.JSON:
    return sa.JSON().with_variant(JSONB(astext_type=sa.Text()), "postgresql")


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
    json_type = _json_type()

    # 1. Extend doctors, staff_members, and tenants
    with op.batch_alter_table("doctors") as batch_op:
        batch_op.add_column(sa.Column("qualification", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("registration_number", sa.String(length=80), nullable=True))

    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.add_column(sa.Column("qualification", sa.String(length=120), nullable=True))
        batch_op.add_column(sa.Column("registration_number", sa.String(length=80), nullable=True))

    with op.batch_alter_table("tenants") as batch_op:
        batch_op.add_column(
            sa.Column(
                "timezone",
                sa.String(length=64),
                nullable=False,
                server_default="Asia/Kolkata",
            )
        )
        batch_op.add_column(
            sa.Column(
                "vitals_temp_unit",
                sa.String(length=4),
                nullable=False,
                server_default="F",
            )
        )
        batch_op.add_column(
            sa.Column(
                "rx_paper_size",
                sa.String(length=8),
                nullable=False,
                server_default="A4",
            )
        )
        batch_op.add_column(
            sa.Column(
                "rx_letterhead_mode",
                sa.String(length=16),
                nullable=False,
                server_default="digital",
            )
        )
        batch_op.add_column(
            sa.Column(
                "rx_letterhead_top_margin_mm",
                sa.Integer(),
                nullable=False,
                server_default="35",
            )
        )
        batch_op.create_check_constraint(
            "ck_tenants_vitals_temp_unit",
            "vitals_temp_unit IN ('F', 'C')",
        )
        batch_op.create_check_constraint(
            "ck_tenants_rx_paper_size",
            "rx_paper_size IN ('A4', 'A5')",
        )
        batch_op.create_check_constraint(
            "ck_tenants_rx_letterhead_mode",
            "rx_letterhead_mode IN ('digital', 'preprinted')",
        )
        batch_op.create_check_constraint(
            "ck_tenants_rx_letterhead_top_margin_non_negative",
            "rx_letterhead_top_margin_mm >= 0",
        )

    # 2. Create patients & patient_code_counters
    op.create_table(
        "patients",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=False),
        sa.Column("patient_code", sa.String(length=32), nullable=False),
        sa.Column("full_name", sa.String(length=150), nullable=False),
        sa.Column("phone", sa.String(length=32), nullable=False),
        sa.Column("gender", sa.String(length=30), nullable=True),
        sa.Column("date_of_birth", sa.Date(), nullable=True),
        sa.Column("age_years", sa.Integer(), nullable=True),
        sa.Column("blood_group", sa.String(length=10), nullable=True),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column("emergency_contact", sa.String(length=150), nullable=True),
        sa.Column(
            "allergies_status",
            sa.String(length=20),
            nullable=False,
            server_default="UNASSESSED",
        ),
        sa.Column("allergies", json_type, nullable=False),
        sa.Column("chronic_conditions", json_type, nullable=False),
        sa.Column("medical_history_notes", sa.Text(), nullable=True),
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column("created_by_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["doctor_id"], ["doctors.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("tenant_id", "patient_code", name="uq_patients_tenant_code"),
        sa.CheckConstraint(
            "allergies_status IN ('UNASSESSED', 'NKDA', 'RECORDED')",
            name="ck_patients_allergies_status",
        ),
        sa.CheckConstraint(
            "age_years IS NULL OR age_years >= 0",
            name="ck_patients_age_years_non_negative",
        ),
    )
    op.create_index("ix_patients_tenant_id", "patients", ["tenant_id"], unique=False)
    op.create_index("ix_patients_doctor_id", "patients", ["doctor_id"], unique=False)
    op.create_index("ix_patients_tenant_phone", "patients", ["tenant_id", "phone"], unique=False)
    op.execute(
        sa.text(
            "CREATE INDEX ix_patients_tenant_name_lower ON patients (tenant_id, lower(full_name))"
        )
    )

    op.create_table(
        "patient_code_counters",
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("next_seq", sa.Integer(), nullable=False, server_default="1"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id"),
        sa.CheckConstraint(
            "next_seq >= 1",
            name="ck_patient_code_counters_next_seq_positive",
        ),
    )

    # 3. Create emr_encounters & emr_encounter_amendments
    op.create_table(
        "emr_encounters",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("doctor_id", sa.Uuid(), nullable=False),
        sa.Column("patient_id", sa.Uuid(), nullable=False),
        sa.Column("appointment_id", sa.Uuid(), nullable=True),
        sa.Column("attending_staff_id", sa.Uuid(), nullable=True),
        sa.Column("visit_type", sa.String(length=20), nullable=False),
        sa.Column("visit_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="DRAFT"),
        sa.Column("chief_complaint", sa.Text(), nullable=True),
        sa.Column("clinical_findings", sa.Text(), nullable=True),
        sa.Column("diagnosis", sa.Text(), nullable=True),
        sa.Column("advice", sa.Text(), nullable=True),
        sa.Column("follow_up_date", sa.Date(), nullable=True),
        sa.Column("locked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("locked_by_id", sa.Uuid(), nullable=True),
        sa.Column("last_amended_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_amended_by_id", sa.Uuid(), nullable=True),
        sa.Column("amendment_reason", sa.Text(), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("voided_by_id", sa.Uuid(), nullable=True),
        sa.Column("void_reason", sa.Text(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["doctor_id"], ["doctors.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["appointment_id"], ["appointments.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["attending_staff_id"], ["staff_members.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("appointment_id", name="uq_emr_encounters_appointment_id"),
        sa.CheckConstraint(
            "visit_type IN ('APPOINTMENT', 'WALK_IN')",
            name="ck_emr_encounters_visit_type",
        ),
        sa.CheckConstraint(
            "status IN ('DRAFT', 'LOCKED', 'AMENDED', 'VOIDED')",
            name="ck_emr_encounters_status",
        ),
        sa.CheckConstraint(
            "version >= 1",
            name="ck_emr_encounters_version_positive",
        ),
    )
    op.create_index("ix_emr_encounters_tenant_id", "emr_encounters", ["tenant_id"], unique=False)
    op.create_index("ix_emr_encounters_doctor_id", "emr_encounters", ["doctor_id"], unique=False)
    op.create_index("ix_emr_encounters_patient_id", "emr_encounters", ["patient_id"], unique=False)
    op.create_index(
        "ix_emr_encounters_attending_staff_id",
        "emr_encounters",
        ["attending_staff_id"],
        unique=False,
    )
    op.create_index("ix_emr_encounters_visit_date", "emr_encounters", ["visit_date"], unique=False)
    op.create_index(
        "ix_emr_encounters_tenant_date_status",
        "emr_encounters",
        ["tenant_id", "visit_date", "status"],
        unique=False,
    )
    op.create_index(
        "ix_emr_encounters_tenant_patient_date",
        "emr_encounters",
        ["tenant_id", "patient_id", "visit_date"],
        unique=False,
    )
    op.create_index(
        "ix_emr_encounters_tenant_staff_date",
        "emr_encounters",
        ["tenant_id", "attending_staff_id", "visit_date"],
        unique=False,
    )

    op.create_table(
        "emr_encounter_amendments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("encounter_id", sa.Uuid(), nullable=False),
        sa.Column("action", sa.String(length=20), nullable=False),
        sa.Column("actor_id", sa.Uuid(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("before_snapshot", json_type, nullable=True),
        sa.Column("after_snapshot", json_type, nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["encounter_id"], ["emr_encounters.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "action IN ('AMEND', 'VOID')",
            name="ck_emr_encounter_amendments_action",
        ),
    )
    op.create_index(
        "ix_emr_encounter_amendments_tenant_id",
        "emr_encounter_amendments",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_emr_encounter_amendments_encounter_id",
        "emr_encounter_amendments",
        ["encounter_id"],
        unique=False,
    )

    # 4. Create emr_vitals, emr_prescriptions, emr_prescription_items, emr_attachments
    op.create_table(
        "emr_vitals",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("encounter_id", sa.Uuid(), nullable=False),
        sa.Column("patient_id", sa.Uuid(), nullable=False),
        sa.Column("bp_systolic", sa.Integer(), nullable=True),
        sa.Column("bp_diastolic", sa.Integer(), nullable=True),
        sa.Column("pulse_bpm", sa.Integer(), nullable=True),
        sa.Column("temperature_c", sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column("spo2_pct", sa.Integer(), nullable=True),
        sa.Column("weight_kg", sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column("height_cm", sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column("bmi", sa.Numeric(precision=5, scale=2), nullable=True),
        sa.Column("respiratory_rate", sa.Integer(), nullable=True),
        sa.Column("recorded_by_id", sa.Uuid(), nullable=True),
        sa.Column("recorded_by_role", sa.String(length=50), nullable=True),
        sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["encounter_id"], ["emr_encounters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("encounter_id", name="uq_emr_vitals_encounter_id"),
        sa.CheckConstraint(
            "spo2_pct IS NULL OR (spo2_pct >= 0 AND spo2_pct <= 100)",
            name="ck_emr_vitals_spo2_pct_range",
        ),
    )
    op.create_index("ix_emr_vitals_tenant_id", "emr_vitals", ["tenant_id"], unique=False)
    op.create_index("ix_emr_vitals_patient_id", "emr_vitals", ["patient_id"], unique=False)

    op.create_table(
        "emr_prescriptions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("encounter_id", sa.Uuid(), nullable=False),
        sa.Column("patient_id", sa.Uuid(), nullable=False),
        sa.Column("prescribed_by_id", sa.Uuid(), nullable=True),
        sa.Column("prescribed_by_name", sa.String(length=150), nullable=True),
        sa.Column("prescribed_by_qualification", sa.String(length=120), nullable=True),
        sa.Column("prescribed_by_registration_no", sa.String(length=80), nullable=True),
        sa.Column("general_instructions", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["encounter_id"], ["emr_encounters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("encounter_id", name="uq_emr_prescriptions_encounter_id"),
    )
    op.create_index(
        "ix_emr_prescriptions_tenant_id",
        "emr_prescriptions",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_emr_prescriptions_patient_id",
        "emr_prescriptions",
        ["patient_id"],
        unique=False,
    )

    op.create_table(
        "emr_prescription_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("prescription_id", sa.Uuid(), nullable=False),
        sa.Column("inventory_item_id", sa.Uuid(), nullable=True),
        sa.Column("medicine_name", sa.String(length=200), nullable=False),
        sa.Column("dosage", sa.String(length=100), nullable=True),
        sa.Column("frequency", sa.String(length=50), nullable=True),
        sa.Column("meal_timing", sa.String(length=30), nullable=True),
        sa.Column("duration", sa.String(length=60), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["prescription_id"], ["emr_prescriptions.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["inventory_item_id"], ["inventory_items.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "sort_order >= 0",
            name="ck_emr_prescription_items_sort_order_non_negative",
        ),
    )
    op.create_index(
        "ix_emr_prescription_items_tenant_id",
        "emr_prescription_items",
        ["tenant_id"],
        unique=False,
    )
    op.create_index(
        "ix_emr_prescription_items_prescription_id",
        "emr_prescription_items",
        ["prescription_id"],
        unique=False,
    )

    op.create_table(
        "emr_attachments",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("encounter_id", sa.Uuid(), nullable=False),
        sa.Column("patient_id", sa.Uuid(), nullable=False),
        sa.Column("category", sa.String(length=30), nullable=False, server_default="OTHER"),
        sa.Column("title", sa.String(length=200), nullable=True),
        sa.Column("original_filename", sa.String(length=255), nullable=True),
        sa.Column("mime_type", sa.String(length=100), nullable=True),
        sa.Column("file_size_bytes", sa.Integer(), nullable=True),
        sa.Column("storage_key", sa.String(length=512), nullable=False),
        sa.Column("uploaded_by_id", sa.Uuid(), nullable=True),
        sa.Column("uploaded_by_role", sa.String(length=50), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("deleted_by_id", sa.Uuid(), nullable=True),
        sa.Column("delete_reason", sa.Text(), nullable=True),
        sa.ForeignKeyConstraint(["tenant_id"], ["tenants.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["encounter_id"], ["emr_encounters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
        sa.CheckConstraint(
            "category IN ('LAB_REPORT', 'SCAN_IMAGING', 'OLD_PRESCRIPTION', 'DISCHARGE_SUMMARY', 'OTHER')",
            name="ck_emr_attachments_category",
        ),
        sa.CheckConstraint(
            "file_size_bytes IS NULL OR file_size_bytes >= 0",
            name="ck_emr_attachments_file_size_non_negative",
        ),
    )
    op.create_index("ix_emr_attachments_tenant_id", "emr_attachments", ["tenant_id"], unique=False)
    op.create_index(
        "ix_emr_attachments_encounter_id",
        "emr_attachments",
        ["encounter_id"],
        unique=False,
    )
    op.create_index("ix_emr_attachments_patient_id", "emr_attachments", ["patient_id"], unique=False)

    # 5. Clean unlinked synthetic appointment patient_ids, then add FK + index
    op.execute(sa.text("UPDATE appointments SET patient_id = NULL WHERE patient_id IS NOT NULL"))
    if dialect_name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")
    with op.batch_alter_table("appointments") as batch_op:
        batch_op.create_foreign_key(
            "fk_appointments_patient_id_patients",
            "patients",
            ["patient_id"],
            ["id"],
            ondelete="RESTRICT",
        )
    op.create_index("ix_appointments_patient_id", "appointments", ["patient_id"], unique=False)
    if dialect_name == "sqlite":
        _recreate_sqlite_appointment_triggers()

    # 6. PostgreSQL Row-Level Security on all 8 EMR tables
    if dialect_name == "postgresql":
        for table_name in EMR_RLS_TABLES:
            op.execute(f"ALTER TABLE {table_name} ENABLE ROW LEVEL SECURITY;")
            op.execute(f"ALTER TABLE {table_name} FORCE ROW LEVEL SECURITY;")
            op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
            op.execute(
                f"""
                CREATE POLICY tenant_isolation ON {table_name}
                  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
                  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
                """
            )


def downgrade() -> None:
    dialect_name = op.get_context().dialect.name

    if dialect_name == "postgresql":
        for table_name in reversed(EMR_RLS_TABLES):
            op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table_name};")
            op.execute(f"ALTER TABLE {table_name} NO FORCE ROW LEVEL SECURITY;")
            op.execute(f"ALTER TABLE {table_name} DISABLE ROW LEVEL SECURITY;")

    op.drop_index("ix_appointments_patient_id", table_name="appointments", if_exists=True)
    if dialect_name == "sqlite":
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_update;")
        op.execute("DROP TRIGGER IF EXISTS trg_appointment_no_overlap_insert;")
    with op.batch_alter_table("appointments") as batch_op:
        batch_op.drop_constraint("fk_appointments_patient_id_patients", type_="foreignkey")
    if dialect_name == "sqlite":
        _recreate_sqlite_appointment_triggers()

    op.drop_index("ix_emr_attachments_patient_id", table_name="emr_attachments", if_exists=True)
    op.drop_index("ix_emr_attachments_encounter_id", table_name="emr_attachments", if_exists=True)
    op.drop_index("ix_emr_attachments_tenant_id", table_name="emr_attachments", if_exists=True)
    op.drop_table("emr_attachments")

    op.drop_index(
        "ix_emr_prescription_items_prescription_id",
        table_name="emr_prescription_items",
        if_exists=True,
    )
    op.drop_index(
        "ix_emr_prescription_items_tenant_id",
        table_name="emr_prescription_items",
        if_exists=True,
    )
    op.drop_table("emr_prescription_items")

    op.drop_index(
        "ix_emr_prescriptions_patient_id",
        table_name="emr_prescriptions",
        if_exists=True,
    )
    op.drop_index(
        "ix_emr_prescriptions_tenant_id",
        table_name="emr_prescriptions",
        if_exists=True,
    )
    op.drop_table("emr_prescriptions")

    op.drop_index("ix_emr_vitals_patient_id", table_name="emr_vitals", if_exists=True)
    op.drop_index("ix_emr_vitals_tenant_id", table_name="emr_vitals", if_exists=True)
    op.drop_table("emr_vitals")

    op.drop_index(
        "ix_emr_encounter_amendments_encounter_id",
        table_name="emr_encounter_amendments",
        if_exists=True,
    )
    op.drop_index(
        "ix_emr_encounter_amendments_tenant_id",
        table_name="emr_encounter_amendments",
        if_exists=True,
    )
    op.drop_table("emr_encounter_amendments")

    op.drop_index(
        "ix_emr_encounters_tenant_staff_date",
        table_name="emr_encounters",
        if_exists=True,
    )
    op.drop_index(
        "ix_emr_encounters_tenant_patient_date",
        table_name="emr_encounters",
        if_exists=True,
    )
    op.drop_index(
        "ix_emr_encounters_tenant_date_status",
        table_name="emr_encounters",
        if_exists=True,
    )
    op.drop_index("ix_emr_encounters_visit_date", table_name="emr_encounters", if_exists=True)
    op.drop_index(
        "ix_emr_encounters_attending_staff_id",
        table_name="emr_encounters",
        if_exists=True,
    )
    op.drop_index("ix_emr_encounters_patient_id", table_name="emr_encounters", if_exists=True)
    op.drop_index("ix_emr_encounters_doctor_id", table_name="emr_encounters", if_exists=True)
    op.drop_index("ix_emr_encounters_tenant_id", table_name="emr_encounters", if_exists=True)
    op.drop_table("emr_encounters")

    op.drop_table("patient_code_counters")

    op.execute(sa.text("DROP INDEX IF EXISTS ix_patients_tenant_name_lower"))
    op.drop_index("ix_patients_tenant_phone", table_name="patients", if_exists=True)
    op.drop_index("ix_patients_doctor_id", table_name="patients", if_exists=True)
    op.drop_index("ix_patients_tenant_id", table_name="patients", if_exists=True)
    op.drop_table("patients")

    with op.batch_alter_table("tenants") as batch_op:
        batch_op.drop_constraint(
            "ck_tenants_rx_letterhead_top_margin_non_negative",
            type_="check",
        )
        batch_op.drop_constraint("ck_tenants_rx_letterhead_mode", type_="check")
        batch_op.drop_constraint("ck_tenants_rx_paper_size", type_="check")
        batch_op.drop_constraint("ck_tenants_vitals_temp_unit", type_="check")
        batch_op.drop_column("rx_letterhead_top_margin_mm")
        batch_op.drop_column("rx_letterhead_mode")
        batch_op.drop_column("rx_paper_size")
        batch_op.drop_column("vitals_temp_unit")
        batch_op.drop_column("timezone")

    with op.batch_alter_table("staff_members") as batch_op:
        batch_op.drop_column("registration_number")
        batch_op.drop_column("qualification")

    with op.batch_alter_table("doctors") as batch_op:
        batch_op.drop_column("registration_number")
        batch_op.drop_column("qualification")
