import uuid
from datetime import date
from typing import List, Optional, Union
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_doctor,
    require_doctor_owner,
    require_tenant_scope,
    get_active_tenant_by_slug,
)
from app.core.config import get_settings
from app.core.database import get_db, set_db_tenant_context
from app.core.host_context import build_host_context
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.schemas.schedule import (
    ScheduleCreateRequest,
    ScheduleBulkCreateRequest,
    ScheduleResponse,
    ScheduleListResponse,
    AvailableSlotResponse,
    DoctorWorkingHoursUpdate,
    DoctorWorkingHoursResponse,
    resolve_doctor_working_hours,
)
from app.services import schedule_service
from app.core.cache import (
    get_cached_slots,
    get_cached_tenant_slug,
    get_slot_cache_version,
    invalidate_slot_cache,
    set_cached_slots,
    set_cached_tenant_slug,
)
from app.core.logging import get_logger

settings = get_settings()
logger = get_logger("schedule")

router = APIRouter(tags=["schedule"])



@router.post(
    "/doctor/schedule",
    response_model=Union[ScheduleResponse, List[ScheduleResponse]],
    status_code=status.HTTP_201_CREATED,
    summary="Create Doctor Schedule Entry / Entries",
    dependencies=[Depends(require_tenant_scope)],
)
@limiter.limit(settings.RATE_LIMIT_SCHEDULE)
def create_schedule(
    request: Request,
    payload: Union[ScheduleCreateRequest, List[ScheduleCreateRequest], ScheduleBulkCreateRequest],
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """
    Create single or bulk schedule entries for the authenticated doctor.
    Enforces time order and rejects overlapping AVAILABLE windows.
    """
    if isinstance(payload, ScheduleBulkCreateRequest):
        created = schedule_service.create_schedule_entries(
            doctor_id=current_doctor.id,
            entries=payload.entries,
            db=db,
        )
        invalidate_slot_cache(current_doctor.id)
        return [ScheduleResponse.model_validate(item) for item in created]
    elif isinstance(payload, list):
        created = schedule_service.create_schedule_entries(
            doctor_id=current_doctor.id,
            entries=payload,
            db=db,
        )
        invalidate_slot_cache(current_doctor.id)
        return [ScheduleResponse.model_validate(item) for item in created]
    else:
        created = schedule_service.create_schedule_entries(
            doctor_id=current_doctor.id,
            entries=[payload],
            db=db,
        )
        invalidate_slot_cache(current_doctor.id)
        return ScheduleResponse.model_validate(created[0])


@router.get(
    "/doctor/schedule",
    response_model=ScheduleListResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Doctor Schedule",
    dependencies=[Depends(require_tenant_scope)],
)
def get_doctor_schedule(
    from_date: Optional[date] = Query(None, alias="from"),
    to_date: Optional[date] = Query(None, alias="to"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Retrieve paginated schedule entries for the authenticated doctor.
    Supports filtering by date range (from / to).
    """
    items, total = schedule_service.get_schedule(
        doctor_id=current_doctor.id,
        from_date=from_date,
        to_date=to_date,
        page=page,
        page_size=page_size,
        db=db,
    )
    return ScheduleListResponse(
        items=[ScheduleResponse.model_validate(item) for item in items],
        page=page,
        page_size=page_size,
        total=total,
    )


@router.delete(
    "/doctor/schedule/{schedule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete Doctor Schedule Entry",
    dependencies=[Depends(require_tenant_scope)],
)
def delete_doctor_schedule(
    schedule_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """
    Delete a specific schedule entry by ID for the authenticated doctor.
    """
    schedule_service.delete_schedule_entry(
        doctor_id=current_doctor.id,
        schedule_id=schedule_id,
        db=db,
    )
    invalidate_slot_cache(current_doctor.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/doctor/available-slots",
    response_model=List[AvailableSlotResponse],
    status_code=status.HTTP_200_OK,
    summary="Get Available Slots for Authenticated Doctor",
    dependencies=[Depends(require_tenant_scope)],
)
def get_doctor_available_slots(
    date: date = Query(..., description="Query date for available slots"),
    staff_id: Optional[str] = Query(None, description="Query slots for specific practitioner (UUID)"),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """
    Generate available 30-minute booking slots for the authenticated doctor practice or specific practitioner.
    """
    clean_staff_id = staff_id.strip() if staff_id and staff_id.strip() else None
    slots = schedule_service.generate_available_slots(
        doctor_id=current_doctor.id,
        query_date=date,
        db=db,
        staff_id=clean_staff_id,
    )
    return [AvailableSlotResponse(**slot) for slot in slots]


@router.get(
    "/public/tenants/{slug}/available-slots",
    response_model=List[AvailableSlotResponse],
    status_code=status.HTTP_200_OK,
    summary="Public Available Slots for Doctor Practice",
)
@limiter.limit(settings.RATE_LIMIT_SCHEDULE)
def get_public_available_slots(
    request: Request,
    slug: str,
    date: date = Query(..., description="Query date for available slots"),
    staff_id: Optional[str] = Query(None, description="Query slots for specific practitioner (UUID)"),
    db: Session = Depends(get_db),
):
    """
    Public, rate-limited endpoint returning available 30-minute slots for a tenant practice or specific doctor.
    Validates staff_id UUID syntax before touching caches or DB, resolves tenant via slug cache,
    and caches valid 200 slot lists (both clinic-wide and per-practitioner) using O(1) versioned keys.
    """
    clean_staff_id = staff_id.strip() if staff_id and staff_id.strip() else None
    parsed_staff_uuid: Optional[uuid.UUID] = None
    if clean_staff_id is not None:
        try:
            parsed_staff_uuid = uuid.UUID(clean_staff_id)
        except (ValueError, AttributeError) as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid practitioner staff ID format: '{clean_staff_id}'. Expected a valid UUID.",
            ) from exc

    host_ctx = build_host_context(request, db, require_proxy_when_configured=False)
    norm_slug = (slug or "").strip().lower()
    if host_ctx.is_proxied and (not host_ctx.is_subdomain or host_ctx.slug != norm_slug):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Requested clinic slug does not match tenant subdomain host.",
        )

    tenant_id_for_rls: Optional[uuid.UUID] = None
    slug_entry = get_cached_tenant_slug(slug)
    if slug_entry is not None:
        if not slug_entry.get("is_active", True):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Doctor practice with link '{slug}' was not found.",
            )
        doctor_id = uuid.UUID(slug_entry["doctor_id"])
    else:
        tenant = get_active_tenant_by_slug(slug, db, request)
        doctor_id = tenant.doctor.id
        tenant_id_for_rls = tenant.id
        set_cached_tenant_slug(tenant.slug, doctor_id=doctor_id, is_active=True)

    cached_slots = get_cached_slots(doctor_id, date, staff_id=parsed_staff_uuid)
    if cached_slots is not None:
        return [AvailableSlotResponse(**slot) for slot in cached_slots]

    if tenant_id_for_rls is None and db.get_bind().dialect.name == "postgresql":
        tenant_id_for_rls = db.query(Tenant.id).filter(Tenant.doctor_id == doctor_id).scalar()
    if tenant_id_for_rls is not None:
        set_db_tenant_context(db, tenant_id_for_rls)

    expected_version = get_slot_cache_version(doctor_id)
    slots = schedule_service.generate_available_slots(
        doctor_id=doctor_id,
        query_date=date,
        db=db,
        staff_id=parsed_staff_uuid,
    )
    set_cached_slots(
        doctor_id,
        date,
        slots,
        staff_id=parsed_staff_uuid,
        expected_version=expected_version,
    )
    return [AvailableSlotResponse(**slot) for slot in slots]


@router.get(
    "/doctor/working-hours",
    response_model=DoctorWorkingHoursResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Doctor Working Hours & Shifts",
    dependencies=[Depends(require_tenant_scope)],
)
def get_doctor_working_hours(
    current_doctor: Doctor = Depends(get_current_doctor),
):
    """
    Returns the authenticated doctor's configured recurring shift hours.
    Falls back to system default shifts if unconfigured.
    """
    return DoctorWorkingHoursResponse.model_validate(
        resolve_doctor_working_hours(current_doctor.working_hours)
    )


@router.put(
    "/doctor/working-hours",
    response_model=DoctorWorkingHoursResponse,
    status_code=status.HTTP_200_OK,
    summary="Update Doctor Working Hours & Shifts",
    dependencies=[Depends(require_tenant_scope)],
)
@limiter.limit("30/minute")
def update_doctor_working_hours(
    request: Request,
    payload: DoctorWorkingHoursUpdate,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """
    Update recurring shift schedule and closed days for the authenticated doctor.
    Enforces time constraints, 30m intervals, shift count limit (<= 4), and invalidates slot cache.
    """
    schedule_service.lock_doctor_for_scheduling(db, current_doctor.id)
    working_hours_dict = payload.model_dump()
    current_doctor.working_hours = working_hours_dict
    db.add(current_doctor)
    db.commit()
    db.refresh(current_doctor)

    # Invalidate cached slot responses for this doctor
    invalidate_slot_cache(current_doctor.id)

    # Structured telemetry logging
    logger.info(
        "doctor.working_hours_updated",
        doctor_id=str(current_doctor.id),
        shifts_count=len(payload.shifts),
        enabled_shifts_count=sum(1 for s in payload.shifts if s.enabled),
        closed_days=payload.closed_days,
    )

    return DoctorWorkingHoursResponse.model_validate(current_doctor.working_hours)

