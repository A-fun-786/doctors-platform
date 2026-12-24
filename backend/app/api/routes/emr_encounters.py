"""FastAPI routes for EMR encounters, walk-in queue, vitals, clinical notes, lock, amend, and void."""

from datetime import date
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import (
    require_emr_attachment_uploader,
    require_emr_doctor,
    require_emr_owner,
    require_emr_triage_or_doctor,
)
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.schemas.emr_encounters import (
    EncounterAmendRequest,
    EncounterCreateRequest,
    EncounterDetailResponse,
    EncounterNotesUpdateRequest,
    EncounterVoidRequest,
    VitalsResponse,
    VitalsUpsertRequest,
    WalkInListResponse,
)
from app.services import emr_encounters_service

settings = get_settings()

router = APIRouter(prefix="/emr", tags=["EMR Encounters"])


@router.get(
    "/walk-ins",
    response_model=WalkInListResponse,
    summary="List Walk-in Encounters for Clinic Date",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def list_walk_ins(
    request: Request,
    visit_date: Optional[date] = Query(None, alias="date"),
    include_voided: bool = Query(False),
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.list_walk_ins(
        db=db,
        current_doctor=current_doctor,
        visit_date=visit_date,
        include_voided=include_voided,
    )


@router.post(
    "/encounters",
    response_model=EncounterDetailResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create or Fetch Draft EMR Encounter",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def create_or_get_encounter(
    request: Request,
    response: Response,
    payload: EncounterCreateRequest,
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
    db: Session = Depends(get_db),
):
    encounter, created = emr_encounters_service.create_or_get_encounter(
        db=db,
        current_doctor=current_doctor,
        payload=payload,
        request=request,
    )
    response.status_code = status.HTTP_201_CREATED if created else status.HTTP_200_OK
    return encounter


@router.get(
    "/encounters/{encounter_id}",
    response_model=EncounterDetailResponse,
    summary="Get Role-Projected EMR Encounter Details",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def get_encounter(
    request: Request,
    encounter_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.get_encounter_for_actor(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        request=request,
    )


@router.put(
    "/encounters/{encounter_id}/vitals",
    response_model=VitalsResponse,
    summary="Create or Update Encounter Vitals",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def upsert_encounter_vitals(
    request: Request,
    encounter_id: uuid.UUID,
    payload: VitalsUpsertRequest,
    current_doctor: Doctor = Depends(require_emr_triage_or_doctor),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.upsert_vitals(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        payload=payload,
    )


@router.patch(
    "/encounters/{encounter_id}/notes",
    response_model=EncounterDetailResponse,
    summary="Autosave or Update Clinical Notes (Optimistically Locked)",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def update_encounter_notes(
    request: Request,
    encounter_id: uuid.UUID,
    payload: EncounterNotesUpdateRequest,
    current_doctor: Doctor = Depends(require_emr_doctor),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.update_notes(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        payload=payload,
    )


@router.post(
    "/encounters/{encounter_id}/lock",
    response_model=EncounterDetailResponse,
    summary="Complete & Lock EMR Encounter",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def lock_encounter(
    request: Request,
    encounter_id: uuid.UUID,
    current_doctor: Doctor = Depends(require_emr_doctor),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.lock_encounter(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        request=request,
    )


@router.post(
    "/encounters/{encounter_id}/amend",
    response_model=EncounterDetailResponse,
    summary="Amend Locked/Amended EMR Encounter (Clinic Admin Only)",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def amend_encounter(
    request: Request,
    encounter_id: uuid.UUID,
    payload: EncounterAmendRequest,
    current_doctor: Doctor = Depends(require_emr_owner),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.amend_encounter(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        payload=payload,
        request=request,
    )


@router.post(
    "/encounters/{encounter_id}/void",
    response_model=EncounterDetailResponse,
    summary="Soft-Void EMR Encounter (Clinic Admin Only)",
)
@limiter.limit(settings.RATE_LIMIT_GLOBAL)
def void_encounter(
    request: Request,
    encounter_id: uuid.UUID,
    payload: EncounterVoidRequest,
    current_doctor: Doctor = Depends(require_emr_owner),
    db: Session = Depends(get_db),
):
    return emr_encounters_service.void_encounter(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        payload=payload,
        request=request,
    )
