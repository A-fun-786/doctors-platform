"""Business logic for clinic patient registry, atomic PT-XXXX codes, lookup, RBAC, and PHI-free audit."""

from __future__ import annotations

from datetime import date
import re
import time
from typing import Any, List, Optional, Tuple
import uuid

from fastapi import HTTPException, Request, status
from sqlalchemy import Text, and_, case, cast, func, or_, select
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.core.database import set_db_tenant_context
from app.core.emr_access import (
    EmrActorRole,
    can_read_patient_profile,
    get_clinic_today,
    has_active_assigned_visit,
    resolve_emr_actor_role,
)
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.emr import EmrEncounter
from app.models.patient import Patient, PatientCodeCounter
from app.models.tenant import Tenant
from app.schemas.patient import (
    PatientCreateRequest,
    PatientDetailResponse,
    PatientDirectoryResponse,
    PatientDirectoryStats,
    PatientLookupItem,
    PatientLookupResponse,
    PatientSummaryResponse,
    PatientUpdateRequest,
)
from app.services.audit_service import record_audit_event

_PHONE_NON_DIGIT_RE = re.compile(r"\D")
_PHONE_QUERY_RE = re.compile(r"^[\d\s+\-()]+$")

DEMOGRAPHIC_FIELDS = frozenset(
    {
        "full_name",
        "phone",
        "gender",
        "date_of_birth",
        "age_years",
        "blood_group",
        "address",
        "emergency_contact",
    }
)
CLINICAL_BACKGROUND_FIELDS = frozenset(
    {
        "allergies_status",
        "allergies",
        "chronic_conditions",
        "medical_history_notes",
    }
)
TRIAGE_ALLOWED_FIELDS = DEMOGRAPHIC_FIELDS | {"allergies_status", "allergies"}
STAFF_DOCTOR_ALLOWED_FIELDS = CLINICAL_BACKGROUND_FIELDS
OWNER_ALLOWED_FIELDS = DEMOGRAPHIC_FIELDS | CLINICAL_BACKGROUND_FIELDS


def normalize_phone(raw: Optional[str]) -> str:
    """Strip all non-digit characters into a canonical phone digit string."""
    if not raw:
        return ""
    return _PHONE_NON_DIGIT_RE.sub("", str(raw).strip())


def phones_match(phone_a: Optional[str], phone_b: Optional[str]) -> bool:
    """Return True when two phone numbers match identically or via 10-digit national suffix."""
    da = normalize_phone(phone_a)
    db_digits = normalize_phone(phone_b)
    if not da or not db_digits:
        return False
    if da == db_digits:
        return True
    if (len(da) == 10 or len(db_digits) == 10) and len(da) >= 10 and len(db_digits) >= 10:
        return da[-10:] == db_digits[-10:]
    return False


def _escape_like(token: str) -> str:
    return token.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _clean_phone_column_expr():
    return func.replace(
        func.replace(
            func.replace(
                func.replace(func.replace(Patient.phone, " ", ""), "-", ""),
                "+",
                "",
            ),
            "(",
            "",
        ),
        ")",
        "",
    )


def _resolve_tenant_id(db: Session, current_doctor: Doctor) -> uuid.UUID:
    tenant_id = getattr(getattr(current_doctor, "tenant", None), "id", None)
    if tenant_id is None:
        tenant_id = getattr(current_doctor, "_jwt_tenant_id", None)
    if tenant_id is None:
        staff = getattr(current_doctor, "_current_staff", None)
        tenant_id = getattr(staff, "tenant_id", None) if staff is not None else None
    if tenant_id is None:
        tenant_id = db.scalar(select(Tenant.id).where(Tenant.doctor_id == current_doctor.id))
    if tenant_id is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Clinic workspace is not active.",
        )
    set_db_tenant_context(db, tenant_id)
    return tenant_id


def _resolve_tenant(db: Session, current_doctor: Doctor, tenant_id: uuid.UUID) -> Optional[Tenant]:
    tenant = getattr(current_doctor, "tenant", None)
    if tenant is not None and getattr(tenant, "id", None) == tenant_id:
        return tenant
    return db.query(Tenant).filter(Tenant.id == tenant_id).first()


def _resolve_actor(current_doctor: Doctor) -> Tuple[str, uuid.UUID, EmrActorRole]:
    role = resolve_emr_actor_role(current_doctor)
    if getattr(current_doctor, "_is_staff", False):
        staff = getattr(current_doctor, "_current_staff", None)
        staff_id = getattr(current_doctor, "_staff_id", None) or (
            getattr(staff, "id", None) if staff is not None else None
        )
        if staff_id is not None:
            return ("staff", staff_id, role)
    return ("doctor", current_doctor.id, role)


