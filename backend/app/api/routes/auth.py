import io
import uuid
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor
from app.core.config import get_settings
from app.core.database import get_db
from app.core.logging import get_logger
from app.core.rate_limit import limiter
from app.core.storage import get_storage
from app.models.doctor import Doctor
from app.schemas.auth import (
    GoogleAuthRequest,
    EmailRegisterRequest,
    EmailLoginRequest,
    ChangePasswordRequest,
    StaffCodeResetRequest,
    StaffCodeResetResponse,
    AuthResponse,
    DoctorMeResponse,
    TenantResponse,
)
from app.services.auth_service import auth_service

router = APIRouter(prefix="/auth", tags=["Authentication"])
settings = get_settings()
logger = get_logger("auth")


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
    payload: GoogleAuthRequest,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate or register doctor using Google ID token."""
    return auth_service.authenticate_google(db=db, credential=payload.credential)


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
    payload: EmailRegisterRequest,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Register doctor using email and password."""
    return auth_service.register_email(
        db=db,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        phone=payload.phone,
    )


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
    payload: EmailLoginRequest,
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Authenticate doctor using email and password."""
    return auth_service.login_email(
        db=db,
        email=payload.email,
        password=payload.password,
        portal_type=payload.portal_type,
    )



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
    payload: ChangePasswordRequest,
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
) -> AuthResponse:
    """Update current user password, clear must_change_password, and issue a fresh session."""
    return auth_service.change_password(
        db=db,
        current_doctor=current_doctor,
        new_password=payload.new_password,
        current_password=payload.current_password,
    )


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


MAX_AVATAR_BYTES = 2 * 1024 * 1024
ALLOWED_AVATAR_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}


def _has_valid_avatar_signature(header: bytes, content_type: str) -> bool:
    """Verify file magic bytes match the declared raster image MIME type."""
    if content_type == "image/png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return header.startswith(b"\xff\xd8\xff")
    if content_type == "image/webp":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    return False


def save_user_avatar(
    file: UploadFile,
    current_doctor: Doctor,
    db: Session,
) -> dict[str, str]:
    """Validate, store, and persist a personal avatar image for a staff member or clinic owner."""
    content_type = (file.content_type or "").lower()
    if content_type not in ALLOWED_AVATAR_TYPES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must be a valid image (PNG, JPG, or WebP).",
        )

    raw_bytes = file.file.read(MAX_AVATAR_BYTES + 1)
    if len(raw_bytes) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Profile image must be 2 MB or smaller.",
        )
    if not _has_valid_avatar_signature(raw_bytes[:12], content_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File contents do not match the declared image format.",
        )

    storage = get_storage()
    ext = ALLOWED_AVATAR_TYPES[content_type]
    is_staff = getattr(current_doctor, "_is_staff", False)
    if is_staff:
        staff = current_doctor._current_staff
        filename = f"staff_{staff.id}_{uuid.uuid4().hex[:6]}{ext}"
    else:
        filename = f"avatar_{current_doctor.id}_{uuid.uuid4().hex[:6]}{ext}"
    storage_path = f"avatars/{filename}"

    storage.save_file(
        io.BytesIO(raw_bytes),
        destination_path=storage_path,
        content_type=content_type,
    )
    file_url = storage.get_url(storage_path)

    if is_staff:
        staff.avatar_url = file_url
        db.commit()
        db.refresh(staff)
    else:
        current_doctor.avatar_url = file_url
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
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(get_current_doctor),
    db: Session = Depends(get_db),
):
    """Allow any authenticated user (staff or clinic admin) to update only their own avatar_url."""
    return save_user_avatar(file=file, current_doctor=current_doctor, db=db)


@router.delete(
    "/avatar",
    status_code=status.HTTP_200_OK,
    summary="Remove Own Profile Avatar",
    description="Clear the personal profile image for the authenticated user (staff or clinic admin).",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def remove_my_avatar(
    request: Request,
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

    return {
        "message": "Profile image removed.",
        "avatar_url": None,
    }
