import io
import uuid
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_doctor,
    has_inventory_access,
    require_doctor_owner,
    resolve_host_tenant,
)
from app.core.cache import invalidate_slug_cache, trigger_public_clinic_revalidation
from app.core.config import get_settings
from app.core.csrf import validate_cookie_csrf
from app.core.database import get_db, set_db_tenant_context
from app.core.host_context import HostContext
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.security import clear_auth_cookies, set_auth_cookies
from app.core.storage import get_storage
from app.core.uploads import DEFAULT_MAX_UPLOAD_BYTES, validate_and_sanitize_image
from app.models.doctor import Doctor
from app.schemas.auth import (
    GoogleAuthRequest,
    EmailRegisterRequest,
    EmailLoginRequest,
    ChangePasswordRequest,
    StaffCodeResetRequest,
    StaffCodeResetResponse,
    VerifyEmailRequest,
    ResendVerificationRequest,
    VerificationMessageResponse,
    ForgotPasswordRequest,
    ForgotPasswordResponse,
    ResetPasswordRequest,
    AuthResponse,
    RefreshSessionResponse,
    LogoutResponse,
    DoctorMeResponse,
    TenantResponse,
    HandoffCreateRequest,
    HandoffCreateResponse,
    HandoffRedeemRequest,
)
from app.services.audit_service import record_audit_event
from app.services.auth_service import _build_doctor_auth_response, auth_service
from app.services.handoff_service import consume_handoff_code, issue_handoff_code

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()
logger = get_logger("auth")


def _attach_auth_cookies(response: Response, auth_res: AuthResponse) -> AuthResponse:
    """Attach HttpOnly access and refresh cookies when an active session was issued."""
    cookie_access = getattr(auth_res, "_cookie_access_token", None)
    refresh_tok = getattr(auth_res, "_refresh_token", None)
    if cookie_access:
        set_auth_cookies(response, access_token=cookie_access, refresh_token=refresh_tok)
    return auth_res


