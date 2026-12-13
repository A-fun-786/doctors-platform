"""Clinic subdomain slug availability, atomic rename transaction, and staff User ID rewrite service (FR-3)."""
from datetime import datetime, timedelta, timezone
from typing import List, Optional, Set

from fastapi import HTTPException, Request, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.cache import invalidate_slug_cache, trigger_public_clinic_revalidation
from app.core.config import get_settings
from app.core.database import set_db_tenant_context
from app.core.slugs import (
    is_slug_available,
    purge_expired_domain_reservations_for_host,
    suggest_available_slugs,
)
from app.models.audit_event import AuditEvent
from app.models.doctor import Doctor
from app.models.refresh_token import RefreshToken
from app.models.staff import StaffMember
from app.models.tenant_domain import TenantDomain
from app.schemas.tenant import (
    SlugAvailabilityResponse,
    SlugRenameResponse,
    StaffUsernameRewriteItem,
)
from app.services.app_build_service import get_latest_doctor_apk
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

MAX_RENAMES_PER_30_DAYS = 3
REDIRECT_RETENTION_DAYS = 90


def check_slug_availability_for_owner(
    db: Session,
    doctor: Doctor,
    raw_slug: str,
) -> SlugAvailabilityResponse:
    """Check slug format/availability and return pre-confirm staff impact & Android APK metadata."""
    tenant = doctor.tenant
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )

    set_db_tenant_context(db, tenant.id)

    available, norm_slug, reason = is_slug_available(
        db,
        raw_slug,
        exclude_tenant_id=tenant.id,
    )
    if available and tenant.status == "active" and norm_slug == tenant.slug:
        available = False
        reason = "Your clinic is already using this address."

    suggestions: List[str] = []
    if not available:
        suggestions = suggest_available_slugs(
            db,
            clinic_name=tenant.clinic_name or norm_slug or doctor.full_name,
            location=tenant.location,
            exclude_tenant_id=tenant.id,
            count=3,
        )

    affected_staff_count = int(
        db.query(func.count(StaffMember.id))
        .filter(
            StaffMember.tenant_id == tenant.id,
            StaffMember.username.isnot(None),
        )
        .scalar()
        or 0
    )

    has_android = False
    try:
        has_android = bool(get_latest_doctor_apk(doctor, tenant))
    except Exception:
        has_android = False

    return SlugAvailabilityResponse(
        available=available,
        normalized_slug=norm_slug,
        reason=reason,
        suggestions=suggestions,
        affected_staff_count=affected_staff_count,
        has_android_build=has_android,
    )


