import uuid
from pathlib import Path
from typing import Optional
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, require_doctor_owner
from app.core.database import get_db
from app.core.storage import get_storage, normalize_storage_key, resolve_storage_url
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.schemas.profile import (
    ClinicSettingsResponse,
    ClinicSettingsUpdateRequest,
    DoctorProfileResponse,
    DoctorProfileUpdateRequest,
    ServicesConfig,
)

ALLOWED_IMAGE_EXTENSIONS: dict[str, str] = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
}
MAX_CLINIC_LOGO_BYTES = 2 * 1024 * 1024


def _has_valid_image_signature(header: bytes, content_type: str) -> bool:
    """Verify file magic bytes match the declared raster image MIME type."""
    if content_type == "image/png":
        return header.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return header.startswith(b"\xff\xd8\xff")
    if content_type == "image/webp":
        return len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WEBP"
    return False

router = APIRouter(prefix="/doctor", tags=["doctor"])


def _build_services_config(tenant: Optional[Tenant]) -> ServicesConfig:
    """Build ServicesConfig from a Tenant record with safe defaults."""
    return ServicesConfig(
        appointment=tenant.service_appointment if tenant else True,
        video_consultation=tenant.service_video_consultation if tenant else True,
        medicine_inventory=tenant.service_medicine_inventory if tenant else False,
        lab_reports=tenant.service_lab_reports if tenant else False,
    )


def _build_profile_response(doctor: Doctor) -> DoctorProfileResponse:
    tenant = doctor.tenant
    services = _build_services_config(tenant)

    return DoctorProfileResponse(
        id=doctor.id,
        email=doctor.email,
        full_name=doctor.full_name,
        phone=doctor.phone,
        avatar_url=doctor.avatar_url,
        app_icon_url=doctor.app_icon_url,
        speciality=doctor.speciality,
        bio=doctor.bio,
        onboarding_completed=doctor.onboarding_completed,
        tenant_id=tenant.id if tenant else None,
        tenant_slug=tenant.slug if tenant else None,
        clinic_name=tenant.clinic_name if tenant else None,
        location=tenant.location if tenant else None,
        services=services,
    )


@router.get("/profile", response_model=DoctorProfileResponse)
def get_doctor_profile(
    current_doctor: Doctor = Depends(require_doctor_owner),
) -> DoctorProfileResponse:
    """Retrieve full practice profile and services configuration for authenticated doctor owner."""
    return _build_profile_response(current_doctor)


