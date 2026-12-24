"""Transactional business logic for EMR encounters, vitals, walk-ins, lock, amend, and void."""

from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re
from typing import Any, Dict, List, Optional, Tuple
import uuid

from fastapi import HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload, selectinload

from app.core.database import set_db_tenant_context
from app.core.emr_access import (
    EmrActorRole,
    can_download_emr_attachment,
    can_edit_encounter_clinical,
    can_edit_encounter_vitals,
    can_print_encounter_rx,
    can_read_patient_timeline,
    can_upload_encounter_attachment,
    get_clinic_today,
    has_active_assigned_visit,
    resolve_emr_actor_role,
)
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.emr import (
    EmrAttachment,
    EmrEncounter,
    EmrEncounterAmendment,
    EmrPrescription,
    EmrPrescriptionItem,
    EmrVitals,
)
from app.models.inventory import InventoryItem
from app.models.patient import Patient
from app.models.staff import StaffMember
from app.models.tenant import Tenant
from app.schemas.emr_encounters import (
    EncounterActorPermissions,
    EncounterAmendRequest,
    EncounterAmendmentResponse,
    EncounterAttachmentSummaryResponse,
    EncounterCreateRequest,
    EncounterDetailResponse,
    EncounterNotesUpdateRequest,
    EncounterPatientContextResponse,
    EncounterPrescriptionItemResponse,
    EncounterPrescriptionResponse,
    EncounterVitalsSeedHint,
    EncounterVoidRequest,
    VitalsAbnormalFlags,
    VitalsResponse,
    VitalsUpsertRequest,
    WalkInListItemResponse,
    WalkInListResponse,
)
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

_NOTE_FIELDS = (
    "chief_complaint",
    "clinical_findings",
    "diagnosis",
    "advice",
    "follow_up_date",
)


def compute_bmi(
    weight_kg: Optional[Decimal],
    height_cm: Optional[Decimal],
) -> Optional[Decimal]:
    """Compute BMI = weight_kg / (height_m^2) rounded to 2 decimal places."""
    if weight_kg is None or height_cm is None:
        return None
    if weight_kg <= Decimal("0") or height_cm <= Decimal("0"):
        return None
    height_m = height_cm / Decimal("100")
    bmi = weight_kg / (height_m * height_m)
    return bmi.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def compute_temperature_f(temperature_c: Optional[Decimal]) -> Optional[Decimal]:
    """Convert canonical Celsius temperature to Fahrenheit rounded to 1 decimal place."""
    if temperature_c is None:
        return None
    return ((temperature_c * Decimal("9") / Decimal("5")) + Decimal("32")).quantize(
        Decimal("0.1"), rounding=ROUND_HALF_UP
    )


def compute_vitals_abnormal_flags(
    *,
    bp_systolic: Optional[int] = None,
    bp_diastolic: Optional[int] = None,
    pulse_bpm: Optional[int] = None,
    temperature_c: Optional[Decimal] = None,
    spo2_pct: Optional[int] = None,
) -> VitalsAbnormalFlags:
    """Evaluate adult abnormal vitals thresholds defined in PRD §4.3."""
    fever = temperature_c is not None and temperature_c >= Decimal("38.0")
    bp_high = (bp_systolic is not None and bp_systolic >= 140) or (
        bp_diastolic is not None and bp_diastolic >= 90
    )
    bp_low = (bp_systolic is not None and bp_systolic < 90) or (
        bp_diastolic is not None and bp_diastolic < 60
    )
    low_spo2 = spo2_pct is not None and spo2_pct < 95
    pulse_abnormal = pulse_bpm is not None and (pulse_bpm < 50 or pulse_bpm > 110)
    has_any = fever or bp_high or bp_low or low_spo2 or pulse_abnormal
    return VitalsAbnormalFlags(
        fever=fever,
        bp_high=bp_high,
        bp_low=bp_low,
        low_spo2=low_spo2,
        pulse_abnormal=pulse_abnormal,
        has_any=has_any,
    )


def _resolve_tenant_and_actor(
    db: Session,
    current_doctor: Doctor,
) -> Tuple[Tenant, EmrActorRole, str, uuid.UUID, Optional[StaffMember], date]:
    role = resolve_emr_actor_role(current_doctor)
    if role == EmrActorRole.NONE:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access EMR resources.",
        )

    tenant = getattr(current_doctor, "tenant", None)
    if tenant is None:
        jwt_tid = getattr(current_doctor, "_jwt_tenant_id", None)
        if jwt_tid is not None:
            tenant = db.query(Tenant).filter(Tenant.id == jwt_tid).first()
        else:
            tenant = db.query(Tenant).filter(Tenant.doctor_id == current_doctor.id).first()

    if tenant is None or tenant.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Clinic workspace is not active.",
        )

    set_db_tenant_context(db, tenant.id)

    staff = getattr(current_doctor, "_current_staff", None) if getattr(current_doctor, "_is_staff", False) else None
    if staff is not None:
        actor_type = "staff"
        actor_id = staff.id
    else:
        actor_type = "doctor"
        actor_id = current_doctor.id

    clinic_today = get_clinic_today(tenant)
    return tenant, role, actor_type, actor_id, staff, clinic_today


