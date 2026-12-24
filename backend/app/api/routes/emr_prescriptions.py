"""FastAPI routes for EMR prescriptions, repeat last Rx, and medicine autocomplete."""

import uuid

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.orm import Session

from app.api.deps import require_emr_doctor
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.schemas.emr_prescriptions import (
    LastPrescriptionResponse,
    MedicineAutocompleteResponse,
    PrescriptionResponse,
    PrescriptionUpsertRequest,
)
from app.services import emr_prescriptions_service

settings = get_settings()

router = APIRouter(prefix="/emr", tags=["EMR Prescriptions"])


@router.put(
    "/encounters/{encounter_id}/prescription",
    response_model=PrescriptionResponse,
    summary="Create or Replace Draft EMR Prescription",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def upsert_encounter_prescription(
    request: Request,
    encounter_id: uuid.UUID,
    payload: PrescriptionUpsertRequest,
    current_doctor: Doctor = Depends(require_emr_doctor),
    db: Session = Depends(get_db),
):
    return emr_prescriptions_service.upsert_prescription(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        payload=payload,
    )


@router.get(
    "/patients/{patient_id}/last-prescription",
    response_model=LastPrescriptionResponse,
    summary="Get Patient's Most Recent Locked/Amended Prescription",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def get_patient_last_prescription(
    request: Request,
    patient_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_emr_doctor),
    db: Session = Depends(get_db),
):
    return emr_prescriptions_service.get_last_prescription_for_patient(
        db=db,
        current_doctor=current_doctor,
        patient_id=patient_id,
    )


@router.get(
    "/medicines/autocomplete",
    response_model=MedicineAutocompleteResponse,
    summary="Autocomplete Medicines from Clinic Inventory and Global Catalogue",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def autocomplete_medicines(
    request: Request,
    q: str = Query("", max_length=120),
    limit: int = Query(15, ge=1, le=30),
    current_doctor: Doctor = Depends(require_emr_doctor),
    db: Session = Depends(get_db),
):
    return emr_prescriptions_service.autocomplete_medicines(
        db=db,
        current_doctor=current_doctor,
        q=q,
        limit=limit,
    )
