"""Pydantic schemas for subdomain resolution, public branding, owner portal, slug lifecycle, and audit logs."""
import uuid
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator
from app.schemas.profile import validate_clinic_logo_url_value


class TenantBrandingInfo(BaseModel):
    clinic_name: Optional[str] = None
    clinic_logo_url: Optional[str] = None
    clinic_phone: Optional[str] = None


class InternalTenantResolveResponse(BaseModel):
    tenant_id: uuid.UUID
    slug: str
    status: Literal["active", "suspended"]
    host_type: Literal["primary", "redirect"]
    redirect_to_host: Optional[str] = None
    branding: TenantBrandingInfo


class PublicTenantBrandingResponse(BaseModel):
    slug: str
    status: Literal["active", "suspended"]
    clinic_name: Optional[str] = None
    clinic_logo_url: Optional[str] = None
    clinic_phone: Optional[str] = None


class SlugAvailabilityResponse(BaseModel):
    available: bool
    normalized_slug: str
    reason: Optional[str] = None
    suggestions: List[str] = Field(default_factory=list)
    affected_staff_count: int = 0
    has_android_build: bool = False


class SlugRenameRequest(BaseModel):
    slug: str = Field(..., min_length=1, max_length=64)


class StaffUsernameRewriteItem(BaseModel):
    staff_id: uuid.UUID
    full_name: str
    old_username: Optional[str] = None
    new_username: str


class SlugRenameResponse(BaseModel):
    old_slug: str
    new_slug: str
    new_url: str
    redirect_expires_at: datetime
    affected_staff_count: int
    has_android_build: bool
    staff_rewrites: List[StaffUsernameRewriteItem] = Field(default_factory=list)
    staff_instructions: str


class OwnerPortalKpis(BaseModel):
    appointments_today: int
    appointments_7d: int
    appointments_30d: int
    booked_30d: int
    completed_30d: int
    cancelled_30d: int
    completion_rate_30d: float
    active_staff_count: int
    active_doctors_count: int
    staff_utilisation_30d: float


class OwnerClinicProfileSummary(BaseModel):
    tenant_id: uuid.UUID
    clinic_name: Optional[str] = None
    location: Optional[str] = None
    clinic_phone: Optional[str] = None
    clinic_logo_url: Optional[str] = None
    slug: str
    clinic_url: Optional[str] = None


class OwnerServicesFlags(BaseModel):
    service_appointment: bool = True
    service_video_consultation: bool = True
    service_medicine_inventory: bool = False
    service_lab_reports: bool = False


class OwnerPortalResponse(BaseModel):
    status: Literal["pending", "active", "suspended", "deleted"]
    onboarding_completed: bool
    suggested_slugs: List[str] = Field(default_factory=list)
    clinic: OwnerClinicProfileSummary
    services: OwnerServicesFlags
    kpis: OwnerPortalKpis


class OwnerOnboardingRequest(BaseModel):
    clinic_name: str = Field(..., min_length=2, max_length=255)
    location: str = Field(..., min_length=2, max_length=500)
    clinic_phone: str = Field(..., min_length=5, max_length=50)
    slug: str = Field(..., min_length=3, max_length=40)
    clinic_logo_url: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("clinic_logo_url")
    @classmethod
    def validate_clinic_logo_url(cls, v: Optional[str]) -> Optional[str]:
        return validate_clinic_logo_url_value(v)


class OwnerOnboardingResponse(BaseModel):
    tenant_id: uuid.UUID
    status: Literal["active"]
    clinic_name: str
    location: str
    clinic_phone: str
    slug: str
    clinic_url: str


class OwnerServicesUpdateRequest(BaseModel):
    service_appointment: Optional[bool] = None
    service_video_consultation: Optional[bool] = None
    service_medicine_inventory: Optional[bool] = None
    service_lab_reports: Optional[bool] = None


class OwnerStatusUpdateRequest(BaseModel):
    status: Literal["active", "suspended", "deleted"]
    reason: Optional[str] = Field(default=None, max_length=500)


class OwnerStatusUpdateResponse(BaseModel):
    tenant_id: uuid.UUID
    status: Literal["active", "suspended", "deleted"]
    slug: str
    hold_expires_at: Optional[datetime] = None


class AuditEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    id: uuid.UUID
    tenant_id: uuid.UUID
    actor_type: str
    actor_id: Optional[uuid.UUID] = None
    action: str
    ip: Optional[str] = None
    user_agent: Optional[str] = None
    metadata: Optional[Dict[str, Any]] = Field(
        default=None,
        validation_alias="metadata_json",
        serialization_alias="metadata",
    )
    created_at: datetime


class PaginatedAuditEventsResponse(BaseModel):
    items: List[AuditEventResponse]
    total: int
    page: int
    page_size: int
