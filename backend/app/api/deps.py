from datetime import datetime, timezone
import uuid
from typing import Optional
from fastapi import Depends, HTTPException, status, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt
import structlog
from sqlalchemy.orm import Session, joinedload

from app.core.config import get_settings
from app.core.csrf import validate_cookie_csrf
from app.core.database import get_db, set_db_tenant_context
from app.core.emr_access import EmrActorRole, resolve_emr_actor_role
from app.core.host_context import HostContext, build_host_context
from app.core.security import decode_access_token
from app.models.doctor import Doctor
from app.models.staff import StaffMember, is_pharmacist_role
from app.models.tenant import Tenant
from app.models.tenant_domain import TenantDomain

# HTTP Bearer token extractor (auto_error=False allows HttpOnly cookie fallback)
security_scheme = HTTPBearer(auto_error=False)


def resolve_host_tenant(
    request: Request,
    db: Session = Depends(get_db),
) -> HostContext:
    """
    Validate Edge proxy signature (when `PROXY_SHARED_SECRET` is configured), classify
    apex vs subdomain from `X-GSC-Tenant-Host`, resolve the subdomain's `Tenant`, and
    bind transaction-local Postgres RLS context on subdomain pre-auth routes.
    """
    ctx = build_host_context(
        request,
        db,
        require_proxy_when_configured=True,
    )
    if ctx.tenant is not None:
        set_db_tenant_context(db, ctx.tenant.id)
    return ctx


