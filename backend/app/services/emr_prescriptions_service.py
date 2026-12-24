"""Transactional business logic for EMR prescriptions, repeat last Rx, and medicine autocomplete."""

from datetime import datetime, timezone
from typing import List, Optional, Set
import uuid

from fastapi import HTTPException, status
from sqlalchemy import Text, cast, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.core.database import set_db_tenant_context
from app.core.emr_access import (
    EmrActorRole,
    can_edit_encounter_clinical,
    can_read_patient_timeline,
)
from app.models.doctor import Doctor
from app.models.emr import EmrEncounter, EmrPrescription, EmrPrescriptionItem
from app.models.inventory import InventoryCatalogueItem, InventoryItem
from app.models.patient import Patient
from app.schemas.emr_prescriptions import (
    LastPrescriptionResponse,
    MedicineAutocompleteItem,
    MedicineAutocompleteResponse,
    PrescriptionItemResponse,
    PrescriptionResponse,
    PrescriptionUpsertRequest,
)
from app.services.emr_encounters_service import (
    _lock_encounter_row,
    _require_encounter,
    _resolve_tenant_and_actor,
)

_PRINTABLE_RX_STATUSES = ("LOCKED", "AMENDED")
_MAX_AUTOCOMPLETE_QUERY_LEN = 120
_MAX_AUTOCOMPLETE_TOKENS = 5


def _escape_like(token: str) -> str:
    return token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _resolve_prescriber_snapshot(
    encounter: EmrEncounter,
) -> tuple[Optional[uuid.UUID], Optional[str], Optional[str], Optional[str]]:
    """Snapshot prescriber credentials from attending staff when assigned, else clinic owner."""
    if encounter.attending_staff is not None:
        staff = encounter.attending_staff
        return (
            staff.id,
            staff.full_name,
            staff.qualification,
            staff.registration_number,
        )
    doc = encounter.doctor
    if doc is not None:
        return (
            doc.id,
            doc.full_name,
            doc.qualification,
            doc.registration_number,
        )
    return (None, None, None, None)


def _serialize_prescription(rx: EmrPrescription) -> PrescriptionResponse:
    sorted_items = sorted(rx.items or [], key=lambda item: item.sort_order)
    return PrescriptionResponse(
        id=rx.id,
        encounter_id=rx.encounter_id,
        patient_id=rx.patient_id,
        prescribed_by_id=rx.prescribed_by_id,
        prescribed_by_name=rx.prescribed_by_name,
        prescribed_by_qualification=rx.prescribed_by_qualification,
        prescribed_by_registration_no=rx.prescribed_by_registration_no,
        general_instructions=rx.general_instructions,
        items=[PrescriptionItemResponse.model_validate(item) for item in sorted_items],
        created_at=rx.created_at,
        updated_at=rx.updated_at,
    )


