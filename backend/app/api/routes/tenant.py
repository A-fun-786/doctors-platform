"""Owner-only tenant slug availability, slug rename, and security audit log routes (Phase 2.1 & Phase 3)."""
from datetime import date
from typing import Optional
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.api.deps import require_doctor_owner, require_tenant_scope
from app.core.config import get_settings
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.doctor import Doctor
from app.schemas.tenant import (
    AuditEventResponse,
    PaginatedAuditEventsResponse,
    SlugAvailabilityResponse,
    SlugRenameRequest,
    SlugRenameResponse,
)
from app.services.audit_service import list_audit_events
from app.services.tenant_service import check_slug_availability_for_owner, rename_tenant_slug

router = APIRouter(prefix="/tenant", tags=["Tenant Lifecycle & Audit"])
settings = get_settings()


@router.get(
    "/slug-availability",
    response_model=SlugAvailabilityResponse,
    summary="Check Subdomain Slug Availability & Pre-Confirm Rename Impact",
)
@limiter.limit("30/minute")
def get_slug_availability(
    request: Request,
    slug: str = Query(..., min_length=1, max_length=64),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> SlugAvailabilityResponse:
    """
    Owner-only slug availability check accessible from both `owner_portal` (`/insights` Clinic Setup)
    and `tenant` (`SettingsTab` Clinic Address rename) scopes.
    """
    return check_slug_availability_for_owner(db=db, doctor=current_doctor, raw_slug=slug)


@router.patch(
    "/slug",
    response_model=SlugRenameResponse,
    dependencies=[Depends(require_tenant_scope)],
    summary="Rename Clinic Subdomain Slug",
)
@limiter.limit("5/hour")
def patch_tenant_slug(
    request: Request,
    payload: SlugRenameRequest,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> SlugRenameResponse:
    """Atomically rename clinic subdomain slug, rewrite staff User IDs, and establish 90-day 301 redirect."""
    return rename_tenant_slug(
        db=db,
        doctor=current_doctor,
        raw_new_slug=payload.slug,
        request=request,
    )


@router.get(
    "/audit-events",
    response_model=PaginatedAuditEventsResponse,
    dependencies=[Depends(require_tenant_scope)],
    summary="List Per-Tenant Security & Lifecycle Audit Events",
)
def get_tenant_audit_events(
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=100),
    from_date: Optional[date] = Query(None),
    to_date: Optional[date] = Query(None),
    actor_type: Optional[str] = Query(None),
    actor_id: Optional[uuid.UUID] = Query(None),
    action: Optional[str] = Query(None),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> PaginatedAuditEventsResponse:
    """Owner-only paginated and filterable per-tenant audit log viewer (FR-16)."""
    tenant = current_doctor.tenant
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )

    items, total = list_audit_events(
        db=db,
        tenant_id=tenant.id,
        page=page,
        page_size=page_size,
        from_date=from_date,
        to_date=to_date,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
    )
    return PaginatedAuditEventsResponse(
        items=[AuditEventResponse.model_validate(item) for item in items],
        total=total,
        page=page,
        page_size=page_size,
    )
