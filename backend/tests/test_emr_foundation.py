"""Tests for Component 1 EMR foundation: models, constraints, migration, RBAC, and clinic timezone."""

from datetime import date, datetime, time, timezone
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
import uuid

from alembic import command
from alembic.config import Config
import pytest
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker

from app.core.emr_access import (
    EmrActorRole,
    can_download_emr_attachment,
    can_edit_encounter_clinical,
    can_edit_encounter_vitals,
    can_print_encounter_rx,
    can_read_patient_profile,
    can_read_patient_timeline,
    can_upload_encounter_attachment,
    get_clinic_today,
    has_active_assigned_visit,
    is_visit_today,
    resolve_emr_actor_role,
)
from app.models import (
    Appointment,
    Base,
    Doctor,
    EmrAttachment,
    EmrEncounter,
    EmrEncounterAmendment,
    EmrPrescription,
    EmrPrescriptionItem,
    EmrVitals,
    Patient,
    PatientCodeCounter,
    StaffMember,
    Tenant,
)
from app.models.staff import is_doctor_role, is_emr_triage_role, is_lab_tech_role, is_pharmacist_role

BACKEND_DIR = Path(__file__).resolve().parents[1]


def _make_sqlite_engine(db_url: str):
    engine = create_engine(db_url, connect_args={"check_same_thread": False})

    @event.listens_for(engine, "connect")
    def _enable_fk(dbapi_conn, _connection_record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    return engine


def _make_alembic_cfg(db_url: str) -> Config:
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url.replace("%", "%%"))
    return cfg


def _seed_clinic(db, slug: str, tz: str = "Asia/Kolkata"):
    doc = Doctor(
        email=f"owner-{slug}@example.com",
        full_name=f"Dr. Owner {slug}",
        auth_provider="email",
        qualification="MBBS, MD",
        registration_number="NMC-12345",
    )
    db.add(doc)
    db.flush()

    tenant = Tenant(
        doctor_id=doc.id,
        slug=slug,
        status="active",
        clinic_name=f"Clinic {slug}",
        timezone=tz,
    )
    db.add(tenant)
    db.flush()
    doc.tenant = tenant

    staff_doc = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff A",
        role="Junior Doctor",
        speciality="General Physician",
        qualification="MBBS",
        registration_number="SMC-9876",
        can_login=True,
        status="active",
        username=f"drstaff@{slug}.test",
    )
    other_staff_doc = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Dr. Staff B",
        role="Doctor",
        speciality="Pediatrician",
        can_login=True,
        status="active",
        username=f"drstaffb@{slug}.test",
    )
    triage_staff = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Nurse Anita",
        role="Nurse",
        can_login=True,
        status="active",
        username=f"nurse@{slug}.test",
    )
    lab_staff = StaffMember(
        doctor_id=doc.id,
        tenant_id=tenant.id,
        full_name="Tech Ravi",
        role="Lab Technician",
        can_login=True,
        status="active",
        username=f"lab@{slug}.test",
    )
    db.add_all([staff_doc, other_staff_doc, triage_staff, lab_staff])
    db.flush()

    patient = Patient(
        tenant_id=tenant.id,
        doctor_id=doc.id,
        patient_code="PT-0001",
        full_name="Rahul Sharma",
        phone="9876543210",
        allergies_status="RECORDED",
        allergies=["Penicillin"],
        chronic_conditions=["Hypertension"],
    )
    db.add(patient)
    db.flush()
    return {
        "doctor": doc,
        "tenant": tenant,
        "staff_doc": staff_doc,
        "other_staff_doc": other_staff_doc,
        "triage": triage_staff,
        "lab": lab_staff,
        "patient": patient,
    }


def _as_actor(owner_doc: Doctor, tenant: Tenant, staff: StaffMember | None = None, scope: str = "tenant"):
    return SimpleNamespace(
        id=owner_doc.id,
        tenant=tenant,
        _tenant_id=tenant.id,
        _token_scope=scope,
        _is_staff=staff is not None,
        _current_staff=staff,
    )