def _parse_seed_vital(
    raw: Optional[str],
    allowed_units: Tuple[str, ...],
    min_val: Decimal,
    max_val: Decimal,
) -> Optional[Decimal]:
    if not raw:
        return None
    units_pattern = "|".join(re.escape(u) for u in allowed_units)
    match = re.fullmatch(rf"\s*(\d+(?:\.\d+)?)\s*(?:{units_pattern})?\s*", raw, re.IGNORECASE)
    if not match:
        return None
    try:
        val = Decimal(match.group(1)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        return None
    if val < min_val or val > max_val:
        return None
    return val


def _build_vitals_seed_hint(appointment: Optional[Appointment]) -> Optional[EncounterVitalsSeedHint]:
    if appointment is None:
        return None
    weight_kg = _parse_seed_vital(
        appointment.patient_weight,
        ("kg", "kgs"),
        Decimal("0.5"),
        Decimal("500"),
    )
    height_cm = _parse_seed_vital(
        appointment.patient_height,
        ("cm", "cms"),
        Decimal("20"),
        Decimal("300"),
    )
    if weight_kg is None and height_cm is None:
        return None
    return EncounterVitalsSeedHint(weight_kg=weight_kg, height_cm=height_cm)


def _serialize_vitals(vitals: EmrVitals) -> VitalsResponse:
    flags = compute_vitals_abnormal_flags(
        bp_systolic=vitals.bp_systolic,
        bp_diastolic=vitals.bp_diastolic,
        pulse_bpm=vitals.pulse_bpm,
        temperature_c=vitals.temperature_c,
        spo2_pct=vitals.spo2_pct,
    )
    return VitalsResponse(
        id=vitals.id,
        encounter_id=vitals.encounter_id,
        patient_id=vitals.patient_id,
        bp_systolic=vitals.bp_systolic,
        bp_diastolic=vitals.bp_diastolic,
        pulse_bpm=vitals.pulse_bpm,
        temperature_c=vitals.temperature_c,
        temperature_f=compute_temperature_f(vitals.temperature_c),
        spo2_pct=vitals.spo2_pct,
        weight_kg=vitals.weight_kg,
        height_cm=vitals.height_cm,
        bmi=vitals.bmi,
        respiratory_rate=vitals.respiratory_rate,
        abnormal_flags=flags,
        recorded_by_id=vitals.recorded_by_id,
        recorded_by_role=vitals.recorded_by_role,
        recorded_at=vitals.recorded_at,
        updated_at=vitals.updated_at,
    )


def _load_encounter(
    db: Session,
    tenant_id: uuid.UUID,
    encounter_id: uuid.UUID,
) -> Optional[EmrEncounter]:
    return (
        db.query(EmrEncounter)
        .options(
            joinedload(EmrEncounter.patient),
            joinedload(EmrEncounter.attending_staff),
            joinedload(EmrEncounter.doctor),
            joinedload(EmrEncounter.appointment),
            joinedload(EmrEncounter.vitals),
            joinedload(EmrEncounter.prescription).selectinload(EmrPrescription.items),
            selectinload(EmrEncounter.attachments),
            selectinload(EmrEncounter.amendments),
        )
        .filter(
            EmrEncounter.id == encounter_id,
            EmrEncounter.tenant_id == tenant_id,
        )
        .first()
    )


def _lock_encounter_row(
    db: Session,
    tenant_id: uuid.UUID,
    encounter_id: uuid.UUID,
) -> None:
    """Serialize concurrent encounter mutations on PostgreSQL via row-level FOR UPDATE."""
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        db.query(EmrEncounter.id).filter(
            EmrEncounter.id == encounter_id,
            EmrEncounter.tenant_id == tenant_id,
        ).with_for_update().first()


def _require_encounter(
    db: Session,
    tenant_id: uuid.UUID,
    encounter_id: uuid.UUID,
) -> EmrEncounter:
    encounter = _load_encounter(db, tenant_id, encounter_id)
    if encounter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Encounter not found.",
        )
    return encounter


def _attending_doctor_name(encounter: EmrEncounter) -> Optional[str]:
    if encounter.attending_staff is not None:
        return encounter.attending_staff.full_name
    if encounter.doctor is not None:
        return encounter.doctor.full_name
    return None


def _project_patient_context(
    patient: Patient,
    role: EmrActorRole,
) -> EncounterPatientContextResponse:
    if role == EmrActorRole.LAB_TECH:
        return EncounterPatientContextResponse(
            id=patient.id,
            patient_code=patient.patient_code,
            full_name=patient.full_name,
        )
    if role == EmrActorRole.TRIAGE:
        return EncounterPatientContextResponse(
            id=patient.id,
            patient_code=patient.patient_code,
            full_name=patient.full_name,
            phone=patient.phone,
            gender=patient.gender,
            date_of_birth=patient.date_of_birth,
            age_years=patient.age_years,
            blood_group=patient.blood_group,
            allergies_status=patient.allergies_status,
            allergies=list(patient.allergies or []),
        )
    return EncounterPatientContextResponse(
        id=patient.id,
        patient_code=patient.patient_code,
        full_name=patient.full_name,
        phone=patient.phone,
        gender=patient.gender,
        date_of_birth=patient.date_of_birth,
        age_years=patient.age_years,
        blood_group=patient.blood_group,
        allergies_status=patient.allergies_status,
        allergies=list(patient.allergies or []),
        chronic_conditions=list(patient.chronic_conditions or []),
        medical_history_notes=patient.medical_history_notes,
    )