def _next_patient_code(db: Session, tenant_id: uuid.UUID) -> str:
    """Atomically allocate the next sequential per-tenant patient code (PT-XXXX)."""
    bind = db.get_bind()
    dialect_name = bind.dialect.name if bind is not None else ""

    if dialect_name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        stmt = (
            pg_insert(PatientCodeCounter)
            .values(tenant_id=tenant_id, next_seq=1)
            .on_conflict_do_nothing(index_elements=["tenant_id"])
        )
        db.execute(stmt)
        counter = (
            db.query(PatientCodeCounter)
            .filter(PatientCodeCounter.tenant_id == tenant_id)
            .with_for_update()
            .one()
        )
        seq = int(counter.next_seq)
        counter.next_seq = seq + 1
        db.flush()
        return f"PT-{seq:04d}"

    for attempt in range(25):
        try:
            counter = (
                db.query(PatientCodeCounter)
                .filter(PatientCodeCounter.tenant_id == tenant_id)
                .first()
            )
            if counter is None:
                try:
                    with db.begin_nested():
                        db.add(PatientCodeCounter(tenant_id=tenant_id, next_seq=2))
                        db.flush()
                    return "PT-0001"
                except IntegrityError:
                    continue

            seq = int(counter.next_seq)
            updated = (
                db.query(PatientCodeCounter)
                .filter(
                    PatientCodeCounter.tenant_id == tenant_id,
                    PatientCodeCounter.next_seq == seq,
                )
                .update({PatientCodeCounter.next_seq: seq + 1}, synchronize_session=False)
            )
            if updated == 1:
                db.expire(counter)
                return f"PT-{seq:04d}"
            db.expire_all()
        except OperationalError:
            if attempt >= 24:
                raise
            time.sleep(0.01)

    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Could not allocate patient code due to concurrent updates. Please retry.",
    )


def _find_exact_duplicate_patient(
    db: Session,
    tenant_id: uuid.UUID,
    normalized_phone: str,
    full_name: str,
) -> Optional[Patient]:
    name_key = full_name.strip().lower()
    if not normalized_phone or not name_key:
        return None
    candidates = (
        db.query(Patient)
        .filter(
            Patient.tenant_id == tenant_id,
            Patient.is_active.is_(True),
            func.lower(Patient.full_name) == name_key,
        )
        .order_by(Patient.created_at.asc())
        .all()
    )
    for candidate in candidates:
        if phones_match(candidate.phone, normalized_phone):
            return candidate
    return None


def _get_patient_encounter_stats(
    db: Session,
    tenant_id: uuid.UUID,
    patient_id: uuid.UUID,
) -> Tuple[int, Optional[date], bool]:
    row = (
        db.query(
            func.count(EmrEncounter.id),
            func.max(EmrEncounter.visit_date),
            func.coalesce(func.max(case((EmrEncounter.status == "DRAFT", 1), else_=0)), 0),
        )
        .filter(
            EmrEncounter.tenant_id == tenant_id,
            EmrEncounter.patient_id == patient_id,
            EmrEncounter.status != "VOIDED",
        )
        .one()
    )
    return int(row[0] or 0), row[1], bool(row[2])


def _build_patient_detail_response(
    patient: Patient,
    role: EmrActorRole,
    total_visits: int,
    last_visit_date: Optional[date],
    has_open_draft: bool,
    duplicate_warning: Optional[str] = None,
) -> PatientDetailResponse:
    is_triage = role == EmrActorRole.TRIAGE
    can_edit_demographics = role in (EmrActorRole.OWNER, EmrActorRole.TRIAGE)
    can_edit_clinical_background = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR)
    can_view_timeline = role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR)
    can_deactivate = role == EmrActorRole.OWNER

    return PatientDetailResponse(
        id=patient.id,
        tenant_id=patient.tenant_id,
        doctor_id=patient.doctor_id,
        patient_code=patient.patient_code,
        full_name=patient.full_name,
        phone=patient.phone,
        gender=patient.gender,
        date_of_birth=patient.date_of_birth,
        age_years=patient.age_years,
        blood_group=patient.blood_group,
        address=patient.address,
        emergency_contact=patient.emergency_contact,
        allergies_status=patient.allergies_status,
        allergies=list(patient.allergies or []),
        chronic_conditions=[] if is_triage else list(patient.chronic_conditions or []),
        medical_history_notes=None if is_triage else patient.medical_history_notes,
        is_active=bool(patient.is_active),
        created_by_id=patient.created_by_id,
        created_at=patient.created_at,
        updated_at=patient.updated_at,
        total_visits=total_visits,
        last_visit_date=last_visit_date,
        has_open_draft=has_open_draft,
        duplicate_warning=duplicate_warning,
        can_edit_demographics=can_edit_demographics,
        can_edit_clinical_background=can_edit_clinical_background,
        can_view_timeline=can_view_timeline,
        can_deactivate=can_deactivate,
    )


