import uuid
from datetime import date
from typing import Optional, List
from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, is_staff_doctor
from app.core.cache import invalidate_slot_cache
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.schemas.appointment import (
    AppointmentCreateRequest,
    AppointmentRescheduleRequest,
    AppointmentResponse,
    AppointmentListResponse,
    PractitionerResponse,
)
from app.services import appointment_service

settings = get_settings()

router = APIRouter(tags=["appointment"])

_APPOINTMENT_STATUS_FILTERS = frozenset({"BOOKED", "COMPLETED", "CANCELLED"})


@router.post(
    "/doctor/appointments",
    response_model=AppointmentResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create Doctor Appointment",
)
@limiter.limit(settings.RATE_LIMIT_APPOINTMENT)
def create_appointment(
    request: Request,
    payload: AppointmentCreateRequest,
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Create a new appointment for the authenticated doctor.
    Verifies slot falls within AVAILABLE schedule and does not overlap exclusions or existing bookings.
    Supports optional Idempotency-Key header to prevent duplicate booking on network retries.
    """
    # Staff Doctor restriction: cannot book appointments
    if is_staff_doctor(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff doctors are not permitted to book appointments. Please contact clinic reception.",
        )

    response_data, replayed = appointment_service.create_appointment_with_idempotency(
        doctor_id=current_doctor.id,
        payload=payload,
        db=db,
        idempotency_key=idempotency_key,
        endpoint="POST:/doctor/appointments",
    )
    if not replayed:
        invalidate_slot_cache(current_doctor.id)
    return response_data


@router.get(
    "/doctor/practitioners",
    response_model=List[PractitionerResponse],
    status_code=status.HTTP_200_OK,
    summary="List Clinic Practitioners (Doctors & Clinical Specialists)",
)
def list_practitioners(
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    List all active staff doctors/practitioners for the clinic.
    Used by booking modals to select which doctor the appointment is booked under.
    """
    practitioners = appointment_service.list_practitioners(
        doctor_id=current_doctor.id,
        db=db,
    )
    return [PractitionerResponse(**p) for p in practitioners]


@router.get(
    "/doctor/appointments",
    response_model=AppointmentListResponse,
    status_code=status.HTTP_200_OK,
    summary="List Doctor Appointments",
)
def list_appointments(
    request: Request,
    status: Optional[str] = Query(None, description="Filter by status (BOOKED, COMPLETED, CANCELLED)"),
    staff_id: Optional[uuid.UUID] = Query(None, description="Filter by staff doctor UUID"),
    from_date: Optional[date] = Query(None, alias="from", description="Filter from date"),
    to_date: Optional[date] = Query(None, alias="to", description="Filter to date"),
    page: int = Query(1, ge=1, description="Page number"),
    page_size: int = Query(20, ge=1, le=100, description="Page size"),
    cursor: Optional[str] = Query(None, description="Opaque keyset pagination cursor"),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    List appointments for the authenticated doctor with pagination and optional filters.
    """
    if from_date is not None and to_date is not None and from_date > to_date:
        raise HTTPException(
            status_code=400,
            detail="from date cannot be after to date.",
        )

    # Normalize and validate the status filter so typos or casing never silently
    # return an empty list (and zeroed dashboard KPI totals).
    status = (status or "").strip().upper() or None
    if status is not None and status not in _APPOINTMENT_STATUS_FILTERS:
        raise HTTPException(
            status_code=400,
            detail="Invalid status filter. Use BOOKED, COMPLETED, or CANCELLED.",
        )

    # Staff Doctor restriction: can only view their own bookings
    if is_staff_doctor(current_doctor):
        staff_id = current_doctor._current_staff.id

    items, total, next_cursor, has_more = appointment_service.list_appointments(
        doctor_id=current_doctor.id,
        status_filter=status,
        staff_id=staff_id,
        from_date=from_date,
        to_date=to_date,
        page=page,
        page_size=page_size,
        cursor=cursor,
        db=db,
    )
    return AppointmentListResponse(
        items=[AppointmentResponse.model_validate(item) for item in items],
        page=page,
        page_size=page_size,
        total=total,
        next_cursor=next_cursor,
        has_more=has_more,
    )


@router.get(
    "/doctor/appointments/{id}",
    response_model=AppointmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Single Doctor Appointment",
)
def get_appointment(
    id: uuid.UUID,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Retrieve single appointment for the authenticated doctor.
    """
    appointment = appointment_service.get_appointment(
        doctor_id=current_doctor.id,
        appointment_id=id,
        db=db,
    )

    # Staff Doctor restriction: can only access their own appointments
    if is_staff_doctor(current_doctor) and appointment.staff_id != current_doctor._current_staff.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted: You can only view your own appointments.",
        )

    return AppointmentResponse.model_validate(appointment)


@router.post(
    "/doctor/appointments/{id}/cancel",
    response_model=AppointmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Cancel Doctor Appointment",
)
@limiter.limit(settings.RATE_LIMIT_APPOINTMENT)
def cancel_appointment(
    request: Request,
    id: uuid.UUID,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Cancel an existing BOOKED appointment.
    """
    # Staff Doctor restriction: cannot cancel appointments
    if is_staff_doctor(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff doctors are not permitted to cancel appointments. Please contact clinic reception.",
        )

    is_staff = bool(getattr(current_doctor, "_is_staff", False))
    current_staff = getattr(current_doctor, "_current_staff", None) if is_staff else None
    actor_type = "staff" if current_staff is not None else "doctor"
    actor_id = current_staff.id if current_staff is not None else current_doctor.id

    appointment = appointment_service.cancel_appointment(
        doctor_id=current_doctor.id,
        appointment_id=id,
        db=db,
        actor_type=actor_type,
        actor_id=actor_id,
        request=request,
    )
    invalidate_slot_cache(current_doctor.id)
    return AppointmentResponse.model_validate(appointment)


@router.post(
    "/doctor/appointments/{id}/complete",
    response_model=AppointmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Complete Doctor Appointment",
)
@limiter.limit(settings.RATE_LIMIT_APPOINTMENT)
def complete_appointment(
    request: Request,
    id: uuid.UUID,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Complete an existing BOOKED appointment.
    """
    # Enforce practitioner RBAC:
    # 1. Clinic Admin (owner account) cannot complete clinical appointments
    if not getattr(current_doctor, "_is_staff", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Clinic administrators are not permitted to complete appointments. Only the assigned doctor can mark an appointment completed.",
        )
    # 2. Staff members who are NOT doctors (receptionists, nurses, etc.) cannot complete appointments
    if not is_staff_doctor(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Non-doctor staff members are not permitted to complete appointments.",
        )
    # 3. Staff doctors can only complete their own appointments
    appt = appointment_service.get_appointment(
        doctor_id=current_doctor.id,
        appointment_id=id,
        db=db,
    )
    if appt.staff_id != current_doctor._current_staff.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted: You can only complete your own appointments.",
        )

    appointment = appointment_service.complete_appointment(
        doctor_id=current_doctor.id,
        appointment_id=id,
        db=db,
    )
    return AppointmentResponse.model_validate(appointment)


@router.patch(
    "/doctor/appointments/{id}",
    response_model=AppointmentResponse,
    status_code=status.HTTP_200_OK,
    summary="Reschedule Doctor Appointment",
)
@limiter.limit(settings.RATE_LIMIT_APPOINTMENT)
def reschedule_appointment(
    request: Request,
    id: uuid.UUID,
    payload: AppointmentRescheduleRequest,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Reschedule an existing BOOKED appointment to a new date and time slot.
    """
    # Staff Doctor restriction: cannot reschedule or modify appointments
    if is_staff_doctor(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Staff doctors are not permitted to modify or reschedule appointments. Please contact clinic reception.",
        )

    appointment = appointment_service.reschedule_appointment(
        doctor_id=current_doctor.id,
        appointment_id=id,
        payload=payload,
        db=db,
    )
    invalidate_slot_cache(current_doctor.id)
    return AppointmentResponse.model_validate(appointment)