def _can_delete_attachment(
    att: EmrAttachment,
    encounter: EmrEncounter,
    role: EmrActorRole,
    staff_id: Optional[uuid.UUID],
    clinic_today: date,
) -> bool:
    if att.deleted_at is not None:
        return False
    if role == EmrActorRole.OWNER:
        return True
    if encounter.status != "DRAFT" or encounter.visit_date != clinic_today or staff_id is None:
        return False
    if role == EmrActorRole.STAFF_DOCTOR:
        return encounter.attending_staff_id == staff_id
    if role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        return att.uploaded_by_id == staff_id
    return False


def _project_encounter(
    db: Session,
    current_doctor: Doctor,
    tenant: Tenant,
    encounter: EmrEncounter,
    role: EmrActorRole,
    staff: Optional[StaffMember],
    clinic_today: date,
    *,
    precomputed_active_visit: Optional[bool] = None,
) -> EncounterDetailResponse:
    staff_id = staff.id if staff is not None else None
    active_visit_cache: Dict[uuid.UUID, bool] = {}
    if precomputed_active_visit is not None:
        active_visit_cache[encounter.patient_id] = precomputed_active_visit

    def _staff_has_active_visit(patient_id: uuid.UUID) -> Optional[bool]:
        if role != EmrActorRole.STAFF_DOCTOR:
            return None
        if staff_id is None:
            return False
        if patient_id not in active_visit_cache:
            active_visit_cache[patient_id] = has_active_assigned_visit(
                db, tenant.id, staff_id, patient_id, clinic_today
            )
        return active_visit_cache[patient_id]

    can_vitals = can_edit_encounter_vitals(current_doctor, encounter, clinic_today)
    can_clinical = can_edit_encounter_clinical(current_doctor, encounter, clinic_today)
    can_upload = can_upload_encounter_attachment(current_doctor, encounter, clinic_today)
    can_print = can_print_encounter_rx(current_doctor, encounter, clinic_today)
    can_view_past = can_read_patient_timeline(
        db,
        current_doctor,
        encounter.patient,
        clinic_today,
        has_active_visit=_staff_has_active_visit(encounter.patient_id),
    )

    permissions = EncounterActorPermissions(
        role=role.value,
        can_edit_vitals=can_vitals,
        can_edit_clinical=can_clinical,
        can_upload_attachments=can_upload,
        can_lock=can_clinical,
        can_amend=(role == EmrActorRole.OWNER and encounter.status in ("LOCKED", "AMENDED")),
        can_void=(role == EmrActorRole.OWNER and encounter.status != "VOIDED"),
        can_print_rx=can_print,
        can_view_past_visits=can_view_past,
    )

    active_attachments = sorted(
        (att for att in (encounter.attachments or []) if att.deleted_at is None),
        key=lambda a: a.created_at,
        reverse=True,
    )
    projected_attachments = [
        EncounterAttachmentSummaryResponse(
            id=att.id,
            category=att.category,
            title=att.title,
            original_filename=att.original_filename,
            mime_type=att.mime_type,
            file_size_bytes=att.file_size_bytes,
            uploaded_by_id=att.uploaded_by_id,
            uploaded_by_role=att.uploaded_by_role,
            created_at=att.created_at,
            can_download=can_download_emr_attachment(
                db,
                current_doctor,
                att,
                encounter,
                clinic_today,
                has_active_visit=_staff_has_active_visit(att.patient_id),
            ),
            can_delete=_can_delete_attachment(att, encounter, role, staff_id, clinic_today),
        )
        for att in active_attachments
    ]

    include_clinical = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR)
    include_vitals = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR, EmrActorRole.TRIAGE)
    include_amendments = role == EmrActorRole.OWNER

    projected_vitals: Optional[VitalsResponse] = None
    vitals_seed_hint: Optional[EncounterVitalsSeedHint] = None
    if include_vitals:
        if encounter.vitals is not None:
            projected_vitals = _serialize_vitals(encounter.vitals)
        else:
            vitals_seed_hint = _build_vitals_seed_hint(encounter.appointment)

    projected_rx: Optional[EncounterPrescriptionResponse] = None
    if include_clinical and encounter.prescription is not None:
        rx = encounter.prescription
        sorted_items = sorted(rx.items or [], key=lambda it: it.sort_order)
        projected_rx = EncounterPrescriptionResponse(
            id=rx.id,
            encounter_id=rx.encounter_id,
            patient_id=rx.patient_id,
            prescribed_by_id=rx.prescribed_by_id,
            prescribed_by_name=rx.prescribed_by_name,
            prescribed_by_qualification=rx.prescribed_by_qualification,
            prescribed_by_registration_no=rx.prescribed_by_registration_no,
            general_instructions=rx.general_instructions,
            items=[EncounterPrescriptionItemResponse.model_validate(it) for it in sorted_items],
            created_at=rx.created_at,
            updated_at=rx.updated_at,
        )

    projected_amendments: List[EncounterAmendmentResponse] = []
    if include_amendments:
        sorted_amendments = sorted(encounter.amendments or [], key=lambda am: am.created_at)
        projected_amendments = [
            EncounterAmendmentResponse.model_validate(am) for am in sorted_amendments
        ]

    return EncounterDetailResponse(
        id=encounter.id,
        tenant_id=encounter.tenant_id,
        doctor_id=encounter.doctor_id,
        patient_id=encounter.patient_id,
        appointment_id=encounter.appointment_id,
        attending_staff_id=encounter.attending_staff_id,
        attending_doctor_name=_attending_doctor_name(encounter),
        visit_type=encounter.visit_type,
        visit_date=encounter.visit_date,
        status=encounter.status,
        version=encounter.version,
        clinic_today=clinic_today,
        vitals_temp_unit=tenant.vitals_temp_unit or "F",
        chief_complaint=encounter.chief_complaint if include_clinical else None,
        clinical_findings=encounter.clinical_findings if include_clinical else None,
        diagnosis=encounter.diagnosis if include_clinical else None,
        advice=encounter.advice if include_clinical else None,
        follow_up_date=encounter.follow_up_date if include_clinical else None,
        locked_at=encounter.locked_at,
        locked_by_id=encounter.locked_by_id,
        last_amended_at=encounter.last_amended_at,
        last_amended_by_id=encounter.last_amended_by_id,
        amendment_reason=encounter.amendment_reason if include_clinical else None,
        voided_at=encounter.voided_at,
        voided_by_id=encounter.voided_by_id,
        void_reason=encounter.void_reason if include_clinical else None,
        created_at=encounter.created_at,
        updated_at=encounter.updated_at,
        patient=_project_patient_context(encounter.patient, role),
        vitals=projected_vitals,
        vitals_seed_hint=vitals_seed_hint,
        prescription=projected_rx,
        attachments=projected_attachments,
        amendments=projected_amendments,
        can_print_rx=can_print,
        actor_permissions=permissions,
    )


