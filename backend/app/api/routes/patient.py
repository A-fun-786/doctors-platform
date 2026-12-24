"""API routes for clinic patient registry, lookup, RBAC-scoped profile updates, and deactivation."""

from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_doctor,
    get_db,
    require_emr_owner,
    require_emr_triage_or_doctor,
)
from app.models.doctor import Doctor
from app.schemas.patient import (
    PatientCreateRequest,
    PatientDetailResponse,
    PatientDirectoryResponse,
    PatientLookupResponse,
    PatientTimelineResponse,
    PatientUpdateRequest,
)
from app.services import patient_service

router = APIRouter(prefix="/patients", tags=["Patients & EMR Registry"])


@router.get("", response_model=PatientDirectoryResponse)
def list_patients_directory(
    q: Optional[str] = Query(None, max_length=150),
    has_open_draft: Optional[bool] = Query(None),
    include_inactive: bool = Query(False),
    chronic_condition: Optional[str] = Query(None, max_length=100),
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    current_doctor: Doctor = Depends(require_emr_owner),
    db: Session = Depends(get_db),
):
    """Clinic admin directory of patients with KPI aggregates and pagination."""
    return patient_service.list_patients_directory(
        db=db,
        current_doctor=current_doctor,
        q=q,
        has_open_draft=has_open_draft,
        include_inactive=include_inactive,
        chronic_condition=chronic_condition,
        page=page,
        page_size=page_size,
    )


# Declared before /{patient_id} so '/patients/lookup' never collides with UUID parsing.
@router.get("/lookup", response_model=PatientLookupResponse)
def lookup_patients(
    phone: Optional[str] = Query(None, max_length=32),
    name: Optional[str] = Query(None, max_length=150),
    limit: int = Query(10, ge=1, le=25),
    current_doctor: Doctor = Depends(require_emr_triage_or_doctor),
    db: Session = Depends(get_db),
):
    """Lightweight active-patient lookup for receptionists/triage and clinic owner."""
    return patient_service.lookup_patients(
        db=db,
        current_doctor=current_doctor,
        phone=phone,
        name=name,
        limit=limit,
    )


@router.post("", response_model=PatientDetailResponse, status_code=status.HTTP_201_CREATED)
def create_patient(
    request: Request,
    payload: PatientCreateRequest,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Register a new clinic patient with atomic PT-XXXX code allocation."""
    return patient_service.create_patient(
        db=db,
        current_doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.get("/{patient_id}/timeline", response_model=PatientTimelineResponse)
def get_patient_timeline(
    patient_id: uuid.UUID,
    request: Request,
    include_voided: bool = Query(False),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Get eager-loaded chronological encounter history for a patient."""
    return patient_service.get_patient_timeline(
        db=db,
        current_doctor=current_doctor,
        patient_id=patient_id,
        include_voided=include_voided,
        page=page,
        page_size=page_size,
        request=request,
    )


@router.get("/{patient_id}", response_model=PatientDetailResponse)
def get_patient_detail(
    patient_id: uuid.UUID,
    request: Request,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Get role-filtered patient profile (chronic/history redacted for triage)."""
    return patient_service.get_patient_detail(
        db=db,
        current_doctor=current_doctor,
        patient_id=patient_id,
        request=request,
    )


@router.patch("/{patient_id}", response_model=PatientDetailResponse)
def update_patient(
    patient_id: uuid.UUID,
    request: Request,
    payload: PatientUpdateRequest,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Update patient fields subject to strict role-based field allowlists."""
    return patient_service.update_patient(
        db=db,
        current_doctor=current_doctor,
        patient_id=patient_id,
        payload=payload,
        request=request,
    )


@router.patch("/{patient_id}/deactivate", response_model=PatientDetailResponse)
def deactivate_patient(
    patient_id: uuid.UUID,
    request: Request,
    current_doctor: Doctor = Depends(require_emr_owner),
    db: Session = Depends(get_db),
):
    """Soft-deactivate a patient (owner only, blocked when active bookings or draft visits exist)."""
    return patient_service.deactivate_patient(
        db=db,
        current_doctor=current_doctor,
        patient_id=patient_id,
        request=request,
    )