def lookup_patients(
    db: Session,
    current_doctor: Doctor,
    phone: Optional[str] = None,
    name: Optional[str] = None,
    limit: int = 10,
) -> PatientLookupResponse:
    """Lightweight active-patient lookup for receptionists/triage and clinic owner."""
    role = resolve_emr_actor_role(current_doctor)
    if role not in (EmrActorRole.OWNER, EmrActorRole.TRIAGE):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only clinic owners or triage/front-desk staff may look up patients.",
        )

    tenant_id = _resolve_tenant_id(db, current_doctor)
    phone_digits = normalize_phone(phone)
    name_clean = (name or "").strip()

    if not phone_digits and not name_clean:
        return PatientLookupResponse(items=[], has_exact_duplicate=False)

    query = db.query(Patient).filter(
        Patient.tenant_id == tenant_id,
        Patient.is_active.is_(True),
    )

    if phone_digits:
        clean_col = _clean_phone_column_expr()
        patterns = [phone_digits]
        if len(phone_digits) > 10:
            patterns.append(phone_digits[-10:])
        query = query.filter(
            or_(*(clean_col.like(f"%{_escape_like(p)}%", escape="\\") for p in patterns))
        )
    else:
        query = query.filter(
            Patient.full_name.ilike(f"%{_escape_like(name_clean)}%", escape="\\")
        )

    if name_clean:
        query = query.order_by(
            case((func.lower(Patient.full_name) == name_clean.lower(), 0), else_=1).asc(),
            Patient.full_name.asc(),
            Patient.created_at.desc(),
        )
    else:
        query = query.order_by(Patient.full_name.asc(), Patient.created_at.desc())

    rows = query.limit(limit).all()

    has_exact_duplicate = False
    if phone_digits and name_clean:
        name_key = name_clean.lower()
        has_exact_duplicate = any(
            phones_match(row.phone, phone_digits) and row.full_name.strip().lower() == name_key
            for row in rows
        )
        if not has_exact_duplicate and len(rows) == limit:
            has_exact_duplicate = (
                _find_exact_duplicate_patient(db, tenant_id, phone_digits, name_clean) is not None
            )

    return PatientLookupResponse(
        items=[PatientLookupItem.model_validate(row) for row in rows],
        has_exact_duplicate=has_exact_duplicate,
    )


def create_patient(
    db: Session,
    current_doctor: Doctor,
    payload: PatientCreateRequest,
    request: Optional[Request] = None,
) -> PatientDetailResponse:
    """Create a patient with atomic PT-XXXX code allocation and soft-duplicate warning."""
    role = resolve_emr_actor_role(current_doctor)
    if role not in (EmrActorRole.OWNER, EmrActorRole.TRIAGE):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only clinic owners or triage/front-desk staff may create patients.",
        )

    if role == EmrActorRole.TRIAGE and (
        ("chronic_conditions" in payload.model_fields_set and bool(payload.chronic_conditions))
        or (
            "medical_history_notes" in payload.model_fields_set
            and payload.medical_history_notes is not None
        )
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Triage staff cannot set chronic conditions or medical history notes.",
        )

    tenant_id = _resolve_tenant_id(db, current_doctor)
    actor_type, actor_id, _ = _resolve_actor(current_doctor)
    normalized_phone = normalize_phone(payload.phone)

    exact_dup = _find_exact_duplicate_patient(db, tenant_id, normalized_phone, payload.full_name)
    duplicate_warning = (
        f"Potential duplicate: {exact_dup.full_name} ({exact_dup.patient_code}) already matches this phone and name."
        if exact_dup is not None
        else None
    )

    patient_code = _next_patient_code(db, tenant_id)
    patient = Patient(
        tenant_id=tenant_id,
        doctor_id=current_doctor.id,
        patient_code=patient_code,
        full_name=payload.full_name,
        phone=normalized_phone,
        gender=payload.gender,
        date_of_birth=payload.date_of_birth,
        age_years=payload.age_years,
        blood_group=payload.blood_group,
        address=payload.address,
        emergency_contact=payload.emergency_contact,
        allergies_status=payload.allergies_status,
        allergies=list(payload.allergies),
        chronic_conditions=list(payload.chronic_conditions) if role == EmrActorRole.OWNER else [],
        medical_history_notes=payload.medical_history_notes if role == EmrActorRole.OWNER else None,
        is_active=True,
        created_by_id=actor_id,
    )
    db.add(patient)
    db.flush()

    record_audit_event(
        db=db,
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action="PATIENT_CREATED",
        request=request,
        metadata={
            "patient_id": str(patient.id),
            "actor_role": role.value,
            "has_duplicate_warning": duplicate_warning is not None,
        },
        commit=False,
    )
    db.commit()
    set_db_tenant_context(db, tenant_id)
    db.refresh(patient)

    return _build_patient_detail_response(
        patient=patient,
        role=role,
        total_visits=0,
        last_visit_date=None,
        has_open_draft=False,
        duplicate_warning=duplicate_warning,
    )