def upsert_prescription(
    db: Session,
    current_doctor: Doctor,
    encounter_id: uuid.UUID,
    payload: PrescriptionUpsertRequest,
) -> PrescriptionResponse:
    """Create or replace structured prescription items on a DRAFT encounter without bumping version."""
    tenant, role, _actor_type, _actor_id, _staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    _lock_encounter_row(db, tenant.id, encounter_id)
    encounter = _require_encounter(db, tenant.id, encounter_id)

    if role == EmrActorRole.OWNER:
        if encounter.status != "DRAFT":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only DRAFT encounters can edit prescriptions directly; use Amend for locked encounters.",
            )
    elif role == EmrActorRole.STAFF_DOCTOR:
        if not can_edit_encounter_clinical(current_doctor, encounter, clinic_today):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You may only edit prescriptions on your own DRAFT encounters for today.",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only doctors can edit prescriptions.",
        )

    item_ids = [
        item.inventory_item_id
        for item in payload.items
        if item.inventory_item_id is not None
    ]
    if item_ids:
        valid_ids = set(
            db.scalars(
                select(InventoryItem.id).where(
                    InventoryItem.tenant_id == tenant.id,
                    InventoryItem.id.in_(item_ids),
                    InventoryItem.is_active.is_(True),
                )
            ).all()
        )
        for item_id in item_ids:
            if item_id not in valid_ids:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Referenced inventory item is invalid or belongs to another clinic.",
                )

    p_id, p_name, p_qual, p_reg = _resolve_prescriber_snapshot(encounter)
    now = datetime.now(timezone.utc)

    try:
        rx = encounter.prescription
        if rx is None:
            rx = EmrPrescription(
                tenant_id=tenant.id,
                encounter_id=encounter.id,
                patient_id=encounter.patient_id,
                prescribed_by_id=p_id,
                prescribed_by_name=p_name,
                prescribed_by_qualification=p_qual,
                prescribed_by_registration_no=p_reg,
            )
            db.add(rx)
            encounter.prescription = rx
            db.flush()
        else:
            rx.prescribed_by_id = p_id
            rx.prescribed_by_name = p_name
            rx.prescribed_by_qualification = p_qual
            rx.prescribed_by_registration_no = p_reg

        rx.general_instructions = payload.general_instructions
        rx.updated_at = now
        rx.items.clear()
        db.flush()

        for idx, item_in in enumerate(payload.items):
            rx.items.append(
                EmrPrescriptionItem(
                    tenant_id=tenant.id,
                    prescription_id=rx.id,
                    inventory_item_id=item_in.inventory_item_id,
                    medicine_name=item_in.medicine_name,
                    dosage=item_in.dosage,
                    frequency=item_in.frequency,
                    meal_timing=item_in.meal_timing,
                    duration=item_in.duration,
                    notes=item_in.notes,
                    sort_order=item_in.sort_order if item_in.sort_order is not None else idx,
                )
            )

        # Keep EmrEncounter.version unchanged so concurrent/subsequent PATCH /notes autosaves do not spuriously 409.
        encounter.updated_at = now
        db.commit()
    except IntegrityError:
        db.rollback()
        set_db_tenant_context(db, tenant.id)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Prescription save conflicted with a concurrent update. Please retry.",
        )
    set_db_tenant_context(db, tenant.id)

    refreshed = (
        db.query(EmrPrescription)
        .options(selectinload(EmrPrescription.items))
        .filter(
            EmrPrescription.id == rx.id,
            EmrPrescription.tenant_id == tenant.id,
        )
        .one()
    )
    return _serialize_prescription(refreshed)


def get_last_prescription_for_patient(
    db: Session,
    current_doctor: Doctor,
    patient_id: uuid.UUID,
) -> LastPrescriptionResponse:
    """Return the patient's most recent LOCKED or AMENDED prescription without mutating history."""
    tenant, _role, _actor_type, _actor_id, _staff, clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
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

    if not can_read_patient_timeline(db, current_doctor, patient, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this patient's prescription history.",
        )

    row = (
        db.query(EmrEncounter, EmrPrescription)
        .join(
            EmrPrescription,
            EmrPrescription.encounter_id == EmrEncounter.id,
        )
        .options(selectinload(EmrPrescription.items))
        .filter(
            EmrEncounter.tenant_id == tenant.id,
            EmrEncounter.patient_id == patient.id,
            EmrEncounter.status.in_(_PRINTABLE_RX_STATUSES),
        )
        .order_by(
            EmrEncounter.visit_date.desc(),
            EmrEncounter.locked_at.desc().nullslast(),
            EmrEncounter.created_at.desc(),
        )
        .first()
    )
    if row is None:
        return LastPrescriptionResponse(
            has_previous=False,
            source_encounter_id=None,
            visit_date=None,
            general_instructions=None,
            items=[],
        )

    encounter, rx = row
    sorted_items = sorted(rx.items or [], key=lambda item: item.sort_order)
    return LastPrescriptionResponse(
        has_previous=True,
        source_encounter_id=encounter.id,
        visit_date=encounter.visit_date,
        general_instructions=rx.general_instructions,
        items=[PrescriptionItemResponse.model_validate(item) for item in sorted_items],
    )


