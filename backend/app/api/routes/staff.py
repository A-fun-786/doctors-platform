import uuid
from typing import List, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request, Response, status
from limits import parse as parse_rate_limit
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, require_doctor_owner, get_db
from app.core.cache import invalidate_slot_cache, trigger_public_clinic_revalidation
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.security import current_reset_code
from app.models.doctor import Doctor
from app.schemas.staff import (
    StaffMemberCreate,
    StaffMemberUpdate,
    StaffMemberResponse,
    StaffSummaryMetricsResponse,
    StaffResetCodeResponse,
    StaffSuggestUsernameResponse,
)
from app.services.audit_service import record_audit_event
from app.services.staff_service import StaffService, generate_unique_staff_username

router = APIRouter(prefix="/staff", tags=["Staff Management"])
logger = get_logger("staff")


def _serialize_staff_member(staff, is_owner: bool) -> StaffMemberResponse:
    """
    Serialize staff member. If requester is not the clinic owner,
    mask sensitive compensation and personal HR fields (#33).
    """
    data = StaffMemberResponse.model_validate(staff)
    if not is_owner:
        data.base_salary_paise = None
        data.emergency_contact = None
        data.notes = None
    return data


@router.get(
    "/summary",
    response_model=StaffSummaryMetricsResponse,
    summary="Get Staff Management KPI summary metrics",
)
def get_staff_summary(
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    return service.get_summary_metrics(current_doctor.id)


@router.get(
    "/suggest-username",
    response_model=StaffSuggestUsernameResponse,
    summary="Generate an available unique Staff User ID from a full name",
)
def suggest_staff_username(
    full_name: str = Query("", max_length=120, description="Staff member full name"),
    exclude_staff_id: Optional[uuid.UUID] = Query(
        None, description="Optional staff ID to exclude from collision checks (when editing)"
    ),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """Return the next available unique Staff User ID derived from the given name."""
    username = generate_unique_staff_username(
        db,
        full_name,
        doctor_id=current_doctor.id,
        exclude_staff_id=exclude_staff_id,
    )
    return StaffSuggestUsernameResponse(username=username)


@router.get(
    "",
    response_model=List[StaffMemberResponse],
    summary="List all staff members with optional filtering and pagination",
)
def list_staff(
    response: Response,
    department: Optional[str] = Query(None, description="Filter by department"),
    role: Optional[str] = Query(None, description="Filter by role"),
    status: Optional[str] = Query(None, description="Filter by status (active, on_leave, inactive)"),
    search: Optional[str] = Query(None, description="Search by name, email, phone, or role"),
    page: Optional[int] = Query(None, ge=1, description="Optional 1-based page number"),
    page_size: Optional[int] = Query(None, ge=1, le=100, description="Optional page size (max 100)"),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    effective_page = 1 if (page is None and page_size is not None) else page
    effective_page_size = page_size if effective_page is None else (page_size or 20)
    items, total = service.list_staff_with_total(
        doctor_id=current_doctor.id,
        department=department,
        role=role,
        status=status,
        search=search,
        page=effective_page,
        page_size=effective_page_size,
    )
    response.headers["X-Total-Count"] = str(total)
    is_owner = not getattr(current_doctor, "_is_staff", False)
    return [_serialize_staff_member(item, is_owner=is_owner) for item in items]


@router.post(
    "",
    response_model=StaffMemberResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Add a new staff member or doctor to the clinic",
)
def create_staff(
    payload: StaffMemberCreate,
    background_tasks: BackgroundTasks,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    created = service.create_staff(current_doctor.id, payload)
    invalidate_slot_cache(current_doctor.id)
    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)
    return created


@router.get(
    "/{staff_id}/reset-code",
    response_model=StaffResetCodeResponse,
    summary="Get one-time password setup / reset code for a staff member",
)
def get_staff_reset_code(
    request: Request,
    staff_id: uuid.UUID,
    response: Response,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """Generate the active 6-digit password reset code for an eligible staff member."""
    service = StaffService(db)
    staff = service.get_staff_by_id(current_doctor.id, staff_id)
    if not staff:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    if not staff.can_login:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Portal login is not enabled for this staff member.",
        )
    if staff.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Reset code is only available for active staff accounts.",
        )
    if not staff.username:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Staff member does not have a User ID configured.",
        )

    settings = get_settings()
    # Clinic owner issuing a fresh code clears any prior per-User-ID brute-force lockouts
    fail_limit_item = parse_rate_limit(settings.STAFF_RESET_MAX_FAILS)
    limiter._limiter.clear(fail_limit_item, f"staff-reset-fail:{staff.username.lower()}")
    login_fail_item = parse_rate_limit(settings.STAFF_LOGIN_MAX_FAILS)
    limiter._limiter.clear(login_fail_item, f"staff-login-fail:{staff.username.lower()}")
    code, expires_at = current_reset_code(staff)
    if current_doctor.tenant is not None:
        record_audit_event(
            db,
            tenant_id=current_doctor.tenant.id,
            actor_type="doctor",
            actor_id=current_doctor.id,
            action="staff_reset_code_issued",
            request=request,
            metadata={"staff_id": str(staff.id), "username": staff.username},
            commit=True,
        )
    response.headers["Cache-Control"] = "no-store"
    logger.info(
        "staff_reset_code_generated",
        staff_id=str(staff.id),
        doctor_id=str(current_doctor.id),
        success=True,
    )
    return StaffResetCodeResponse(
        code=code,
        expires_at=expires_at,
        step_seconds=settings.STAFF_RESET_CODE_STEP_SECONDS,
    )


@router.get(
    "/{staff_id}",
    response_model=StaffMemberResponse,
    summary="Get single staff member details",
)
def get_staff_member(
    staff_id: uuid.UUID,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    staff = service.get_staff_by_id(current_doctor.id, staff_id)
    if not staff:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    is_owner = not getattr(current_doctor, "_is_staff", False)
    return _serialize_staff_member(staff, is_owner=is_owner)


@router.put(
    "/{staff_id}",
    response_model=StaffMemberResponse,
    summary="Update staff member profile",
)
def update_staff_member(
    staff_id: uuid.UUID,
    payload: StaffMemberUpdate,
    background_tasks: BackgroundTasks,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    updated = service.update_staff(current_doctor.id, staff_id, payload)
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    invalidate_slot_cache(current_doctor.id)
    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)
    return updated


@router.delete(
    "/{staff_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete staff member",
)
def delete_staff_member(
    staff_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    deleted = service.delete_staff(current_doctor.id, staff_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    invalidate_slot_cache(current_doctor.id)
    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)
    return None
