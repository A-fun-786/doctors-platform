import logging
import uuid
from datetime import date, datetime, time, timezone
from typing import List, Optional, Sequence, Tuple
from fastapi import HTTPException, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.core import time as clinic_time
from app.core.database import set_db_tenant_context
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.emr import EmrEncounter, EmrEncounterAmendment, EmrPrescription
from app.models.patient import Patient
from app.models.staff import StaffMember, is_doctor_role
from app.models.schedule import Schedule
from app.models.tenant import Tenant
from app.repositories.appointment_repository import AppointmentRepository
from app.schemas.appointment import (
    AppointmentCreateRequest,
    AppointmentRescheduleRequest,
    AppointmentResponse,
)
from app.schemas.schedule import get_shifts_for_day, resolve_doctor_working_hours
from app.services import idempotency_service
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

logger = logging.getLogger(__name__)


def _time_to_minutes(t: time) -> int:
    return t.hour * 60 + t.minute


def _validate_slot_not_in_past(
    slot_date: date,
    end_time: time,
    is_reschedule: bool = False,
    now: Optional[datetime] = None,
) -> None:
    """Reject appointments on past dates or today's already-elapsed time slots in clinic timezone."""
    current_dt = clinic_time.get_clinic_now(now)
    action = "reschedule an appointment to" if is_reschedule else "create an appointment on"
    if slot_date < current_dt.date():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot {action} a past date",
        )
    if slot_date == current_dt.date() and end_time <= current_dt.time():
        slot_action = "reschedule an appointment to" if is_reschedule else "create an appointment in"
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot {slot_action} an elapsed time slot",
        )


def _validate_slot_against_schedule(
    doctor_id: uuid.UUID,
    slot_date: date,
    start_time: time,
    end_time: time,
    db: Session,
    is_reschedule: bool = False,
    staff_id: Optional[uuid.UUID] = None,
    now: Optional[datetime] = None,
) -> None:
    """
    Validate that [start_time, end_time) is not in the past, falls cleanly within
    an AVAILABLE window, and does not overlap any LEAVE, HOLIDAY, or BLOCKED period.
    """
    _validate_slot_not_in_past(
        slot_date=slot_date,
        end_time=end_time,
        is_reschedule=is_reschedule,
        now=now,
    )
    s_start = _time_to_minutes(start_time)
    s_end = _time_to_minutes(end_time)

    # 1. Check explicit AVAILABLE schedules (takes precedence for custom/test overrides)
    available_schedules = (
        db.query(Schedule)
        .filter(
            Schedule.doctor_id == doctor_id,
            Schedule.date == slot_date,
            Schedule.type == "AVAILABLE",
        )
        .all()
    )

    if available_schedules:
        in_available_window = False
        for sched in available_schedules:
            w_start = _time_to_minutes(sched.start_time)
            w_end = _time_to_minutes(sched.end_time)
            if s_start >= w_start and s_end <= w_end:
                in_available_window = True
                break

        if not in_available_window:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Slot does not fall within any AVAILABLE schedule window",
            )
    else:
        # Step B: Fall back to doctor working_hours (or default shifts if unconfigured)
        doctor = db.query(Doctor).filter(Doctor.id == doctor_id).first()
        if not doctor:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No AVAILABLE schedule window for this date",
            )

        working_hours = resolve_doctor_working_hours(doctor.working_hours)

        closed_days = working_hours.get("closed_days", [])
        # Evaluate closed days using schema standard convention (0=Sun, 1=Mon, ..., 6=Sat)
        day_index = (slot_date.weekday() + 1) % 7
        is_closed = day_index in closed_days
        if is_closed:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Clinic is closed on this date",
            )

        shifts = get_shifts_for_day(working_hours, day_index)
        if not shifts:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No AVAILABLE schedule window for this date",
            )
        in_shift_window = False
        for shift in shifts:
            if shift.get("enabled", True):
                start_h, start_m = map(int, shift["start"].split(":"))
                end_h, end_m = map(int, shift["end"].split(":"))
                w_start = start_h * 60 + start_m
                w_end = end_h * 60 + end_m
                if s_start >= w_start and s_end <= w_end:
                    in_shift_window = True
                    break

        if not in_shift_window:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Slot does not fall within doctor's working hours",
            )

    # 2. Check exclusions: LEAVE, HOLIDAY, BLOCKED (all apply clinic-wide)
    exclusion_types = ["LEAVE", "HOLIDAY", "BLOCKED"]
    exclusions = (
        db.query(Schedule)
        .filter(
            Schedule.doctor_id == doctor_id,
            Schedule.date == slot_date,
            Schedule.type.in_(exclusion_types),
        )
        .all()
    )

    for excl in exclusions:
        e_start = _time_to_minutes(excl.start_time)
        e_end = _time_to_minutes(excl.end_time)
        if excl.end_time >= time(23, 59):
            e_end = 24 * 60

        if s_start < e_end and s_end > e_start:
            prefix = "Target slot overlaps" if is_reschedule else "Slot overlaps with"
            if excl.type == "LEAVE":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"{prefix} LEAVE" if is_reschedule else "Slot overlaps with LEAVE period",
                )
            elif excl.type == "HOLIDAY":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"{prefix} HOLIDAY",
                )
            elif excl.type == "BLOCKED":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"{prefix} BLOCKED period" if is_reschedule else "Slot overlaps with BLOCKED period",
                )


