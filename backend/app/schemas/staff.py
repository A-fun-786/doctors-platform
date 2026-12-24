import re
import uuid
from datetime import date, datetime
from typing import Optional, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from app.core.storage import resolve_storage_url
from app.models.staff import is_doctor_role

# Core Type Literals
StaffRole = Literal[
    "Doctor",
    "Nurse",
    "Receptionist",
    "Other",
]
StaffStatus = Literal["active", "on_leave", "inactive", "terminated"]
EmploymentType = Literal["full_time", "part_time", "contract", "shift"]

EMAIL_REGEX = re.compile(
    r"^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$"
)
PHONE_ALLOWED_CHARS_REGEX = re.compile(r"^\+?[0-9\s\-().]{7,25}$")
INDIAN_MOBILE_REGEX = re.compile(r"^[6-9]\d{9}$")
USERNAME_ALLOWED_CHARS_REGEX = re.compile(r"^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.-]+(?::\d{1,5})?)?$")


def validate_staff_username(val: Optional[str]) -> Optional[str]:
    """Validate and normalize staff User ID (supports name@clinicname.gosmartclinic.com or alphanumeric ID)."""
    if val is None:
        return None
    cleaned = str(val).strip().lower()
    if not cleaned:
        return None
    if not (3 <= len(cleaned) <= 150 and USERNAME_ALLOWED_CHARS_REGEX.match(cleaned)):
        raise ValueError("User ID must be 3 to 150 characters (e.g. name@clinicname.gosmartclinic.com).")
    return cleaned


def validate_staff_phone(val: Optional[str]) -> Optional[str]:
    """Validate staff mobile number: strict 10-digit Indian mobile (+91) or valid E.164 international number."""
    if val is None:
        return None
    cleaned = str(val).strip()
    if not cleaned:
        return None
    if not PHONE_ALLOWED_CHARS_REGEX.match(cleaned):
        raise ValueError("Phone number contains invalid characters. Use digits, +, -, and spaces.")
    digits = "".join(c for c in cleaned if c.isdigit())

    if not cleaned.startswith("+") or digits.startswith("91"):
        local_digits = digits[2:] if cleaned.startswith("+") else digits
        if len(local_digits) != 10:
            raise ValueError("Mobile number must be exactly 10 digits (e.g., +91 9876543210).")
        if not INDIAN_MOBILE_REGEX.match(local_digits):
            raise ValueError("Indian mobile numbers must be 10 digits starting with 6, 7, 8, or 9.")
        if len(set(local_digits)) == 1:
            raise ValueError("Phone number cannot consist of all identical digits.")
    else:
        if digits.startswith("0"):
            raise ValueError("Invalid international country code.")
        if len(digits) < 7 or len(digits) > 15:
            raise ValueError("International phone number must contain between 7 and 15 digits.")
        if len(set(digits)) == 1:
            raise ValueError("Phone number cannot consist of all identical digits.")
        cc_body = re.sub(r"^[^0-9]+", "", cleaned[1:])
        parts = re.split(r"[\s\-().]+", cc_body, maxsplit=1)
        if len(parts) == 2 and parts[1]:
            local_only = "".join(c for c in parts[1] if c.isdigit())
            has_repeated_local = len(local_only) >= 5 and len(set(local_only)) == 1
        else:
            has_repeated_local = any(
                len(digits) - cc_len >= 5 and len(set(digits[cc_len:])) == 1
                for cc_len in (1, 2, 3, 4)
            )
        if has_repeated_local:
            raise ValueError("Phone number cannot consist of all identical digits.")
    return cleaned


def validate_non_blank_text(val: Optional[str], field_name: str) -> Optional[str]:
    """Strip text and reject empty or whitespace-only values."""
    if val is None:
        return None
    cleaned = str(val).strip()
    if not cleaned:
        raise ValueError(f"{field_name} cannot be empty or whitespace only.")
    return cleaned


def normalize_optional_credential(val: Optional[str]) -> Optional[str]:
    """Strip whitespace from optional doctor credential strings; blank normalizes to None."""
    if val is None:
        return None
    if not isinstance(val, str):
        raise ValueError("Credential must be a string.")
    cleaned = val.strip()
    return cleaned if cleaned else None


def validate_staff_email(val: Optional[str]) -> Optional[str]:
    """Validate email ensuring proper RFC format when provided."""
    if val is None:
        return None
    cleaned = str(val).strip().lower()
    if not cleaned:
        return None
    if not EMAIL_REGEX.match(cleaned):
        raise ValueError("Invalid email address format (e.g. name@example.com).")
    return cleaned