def _upsert_vitals_row(
    db: Session,
    encounter: EmrEncounter,
    payload: VitalsUpsertRequest,
    actor_id: uuid.UUID,
    role: EmrActorRole,
    *,
    partial: bool = False,
) -> EmrVitals:
    vitals = encounter.vitals
    if vitals is None:
        vitals = EmrVitals(
            tenant_id=encounter.tenant_id,
            encounter_id=encounter.id,
            patient_id=encounter.patient_id,
        )
        db.add(vitals)
        encounter.vitals = vitals

    if partial:
        fields_set = payload.model_fields_set
        for field in (
            "bp_systolic",
            "bp_diastolic",
            "pulse_bpm",
            "spo2_pct",
            "weight_kg",
            "height_cm",
            "respiratory_rate",
        ):
            if field in fields_set:
                setattr(vitals, field, getattr(payload, field))
        if "temperature_c" in fields_set or "temperature" in fields_set:
            vitals.temperature_c = payload.temperature_c
        if (
            vitals.bp_systolic is not None
            and vitals.bp_diastolic is not None
            and vitals.bp_systolic <= vitals.bp_diastolic
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="bp_systolic must be greater than bp_diastolic.",
            )
    else:
        vitals.bp_systolic = payload.bp_systolic
        vitals.bp_diastolic = payload.bp_diastolic
        vitals.pulse_bpm = payload.pulse_bpm
        vitals.temperature_c = payload.temperature_c
        vitals.spo2_pct = payload.spo2_pct
        vitals.weight_kg = payload.weight_kg
        vitals.height_cm = payload.height_cm
        vitals.respiratory_rate = payload.respiratory_rate

    computed_bmi = compute_bmi(vitals.weight_kg, vitals.height_cm)
    if computed_bmi is not None and computed_bmi > Decimal("999.99"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Computed BMI exceeds maximum supported value (999.99).",
        )
    vitals.bmi = computed_bmi
    vitals.recorded_by_id = actor_id
    vitals.recorded_by_role = role.value
    vitals.updated_at = datetime.now(timezone.utc)
    return vitals


def _build_encounter_snapshot(encounter: EmrEncounter) -> Dict[str, Any]:
    vitals_snap: Optional[Dict[str, Any]] = None
    if encounter.vitals is not None:
        v = encounter.vitals
        vitals_snap = {
            "bp_systolic": v.bp_systolic,
            "bp_diastolic": v.bp_diastolic,
            "pulse_bpm": v.pulse_bpm,
            "temperature_c": str(v.temperature_c) if v.temperature_c is not None else None,
            "spo2_pct": v.spo2_pct,
            "weight_kg": str(v.weight_kg) if v.weight_kg is not None else None,
            "height_cm": str(v.height_cm) if v.height_cm is not None else None,
            "bmi": str(v.bmi) if v.bmi is not None else None,
            "respiratory_rate": v.respiratory_rate,
        }

    rx_snap: Optional[Dict[str, Any]] = None
    if encounter.prescription is not None:
        rx = encounter.prescription
        rx_snap = {
            "general_instructions": rx.general_instructions,
            "items": [
                {
                    "inventory_item_id": str(it.inventory_item_id) if it.inventory_item_id else None,
                    "medicine_name": it.medicine_name,
                    "dosage": it.dosage,
                    "frequency": it.frequency,
                    "meal_timing": it.meal_timing,
                    "duration": it.duration,
                    "notes": it.notes,
                    "sort_order": it.sort_order,
                }
                for it in sorted(rx.items or [], key=lambda i: i.sort_order)
            ],
        }

    return {
        "status": encounter.status,
        "version": encounter.version,
        "chief_complaint": encounter.chief_complaint,
        "clinical_findings": encounter.clinical_findings,
        "diagnosis": encounter.diagnosis,
        "advice": encounter.advice,
        "follow_up_date": encounter.follow_up_date.isoformat() if encounter.follow_up_date else None,
        "vitals": vitals_snap,
        "prescription": rx_snap,
    }