def _stage_appointment(
    doctor_id: uuid.UUID,
    payload: AppointmentCreateRequest,
    db: Session,
    now: Optional[datetime] = None,
) -> Appointment:
    """
    Validate appointment constraints and stage a new Appointment on the session
    without committing.
    """
    lock_doctor_for_scheduling(db, doctor_id)
    staff = (
        db.query(StaffMember)
        .filter(
            StaffMember.id == payload.staff_id,
            StaffMember.doctor_id == doctor_id,
        )
        .first()
    )
    if not staff:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Selected staff doctor was not found",
        )
    if staff.status == "on_leave":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Dr. {staff.full_name} is currently on leave",
        )
    if staff.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Staff member is {staff.status} and cannot accept appointments",
        )
    if not is_doctor_role(staff.role):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Staff member {staff.full_name} is not a clinical practitioner",
        )

    _validate_slot_against_schedule(
        doctor_id=doctor_id,
        slot_date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        db=db,
        is_reschedule=False,
        staff_id=payload.staff_id,
        now=now,
    )

    # Check existing active appointment overlapping with requested interval for THIS doctor
    existing = (
        db.query(Appointment)
        .filter(
            Appointment.doctor_id == doctor_id,
            Appointment.staff_id == payload.staff_id,
            Appointment.date == payload.date,
            Appointment.status != "CANCELLED",
            Appointment.start_time < payload.end_time,
            Appointment.end_time > payload.start_time,
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Slot already booked for {staff.full_name}",
        )

    linked_patient_id: Optional[uuid.UUID] = None
    if payload.patient_id is not None:
        set_db_tenant_context(db, staff.tenant_id)
        patient = (
            db.query(Patient)
            .filter(
                Patient.id == payload.patient_id,
                Patient.tenant_id == staff.tenant_id,
            )
            .first()
        )
        if patient is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Selected patient was not found",
            )
        if not patient.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected patient is inactive and cannot be linked to an appointment",
            )
        linked_patient_id = patient.id

    appointment = Appointment(
        doctor_id=doctor_id,
        tenant_id=staff.tenant_id,
        staff_id=payload.staff_id,
        patient_id=linked_patient_id,
        patient_name=payload.patient_name,
        patient_contact=payload.patient_contact,
        patient_gender=payload.patient_gender,
        patient_age=payload.patient_age,
        patient_height=payload.patient_height,
        patient_weight=payload.patient_weight,
        patient_blood_group=payload.patient_blood_group,
        patient_address=payload.patient_address,
        date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        reason=payload.reason,
        notes=payload.notes,
        status="BOOKED",
    )
    db.add(appointment)
    return appointment