def list_patients_directory(
    db: Session,
    current_doctor: Doctor,
    q: Optional[str] = None,
    has_open_draft: Optional[bool] = None,
    include_inactive: bool = False,
    chronic_condition: Optional[str] = None,
    page: int = 1,
    page_size: int = 25,
) -> PatientDirectoryResponse:
    """Owner-only paginated patient directory with O(1) encounter aggregates and KPI stats."""
    if resolve_emr_actor_role(current_doctor) != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic administrator may access the patient directory.",
        )

    tenant_id = _resolve_tenant_id(db, current_doctor)
    tenant = _resolve_tenant(db, current_doctor, tenant_id)
    clinic_today = get_clinic_today(tenant)

    enc_agg = (
        db.query(
            EmrEncounter.patient_id.label("patient_id"),
            func.max(EmrEncounter.visit_date).label("last_visit_date"),
            func.count(EmrEncounter.id).label("total_visits"),
            func.max(case((EmrEncounter.status == "DRAFT", 1), else_=0)).label("has_open_draft_int"),
        )
        .filter(
            EmrEncounter.tenant_id == tenant_id,
            EmrEncounter.status != "VOIDED",
        )
        .group_by(EmrEncounter.patient_id)
        .subquery()
    )

    base_query = (
        db.query(
            Patient,
            enc_agg.c.last_visit_date,
            func.coalesce(enc_agg.c.has_open_draft_int, 0).label("has_open_draft_int"),
            func.coalesce(enc_agg.c.total_visits, 0).label("total_visits"),
        )
        .outerjoin(enc_agg, enc_agg.c.patient_id == Patient.id)
        .filter(Patient.tenant_id == tenant_id)
    )

    if not include_inactive:
        base_query = base_query.filter(Patient.is_active.is_(True))

    q_clean = (q or "").strip()
    if q_clean:
        q_like = f"%{_escape_like(q_clean)}%"
        predicates: List[Any] = [
            Patient.full_name.ilike(q_like, escape="\\"),
            Patient.patient_code.ilike(q_like, escape="\\"),
            Patient.phone.ilike(q_like, escape="\\"),
        ]
        # Only run digit-normalized phone matching when the query is strictly phone-shaped,
        # so alphanumeric codes like "PT-0001" do not extract "0001" and match unrelated phones.
        if _PHONE_QUERY_RE.fullmatch(q_clean):
            q_digits = normalize_phone(q_clean)
            if len(q_digits) >= 3:
                clean_col = _clean_phone_column_expr()
                predicates.append(clean_col.like(f"%{_escape_like(q_digits)}%", escape="\\"))
                if len(q_digits) > 10:
                    predicates.append(clean_col.like(f"%{_escape_like(q_digits[-10:])}%", escape="\\"))
        base_query = base_query.filter(or_(*predicates))

    if has_open_draft is True:
        base_query = base_query.filter(func.coalesce(enc_agg.c.has_open_draft_int, 0) == 1)
    elif has_open_draft is False:
        base_query = base_query.filter(func.coalesce(enc_agg.c.has_open_draft_int, 0) == 0)

    cond_clean = (chronic_condition or "").strip()
    if cond_clean:
        base_query = base_query.filter(
            cast(Patient.chronic_conditions, Text).ilike(
                f"%{_escape_like(cond_clean)}%",
                escape="\\",
            )
        )

    total = int(base_query.with_entities(func.count(Patient.id)).scalar() or 0)
    offset = max(0, (page - 1) * page_size)
    rows = (
        base_query.order_by(
            case((enc_agg.c.last_visit_date.is_(None), 1), else_=0).asc(),
            enc_agg.c.last_visit_date.desc(),
            Patient.created_at.desc(),
            Patient.id.desc(),
        )
        .offset(offset)
        .limit(page_size)
        .all()
    )

    items = [
        PatientSummaryResponse(
            id=patient.id,
            patient_code=patient.patient_code,
            full_name=patient.full_name,
            phone=patient.phone,
            gender=patient.gender,
            date_of_birth=patient.date_of_birth,
            age_years=patient.age_years,
            blood_group=patient.blood_group,
            allergies_status=patient.allergies_status,
            allergies=list(patient.allergies or []),
            chronic_conditions=list(patient.chronic_conditions or []),
            is_active=bool(patient.is_active),
            last_visit_date=last_visit_date,
            has_open_draft=bool(has_open_draft_int),
            total_visits=int(total_visits or 0),
            created_at=patient.created_at,
        )
        for patient, last_visit_date, has_open_draft_int, total_visits in rows
    ]

    total_patients = int(
        db.query(func.count(Patient.id))
        .filter(Patient.tenant_id == tenant_id, Patient.is_active.is_(True))
        .scalar()
        or 0
    )
    enc_stats = (
        db.query(
            func.coalesce(
                func.sum(
                    case(
                        (
                            and_(
                                EmrEncounter.visit_date == clinic_today,
                                EmrEncounter.status != "VOIDED",
                            ),
                            1,
                        ),
                        else_=0,
                    )
                ),
                0,
            ),
            func.coalesce(
                func.sum(case((EmrEncounter.status == "DRAFT", 1), else_=0)),
                0,
            ),
        )
        .filter(EmrEncounter.tenant_id == tenant_id)
        .one()
    )

    return PatientDirectoryResponse(
        items=items,
        page=page,
        page_size=page_size,
        total=total,
        stats=PatientDirectoryStats(
            total_patients=total_patients,
            visits_today=int(enc_stats[0] or 0),
            open_drafts_count=int(enc_stats[1] or 0),
        ),
    )


