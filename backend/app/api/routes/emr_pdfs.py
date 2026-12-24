"""EMR PDF endpoints for Prescription PDF printing and Full Patient Chart export."""

import re
from typing import Literal, Optional, Tuple
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.orm import Session, joinedload, selectinload

from app.api.deps import require_emr_owner, require_emr_triage_or_doctor
from app.core.database import get_db, set_db_tenant_context
from app.core.emr_access import (
    EmrActorRole,
    PRINTABLE_RX_STATUSES,
    can_print_encounter_rx,
    get_clinic_today,
    resolve_emr_actor_role,
)
from app.models.doctor import Doctor
from app.models.emr import EmrAttachment, EmrEncounter, EmrPrescription
from app.models.patient import Patient
from app.models.tenant import Tenant
from app.services.audit_service import record_audit_event
from app.services.emr_pdf_service import (
    render_patient_chart_pdf,
    render_prescription_pdf,
    resolve_rx_print_options,
)

router = APIRouter(tags=["EMR PDFs"])


def _sanitize_filename_token(raw: Optional[str], fallback: str = "patient") -> str:
    """Sanitize opaque patient codes into ASCII-safe filename tokens to prevent header injection."""
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "-", (raw or "").strip()).strip(".-_")
    return cleaned[:48] or fallback


def _build_pdf_headers(filename: str) -> dict[str, str]:
    """Return non-cacheable PDF download security headers with ASCII Content-Disposition."""
    return {
        "Content-Disposition": f'attachment; filename="{filename}"',
        "Cache-Control": "private, no-store",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
    }


def _resolve_audit_actor(current_doctor: Doctor) -> Tuple[str, uuid.UUID, str]:
    """Map authenticated principal to canonical AuditEvent (actor_type, actor_id, actor_role)."""
    actor_role = resolve_emr_actor_role(current_doctor).value
    if getattr(current_doctor, "_is_staff", False):
        staff = getattr(current_doctor, "_current_staff", None)
        actor_id = getattr(staff, "id", None) or current_doctor.id
        return "staff", actor_id, actor_role
    return "doctor", current_doctor.id, actor_role


def _require_active_tenant(db: Session, current_doctor: Doctor) -> Tenant:
    """Resolve authenticated tenant and bind transaction-local RLS context."""
    tenant = getattr(current_doctor, "tenant", None)
    if tenant is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Clinic workspace not found.",
        )
    set_db_tenant_context(db, tenant.id)
    return tenant


def _enforce_rx_print_rbac(
    current_doctor: Doctor,
    encounter: EmrEncounter,
    tenant: Tenant,
) -> None:
    """
    Enforce clinic-timezone RBAC before encounter status validation so unauthorized
    past-date or unassigned callers receive 403 Forbidden rather than 400 Bad Request.
    """
    clinic_today = get_clinic_today(tenant)
    actor_role = resolve_emr_actor_role(current_doctor)

    if actor_role == EmrActorRole.OWNER:
        pass
    elif actor_role == EmrActorRole.TRIAGE:
        if encounter.visit_date != clinic_today:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Triage staff can only print prescriptions for today's visits.",
            )
    elif actor_role == EmrActorRole.STAFF_DOCTOR:
        staff = getattr(current_doctor, "_current_staff", None)
        staff_id = getattr(staff, "id", None)
        if staff_id is None or encounter.attending_staff_id != staff_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors can only print prescriptions for their own assigned visits.",
            )
        if encounter.visit_date != clinic_today:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors can only print prescriptions for today's visits.",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to print prescriptions.",
        )

    if encounter.status not in PRINTABLE_RX_STATUSES:
        detail = (
            "Voided encounter prescriptions cannot be printed."
            if encounter.status == "VOIDED"
            else "Draft encounter prescriptions cannot be printed until the encounter is locked."
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=detail,
        )

    if not can_print_encounter_rx(current_doctor, encounter, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to print this prescription.",
        )