def get_current_doctor(
    request: Request,
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security_scheme),
    db: Session = Depends(get_db),
) -> Doctor:
    """
    Dependency that extracts the JWT token from Authorization: Bearer or HttpOnly cookie,
    validates `tenant_id`, `scope`, `token_version`, and host-tenant match, binds Postgres RLS
    context, and returns the active Doctor for the tenant context.
    """
    cfg = get_settings()
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    session_mismatch_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Session does not belong to this clinic.",
        headers={"WWW-Authenticate": "Bearer"},
    )

    is_auth_route = request.url.path.startswith("/api/v1/auth")
    host_ctx = build_host_context(
        request,
        db,
        settings_obj=cfg,
        require_proxy_when_configured=is_auth_route,
    )

    bearer_token = credentials.credentials if credentials and credentials.credentials else None
    cookie_token = request.cookies.get(cfg.access_cookie_name) if not bearer_token else None
    token = bearer_token or cookie_token
    if not token:
        raise credentials_exception
    if cookie_token and request.method.upper() in {"POST", "PUT", "PATCH", "DELETE"}:
        validate_cookie_csrf(request)

    try:
        payload = decode_access_token(token)
        sub_str: Optional[str] = payload.get("sub")
        if not sub_str:
            raise credentials_exception
        user_id = uuid.UUID(str(sub_str))
        user_type: str = payload.get("user_type", "doctor")
        if user_type not in ("doctor", "staff"):
            raise credentials_exception
    except (jwt.PyJWTError, ValueError, TypeError):
        raise credentials_exception

    # Validate token_version claim first (preserving Issue #34 exact 401 message)
    jwt_token_version = payload.get("token_version")
    if (
        isinstance(jwt_token_version, bool)
        or not isinstance(jwt_token_version, int)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credentials have changed. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Validate required scope & tenant_id claims (FR-10)
    jwt_scope = payload.get("scope")
    if jwt_scope not in ("tenant", "owner_portal"):
        raise credentials_exception

    raw_jwt_tenant_id = payload.get("tenant_id")
    if not raw_jwt_tenant_id or not isinstance(raw_jwt_tenant_id, str):
        raise credentials_exception
    try:
        jwt_tenant_uuid = uuid.UUID(raw_jwt_tenant_id)
    except (ValueError, TypeError):
        raise credentials_exception

    # Enforce host <-> scope / tenant_id isolation when proxied
    if host_ctx.is_proxied:
        if jwt_scope == "owner_portal":
            if user_type != "doctor" or not host_ctx.is_apex:
                raise session_mismatch_exception
        else:  # jwt_scope == "tenant"
            if (
                not host_ctx.is_subdomain
                or host_ctx.tenant is None
                or host_ctx.tenant.id != jwt_tenant_uuid
            ):
                raise session_mismatch_exception

    # Handle Staff Member authentication
    if user_type == "staff":
        if jwt_scope != "tenant":
            raise credentials_exception

        # Bind transaction-local Postgres RLS context from the validated JWT/host tenant_id
        # BEFORE querying staff_members so NOBYPASSRLS roles pass FORCE ROW LEVEL SECURITY.
        set_db_tenant_context(db, jwt_tenant_uuid)

        staff = (
            db.query(StaffMember)
            .options(joinedload(StaffMember.doctor).joinedload(Doctor.tenant))
            .filter(StaffMember.id == user_id)
            .first()
        )
        if staff is None or not staff.can_login:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff portal access is disabled or revoked",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Staff account is inactive or suspended",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if staff.token_version != jwt_token_version:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Credentials have changed. Please log in again.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        if staff.tenant_id != jwt_tenant_uuid:
            raise session_mismatch_exception

        doctor = staff.doctor
        if doctor is None or not doctor.is_active:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Clinic account is inactive",
                headers={"WWW-Authenticate": "Bearer"},
            )

        set_db_tenant_context(db, staff.tenant_id)

        request.state.actor_type = "staff"
        request.state.actor_id = str(staff.id)
        request.state.actor_role = staff.role
        request.state.tenant_doctor_id = str(doctor.id)
        request.state.tenant_id = str(staff.tenant_id)
        structlog.contextvars.bind_contextvars(
            actor_type="staff",
            actor_id=str(staff.id),
            actor_role=staff.role,
            tenant_doctor_id=str(doctor.id),
            tenant_id=str(staff.tenant_id),
        )

        if staff.must_change_password:
            path = request.url.path.rstrip("/")
            allowed_paths = {
                "/api/v1/auth/change-password",
                "/api/v1/auth/me",
                "/api/v1/auth/logout",
            }
            if path not in allowed_paths:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Password change required. You must change your password before accessing the clinic portal.",
                )

        doctor._current_staff = staff
        doctor._is_staff = True
        doctor._staff_id = staff.id
        doctor._token_scope = jwt_scope
        doctor._jwt_tenant_id = jwt_tenant_uuid
        return doctor

    # Handle Doctor Owner authentication
    doctor = (
        db.query(Doctor)
        .options(joinedload(Doctor.tenant))
        .filter(Doctor.id == user_id)
        .first()
    )
    if doctor is None:
        raise credentials_exception
    if not doctor.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Inactive user account",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if int(doctor.token_version or 1) != jwt_token_version:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Credentials have changed. Please log in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if doctor.tenant is not None:
        if doctor.tenant.id != jwt_tenant_uuid:
            raise session_mismatch_exception
        set_db_tenant_context(db, doctor.tenant.id)
    elif host_ctx.is_proxied:
        raise credentials_exception

    request.state.actor_type = "doctor"
    request.state.actor_id = str(doctor.id)
    request.state.actor_role = "Clinic Admin"
    request.state.tenant_doctor_id = str(doctor.id)
    if doctor.tenant is not None:
        request.state.tenant_id = str(doctor.tenant.id)
    structlog.contextvars.bind_contextvars(
        actor_type="doctor",
        actor_id=str(doctor.id),
        actor_role="Clinic Admin",
        tenant_doctor_id=str(doctor.id),
        tenant_id=str(doctor.tenant.id) if doctor.tenant is not None else None,
    )

    doctor._current_staff = None
    doctor._is_staff = False
    doctor._token_scope = jwt_scope
    doctor._jwt_tenant_id = jwt_tenant_uuid
    return doctor


def require_tenant_scope(
    current_doctor: Doctor = Depends(get_current_doctor),
) -> Doctor:
    """
    Guard operational clinic dashboard endpoints:
    1. Rejects main-domain `owner_portal` tokens with 403 Forbidden.
    2. Rejects `suspended`, `pending`, or `deleted` clinic workspaces with 403 Forbidden.
    """
    if getattr(current_doctor, "_token_scope", None) != "tenant":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner portal sessions cannot access operational clinic endpoints.",
        )
    if current_doctor.tenant is not None and current_doctor.tenant.status != "active":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Service not available. This clinic's account is currently inactive.",
        )
    return current_doctor


