"""Main-domain Owner Portal, Clinic Setup, and Plan/Status endpoints (Phase 2.1)."""
import uuid
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from sqlalchemy.orm import Session

from app.api.deps import require_owner_portal_scope
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.storage import get_storage
from app.core.uploads import validate_and_sanitize_image
from app.models.doctor import Doctor
from app.schemas.tenant import (
    OwnerPortalResponse,
    OwnerOnboardingRequest,
    OwnerOnboardingResponse,
    OwnerServicesFlags,
    OwnerServicesUpdateRequest,
    OwnerStatusUpdateRequest,
    OwnerStatusUpdateResponse,
)
from app.services.owner_portal_service import (
    _require_owner_tenant,
    complete_owner_onboarding,
    get_owner_portal,
    update_owner_clinic_status,
    update_owner_services,
)

router = APIRouter(prefix="/owner", tags=["Owner Portal"])


@router.get("/portal", response_model=OwnerPortalResponse)
def read_owner_portal(
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
) -> OwnerPortalResponse:
    """Return real-time clinic KPIs, onboarding status, profile summary, and enabled services."""
    return get_owner_portal(db=db, doctor=current_doctor)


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
    """Complete Clinic Setup in `/portal` and activate the clinic subdomain workspace."""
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
    """Update or complete Clinic Setup in `/portal`."""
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
    """Toggle enabled clinic services on `/portal`."""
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
    """Suspend, reactivate, or delete the clinic workspace from `/portal`."""
    return update_owner_clinic_status(
        db=db,
        doctor=current_doctor,
        payload=payload,
        request=request,
    )


@router.post("/clinic-logo")
@limiter.limit("15/minute")
def upload_owner_clinic_logo(
    request: Request,
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(require_owner_portal_scope),
    db: Session = Depends(get_db),
):
    """Upload a clinic logo image from `/portal` using an owner_portal-scoped token."""
    tenant = _require_owner_tenant(db, current_doctor)
    if tenant.status == "deleted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deleted clinic workspaces cannot upload a clinic logo.",
        )
    sanitized_bytes, ext, canonical_mime = validate_and_sanitize_image(file)

    storage = get_storage()
    filename = f"clinic_logo_{tenant.id}_{uuid.uuid4().hex[:6]}{ext}"
    storage_path = f"clinic_logos/{filename}"

    storage.save_file(
        sanitized_bytes,
        destination_path=storage_path,
        content_type=canonical_mime,
    )
    file_url = storage.get_url(storage_path)

    return {
        "message": "Clinic logo uploaded.",
        "clinic_logo_url": file_url,
        "storage_path": storage_path,
    }
