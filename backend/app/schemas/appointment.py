import uuid
from datetime import date, time, datetime
from typing import Optional, List, Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

AppointmentStatus = Literal["BOOKED", "COMPLETED", "CANCELLED"]


class AppointmentCreateRequest(BaseModel):
    """Payload to create an appointment."""
    staff_id: uuid.UUID
    patient_id: Optional[uuid.UUID] = None
    patient_name: str = Field(..., min_length=1)
    patient_contact: Optional[str] = None
    patient_gender: Optional[str] = None
    patient_age: Optional[int] = Field(None, ge=0, le=130)
    patient_height: Optional[str] = None
    patient_weight: Optional[str] = None
    patient_blood_group: Optional[str] = None
    patient_address: Optional[str] = None
    date: date
    start_time: time
    end_time: time
    reason: Optional[str] = Field(None, max_length=1000)
    notes: Optional[str] = Field(None, max_length=5000)

    @field_validator("patient_name", mode="before")
    @classmethod
    def strip_and_validate_patient_name(cls, v):
        if v is None:
            return v
        cleaned = str(v).strip()
        if not cleaned:
            raise ValueError("patient_name must not be blank")
        return cleaned

    @model_validator(mode="after")
    def validate_time_range(self) -> "AppointmentCreateRequest":
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        if self.patient_gender is not None and self.patient_gender not in ("Male", "Female", "Other"):
            raise ValueError("patient_gender must be Male, Female, or Other")
        return self


class AppointmentRescheduleRequest(BaseModel):
    """Payload to reschedule an existing appointment."""
    staff_id: Optional[uuid.UUID] = None
    date: date
    start_time: time
    end_time: time
    reason: Optional[str] = Field(None, max_length=1000)
    notes: Optional[str] = Field(None, max_length=5000)

    @model_validator(mode="after")
    def validate_time_range(self) -> "AppointmentRescheduleRequest":
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        return self


class AppointmentResponse(BaseModel):
    """Full appointment entity response."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    doctor_id: uuid.UUID
    staff_id: uuid.UUID
    staff_name: Optional[str] = None
    doctor_name: Optional[str] = None
    patient_id: Optional[uuid.UUID] = None
    request_id: Optional[uuid.UUID] = None
    patient_name: str
    patient_contact: Optional[str] = None
    patient_gender: Optional[str] = None
    patient_age: Optional[int] = None
    patient_height: Optional[str] = None
    patient_weight: Optional[str] = None
    patient_blood_group: Optional[str] = None
    patient_address: Optional[str] = None
    date: date
    start_time: time
    end_time: time
    reason: Optional[str] = None
    notes: Optional[str] = None
    status: str
    emr_encounter_id: Optional[uuid.UUID] = None
    emr_encounter_status: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class PractitionerResponse(BaseModel):
    """Clinic practitioner (employed/staff doctor or clinical specialist)."""
    id: uuid.UUID
    name: str
    role: str
    speciality: Optional[str] = None
    department: Optional[str] = None


class AppointmentListResponse(BaseModel):
    """Paginated list of appointments."""
    items: List[AppointmentResponse]
    page: int
    page_size: int
    total: int
    next_cursor: Optional[str] = None
    has_more: bool = False