def autocomplete_medicines(
    db: Session,
    current_doctor: Doctor,
    q: str,
    limit: int = 15,
) -> MedicineAutocompleteResponse:
    """Search active clinic inventory first, then global reference catalogue with deduplication."""
    tenant, role, _actor_type, _actor_id, _staff, _clinic_today = _resolve_tenant_and_actor(
        db, current_doctor
    )
    if role not in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only doctors can access medicine autocomplete.",
        )

    cleaned = (q or "").strip()[:_MAX_AUTOCOMPLETE_QUERY_LEN]
    if not cleaned:
        return MedicineAutocompleteResponse(q="", items=[], total=0)

    bounded_limit = max(1, min(limit, 30))
    tokens = cleaned.lower().split()[:_MAX_AUTOCOMPLETE_TOKENS]

    inv_query = db.query(InventoryItem).filter(
        InventoryItem.tenant_id == tenant.id,
        InventoryItem.is_active.is_(True),
    )
    for token in tokens:
        escaped = _escape_like(token)
        pattern = f"%{escaped}%"
        inv_query = inv_query.filter(
            or_(
                func.lower(InventoryItem.name).like(pattern, escape="\\"),
                func.lower(func.coalesce(InventoryItem.generic_name, "")).like(
                    pattern, escape="\\"
                ),
                func.lower(func.coalesce(InventoryItem.brand, "")).like(pattern, escape="\\"),
                func.lower(func.coalesce(InventoryItem.composition, "")).like(
                    pattern, escape="\\"
                ),
                func.lower(func.coalesce(InventoryItem.strength, "")).like(pattern, escape="\\"),
            )
        )

    inv_rows: List[InventoryItem] = (
        inv_query.order_by(InventoryItem.name.asc())
        .limit(bounded_limit)
        .all()
    )

    results: List[MedicineAutocompleteItem] = []
    linked_catalogue_ids: Set[uuid.UUID] = set()

    for inv in inv_rows:
        if inv.catalogue_item_id is not None:
            linked_catalogue_ids.add(inv.catalogue_item_id)
        results.append(
            MedicineAutocompleteItem(
                source="inventory",
                inventory_item_id=inv.id,
                catalogue_item_id=inv.catalogue_item_id,
                name=inv.name,
                generic_name=inv.generic_name,
                brand=inv.brand,
                strength=inv.strength,
                formulation=inv.formulation,
                composition=inv.composition,
                category=inv.category,
                unit=inv.unit,
            )
        )

    remaining = bounded_limit - len(results)
    if remaining > 0:
        cat_query = db.query(InventoryCatalogueItem)
        if linked_catalogue_ids:
            cat_query = cat_query.filter(
                InventoryCatalogueItem.id.notin_(linked_catalogue_ids)
            )
        for token in tokens:
            escaped = _escape_like(token)
            pattern = f"%{escaped}%"
            cat_query = cat_query.filter(
                or_(
                    func.lower(InventoryCatalogueItem.search_text).like(
                        pattern, escape="\\"
                    ),
                    func.lower(InventoryCatalogueItem.name).like(pattern, escape="\\"),
                    func.lower(
                        func.coalesce(InventoryCatalogueItem.generic_name, "")
                    ).like(pattern, escape="\\"),
                    func.lower(
                        func.coalesce(InventoryCatalogueItem.composition, "")
                    ).like(pattern, escape="\\"),
                    func.lower(func.coalesce(InventoryCatalogueItem.brand, "")).like(
                        pattern, escape="\\"
                    ),
                    func.lower(
                        func.coalesce(InventoryCatalogueItem.strength, "")
                    ).like(pattern, escape="\\"),
                    func.lower(
                        func.coalesce(cast(InventoryCatalogueItem.synonyms, Text), "")
                    ).like(pattern, escape="\\"),
                )
            )

        cat_rows: List[InventoryCatalogueItem] = (
            cat_query.order_by(
                InventoryCatalogueItem.name.asc(),
                InventoryCatalogueItem.catalogue_code.asc(),
            )
            .limit(remaining)
            .all()
        )
        for cat in cat_rows:
            results.append(
                MedicineAutocompleteItem(
                    source="catalogue",
                    inventory_item_id=None,
                    catalogue_item_id=cat.id,
                    name=cat.name,
                    generic_name=cat.generic_name,
                    brand=cat.brand,
                    strength=cat.strength,
                    formulation=cat.formulation,
                    composition=cat.composition,
                    category=cat.category,
                    unit=cat.default_unit,
                )
            )

    return MedicineAutocompleteResponse(
        q=cleaned,
        items=results,
        total=len(results),
    )
