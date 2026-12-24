"""EMR role resolution, clinic-timezone helpers, and pure access policy checks."""

from datetime import date, datetime, timezone
from enum import Enum
from typing import Optional
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy.orm import Session

from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.emr import EmrAttachment, EmrEncounter
from app.models.patient import Patient
from app.models.tenant import Tenant

DEFAULT_CLINIC_TIMEZONE = "Asia/Kolkata"
PRINTABLE_RX_STATUSES = ("LOCKED", "AMENDED")


class EmrActorRole(str, Enum):
    """Canonical EMR access role resolved for an authenticated principal."""

    OWNER = "OWNER"
    STAFF_DOCTOR = "STAFF_DOCTOR"
    TRIAGE = "TRIAGE"
    LAB_TECH = "LAB_TECH"
    NONE = "NONE"


def resolve_emr_actor_role(current_doctor: Optional[Doctor]) -> EmrActorRole:
    """Resolve the caller's EMR role enforcing tenant scope and active staff login."""
    if current_doctor is None:
        return EmrActorRole.NONE
    if getattr(current_doctor, "_token_scope", None) != "tenant":
        return EmrActorRole.NONE
    if not getattr(current_doctor, "_is_staff", False):
        return EmrActorRole.OWNER

    staff = getattr(current_doctor, "_current_staff", None)
    if staff is None:
        return EmrActorRole.NONE
    if getattr(staff, "can_login", False) is not True or getattr(staff, "status", None) != "active":
        return EmrActorRole.NONE

    # Mutually exclusive precedence: doctor > pharmacist > lab_tech > triage
    if staff.is_doctor:
        return EmrActorRole.STAFF_DOCTOR
    if staff.is_pharmacist:
        return EmrActorRole.NONE
    if staff.is_lab_tech:
        return EmrActorRole.LAB_TECH
    if staff.is_emr_triage:
        return EmrActorRole.TRIAGE
    return EmrActorRole.NONE


def _get_staff_id(current_doctor: Doctor) -> Optional[uuid.UUID]:
    staff = getattr(current_doctor, "_current_staff", None)
    return getattr(staff, "id", None) if staff is not None else None


def _get_actor_tenant_id(current_doctor: Doctor) -> Optional[uuid.UUID]:
    tenant = getattr(current_doctor, "tenant", None)
    if tenant is not None:
        return getattr(tenant, "id", None)
    return getattr(current_doctor, "_tenant_id", None)


def _same_tenant(current_doctor: Doctor, resource_tenant_id: Optional[uuid.UUID]) -> bool:
    actor_tenant_id = _get_actor_tenant_id(current_doctor)
    if actor_tenant_id is None or resource_tenant_id is None:
        return False
    return actor_tenant_id == resource_tenant_id


def get_clinic_today(
    tenant: Optional[Tenant],
    now_utc: Optional[datetime] = None,
) -> date:
    """Return today's calendar date in the clinic's configured timezone."""
    tz_name = (getattr(tenant, "timezone", None) or "").strip() or DEFAULT_CLINIC_TIMEZONE
    try:
        tz = ZoneInfo(tz_name)
    except (ZoneInfoNotFoundError, ValueError):
        tz = ZoneInfo(DEFAULT_CLINIC_TIMEZONE)

    instant = now_utc if now_utc is not None else datetime.now(timezone.utc)
    if instant.tzinfo is None:
        instant = instant.replace(tzinfo=timezone.utc)
    else:
        instant = instant.astimezone(timezone.utc)
    return instant.astimezone(tz).date()


def is_visit_today(
    visit_date: date,
    tenant: Optional[Tenant],
    now_utc: Optional[datetime] = None,
) -> bool:
    """Return True if visit_date equals the clinic's current local date."""
    return visit_date == get_clinic_today(tenant, now_utc=now_utc)


def has_active_assigned_visit(
    db: Session,
    tenant_id: uuid.UUID,
    staff_id: uuid.UUID,
    patient_id: uuid.UUID,
    clinic_today: date,
) -> bool:
    """
    Return True iff the clinic has a non-cancelled appointment or non-voided
    EMR encounter assigned to `staff_id` for `patient_id` on `clinic_today`.
    Access remains valid until clinic midnight even after the encounter is locked.
    """
    has_appointment = (
        db.query(Appointment.id)
        .filter(
            Appointment.tenant_id == tenant_id,
            Appointment.patient_id == patient_id,
            Appointment.staff_id == staff_id,
            Appointment.date == clinic_today,
            Appointment.status != "CANCELLED",
        )
        .first()
        is not None
    )
    if has_appointment:
        return True

    return (
        db.query(EmrEncounter.id)
        .filter(
            EmrEncounter.tenant_id == tenant_id,
            EmrEncounter.patient_id == patient_id,
            EmrEncounter.attending_staff_id == staff_id,
            EmrEncounter.visit_date == clinic_today,
            EmrEncounter.status != "VOIDED",
        )
        .first()
        is not None
    )


