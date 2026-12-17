"""
Populated Alembic migration tests for SQLite and PostgreSQL (#38, #91, #93).

Covers pre-017 seeding -> upgrade through 017 -> 023 -> head (027), overlap triggers /
PostgreSQL GiST exclusion constraints, unique/composite indexes, downgrade/re-upgrade,
and Alembic model-vs-migration drift check.
"""
from datetime import date, datetime, time, timedelta, timezone
import contextlib
import io
import os
from pathlib import Path
import uuid

from alembic import command
from alembic.config import Config
import pytest
import sqlalchemy as sa
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine.url import make_url
from sqlalchemy.exc import IntegrityError


BACKEND_DIR = Path(__file__).resolve().parents[1]


def _make_alembic_cfg(db_url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    # Escape '%' for configparser interpolation used inside Alembic Config.set_main_option
    cfg.set_main_option("sqlalchemy.url", db_url.replace("%", "%%"))
    return cfg


def _seed_pre_017_data(conn: sa.Connection) -> dict:
    """Seed realistic doctors, tenants, staff, legacy appointments, and verification tokens at rev 016."""
    now = datetime(2026, 12, 1, 10, 0, tzinfo=timezone.utc)
    doc_id = uuid.uuid4()
    tenant_id = uuid.uuid4()
    staff_doc_id = uuid.uuid4()
    staff_nurse_id = uuid.uuid4()
    appt_booked_id = uuid.uuid4()
    appt_cancelled_id = uuid.uuid4()
    token_expired_id = uuid.uuid4()
    token_active_id = uuid.uuid4()

    doctors_tbl = sa.table(
        "doctors",
        sa.column("id", sa.Uuid()),
        sa.column("email", sa.String()),
        sa.column("full_name", sa.String()),
        sa.column("phone", sa.String()),
        sa.column("speciality", sa.String()),
        sa.column("onboarding_completed", sa.Boolean()),
        sa.column("auth_provider", sa.String()),
        sa.column("is_active", sa.Boolean()),
        sa.column("email_verified", sa.Boolean()),
        sa.column("failed_login_attempts", sa.Integer()),
        sa.column("token_version", sa.Integer()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    tenants_tbl = sa.table(
        "tenants",
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("slug", sa.String()),
        sa.column("status", sa.String()),
        sa.column("service_appointment", sa.Boolean()),
        sa.column("service_video_consultation", sa.Boolean()),
        sa.column("service_medicine_inventory", sa.Boolean()),
        sa.column("service_lab_reports", sa.Boolean()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    staff_tbl = sa.table(
        "staff_members",
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("full_name", sa.String()),
        sa.column("email", sa.String()),
        sa.column("phone", sa.String()),
        sa.column("role", sa.String()),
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
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("patient_name", sa.String()),
        sa.column("date", sa.Date()),
        sa.column("start_time", sa.Time()),
        sa.column("end_time", sa.Time()),
        sa.column("status", sa.String()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    tokens_tbl = sa.table(
        "email_verification_tokens",
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("token_hash", sa.String()),
        sa.column("purpose", sa.String()),
        sa.column("expires_at", sa.DateTime(timezone=True)),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )

    conn.execute(
        doctors_tbl.insert().values(
            id=doc_id,
            email="populated.owner@clinic.test",
            full_name="Dr. Populated Owner",
            phone="+919876543210",
            speciality="Cardiology",
            onboarding_completed=True,
            auth_provider="email",
            is_active=True,
            email_verified=True,
            failed_login_attempts=0,
            token_version=1,
            created_at=now,
            updated_at=now,
        )
    )
    conn.execute(
        tenants_tbl.insert().values(
            id=tenant_id,
            doctor_id=doc_id,
            slug="dr-populated-owner",
            status="active",
            service_appointment=True,
            service_video_consultation=True,
            service_medicine_inventory=False,
            service_lab_reports=False,
            created_at=now,
            updated_at=now,
        )
    )
    conn.execute(
        staff_tbl.insert().values(
            [
                {
                    "id": staff_doc_id,
                    "doctor_id": doc_id,
                    "full_name": "Dr. Staff Practitioner",
                    "email": "Staff.Doc@Clinic.Test",
                    "phone": "+919876543211",
                    "role": "Doctor",
                    "department": "Clinical",
                    "employment_type": "full_time",
                    "status": "active",
                    "joining_date": date(2026, 11, 1),
                    "base_salary_paise": 120000,
                    "username": "Dr.Staff@Clinic.GoSmartClinic.com",
                    "can_login": True,
                    "must_change_password": False,
                    "token_version": 1,
                    "created_at": now,
                    "updated_at": now,
                },
                {
                    "id": staff_nurse_id,
                    "doctor_id": doc_id,
                    "full_name": "Nurse Priya",
                    "email": None,
                    "phone": "+919876543212",
                    "role": "Nurse",
                    "department": "Nursing",
                    "employment_type": "full_time",
                    "status": "active",
                    "joining_date": date(2026, 11, 1),
                    "base_salary_paise": 45000,
                    "username": "Nurse.Priya",
                    "can_login": False,
                    "must_change_password": False,
                    "token_version": 1,
                    "created_at": now,
                    "updated_at": now,
                },
            ]
        )
    )
    conn.execute(
        appts_tbl.insert().values(
            [
                {
                    "id": appt_booked_id,
                    "doctor_id": doc_id,
                    "patient_name": "Legacy Booked Patient",
                    "date": date(2026, 12, 15),
                    "start_time": time(9, 0),
                    "end_time": time(9, 30),
                    "status": "BOOKED",
                    "created_at": now,
                    "updated_at": now,
                },
                {
                    "id": appt_cancelled_id,
                    "doctor_id": doc_id,
                    "patient_name": "Legacy Cancelled Patient",
                    "date": date(2026, 12, 15),
                    "start_time": time(9, 0),
                    "end_time": time(9, 30),
                    "status": "CANCELLED",
                    "created_at": now,
                    "updated_at": now,
                },
            ]
        )
    )
    conn.execute(
        tokens_tbl.insert().values(
            [
                {
                    "id": token_expired_id,
                    "doctor_id": doc_id,
                    "token_hash": "expired-hash-01",
                    "purpose": "email_verification",
                    "expires_at": now - timedelta(hours=2),
                    "created_at": now - timedelta(hours=3),
                    "updated_at": now - timedelta(hours=3),
                },
                {
                    "id": token_active_id,
                    "doctor_id": doc_id,
                    "token_hash": "active-hash-01",
                    "purpose": "password_reset",
                    "expires_at": now + timedelta(hours=2),
                    "created_at": now,
                    "updated_at": now,
                },
            ]
        )
    )

    return {
        "doc_id": doc_id,
        "tenant_id": tenant_id,
        "staff_doc_id": staff_doc_id,
        "staff_nurse_id": staff_nurse_id,
        "appt_booked_id": appt_booked_id,
        "appt_cancelled_id": appt_cancelled_id,
    }


def _assert_head_indexes_and_backfill(engine: sa.Engine, seeded: dict) -> uuid.UUID:
    """Assert populated data backfill, normalized identities, and head indexes."""
    with engine.connect() as conn:
        inspector = inspect(conn)

        appt_cols = {c["name"]: c for c in inspector.get_columns("appointments")}
        assert appt_cols["staff_id"]["nullable"] is False

        appt_indexes = {idx["name"] for idx in inspector.get_indexes("appointments")}
        assert "uq_staff_doctor_active_slot" in appt_indexes
        assert "ix_appointments_doctor_date_status" in appt_indexes
        assert "ix_appointments_staff_id" in appt_indexes

        staff_indexes = {idx["name"] for idx in inspector.get_indexes("staff_members")}
        assert "ix_staff_members_doctor_id" in staff_indexes

        evt_indexes = {idx["name"] for idx in inspector.get_indexes("email_verification_tokens")}
        assert "ix_email_verification_tokens_expires_at" in evt_indexes
        assert "ix_evt_doctor_purpose_expires" in evt_indexes

        idem_constraints = {c["name"] for c in inspector.get_unique_constraints("idempotency_records")}
        assert "uq_idempotency_doctor_endpoint_key" in idem_constraints

        rt_indexes = {idx["name"] for idx in inspector.get_indexes("refresh_tokens")}
        assert "ix_refresh_tokens_user_type_user_id" in rt_indexes
        assert "ix_refresh_tokens_family_id" in rt_indexes
        assert "ix_refresh_tokens_expires_at" in rt_indexes
        rt_constraints = {c["name"] for c in inspector.get_unique_constraints("refresh_tokens")}
        assert "uq_refresh_tokens_token_hash" in rt_constraints

        # Verify legacy appointments were backfilled to a single non-login Doctor staff row
        appts_tbl = sa.table(
            "appointments",
            sa.column("id", sa.Uuid()),
            sa.column("staff_id", sa.Uuid()),
        )
        booked_staff_id = conn.scalar(
            sa.select(appts_tbl.c.staff_id).where(appts_tbl.c.id == seeded["appt_booked_id"])
        )
        cancelled_staff_id = conn.scalar(
            sa.select(appts_tbl.c.staff_id).where(appts_tbl.c.id == seeded["appt_cancelled_id"])
        )
        assert booked_staff_id is not None
        assert booked_staff_id == cancelled_staff_id

        # Verify 020 normalized mixed-case staff username & email to lowercase
        staff_tbl = sa.table(
            "staff_members",
            sa.column("id", sa.Uuid()),
            sa.column("username", sa.String()),
            sa.column("email", sa.String()),
        )
        row = conn.execute(
            sa.select(staff_tbl.c.username, staff_tbl.c.email).where(
                staff_tbl.c.id == seeded["staff_doc_id"]
            )
        ).first()
        assert row is not None
        assert row.username == "dr.staff@clinic.gosmartclinic.com"
        assert row.email == "staff.doc@clinic.test"

        return booked_staff_id


def _assert_overlap_enforcement(
    engine: sa.Engine,
    doc_id: uuid.UUID,
    tenant_id: uuid.UUID,
    staff_a_id: uuid.UUID,
    staff_b_id: uuid.UUID,
) -> None:
    """Verify DB-level overlap rejection for same practitioner and permission for CANCELLED / sibling doctor."""
    now = datetime(2026, 12, 2, 10, 0, tzinfo=timezone.utc)
    appts_tbl = sa.table(
        "appointments",
        sa.column("id", sa.Uuid()),
        sa.column("doctor_id", sa.Uuid()),
        sa.column("tenant_id", sa.Uuid()),
        sa.column("staff_id", sa.Uuid()),
        sa.column("patient_name", sa.String()),
        sa.column("date", sa.Date()),
        sa.column("start_time", sa.Time()),
        sa.column("end_time", sa.Time()),
        sa.column("status", sa.String()),
        sa.column("created_at", sa.DateTime(timezone=True)),
        sa.column("updated_at", sa.DateTime(timezone=True)),
    )
    target_day = date(2026, 12, 20)

    with engine.begin() as conn:
        conn.execute(
            appts_tbl.insert().values(
                id=uuid.uuid4(),
                doctor_id=doc_id,
                tenant_id=tenant_id,
                staff_id=staff_a_id,
                patient_name="Slot Winner",
                date=target_day,
                start_time=time(10, 0),
                end_time=time(10, 30),
                status="BOOKED",
                created_at=now,
                updated_at=now,
            )
        )

    # Overlapping [10:15, 10:45) BOOKED on same practitioner must fail at DB level
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(
                appts_tbl.insert().values(
                    id=uuid.uuid4(),
                    doctor_id=doc_id,
                    tenant_id=tenant_id,
                    staff_id=staff_a_id,
                    patient_name="Overlapping Booking",
                    date=target_day,
                    start_time=time(10, 15),
                    end_time=time(10, 45),
                    status="BOOKED",
                    created_at=now,
                    updated_at=now,
                )
            )

    # Overlapping CANCELLED booking and overlapping sibling practitioner booking must succeed
    with engine.begin() as conn:
        conn.execute(
            appts_tbl.insert().values(
                [
                    {
                        "id": uuid.uuid4(),
                        "doctor_id": doc_id,
                        "tenant_id": tenant_id,
                        "staff_id": staff_a_id,
                        "patient_name": "Cancelled Overlap",
                        "date": target_day,
                        "start_time": time(10, 15),
                        "end_time": time(10, 45),
                        "status": "CANCELLED",
                        "created_at": now,
                        "updated_at": now,
                    },
                    {
                        "id": uuid.uuid4(),
                        "doctor_id": doc_id,
                        "tenant_id": tenant_id,
                        "staff_id": staff_b_id,
                        "patient_name": "Sibling Practitioner Slot",
                        "date": target_day,
                        "start_time": time(10, 15),
                        "end_time": time(10, 45),
                        "status": "BOOKED",
                        "created_at": now,
                        "updated_at": now,
                    },
                ]
            )
        )


def test_populated_sqlite_migration_017_through_head_and_overlap_triggers(tmp_path):
    """Seed data pre-017 on SQLite, upgrade 017 -> 023 -> head, verify triggers & downgrade/re-upgrade."""
    db_file = tmp_path / "populated_sqlite.db"
    db_url = f"sqlite:///{db_file}"
    cfg = _make_alembic_cfg(db_url)

    command.upgrade(cfg, "016_staff_authentication")

    engine = create_engine(db_url)
    try:
        with engine.begin() as conn:
            seeded = _seed_pre_017_data(conn)

        command.upgrade(cfg, "017_multi_doctor_appointments")
        command.upgrade(cfg, "023_remove_primary_doctor")
        command.upgrade(cfg, "head")

        backfilled_staff_id = _assert_head_indexes_and_backfill(engine, seeded)

        with engine.connect() as conn:
            idx_rows = conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='index'")
            ).fetchall()
            sqlite_index_names = {r[0] for r in idx_rows}
            assert "uq_staff_username_lower" in sqlite_index_names
            assert "uq_staff_login_email_lower" in sqlite_index_names

            trig_rows = conn.execute(
                text("SELECT name FROM sqlite_master WHERE type='trigger'")
            ).fetchall()
            trigger_names = {r[0] for r in trig_rows}
            assert "trg_appointment_no_overlap_insert" in trigger_names
            assert "trg_appointment_no_overlap_update" in trigger_names

        _assert_overlap_enforcement(
            engine,
            doc_id=seeded["doc_id"],
            tenant_id=seeded["tenant_id"],
            staff_a_id=seeded["staff_doc_id"],
            staff_b_id=backfilled_staff_id,
        )

        # Downgrade to 026 and re-upgrade to head, then downgrade through 023 -> 022 and re-upgrade
        command.downgrade(cfg, "026_widen_staff_username")
        command.upgrade(cfg, "head")
        command.downgrade(cfg, "022_add_appointments_doctor_date_status_index")
        with engine.connect() as conn:
            cols_022 = {c["name"]: c for c in inspect(conn).get_columns("appointments")}
            assert cols_022["staff_id"]["nullable"] is True
        command.upgrade(cfg, "head")
        _assert_head_indexes_and_backfill(engine, seeded)
    finally:
        engine.dispose()


def test_populated_postgres_migration_chain_and_gist_constraint():
    """
    Runs against PostgreSQL when TEST_DATABASE_URL uses postgresql (as in CI).
    Creates an isolated temporary database, seeds pre-017 data, upgrades to head,
    verifies btree_gist + uq_staff_doctor_no_overlap + unique indexes + alembic check,
    tests downgrade/re-upgrade, and drops the temporary database cleanly.
    """
    test_db_url = os.environ.get("TEST_DATABASE_URL", "")
    if not test_db_url.startswith("postgresql"):
        pytest.skip("TEST_DATABASE_URL is not PostgreSQL; skipping PostgreSQL populated migration test")

    parsed_url = make_url(test_db_url)
    admin_url = parsed_url.set(database="postgres")
    temp_db_name = f"mig_pop_{uuid.uuid4().hex[:12]}"
    isolated_url = parsed_url.set(database=temp_db_name).render_as_string(hide_password=False)

    admin_engine = create_engine(admin_url, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{temp_db_name}"'))

    engine = create_engine(isolated_url)
    try:
        cfg = _make_alembic_cfg(isolated_url)
        command.upgrade(cfg, "016_staff_authentication")

        with engine.begin() as conn:
            seeded = _seed_pre_017_data(conn)

        command.upgrade(cfg, "017_multi_doctor_appointments")
        command.upgrade(cfg, "023_remove_primary_doctor")
        command.upgrade(cfg, "head")

        backfilled_staff_id = _assert_head_indexes_and_backfill(engine, seeded)

        with engine.connect() as conn:
            has_gist = conn.execute(
                text("SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'")
            ).scalar()
            assert has_gist == 1

            has_excl = conn.execute(
                text("SELECT 1 FROM pg_constraint WHERE conname = 'uq_staff_doctor_no_overlap'")
            ).scalar()
            assert has_excl == 1

            pg_idx_names = {
                row[0]
                for row in conn.execute(
                    text("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")
                ).fetchall()
            }
            assert "uq_staff_username_lower" in pg_idx_names
            assert "uq_staff_login_email_lower" in pg_idx_names
            assert "uq_staff_doctor_active_slot" in pg_idx_names
            assert "ix_email_verification_tokens_expires_at" in pg_idx_names
            assert "ix_evt_doctor_purpose_expires" in pg_idx_names
            assert "ix_refresh_tokens_user_type_user_id" in pg_idx_names
            assert "ix_refresh_tokens_family_id" in pg_idx_names
            assert "ix_refresh_tokens_expires_at" in pg_idx_names

        _assert_overlap_enforcement(
            engine,
            doc_id=seeded["doc_id"],
            tenant_id=seeded["tenant_id"],
            staff_a_id=seeded["staff_doc_id"],
            staff_b_id=backfilled_staff_id,
        )

        # Verify Alembic detects zero model-vs-migration drift on PostgreSQL
        command.check(cfg)

        # Verify bidirectional downgrade/re-upgrade through 023 -> 022 -> head
        command.downgrade(cfg, "022_add_appointments_doctor_date_status_index")
        with engine.connect() as conn:
            cols_022 = {c["name"]: c for c in inspect(conn).get_columns("appointments")}
            assert cols_022["staff_id"]["nullable"] is True
        command.upgrade(cfg, "head")
        command.check(cfg)
    finally:
        engine.dispose()
        with admin_engine.connect() as conn:
            conn.execute(
                text(
                    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                    "WHERE datname = :db_name AND pid <> pg_backend_pid()"
                ),
                {"db_name": temp_db_name},
            )
            conn.execute(text(f'DROP DATABASE IF EXISTS "{temp_db_name}"'))
        admin_engine.dispose()


def test_make_alembic_cfg_escapes_percent_encoded_url():
    """Verify _make_alembic_cfg preserves URLs containing percent-encoded password characters."""
    raw_url = "postgresql+psycopg://user:p%40ss%25word@localhost:5432/doctor_platform"
    cfg = _make_alembic_cfg(raw_url)
    assert cfg.get_main_option("sqlalchemy.url") == raw_url


def test_postgres_offline_ddl_generation_027_and_downgrade():
    """Verify migration 027 emits clean PostgreSQL DDL in offline SQL mode (no SQLite leakage)."""
    cfg = _make_alembic_cfg("postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform")

    upgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(upgrade_buf):
        command.upgrade(cfg, "026_widen_staff_username:027_architecture_indexes_and_cleanup", sql=True)
    upgrade_sql = upgrade_buf.getvalue()

    assert "CREATE INDEX IF NOT EXISTS ix_email_verification_tokens_expires_at" in upgrade_sql
    assert "CREATE INDEX IF NOT EXISTS ix_evt_doctor_purpose_expires" in upgrade_sql
    assert "CREATE INDEX IF NOT EXISTS ix_appointments_staff_id" in upgrade_sql
    assert "CREATE INDEX IF NOT EXISTS ix_staff_members_doctor_id" in upgrade_sql
    assert "uq_staff_username_lower" not in upgrade_sql
    assert "uq_staff_login_email_lower" not in upgrade_sql

    downgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(downgrade_buf):
        command.downgrade(cfg, "027_architecture_indexes_and_cleanup:026_widen_staff_username", sql=True)
    downgrade_sql = downgrade_buf.getvalue()

    assert "DROP INDEX IF EXISTS ix_staff_members_doctor_id" in downgrade_sql
    assert "DROP INDEX IF EXISTS ix_appointments_staff_id" in downgrade_sql
    assert "DROP INDEX IF EXISTS ix_evt_doctor_purpose_expires" in downgrade_sql
    assert "DROP INDEX IF EXISTS ix_email_verification_tokens_expires_at" in downgrade_sql


def test_postgres_offline_ddl_generation_028_and_downgrade():
    """Verify migration 028 emits clean PostgreSQL DDL for refresh_tokens in offline SQL mode."""
    cfg = _make_alembic_cfg("postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform")

    upgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(upgrade_buf):
        command.upgrade(cfg, "027_architecture_indexes_and_cleanup:028_add_refresh_tokens", sql=True)
    upgrade_sql = upgrade_buf.getvalue()

    assert "CREATE TABLE refresh_tokens" in upgrade_sql
    assert "uq_refresh_tokens_token_hash" in upgrade_sql
    assert "ix_refresh_tokens_user_type_user_id" in upgrade_sql
    assert "ix_refresh_tokens_family_id" in upgrade_sql
    assert "ix_refresh_tokens_expires_at" in upgrade_sql

    downgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(downgrade_buf):
        command.downgrade(cfg, "028_add_refresh_tokens:027_architecture_indexes_and_cleanup", sql=True)
    downgrade_sql = downgrade_buf.getvalue()

    assert "DROP INDEX IF EXISTS ix_refresh_tokens_expires_at" in downgrade_sql
    assert "DROP TABLE refresh_tokens" in downgrade_sql


def test_sqlite_head_matches_refresh_token_metadata(tmp_path):
    """P5-QA-005: Verify migration 028 schema matches RefreshToken SQLAlchemy metadata via Alembic compare_metadata."""
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from app.models.refresh_token import RefreshToken

    db_file = tmp_path / "refresh_meta_check.db"
    db_url = f"sqlite:///{db_file}"
    cfg = _make_alembic_cfg(db_url)
    command.upgrade(cfg, "head")

    def _only_refresh_tokens(obj, name, type_, _reflected, _compare_to):
        if type_ == "table":
            return name == "refresh_tokens"
        table = getattr(obj, "table", None)
        if table is not None:
            return table.name == "refresh_tokens"
        return False

    engine = create_engine(db_url)
    try:
        with engine.connect() as conn:
            mc = MigrationContext.configure(
                conn,
                opts={"include_object": _only_refresh_tokens},
            )
            diffs = compare_metadata(mc, RefreshToken.metadata)
            assert diffs == []
    finally:
        engine.dispose()


def test_postgres_offline_ddl_chain_024_to_head():
    """P5-QA-005: Verify 024 -> head (028) PostgreSQL offline DDL generation completes cleanly."""
    cfg = _make_alembic_cfg("postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform")

    full_buf = io.StringIO()
    with contextlib.redirect_stdout(full_buf):
        command.upgrade(cfg, "023_remove_primary_doctor:head", sql=True)
    full_sql = full_buf.getvalue()

    assert "CREATE TABLE refresh_tokens" in full_sql
    assert "uq_refresh_tokens_token_hash" in full_sql
    assert "ix_refresh_tokens_user_type_user_id" in full_sql
    assert "ix_refresh_tokens_family_id" in full_sql
    assert "ix_refresh_tokens_expires_at" in full_sql
    assert "CREATE TABLE tenant_domains" in full_sql
    assert "CREATE TABLE audit_events" in full_sql
    assert "FORCE ROW LEVEL SECURITY" in full_sql
    assert "CREATE POLICY tenant_isolation ON appointments" in full_sql
    assert "CREATE TABLE inventory_catalogue_items" in full_sql
    assert "CREATE TABLE inventory_items" in full_sql
    assert "CREATE TABLE inventory_batches" in full_sql
    assert "CREATE TABLE inventory_transactions" in full_sql
    assert "CREATE POLICY tenant_isolation ON inventory_items" in full_sql
    assert "CREATE POLICY tenant_isolation ON inventory_batches" in full_sql
    assert "CREATE POLICY tenant_isolation ON inventory_transactions" in full_sql


def test_postgres_offline_ddl_generation_032_and_downgrade():
    """Verify migration 032 emits clean PostgreSQL DDL and RLS policies in offline SQL mode."""
    cfg = _make_alembic_cfg("postgresql+psycopg://postgres:postgres@localhost:5432/doctor_platform")

    upgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(upgrade_buf):
        command.upgrade(cfg, "031_rls_cross_tenant_helpers:032_inventory_management", sql=True)
    upgrade_sql = upgrade_buf.getvalue()

    assert "ADD COLUMN can_manage_inventory BOOLEAN DEFAULT false NOT NULL" in upgrade_sql
    assert "CREATE TABLE inventory_catalogue_items" in upgrade_sql
    assert "CREATE TABLE inventory_items" in upgrade_sql
    assert "CREATE TABLE inventory_batches" in upgrade_sql
    assert "CREATE TABLE inventory_transactions" in upgrade_sql
    assert "uq_inventory_items_doctor_sku_lower" in upgrade_sql
    for tbl in ("inventory_items", "inventory_batches", "inventory_transactions"):
        assert f"ALTER TABLE {tbl} ENABLE ROW LEVEL SECURITY;" in upgrade_sql
        assert f"ALTER TABLE {tbl} FORCE ROW LEVEL SECURITY;" in upgrade_sql
        assert f"CREATE POLICY tenant_isolation ON {tbl}" in upgrade_sql

    downgrade_buf = io.StringIO()
    with contextlib.redirect_stdout(downgrade_buf):
        command.downgrade(cfg, "032_inventory_management:031_rls_cross_tenant_helpers", sql=True)
    downgrade_sql = downgrade_buf.getvalue()

    for tbl in ("inventory_transactions", "inventory_batches", "inventory_items"):
        assert f"DROP POLICY IF EXISTS tenant_isolation ON {tbl};" in downgrade_sql
        assert f"ALTER TABLE {tbl} NO FORCE ROW LEVEL SECURITY;" in downgrade_sql
        assert f"ALTER TABLE {tbl} DISABLE ROW LEVEL SECURITY;" in downgrade_sql
    assert "DROP TABLE inventory_transactions" in downgrade_sql
    assert "DROP TABLE inventory_batches" in downgrade_sql
    assert "DROP TABLE inventory_items" in downgrade_sql
    assert "DROP TABLE inventory_catalogue_items" in downgrade_sql
    assert "DROP COLUMN can_manage_inventory" in downgrade_sql


def test_sqlite_head_matches_inventory_metadata_and_constraints(tmp_path):
    """Verify migration 032 matches SQLAlchemy metadata, seeds catalogue, and enforces SKU/CHECK constraints."""
    from datetime import date
    from decimal import Decimal
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from sqlalchemy.exc import IntegrityError
    from sqlalchemy.orm import Session
    from app.models.inventory import (
        INVENTORY_CATEGORIES,
        INVENTORY_UNITS,
        InventoryBatch,
        InventoryCatalogueItem,
        InventoryItem,
        InventoryTransaction,
    )
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant
    from app.services.inventory_seed import seed_global_catalogue

    db_file = tmp_path / "inventory_meta_check.db"
    db_url = f"sqlite:///{db_file}"
    cfg = _make_alembic_cfg(db_url)
    command.upgrade(cfg, "head")

    inv_tables = {
        "inventory_catalogue_items",
        "inventory_items",
        "inventory_batches",
        "inventory_transactions",
    }

    def _only_inventory_objects(obj, name, type_, _reflected, _compare_to):
        if type_ == "table":
            return name in inv_tables
        if type_ == "column" and getattr(obj, "table", None) is not None:
            if obj.table.name == "staff_members":
                return name == "can_manage_inventory"
            return obj.table.name in inv_tables
        table = getattr(obj, "table", None)
        if table is not None:
            return table.name in inv_tables
        return False

    engine = create_engine(db_url)
    try:
        with engine.connect() as conn:
            mc = MigrationContext.configure(
                conn,
                opts={"include_object": _only_inventory_objects},
            )
            diffs = compare_metadata(mc, InventoryItem.metadata)
            assert diffs == []

        # Verify seeded global catalogue + idempotency
        with Session(engine) as session:
            cat_rows = session.query(InventoryCatalogueItem).all()
            assert 180 <= len(cat_rows) <= 220
            assert all(row.category in INVENTORY_CATEGORIES for row in cat_rows)
            assert all(row.default_unit in INVENTORY_UNITS for row in cat_rows)

            second_run = seed_global_catalogue(session)
            assert second_run["inserted"] == 0
            assert second_run["total"] == len(cat_rows)

            # Verify partial case-insensitive SKU uniqueness & CHECK constraints
            doc = Doctor(email="inv-mig@clinic.com", full_name="Dr Mig", auth_provider="email", is_active=True)
            session.add(doc)
            session.flush()
            tenant = Tenant(doctor_id=doc.id, slug="inv-mig", status="active")
            session.add(tenant)
            session.flush()

            # Multiple NULL SKUs allowed per doctor
            session.add_all([
                InventoryItem(doctor_id=doc.id, tenant_id=tenant.id, name="Item Null 1", category="Medicines", unit="Strip", sku=None),
                InventoryItem(doctor_id=doc.id, tenant_id=tenant.id, name="Item Null 2", category="Medicines", unit="Strip", sku=None),
                InventoryItem(doctor_id=doc.id, tenant_id=tenant.id, name="Item SKU 1", category="Medicines", unit="Strip", sku="SKU-1"),
            ])
            session.commit()

            # Case-insensitive duplicate SKU rejected
            session.add(
                InventoryItem(doctor_id=doc.id, tenant_id=tenant.id, name="Dup SKU", category="Medicines", unit="Strip", sku="sku-1")
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

            # Negative min_stock_threshold rejected
            session.add(
                InventoryItem(
                    doctor_id=doc.id,
                    tenant_id=tenant.id,
                    name="Neg Threshold",
                    category="Medicines",
                    unit="Strip",
                    min_stock_threshold=Decimal("-1.000"),
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

            item = InventoryItem(doctor_id=doc.id, tenant_id=tenant.id, name="Valid Item", category="Medicines", unit="Strip")
            session.add(item)
            session.flush()

            # Non-positive initial_quantity rejected
            session.add(
                InventoryBatch(
                    doctor_id=doc.id,
                    tenant_id=tenant.id,
                    item_id=item.id,
                    expiry_date=date(2027, 12, 31),
                    purchase_price_paise=100,
                    initial_quantity=Decimal("0.000"),
                    remaining_quantity=Decimal("0.000"),
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

            # Negative purchase_price_paise rejected
            session.add(
                InventoryBatch(
                    doctor_id=doc.id,
                    tenant_id=tenant.id,
                    item_id=item.id,
                    expiry_date=date(2027, 12, 31),
                    purchase_price_paise=-10,
                    initial_quantity=Decimal("5.000"),
                    remaining_quantity=Decimal("5.000"),
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

            batch = InventoryBatch(
                doctor_id=doc.id,
                tenant_id=tenant.id,
                item_id=item.id,
                expiry_date=date(2027, 12, 31),
                purchase_price_paise=100,
                initial_quantity=Decimal("5.000"),
                remaining_quantity=Decimal("5.000"),
            )
            session.add(batch)
            session.flush()

            # Zero quantity_delta rejected on ledger
            session.add(
                InventoryTransaction(
                    doctor_id=doc.id,
                    tenant_id=tenant.id,
                    item_id=item.id,
                    batch_id=batch.id,
                    transaction_type="STOCK_ADJUSTMENT",
                    quantity_delta=Decimal("0.000"),
                    balance_after_batch=Decimal("5.000"),
                    performed_by_type="doctor",
                    performed_by_id=doc.id,
                    performed_by_name="Dr Mig",
                )
            )
            with pytest.raises(IntegrityError):
                session.commit()
            session.rollback()

        # Verify online downgrade 032 -> 031 and re-upgrade to head restores schema & seed
        command.downgrade(cfg, "031_rls_cross_tenant_helpers")
        with engine.connect() as conn:
            inspector = inspect(conn)
            assert "inventory_items" not in inspector.get_table_names()
            staff_cols = {c["name"] for c in inspector.get_columns("staff_members")}
            assert "can_manage_inventory" not in staff_cols

        command.upgrade(cfg, "head")
        with Session(engine) as session:
            reseeded_count = session.query(InventoryCatalogueItem).count()
            assert 180 <= reseeded_count <= 220
    finally:
        engine.dispose()


def test_seed_global_catalogue_clamps_negative_rowcount(monkeypatch):
    """Ensure driver rowcount == -1 is clamped to 0 in seed_global_catalogue."""
    from types import SimpleNamespace
    from sqlalchemy.orm import Session
    from app.models.base import Base
    from app.services import inventory_seed

    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    try:
        monkeypatch.setattr(
            inventory_seed,
            "load_catalogue_seed_entries",
            lambda seed_path=None: [
                {
                    "catalogue_code": "TEST-CLAMP-001",
                    "name": "Test Clamp Item",
                    "generic_name": "Test Generic",
                    "strength": "500mg",
                    "formulation": "Tablet",
                    "category": "Medicines",
                    "default_unit": "Strip",
                    "is_expiry_controlled": True,
                    "brand": None,
                    "search_text": "test clamp item",
                }
            ],
        )
        with Session(engine) as session:
            orig_execute = session.execute

            def _fake_execute(stmt, *args, **kwargs):
                orig_execute(stmt, *args, **kwargs)
                return SimpleNamespace(rowcount=-1)

            monkeypatch.setattr(session, "execute", _fake_execute)
            summary = inventory_seed.seed_global_catalogue(session, commit=False)
            assert summary["inserted"] == 0
            assert summary["total"] == 1
    finally:
        engine.dispose()