def get_patient_detail(
    db: Session,
    current_doctor: Doctor,
    patient_id: uuid.UUID,
    request: Optional[Request] = None,
) -> PatientDetailResponse:
    """Fetch a tenant-scoped patient profile applying §2 RBAC and TRIAGE clinical redaction."""
    tenant_id = _resolve_tenant_id(db, current_doctor)
    patient = (
        db.query(Patient)
        .filter(Patient.id == patient_id, Patient.tenant_id == tenant_id)
        .first()
    )
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")

    tenant = _resolve_tenant(db, current_doctor, tenant_id)
    clinic_today = get_clinic_today(tenant)
    if not can_read_patient_profile(db, current_doctor, patient, clinic_today):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to view this patient profile.",
        )

    role = resolve_emr_actor_role(current_doctor)
    total_visits, last_visit_date, has_open_draft = _get_patient_encounter_stats(
        db, tenant_id, patient.id
    )

    if role in (EmrActorRole.OWNER, EmrActorRole.STAFF_DOCTOR):
        actor_type, actor_id, _ = _resolve_actor(current_doctor)
        record_audit_event(
            db=db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="EMR_VIEWED",
            request=request,
            metadata={
                "patient_id": str(patient.id),
                "actor_role": role.value,
            },
            commit=True,
        )

    return _build_patient_detail_response(
        patient=patient,
        role=role,
        total_visits=total_visits,
        last_visit_date=last_visit_date,
        has_open_draft=has_open_draft,
    )