def create_appointment(
    doctor_id: uuid.UUID,
    payload: AppointmentCreateRequest,
    db: Session,
    now: Optional[datetime] = None,
) -> Appointment:
    """
    Create a new appointment:
    - Validate staff_id belongs to doctor tenant if provided and doctor is active
    - Validate schedule availability and absence of exclusions
    - Validate slot is not already BOOKED for this specific doctor
    - Insert with status = BOOKED
    - Catch race-condition IntegrityError from unique index and return 409
    """
    appointment = _stage_appointment(
        doctor_id=doctor_id,
        payload=payload,
        db=db,
        now=now,
    )
    tenant_id = appointment.tenant_id
    try:
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(appointment)
        return appointment
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Slot already booked for this doctor",
        )


def create_appointment_with_idempotency(
    doctor_id: uuid.UUID,
    payload: AppointmentCreateRequest,
    db: Session,
    idempotency_key: Optional[str] = None,
    endpoint: str = "POST:/doctor/appointments",
    now: Optional[datetime] = None,
) -> Tuple[AppointmentResponse, bool]:
    """
    Create an appointment with optional DB-backed Idempotency-Key enforcement.
    Returns (AppointmentResponse, replayed) where replayed=True when an existing
    matching idempotency record was returned.
    """
    normalized_key = idempotency_service.normalize_idempotency_key(idempotency_key)
    if normalized_key is None:
        appointment = create_appointment(
            doctor_id=doctor_id,
            payload=payload,
            db=db,
            now=now,
        )
        return AppointmentResponse.model_validate(appointment), False

    request_hash = idempotency_service.compute_request_hash(payload)

    existing_record = idempotency_service.lookup_idempotency_record(
        db=db,
        doctor_id=doctor_id,
        endpoint=endpoint,
        idempotency_key=normalized_key,
        request_hash=request_hash,
        now=now,
    )
    if existing_record is not None:
        return AppointmentResponse.model_validate(existing_record.response_body), True

    # Claim the idempotency slot before checking/inserting the appointment so
    # concurrent transactions serialize on the unique index instead of racing.
    tenant_id = db.query(Tenant.id).filter(Tenant.doctor_id == doctor_id).scalar()
    record = idempotency_service.build_idempotency_record(
        doctor_id=doctor_id,
        tenant_id=tenant_id,
        endpoint=endpoint,
        idempotency_key=normalized_key,
        request_hash=request_hash,
        status_code=status.HTTP_201_CREATED,
        now=now,
    )
    db.add(record)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        existing_record = idempotency_service.lookup_idempotency_record(
            db=db,
            doctor_id=doctor_id,
            endpoint=endpoint,
            idempotency_key=normalized_key,
            request_hash=request_hash,
            now=now,
        )
        if existing_record is not None:
            return AppointmentResponse.model_validate(existing_record.response_body), True
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Concurrent request conflict for Idempotency-Key; please retry",
        )

    try:
        appointment = _stage_appointment(
            doctor_id=doctor_id,
            payload=payload,
            db=db,
            now=now,
        )
        db.flush()
        db.refresh(appointment)
        response_data = AppointmentResponse.model_validate(appointment)
        record.appointment_id = appointment.id
        record.response_body = response_data.model_dump(mode="json")
        db.commit()
        set_db_tenant_context(db, tenant_id)
    except HTTPException:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        existing_record = idempotency_service.lookup_idempotency_record(
            db=db,
            doctor_id=doctor_id,
            endpoint=endpoint,
            idempotency_key=normalized_key,
            request_hash=request_hash,
            now=now,
        )
        if existing_record is not None:
            return AppointmentResponse.model_validate(existing_record.response_body), True
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Slot already booked for this doctor",
        )

    try:
        if idempotency_service.maybe_purge_expired_idempotency_records(db=db, now=now) > 0:
            db.commit()
            set_db_tenant_context(db, tenant_id)
    except Exception:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        logger.warning("Best-effort idempotency record purge failed", exc_info=True)

    return response_data, False


