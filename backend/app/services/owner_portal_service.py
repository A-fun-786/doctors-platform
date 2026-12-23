"""Main-domain Owner Portal, Clinic Setup onboarding, services, and lifecycle management (Phase 2.1)."""
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import HTTPException, Request, status
from sqlalchemy import case, func
from sqlalchemy.orm import Session

from app.core import time as clinic_time
from app.core.cache import invalidate_slug_cache, trigger_public_clinic_revalidation
from app.core.config import get_settings
from app.core.database import set_db_tenant_context
from app.core.slugs import (
    is_slug_available,
    purge_expired_domain_reservations_for_host,
    suggest_available_slugs,
)
from app.core.storage import get_storage, normalize_storage_key, resolve_storage_url
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.refresh_token import RefreshToken
from app.models.staff import StaffMember, is_doctor_role
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain
from app.schemas.staff import validate_staff_phone
from app.schemas.tenant import (
    OwnerClinicProfileSummary,
    OwnerPortalKpis,
    OwnerPortalResponse,
    OwnerOnboardingRequest,
    OwnerOnboardingResponse,
    OwnerServicesFlags,
    OwnerServicesUpdateRequest,
    OwnerStatusUpdateRequest,
    OwnerStatusUpdateResponse,
)
from app.services.audit_service import record_audit_event
from app.services.schedule_service import lock_doctor_for_scheduling

DELETED_SLUG_HOLD_DAYS = 90
STANDARD_SLOTS_PER_DOCTOR_PER_DAY = 16


def _require_owner_tenant(db: Session, doctor: Doctor) -> Tenant:
    tenant = doctor.tenant
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )
    set_db_tenant_context(db, tenant.id)
    return tenant


