"""Pydantic v2 request and response schemas for the clinic patient registry."""

from datetime import date, datetime
import re
from typing import List, Literal, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

PatientAllergyStatus = Literal["UNASSESSED", "NKDA", "RECORDED"]
PatientGender = Literal["Male", "Female", "Other"]

_ALLOWED_GENDERS = ("Male", "Female", "Other")
_PHONE_NON_DIGIT_RE = re.compile(r"\D")


def _strip_optional_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    cleaned = str(value).strip()
    return cleaned or None


def _clean_tag_list(value: Optional[List[str]]) -> List[str]:
    if not value:
        return []
    cleaned: List[str] = []
    seen = set()
    for item in value:
        text = str(item).strip()
        if not text:
            continue
        key = text.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(text)
    return cleaned


def _validate_phone_digits(raw_phone: str) -> str:
    stripped = str(raw_phone).strip()
    digits = _PHONE_NON_DIGIT_RE.sub("", stripped)
    if len(digits) < 7 or len(digits) > 20:
        raise ValueError("phone must contain between 7 and 20 digits")
    return stripped


class PatientCreateRequest(BaseModel):
    """Payload to register a new patient in the active clinic."""

    full_name: str = Field(..., min_length=1, max_length=150)
    phone: str = Field(..., min_length=1, max_length=32)
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    age_years: Optional[int] = Field(None, ge=0, le=130)
    blood_group: Optional[str] = Field(None, max_length=10)
    address: Optional[str] = Field(None, max_length=2000)
    emergency_contact: Optional[str] = Field(None, max_length=150)
    allergies_status: PatientAllergyStatus = "UNASSESSED"
    allergies: List[str] = Field(default_factory=list, max_length=50)
    chronic_conditions: List[str] = Field(default_factory=list, max_length=50)
    medical_history_notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("full_name", mode="before")
    @classmethod
    def validate_full_name(cls, value: object) -> str:
        if value is None:
            raise ValueError("full_name is required")
        cleaned = str(value).strip()
        if not cleaned:
            raise ValueError("full_name must not be blank")
        return cleaned

    @field_validator("phone", mode="before")
    @classmethod
    def validate_phone(cls, value: object) -> str:
        if value is None:
            raise ValueError("phone is required")
        return _validate_phone_digits(str(value))

    @field_validator("gender", mode="before")
    @classmethod
    def validate_gender(cls, value: object) -> Optional[str]:
        cleaned = _strip_optional_text(None if value is None else str(value))
        if cleaned is not None and cleaned not in _ALLOWED_GENDERS:
            raise ValueError("gender must be Male, Female, or Other")
        return cleaned

    @field_validator("blood_group", "address", "emergency_contact", "medical_history_notes", mode="before")
    @classmethod
    def strip_optional_fields(cls, value: object) -> Optional[str]:
        return _strip_optional_text(None if value is None else str(value))

    @field_validator("allergies", "chronic_conditions", mode="before")
    @classmethod
    def clean_tag_lists(cls, value: object) -> List[str]:
        if value is None:
            return []
        if not isinstance(value, list):
            raise ValueError("must be a list of strings")
        return _clean_tag_list([str(item) for item in value])

    @model_validator(mode="after")
    def validate_allergy_invariant(self) -> "PatientCreateRequest":
        if self.allergies and self.allergies_status != "RECORDED":
            raise ValueError("allergies must be empty unless allergies_status is RECORDED")
        return self