@router.post(
    "/google",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Google Sign-In / Registration",
    description="Authenticate a doctor with a Google ID token. Auto-registers new doctors with an isolated tenant workspace.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH_GOOGLE)
def google_auth(
    request: Request,
    response: Response,
    payload: GoogleAuthRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate or register doctor using Google ID token (apex host only)."""
    auth_res = auth_service.authenticate_google(
        db=db,
        credential=payload.credential,
        target_slug=payload.target_slug,
        host_ctx=host_ctx,
        request=request,
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Doctor Email Registration",
    description="Register a new doctor account with email and password on the main domain.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def email_register(
    request: Request,
    response: Response,
    payload: EmailRegisterRequest,
    background_tasks: BackgroundTasks,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Register doctor using email and password (apex host only)."""
    result = auth_service.register_email(
        db=db,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        phone=payload.phone,
        background_tasks=background_tasks,
        host_ctx=host_ctx,
        request=request,
    )
    # Close request DB session before FastAPI runs BackgroundTasks so slow email I/O never holds a pool connection
    db.close()
    return _attach_auth_cookies(response, result)


@router.post(
    "/login",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Unified Portal Login",
    description="Host-aware authentication for clinic owners and clinic staff.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def email_login(
    request: Request,
    response: Response,
    payload: EmailLoginRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate clinic owner or staff member with strict host/tab isolation."""
    auth_res = auth_service.login_email(
        db=db,
        email=payload.email,
        password=payload.password,
        portal_type=payload.portal_type,
        login_tab=payload.login_tab,
        host_ctx=host_ctx,
        request=request,
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/verify-email",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Verify Doctor Email Address",
    description="Validate 6-digit OTP code or URL token to verify doctor email and activate platform access.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def verify_email(
    request: Request,
    response: Response,
    payload: VerifyEmailRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Verify email using OTP code or URL-safe token (apex host only)."""
    raw_code = (payload.code or payload.token or "").strip()
    auth_res = auth_service.verify_email(
        db=db,
        raw_code_or_token=raw_code,
        email=payload.email,
        host_ctx=host_ctx,
        request=request,
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/resend-verification",
    response_model=VerificationMessageResponse,
    status_code=status.HTTP_200_OK,
    summary="Resend Verification Code",
    description="Resend a fresh email verification code with a 60-second rate-limiting cooldown.",
)
@limiter.limit(settings.RATE_LIMIT_RESEND_VERIFICATION)
def resend_verification(
    request: Request,
    payload: ResendVerificationRequest,
    background_tasks: BackgroundTasks,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> VerificationMessageResponse:
    """Resend email verification token/OTP (apex host only)."""
    result = auth_service.resend_verification(
        db=db,
        email=payload.email,
        background_tasks=background_tasks,
        host_ctx=host_ctx,
    )
    db.close()
    return VerificationMessageResponse(message=result["message"], email=payload.email)


@router.post(
    "/forgot-password",
    response_model=ForgotPasswordResponse,
    status_code=status.HTTP_200_OK,
    summary="Request Password Reset",
    description="Initiate password reset via OTP and magic link. Returns generic message to prevent email enumeration.",
)
@limiter.limit(settings.RATE_LIMIT_PASSWORD_RESET)
def forgot_password(
    request: Request,
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> ForgotPasswordResponse:
    """Send password reset OTP and magic link if account exists (apex host only)."""
    result = auth_service.forgot_password(
        db=db,
        email=payload.email,
        background_tasks=background_tasks,
        host_ctx=host_ctx,
    )
    db.close()
    return ForgotPasswordResponse(message=result["message"])


@router.post(
    "/reset-password",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Reset Doctor Password",
    description="Validate OTP code or URL token, set new password, and automatically authenticate.",
)
@limiter.limit(settings.RATE_LIMIT_PASSWORD_RESET)
def reset_password(
    request: Request,
    response: Response,
    payload: ResetPasswordRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Reset password using OTP code or URL-safe token (apex host only)."""
    raw_code = (payload.code or payload.token or "").strip()
    auth_res = auth_service.reset_password(
        db=db,
        raw_code_or_token=raw_code,
        email=payload.email,
        new_password=payload.new_password,
        host_ctx=host_ctx,
        request=request,
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/refresh",
    response_model=RefreshSessionResponse,
    status_code=status.HTTP_200_OK,
    summary="Refresh Session",
    description="Validate and rotate the HttpOnly refresh cookie, setting fresh short-lived access and refresh cookies without exposing JWTs in JSON.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH_REFRESH)
def refresh_session(
    request: Request,
    response: Response,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> RefreshSessionResponse:
    """Rotate HttpOnly refresh token and issue fresh session cookies."""
    validate_cookie_csrf(request)
    cfg = get_settings()
    raw_refresh = request.cookies.get(cfg.refresh_cookie_name)
    try:
        auth_res = auth_service.refresh_session(
            db=db,
            raw_refresh_token=raw_refresh,
            host_ctx=host_ctx,
            request=request,
        )
    except HTTPException as exc:
        err_resp = JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})
        clear_auth_cookies(err_resp)
        return err_resp  # type: ignore[return-value]
    _attach_auth_cookies(response, auth_res)
    return RefreshSessionResponse(
        refreshed=True,
        doctor=auth_res.doctor,
        tenant=auth_res.tenant,
    )


@router.post(
    "/logout",
    response_model=LogoutResponse,
    status_code=status.HTTP_200_OK,
    summary="Logout Session",
    description="Revoke active session(s) and clear HttpOnly auth cookies.",
)
def logout_session(
    request: Request,
    response: Response,
    _host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> LogoutResponse:
    """Revoke refresh token(s) ('Log out everywhere' for clinic owners) and clear auth cookies."""
    cfg = get_settings()
    if request.cookies.get(cfg.refresh_cookie_name) or request.cookies.get(cfg.access_cookie_name):
        validate_cookie_csrf(request)
    raw_refresh = request.cookies.get(cfg.refresh_cookie_name)
    auth_hdr = request.headers.get("authorization") or ""
    bearer_tok = auth_hdr[7:].strip() if auth_hdr.lower().startswith("bearer ") else None
    raw_access = bearer_tok or request.cookies.get(cfg.access_cookie_name)
    auth_service.logout_session(
        db=db,
        raw_refresh_token=raw_refresh,
        raw_access_token=raw_access,
        request=request,
    )
    clear_auth_cookies(response)
    return LogoutResponse(message="Logged out successfully.")


@router.post(
    "/handoff",
    response_model=HandoffCreateResponse,
    status_code=status.HTTP_200_OK,
    summary="Issue Single-Use Cross-Domain Owner Handoff Code",
)
@limiter.limit(settings.RATE_LIMIT_AUTH_REFRESH)
def create_owner_handoff(
    request: Request,
    payload: Optional[HandoffCreateRequest] = None,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> HandoffCreateResponse:
    """
    Mint a 60s single-use handoff code between apex `/portal` (`owner_portal`)
    and `{slug}.{TENANT_BASE_DOMAIN}/dashboard` (`tenant`).
    """
    tenant = current_doctor.tenant
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )

    current_scope = getattr(current_doctor, "_token_scope", "owner_portal")
    default_target = "tenant" if current_scope == "owner_portal" else "owner_portal"
    target_scope = (payload.target_scope if payload and payload.target_scope else default_target)

    if target_scope == current_scope:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Handoff target scope must differ from current session scope.",
        )

    code, redirect_url = issue_handoff_code(
        doctor=current_doctor,
        tenant=tenant,
        target_scope=target_scope,
        request=request,
    )
    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type="doctor",
        actor_id=current_doctor.id,
        action="handoff_issued",
        request=request,
        metadata={"target_scope": target_scope},
        commit=True,
    )
    return HandoffCreateResponse(code=code, redirect_url=redirect_url, expires_in=60)


@router.post(
    "/handoff/redeem",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Redeem Single-Use Owner Handoff Code",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def redeem_owner_handoff(
    request: Request,
    response: Response,
    payload: HandoffRedeemRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Atomically consume (`GETDEL`) a single-use handoff code and establish a host-only session."""
    doctor, tenant, target_scope = consume_handoff_code(
        raw_code=payload.code,
        host_ctx=host_ctx,
        request=request,
        db=db,
    )
    record_audit_event(
        db,
        tenant_id=tenant.id,
        actor_type="doctor",
        actor_id=doctor.id,
        action="handoff_redeemed",
        request=request,
        metadata={"scope": target_scope, "host": host_ctx.hostname},
        commit=True,
    )
    auth_res = _build_doctor_auth_response(
        db=db,
        doctor=doctor,
        tenant=tenant,
        scope=target_scope,
    )
    return _attach_auth_cookies(response, auth_res)


@router.get(
    "/me",
    response_model=DoctorMeResponse,
    status_code=status.HTTP_200_OK,
    summary="Get Current Doctor",
    description="Retrieve profile and tenant details of the currently authenticated doctor or staff member.",
)
def get_me(
    current_doctor: Doctor = Depends(get_current_doctor),
) -> DoctorMeResponse:
    """Return currently logged-in doctor profile and workspace tenant."""
    if getattr(current_doctor, "_is_staff", False):
        staff = current_doctor._current_staff
        return DoctorMeResponse(
            id=staff.id,
            full_name=staff.full_name,
            email=staff.email,
            username=staff.username,
            phone=staff.phone,
            avatar_url=staff.avatar_url,
            speciality=staff.speciality or staff.department,
            qualification=staff.qualification,
            registration_number=staff.registration_number,
            bio=staff.notes,
            onboarding_completed=True,
            auth_provider="email",
            tenant=TenantResponse.model_validate(current_doctor.tenant) if current_doctor.tenant else None,
            role=staff.role,
            user_type="staff",
            staff_id=staff.id,
            can_manage_staff=False,
            can_manage_inventory=has_inventory_access(current_doctor),
            must_change_password=staff.must_change_password,
            scope=getattr(current_doctor, "_token_scope", "tenant"),
        )

    return DoctorMeResponse(
        id=current_doctor.id,
        full_name=current_doctor.full_name,
        email=current_doctor.email,
        phone=current_doctor.phone,
        avatar_url=current_doctor.avatar_url,
        speciality=current_doctor.speciality,
        qualification=current_doctor.qualification,
        registration_number=current_doctor.registration_number,
        bio=current_doctor.bio,
        onboarding_completed=current_doctor.onboarding_completed,
        auth_provider=current_doctor.auth_provider,
        email_verified=current_doctor.email_verified,
        email_verified_at=current_doctor.email_verified_at,
        tenant=TenantResponse.model_validate(current_doctor.tenant) if current_doctor.tenant else None,
        role="Clinic Admin",
        user_type="doctor",
        staff_id=None,
        can_manage_staff=True,
        can_manage_inventory=has_inventory_access(current_doctor),
        must_change_password=False,
        scope=getattr(current_doctor, "_token_scope", "tenant"),
    )


@router.post(
    "/change-password",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Change Password",
    description="Self-service endpoint for staff and doctors to update their account password.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def change_password(
    request: Request,
    response: Response,
    payload: ChangePasswordRequest,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Update current user password, clear must_change_password, and issue a fresh session."""
    auth_res = auth_service.change_password(
        db=db,
        current_doctor=current_doctor,
        new_password=payload.new_password,
        current_password=payload.current_password,
        request=request,
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/staff/reset-password",
    response_model=StaffCodeResetResponse,
    status_code=status.HTTP_200_OK,
    summary="Set or Reset Staff Password via One-Time Code",
    description="Public subdomain endpoint for staff members to set their initial password or reset a forgotten password using a clinic-issued 6-digit code.",
)
@limiter.limit(settings.RATE_LIMIT_STAFF_RESET)
def staff_reset_password_with_code(
    request: Request,
    payload: StaffCodeResetRequest,
    host_ctx: HostContext = Depends(resolve_host_tenant),
    db: Session = Depends(get_db),
) -> StaffCodeResetResponse:
    """Verify a 6-digit clinic reset code and update the staff member's password (subdomain only)."""
    return auth_service.reset_staff_password_with_code(
        db=db,
        username=payload.username,
        code=payload.code,
        new_password=payload.new_password,
        host_ctx=host_ctx,
        request=request,
    )


def save_user_avatar(
    file: UploadFile,
    current_doctor: Doctor,
    db: Session,
) -> dict[str, str]:
    """Validate, sanitize, store, and persist a personal avatar image for a staff member or clinic owner."""
    sanitized_bytes, ext, canonical_mime = validate_and_sanitize_image(
        file, max_bytes=DEFAULT_MAX_UPLOAD_BYTES
    )

    storage = get_storage()
    is_staff = getattr(current_doctor, "_is_staff", False)
    if is_staff:
        staff = current_doctor._current_staff
        filename = f"staff_{staff.id}_{uuid.uuid4().hex[:6]}{ext}"
    else:
        filename = f"avatar_{current_doctor.id}_{uuid.uuid4().hex[:6]}{ext}"
    storage_path = f"avatars/{filename}"

    storage.save_file(
        io.BytesIO(sanitized_bytes),
        destination_path=storage_path,
        content_type=canonical_mime,
    )
    file_url = storage.get_url(storage_path)

    if is_staff:
        staff_tenant_id = getattr(current_doctor, "_jwt_tenant_id", None) or staff.tenant_id
        staff.avatar_url = storage_path
        db.commit()
        set_db_tenant_context(db, staff_tenant_id)
        db.refresh(staff)
    else:
        current_doctor.avatar_url = storage_path
        db.commit()
        db.refresh(current_doctor)

    return {
        "message": "Profile image updated successfully.",
        "avatar_url": file_url,
    }


@router.post(
    "/avatar",
    status_code=status.HTTP_200_OK,
    summary="Upload Own Profile Avatar",
    description="Upload a personal profile image for the authenticated user (staff or clinic admin).",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def upload_my_avatar(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Allow any authenticated user (staff or clinic admin) to update only their own avatar_url."""
    res = save_user_avatar(file=file, current_doctor=current_doctor, db=db)
    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        invalidate_slug_cache(tenant.slug)
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)
    return res


@router.delete(
    "/avatar",
    status_code=status.HTTP_200_OK,
    summary="Remove Own Profile Avatar",
    description="Clear the personal profile image for the authenticated user (staff or clinic admin).",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def remove_my_avatar(
    request: Request,
    background_tasks: BackgroundTasks,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Clear only the authenticated user's own avatar_url."""
    if getattr(current_doctor, "_is_staff", False):
        staff = current_doctor._current_staff
        staff_tenant_id = getattr(current_doctor, "_jwt_tenant_id", None) or staff.tenant_id
        staff.avatar_url = None
        db.commit()
        set_db_tenant_context(db, staff_tenant_id)
        db.refresh(staff)
    else:
        current_doctor.avatar_url = None
        db.commit()
        db.refresh(current_doctor)

    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        invalidate_slug_cache(tenant.slug)
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)

    return {
        "message": "Profile image removed.",
        "avatar_url": None,
    }
