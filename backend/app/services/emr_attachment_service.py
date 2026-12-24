"""Service layer for private EMR attachment upload, listing, download, and soft-delete."""

from datetime import date, datetime, timezone
from typing import Optional, Tuple
import uuid

from fastapi import HTTPException, Request, UploadFile, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import set_db_tenant_context
from app.core.emr_access import (
    EmrActorRole,
    can_delete_emr_attachment,
    can_download_emr_attachment,
    can_list_encounter_attachments,
    can_upload_encounter_attachment,
    get_clinic_today,
    resolve_emr_actor_role,
)
from app.core.logging import get_logger
from app.core.storage import BaseStorage, PrivateS3Storage, get_private_storage
from app.core.uploads import sanitize_attachment_filename, validate_and_sanitize_emr_attachment
from app.models.doctor import Doctor
from app.models.emr import EmrAttachment, EmrEncounter
from app.models.tenant import Tenant
from app.schemas.emr_attachments import (
    EmrAttachmentDeleteResponse,
    EmrAttachmentListResponse,
    EmrAttachmentResponse,
)
from app.services.audit_service import record_audit_event

logger = get_logger("emr_attachment_service")

MAX_ATTACHMENTS_PER_ENCOUNTER = 10
ALLOWED_ATTACHMENT_CATEGORIES = (
    "LAB_REPORT",
    "SCAN_IMAGING",
    "OLD_PRESCRIPTION",
    "DISCHARGE_SUMMARY",
    "OTHER",
)


def _resolve_actor_identity(
    current_doctor: Doctor,
) -> Tuple[uuid.UUID, str, str, EmrActorRole]:
    """Resolve `(actor_id, actor_type, actor_role_label, emr_role)` for audit and attribution."""
    emr_role = resolve_emr_actor_role(current_doctor)
    if getattr(current_doctor, "_is_staff", False):
        staff = getattr(current_doctor, "_current_staff", None)
        if staff is not None:
            role_label = ((staff.role or "").strip() or emr_role.value)[:50]
            return staff.id, "staff", role_label, emr_role
    return current_doctor.id, "doctor", "Clinic Admin", emr_role


def _get_tenant_and_today(
    db: Session,
    current_doctor: Doctor,
) -> Tuple[Tenant, uuid.UUID, date]:
    """Resolve caller's active Tenant, bind PostgreSQL RLS context, and return clinic_today."""
    tenant = getattr(current_doctor, "tenant", None)
    if tenant is None:
        tenant_id = getattr(current_doctor, "_jwt_tenant_id", None) or getattr(
            current_doctor, "_tenant_id", None
        )
        if tenant_id is not None:
            tenant = db.query(Tenant).filter(Tenant.id == tenant_id).first()
        else:
            tenant = db.query(Tenant).filter(Tenant.doctor_id == current_doctor.id).first()

    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Active clinic tenant context is required.",
        )

    set_db_tenant_context(db, tenant.id)
    return tenant, tenant.id, get_clinic_today(tenant)


def _load_scoped_encounter(
    db: Session,
    tenant_id: uuid.UUID,
    encounter_id: uuid.UUID,
    for_update: bool = False,
) -> EmrEncounter:
    query = db.query(EmrEncounter).filter(
        EmrEncounter.id == encounter_id,
        EmrEncounter.tenant_id == tenant_id,
    )
    if for_update:
        bind = db.get_bind()
        if bind is not None and bind.dialect.name == "postgresql":
            query = query.with_for_update()

    encounter = query.first()
    if encounter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EMR encounter not found.",
        )
    return encounter


def _load_active_attachment_and_encounter(
    db: Session,
    tenant_id: uuid.UUID,
    attachment_id: uuid.UUID,
) -> Tuple[EmrAttachment, EmrEncounter]:
    attachment = (
        db.query(EmrAttachment)
        .filter(
            EmrAttachment.id == attachment_id,
            EmrAttachment.tenant_id == tenant_id,
            EmrAttachment.deleted_at.is_(None),
        )
        .first()
    )
    if attachment is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="EMR attachment not found.",
        )

    encounter = _load_scoped_encounter(db, tenant_id, attachment.encounter_id)
    return attachment, encounter


def _to_attachment_response(
    db: Session,
    current_doctor: Doctor,
    attachment: EmrAttachment,
    encounter: EmrEncounter,
    clinic_today: date,
    *,
    has_active_visit: Optional[bool] = None,
) -> EmrAttachmentResponse:
    return EmrAttachmentResponse(
        id=attachment.id,
        encounter_id=attachment.encounter_id,
        patient_id=attachment.patient_id,
        category=attachment.category,
        title=attachment.title,
        original_filename=attachment.original_filename,
        mime_type=attachment.mime_type,
        file_size_bytes=attachment.file_size_bytes,
        uploaded_by_id=attachment.uploaded_by_id,
        uploaded_by_role=attachment.uploaded_by_role,
        created_at=attachment.created_at,
        can_download=can_download_emr_attachment(
            db,
            current_doctor,
            attachment,
            encounter,
            clinic_today,
            has_active_visit=has_active_visit,
        ),
        can_delete=can_delete_emr_attachment(
            current_doctor, attachment, encounter, clinic_today
        ),
    )