def can_read_patient_profile(
    db: Session,
    current_doctor: Doctor,
    patient: Patient,
    clinic_today: date,
) -> bool:
    """Return True if caller may read patient demographics/safety alerts (role-filtered at route)."""
    if not _same_tenant(current_doctor, patient.tenant_id):
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role in (EmrActorRole.OWNER, EmrActorRole.TRIAGE):
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return staff_id is not None and has_active_assigned_visit(
            db, patient.tenant_id, staff_id, patient.id, clinic_today
        )
    return False


def can_read_patient_timeline(
    db: Session,
    current_doctor: Doctor,
    patient: Patient,
    clinic_today: date,
    *,
    has_active_visit: Optional[bool] = None,
) -> bool:
    """Return True if caller may view full patient history, past notes, and old lab files."""
    if not _same_tenant(current_doctor, patient.tenant_id):
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        if has_active_visit is not None:
            return has_active_visit
        staff_id = _get_staff_id(current_doctor)
        return staff_id is not None and has_active_assigned_visit(
            db, patient.tenant_id, staff_id, patient.id, clinic_today
        )
    return False


def can_edit_encounter_clinical(
    current_doctor: Doctor,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may edit clinical notes or prescriptions on a DRAFT encounter."""
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if encounter.status != "DRAFT":
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.visit_date == clinic_today
            and encounter.attending_staff_id == staff_id
        )
    return False


def can_edit_encounter_vitals(
    current_doctor: Doctor,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may create/update vitals on a DRAFT encounter."""
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if encounter.status != "DRAFT":
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.TRIAGE:
        return encounter.visit_date == clinic_today
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.visit_date == clinic_today
            and encounter.attending_staff_id == staff_id
        )
    return False


def can_upload_encounter_attachment(
    current_doctor: Doctor,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may upload lab reports or scans to a DRAFT encounter."""
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if encounter.status != "DRAFT":
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        return encounter.visit_date == clinic_today
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.visit_date == clinic_today
            and encounter.attending_staff_id == staff_id
        )
    return False


def can_print_encounter_rx(
    current_doctor: Doctor,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may print/download a prescription PDF (LOCKED or AMENDED only)."""
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if encounter.status not in PRINTABLE_RX_STATUSES:
        return False
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.TRIAGE:
        return encounter.visit_date == clinic_today
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.visit_date == clinic_today
            and encounter.attending_staff_id == staff_id
        )
    return False


def can_download_emr_attachment(
    db: Session,
    current_doctor: Doctor,
    attachment: EmrAttachment,
    encounter: EmrEncounter,
    clinic_today: date,
    *,
    has_active_visit: Optional[bool] = None,
) -> bool:
    """Return True if caller may download/view a non-deleted private EMR attachment."""
    if attachment.deleted_at is not None:
        return False
    if attachment.encounter_id != encounter.id:
        return False
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if attachment.tenant_id != encounter.tenant_id:
        return False

    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        if has_active_visit is not None:
            return has_active_visit
        staff_id = _get_staff_id(current_doctor)
        if staff_id is None:
            return False
        if has_active_visit is not None and attachment.patient_id == encounter.patient_id:
            return has_active_visit
        return has_active_assigned_visit(
            db, encounter.tenant_id, staff_id, attachment.patient_id, clinic_today
        )
    if role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.status == "DRAFT"
            and encounter.visit_date == clinic_today
            and attachment.uploaded_by_id == staff_id
        )
    return False


def can_delete_emr_attachment(
    current_doctor: Doctor,
    attachment: EmrAttachment,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may soft-delete a non-deleted private EMR attachment."""
    if attachment.deleted_at is not None:
        return False
    if attachment.encounter_id != encounter.id:
        return False
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False
    if attachment.tenant_id != encounter.tenant_id:
        return False

    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.status == "DRAFT"
            and encounter.visit_date == clinic_today
            and encounter.attending_staff_id == staff_id
        )
    if role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        staff_id = _get_staff_id(current_doctor)
        return (
            staff_id is not None
            and encounter.status == "DRAFT"
            and encounter.visit_date == clinic_today
            and attachment.uploaded_by_id == staff_id
        )
    return False


def can_list_encounter_attachments(
    db: Session,
    current_doctor: Doctor,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    """Return True if caller may list attachments belonging to `encounter`."""
    if not _same_tenant(current_doctor, encounter.tenant_id):
        return False

    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.OWNER:
        return True
    if role == EmrActorRole.STAFF_DOCTOR:
        staff_id = _get_staff_id(current_doctor)
        return staff_id is not None and has_active_assigned_visit(
            db, encounter.tenant_id, staff_id, encounter.patient_id, clinic_today
        )
    if role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        return encounter.status == "DRAFT" and encounter.visit_date == clinic_today
    return False
