"""Internal Edge-resolver and scheduled maintenance endpoints (Phase 0.3)."""
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import get_db, set_db_tenant_context
from app.core.host_context import resolve_tenant_for_hostname, secrets_match
from app.core.logging import get_logger
from app.core.storage import resolve_storage_url
from app.models.audit_event import AuditEvent
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain
from app.schemas.tenant import InternalTenantResolveResponse, TenantBrandingInfo

router = APIRouter(prefix="/internal", tags=["Internal"])
logger = get_logger(__name__)


@router.get("/tenant-resolve", response_model=InternalTenantResolveResponse)
def internal_tenant_resolve(
    request: Request,
    host: str = Query(..., min_length=1, max_length=255),
    db: Session = Depends(get_db),
):
    """
    Resolve an incoming hostname for Next.js Edge Middleware.
    Protected by constant-time `X-GSC-Proxy-Secret` verification.
    """
    cfg = get_settings()
    expected = (cfg.PROXY_SHARED_SECRET or "").strip()
    provided = request.headers.get("x-gsc-proxy-secret")
    env_lower = (cfg.ENVIRONMENT or "").strip().lower()

    if expected:
        if not secrets_match(provided, expected):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid internal proxy secret.",
            )
    elif env_lower not in {"development", "test"}:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Internal proxy secret is not configured.",
        )

    resolved = resolve_tenant_for_hostname(db, host, settings_obj=cfg)
    if resolved is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Tenant hostname not found.",
        )

    tenant = resolved.tenant
    clinic_name = tenant.clinic_name or (tenant.doctor.full_name if tenant.doctor else tenant.slug)
    logo_url = resolve_storage_url(tenant.clinic_logo_url) if tenant.clinic_logo_url else None
    clinic_phone = tenant.clinic_phone or (tenant.doctor.phone if tenant.doctor else None)

    return InternalTenantResolveResponse(
        tenant_id=tenant.id,
        slug=tenant.slug,
        status=tenant.status,  # type: ignore[arg-type]
        host_type=resolved.host_type,  # type: ignore[arg-type]
        redirect_to_host=resolved.redirect_to_host,
        branding=TenantBrandingInfo(
            clinic_name=clinic_name,
            clinic_logo_url=logo_url,
            clinic_phone=clinic_phone,
        ),
    )


@router.post("/maintenance/cleanup")
def internal_maintenance_cleanup(
    request: Request,
    db: Session = Depends(get_db),
):
    """
    Scheduled maintenance cleanup:
    1. Prunes expired `tenant_domains` `redirect` and `hold` rows (`expires_at < now()`).
    2. Iterates per `tenant.id`, setting `set_db_tenant_context(db, tenant.id)` before
       deleting `audit_events` older than 365 days so PostgreSQL `FORCE RLS` executes cleanly under `app_user`.
    """
    cfg = get_settings()
    expected = (cfg.INTERNAL_MAINTENANCE_SECRET or "").strip()
    provided = request.headers.get("x-gsc-internal-secret")

    if not expected or not secrets_match(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized maintenance request.",
        )

    now = datetime.now(timezone.utc)
    audit_cutoff = now - timedelta(days=365)

    expired_domains = (
        db.query(TenantDomain)
        .filter(
            TenantDomain.type.in_(("redirect", "hold")),
            TenantDomain.expires_at.isnot(None),
            TenantDomain.expires_at < now,
        )
        .delete(synchronize_session=False)
    )
    db.commit()

    tenant_ids = [row[0] for row in db.query(Tenant.id).all()]
    pruned_audit_events = 0
    failed_tenants = 0
    for tid in tenant_ids:
        try:
            set_db_tenant_context(db, tid)
            deleted_for_tenant = (
                db.query(AuditEvent)
                .filter(
                    AuditEvent.tenant_id == tid,
                    AuditEvent.created_at < audit_cutoff,
                )
                .delete(synchronize_session=False)
            )
            db.commit()
            pruned_audit_events += int(deleted_for_tenant or 0)
        except Exception:
            db.rollback()
            failed_tenants += 1
            logger.exception("maintenance_cleanup_tenant_failed", tenant_id=str(tid))

    deleted_domains_count = int(expired_domains or 0)
    logger.info(
        "maintenance_cleanup_completed",
        deleted_expired_domains=deleted_domains_count,
        deleted_old_audit_events=pruned_audit_events,
        failed_tenants=failed_tenants,
    )

    return {
        "deleted_expired_domains": deleted_domains_count,
        "deleted_old_audit_events": pruned_audit_events,
        "failed_tenants": failed_tenants,
    }