def rename_tenant_slug(
    db: Session,
    doctor: Doctor,
    raw_new_slug: str,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> SlugRenameResponse:
    """
    Execute an atomic clinic slug rename transaction (FR-3 / AC #6):
    1. Enforces 3 renames per trailing 30 days per tenant.
    2. Purges any expired `redirect`/`hold` reservation on the target hostname.
    3. Updates `tenants.slug`, `tenants.slug_changed_at`, and primary `tenant_domains.hostname`.
    4. Inserts a 90-day `redirect` row for the old hostname.
    5. Rewrites all staff `username` domains to `@{new_slug}.{TENANT_BASE_DOMAIN}`.
    6. Increments every staff member's `token_version` (simultaneously invalidating active
       staff JWTs AND HMAC-derived reset codes) and revokes all staff refresh tokens.
    7. Appends an `audit_events` entry and purges Edge/ISR caches post-commit.
    """
    cfg = get_settings()
    current_time = now or datetime.now(timezone.utc)
    if current_time.tzinfo is None:
        current_time = current_time.replace(tzinfo=timezone.utc)

    lock_doctor_for_scheduling(db, doctor.id)

    tenant = doctor.tenant
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )
    if tenant.status != "active":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only active clinic workspaces can rename their subdomain address.",
        )

    set_db_tenant_context(db, tenant.id)

    # 1. Rate-limit: max 3 renames per trailing 30 days per tenant
    window_start = current_time - timedelta(days=30)
    recent_renames = int(
        db.query(func.count(AuditEvent.id))
        .filter(
            AuditEvent.tenant_id == tenant.id,
            AuditEvent.action == "slug_renamed",
            AuditEvent.created_at >= window_start,
        )
        .scalar()
        or 0
    )
    if recent_renames >= MAX_RENAMES_PER_30_DAYS:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Clinic address can only be renamed up to {MAX_RENAMES_PER_30_DAYS} times every 30 days.",
        )

    old_slug = tenant.slug
    available, norm_slug, reason = is_slug_available(
        db,
        raw_new_slug,
        exclude_tenant_id=tenant.id,
        now=current_time,
        settings_obj=cfg,
    )
    if not available:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=reason or "This clinic address is not available.",
        )
    if norm_slug == old_slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your clinic is already using this address.",
        )

    old_host = cfg.tenant_hostname(old_slug)
    new_host = cfg.tenant_hostname(norm_slug)

    # 2. Delete any expired redirect/hold row (or this tenant's own old redirect row) claiming new_host
    purge_expired_domain_reservations_for_host(db, new_host, now=current_time)
    db.query(TenantDomain).filter(
        TenantDomain.tenant_id == tenant.id,
        TenantDomain.hostname == new_host,
        TenantDomain.type == "redirect",
    ).delete(synchronize_session=False)
    db.flush()

    # 3. Update tenant slug + primary tenant_domains row
    tenant.slug = norm_slug
    tenant.slug_changed_at = current_time

    primary_dom = (
        db.query(TenantDomain)
        .filter(
            TenantDomain.tenant_id == tenant.id,
            TenantDomain.type == "primary",
        )
        .first()
    )
    if primary_dom is not None:
        primary_dom.hostname = new_host
    else:
        db.add(
            TenantDomain(
                tenant_id=tenant.id,
                hostname=new_host,
                type="primary",
                verified_at=current_time,
            )
        )
    db.flush()

    # 4. Insert 90-day redirect row for old_host
    redirect_expires_at = current_time + timedelta(days=REDIRECT_RETENTION_DAYS)
    existing_old_dom = (
        db.query(TenantDomain)
        .filter(TenantDomain.hostname == old_host)
        .first()
    )
    if existing_old_dom is not None:
        existing_old_dom.tenant_id = tenant.id
        existing_old_dom.type = "redirect"
        existing_old_dom.expires_at = redirect_expires_at
    else:
        db.add(
            TenantDomain(
                tenant_id=tenant.id,
                hostname=old_host,
                type="redirect",
                expires_at=redirect_expires_at,
            )
        )
    db.flush()

    # 5 & 6. Rewrite all staff User IDs to @{new_host}, increment token_version, and revoke staff refresh tokens
    staff_rows = (
        db.query(StaffMember)
        .filter(StaffMember.tenant_id == tenant.id)
        .order_by(StaffMember.created_at.asc(), StaffMember.id.asc())
        .all()
    )

    taken_usernames: Set[str] = set(
        row[0]
        for row in db.query(func.lower(StaffMember.username))
        .filter(
            StaffMember.tenant_id != tenant.id,
            StaffMember.username.isnot(None),
        )
        .all()
        if row[0]
    )

    rewrites: List[StaffUsernameRewriteItem] = []
    for staff in staff_rows:
        old_uname = staff.username
        if old_uname:
            local_base = old_uname.split("@", 1)[0].strip().lower() or f"staff.{staff.id.hex[:6]}"
            candidate = f"{local_base}@{new_host}"
            suffix_idx = 1
            while candidate.lower() in taken_usernames:
                candidate = f"{local_base}{suffix_idx}@{new_host}"
                suffix_idx += 1
            taken_usernames.add(candidate.lower())
            staff.username = candidate
            rewrites.append(
                StaffUsernameRewriteItem(
                    staff_id=staff.id,
                    full_name=staff.full_name,
                    old_username=old_uname,
                    new_username=candidate,
                )
            )
        staff.token_version = int(staff.token_version or 1) + 1

    db.query(RefreshToken).filter(
        RefreshToken.tenant_id == tenant.id,
        RefreshToken.user_type == "staff",
        RefreshToken.revoked_at.is_(None),
    ).update({RefreshToken.revoked_at: current_time}, synchronize_session=False)

    # 7. Audit event
    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type="doctor",
        actor_id=doctor.id,
        action="slug_renamed",
        request=request,
        metadata={
            "old_slug": old_slug,
            "new_slug": norm_slug,
            "affected_staff_count": len(rewrites),
        },
    )

    db.commit()
    db.refresh(tenant)

    # Post-commit cache invalidation & Edge/ISR revalidation
    invalidate_slug_cache(old_slug)
    invalidate_slug_cache(norm_slug)
    trigger_public_clinic_revalidation(
        norm_slug,
        old_slug=old_slug,
        hosts=[old_host, new_host],
    )

    has_android = False
    try:
        has_android = bool(get_latest_doctor_apk(doctor, tenant))
    except Exception:
        has_android = False

    new_url = cfg.tenant_base_url(norm_slug)
    instructions = (
        f"Your clinic workspace is now live at {new_url}. "
        f"Share the updated Staff User IDs (@{new_host}) and login address ({new_url}/login) with your team. "
        f"Previous links at {old_host} will redirect for {REDIRECT_RETENTION_DAYS} days."
    )

    return SlugRenameResponse(
        old_slug=old_slug,
        new_slug=norm_slug,
        new_url=new_url,
        redirect_expires_at=redirect_expires_at,
        affected_staff_count=len(rewrites),
        has_android_build=has_android,
        staff_rewrites=rewrites,
        staff_instructions=instructions,
    )