@router.put("/profile", response_model=DoctorProfileResponse)
def update_doctor_profile(
    payload: DoctorProfileUpdateRequest,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> DoctorProfileResponse:
    """Update doctor profile details, clinic information, and enabled platform services."""
    if payload.full_name is not None:
        current_doctor.full_name = payload.full_name.strip()
    if payload.phone is not None:
        current_doctor.phone = payload.phone.strip()
    if payload.avatar_url is not None:
        current_doctor.avatar_url = payload.avatar_url.strip()
    if payload.app_icon_url is not None:
        current_doctor.app_icon_url = payload.app_icon_url.strip()
    if payload.speciality is not None:
        current_doctor.speciality = payload.speciality.strip()
    if payload.bio is not None:
        current_doctor.bio = payload.bio.strip()
    if payload.onboarding_completed is not None:
        current_doctor.onboarding_completed = payload.onboarding_completed
    else:
        # Saving profile automatically completes onboarding
        current_doctor.onboarding_completed = True

    tenant = current_doctor.tenant
    if tenant:
        if payload.clinic_name is not None:
            tenant.clinic_name = payload.clinic_name.strip()
        if payload.location is not None:
            tenant.location = payload.location.strip()

        if payload.services is not None:
            tenant.service_appointment = payload.services.appointment
            tenant.service_video_consultation = payload.services.video_consultation
            tenant.service_medicine_inventory = payload.services.medicine_inventory
            tenant.service_lab_reports = payload.services.lab_reports

    db.add(current_doctor)
    if tenant:
        db.add(tenant)
    db.commit()
    db.refresh(current_doctor)
    if tenant:
        db.refresh(tenant)

    return _build_profile_response(current_doctor)


@router.post("/avatar")
def upload_doctor_avatar(
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """Upload a custom avatar image for the authenticated doctor."""
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must be a valid image (PNG, JPG, or WebP).",
        )

    storage = get_storage()
    ext = Path(file.filename or "avatar.png").suffix or ".png"
    filename = f"avatar_{current_doctor.id}_{uuid.uuid4().hex[:6]}{ext}"
    storage_path = f"avatars/{filename}"

    storage.save_file(
        file.file,
        destination_path=storage_path,
        content_type=file.content_type,
    )
    file_url = storage.get_url(storage_path)

    current_doctor.avatar_url = file_url
    db.commit()
    db.refresh(current_doctor)

    return {
        "message": "Avatar successfully uploaded.",
        "avatar_url": file_url,
    }


def _build_clinic_settings_response(doctor: Doctor) -> ClinicSettingsResponse:
    tenant = doctor.tenant
    is_staff = bool(getattr(doctor, "_is_staff", False))
    services = _build_services_config(tenant)
    resolved_logo = (
        resolve_storage_url(tenant.clinic_logo_url, storage=get_storage())
        if tenant and tenant.clinic_logo_url
        else None
    )
    return ClinicSettingsResponse(
        tenant_id=tenant.id if tenant else None,
        tenant_slug=tenant.slug if tenant else None,
        clinic_name=tenant.clinic_name if tenant else None,
        location=tenant.location if tenant else None,
        clinic_phone=(
            tenant.clinic_phone
            if tenant and tenant.clinic_phone is not None
            else (None if is_staff else doctor.phone)
        ),
        clinic_email=(
            tenant.clinic_email
            if tenant and tenant.clinic_email is not None
            else (None if is_staff else doctor.email)
        ),
        clinic_bio=tenant.clinic_bio if tenant else None,
        clinic_logo_url=resolved_logo,
        services=services,
    )


@router.get("/clinic-settings", response_model=ClinicSettingsResponse)
def get_clinic_settings(
    current_doctor: Doctor = Depends(get_current_doctor),
) -> ClinicSettingsResponse:
    """Retrieve clinic-centric settings for the authenticated doctor or staff member."""
    return _build_clinic_settings_response(current_doctor)


@router.put("/clinic-settings", response_model=ClinicSettingsResponse)
def update_clinic_settings(
    payload: ClinicSettingsUpdateRequest,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> ClinicSettingsResponse:
    """Update clinic-centric settings without mutating doctor personal bio, app icon, or onboarding status."""
    tenant = current_doctor.tenant
    if not tenant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found for this account.",
        )

    previous_logo_key = (
        normalize_storage_key(tenant.clinic_logo_url)
        if tenant.clinic_logo_url
        else None
    )
    tenant_logo_prefix = f"clinic_logos/clinic_logo_{tenant.id}_"
    fields_set = payload.model_fields_set
    if "clinic_name" in fields_set:
        if payload.clinic_name is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Clinic name cannot be null.",
            )
        tenant.clinic_name = payload.clinic_name.strip()
    if "location" in fields_set:
        tenant.location = payload.location.strip() if payload.location is not None else None
    if "clinic_phone" in fields_set:
        tenant.clinic_phone = payload.clinic_phone.strip() if payload.clinic_phone is not None else None
    if "clinic_email" in fields_set:
        tenant.clinic_email = payload.clinic_email.strip() if payload.clinic_email is not None else None
    if "clinic_bio" in fields_set:
        tenant.clinic_bio = payload.clinic_bio.strip() if payload.clinic_bio is not None else None
    expected_logo_prefix = f"clinic_logos/clinic_logo_{tenant.id}_"
    if "clinic_logo_url" in fields_set:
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

    db.add(tenant)
    db.commit()
    db.refresh(tenant)

    if (
        "clinic_logo_url" in fields_set
        and previous_logo_key
        and previous_logo_key != tenant.clinic_logo_url
        and previous_logo_key.startswith(expected_logo_prefix)
    ):
        get_storage().delete_file(previous_logo_key)

    return _build_clinic_settings_response(current_doctor)


@router.post("/clinic-logo")
def upload_clinic_logo(
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(require_doctor_owner),
):
    """Upload a clinic logo image to storage without committing to DB until settings are saved."""
    tenant = current_doctor.tenant
    if not tenant:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found for this account.",
        )

    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in ALLOWED_IMAGE_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file must be a valid raster image (PNG, JPG, or WebP).",
        )

    file.file.seek(0, 2)
    size = file.file.tell()
    file.file.seek(0)
    if size == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file cannot be empty.",
        )
    if size > MAX_CLINIC_LOGO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Image file size must be less than 2MB.",
        )

    header = file.file.read(12)
    file.file.seek(0)
    if not _has_valid_image_signature(header, content_type):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File contents do not match a valid PNG, JPG, or WebP image.",
        )

    storage = get_storage()
    # Derive extension strictly from validated MIME type rather than untrusted filename
    ext = ALLOWED_IMAGE_EXTENSIONS[content_type]
    filename = f"clinic_logo_{tenant.id}_{uuid.uuid4().hex[:6]}{ext}"
    storage_path = f"clinic_logos/{filename}"

    storage.save_file(
        file.file,
        destination_path=storage_path,
        content_type=content_type,
    )
    file_url = storage.get_url(storage_path)

    return {
        "message": "Clinic logo uploaded. Save clinic settings to apply.",
        "clinic_logo_url": file_url,
        "storage_path": storage_path,
    }