def list_walk_ins(
    db: Session,
    current_doctor: Doctor,
    visit_date: Optional[date] = None,
    include_voided: bool = False,
) -> WalkInListResponse:
    """List walk-in encounters for a clinic date, scoped by actor role."""
    tenant, role, _actor_type, _actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    target_date = visit_date or clinic_today

    query = (
        db.query(EmrEncounter)
        .options(
            joinedload(EmrEncounter.patient),
            joinedload(EmrEncounter.attending_staff),
            joinedload(EmrEncounter.doctor),
            joinedload(EmrEncounter.vitals),
            joinedload(EmrEncounter.prescription),
        )
        .filter(
            EmrEncounter.tenant_id == tenant.id,
            EmrEncounter.visit_type == "WALK_IN",
            EmrEncounter.visit_date == target_date,
        )
    )

    if not (include_voided and role == EmrActorRole.OWNER):
        query = query.filter(EmrEncounter.status != "VOIDED")

    if role == EmrActorRole.STAFF_DOCTOR:
        if staff is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff context required.",
            )
        query = query.filter(EmrEncounter.attending_staff_id == staff.id)

    encounters = query.order_by(EmrEncounter.created_at.asc(), EmrEncounter.id.asc()).all()

    include_clinical = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR)
    include_vitals = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR, EmrActorRole.TRIAGE)

    items = [
        WalkInListItemResponse(
            id=enc.id,
            patient_id=enc.patient_id,
            patient_code=enc.patient.patient_code,
            patient_name=enc.patient.full_name,
            patient_phone=None if role == EmrActorRole.LAB_TECH else enc.patient.phone,
            attending_staff_id=enc.attending_staff_id,
            attending_doctor_name=_attending_doctor_name(enc),
            visit_date=enc.visit_date,
            status=enc.status,
            has_vitals=(enc.vitals is not None) if include_vitals else False,
            has_prescription=(enc.prescription is not None) if include_clinical else False,
            created_at=enc.created_at,
            updated_at=enc.updated_at,
        )
        for enc in encounters
    ]
    return WalkInListResponse(date=target_date, items=items, total=len(items))


def create_or_get_encounter(
    db: Session,
    current_doctor: Doctor,
    payload: EncounterCreateRequest,
    request: Optional[Request] = None,
) -> Tuple[EncounterDetailResponse, bool]:
    """Create a DRAFT encounter (or idempotently fetch existing APPOINTMENT encounter)."""
    tenant, role, _actor_type, _actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )

    if payload.visit_type == "APPOINTMENT":
        appointment = (
            db.query(Appointment)
            .filter(
                Appointment.id == payload.appointment_id,
                Appointment.tenant_id == tenant.id,
            )
            .first()
        )
        if appointment is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Appointment not found.",
            )

        if appointment.status == "CANCELLED":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot create an encounter for a cancelled appointment.",
            )

        if role == EmrActorRole.STAFF_DOCTOR:
            if staff is None or appointment.staff_id != staff.id or appointment.date != clinic_today:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Staff doctors may only open encounters for their own appointments today.",
                )
        elif role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
            if appointment.date != clinic_today:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Staff may only open encounters for today's appointments.",
                )

        existing = (
            db.query(EmrEncounter)
            .filter(
                EmrEncounter.appointment_id == appointment.id,
                EmrEncounter.tenant_id == tenant.id,
            )
            .first()
        )
        if existing is not None:
            if existing.status == "VOIDED":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="The encounter for this appointment has been voided.",
                )
            if payload.patient_id is not None and payload.patient_id != existing.patient_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Appointment is already linked to a different patient.",
                )
            loaded = _require_encounter(db, tenant.id, existing.id)
            return _project_encounter(db, current_doctor, tenant, loaded, role, staff, clinic_today), False

        if appointment.patient_id is not None:
            if payload.patient_id is not None and payload.patient_id != appointment.patient_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Appointment is already linked to a different patient.",
                )
            patient = (
                db.query(Patient)
                .filter(Patient.id == appointment.patient_id, Patient.tenant_id == tenant.id)
                .first()
            )
            if patient is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Linked patient not found.",
                )
        else:
            if payload.patient_id is None:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Appointment has no linked patient. Provide patient_id to link before opening an encounter.",
                )
            patient = (
                db.query(Patient)
                .filter(Patient.id == payload.patient_id, Patient.tenant_id == tenant.id)
                .first()
            )
            if patient is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Patient not found.",
                )
            if not patient.is_active:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Cannot link an inactive patient profile.",
                )
            appointment.patient_id = patient.id

        encounter = EmrEncounter(
            tenant_id=tenant.id,
            doctor_id=tenant.doctor_id,
            patient_id=patient.id,
            appointment_id=appointment.id,
            attending_staff_id=appointment.staff_id,
            visit_type="APPOINTMENT",
            visit_date=appointment.date,
            status="DRAFT",
            version=1,
        )
        db.add(encounter)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            set_db_tenant_context(db, tenant.id)
            concurrent = (
                db.query(EmrEncounter)
                .filter(
                    EmrEncounter.appointment_id == appointment.id,
                    EmrEncounter.tenant_id == tenant.id,
                )
                .first()
            )
            if concurrent is None:
                raise
            if concurrent.status == "VOIDED":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="The encounter for this appointment has been voided.",
                )
            loaded = _require_encounter(db, tenant.id, concurrent.id)
            return _project_encounter(db, current_doctor, tenant, loaded, role, staff, clinic_today), False

        set_db_tenant_context(db, tenant.id)
        loaded = _require_encounter(db, tenant.id, encounter.id)
        return _project_encounter(db, current_doctor, tenant, loaded, role, staff, clinic_today), True

    # WALK_IN encounter creation
    if role == EmrActorRole.LAB_TECH:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Lab technicians cannot create walk-in encounters.",
        )

    target_date = payload.visit_date or clinic_today
    if role != EmrActorRole.OWNER and target_date != clinic_today:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff may only create walk-in encounters for today's clinic date.",
        )

    patient = (
        db.query(Patient)
        .filter(Patient.id == payload.patient_id, Patient.tenant_id == tenant.id)
        .first()
    )
    if patient is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Patient not found.",
        )
    if not patient.is_active:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot create a walk-in encounter for an inactive patient.",
        )

    attending_staff_id = payload.attending_staff_id
    if role == EmrActorRole.STAFF_DOCTOR:
        if staff is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Staff context required.")
        if attending_staff_id is not None and attending_staff_id != staff.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors may only start walk-in encounters assigned to themselves.",
            )
        attending_staff_id = staff.id
    elif attending_staff_id is not None:
        attending_staff = (
            db.query(StaffMember)
            .filter(StaffMember.id == attending_staff_id, StaffMember.tenant_id == tenant.id)
            .first()
        )
        if attending_staff is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Attending staff doctor not found.",
            )
        if attending_staff.status != "active" or not attending_staff.is_doctor:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Attending practitioner must be an active clinic doctor.",
            )

    encounter = EmrEncounter(
        tenant_id=tenant.id,
        doctor_id=tenant.doctor_id,
        patient_id=patient.id,
        appointment_id=None,
        attending_staff_id=attending_staff_id,
        visit_type="WALK_IN",
        visit_date=target_date,
        status="DRAFT",
        version=1,
    )
    db.add(encounter)
    db.commit()
    set_db_tenant_context(db, tenant.id)
    loaded = _require_encounter(db, tenant.id, encounter.id)
    return _project_encounter(db, current_doctor, tenant, loaded, role, staff, clinic_today), True