def _attach_emr_encounter_summary(
    db: Session,
    appointments: Sequence[Appointment],
) -> None:
    """Attach non-voided EMR encounter id/status onto Appointment instances in O(1) queries."""
    if not appointments:
        return
    tenant_id = getattr(appointments[0], "tenant_id", None)
    if tenant_id is not None:
        set_db_tenant_context(db, tenant_id)
    appt_ids = [a.id for a in appointments]
    rows = (
        db.query(EmrEncounter.appointment_id, EmrEncounter.id, EmrEncounter.status)
        .filter(
            EmrEncounter.appointment_id.in_(appt_ids),
            EmrEncounter.status != "VOIDED",
        )
        .all()
    )
    by_appt = {row.appointment_id: (row.id, row.status) for row in rows}
    for appt in appointments:
        enc = by_appt.get(appt.id)
        if enc is not None:
            appt.emr_encounter_id = enc[0]
            appt.emr_encounter_status = enc[1]
        else:
            appt.emr_encounter_id = None
            appt.emr_encounter_status = None


def _encounter_has_clinical_content(encounter: EmrEncounter) -> bool:
    """Return True if a DRAFT encounter has any clinical note field or prescription item."""
    has_notes = any(
        isinstance(val, str) and bool(val.strip())
        for val in (
            encounter.chief_complaint,
            encounter.clinical_findings,
            encounter.diagnosis,
            encounter.advice,
        )
    ) or (encounter.follow_up_date is not None)
    has_rx_items = bool(
        encounter.prescription is not None and len(encounter.prescription.items) > 0
    )
    return has_notes or has_rx_items


def cancel_appointment(
    doctor_id: uuid.UUID,
    appointment_id: uuid.UUID,
    db: Session,
    actor_type: str = "doctor",
    actor_id: Optional[uuid.UUID] = None,
    request: Optional[Request] = None,
) -> Appointment:
    """
    Cancel an appointment:
    - Verify doctor ownership and status == BOOKED
    - Auto-void linked empty DRAFT encounter (no clinical notes or Rx items) with EMR_VOIDED audit event
    - Reject with 409 Conflict if linked DRAFT has clinical notes or Rx items
    - Transition to CANCELLED
    """
    appointment = (
        db.query(Appointment)
        .filter(Appointment.id == appointment_id)
        .first()
    )
    if not appointment or appointment.doctor_id != doctor_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment not found",
        )

    if appointment.status == "CANCELLED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED appointments can be cancelled",
        )
    if appointment.status == "COMPLETED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Completed appointments cannot be cancelled",
        )
    if appointment.status != "BOOKED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED appointments can be cancelled",
        )

    lock_doctor_for_scheduling(db, doctor_id)

    tenant_id = appointment.tenant_id
    if tenant_id is not None:
        set_db_tenant_context(db, tenant_id)

    linked_encounter = (
        db.query(EmrEncounter)
        .options(
            joinedload(EmrEncounter.prescription).joinedload(EmrPrescription.items)
        )
        .filter(
            EmrEncounter.appointment_id == appointment.id,
            EmrEncounter.status != "VOIDED",
        )
        .first()
    )
    if linked_encounter is not None:
        if linked_encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Cannot cancel appointment with a finalized EMR encounter.",
            )
        if _encounter_has_clinical_content(linked_encounter):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cannot cancel appointment because the linked EMR draft already "
                    "contains clinical notes or prescription items."
                ),
            )

        resolved_actor_id = actor_id if actor_id is not None else doctor_id
        prev_version = linked_encounter.version
        now_utc = datetime.now(timezone.utc)
        linked_encounter.status = "VOIDED"
        linked_encounter.voided_at = now_utc
        linked_encounter.voided_by_id = resolved_actor_id
        linked_encounter.void_reason = "Appointment cancelled"
        linked_encounter.version += 1

        db.add(
            EmrEncounterAmendment(
                tenant_id=linked_encounter.tenant_id,
                encounter_id=linked_encounter.id,
                action="VOID",
                actor_id=resolved_actor_id,
                reason="Appointment cancelled",
                before_snapshot={"status": "DRAFT", "version": prev_version},
                after_snapshot={"status": "VOIDED", "version": linked_encounter.version},
            )
        )
        record_audit_event(
            db,
            tenant_id=linked_encounter.tenant_id,
            actor_type=actor_type,
            actor_id=resolved_actor_id,
            action="EMR_VOIDED",
            request=request,
            metadata={
                "encounter_id": str(linked_encounter.id),
                "patient_id": str(linked_encounter.patient_id),
                "appointment_id": str(appointment.id),
                "actor_type": actor_type,
                "previous_status": "DRAFT",
                "reason": "appointment_cancelled",
            },
            commit=False,
        )

    appointment.status = "CANCELLED"
    db.commit()
    set_db_tenant_context(db, tenant_id)
    db.refresh(appointment)
    appointment.emr_encounter_id = None
    appointment.emr_encounter_status = None
    return appointment