@router.get(
    "/emr/encounters/{encounter_id}/prescription/pdf",
    summary="Download Prescription PDF",
)
def download_encounter_prescription_pdf(
    encounter_id: uuid.UUID,
    request: Request,
    paper: Optional[Literal["A4", "A5"]] = Query(
        None,
        description="Optional paper size override (A4 or A5)",
    ),
    letterhead: Optional[bool] = Query(
        None,
        description="Optional letterhead mode override (true=preprinted, false=digital)",
    ),
    include_vitals: bool = Query(
        True,
        description="Include recorded encounter vitals on the prescription PDF",
    ),
    current_doctor: Doctor = Depends(require_emr_triage_or_doctor),
    db: Session = Depends(get_db),
) -> Response:
    """Render and return a LOCKED or AMENDED encounter prescription PDF with PHI-free audit logging."""
    tenant = _require_active_tenant(db, current_doctor)

    encounter = (
        db.query(EmrEncounter)
        .options(
            joinedload(EmrEncounter.tenant).joinedload(Tenant.doctor),
            joinedload(EmrEncounter.doctor),
            joinedload(EmrEncounter.attending_staff),
            joinedload(EmrEncounter.patient),
            joinedload(EmrEncounter.vitals),
            joinedload(EmrEncounter.prescription).selectinload(EmrPrescription.items),
        )
        .filter(
            EmrEncounter.id == encounter_id,
            EmrEncounter.tenant_id == tenant.id,
        )
        .first()
    )
    if encounter is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Encounter not found.",
        )

    effective_tenant = encounter.tenant or tenant
    _enforce_rx_print_rbac(current_doctor, encounter, effective_tenant)

    paper_size, letterhead_mode, top_margin_mm = resolve_rx_print_options(
        effective_tenant,
        paper=paper,
        letterhead=letterhead,
    )
    pdf_bytes = render_prescription_pdf(
        encounter,
        effective_tenant,
        paper_size=paper_size,
        letterhead_mode=letterhead_mode,
        top_margin_mm=top_margin_mm,
        include_vitals=include_vitals,
    )

    actor_type, actor_id, actor_role = _resolve_audit_actor(current_doctor)
    rx_obj = encounter.prescription
    record_audit_event(
        db=db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="RX_PRINTED",
        request=request,
        metadata={
            "encounter_id": str(encounter.id),
            "patient_id": str(encounter.patient_id),
            "prescription_id": str(rx_obj.id) if rx_obj is not None else None,
            "actor_role": actor_role,
            "paper_size": paper_size,
            "letterhead_mode": letterhead_mode,
            "include_vitals": include_vitals,
        },
        commit=True,
    )

    patient_code = (
        getattr(encounter.patient, "patient_code", None)
        if encounter.patient is not None
        else None
    )
    safe_code = _sanitize_filename_token(
        patient_code,
        fallback=f"enc-{str(encounter.id)[:8]}",
    )
    visit_date_str = (
        encounter.visit_date.isoformat() if encounter.visit_date is not None else "visit"
    )
    filename = f"rx-{safe_code}-{visit_date_str}.pdf"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=_build_pdf_headers(filename),
    )


@router.get(
    "/patients/{patient_id}/export/pdf",
    summary="Export Full Patient Medical Chart PDF",
)
def export_patient_chart_pdf(
    patient_id: uuid.UUID,
    request: Request,
    current_doctor: Doctor = Depends(require_emr_owner),
    db: Session = Depends(get_db),
) -> Response:
    """Render and return a clinic-owner-only full patient medical chart export PDF."""
    tenant = _require_active_tenant(db, current_doctor)

    patient = (
        db.query(Patient)
        .filter(
            Patient.id == patient_id,
            Patient.tenant_id == tenant.id,
        )
        .first()
    )
    if patient is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Patient not found.",
        )

    encounters = (
        db.query(EmrEncounter)
        .options(
            joinedload(EmrEncounter.doctor),
            joinedload(EmrEncounter.attending_staff),
            joinedload(EmrEncounter.vitals),
            joinedload(EmrEncounter.prescription).selectinload(EmrPrescription.items),
        )
        .filter(
            EmrEncounter.tenant_id == tenant.id,
            EmrEncounter.patient_id == patient.id,
        )
        .order_by(EmrEncounter.visit_date.asc(), EmrEncounter.created_at.asc())
        .all()
    )
    attachments = (
        db.query(EmrAttachment)
        .filter(
            EmrAttachment.tenant_id == tenant.id,
            EmrAttachment.patient_id == patient.id,
            EmrAttachment.deleted_at.is_(None),
        )
        .order_by(EmrAttachment.created_at.asc())
        .all()
    )

    pdf_bytes = render_patient_chart_pdf(
        patient,
        encounters,
        attachments,
        tenant,
    )

    actor_type, actor_id, actor_role = _resolve_audit_actor(current_doctor)
    record_audit_event(
        db=db,
        tenant_id=tenant.id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="CHART_EXPORTED",
        request=request,
        metadata={
            "patient_id": str(patient.id),
            "actor_role": actor_role,
            "encounter_count": len(encounters),
            "attachment_count": len(attachments),
        },
        commit=True,
    )

    safe_code = _sanitize_filename_token(
        patient.patient_code,
        fallback=f"pt-{str(patient.id)[:8]}",
    )
    filename = f"chart-{safe_code}.pdf"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers=_build_pdf_headers(filename),
    )