class PatientUpdateRequest(BaseModel):
    """Partial update payload for a patient profile (enforces field-level RBAC via model_fields_set)."""

    full_name: Optional[str] = Field(None, min_length=1, max_length=150)
    phone: Optional[str] = Field(None, min_length=1, max_length=32)
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    age_years: Optional[int] = Field(None, ge=0, le=130)
    blood_group: Optional[str] = Field(None, max_length=10)
    address: Optional[str] = Field(None, max_length=2000)
    emergency_contact: Optional[str] = Field(None, max_length=150)
    allergies_status: Optional[PatientAllergyStatus] = None
    allergies: Optional[List[str]] = Field(None, max_length=50)
    chronic_conditions: Optional[List[str]] = Field(None, max_length=50)
    medical_history_notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("full_name", mode="before")
    @classmethod
    def validate_full_name(cls, value: object) -> str:
        if value is None:
            raise ValueError("full_name must not be null")
        cleaned = str(value).strip()
        if not cleaned:
            raise ValueError("full_name must not be blank")
        return cleaned

    @field_validator("phone", mode="before")
    @classmethod
    def validate_phone(cls, value: object) -> str:
        if value is None:
            raise ValueError("phone must not be null")
        return _validate_phone_digits(str(value))

    @field_validator("gender", mode="before")
    @classmethod
    def validate_gender(cls, value: object) -> Optional[str]:
        cleaned = _strip_optional_text(None if value is None else str(value))
        if cleaned is not None and cleaned not in _ALLOWED_GENDERS:
            raise ValueError("gender must be Male, Female, or Other")
        return cleaned

    @field_validator("blood_group", "address", "emergency_contact", "medical_history_notes", mode="before")
    @classmethod
    def strip_optional_fields(cls, value: object) -> Optional[str]:
        return _strip_optional_text(None if value is None else str(value))

    @field_validator("allergies", "chronic_conditions", mode="before")
    @classmethod
    def clean_tag_lists(cls, value: object) -> List[str]:
        if value is None:
            raise ValueError("list field must not be null")
        if not isinstance(value, list):
            raise ValueError("must be a list of strings")
        return _clean_tag_list([str(item) for item in value])

    @model_validator(mode="after")
    def validate_allergy_invariant(self) -> "PatientUpdateRequest":
        if (
            self.allergies
            and self.allergies_status is not None
            and self.allergies_status != "RECORDED"
        ):
            raise ValueError("allergies must be empty unless allergies_status is RECORDED")
        return self


class PatientLookupItem(BaseModel):
    """Lightweight non-clinical projection returned for booking lookup/prefill."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_code: str
    full_name: str
    phone: str
    age_years: Optional[int] = None
    date_of_birth: Optional[date] = None
    gender: Optional[str] = None
    blood_group: Optional[str] = None
    address: Optional[str] = None


class PatientLookupResponse(BaseModel):
    """Lookup response with matches and soft-duplicate indicator."""

    items: List[PatientLookupItem]
    has_exact_duplicate: bool


class PatientSummaryResponse(BaseModel):
    """Paginated patient row for the clinic admin directory."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_code: str
    full_name: str
    phone: str
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    age_years: Optional[int] = None
    blood_group: Optional[str] = None
    allergies_status: PatientAllergyStatus
    allergies: List[str]
    chronic_conditions: List[str]
    is_active: bool
    last_visit_date: Optional[date] = None
    has_open_draft: bool
    total_visits: int
    created_at: datetime


class PatientDirectoryStats(BaseModel):
    """Aggregate KPI counts for the clinic patient directory."""

    total_patients: int
    visits_today: int
    open_drafts_count: int


class PatientDirectoryResponse(BaseModel):
    """Paginated admin patient directory response."""

    items: List[PatientSummaryResponse]
    page: int
    page_size: int
    total: int
    stats: PatientDirectoryStats


class PatientDetailResponse(BaseModel):
    """Role-filtered patient profile response with caller capability flags."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    doctor_id: uuid.UUID
    patient_code: str
    full_name: str
    phone: str
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    age_years: Optional[int] = None
    blood_group: Optional[str] = None
    address: Optional[str] = None
    emergency_contact: Optional[str] = None
    allergies_status: PatientAllergyStatus
    allergies: List[str]
    chronic_conditions: List[str]
    medical_history_notes: Optional[str] = None
    is_active: bool
    created_by_id: Optional[uuid.UUID] = None
    created_at: datetime
    updated_at: datetime
    total_visits: int
    last_visit_date: Optional[date] = None
    has_open_draft: bool
    duplicate_warning: Optional[str] = None
    can_edit_demographics: bool
    can_edit_clinical_background: bool
    can_view_timeline: bool
    can_deactivate: bool
