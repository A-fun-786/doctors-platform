"""Pydantic schemas for EMR prescriptions, repeat last Rx, and medicine autocomplete."""

from datetime import date
from typing import List, Literal, Optional
import uuid

from pydantic import BaseModel, Field, field_validator

from app.schemas.emr_encounters import (
    EncounterPrescriptionItemResponse,
    EncounterPrescriptionResponse,
)

MealTiming = Literal["Before Food", "After Food", "Anytime"]
MedicineSource = Literal["inventory", "catalogue"]

PrescriptionItemResponse = EncounterPrescriptionItemResponse
PrescriptionResponse = EncounterPrescriptionResponse


def _strip_optional_text(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned or None
    return value


class PrescriptionItemInput(BaseModel):
    """Single medicine line item in a draft prescription upsert."""

    inventory_item_id: Optional[uuid.UUID] = None
    medicine_name: str = Field(..., min_length=1, max_length=200)
    dosage: Optional[str] = Field(None, max_length=100)
    frequency: Optional[str] = Field(None, max_length=50)
    meal_timing: Optional[MealTiming] = None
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

    @field_validator("dosage", "frequency", "meal_timing", "duration", "notes", mode="before")
    @classmethod
    def _normalize_optional_fields(cls, value: Optional[str]) -> Optional[str]:
        return _strip_optional_text(value)


class PrescriptionUpsertRequest(BaseModel):
    """Create or replace structured prescription items on a DRAFT encounter."""

    general_instructions: Optional[str] = Field(None, max_length=5000)
    items: List[PrescriptionItemInput] = Field(default_factory=list, max_length=100)

    @field_validator("general_instructions", mode="before")
    @classmethod
    def _normalize_general_instructions(cls, value: Optional[str]) -> Optional[str]:
        return _strip_optional_text(value)


class LastPrescriptionResponse(BaseModel):
    """Read-only snapshot of a patient's most recent LOCKED or AMENDED prescription."""

    has_previous: bool = False
    source_encounter_id: Optional[uuid.UUID] = None
    visit_date: Optional[date] = None
    general_instructions: Optional[str] = None
    items: List[PrescriptionItemResponse] = Field(default_factory=list)


class MedicineAutocompleteItem(BaseModel):
    """Single medicine suggestion from clinic inventory or global reference catalogue."""

    source: MedicineSource
    inventory_item_id: Optional[uuid.UUID] = None
    catalogue_item_id: Optional[uuid.UUID] = None
    name: str
    generic_name: Optional[str] = None
    brand: Optional[str] = None
    strength: Optional[str] = None
    formulation: Optional[str] = None
    composition: Optional[str] = None
    category: str
    unit: str


class MedicineAutocompleteResponse(BaseModel):
    """Ranked medicine autocomplete results (clinic inventory first, then global catalogue)."""

    q: str
    items: List[MedicineAutocompleteItem] = Field(default_factory=list)
    total: int = 0