def list_encounter_attachments(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
) -> EmrAttachmentListResponse:
    """List non-deleted attachments for an encounter with per-item RBAC flags."""
    _tenant, tenant_id, clinic_today = _get_tenant_and_today(db, current_doctor)
    encounter = _load_scoped_encounter(db, tenant_id, encounter_id)

    if not can_list_encounter_attachments(db, current_doctor, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view attachments for this encounter.",
        )

    attachments = (
        db.query(EmrAttachment)
        .filter(
            EmrAttachment.tenant_id == tenant_id,
            EmrAttachment.encounter_id == encounter.id,
            EmrAttachment.deleted_at.is_(None),
        )
        .order_by(EmrAttachment.created_at.asc(), EmrAttachment.id.asc())
        .all()
    )
    # Encounter-level active visit access was already verified above for STAFF_DOCTOR.
    items = [
        _to_attachment_response(
            db,
            current_doctor,
            att,
            encounter,
            clinic_today,
            has_active_visit=True,
        )
        for att in attachments
    ]
    return EmrAttachmentListResponse(
        items=items,
        total=len(items),
        max_attachments=MAX_ATTACHMENTS_PER_ENCOUNTER,
    )


def _is_role_scoped_for_upload(
    emr_role: EmrActorRole,
    actor_id: uuid.UUID,
    encounter: EmrEncounter,
    clinic_today: date,
) -> bool:
    if emr_role == EmrActorRole.OWNER:
        return True
    if emr_role == EmrActorRole.STAFF_DOCTOR:
        return (
            encounter.visit_date == clinic_today
            and encounter.attending_staff_id == actor_id
        )
    if emr_role in (EmrActorRole.TRIAGE, EmrActorRole.LAB_TECH):
        return encounter.visit_date == clinic_today
    return False


def upload_encounter_attachment(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    file: UploadFile,
    category: str,
    title: Optional[str],
    request: Optional[Request] = None,
) -> EmrAttachmentResponse:
    """Validate, sanitize, and persist a private EMR attachment under tenant/encounter locks."""
    actor_id, actor_type, actor_role_label, emr_role = _resolve_actor_identity(current_doctor)
    if emr_role not in (
        EmrActorRole.OWNER,
        EmrActorRole.STAFF_DOCTOR,
        EmrActorRole.TRIAGE,
        EmrActorRole.LAB_TECH,
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to upload EMR attachments.",
        )

    norm_category = (category or "").strip().upper()
    if norm_category not in ALLOWED_ATTACHMENT_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "Invalid attachment category. Allowed categories: "
                + ", ".join(ALLOWED_ATTACHMENT_CATEGORIES)
                + "."
            ),
        )

    clean_title: Optional[str] = None
    if title is not None:
        stripped = title.strip()
        if len(stripped) > 200:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Attachment title must not exceed 200 characters.",
            )
        clean_title = stripped or None

    _tenant, tenant_id, clinic_today = _get_tenant_and_today(db, current_doctor)
    encounter = _load_scoped_encounter(db, tenant_id, encounter_id, for_update=True)

    # Check actor visit-scope before encounter status so unauthorized actors get 403 even on non-DRAFT.
    if not _is_role_scoped_for_upload(emr_role, actor_id, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to upload attachments to this encounter.",
        )
    if encounter.status != "DRAFT":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Attachments can only be uploaded to a DRAFT encounter.",
        )
    if not can_upload_encounter_attachment(current_doctor, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to upload attachments to this encounter.",
        )

    active_count = (
        db.query(func.count(EmrAttachment.id))
        .filter(
            EmrAttachment.tenant_id == tenant_id,
            EmrAttachment.encounter_id == encounter.id,
            EmrAttachment.deleted_at.is_(None),
        )
        .scalar()
        or 0
    )
    if active_count >= MAX_ATTACHMENTS_PER_ENCOUNTER:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Maximum of {MAX_ATTACHMENTS_PER_ENCOUNTER} active attachments per encounter reached.",
        )

    sanitized_bytes, safe_ext, canonical_mime = validate_and_sanitize_emr_attachment(file)
    safe_filename = sanitize_attachment_filename(file.filename, safe_ext)

    attachment_id = uuid.uuid4()
    storage_key = (
        f"emr/{tenant_id}/{encounter.patient_id}/{encounter.id}/{attachment_id}{safe_ext}"
    )

    private_storage = get_private_storage()
    private_storage.save_file(sanitized_bytes, storage_key, content_type=canonical_mime)

    try:
        attachment = EmrAttachment(
            id=attachment_id,
            tenant_id=tenant_id,
            encounter_id=encounter.id,
            patient_id=encounter.patient_id,
            category=norm_category,
            title=clean_title,
            original_filename=safe_filename,
            mime_type=canonical_mime,
            file_size_bytes=len(sanitized_bytes),
            storage_key=storage_key,
            uploaded_by_id=actor_id,
            uploaded_by_role=actor_role_label,
        )
        db.add(attachment)
        record_audit_event(
            db=db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="ATTACHMENT_UPLOADED",
            request=request,
            metadata={
                "attachment_id": str(attachment_id),
                "encounter_id": str(encounter.id),
                "patient_id": str(encounter.patient_id),
                "actor_role": emr_role.value,
                "category": norm_category,
            },
            commit=False,
        )
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(attachment)
    except Exception:
        db.rollback()
        try:
            private_storage.delete_file(storage_key)
        except Exception:
            logger.error(
                "orphan_emr_attachment_cleanup_failed",
                storage_key=storage_key,
                attachment_id=str(attachment_id),
            )
        raise

    return _to_attachment_response(db, current_doctor, attachment, encounter, clinic_today)