def get_encounter_for_actor(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    request: Optional[Request] = None,
) -> EncounterDetailResponse:
    """Fetch an encounter projected strictly according to the caller's EMR role."""
    tenant, role, actor_type, actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    encounter = _require_encounter(db, tenant.id, encounter_id)

    precomputed_active_visit: Optional[bool] = None
    if role == EmrActorRole.STAFF_DOCTOR:
        if encounter.status == "VOIDED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors cannot access voided encounters.",
            )
        is_own_today = (
            staff is not None
            and encounter.attending_staff_id == staff.id
            and encounter.visit_date == clinic_today
        )
        if not is_own_today:
            precomputed_active_visit = (
                staff is not None
                and has_active_assigned_visit(
                    db, tenant.id, staff.id, encounter.patient_id, clinic_today
                )
            )
            if not precomputed_active_visit:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You do not have permission to view this encounter.",
                )
    elif role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        if encounter.status == "VOIDED" or encounter.visit_date != clinic_today:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff may only access non-voided encounters for today's clinic date.",
            )

    projected = _project_encounter(
        db,
        current_doctor,
        tenant,
        encounter,
        role,
        staff,
        clinic_today,
        precomputed_active_visit=precomputed_active_visit,
    )
    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="EMR_VIEWED",
        request=request,
        metadata={
            "encounter_id": str(encounter.id),
            "patient_id": str(encounter.patient_id),
            "actor_role": role.value,
        },
        commit=True,
    )
    set_db_tenant_context(db, tenant.id)
    return projected


def upsert_vitals(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    payload: VitalsUpsertRequest,
) -> VitalsResponse:
    """Create or update vitals on a DRAFT encounter with role & clinic_today enforcement."""
    tenant, role, _actor_type, actor_id, _staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    encounter = _require_encounter(db, tenant.id, encounter_id)

    if role == EmrActorRole.OWNER:
        if encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only DRAFT encounters can update vitals directly; use Amend for locked encounters.",
            )
    elif not can_edit_encounter_vitals(current_doctor, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to edit vitals for this encounter.",
        )

    vitals = _upsert_vitals_row(db, encounter, payload, actor_id, role)
    db.commit()
    set_db_tenant_context(db, tenant.id)
    db.refresh(vitals)
    return _serialize_vitals(vitals)