# ---------------------------------------------------------------------------
# Staff Member Schemas
# ---------------------------------------------------------------------------
class StaffMemberCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(..., min_length=1, max_length=120)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, min_length=5, max_length=30)
    role: str = Field(..., min_length=1, max_length=50)
    speciality: Optional[str] = Field(None, max_length=100, description="Mandatory medical speciality for doctors (e.g. Cardiologist, General Physician)")
    qualification: Optional[str] = Field(None, max_length=120)
    registration_number: Optional[str] = Field(None, max_length=80)
    department: str = Field("Clinical", max_length=50)
    employment_type: EmploymentType = "full_time"
    status: StaffStatus = "active"
    joining_date: Optional[date] = None
    base_salary_paise: int = Field(0, ge=0)
    emergency_contact: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = None

    # Authentication & Access Control
    username: Optional[str] = Field(None, min_length=3, max_length=150, description="Optional custom User ID (e.g. name@clinicname.gosmartclinic.com). If omitted, automatically generated from staff name and clinic.")
    can_login: bool = False
    can_manage_inventory: bool = False

    @field_validator("full_name", "role", "department", mode="before")
    @classmethod
    def check_non_blank_fields(cls, v, info):
        return validate_non_blank_text(v, info.field_name)

    @field_validator("username", mode="before")
    @classmethod
    def check_username(cls, v):
        return validate_staff_username(v)

    @field_validator("phone", mode="before")
    @classmethod
    def check_phone(cls, v):
        return validate_staff_phone(v)

    @field_validator("email", mode="before")
    @classmethod
    def check_email(cls, v):
        return validate_staff_email(v)

    @field_validator("qualification", "registration_number", mode="before")
    @classmethod
    def check_credentials(cls, v):
        return normalize_optional_credential(v)

    @model_validator(mode="after")
    def validate_doctor_speciality(self):
        if self.role is not None:
            if is_doctor_role(self.role):
                if not self.speciality or not self.speciality.strip():
                    self.speciality = "General Physician"
                else:
                    self.speciality = self.speciality.strip()
            else:
                if not self.speciality:
                    self.speciality = None
                else:
                    self.speciality = self.speciality.strip()
                self.qualification = None
                self.registration_number = None
        elif self.speciality:
            self.speciality = self.speciality.strip()
        return self


class StaffMemberUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: Optional[str] = Field(None, min_length=1, max_length=120)
    email: Optional[str] = Field(None, max_length=255)
    phone: Optional[str] = Field(None, min_length=5, max_length=30)
    role: Optional[str] = Field(None, min_length=1, max_length=50)
    speciality: Optional[str] = Field(None, max_length=100)
    qualification: Optional[str] = Field(None, max_length=120)
    registration_number: Optional[str] = Field(None, max_length=80)
    department: Optional[str] = Field(None, max_length=50)
    employment_type: Optional[EmploymentType] = None
    status: Optional[StaffStatus] = None
    joining_date: Optional[date] = None
    base_salary_paise: Optional[int] = Field(None, ge=0)
    emergency_contact: Optional[str] = Field(None, max_length=100)
    notes: Optional[str] = None

    # Authentication & Access Control
    username: Optional[str] = Field(None, min_length=3, max_length=150)
    can_login: Optional[bool] = None
    can_manage_inventory: Optional[bool] = None

    @field_validator("full_name", "role", "department", mode="before")
    @classmethod
    def check_non_blank_fields(cls, v, info):
        return validate_non_blank_text(v, info.field_name)

    @field_validator("username", mode="before")
    @classmethod
    def check_username(cls, v):
        return validate_staff_username(v)

    @field_validator("phone", mode="before")
    @classmethod
    def check_phone(cls, v):
        if v is None:
            return None
        return validate_staff_phone(v)

    @field_validator("email", mode="before")
    @classmethod
    def check_email(cls, v):
        return validate_staff_email(v)

    @field_validator("qualification", "registration_number", mode="before")
    @classmethod
    def check_credentials(cls, v):
        return normalize_optional_credential(v)

    @model_validator(mode="after")
    def validate_doctor_speciality(self):
        if self.role is not None:
            if is_doctor_role(self.role):
                if not self.speciality or not self.speciality.strip():
                    self.speciality = "General Physician"
                else:
                    self.speciality = self.speciality.strip()
            else:
                if not self.speciality:
                    self.speciality = None
                else:
                    self.speciality = self.speciality.strip()
                self.qualification = None
                self.registration_number = None
        elif self.speciality:
            self.speciality = self.speciality.strip()
        return self


class StaffMemberResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    doctor_id: uuid.UUID
    full_name: str
    username: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    role: str
    speciality: Optional[str] = None
    qualification: Optional[str] = None
    registration_number: Optional[str] = None
    department: str
    employment_type: str
    status: str
    joining_date: date
    base_salary_paise: Optional[int] = None
    emergency_contact: Optional[str] = None
    notes: Optional[str] = None
    avatar_url: Optional[str] = None
    can_login: bool = False
    can_manage_inventory: bool = False
    has_password: bool = False
    must_change_password: bool = False
    last_login_at: Optional[datetime] = None
    token_version: int = 1
    created_at: datetime
    updated_at: datetime

    @field_validator("avatar_url", mode="after")
    @classmethod
    def resolve_avatar_url(cls, v: Optional[str]) -> Optional[str]:
        return resolve_storage_url(v, prefix="avatars/")


class StaffSelfPasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=6, max_length=100)


class StaffSummaryMetricsResponse(BaseModel):
    total_staff: int
    active_staff: int
    doctors_count: int
    departments_count: int


class StaffResetCodeResponse(BaseModel):
    code: str
    expires_at: int
    step_seconds: int


class StaffSuggestUsernameResponse(BaseModel):
    username: str
