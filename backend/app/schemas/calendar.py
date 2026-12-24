from typing import List, Optional, Literal
from pydantic import BaseModel, Field

CalendarEventType = Literal["AVAILABLE", "LEAVE", "HOLIDAY", "BLOCKED", "APPOINTMENT"]


class CalendarEvent(BaseModel):
    """Calendar event representing an available slot, exclusion, or appointment."""

    type: str = Field(..., description="Type of event (AVAILABLE, LEAVE, HOLIDAY, BLOCKED, APPOINTMENT)")
    start: str = Field(..., description="Start time (HH:MM)")
    end: str = Field(..., description="End time (HH:MM)")
    reason: Optional[str] = Field(None, description="Reason for blocked/leave/holiday entry")
    patient_name: Optional[str] = Field(None, description="Patient name if appointment")
    patient_contact: Optional[str] = Field(None, description="Patient phone number")
    patient_gender: Optional[str] = Field(None, description="Patient gender (Male, Female, Other)")
    patient_age: Optional[int] = Field(None, description="Patient age")
    patient_height: Optional[str] = Field(None, description="Patient height")
    patient_weight: Optional[str] = Field(None, description="Patient weight")
    patient_blood_group: Optional[str] = Field(None, description="Patient blood group")
    patient_address: Optional[str] = Field(None, description="Patient address")
    notes: Optional[str] = Field(None, description="Clinical or booking notes")
    status: Optional[str] = Field(None, description="Appointment status (BOOKED, COMPLETED)")
    appointment_id: Optional[str] = Field(None, description="Appointment UUID string if appointment")
    schedule_id: Optional[str] = Field(None, description="Schedule UUID string if leave or blocked slot")
    doctor_id: Optional[str] = Field(None, description="Doctor UUID string")
    staff_id: Optional[str] = Field(None, description="Staff doctor UUID string if assigned")
    staff_name: Optional[str] = Field(None, description="Staff doctor name")
    doctor_name: Optional[str] = Field(None, description="Doctor full name")
    patient_id: Optional[str] = Field(None, description="Patient UUID string if linked")
    emr_encounter_id: Optional[str] = Field(None, description="Linked non-voided EMR encounter UUID string")
    emr_encounter_status: Optional[str] = Field(None, description="Linked non-voided EMR encounter status")
    created_at: Optional[str] = Field(None, description="Creation timestamp ISO string")


class CalendarDay(BaseModel):
    """Calendar events for a single date."""

    date: str = Field(..., description="Date (YYYY-MM-DD)")
    events: List[CalendarEvent] = Field(default_factory=list, description="Chronologically sorted events")


class DoctorCalendarResponse(BaseModel):
    """Unified doctor operational calendar response."""

    dates: List[CalendarDay] = Field(default_factory=list, description="List of days containing events")