def require_owner_portal_scope(
    request: Request,
    db: Session = Depends(get_db),
    current_doctor: Doctor = Depends(get_current_doctor),
) -> Doctor:
    """
    Guard main-domain `/api/v1/owner/*` endpoints:
    Requires an authenticated clinic owner holding `scope == 'owner_portal'` on the apex host.
    """
    host_ctx = build_host_context(
        request,
        db,
        require_proxy_when_configured=True,
    )
    if host_ctx.is_proxied and not host_ctx.is_apex:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner portal endpoints are only available on the main domain.",
        )
    if getattr(current_doctor, "_is_staff", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted to clinic administrator only",
        )
    if getattr(current_doctor, "_token_scope", None) != "owner_portal":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Owner portal authentication scope is required.",
        )
    if current_doctor.tenant is not None:
        set_db_tenant_context(db, current_doctor.tenant.id)
    return current_doctor


def require_doctor_owner(
    current_doctor: Doctor = Depends(get_current_doctor),
) -> Doctor:
    """
    Dependency that guarantees only the Clinic Administrator (owner account) can perform
    the action (e.g., managing clinic roster, issuing credentials, financial administration).
    """
    if getattr(current_doctor, "_is_staff", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access restricted to clinic administrator only",
        )
    return current_doctor


def is_staff_doctor(doctor: Doctor) -> bool:
    """
    Returns True if the authenticated user is an employed clinic doctor (Staff Doctor).
    Employed doctors have clinical privileges (consultations, view own bookings, mark completed)
    but cannot manage clinic appointments, reschedule other doctors, or book appointments.
    Uses the canonical is_doctor_role classifier across all medical specialties.
    """
    staff = getattr(doctor, "_current_staff", None)
    if not staff:
        return False
    return staff.is_doctor


def has_inventory_access(doctor: Doctor) -> bool:
    """
    Return True when the authenticated principal has clinic inventory access:
    - Session must be tenant-scoped (`scope == "tenant"`, never `owner_portal`).
    - Clinic owners (`user_type == "doctor"`) always have full inventory access.
    - Staff members require `can_manage_inventory=True`, `can_login=True`, and `status == "active"`.
    """
    if getattr(doctor, "_token_scope", "tenant") != "tenant":
        return False
    if not getattr(doctor, "_is_staff", False):
        return True
    staff = getattr(doctor, "_current_staff", None)
    if staff is None:
        return False
    return bool(
        getattr(staff, "can_manage_inventory", False)
        and getattr(staff, "can_login", False)
        and getattr(staff, "status", None) == "active"
    )


def require_inventory_access(
    current_doctor: Doctor = Depends(require_tenant_scope),
) -> Doctor:
    """
    Guard `/api/v1/inventory/*` endpoints:
    Stacked on `require_tenant_scope` so `owner_portal` sessions and inactive
    workspaces fail closed with 403, and unauthorized staff receive 403.
    """
    if not has_inventory_access(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to manage clinic inventory.",
        )
    return current_doctor


def is_clinic_owner(doctor: Doctor) -> bool:
    """Return True when the authenticated principal is the clinic owner (non-staff Doctor)."""
    return not getattr(doctor, "_is_staff", False)


def has_inventory_dispatch_access(doctor: Doctor) -> bool:
    """
    Return True when the authenticated principal can dispatch or reverse inventory stock:
    - Must satisfy `has_inventory_access` (tenant-scoped, active login, `can_manage_inventory=True` for staff).
    - Must be either the clinic owner or an active permitted Pharmacist staff member.
    """
    if not has_inventory_access(doctor):
        return False
    if is_clinic_owner(doctor):
        return True
    staff = getattr(doctor, "_current_staff", None)
    if staff is None:
        return False
    return is_pharmacist_role(getattr(staff, "role", None))


def require_inventory_owner(
    current_doctor: Doctor = Depends(require_inventory_access),
) -> Doctor:
    """
    Guard owner-only inventory mutations (catalog edits, stock intake, adjustments, batch edits).
    Stacked on `require_inventory_access` so `owner_portal` and unauthorized staff fail closed.
    """
    if not has_inventory_access(current_doctor) or not is_clinic_owner(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic owner can perform this inventory action.",
        )
    return current_doctor


