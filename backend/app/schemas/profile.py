import re
import uuid
from urllib.parse import unquote, urlparse
from typing import Optional, Dict, Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from pydantic import BaseModel, ConfigDict, Field, field_validator
from app.core.storage import resolve_storage_url
from app.schemas.auth import validate_email_id

CLINIC_PHONE_REGEX = re.compile(r"^[0-9+()\s-]*$")
VitalsTempUnit = Literal["F", "C"]
RxPaperSize = Literal["A4", "A5"]
RxLetterheadMode = Literal["digital", "preprinted"]
MAX_RX_LETTERHEAD_TOP_MARGIN_MM = 120


class ServicesConfig(BaseModel):
    """Platform services configured for the practice."""
    appointment: bool = True
    video_consultation: bool = True
    medicine_inventory: bool = False
    lab_reports: bool = False


class DoctorProfileResponse(BaseModel):
    """Full authenticated doctor profile and practice settings."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    full_name: str
    phone: Optional[str] = None
    avatar_url: Optional[str] = None
    app_icon_url: Optional[str] = None
    speciality: Optional[str] = None
    qualification: Optional[str] = None
    registration_number: Optional[str] = None
    bio: Optional[str] = None
    onboarding_completed: bool = False
    
    # Practice / Tenant workspace info
    tenant_id: Optional[uuid.UUID] = None
    tenant_slug: Optional[str] = None
    clinic_name: Optional[str] = None
    location: Optional[str] = None
    services: ServicesConfig

    @field_validator("avatar_url", mode="after")
    @classmethod
    def resolve_avatar_url(cls, v: Optional[str]) -> Optional[str]:
        return resolve_storage_url(v, prefix="avatars/")

    @field_validator("app_icon_url", mode="after")
    @classmethod
    def resolve_app_icon_url(cls, v: Optional[str]) -> Optional[str]:
        return resolve_storage_url(v, prefix="icons/")


class DoctorProfileUpdateRequest(BaseModel):
    """Payload to update doctor profile, clinic, and enabled services."""
    full_name: Optional[str] = None
    phone: Optional[str] = None
    avatar_url: Optional[str] = None
    app_icon_url: Optional[str] = None
    speciality: Optional[str] = None
    qualification: Optional[str] = Field(default=None, max_length=120)
    registration_number: Optional[str] = Field(default=None, max_length=80)
    bio: Optional[str] = None
    clinic_name: Optional[str] = None
    location: Optional[str] = None
    services: Optional[ServicesConfig] = None
    onboarding_completed: Optional[bool] = None

    @field_validator("qualification", "registration_number", mode="before")
    @classmethod
    def normalize_optional_credential(cls, v: Any) -> Optional[str]:
        if v is None:
            return None
        if not isinstance(v, str):
            raise ValueError("Credential must be a string.")
        cleaned = v.strip()
        return cleaned if cleaned else None

    @field_validator("avatar_url", "app_icon_url", mode="after")
    @classmethod
    def validate_safe_asset_url(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return ""
        lowered = cleaned.lower()
        if lowered.startswith(("https://", "http://")):
            return cleaned
        if cleaned.startswith("/") and not cleaned.startswith("//"):
            return cleaned
        raise ValueError("Asset URL must be a valid http(s):// URL or a root-relative /path.")


class ClinicSettingsResponse(BaseModel):
    """Clinic-centric settings shared across clinic owner and staff members."""
    model_config = ConfigDict(from_attributes=True)

    tenant_id: Optional[uuid.UUID] = None
    tenant_slug: Optional[str] = None
    clinic_name: Optional[str] = None
    location: Optional[str] = None
    clinic_phone: Optional[str] = None
    clinic_email: Optional[str] = None
    clinic_bio: Optional[str] = None
    clinic_logo_url: Optional[str] = None
    services: ServicesConfig
    timezone: str = "Asia/Kolkata"
    vitals_temp_unit: VitalsTempUnit = "F"
    rx_paper_size: RxPaperSize = "A4"
    rx_letterhead_mode: RxLetterheadMode = "digital"
    rx_letterhead_top_margin_mm: int = 35


class ClinicSettingsUpdateRequest(BaseModel):
    """
    Partial update payload for clinic-centric settings (owner only).

    Note: Sending an empty string ("") for clinic_phone or clinic_email
    explicitly clears the clinic override without falling back to the owner
    doctor's personal phone/email, whereas null restores fallback behavior.
    """
    clinic_name: Optional[str] = Field(default=None, max_length=255)
    location: Optional[str] = Field(default=None, max_length=500)
    clinic_phone: Optional[str] = Field(default=None, max_length=50)
    clinic_email: Optional[str] = Field(default=None, max_length=255)
    clinic_bio: Optional[str] = Field(default=None, max_length=500)
    clinic_logo_url: Optional[str] = Field(default=None, max_length=1000)
    timezone: Optional[str] = Field(default=None, max_length=64)
    vitals_temp_unit: Optional[VitalsTempUnit] = None
    rx_paper_size: Optional[RxPaperSize] = None
    rx_letterhead_mode: Optional[RxLetterheadMode] = None
    rx_letterhead_top_margin_mm: Optional[int] = Field(
        default=None, ge=0, le=MAX_RX_LETTERHEAD_TOP_MARGIN_MM
    )

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Timezone cannot be empty or whitespace.")
        try:
            ZoneInfo(cleaned)
        except (ZoneInfoNotFoundError, ValueError, KeyError) as exc:
            raise ValueError(f"Invalid IANA timezone: '{cleaned}'.") from exc
        return cleaned

    @field_validator("rx_letterhead_top_margin_mm", mode="before")
    @classmethod
    def reject_bool_margin(cls, v: Any) -> Any:
        if isinstance(v, bool):
            raise ValueError("Letterhead top margin must be an integer, not a boolean.")
        return v

    @field_validator("clinic_name")
    @classmethod
    def validate_clinic_name_not_blank(cls, v: Optional[str]) -> Optional[str]:
        if v is not None and not v.strip():
            raise ValueError("Clinic name cannot be empty or whitespace.")
        return v.strip() if v is not None else None

    @field_validator("clinic_phone")
    @classmethod
    def validate_clinic_phone(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return ""
        if not CLINIC_PHONE_REGEX.match(cleaned) or not any(ch.isdigit() for ch in cleaned):
            raise ValueError("Clinic phone must contain digits and valid phone characters only.")
        return cleaned

    @field_validator("clinic_email")
    @classmethod
    def validate_clinic_email(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return ""
        return validate_email_id(cleaned)

    @field_validator("clinic_logo_url")
    @classmethod
    def validate_clinic_logo_url(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return ""
        if any(ch.isspace() for ch in cleaned):
            raise ValueError("Clinic logo URL must be a valid upload path or HTTP(S) URL.")
        decoded = unquote(cleaned)
        if "\\" in decoded or ".." in decoded.split("/"):
            raise ValueError("Clinic logo URL must be a valid upload path or HTTP(S) URL.")
        if cleaned.startswith("/uploads/clinic_logos/") and len(cleaned) > len("/uploads/clinic_logos/"):
            return cleaned
        if cleaned.startswith("clinic_logos/") and len(cleaned) > len("clinic_logos/"):
            return cleaned
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() in {"http", "https"} and bool(parsed.netloc):
            return cleaned
        raise ValueError("Clinic logo URL must be a valid upload path or HTTP(S) URL.")


class PublicDoctorProfileResponse(BaseModel):
    """Sanitized public practice information for the patient-facing webpage."""
    full_name: str
    avatar_url: Optional[str] = None
    speciality: Optional[str] = None
    bio: Optional[str] = None
    clinic_name: Optional[str] = None
    location: Optional[str] = None
    slug: str
    services: ServicesConfig

    @field_validator("avatar_url", mode="after")
    @classmethod
    def resolve_avatar_url(cls, v: Optional[str]) -> Optional[str]:
        return resolve_storage_url(v, prefix="avatars/")


class AppointmentBookingRequest(BaseModel):
    """Patient appointment booking payload."""
    patient_name: str = Field(..., min_length=2)
    patient_email: Optional[str] = None
    patient_phone: str = Field(..., min_length=7)
    appointment_date: str
    appointment_time: str
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    appointment_type: str = "in_clinic"  # "in_clinic" | "video_consultation"
    notes: Optional[str] = None
    staff_id: Optional[str] = None


class AppointmentBookingResponse(BaseModel):
    booking_id: str
    appointment_id: Optional[str] = None
    staff_id: Optional[str] = None
    staff_name: Optional[str] = None
    status: str
    message: str
    details: Dict[str, Any]


class ReportUploadRequest(BaseModel):
    """Patient lab report upload payload."""
    patient_name: str = Field(..., min_length=2)
    patient_phone: str = Field(..., min_length=7)
    report_type: str
    file_name: str
    notes: Optional[str] = None


class ReportUploadResponse(BaseModel):
    report_id: str
    status: str
    message: str


class MedicineOrderRequest(BaseModel):
    """Patient medicine order / refill request payload."""
    patient_name: str = Field(..., min_length=2)
    patient_phone: str = Field(..., min_length=7)
    delivery_address: str = Field(..., min_length=5)
    medicines: str = Field(..., min_length=2)
    prescription_note: Optional[str] = None


class MedicineOrderResponse(BaseModel):
    order_id: str
    status: str
    message: str
