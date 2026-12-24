"""Pydantic v2 request and response schemas for EMR encounters, vitals, walk-ins, and amendments."""

from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Literal, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


EncounterVisitType = Literal["APPOINTMENT", "WALK_IN"]
EncounterStatus = Literal["DRAFT", "LOCKED", "AMENDED", "VOIDED"]
TemperatureUnit = Literal["C", "F"]

_MIN_TEMP_C = Decimal("25.0")
_MAX_TEMP_C = Decimal("45.0")
_MIN_TEMP_F = Decimal("77.0")
_MAX_TEMP_F = Decimal("113.0")
_MIN_HEIGHT_CM = Decimal("20")
_MAX_BMI = Decimal("999.99")


def _quantize_2dp(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class EncounterCreateRequest(BaseModel):
    """Request payload to create (or idempotently retrieve) an EMR encounter."""

    visit_type: EncounterVisitType
    appointment_id: Optional[uuid.UUID] = None
    patient_id: Optional[uuid.UUID] = None
    attending_staff_id: Optional[uuid.UUID] = None
    visit_date: Optional[date] = None

    @model_validator(mode="after")
    def _validate_visit_type_fields(self) -> "EncounterCreateRequest":
        if self.visit_type == "APPOINTMENT":
            if self.appointment_id is None:
                raise ValueError("appointment_id is required when visit_type is APPOINTMENT.")
        elif self.visit_type == "WALK_IN":
            if self.appointment_id is not None:
                raise ValueError("appointment_id must be omitted when visit_type is WALK_IN.")
            if self.patient_id is None:
                raise ValueError("patient_id is required when visit_type is WALK_IN.")
        return self


class VitalsUpsertRequest(BaseModel):
    """Request payload to create or update vitals on a DRAFT encounter."""

    bp_systolic: Optional[int] = Field(None, ge=40, le=300)
    bp_diastolic: Optional[int] = Field(None, ge=20, le=200)
    pulse_bpm: Optional[int] = Field(None, ge=20, le=260)
    temperature_c: Optional[Decimal] = Field(None, ge=_MIN_TEMP_C, le=_MAX_TEMP_C)
    temperature: Optional[Decimal] = None
    temperature_unit: Optional[TemperatureUnit] = None
    spo2_pct: Optional[int] = Field(None, ge=0, le=100)
    weight_kg: Optional[Decimal] = Field(None, gt=Decimal("0"), le=Decimal("500"))
    height_cm: Optional[Decimal] = Field(None, ge=_MIN_HEIGHT_CM, le=Decimal("300"))
    respiratory_rate: Optional[int] = Field(None, ge=4, le=80)

    @model_validator(mode="after")
    def _validate_vitals(self) -> "VitalsUpsertRequest":
        if (
            self.bp_systolic is not None
            and self.bp_diastolic is not None
            and self.bp_systolic <= self.bp_diastolic
        ):
            raise ValueError("bp_systolic must be greater than bp_diastolic.")

        if self.temperature_c is not None and self.temperature is not None:
            raise ValueError("Provide either temperature_c or temperature, not both.")

        if self.temperature is not None:
            unit = self.temperature_unit or "C"
            if unit == "F":
                if self.temperature < _MIN_TEMP_F or self.temperature > _MAX_TEMP_F:
                    raise ValueError(
                        f"temperature in °F must be between {_MIN_TEMP_F} and {_MAX_TEMP_F}."
                    )
                converted = (self.temperature - Decimal("32")) * Decimal("5") / Decimal("9")
                self.temperature_c = _quantize_2dp(converted)
            else:
                if self.temperature < _MIN_TEMP_C or self.temperature > _MAX_TEMP_C:
                    raise ValueError(
                        f"temperature in °C must be between {_MIN_TEMP_C} and {_MAX_TEMP_C}."
                    )
                self.temperature_c = _quantize_2dp(self.temperature)
        elif self.temperature_c is not None:
            self.temperature_c = _quantize_2dp(self.temperature_c)

        if self.weight_kg is not None:
            self.weight_kg = _quantize_2dp(self.weight_kg)
        if self.height_cm is not None:
            self.height_cm = _quantize_2dp(self.height_cm)
        if self.weight_kg is not None and self.height_cm is not None:
            height_m = self.height_cm / Decimal("100")
            computed_bmi = _quantize_2dp(self.weight_kg / (height_m * height_m))
            if computed_bmi > _MAX_BMI:
                raise ValueError(
                    f"Computed BMI ({computed_bmi}) exceeds maximum supported value ({_MAX_BMI})."
                )
        return self


class VitalsAbnormalFlags(BaseModel):
    """Adult physiological abnormal threshold flags for PRD §4.3."""

    fever: bool = False
    bp_high: bool = False
    bp_low: bool = False
    low_spo2: bool = False
    pulse_abnormal: bool = False
    has_any: bool = False


class VitalsResponse(BaseModel):
    """Serialized encounter vitals including derived BMI, °F convenience value, and flags."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    encounter_id: uuid.UUID
    patient_id: uuid.UUID
    bp_systolic: Optional[int] = None
    bp_diastolic: Optional[int] = None
    pulse_bpm: Optional[int] = None
    temperature_c: Optional[Decimal] = None
    temperature_f: Optional[Decimal] = None
    spo2_pct: Optional[int] = None
    weight_kg: Optional[Decimal] = None
    height_cm: Optional[Decimal] = None
    bmi: Optional[Decimal] = None
    respiratory_rate: Optional[int] = None
    abnormal_flags: VitalsAbnormalFlags
    recorded_by_id: Optional[uuid.UUID] = None
    recorded_by_role: Optional[str] = None
    recorded_at: datetime
    updated_at: datetime


class EncounterNotesUpdateRequest(BaseModel):
    """Optimistically locked partial update of clinical notes on a DRAFT encounter."""

    version: int = Field(..., ge=1)
    chief_complaint: Optional[str] = Field(None, max_length=10000)
    clinical_findings: Optional[str] = Field(None, max_length=10000)
    diagnosis: Optional[str] = Field(None, max_length=5000)
    advice: Optional[str] = Field(None, max_length=10000)
    follow_up_date: Optional[date] = None


class EncounterAmendPrescriptionItemInput(BaseModel):
    """Optional prescription item input for Owner amendments."""

    inventory_item_id: Optional[uuid.UUID] = None
    medicine_name: str = Field(..., min_length=1, max_length=200)
    dosage: Optional[str] = Field(None, max_length=100)
    frequency: Optional[str] = Field(None, max_length=50)
    meal_timing: Optional[str] = Field(None, max_length=30)
    duration: Optional[str] = Field(None, max_length=60)
    notes: Optional[str] = Field(None, max_length=2000)
    sort_order: Optional[int] = Field(None, ge=0)

    @field_validator("medicine_name")
    @classmethod
    def _strip_medicine_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("medicine_name must not be blank.")
        return cleaned


class EncounterAmendPrescriptionInput(BaseModel):
    """Optional prescription block for Owner amendments."""

    general_instructions: Optional[str] = Field(None, max_length=5000)
    items: List[EncounterAmendPrescriptionItemInput] = Field(default_factory=list)


class EncounterAmendRequest(BaseModel):
    """Clinic Owner-only amendment request on a LOCKED or AMENDED encounter."""

    version: int = Field(..., ge=1)
    amendment_reason: str = Field(..., min_length=1, max_length=2000)
    chief_complaint: Optional[str] = Field(None, max_length=10000)
    clinical_findings: Optional[str] = Field(None, max_length=10000)
    diagnosis: Optional[str] = Field(None, max_length=5000)
    advice: Optional[str] = Field(None, max_length=10000)
    follow_up_date: Optional[date] = None
    vitals: Optional[VitalsUpsertRequest] = None
    prescription: Optional[EncounterAmendPrescriptionInput] = None

    @field_validator("amendment_reason")
    @classmethod
    def _require_non_blank_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("amendment_reason must not be blank.")
        return cleaned


class EncounterVoidRequest(BaseModel):
    """Clinic Owner-only void request for an encounter."""

    void_reason: str = Field(..., min_length=1, max_length=2000)

    @field_validator("void_reason")
    @classmethod
    def _require_non_blank_reason(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("void_reason must not be blank.")
        return cleaned


class EncounterPatientContextResponse(BaseModel):
    """Role-filtered patient header and safety alert context for VisitWorkspace."""

    id: uuid.UUID
    patient_code: str
    full_name: str
    phone: Optional[str] = None
    gender: Optional[str] = None
    date_of_birth: Optional[date] = None
    age_years: Optional[int] = None
    blood_group: Optional[str] = None
    allergies_status: Optional[str] = None
    allergies: List[str] = Field(default_factory=list)
    chronic_conditions: List[str] = Field(default_factory=list)
    medical_history_notes: Optional[str] = None


class EncounterAttachmentSummaryResponse(BaseModel):
    """Attachment metadata summary without exposing raw private storage keys."""

    id: uuid.UUID
    category: str
    title: Optional[str] = None
    original_filename: Optional[str] = None
    mime_type: Optional[str] = None
    file_size_bytes: Optional[int] = None
    uploaded_by_id: Optional[uuid.UUID] = None
    uploaded_by_role: Optional[str] = None
    created_at: datetime
    can_download: bool = False
    can_delete: bool = False


class EncounterPrescriptionItemResponse(BaseModel):
    """Serialized prescription line item."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    inventory_item_id: Optional[uuid.UUID] = None
    medicine_name: str
    dosage: Optional[str] = None
    frequency: Optional[str] = None
    meal_timing: Optional[str] = None
    duration: Optional[str] = None
    notes: Optional[str] = None
    sort_order: int


class EncounterPrescriptionResponse(BaseModel):
    """Serialized prescription header and ordered items."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    encounter_id: uuid.UUID
    patient_id: uuid.UUID
    prescribed_by_id: Optional[uuid.UUID] = None
    prescribed_by_name: Optional[str] = None
    prescribed_by_qualification: Optional[str] = None
    prescribed_by_registration_no: Optional[str] = None
    general_instructions: Optional[str] = None
    items: List[EncounterPrescriptionItemResponse] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime


class EncounterAmendmentResponse(BaseModel):
    """Immutable amendment or void audit diff entry (Clinic Owner only)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    action: str
    actor_id: uuid.UUID
    reason: str
    before_snapshot: Optional[Dict[str, Any]] = None
    after_snapshot: Optional[Dict[str, Any]] = None
    created_at: datetime


class EncounterActorPermissions(BaseModel):
    """Computed RBAC flags for the calling user on this encounter."""

    role: str
    can_edit_vitals: bool = False
    can_edit_clinical: bool = False
    can_upload_attachments: bool = False
    can_lock: bool = False
    can_amend: bool = False
    can_void: bool = False
    can_print_rx: bool = False
    can_view_past_visits: bool = False


class EncounterVitalsSeedHint(BaseModel):
    """Numeric seed hints extracted from linked appointment measurements when vitals are unset."""

    weight_kg: Optional[Decimal] = None
    height_cm: Optional[Decimal] = None


class EncounterDetailResponse(BaseModel):
    """Role-projected encounter payload returned by encounter read and mutation endpoints."""

    id: uuid.UUID
    tenant_id: uuid.UUID
    doctor_id: uuid.UUID
    patient_id: uuid.UUID
    appointment_id: Optional[uuid.UUID] = None
    attending_staff_id: Optional[uuid.UUID] = None
    attending_doctor_name: Optional[str] = None
    visit_type: str
    visit_date: date
    status: str
    version: int
    clinic_today: date
    vitals_temp_unit: str = "F"
    chief_complaint: Optional[str] = None
    clinical_findings: Optional[str] = None
    diagnosis: Optional[str] = None
    advice: Optional[str] = None
    follow_up_date: Optional[date] = None
    locked_at: Optional[datetime] = None
    locked_by_id: Optional[uuid.UUID] = None
    last_amended_at: Optional[datetime] = None
    last_amended_by_id: Optional[uuid.UUID] = None
    amendment_reason: Optional[str] = None
    voided_at: Optional[datetime] = None
    voided_by_id: Optional[uuid.UUID] = None
    void_reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    patient: EncounterPatientContextResponse
    vitals: Optional[VitalsResponse] = None
    vitals_seed_hint: Optional[EncounterVitalsSeedHint] = None
    prescription: Optional[EncounterPrescriptionResponse] = None
    attachments: List[EncounterAttachmentSummaryResponse] = Field(default_factory=list)
    amendments: List[EncounterAmendmentResponse] = Field(default_factory=list)
    can_print_rx: bool = False
    actor_permissions: EncounterActorPermissions


class WalkInListItemResponse(BaseModel):
    """Single walk-in encounter entry for the CalendarTab queue strip."""

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_code: str
    patient_name: str
    patient_phone: Optional[str] = None
    attending_staff_id: Optional[uuid.UUID] = None
    attending_doctor_name: Optional[str] = None
    visit_date: date
    status: str
    has_vitals: bool = False
    has_prescription: bool = False
    created_at: datetime
    updated_at: datetime


class WalkInListResponse(BaseModel):
    """List of walk-in encounters for a clinic date."""

    date: date
    items: List[WalkInListItemResponse]
    total: int
