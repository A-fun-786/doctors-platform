import uuid
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_doctor, require_doctor_owner
from app.api.routes.auth import save_user_avatar
from app.core.cache import invalidate_slug_cache, trigger_public_clinic_revalidation
from app.core.database import get_db
from app.core.storage import get_storage, normalize_storage_key, resolve_storage_url
from app.core.uploads import validate_and_sanitize_image
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.schemas.profile import (
    ClinicSettingsResponse,
    ClinicSettingsUpdateRequest,
    DoctorProfileResponse,
    DoctorProfileUpdateRequest,
    ServicesConfig,
)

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
        qualification=doctor.qualification,
        registration_number=doctor.registration_number,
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
    background_tasks: BackgroundTasks,
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
) -> DoctorProfileResponse:
    """Update doctor profile details, clinic information, and enabled platform services."""
    if payload.full_name is not None:
        current_doctor.full_name = payload.full_name.strip()
    if payload.phone is not None:
        current_doctor.phone = payload.phone.strip()
    if payload.avatar_url is not None:
        current_doctor.avatar_url = normalize_storage_key(payload.avatar_url.strip(), prefix="avatars/") or ""
    if payload.app_icon_url is not None:
        current_doctor.app_icon_url = normalize_storage_key(payload.app_icon_url.strip(), prefix="icons/") or ""
    if payload.speciality is not None:
        current_doctor.speciality = payload.speciality.strip()
    profile_fields_set = payload.model_fields_set
    if "qualification" in profile_fields_set:
        current_doctor.qualification = payload.qualification
    if "registration_number" in profile_fields_set:
        current_doctor.registration_number = payload.registration_number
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
        invalidate_slug_cache(tenant.slug)
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)

    return _build_profile_response(current_doctor)


@router.post("/avatar", deprecated=True)
def upload_doctor_avatar(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    current_doctor: Doctor = Depends(require_doctor_owner),
    db: Session = Depends(get_db),
):
    """Upload a custom avatar image for the authenticated clinic owner (delegates to /auth/avatar)."""
    res = save_user_avatar(file=file, current_doctor=current_doctor, db=db)
    tenant = getattr(current_doctor, "tenant", None)
    if tenant and tenant.slug:
        invalidate_slug_cache(tenant.slug)
        background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)
    return res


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
        timezone=tenant.timezone if tenant and tenant.timezone else "Asia/Kolkata",
        vitals_temp_unit=tenant.vitals_temp_unit if tenant and tenant.vitals_temp_unit else "F",
        rx_paper_size=tenant.rx_paper_size if tenant and tenant.rx_paper_size else "A4",
        rx_letterhead_mode=tenant.rx_letterhead_mode if tenant and tenant.rx_letterhead_mode else "digital",
        rx_letterhead_top_margin_mm=(
            tenant.rx_letterhead_top_margin_mm
            if tenant and tenant.rx_letterhead_top_margin_mm is not None
            else 35
        ),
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
    background_tasks: BackgroundTasks,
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
    fields_set = payload.model_fields_set
    if "clinic_name" in fields_set:
        if payload.clinic_name is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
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

    non_null_emr_fields = (
        ("timezone", "Timezone"),
        ("vitals_temp_unit", "Vitals temperature unit"),
        ("rx_paper_size", "Prescription paper size"),
        ("rx_letterhead_mode", "Prescription letterhead mode"),
        ("rx_letterhead_top_margin_mm", "Prescription letterhead top margin"),
    )
    for field_name, label in non_null_emr_fields:
        if field_name in fields_set:
            value = getattr(payload, field_name)
            if value is None:
                raise HTTPException(
                    status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                    detail=f"{label} cannot be null.",
                )
            setattr(tenant, field_name, value)

    db.add(tenant)
    db.commit()
    db.refresh(tenant)
    invalidate_slug_cache(tenant.slug)
    background_tasks.add_task(trigger_public_clinic_revalidation, tenant.slug)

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
        "message": "Clinic logo uploaded. Save clinic settings to apply.",
        "clinic_logo_url": file_url,
        "storage_path": storage_path,
    }