def update_patient(
    db: Session,
    current_doctor: Doctor,
    patient_id: uuid.UUID,
    payload: PatientUpdateRequest,
    request: Optional[Request] = None,
) -> PatientDetailResponse:
    """Update a patient profile enforcing field-level RBAC via payload.model_fields_set."""
    tenant_id = _resolve_tenant_id(db, current_doctor)
    patient = (
        db.query(Patient)
        .filter(Patient.id == patient_id, Patient.tenant_id == tenant_id)
        .first()
    )
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")

    role = resolve_emr_actor_role(current_doctor)
    if role not in (EmrActorRole.OWNER, EmrActorRole.TRIAGE, EmrActorRole.STAFF_DOCTOR):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to update this patient profile.",
        )

    tenant = _resolve_tenant(db, current_doctor, tenant_id)
    clinic_today = get_clinic_today(tenant)

    if role == EmrActorRole.STAFF_DOCTOR:
        staff = getattr(current_doctor, "_current_staff", None)
        staff_id = getattr(current_doctor, "_staff_id", None) or (
            getattr(staff, "id", None) if staff is not None else None
        )
        if staff_id is None or not has_active_assigned_visit(
            db, tenant_id, staff_id, patient.id, clinic_today
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Staff doctors may only update patients with an active assigned visit today.",
            )
        allowed_fields = STAFF_DOCTOR_ALLOWED_FIELDS
    elif role == EmrActorRole.TRIAGE:
        allowed_fields = TRIAGE_ALLOWED_FIELDS
    else:
        allowed_fields = OWNER_ALLOWED_FIELDS

    fields_set = set(payload.model_fields_set)
    disallowed = fields_set - allowed_fields
    if disallowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"You are not permitted to modify fields: {', '.join(sorted(disallowed))}.",
        )

    effective_status = (
        payload.allergies_status if "allergies_status" in fields_set else patient.allergies_status
    )
    effective_allergies = (
        payload.allergies if "allergies" in fields_set else list(patient.allergies or [])
    )
    if effective_allergies and effective_status != "RECORDED":
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="allergies must be empty unless allergies_status is RECORDED.",
        )

    if fields_set:
        for field_name in fields_set:
            if field_name == "phone":
                patient.phone = normalize_phone(payload.phone)
            else:
                setattr(patient, field_name, getattr(payload, field_name))

        actor_type, actor_id, _ = _resolve_actor(current_doctor)
        record_audit_event(
            db=db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="PATIENT_UPDATED",
            request=request,
            metadata={
                "patient_id": str(patient.id),
                "actor_role": role.value,
                "changed_fields": sorted(fields_set),
            },
            commit=False,
        )
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(patient)

    total_visits, last_visit_date, has_open_draft = _get_patient_encounter_stats(
        db, tenant_id, patient.id
    )
    return _build_patient_detail_response(
        patient=patient,
        role=role,
        total_visits=total_visits,
        last_visit_date=last_visit_date,
        has_open_draft=has_open_draft,
    )


def deactivate_patient(
    db: Session,
    current_doctor: Doctor,
    patient_id: uuid.UUID,
    request: Optional[Request] = None,
) -> PatientDetailResponse:
    """Owner-only soft deactivation blocked if BOOKED appointments or DRAFT encounters exist."""
    if resolve_emr_actor_role(current_doctor) != EmrActorRole.OWNER:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only the clinic administrator may deactivate a patient.",
        )

    tenant_id = _resolve_tenant_id(db, current_doctor)
    patient = (
        db.query(Patient)
        .filter(Patient.id == patient_id, Patient.tenant_id == tenant_id)
        .first()
    )
    if patient is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient not found.")

    has_booked_appointment = (
        db.query(Appointment.id)
        .filter(
            Appointment.tenant_id == tenant_id,
            Appointment.patient_id == patient.id,
            Appointment.status == "BOOKED",
        )
        .first()
        is not None
    )
    if has_booked_appointment:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot deactivate patient with active booked appointments.",
        )

    has_draft_encounter = (
        db.query(EmrEncounter.id)
        .filter(
            EmrEncounter.tenant_id == tenant_id,
            EmrEncounter.patient_id == patient.id,
            EmrEncounter.status == "DRAFT",
        )
        .first()
        is not None
    )
    if has_draft_encounter:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot deactivate patient with open draft encounters.",
        )

    if patient.is_active:
        patient.is_active = False
        actor_type, actor_id, _ = _resolve_actor(current_doctor)
        record_audit_event(
            db=db,
            tenant_id=tenant_id,
            actor_type=actor_type,
            actor_id=actor_id,
            action="PATIENT_DEACTIVATED",
            request=request,
            metadata={
                "patient_id": str(patient.id),
                "actor_role": EmrActorRole.OWNER.value,
            },
            commit=False,
        )
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(patient)

    total_visits, last_visit_date, has_open_draft = _get_patient_encounter_stats(
        db, tenant_id, patient.id
    )
    return _build_patient_detail_response(
        patient=patient,
        role=EmrActorRole.OWNER,
        total_visits=total_visits,
        last_visit_date=last_visit_date,
        has_open_draft=has_open_draft,
    )