def get_owner_portal(db: Session, doctor: Doctor) -> OwnerPortalResponse:
    """
    Compute real-time owner KPIs using single-pass SQL aggregates over
    `ix_appointments_tenant_date_status(tenant_id, date, status)` (FR-12).
    """
    cfg = get_settings()
    tenant = _require_owner_tenant(db, doctor)

    today = clinic_time.get_clinic_now().date()
    start_7d = today - timedelta(days=6)
    start_30d = today - timedelta(days=29)

    agg_row = (
        db.query(
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date == today) & (Appointment.status != "CANCELLED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date >= start_7d)
                            & (Appointment.date <= today)
                            & (Appointment.status != "CANCELLED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date >= start_30d)
                            & (Appointment.date <= today)
                            & (Appointment.status != "CANCELLED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date >= start_30d)
                            & (Appointment.date <= today)
                            & (Appointment.status == "BOOKED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date >= start_30d)
                            & (Appointment.date <= today)
                            & (Appointment.status == "COMPLETED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(
                    case(
                        (
                            (Appointment.date >= start_30d)
                            & (Appointment.date <= today)
                            & (Appointment.status == "CANCELLED"),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
        )
        .filter(
            Appointment.tenant_id == tenant.id,
            Appointment.date >= start_30d,
            Appointment.date <= today,
        )
        .one()
    )

    appts_today = int(agg_row[0] or 0)
    appts_7d = int(agg_row[1] or 0)
    appts_30d = int(agg_row[2] or 0)
    booked_30d = int(agg_row[3] or 0)
    completed_30d = int(agg_row[4] or 0)
    cancelled_30d = int(agg_row[5] or 0)

    denom = booked_30d + completed_30d
    completion_rate = round((completed_30d / denom) * 100.0, 1) if denom > 0 else 0.0

    active_roles = (
        db.query(StaffMember.role)
        .filter(
            StaffMember.tenant_id == tenant.id,
            StaffMember.status == "active",
        )
        .all()
    )
    active_staff_count = len(active_roles)
    active_doctors_count = sum(1 for (role,) in active_roles if is_doctor_role(role))

    if active_doctors_count > 0 and appts_30d > 0:
        capacity_30d = active_doctors_count * 30 * STANDARD_SLOTS_PER_DOCTOR_PER_DAY
        staff_utilisation = round(min(100.0, (appts_30d / capacity_30d) * 100.0), 1)
    else:
        staff_utilisation = 0.0

    suggested_slugs: List[str] = []
    if tenant.status == "pending":
        suggested_slugs = suggest_available_slugs(
            db,
            clinic_name=tenant.clinic_name or doctor.full_name,
            location=tenant.location,
            exclude_tenant_id=tenant.id,
            count=3,
            settings_obj=cfg,
        )

    clinic_url = (
        cfg.tenant_base_url(tenant.slug)
        if tenant.status in ("active", "suspended")
        else None
    )
    logo_url = resolve_storage_url(tenant.clinic_logo_url) if tenant.clinic_logo_url else None

    return OwnerPortalResponse(
        status=tenant.status,  # type: ignore[arg-type]
        onboarding_completed=bool(doctor.onboarding_completed and tenant.status != "pending"),
        suggested_slugs=suggested_slugs,
        clinic=OwnerClinicProfileSummary(
            tenant_id=tenant.id,
            clinic_name=tenant.clinic_name,
            location=tenant.location,
            clinic_phone=tenant.clinic_phone,
            clinic_logo_url=logo_url,
            slug=tenant.slug,
            clinic_url=clinic_url,
        ),
        services=OwnerServicesFlags(
            service_appointment=bool(tenant.service_appointment),
            service_video_consultation=bool(tenant.service_video_consultation),
            service_medicine_inventory=bool(tenant.service_medicine_inventory),
            service_lab_reports=bool(tenant.service_lab_reports),
        ),
        kpis=OwnerPortalKpis(
            appointments_today=appts_today,
            appointments_7d=appts_7d,
            appointments_30d=appts_30d,
            booked_30d=booked_30d,
            completed_30d=completed_30d,
            cancelled_30d=cancelled_30d,
            completion_rate_30d=completion_rate,
            active_staff_count=active_staff_count,
            active_doctors_count=active_doctors_count,
            staff_utilisation_30d=staff_utilisation,
        ),
    )


def complete_owner_onboarding(
    db: Session,
    doctor: Doctor,
    payload: OwnerOnboardingRequest,
    request: Optional[Request] = None,
) -> OwnerOnboardingResponse:
    """
    Validate Clinic Name, Location, Official Contact Number, and Subdomain Slug,
    and atomically activate the clinic workspace in `/portal` (FR-1).
    """
    cfg = get_settings()
    lock_doctor_for_scheduling(db, doctor.id)
    tenant = _require_owner_tenant(db, doctor)

    if tenant.status == "deleted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deleted clinic workspaces cannot be onboarded.",
        )

    clinic_name = payload.clinic_name.strip()
    location = payload.location.strip()
    try:
        clinic_phone = validate_staff_phone(payload.clinic_phone) or payload.clinic_phone.strip()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    now = datetime.now(timezone.utc)
    available, norm_slug, reason = is_slug_available(
        db,
        payload.slug,
        exclude_tenant_id=tenant.id,
        now=now,
        settings_obj=cfg,
    )
    if not available:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=reason or "This clinic address is not available.",
        )

    if tenant.status != "pending" and norm_slug != tenant.slug:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Clinic subdomain has already been activated. Use Clinic Address settings to rename your subdomain.",
        )

    target_host = cfg.tenant_hostname(norm_slug)
    old_slug = tenant.slug
    previous_logo_key = (
        normalize_storage_key(tenant.clinic_logo_url)
        if tenant.clinic_logo_url
        else None
    )
    expected_logo_prefix = f"clinic_logos/clinic_logo_{tenant.id}_"

    # Purge any expired redirect or hold reservation claiming target_host
    purge_expired_domain_reservations_for_host(db, target_host, now=now)

    tenant.clinic_name = clinic_name
    tenant.location = location
    tenant.clinic_phone = clinic_phone
    tenant.slug = norm_slug
    if "clinic_logo_url" in payload.model_fields_set:
        cleaned_logo = payload.clinic_logo_url.strip() if payload.clinic_logo_url else ""
        if cleaned_logo:
            normalized_logo = normalize_storage_key(cleaned_logo)
            if normalized_logo.startswith("clinic_logos/") and not normalized_logo.startswith(expected_logo_prefix):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Clinic logo storage key does not belong to this workspace.",
                )
            tenant.clinic_logo_url = normalized_logo
        else:
            tenant.clinic_logo_url = None
    if tenant.status == "pending":
        tenant.status = "active"
    doctor.onboarding_completed = True
    if not doctor.phone:
        doctor.phone = clinic_phone

    primary_dom = (
        db.query(TenantDomain)
        .filter(
            TenantDomain.tenant_id == tenant.id,
            TenantDomain.type == "primary",
        )
        .first()
    )
    if primary_dom is not None:
        primary_dom.hostname = target_host
        if primary_dom.verified_at is None:
            primary_dom.verified_at = now
    else:
        db.add(
            TenantDomain(
                tenant_id=tenant.id,
                hostname=target_host,
                type="primary",
                verified_at=now,
            )
        )

    # Ensure any pre-existing staff usernames match the activated domain
    staff_rows = db.query(StaffMember).filter(StaffMember.tenant_id == tenant.id).all()
    for staff in staff_rows:
        if staff.username:
            local_part = staff.username.split("@", 1)[0].strip().lower()
            if local_part:
                staff.username = f"{local_part}@{target_host}"

    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type="doctor",
        actor_id=doctor.id,
        action="clinic_onboarded",
        request=request,
        metadata={
            "slug": norm_slug,
            "previous_slug": old_slug,
            "clinic_name": clinic_name,
        },
    )

    db.commit()
    db.refresh(tenant)

    if (
        "clinic_logo_url" in payload.model_fields_set
        and previous_logo_key
        and previous_logo_key != tenant.clinic_logo_url
        and previous_logo_key.startswith(expected_logo_prefix)
    ):
        get_storage().delete_file(previous_logo_key)

    invalidate_slug_cache(old_slug)
    invalidate_slug_cache(norm_slug)
    trigger_public_clinic_revalidation(norm_slug, hosts=[target_host])

    return OwnerOnboardingResponse(
        tenant_id=tenant.id,
        status="active",
        clinic_name=clinic_name,
        location=location,
        clinic_phone=clinic_phone,
        slug=norm_slug,
        clinic_url=cfg.tenant_base_url(norm_slug),
    )


def update_owner_services(
    db: Session,
    doctor: Doctor,
    payload: OwnerServicesUpdateRequest,
    request: Optional[Request] = None,
) -> OwnerServicesFlags:
    """Toggle enabled clinic services on `/portal` and revalidate public clinic page (FR-12)."""
    cfg = get_settings()
    tenant = _require_owner_tenant(db, doctor)

    updates = payload.model_dump(exclude_unset=True)
    for field_name, val in updates.items():
        if val is not None:
            setattr(tenant, field_name, bool(val))

    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type="doctor",
        actor_id=doctor.id,
        action="services_updated",
        request=request,
        metadata=updates,
    )
    db.commit()
    db.refresh(tenant)

    if tenant.status in ("active", "suspended"):
        invalidate_slug_cache(tenant.slug)
        trigger_public_clinic_revalidation(
            tenant.slug,
            hosts=[cfg.tenant_hostname(tenant.slug)],
        )

    return OwnerServicesFlags(
        service_appointment=bool(tenant.service_appointment),
        service_video_consultation=bool(tenant.service_video_consultation),
        service_medicine_inventory=bool(tenant.service_medicine_inventory),
        service_lab_reports=bool(tenant.service_lab_reports),
    )


