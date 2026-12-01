import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, require_doctor_owner, get_db
from app.models.doctor import Doctor
from app.schemas.staff import (
    StaffMemberCreate,
    StaffMemberUpdate,
    StaffMemberResponse,
    StaffSummaryMetricsResponse,
    StaffUsernameSuggestionResponse,
    StaffPasswordResetRequest,
)
from app.services.staff_service import StaffService

router = APIRouter(prefix="/staff", tags=["Staff Management"])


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
    response_model=StaffUsernameSuggestionResponse,
    summary="Suggest the next available collision-free staff User ID",
)
def suggest_staff_username(
    full_name: str = Query(..., min_length=1, max_length=120, description="Staff full name"),
    phone: str = Query("", max_length=30, description="Staff phone number"),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    username = service.suggest_username(current_doctor.id, full_name=full_name, phone=phone)
    return StaffUsernameSuggestionResponse(username=username)


@router.get(
    "",
    response_model=List[StaffMemberResponse],
    summary="List all staff members with optional filtering",
)
def list_staff(
    department: Optional[str] = Query(None, description="Filter by department"),
    role: Optional[str] = Query(None, description="Filter by role"),
    status: Optional[str] = Query(None, description="Filter by status (active, on_leave, inactive)"),
    search: Optional[str] = Query(None, description="Search by name, email, phone, or role"),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    items = service.list_staff(
        doctor_id=current_doctor.id,
        department=department,
        role=role,
        status=status,
        search=search,
    )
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
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    return service.create_staff(current_doctor.id, payload)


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
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    updated = service.update_staff(current_doctor.id, staff_id, payload)
    if not updated:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    return updated


@router.post(
    "/{staff_id}/reset-password",
    response_model=StaffMemberResponse,
    summary="Admin reset of staff member portal password",
)
def reset_staff_password(
    staff_id: uuid.UUID,
    payload: StaffPasswordResetRequest,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    return service.reset_staff_password(current_doctor.id, staff_id, payload.new_password)


@router.delete(
    "/{staff_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete staff member",
)
def delete_staff_member(
    staff_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    service = StaffService(db)
    deleted = service.delete_staff(current_doctor.id, staff_id)
    if not deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Staff member not found")
    return None
