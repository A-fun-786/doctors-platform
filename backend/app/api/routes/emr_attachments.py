"""Dedicated tenant-scoped API router for private EMR encounter attachments."""

from pathlib import Path
from typing import Literal, Optional
import uuid

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import require_emr_attachment_uploader
from app.core.config import get_settings
from app.core.database import get_db
from app.core.storage import PrivateS3Storage
from app.core.uploads import sanitize_attachment_filename
from app.models.doctor import Doctor
from app.schemas.emr_attachments import (
    EmrAttachmentDeleteRequest,
    EmrAttachmentDeleteResponse,
    EmrAttachmentListResponse,
    EmrAttachmentPresignedResponse,
    EmrAttachmentResponse,
)
from app.services.emr_attachment_service import (
    list_encounter_attachments,
    prepare_attachment_download,
    soft_delete_attachment,
    upload_encounter_attachment,
)

router = APIRouter(prefix="/emr", tags=["emr-attachments"])


@router.get(
    "/encounters/{encounter_id}/attachments",
    response_model=EmrAttachmentListResponse,
)
def get_encounter_attachments(
    encounter_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
) -> EmrAttachmentListResponse:
    """List non-deleted private attachments for an encounter."""
    return list_encounter_attachments(db, current_doctor, encounter_id)


@router.post(
    "/encounters/{encounter_id}/attachments",
    response_model=EmrAttachmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def post_encounter_attachment(
    encounter_id: uuid.UUID,
    request: Request,
    file: UploadFile = File(...),
    category: str = Form("OTHER"),
    title: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
) -> EmrAttachmentResponse:
    """Upload, sanitize, and attach a private medical file to a DRAFT encounter."""
    return upload_encounter_attachment(
        db=db,
        current_doctor=current_doctor,
        encounter_id=encounter_id,
        file=file,
        category=category,
        title=title,
        request=request,
    )


@router.delete(
    "/attachments/{attachment_id}",
    response_model=EmrAttachmentDeleteResponse,
)
def delete_encounter_attachment(
    attachment_id: uuid.UUID,
    request: Request,
    payload: Optional[EmrAttachmentDeleteRequest] = Body(default=None),
    delete_reason: Optional[str] = Query(default=None, max_length=500),
    db: Session = Depends(get_db),
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
) -> EmrAttachmentDeleteResponse:
    """Soft-delete an EMR attachment (non-draft deletion requires Owner + delete_reason)."""
    effective_reason: Optional[str] = None
    if payload is not None and payload.delete_reason is not None and payload.delete_reason.strip():
        effective_reason = payload.delete_reason
    elif delete_reason is not None:
        effective_reason = delete_reason
    elif payload is not None:
        effective_reason = payload.delete_reason

    return soft_delete_attachment(
        db=db,
        current_doctor=current_doctor,
        attachment_id=attachment_id,
        delete_reason=effective_reason,
        request=request,
    )


@router.get("/attachments/{attachment_id}/download")
def download_encounter_attachment(
    attachment_id: uuid.UUID,
    request: Request,
    disposition: Literal["inline", "attachment"] = Query("inline"),
    mode: Literal["stream", "presigned"] = Query("stream"),
    db: Session = Depends(get_db),
    current_doctor: Doctor = Depends(require_emr_attachment_uploader),
) -> Response:
    """Stream or return a short-lived presigned URL for a private EMR attachment."""
    attachment, storage = prepare_attachment_download(
        db=db,
        current_doctor=current_doctor,
        attachment_id=attachment_id,
        request=request,
        mode=mode,
    )

    fallback_ext = Path(attachment.storage_key).suffix or ""
    safe_name = sanitize_attachment_filename(attachment.original_filename, fallback_ext)
    content_disposition = f'{disposition}; filename="{safe_name}"'
    mime_type = attachment.mime_type or "application/octet-stream"

    if mode == "presigned":
        if not isinstance(storage, PrivateS3Storage):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Presigned download URLs are only available when private S3 storage is configured.",
            )
        configured_ttl = getattr(get_settings(), "EMR_PRESIGNED_URL_TTL_SECONDS", 300)
        if isinstance(configured_ttl, bool) or not isinstance(configured_ttl, int):
            configured_ttl = 300
        expires_in = max(1, min(configured_ttl, 300))
        url = storage.get_url(
            attachment.storage_key,
            expires_in=expires_in,
            response_content_disposition=content_disposition,
            response_content_type=mime_type,
        )
        body = EmrAttachmentPresignedResponse(
            url=url,
            expires_in=expires_in,
            mime_type=mime_type,
            filename=safe_name,
        )
        return JSONResponse(
            content=body.model_dump(mode="json"),
            headers={"Cache-Control": "private, no-store"},
        )

    try:
        file_bytes, detected_mime = storage.get_file(attachment.storage_key)
    except FileNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attachment file not found in private storage.",
        ) from exc

    resolved_mime = attachment.mime_type or detected_mime or "application/octet-stream"
    return Response(
        content=file_bytes,
        media_type=resolved_mime,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": content_disposition,
        },
    )