def test_emr_orm_models_constraints_and_json_roundtrip(tmp_path):
    engine = _make_sqlite_engine(f"sqlite:///{tmp_path / 'emr_orm.db'}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    with SessionLocal() as db:
        clinic = _seed_clinic(db, "orm-a")
        doc, tenant, staff_doc, patient = (
            clinic["doctor"],
            clinic["tenant"],
            clinic["staff_doc"],
            clinic["patient"],
        )

        # PatientCodeCounter + JSON round-trip
        db.add(PatientCodeCounter(tenant_id=tenant.id, next_seq=2))
        db.commit()

        loaded_patient = db.get(Patient, patient.id)
        assert loaded_patient.allergies == ["Penicillin"]
        assert loaded_patient.chronic_conditions == ["Hypertension"]

        # Unique (tenant_id, patient_code)
        db.add(
            Patient(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_code="PT-0001",
                full_name="Duplicate Code",
                phone="9999999999",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # Re-fetch after rollback
        doc = db.get(Doctor, doc.id)
        tenant = db.get(Tenant, tenant.id)
        staff_doc = db.get(StaffMember, staff_doc.id)
        patient = db.get(Patient, patient.id)

        # Multiple NULL appointment_id walk-in encounters allowed
        today = date(2026, 12, 23)
        walkin_1 = EmrEncounter(
            tenant_id=tenant.id,
            doctor_id=doc.id,
            patient_id=patient.id,
            appointment_id=None,
            attending_staff_id=None,  # Owner walk-in
            visit_type="WALK_IN",
            visit_date=today,
            status="DRAFT",
        )
        walkin_2 = EmrEncounter(
            tenant_id=tenant.id,
            doctor_id=doc.id,
            patient_id=patient.id,
            appointment_id=None,
            attending_staff_id=staff_doc.id,
            visit_type="WALK_IN",
            visit_date=today,
            status="DRAFT",
        )
        db.add_all([walkin_1, walkin_2])
        db.commit()

        # Duplicate non-null appointment_id rejected
        appt = Appointment(
            doctor_id=doc.id,
            tenant_id=tenant.id,
            staff_id=staff_doc.id,
            patient_id=patient.id,
            patient_name=patient.full_name,
            date=today,
            start_time=time(9, 0),
            end_time=time(9, 30),
            status="BOOKED",
        )
        db.add(appt)
        db.flush()

        enc_appt = EmrEncounter(
            tenant_id=tenant.id,
            doctor_id=doc.id,
            patient_id=patient.id,
            appointment_id=appt.id,
            attending_staff_id=staff_doc.id,
            visit_type="APPOINTMENT",
            visit_date=today,
            status="DRAFT",
        )
        db.add(enc_appt)
        db.flush()

        # Vitals, Prescription, Item, Attachment, Amendment round-trip
        vitals = EmrVitals(
            tenant_id=tenant.id,
            encounter_id=enc_appt.id,
            patient_id=patient.id,
            bp_systolic=120,
            bp_diastolic=80,
            temperature_c=Decimal("37.20"),
            spo2_pct=98,
        )
        rx = EmrPrescription(
            tenant_id=tenant.id,
            encounter_id=enc_appt.id,
            patient_id=patient.id,
            prescribed_by_id=staff_doc.id,
            prescribed_by_name=staff_doc.full_name,
            prescribed_by_qualification=staff_doc.qualification,
            prescribed_by_registration_no=staff_doc.registration_number,
        )
        db.add_all([vitals, rx])
        db.flush()

        rx_item = EmrPrescriptionItem(
            tenant_id=tenant.id,
            prescription_id=rx.id,
            medicine_name="Paracetamol 500mg",
            dosage="1 tablet",
            frequency="1-0-1",
            sort_order=0,
        )
        att = EmrAttachment(
            tenant_id=tenant.id,
            encounter_id=enc_appt.id,
            patient_id=patient.id,
            category="LAB_REPORT",
            storage_key="private/emr/test.pdf",
            file_size_bytes=1024,
        )
        amend = EmrEncounterAmendment(
            tenant_id=tenant.id,
            encounter_id=enc_appt.id,
            action="AMEND",
            actor_id=doc.id,
            reason="Typo fix",
            before_snapshot={"diagnosis": "Viral"},
            after_snapshot={"diagnosis": "Seasonal flu"},
        )
        db.add_all([rx_item, att, amend])
        db.commit()

        loaded_amend = db.get(EmrEncounterAmendment, amend.id)
        assert loaded_amend.before_snapshot == {"diagnosis": "Viral"}
        assert loaded_amend.after_snapshot == {"diagnosis": "Seasonal flu"}

        # Duplicate appointment_id fails
        db.add(
            EmrEncounter(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_id=patient.id,
                appointment_id=appt.id,
                attending_staff_id=staff_doc.id,
                visit_type="APPOINTMENT",
                visit_date=today,
                status="DRAFT",
            )
        )
        with pytest.raises(IntegrityError):
            db.flush()
        db.rollback()

        # CheckConstraint failures across tables
        invalid_records = [
            Patient(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_code="PT-0099",
                full_name="Bad Allergy Status",
                phone="123",
                allergies_status="INVALID",
            ),
            EmrEncounter(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_id=patient.id,
                visit_type="TELEHEALTH",
                visit_date=today,
            ),
            EmrEncounter(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_id=patient.id,
                visit_type="WALK_IN",
                visit_date=today,
                status="ARCHIVED",
            ),
            EmrEncounter(
                tenant_id=tenant.id,
                doctor_id=doc.id,
                patient_id=patient.id,
                visit_type="WALK_IN",
                visit_date=today,
                version=0,
            ),
            EmrEncounterAmendment(
                tenant_id=tenant.id,
                encounter_id=walkin_1.id,
                action="DELETE",
                actor_id=doc.id,
                reason="bad",
            ),
            EmrVitals(
                tenant_id=tenant.id,
                encounter_id=walkin_1.id,
                patient_id=patient.id,
                spo2_pct=105,
            ),
            EmrAttachment(
                tenant_id=tenant.id,
                encounter_id=walkin_1.id,
                patient_id=patient.id,
                category="BAD_CAT",
                storage_key="k",
            ),
            EmrAttachment(
                tenant_id=tenant.id,
                encounter_id=walkin_1.id,
                patient_id=patient.id,
                category="OTHER",
                storage_key="k",
                file_size_bytes=-1,
            ),
        ]
        for rec in invalid_records:
            db.add(rec)
            with pytest.raises(IntegrityError):
                db.flush()
            db.rollback()

        # Tenant check constraint & PatientCodeCounter check constraint
        with pytest.raises(IntegrityError):
            db.execute(text("UPDATE patient_code_counters SET next_seq = 0"))
            db.flush()
        db.rollback()

        with pytest.raises(IntegrityError):
            db.execute(text("UPDATE tenants SET rx_paper_size = 'LETTER'"))
            db.flush()
        db.rollback()


def test_alembic_034_sqlite_round_trip(tmp_path):
    db_path = tmp_path / "emr_mig.db"
    db_url = f"sqlite:///{db_path}"
    cfg = _make_alembic_cfg(db_url)

    command.upgrade(cfg, "head")
    engine = _make_sqlite_engine(db_url)
    insp = inspect(engine)
    emr_tables = {
        "patients",
        "patient_code_counters",
        "emr_encounters",
        "emr_encounter_amendments",
        "emr_vitals",
        "emr_prescriptions",
        "emr_prescription_items",
        "emr_attachments",
    }
    assert emr_tables.issubset(set(insp.get_table_names()))
    assert any(
        fk.get("referred_table") == "patients" for fk in insp.get_foreign_keys("appointments")
    )
    assert any(
        idx.get("name") == "ix_appointments_patient_id" for idx in insp.get_indexes("appointments")
    )
    tenant_cols = {c["name"] for c in insp.get_columns("tenants")}
    assert {
        "timezone",
        "vitals_temp_unit",
        "rx_paper_size",
        "rx_letterhead_mode",
        "rx_letterhead_top_margin_mm",
    }.issubset(tenant_cols)
    assert {"qualification", "registration_number"}.issubset(
        {c["name"] for c in insp.get_columns("doctors")}
    )
    assert {"qualification", "registration_number"}.issubset(
        {c["name"] for c in insp.get_columns("staff_members")}
    )
    # Existing partial unique index on appointments preserved after batch_alter_table
    assert any(
        idx.get("name") == "uq_staff_doctor_active_slot" for idx in insp.get_indexes("appointments")
    )
    engine.dispose()

    # Downgrade to 033 and re-upgrade to head
    command.downgrade(cfg, "033_inventory_dispatch_and_reversals")
    engine2 = _make_sqlite_engine(db_url)
    insp2 = inspect(engine2)
    assert emr_tables.isdisjoint(set(insp2.get_table_names()))
    assert not any(
        fk.get("referred_table") == "patients" for fk in insp2.get_foreign_keys("appointments")
    )
    assert "timezone" not in {c["name"] for c in insp2.get_columns("tenants")}
    engine2.dispose()

    command.upgrade(cfg, "head")
    engine3 = _make_sqlite_engine(db_url)
    assert emr_tables.issubset(set(inspect(engine3).get_table_names()))
    engine3.dispose()


def test_role_classifiers_and_actor_resolution():
    cases = [
        ("Doctor", (True, False, False, False)),
        ("Junior Doctor", (True, False, False, False)),
        ("Senior Nurse", (False, False, False, True)),
        ("Receptionist", (False, False, False, True)),
        ("Medical Assistant", (False, False, False, True)),
        ("Front Desk Coordinator", (False, False, False, True)),
        ("Lab Technician", (False, False, True, False)),
        ("Pathologist Assistant", (False, False, True, False)),
        ("Pharmacist", (False, True, False, False)),
        ("Clinical Pharmacist", (False, True, False, False)),
        ("Billing Executive", (False, False, False, False)),
        # Precedence check: lab tech role keyword beats triage keyword
        ("Lab Tech Triage Assistant", (False, False, True, False)),
    ]
    for role_str, expected in cases:
        got = (
            is_doctor_role(role_str),
            is_pharmacist_role(role_str),
            is_lab_tech_role(role_str),
            is_emr_triage_role(role_str),
        )
        assert got == expected, f"Mismatch for {role_str!r}: got {got}, expected {expected}"
        assert sum(got) <= 1, f"Non-exclusive classification for {role_str!r}: {got}"

    owner = SimpleNamespace(_token_scope="tenant", _is_staff=False, _current_staff=None)
    assert resolve_emr_actor_role(owner) == EmrActorRole.OWNER

    owner_portal = SimpleNamespace(_token_scope="owner_portal", _is_staff=False, _current_staff=None)
    assert resolve_emr_actor_role(owner_portal) == EmrActorRole.NONE

    inactive_staff = StaffMember(role="Nurse", can_login=True, status="inactive")
    assert (
        resolve_emr_actor_role(
            SimpleNamespace(_token_scope="tenant", _is_staff=True, _current_staff=inactive_staff)
        )
        == EmrActorRole.NONE
    )

    no_login_staff = StaffMember(role="Doctor", can_login=False, status="active")
    assert (
        resolve_emr_actor_role(
            SimpleNamespace(_token_scope="tenant", _is_staff=True, _current_staff=no_login_staff)
        )
        == EmrActorRole.NONE
    )


def test_clinic_timezone_helpers():
    now_utc = datetime(2026, 12, 22, 20, 0, tzinfo=timezone.utc)
    ist_tenant = Tenant(timezone="Asia/Kolkata")
    ny_tenant = Tenant(timezone="America/New_York")
    bad_tenant = Tenant(timezone="Invalid/Zone")

    assert get_clinic_today(ist_tenant, now_utc=now_utc) == date(2026, 12, 23)
    assert get_clinic_today(ny_tenant, now_utc=now_utc) == date(2026, 12, 22)
    assert get_clinic_today(bad_tenant, now_utc=now_utc) == date(2026, 12, 23)
    assert is_visit_today(date(2026, 12, 23), ist_tenant, now_utc=now_utc) is True
    assert is_visit_today(date(2026, 12, 22), ist_tenant, now_utc=now_utc) is False


def test_emr_access_policies_and_active_assigned_visit(tmp_path):
    engine = _make_sqlite_engine(f"sqlite:///{tmp_path / 'emr_rbac.db'}")
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine)

    with SessionLocal() as db:
        clinic_a = _seed_clinic(db, "rbac-a")
        clinic_b = _seed_clinic(db, "rbac-b")
        today = date(2026, 12, 23)
        yesterday = date(2026, 12, 22)

        owner_a = _as_actor(clinic_a["doctor"], clinic_a["tenant"])
        staff_doc_a = _as_actor(clinic_a["doctor"], clinic_a["tenant"], clinic_a["staff_doc"])
        other_doc_a = _as_actor(clinic_a["doctor"], clinic_a["tenant"], clinic_a["other_staff_doc"])
        triage_a = _as_actor(clinic_a["doctor"], clinic_a["tenant"], clinic_a["triage"])
        lab_a = _as_actor(clinic_a["doctor"], clinic_a["tenant"], clinic_a["lab"])
        owner_b = _as_actor(clinic_b["doctor"], clinic_b["tenant"])

        patient_a = clinic_a["patient"]

        # No visits yet: staff doctor denied, owner & triage allowed profile read
        assert can_read_patient_profile(db, owner_a, patient_a, today) is True
        assert can_read_patient_profile(db, triage_a, patient_a, today) is True
        assert can_read_patient_profile(db, lab_a, patient_a, today) is False
        assert can_read_patient_profile(db, staff_doc_a, patient_a, today) is False
        assert can_read_patient_timeline(db, owner_a, patient_a, today) is True
        assert can_read_patient_timeline(db, triage_a, patient_a, today) is False
        assert can_read_patient_timeline(db, staff_doc_a, patient_a, today) is False
        # Cross-tenant always denied
        assert can_read_patient_profile(db, owner_b, patient_a, today) is False

        # Cancelled appointment does NOT grant access
        db.add(
            Appointment(
                doctor_id=clinic_a["doctor"].id,
                tenant_id=clinic_a["tenant"].id,
                staff_id=clinic_a["staff_doc"].id,
                patient_id=patient_a.id,
                patient_name=patient_a.full_name,
                date=today,
                start_time=time(10, 0),
                end_time=time(10, 30),
                status="CANCELLED",
            )
        )
        db.flush()
        assert (
            has_active_assigned_visit(
                db, clinic_a["tenant"].id, clinic_a["staff_doc"].id, patient_a.id, today
            )
            is False
        )

        # Voided encounter does NOT grant access
        voided_enc = EmrEncounter(
            tenant_id=clinic_a["tenant"].id,
            doctor_id=clinic_a["doctor"].id,
            patient_id=patient_a.id,
            attending_staff_id=clinic_a["staff_doc"].id,
            visit_type="WALK_IN",
            visit_date=today,
            status="VOIDED",
        )
        db.add(voided_enc)
        db.flush()
        assert (
            has_active_assigned_visit(
                db, clinic_a["tenant"].id, clinic_a["staff_doc"].id, patient_a.id, today
            )
            is False
        )
        assert can_print_encounter_rx(owner_a, voided_enc, today) is False

        # Yesterday's encounter does NOT grant access today
        yest_enc = EmrEncounter(
            tenant_id=clinic_a["tenant"].id,
            doctor_id=clinic_a["doctor"].id,
            patient_id=patient_a.id,
            attending_staff_id=clinic_a["staff_doc"].id,
            visit_type="WALK_IN",
            visit_date=yesterday,
            status="LOCKED",
        )
        db.add(yest_enc)
        db.flush()
        assert can_read_patient_timeline(db, staff_doc_a, patient_a, today) is False
        assert can_print_encounter_rx(staff_doc_a, yest_enc, today) is False
        assert can_print_encounter_rx(triage_a, yest_enc, today) is False
        assert can_print_encounter_rx(owner_a, yest_enc, today) is True

        # Today's DRAFT encounter assigned to staff_doc_a
        draft_enc = EmrEncounter(
            tenant_id=clinic_a["tenant"].id,
            doctor_id=clinic_a["doctor"].id,
            patient_id=patient_a.id,
            attending_staff_id=clinic_a["staff_doc"].id,
            visit_type="WALK_IN",
            visit_date=today,
            status="DRAFT",
        )
        db.add(draft_enc)
        db.flush()

        lab_att = EmrAttachment(
            tenant_id=clinic_a["tenant"].id,
            encounter_id=draft_enc.id,
            patient_id=patient_a.id,
            category="LAB_REPORT",
            storage_key="private/emr/lab.pdf",
            uploaded_by_id=clinic_a["lab"].id,
        )
        db.add(lab_att)
        db.flush()

        # Staff doc A allowed; other doc denied
        assert can_read_patient_profile(db, staff_doc_a, patient_a, today) is True
        assert can_read_patient_timeline(db, staff_doc_a, patient_a, today) is True
        assert can_read_patient_profile(db, other_doc_a, patient_a, today) is False
        assert can_edit_encounter_clinical(staff_doc_a, draft_enc, today) is True
        assert can_edit_encounter_clinical(other_doc_a, draft_enc, today) is False
        assert can_edit_encounter_clinical(triage_a, draft_enc, today) is False
        assert can_edit_encounter_vitals(triage_a, draft_enc, today) is True
        assert can_edit_encounter_vitals(lab_a, draft_enc, today) is False
        assert can_upload_encounter_attachment(lab_a, draft_enc, today) is True
        assert can_upload_encounter_attachment(triage_a, draft_enc, today) is True
        # DRAFT Rx cannot be printed even by owner
        assert can_print_encounter_rx(owner_a, draft_enc, today) is False
        assert can_print_encounter_rx(staff_doc_a, draft_enc, today) is False
        # Attachment downloads
        assert can_download_emr_attachment(db, owner_a, lab_att, draft_enc, today) is True
        assert can_download_emr_attachment(db, staff_doc_a, lab_att, draft_enc, today) is True
        assert can_download_emr_attachment(db, lab_a, lab_att, draft_enc, today) is True
        assert can_download_emr_attachment(db, triage_a, lab_att, draft_enc, today) is False
        assert can_download_emr_attachment(db, other_doc_a, lab_att, draft_enc, today) is False

        # LOCKED today: read & Rx print remain valid for staff doc & triage; edits & lab download blocked
        draft_enc.status = "LOCKED"
        db.flush()
        assert can_read_patient_timeline(db, staff_doc_a, patient_a, today) is True
        assert can_edit_encounter_clinical(staff_doc_a, draft_enc, today) is False
        assert can_edit_encounter_vitals(triage_a, draft_enc, today) is False
        assert can_upload_encounter_attachment(lab_a, draft_enc, today) is False
        assert can_download_emr_attachment(db, lab_a, lab_att, draft_enc, today) is False
        assert can_print_encounter_rx(owner_a, draft_enc, today) is True
        assert can_print_encounter_rx(staff_doc_a, draft_enc, today) is True
        assert can_print_encounter_rx(triage_a, draft_enc, today) is True
        assert can_print_encounter_rx(lab_a, draft_enc, today) is False
        assert can_print_encounter_rx(other_doc_a, draft_enc, today) is False

        # AMENDED today also printable
        draft_enc.status = "AMENDED"
        db.flush()
        assert can_print_encounter_rx(owner_a, draft_enc, today) is True
        assert can_print_encounter_rx(staff_doc_a, draft_enc, today) is True
        assert can_print_encounter_rx(triage_a, draft_enc, today) is True

        # Cross-tenant owner denied even on LOCKED/AMENDED
        assert can_print_encounter_rx(owner_b, draft_enc, today) is False