def complete_appointment(
    doctor_id: uuid.UUID,
    appointment_id: uuid.UUID,
    db: Session,
) -> Appointment:
    """
    Complete an appointment:
    - Verify doctor ownership and status == BOOKED
    - Transition to COMPLETED
    """
    appointment = (
        db.query(Appointment)
        .filter(Appointment.id == appointment_id)
        .first()
    )
    if not appointment or appointment.doctor_id != doctor_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment not found",
        )

    if appointment.status == "COMPLETED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Appointment already completed",
        )
    if appointment.status == "CANCELLED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cancelled appointments cannot be completed",
        )
    if appointment.status != "BOOKED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED appointments can be completed",
        )

    tenant_id = appointment.tenant_id
    appointment.status = "COMPLETED"
    db.commit()
    set_db_tenant_context(db, tenant_id)
    db.refresh(appointment)
    _attach_emr_encounter_summary(db, [appointment])
    return appointment


def reschedule_appointment(
    doctor_id: uuid.UUID,
    appointment_id: uuid.UUID,
    payload: AppointmentRescheduleRequest,
    db: Session,
    now: Optional[datetime] = None,
) -> Appointment:
    """
    Reschedule an existing appointment:
    - Verify doctor ownership and status == BOOKED
    - Validate new slot is not in the past, availability, and exclusion absence
    - Verify new slot is not occupied by another BOOKED appointment for target doctor
    - Update date, start_time, end_time while status remains BOOKED
    """
    appointment = (
        db.query(Appointment)
        .filter(Appointment.id == appointment_id)
        .first()
    )
    if not appointment or appointment.doctor_id != doctor_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment not found",
        )

    if appointment.status != "BOOKED":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only BOOKED appointments can be rescheduled",
        )

    target_staff_id = payload.staff_id if payload.staff_id is not None else appointment.staff_id
    if payload.staff_id is not None and payload.staff_id != appointment.staff_id:
        staff = (
            db.query(StaffMember)
            .filter(
                StaffMember.id == payload.staff_id,
                StaffMember.doctor_id == doctor_id,
            )
            .first()
        )
        if not staff or staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected staff doctor is not available",
            )
        if not is_doctor_role(staff.role):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Selected staff member is not a clinical practitioner",
            )

    lock_doctor_for_scheduling(db, doctor_id)

    _validate_slot_against_schedule(
        doctor_id=doctor_id,
        slot_date=payload.date,
        start_time=payload.start_time,
        end_time=payload.end_time,
        db=db,
        is_reschedule=True,
        staff_id=target_staff_id,
        now=now,
    )

    conflict = (
        db.query(Appointment)
        .filter(
            Appointment.doctor_id == doctor_id,
            Appointment.staff_id == target_staff_id,
            Appointment.date == payload.date,
            Appointment.status != "CANCELLED",
            Appointment.start_time < payload.end_time,
            Appointment.end_time > payload.start_time,
            Appointment.id != appointment_id,
        )
        .first()
    )
    if conflict:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Target slot already occupied for this doctor",
        )

    tenant_id = appointment.tenant_id
    appointment.date = payload.date
    appointment.start_time = payload.start_time
    appointment.end_time = payload.end_time
    if payload.staff_id is not None:
        appointment.staff_id = payload.staff_id
    if "reason" in payload.model_fields_set:
        appointment.reason = payload.reason.strip() if payload.reason and payload.reason.strip() else None
    if "notes" in payload.model_fields_set:
        appointment.notes = payload.notes.strip() if payload.notes and payload.notes.strip() else None

    if tenant_id is not None:
        set_db_tenant_context(db, tenant_id)
    linked_draft = (
        db.query(EmrEncounter)
        .filter(
            EmrEncounter.appointment_id == appointment.id,
            EmrEncounter.status == "DRAFT",
        )
        .first()
    )
    if linked_draft is not None:
        linked_draft.visit_date = appointment.date
        linked_draft.attending_staff_id = appointment.staff_id

    try:
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(appointment)
        _attach_emr_encounter_summary(db, [appointment])
        return appointment
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant_id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Target slot already occupied for this doctor",
        )


