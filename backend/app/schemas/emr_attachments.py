"""Pydantic request and response schemas for private EMR attachments."""

from datetime import datetime
from typing import List, Literal, Optional
import uuid

from pydantic import BaseModel, ConfigDict, Field

EmrAttachmentCategory = Literal[
    "LAB_REPORT",
    "SCAN_IMAGING",
    "OLD_PRESCRIPTION",
    "DISCHARGE_SUMMARY",
    "OTHER",
]


class EmrAttachmentResponse(BaseModel):
    """Public metadata for an EMR attachment (never exposes internal storage_key)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    encounter_id: uuid.UUID
    patient_id: uuid.UUID
    category: EmrAttachmentCategory
    title: Optional[str] = None
    original_filename: Optional[str] = None
    mime_type: Optional[str] = None
    file_size_bytes: Optional[int] = None
    uploaded_by_id: Optional[uuid.UUID] = None
    uploaded_by_role: Optional[str] = None
    created_at: datetime
    can_download: bool
    can_delete: bool


class EmrAttachmentListResponse(BaseModel):
    """Encounter-scoped attachment list with remaining quota metadata."""

    items: List[EmrAttachmentResponse]
    total: int
    max_attachments: int


class EmrAttachmentDeleteRequest(BaseModel):
    """Optional JSON body when soft-deleting an EMR attachment."""

    delete_reason: Optional[str] = Field(default=None, max_length=500)


class EmrAttachmentDeleteResponse(BaseModel):
    """Response payload returned after soft-deleting an EMR attachment."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    encounter_id: uuid.UUID
    deleted_at: datetime
    delete_reason: Optional[str] = None


class EmrAttachmentPresignedResponse(BaseModel):
    """Short-lived presigned URL response when S3/R2 private storage is active."""

    url: str
    expires_in: int
    mime_type: str
    filename: str
    delivery: Literal["presigned"] = "presigned"
