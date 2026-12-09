import io
import uuid
from urllib.parse import urlparse
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor
from app.core.cache import invalidate_slug_cache, trigger_public_clinic_revalidation
from app.core.config import get_settings
from app.core.database import get_db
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
)
from app.services.auth_service import auth_service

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


def _extract_origin(raw_url: str) -> str:
    parsed = urlparse((raw_url or "").strip())
    if not parsed.scheme or not parsed.netloc:
        return ""
    return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"


def _validate_cookie_csrf(request: Request) -> None:
    """
    Validate Origin/Referer/Sec-Fetch-Site and custom-header CSRF protections
    for cookie-authenticated POST /auth/refresh and /auth/logout routes.
    """
    cfg = get_settings()
    allowed_origins = {
        o for o in (_extract_origin(val) for val in [*cfg.CORS_ORIGINS, cfg.FRONTEND_URL]) if o
    }
    host = (request.headers.get("host") or "").strip().lower()
    if host:
        allowed_origins.add(f"{request.url.scheme.lower()}://{host}")
    if request.url.netloc:
        allowed_origins.add(f"{request.url.scheme.lower()}://{request.url.netloc.lower()}")

    has_custom_header = bool(
        request.headers.get("x-requested-with")
        or request.headers.get("x-request-id")
        or request.headers.get("x-session-id")
    )
    sec_fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()
    raw_origin = request.headers.get("origin")
    raw_referer = request.headers.get("referer")

    if sec_fetch_site == "cross-site":
        origin_norm = _extract_origin(raw_origin or "")
        if not (origin_norm and origin_norm in allowed_origins and has_custom_header):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cross-site request blocked by CSRF protection.",
            )

    if raw_origin is not None:
        origin_norm = _extract_origin(raw_origin)
        if not origin_norm or origin_norm not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid request origin.",
            )
    elif raw_referer is not None:
        referer_norm = _extract_origin(raw_referer)
        if not referer_norm or referer_norm not in allowed_origins:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Invalid request referer.",
            )
    elif cfg.COOKIE_SAMESITE == "none" and not has_custom_header:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing Origin or CSRF custom header for SameSite=None cookie request.",
        )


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
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate or register doctor using Google ID token."""
    auth_res = auth_service.authenticate_google(db=db, credential=payload.credential)
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Doctor Email Registration",
    description="Register a new doctor account with email and password. Automatically creates isolated tenant workspace.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def email_register(
    request: Request,
    response: Response,
    payload: EmailRegisterRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Register doctor using email and password."""
    result = auth_service.register_email(
        db=db,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        phone=payload.phone,
        background_tasks=background_tasks,
    )
    # Close request DB session before FastAPI runs BackgroundTasks so slow email I/O never holds a pool connection
    db.close()
    return _attach_auth_cookies(response, result)


@router.post(
    "/login",
    response_model=AuthResponse,
    status_code=status.HTTP_200_OK,
    summary="Unified Portal Login",
    description="Authenticate an administrator (via email) or staff member (via clinic-assigned User ID) with password.",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def email_login(
    request: Request,
    response: Response,
    payload: EmailLoginRequest,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate doctor using email and password."""
    auth_res = auth_service.login_email(
        db=db,
        email=payload.email,
        password=payload.password,
        portal_type=payload.portal_type,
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
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Verify email using OTP code or URL-safe token."""
    raw_code = (payload.code or payload.token or "").strip()
    auth_res = auth_service.verify_email(
        db=db,
        raw_code_or_token=raw_code,
        email=payload.email,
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
    db: Session = Depends(get_db),
) -> VerificationMessageResponse:
    """Resend email verification token/OTP."""
    result = auth_service.resend_verification(
        db=db,
        email=payload.email,
        background_tasks=background_tasks,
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
    db: Session = Depends(get_db),
) -> ForgotPasswordResponse:
    """Send password reset OTP and magic link if account exists."""
    result = auth_service.forgot_password(
        db=db,
        email=payload.email,
        background_tasks=background_tasks,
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
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Reset password using OTP code or URL-safe token."""
    raw_code = (payload.code or payload.token or "").strip()
    auth_res = auth_service.reset_password(
        db=db,
        raw_code_or_token=raw_code,
        email=payload.email,
        new_password=payload.new_password,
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
    db: Session = Depends(get_db),
) -> RefreshSessionResponse:
    """Rotate HttpOnly refresh token and issue fresh session cookies."""
    _validate_cookie_csrf(request)
    raw_refresh = request.cookies.get(get_settings().REFRESH_COOKIE_NAME)
    try:
        auth_res = auth_service.refresh_session(db=db, raw_refresh_token=raw_refresh)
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
    description="Revoke the active refresh token family and clear HttpOnly auth cookies.",
)
def logout_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> LogoutResponse:
    """Revoke refresh family and clear auth cookies."""
    _validate_cookie_csrf(request)
    raw_refresh = request.cookies.get(get_settings().REFRESH_COOKIE_NAME)
    auth_service.logout_session(db=db, raw_refresh_token=raw_refresh)
    clear_auth_cookies(response)
    return LogoutResponse(message="Logged out successfully.")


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
            bio=staff.notes,
            onboarding_completed=True,
            auth_provider="email",
            tenant=TenantResponse.model_validate(current_doctor.tenant) if current_doctor.tenant else None,
            role=staff.role,
            user_type="staff",
            staff_id=staff.id,
            can_manage_staff=False,
            must_change_password=staff.must_change_password,
        )

    return DoctorMeResponse(
        id=current_doctor.id,
        full_name=current_doctor.full_name,
        email=current_doctor.email,
        phone=current_doctor.phone,
        avatar_url=current_doctor.avatar_url,
        speciality=current_doctor.speciality,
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
        must_change_password=False,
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
    )
    return _attach_auth_cookies(response, auth_res)


@router.post(
    "/staff/reset-password",
    response_model=StaffCodeResetResponse,
    status_code=status.HTTP_200_OK,
    summary="Set or Reset Staff Password via One-Time Code",
    description="Public endpoint for staff members to set their initial password or reset a forgotten password using a clinic-issued 6-digit code.",
)
@limiter.limit(settings.RATE_LIMIT_STAFF_RESET)
def staff_reset_password_with_code(
    request: Request,
    payload: StaffCodeResetRequest,
    db: Session = Depends(get_db),
) -> StaffCodeResetResponse:
    """Verify a 6-digit clinic reset code and update the staff member's password."""
    return auth_service.reset_staff_password_with_code(
        db=db,
        username=payload.username,
        code=payload.code,
        new_password=payload.new_password,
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
        staff.avatar_url = storage_path
        db.commit()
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
        staff.avatar_url = None
        db.commit()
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