def require_inventory_dispatcher(
    current_doctor: Doctor = Depends(require_inventory_access),
) -> Doctor:
    """
    Guard inventory dispatch and reversal endpoints:
    Stacked on `require_inventory_access`; permits clinic owner and active permitted Pharmacists only.
    """
    if not has_inventory_dispatch_access(current_doctor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic owner or a permitted pharmacist can dispatch or reverse stock.",
        )
    return current_doctor


def require_emr_owner(
    current_doctor: Doctor = Depends(require_tenant_scope),
) -> Doctor:
    """Guard owner-only EMR endpoints (directory, chart export, amend/void, deactivation)."""
    if resolve_emr_actor_role(current_doctor) != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic administrator can perform this EMR action.",
        )
    return current_doctor


def require_emr_doctor(
    current_doctor: Doctor = Depends(require_tenant_scope),
) -> Doctor:
    """Guard clinical EMR endpoints (owner or active staff doctor)."""
    if resolve_emr_actor_role(current_doctor) not in (
        EmrActorRole.OWNER,
        EmrActorRole.STAFF_DOCTOR,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only doctors can access this clinical EMR action.",
        )
    return current_doctor


def require_emr_triage_or_doctor(
    current_doctor: Doctor = Depends(require_tenant_scope),
) -> Doctor:
    """Guard triage/front-desk/clinical EMR endpoints (owner, staff doctor, or receptionist/nurse)."""
    if resolve_emr_actor_role(current_doctor) not in (
        EmrActorRole.OWNER,
        EmrActorRole.STAFF_DOCTOR,
        EmrActorRole.TRIAGE,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to access EMR triage actions.",
        )
    return current_doctor


def require_emr_attachment_uploader(
    current_doctor: Doctor = Depends(require_tenant_scope),
) -> Doctor:
    """Guard EMR attachment upload endpoints (owner, staff doctor, triage, or lab technician)."""
    if resolve_emr_actor_role(current_doctor) not in (
        EmrActorRole.OWNER,
        EmrActorRole.STAFF_DOCTOR,
        EmrActorRole.TRIAGE,
        EmrActorRole.LAB_TECH,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to upload EMR attachments.",
        )
    return current_doctor


def get_active_tenant_by_slug(
    slug: str,
    db: Session = Depends(get_db),
    request: Optional[Request] = None,
) -> Tenant:
    """
    Resolve an active Tenant by `slug` for `/api/v1/public/tenants/{slug}/*`:
    - When proxied from web (`X-GSC-Proxy-Secret` / `X-GSC-Tenant-Host`), enforces `{slug}`
      matches the verified subdomain host.
    - Falls back to an unexpired 90-day `tenant_domains` `redirect` row for non-proxied
      Android APK requests so built mobile apps keep working after a slug rename (FR-5).
    - Binds Postgres RLS `app.tenant_id` context before returning.
    """
    cfg = get_settings()
    norm_slug = (slug or "").strip().lower()
    is_web_proxied = False

    if request is not None:
        host_ctx = build_host_context(
            request,
            db,
            settings_obj=cfg,
            require_proxy_when_configured=False,
        )
        if host_ctx.is_proxied:
            is_web_proxied = True
            if not host_ctx.is_subdomain or host_ctx.slug != norm_slug:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Requested clinic slug does not match tenant subdomain host.",
                )

    tenant = (
        db.query(Tenant)
        .options(joinedload(Tenant.doctor))
        .filter(Tenant.slug == norm_slug, Tenant.status == "active")
        .first()
    )

    if (tenant is None or tenant.doctor is None) and not is_web_proxied:
        now = datetime.now(timezone.utc)
        target_host = cfg.tenant_hostname(norm_slug)
        dom = (
            db.query(TenantDomain)
            .options(joinedload(TenantDomain.tenant).joinedload(Tenant.doctor))
            .filter(
                TenantDomain.hostname == target_host,
                TenantDomain.type == "redirect",
                TenantDomain.expires_at.isnot(None),
                TenantDomain.expires_at > now,
            )
            .first()
        )
        if dom is not None and dom.tenant is not None and dom.tenant.status == "active":
            tenant = dom.tenant

    if not tenant or not tenant.doctor:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Doctor practice with link '{slug}' was not found.",
        )

    set_db_tenant_context(db, tenant.id)
    return tenant