def soft_delete_attachment(
    db: Session,
    current_doctor: Doctor,
    attachment_id: uuid.UUID,
    delete_reason: Optional[str],
    request: Optional[Request] = None,
) -> EmrAttachmentDeleteResponse:
    """Soft-delete an EMR attachment with RBAC and non-draft reason enforcement."""
    _tenant, tenant_id, clinic_today = _get_tenant_and_today(db, current_doctor)
    actor_id, actor_type, _actor_role_label, emr_role = _resolve_actor_identity(current_doctor)
    attachment, encounter = _load_active_attachment_and_encounter(db, tenant_id, attachment_id)

    if not can_delete_emr_attachment(current_doctor, attachment, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to delete this attachment.",
        )

    trimmed_reason: Optional[str] = None
    if isinstance(delete_reason, str):
        stripped = delete_reason.strip()
        if len(stripped) > 500:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Delete reason must not exceed 500 characters.",
            )
        trimmed_reason = stripped or None

    if encounter.status != "DRAFT" and not trimmed_reason:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A non-empty delete_reason is required when deleting attachments from a non-draft encounter.",
        )

    attachment.deleted_at = datetime.now(timezone.utc)
    attachment.deleted_by_id = actor_id
    attachment.delete_reason = trimmed_reason

    record_audit_event(
        db=db,
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ATTACHMENT_DELETED",
        request=request,
        metadata={
            "attachment_id": str(attachment.id),
            "encounter_id": str(encounter.id),
            "patient_id": str(attachment.patient_id),
            "actor_role": emr_role.value,
            "category": attachment.category,
            "non_draft": encounter.status != "DRAFT",
            "has_reason": trimmed_reason is not None,
        },
        commit=False,
    )
    db.commit()
    set_db_tenant_context(db, tenant_id)
    db.refresh(attachment)

    return EmrAttachmentDeleteResponse(
        id=attachment.id,
        encounter_id=attachment.encounter_id,
        deleted_at=attachment.deleted_at,
        delete_reason=attachment.delete_reason,
    )


def prepare_attachment_download(
    db: Session,
    current_doctor: Doctor,
    attachment_id: uuid.UUID,
    request: Optional[Request] = None,
    mode: str = "stream",
) -> Tuple[EmrAttachment, BaseStorage]:
    """Validate download RBAC, check storage mode compatibility, and record PHI-free audit event."""
    _tenant, tenant_id, clinic_today = _get_tenant_and_today(db, current_doctor)
    actor_id, actor_type, _actor_role_label, emr_role = _resolve_actor_identity(current_doctor)
    attachment, encounter = _load_active_attachment_and_encounter(db, tenant_id, attachment_id)

    if not can_download_emr_attachment(db, current_doctor, attachment, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to download this attachment.",
        )

    storage = get_private_storage()
    if mode == "presigned" and not isinstance(storage, PrivateS3Storage):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Presigned download URLs are only available when private S3 storage is configured.",
        )

    record_audit_event(
        db=db,
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="ATTACHMENT_DOWNLOADED",
        request=request,
        metadata={
            "attachment_id": str(attachment.id),
            "encounter_id": str(encounter.id),
            "patient_id": str(attachment.patient_id),
            "actor_role": emr_role.value,
            "category": attachment.category,
        },
        commit=True,
    )
    set_db_tenant_context(db, tenant_id)
    return attachment, storage