def update_notes(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    payload: EncounterNotesUpdateRequest,
) -> EncounterDetailResponse:
    """Optimistically locked clinical notes autosave/update on a DRAFT encounter."""
    tenant, role, _actor_type, _actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    encounter = _require_encounter(db, tenant.id, encounter_id)

    if role == EmrActorRole.OWNER:
        if encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only DRAFT encounters can be edited via notes; use Amend for locked encounters.",
            )
    elif role == EmrActorRole.STAFF_DOCTOR:
        if not can_edit_encounter_clinical(current_doctor, encounter, clinic_today):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You may only edit clinical notes on your own DRAFT encounters for today.",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only doctors can edit clinical notes.",
        )

    if payload.version != encounter.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Encounter was updated elsewhere. Please reload the latest draft.",
        )

    update_values: Dict[str, Any] = {
        field: getattr(payload, field)
        for field in _NOTE_FIELDS
        if field in payload.model_fields_set
    }
    update_values["version"] = encounter.version + 1
    update_values["updated_at"] = datetime.now(timezone.utc)

    updated_rows = (
        db.query(EmrEncounter)
        .filter(
            EmrEncounter.id == encounter.id,
            EmrEncounter.tenant_id == tenant.id,
            EmrEncounter.status == "DRAFT",
            EmrEncounter.version == payload.version,
        )
        .update(update_values, synchronize_session=False)
    )
    if updated_rows != 1:
        db.rollback()
        set_db_tenant_context(db, tenant.id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Encounter was updated elsewhere. Please reload the latest draft.",
        )

    db.commit()
    set_db_tenant_context(db, tenant.id)
    db.expire_all()
    refreshed = _require_encounter(db, tenant.id, encounter.id)
    return _project_encounter(db, current_doctor, tenant, refreshed, role, staff, clinic_today)


def lock_encounter(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    request: Optional[Request] = None,
) -> EncounterDetailResponse:
    """Lock a DRAFT encounter and transition any linked BOOKED appointment to COMPLETED."""
    tenant, role, actor_type, actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    encounter = _require_encounter(db, tenant.id, encounter_id)

    if role == EmrActorRole.STAFF_DOCTOR:
        if (
            staff is None
            or encounter.attending_staff_id != staff.id
            or encounter.visit_date != clinic_today
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors may only lock their own encounters for today.",
            )
    elif role != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only doctors can lock clinical encounters.",
        )

    if encounter.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot lock encounter in '{encounter.status}' status.",
        )

    if encounter.appointment_id is not None:
        lock_doctor_for_scheduling(db, encounter.doctor_id)
        _lock_encounter_row(db, tenant.id, encounter.id)
        db.expire(encounter)
        encounter = _require_encounter(db, tenant.id, encounter.id)
        if encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot lock encounter in '{encounter.status}' status.",
            )
        appointment = (
            db.query(Appointment)
            .filter(
                Appointment.id == encounter.appointment_id,
                Appointment.tenant_id == tenant.id,
            )
            .first()
        )
        if appointment is not None:
            if appointment.status == "CANCELLED":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Cannot lock an encounter linked to a cancelled appointment.",
                )
            if appointment.status == "BOOKED":
                appointment.status = "COMPLETED"
    else:
        _lock_encounter_row(db, tenant.id, encounter.id)
        db.expire(encounter)
        encounter = _require_encounter(db, tenant.id, encounter.id)
        if encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot lock encounter in '{encounter.status}' status.",
            )

    now_utc = datetime.now(timezone.utc)
    encounter.status = "LOCKED"
    encounter.locked_at = now_utc
    encounter.locked_by_id = actor_id
    encounter.version += 1

    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="EMR_LOCKED",
        request=request,
        metadata={
            "encounter_id": str(encounter.id),
            "patient_id": str(encounter.patient_id),
            "appointment_id": str(encounter.appointment_id) if encounter.appointment_id else None,
            "actor_role": role.value,
        },
        commit=False,
    )

    db.commit()
    set_db_tenant_context(db, tenant.id)
    db.expire_all()
    refreshed = _require_encounter(db, tenant.id, encounter.id)
    return _project_encounter(db, current_doctor, tenant, refreshed, role, staff, clinic_today)


def _apply_amend_prescription(
    db: Session,
    tenant_id: uuid.UUID,
    encounter: EmrEncounter,
    payload_rx: Any,
) -> None:
    item_ids = [
        item.inventory_item_id
        for item in payload_rx.items
        if item.inventory_item_id is not None
    ]
    if item_ids:
        valid_ids = set(
            db.scalars(
                select(InventoryItem.id).where(
                    InventoryItem.tenant_id == tenant_id,
                    InventoryItem.id.in_(item_ids),
                    InventoryItem.is_active.is_(True),
                )
            ).all()
        )
        for item_id in item_ids:
            if item_id not in valid_ids:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Referenced inventory item is invalid or belongs to another clinic.",
                )

    rx = encounter.prescription
    if rx is None:
        prescriber_staff = encounter.attending_staff
        prescriber_doc = encounter.doctor
        if prescriber_staff is not None:
            p_id = prescriber_staff.id
            p_name = prescriber_staff.full_name
            p_qual = prescriber_staff.qualification
            p_reg = prescriber_staff.registration_number
        else:
            p_id = prescriber_doc.id
            p_name = prescriber_doc.full_name
            p_qual = prescriber_doc.qualification
            p_reg = prescriber_doc.registration_number

        rx = EmrPrescription(
            tenant_id=tenant_id,
            encounter_id=encounter.id,
            patient_id=encounter.patient_id,
            prescribed_by_id=p_id,
            prescribed_by_name=p_name,
            prescribed_by_qualification=p_qual,
            prescribed_by_registration_no=p_reg,
        )
        db.add(rx)
        encounter.prescription = rx
        db.flush()

    rx.general_instructions = payload_rx.general_instructions
    rx.items.clear()
    db.flush()
    for idx, item_in in enumerate(payload_rx.items):
        rx.items.append(
            EmrPrescriptionItem(
                tenant_id=tenant_id,
                prescription_id=rx.id,
                inventory_item_id=item_in.inventory_item_id,
                medicine_name=item_in.medicine_name,
                dosage=item_in.dosage,
                frequency=item_in.frequency,
                meal_timing=item_in.meal_timing,
                duration=item_in.duration,
                notes=item_in.notes,
                sort_order=item_in.sort_order if item_in.sort_order is not None else idx,
            )
        )


