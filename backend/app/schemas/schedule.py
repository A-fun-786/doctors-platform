import copy
import json
import uuid
from datetime import date, time, datetime
from typing import Any, Dict, Optional, List, Literal, Union
from pydantic import BaseModel, ConfigDict, Field, model_validator

ScheduleType = Literal["AVAILABLE", "LEAVE", "HOLIDAY", "BLOCKED"]


class ScheduleCreateRequest(BaseModel):
    """Payload to create a schedule entry (working hours or unavailable period)."""
    date: date
    start_time: time
    end_time: time
    type: ScheduleType
    reason: Optional[str] = None

    @model_validator(mode="after")
    def validate_time_range(self) -> "ScheduleCreateRequest":
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be after start_time")
        return self


class ScheduleBulkCreateRequest(BaseModel):
    """Payload to create multiple schedule entries at once."""
    entries: List[ScheduleCreateRequest] = Field(..., min_length=1)


class ScheduleResponse(BaseModel):
    """Full schedule entry response."""
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    doctor_id: uuid.UUID
    date: date
    start_time: time
    end_time: time
    type: str
    reason: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class AvailableSlotResponse(BaseModel):
    """30-minute bookable slot representation."""
    start: str
    end: str


class ScheduleListResponse(BaseModel):
    """Paginated list of schedule entries."""
    items: List[ScheduleResponse]
    page: int
    page_size: int
    total: int


class WorkingHoursShift(BaseModel):
    """Doctor recurring shift configuration."""
    id: str = Field(..., description="Unique shift identifier (e.g., 'morning', 'evening')")
    label: str = Field(..., description="Display label for shift")
    start: str = Field(..., pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="Start time in HH:MM format")
    end: str = Field(..., pattern=r"^([01]\d|2[0-3]):[0-5]\d$", description="End time in HH:MM format")
    enabled: bool = Field(True, description="Whether shift is active")

    @model_validator(mode="after")
    def validate_shift(self) -> "WorkingHoursShift":
        start_h, start_m = map(int, self.start.split(":"))
        end_h, end_m = map(int, self.end.split(":"))

        if start_m % 30 != 0 or end_m % 30 != 0:
            raise ValueError("start and end time minutes must be in 30-minute intervals (e.g., :00 or :30)")

        start_total = start_h * 60 + start_m
        end_total = end_h * 60 + end_m

        if self.enabled and end_total <= start_total:
            raise ValueError(f"end time ({self.end}) must be strictly after start time ({self.start})")

        return self


def _validate_non_overlapping_shifts(shifts: List[WorkingHoursShift], context: str = "") -> None:
    """Ensure enabled shifts within a single schedule list do not overlap."""
    enabled_shifts = [s for s in shifts if s.enabled]
    sorted_shifts = sorted(
        enabled_shifts,
        key=lambda s: int(s.start.split(":")[0]) * 60 + int(s.start.split(":")[1]),
    )
    prefix = f"{context}: " if context else ""
    for i in range(len(sorted_shifts) - 1):
        curr_end_m = int(sorted_shifts[i].end.split(":")[0]) * 60 + int(sorted_shifts[i].end.split(":")[1])
        next_start_m = int(sorted_shifts[i + 1].start.split(":")[0]) * 60 + int(sorted_shifts[i + 1].start.split(":")[1])
        if curr_end_m > next_start_m:
            raise ValueError(
                f"{prefix}Overlapping shifts detected: '{sorted_shifts[i].label}' ({sorted_shifts[i].start}-{sorted_shifts[i].end}) "
                f"overlaps with '{sorted_shifts[i + 1].label}' ({sorted_shifts[i + 1].start}-{sorted_shifts[i + 1].end})"
            )


class DoctorWorkingHoursUpdate(BaseModel):
    """Payload to configure doctor weekly shifts, closed days, and optional per-day overrides."""
    shifts: List[WorkingHoursShift] = Field(..., max_length=4, description="List of default shifts (max 4)")
    closed_days: List[int] = Field(default_factory=list, description="Array of closed day indexes (0=Sun, 1=Mon, ..., 6=Sat)")
    day_schedules: Optional[Dict[str, List[WorkingHoursShift]]] = Field(
        default=None,
        description="Optional per-day shift overrides keyed by weekday index '0' (Sun) through '6' (Sat)",
    )

    @model_validator(mode="after")
    def validate_working_hours(self) -> "DoctorWorkingHoursUpdate":
        for day in self.closed_days:
            if not isinstance(day, int) or day < 0 or day > 6:
                raise ValueError("closed_days entries must be integers between 0 (Sunday) and 6 (Saturday)")

        if len(self.closed_days) != len(set(self.closed_days)):
            raise ValueError("closed_days cannot contain duplicate entries")

        _validate_non_overlapping_shifts(self.shifts)

        if self.day_schedules is not None:
            valid_keys = {str(i) for i in range(7)}
            for day_key, day_shifts in self.day_schedules.items():
                if day_key not in valid_keys:
                    raise ValueError(f"day_schedules key '{day_key}' must be between '0' (Sunday) and '6' (Saturday)")
                if len(day_shifts) > 4:
                    raise ValueError(f"day_schedules['{day_key}'] cannot exceed 4 shifts")
                _validate_non_overlapping_shifts(day_shifts, context=f"Day {day_key}")

        return self


class DoctorWorkingHoursResponse(BaseModel):
    """Strongly-typed response payload for doctor working hours."""
    shifts: List[WorkingHoursShift]
    closed_days: List[int] = Field(default_factory=list)
    day_schedules: Optional[Dict[str, List[WorkingHoursShift]]] = None


DEFAULT_DOCTOR_WORKING_HOURS: dict = {
    "shifts": [
        {"id": "morning", "label": "Morning Shift", "start": "10:00", "end": "13:00", "enabled": True},
        {"id": "evening", "label": "Evening Shift", "start": "16:00", "end": "20:00", "enabled": True},
    ],
    "closed_days": [],
}


def resolve_doctor_working_hours(raw_working_hours: Optional[Union[dict, str]]) -> dict[str, Any]:
    """Return parsed working hours dict, falling back to DEFAULT_DOCTOR_WORKING_HOURS when unconfigured."""
    if isinstance(raw_working_hours, str):
        try:
            raw_working_hours = json.loads(raw_working_hours)
        except Exception:
            raw_working_hours = {}

    if isinstance(raw_working_hours, dict) and isinstance(raw_working_hours.get("shifts"), list):
        return copy.deepcopy(raw_working_hours)
    return copy.deepcopy(DEFAULT_DOCTOR_WORKING_HOURS)


def get_shifts_for_day(working_hours: dict[str, Any], day_index: int) -> list[dict[str, Any]]:
    """Return configured shifts for a specific weekday (0=Sun..6=Sat), or [] if closed."""
    closed_days = working_hours.get("closed_days", [])
    if day_index in closed_days:
        return []
    day_schedules = working_hours.get("day_schedules")
    if isinstance(day_schedules, dict):
        day_key = str(day_index)
        if day_key in day_schedules and isinstance(day_schedules[day_key], list):
            return day_schedules[day_key]
    return working_hours.get("shifts", [])