def update_owner_clinic_status(
    db: Session,
    doctor: Doctor,
    payload: OwnerStatusUpdateRequest,
    request: Optional[Request] = None,
    now: Optional[datetime] = None,
) -> OwnerStatusUpdateResponse:
    """
    Manage clinic workspace suspension, reactivation, or soft-deletion from `/portal` (FR-13):
    - `suspended`: blocks operational dashboard & staff login while preserving branding + owner `/portal`.
    - `active`: reactivates a suspended clinic immediately.
    - `deleted`: archives `tenants.slug`, revokes tenant sessions, and replaces the primary
      `tenant_domains` row with a 90-day `hold` reservation (`expires_at = now() + 90d`).
    """
    cfg = get_settings()
    current_time = now or datetime.now(timezone.utc)
    if current_time.tzinfo is None:
        current_time = current_time.replace(tzinfo=timezone.utc)

    lock_doctor_for_scheduling(db, doctor.id)
    tenant = _require_owner_tenant(db, doctor)

    if tenant.status == "deleted":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Deleted clinic workspaces cannot be modified.",
        )

    target_status = payload.status
    if tenant.status == "pending" and target_status in ("active", "suspended"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Complete clinic setup onboarding before activating or suspending the workspace.",
        )

    old_slug = tenant.slug
    old_host = cfg.tenant_hostname(old_slug)
    affected_hosts: List[str] = [old_host]
    hold_expires_at: Optional[datetime] = None

    if target_status == "suspended":
        tenant.status = "suspended"
        db.query(RefreshToken).filter(
            RefreshToken.tenant_id == tenant.id,
            RefreshToken.scope == "tenant",
            RefreshToken.revoked_at.is_(None),
        ).update({RefreshToken.revoked_at: current_time}, synchronize_session=False)
        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="clinic_suspended",
            request=request,
            metadata={"reason": payload.reason},
        )
    elif target_status == "active":
        tenant.status = "active"
        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="clinic_reactivated",
            request=request,
            metadata={"reason": payload.reason},
        )
    elif target_status == "deleted":
        was_pending = tenant.status == "pending"
        archived_slug = f"deleted-{tenant.id.hex[:8]}-{old_slug}"[:100]
        tenant.status = "deleted"
        tenant.slug = archived_slug

        # Replace primary & redirect rows with 90-day hold reservation (for onboarded slugs)
        existing_domains = (
            db.query(TenantDomain)
            .filter(TenantDomain.tenant_id == tenant.id)
            .all()
        )
        for dom in existing_domains:
            if dom.hostname not in affected_hosts:
                affected_hosts.append(dom.hostname)
        for dom in existing_domains:
            db.delete(dom)
        db.flush()

        if not was_pending:
            hold_expires_at = current_time + timedelta(days=DELETED_SLUG_HOLD_DAYS)
            db.add(
                TenantDomain(
                    tenant_id=tenant.id,
                    hostname=old_host,
                    type="hold",
                    expires_at=hold_expires_at,
                )
            )

        # Invalidate all staff credentials & tenant refresh tokens
        db.query(StaffMember).filter(StaffMember.tenant_id == tenant.id).update(
            {StaffMember.token_version: StaffMember.token_version + 1},
            synchronize_session=False,
        )
        db.query(RefreshToken).filter(
            RefreshToken.tenant_id == tenant.id,
            RefreshToken.scope == "tenant",
            RefreshToken.revoked_at.is_(None),
        ).update({RefreshToken.revoked_at: current_time}, synchronize_session=False)

        record_audit_event(
            db,
            tenant_id=tenant.id,
            actor_type="doctor",
            actor_id=doctor.id,
            action="clinic_deleted",
            request=request,
            metadata={
                "held_slug": old_slug if not was_pending else None,
                "hold_expires_at": hold_expires_at.isoformat() if hold_expires_at else None,
                "reason": payload.reason,
            },
        )

    db.commit()
    db.refresh(tenant)

    if (
        "clinic_logo_url" in payload.model_fields_set
        and previous_logo_key
        and previous_logo_key != tenant.clinic_logo_url
        and previous_logo_key.startswith(expected_logo_prefix)
    ):
        get_storage().delete_file(previous_logo_key)

    invalidate_slug_cache(old_slug)
    trigger_public_clinic_revalidation(old_slug, hosts=affected_hosts)

    return OwnerStatusUpdateResponse(
        tenant_id=tenant.id,
        status=tenant.status,  # type: ignore[arg-type]
        slug=tenant.slug,
        hold_expires_at=hold_expires_at,
    )