def amend_encounter(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    payload: EncounterAmendRequest,
    request: Optional[Request] = None,
) -> EncounterDetailResponse:
    """Clinic Owner-only amendment of a LOCKED or AMENDED encounter with immutable snapshot diff."""
    tenant, role, actor_type, actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    if role != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic administrator can amend locked encounters.",
        )

    _lock_encounter_row(db, tenant.id, encounter_id)
    encounter = _require_encounter(db, tenant.id, encounter_id)
    if encounter.status not in ("LOCKED", "AMENDED"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot amend encounter in '{encounter.status}' status.",
        )

    if payload.version != encounter.version:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Encounter version mismatch. Please reload before amending.",
        )

    before_snapshot = _build_encounter_snapshot(encounter)
    changed_fields: List[str] = []
    now_utc = datetime.now(timezone.utc)
    update_values: Dict[str, Any] = {
        "status": "AMENDED",
        "last_amended_at": now_utc,
        "last_amended_by_id": actor_id,
        "amendment_reason": payload.amendment_reason,
        "version": payload.version + 1,
        "updated_at": now_utc,
    }

    for field in _NOTE_FIELDS:
        if field in payload.model_fields_set:
            new_val = getattr(payload, field)
            if getattr(encounter, field) != new_val:
                update_values[field] = new_val
                changed_fields.append(field)

    if "vitals" in payload.model_fields_set and payload.vitals is not None:
        _upsert_vitals_row(db, encounter, payload.vitals, actor_id, role, partial=True)
        changed_fields.append("vitals")

    if "prescription" in payload.model_fields_set and payload.prescription is not None:
        _apply_amend_prescription(db, tenant.id, encounter, payload.prescription)
        changed_fields.append("prescription")

    updated_rows = (
        db.query(EmrEncounter)
        .filter(
            EmrEncounter.id == encounter.id,
            EmrEncounter.tenant_id == tenant.id,
            EmrEncounter.status.in_(("LOCKED", "AMENDED")),
            EmrEncounter.version == payload.version,
        )
        .update(update_values, synchronize_session=False)
    )
    if updated_rows != 1:
        db.rollback()
        set_db_tenant_context(db, tenant.id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Encounter version mismatch. Please reload before amending.",
        )

    db.flush()
    db.expire_all()
    amended_encounter = _require_encounter(db, tenant.id, encounter.id)
    after_snapshot = _build_encounter_snapshot(amended_encounter)
    amendment = EmrEncounterAmendment(
        tenant_id=tenant.id,
        encounter_id=amended_encounter.id,
        action="AMEND",
        actor_id=actor_id,
        reason=payload.amendment_reason,
        before_snapshot=before_snapshot,
        after_snapshot=after_snapshot,
    )
    db.add(amendment)

    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="EMR_AMENDED",
        request=request,
        metadata={
            "encounter_id": str(amended_encounter.id),
            "patient_id": str(amended_encounter.patient_id),
            "actor_role": role.value,
            "changed_fields": changed_fields,
        },
        commit=False,
    )

    db.commit()
    set_db_tenant_context(db, tenant.id)
    db.expire_all()
    refreshed = _require_encounter(db, tenant.id, encounter_id)
    return _project_encounter(db, current_doctor, tenant, refreshed, role, staff, clinic_today)


def void_encounter(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    payload: EncounterVoidRequest,
    request: Optional[Request] = None,
) -> EncounterDetailResponse:
    """Clinic Owner-only soft-void of an encounter with immutable snapshot and PHI-free audit log."""
    tenant, role, actor_type, actor_id, staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    if role != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic administrator can void encounters.",
        )

    encounter = _require_encounter(db, tenant.id, encounter_id)
    if encounter.status == "VOIDED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Encounter is already voided.",
        )

    previous_status = encounter.status
    before_snapshot = _build_encounter_snapshot(encounter)

    now_utc = datetime.now(timezone.utc)
    encounter.status = "VOIDED"
    encounter.voided_at = now_utc
    encounter.voided_by_id = actor_id
    encounter.void_reason = payload.void_reason
    encounter.version += 1
    db.flush()

    after_snapshot = _build_encounter_snapshot(encounter)
    amendment = EmrEncounterAmendment(
        tenant_id=tenant.id,
        encounter_id=encounter.id,
        action="VOID",
        actor_id=actor_id,
        reason=payload.void_reason,
        before_snapshot=before_snapshot,
        after_snapshot=after_snapshot,
    )
    db.add(amendment)

    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="EMR_VOIDED",
        request=request,
        metadata={
            "encounter_id": str(encounter.id),
            "patient_id": str(encounter.patient_id),
            "actor_role": role.value,
            "previous_status": previous_status,
        },
        commit=False,
    )

    db.commit()
    set_db_tenant_context(db, tenant.id)
    db.expire_all()
    refreshed = _require_encounter(db, tenant.id, encounter.id)
    return _project_encounter(db, current_doctor, tenant, refreshed, role, staff, clinic_today)
