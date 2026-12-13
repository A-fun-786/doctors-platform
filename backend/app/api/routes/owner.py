"""Main-domain Owner Insights Portal, Clinic Setup, and Plan/Status endpoints (Phase 2.1)."""
from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.orm import Session

from app.api.deps import require_owner_portal_scope
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.schemas.tenant import (
    OwnerInsightsResponse,
    OwnerOnboardingRequest,
    OwnerOnboardingResponse,
    OwnerServicesFlags,
    OwnerServicesUpdateRequest,
    OwnerStatusUpdateRequest,
    OwnerStatusUpdateResponse,
)
from app.services.owner_insights_service import (
    complete_owner_onboarding,
    get_owner_insights,
    update_owner_clinic_status,
    update_owner_services,
)

router = APIRouter(prefix="/owner", tags=["Owner Insights Portal"])


@router.get("/insights", response_model=OwnerInsightsResponse)
def read_owner_insights(
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerInsightsResponse:
    """Return real-time clinic KPIs, onboarding status, profile summary, and enabled services."""
    return get_owner_insights(db=db, doctor=current_doctor)


@router.post(
    "/onboarding",
    response_model=OwnerOnboardingResponse,
    status_code=status.HTTP_200_OK,
)
@limiter.limit("15/minute")
def submit_owner_onboarding_post(
    request: Request,
    payload: OwnerOnboardingRequest,
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerOnboardingResponse:
    """Complete Clinic Setup in `/insights` and activate the clinic subdomain workspace."""
    return complete_owner_onboarding(
        db=db,
        doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.patch(
    "/onboarding",
    response_model=OwnerOnboardingResponse,
    status_code=status.HTTP_200_OK,
)
@limiter.limit("15/minute")
def submit_owner_onboarding_patch(
    request: Request,
    payload: OwnerOnboardingRequest,
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerOnboardingResponse:
    """Update or complete Clinic Setup in `/insights`."""
    return complete_owner_onboarding(
        db=db,
        doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.patch("/services", response_model=OwnerServicesFlags)
def patch_owner_services(
    request: Request,
    payload: OwnerServicesUpdateRequest,
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerServicesFlags:
    """Toggle enabled clinic services on `/insights`."""
    return update_owner_services(
        db=db,
        doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.post("/status", response_model=OwnerStatusUpdateResponse)
@limiter.limit("10/minute")
def post_owner_status(
    request: Request,
    payload: OwnerStatusUpdateRequest,
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerStatusUpdateResponse:
    """Suspend, reactivate, or delete the clinic workspace from `/insights`."""
    return update_owner_clinic_status(
        db=db,
        doctor=current_doctor,
        payload=payload,
        request=request,
    )