def get_appointment(
    doctor_id: uuid.UUID,
    appointment_id: uuid.UUID,
    db: Session,
) -> Appointment:
    """
    Retrieve single appointment verifying doctor ownership.
    """
    appointment = AppointmentRepository(db).get_for_doctor(doctor_id, appointment_id)
    if not appointment:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Appointment not found",
        )
    _attach_emr_encounter_summary(db, [appointment])
    return appointment


def list_appointments(
    doctor_id: uuid.UUID,
    status_filter: Optional[str],
    from_date: Optional[date],
    to_date: Optional[date],
    page: int,
    page_size: int,
    db: Session,
    staff_id: Optional[uuid.UUID] = None,
    cursor: Optional[str] = None,
) -> Tuple[List[Appointment], int, Optional[str], bool]:
    """
    Retrieve paginated appointments for doctor with optional status, date, staff, and cursor filters.
    """
    try:
        items, total, next_cursor, has_more = AppointmentRepository(db).list_for_doctor_paginated(
            doctor_id=doctor_id,
            status_filter=status_filter,
            staff_id=staff_id,
            from_date=from_date,
            to_date=to_date,
            page=page,
            page_size=page_size,
            cursor=cursor,
        )
        _attach_emr_encounter_summary(db, items)
        return items, total, next_cursor, has_more
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc) or "Invalid pagination cursor.",
        ) from exc


def list_practitioners(
    doctor_id: uuid.UUID,
    db: Session,
) -> List[dict]:
    """
    List all active staff doctors/practitioners available for appointments in the clinic.
    Clinic Admin accounts are not listed as practitioners.
    """
    staff_members = (
        db.query(StaffMember)
        .filter(
            StaffMember.doctor_id == doctor_id,
            StaffMember.status == "active",
        )
        .order_by(StaffMember.full_name.asc())
        .all()
    )

    practitioners: List[dict] = []
    for s in staff_members:
        if s.is_doctor:
            practitioners.append({
                "id": s.id,
                "name": s.full_name,
                "role": s.role,
                "speciality": s.speciality or s.role,
                "department": s.department,
            })

    return practitioners
