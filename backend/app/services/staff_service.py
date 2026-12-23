import re
import uuid
from datetime import date
from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy import select, func, and_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.database import set_db_tenant_context, staff_login_email_exists
from app.core.logging import get_logger
from app.models.doctor import Doctor
from app.models.tenant import Tenant
from app.models.staff import StaffMember, is_doctor_role
from app.models.appointment import Appointment
from app.repositories.staff_repository import StaffRepository
from app.schemas.staff import (
    StaffMemberCreate,
    StaffMemberUpdate,
    StaffSummaryMetricsResponse,
)
from app.services.audit_service import record_audit_event

logger = get_logger("staff_service")

HONORIFICS = {
    "dr", "dr.", "doctor", "mr", "mr.", "mrs", "mrs.", "ms", "ms.",
    "prof", "prof.", "nurse", "sister", "brother"
}
USERNAME_REGEX = re.compile(r"^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.-]+(?::\d{1,5})?)?$")


def sanitize_clinic_slug(clinic_name: Optional[str], tenant_slug: Optional[str] = None) -> str:
    """Normalize tenant slug (preferred) or clinic name into a lowercase domain label."""
    if tenant_slug and tenant_slug.strip():
        slug_clean = re.sub(r"[^a-z0-9-]+", "-", tenant_slug.strip().lower()).strip("-")[:40]
        if slug_clean:
            return slug_clean
    raw = (clinic_name or "").strip() or "clinic"
    cleaned = re.sub(r"[^a-z0-9]+", "", raw.lower())[:30]
    return cleaned or "clinic"


def resolve_staff_domain(
    tenant_slug: Optional[str] = None,
    clinic_name: Optional[str] = None,
    base_domain: Optional[str] = None,
) -> str:
    """Return the locked `@{slug}.{TENANT_BASE_DOMAIN}` domain suffix for staff User IDs."""
    cfg = get_settings()
    if tenant_slug and tenant_slug.strip():
        effective_base = (base_domain or cfg.TENANT_BASE_DOMAIN or "gosmartclinic.com").strip().lower()
        return f"{sanitize_clinic_slug(None, tenant_slug)}.{effective_base}"
    effective_base = (base_domain or "gosmartclinic.com").strip().lower()
    return f"{sanitize_clinic_slug(clinic_name, None)}.{effective_base}"


def _lock_custom_username_to_domain(raw_username: str, expected_domain: str) -> str:
    """Validate and lock a custom staff User ID strictly to `@{expected_domain}`."""
    cleaned = raw_username.strip().lower()
    if not (3 <= len(cleaned) <= 150 and USERNAME_REGEX.match(cleaned)):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"User ID must be between 3 and 150 characters (e.g. name@{expected_domain}).",
        )
    if "@" in cleaned:
        local_part, dom_part = cleaned.split("@", 1)
        if not local_part:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Staff User ID cannot start with '@'.",
            )
        if dom_part != expected_domain.lower():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Staff User ID must use this clinic's domain (@{expected_domain}).",
            )
        locked = f"{local_part}@{expected_domain.lower()}"
    else:
        locked = f"{cleaned}@{expected_domain.lower()}"

    if len(locked) > 150 or not USERNAME_REGEX.match(locked):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"User ID must be between 3 and 150 characters (e.g. name@{expected_domain}).",
        )
    return locked


def generate_username_candidates(
    full_name: str,
    clinic_name: Optional[str] = None,
    tenant_slug: Optional[str] = None,
    base_domain: Optional[str] = None,
) -> List[str]:
    """
    Generate candidate staff User IDs locked to `@{tenant.slug}.{TENANT_BASE_DOMAIN}`:
    Default: name@{slug}.{base_domain}
    On collision: name1@{slug}.{base_domain}, name2@{slug}.{base_domain}, ...
    Guarantees every candidate is 3-150 chars and matches USERNAME_REGEX.
    """
    raw_tokens = re.findall(r"[a-zA-Z0-9]+", (full_name or "").lower())
    tokens = [t for t in raw_tokens if t not in HONORIFICS]
    if not tokens:
        tokens = raw_tokens or ["staff"]

    if len(tokens) == 1:
        local_base = tokens[0][:30]
    else:
        local_base = f"{tokens[0][:14]}.{tokens[-1][:14]}"

    domain = resolve_staff_domain(
        tenant_slug=tenant_slug,
        clinic_name=clinic_name,
        base_domain=base_domain,
    )

    raw_candidates: List[str] = [f"{local_base}@{domain}"]
    for i in range(1, 200):
        raw_candidates.append(f"{local_base}{i}@{domain}")

    seen = set()
    ordered: List[str] = []
    for c in raw_candidates:
        if 3 <= len(c) <= 150 and USERNAME_REGEX.match(c) and c not in seen:
            seen.add(c)
            ordered.append(c)
    return ordered


def generate_unique_staff_username(
    db: Session,
    full_name: str,
    doctor_id: Optional[uuid.UUID] = None,
    exclude_staff_id: Optional[uuid.UUID] = None,
    clinic_name: Optional[str] = None,
    tenant_slug: Optional[str] = None,
) -> str:
    """
    Generate the next available unique User ID for a staff member in the format
    name@clinicname.gosmartclinic.com (with incremental numbers on collision).
    """
    if tenant_slug is None and doctor_id is not None:
        tenant = db.scalar(select(Tenant).where(Tenant.doctor_id == doctor_id))
        if tenant:
            clinic_name = tenant.clinic_name
            tenant_slug = tenant.slug

    candidates = generate_username_candidates(
        full_name, clinic_name=clinic_name, tenant_slug=tenant_slug
    )
    chunk_size = 50
    for i in range(0, len(candidates), chunk_size):
        chunk = candidates[i : i + chunk_size]
        chunk_lowers = [c.lower() for c in chunk]
        stmt = select(func.lower(StaffMember.username)).where(
            func.lower(StaffMember.username).in_(chunk_lowers)
        )
        if exclude_staff_id is not None:
            stmt = stmt.where(StaffMember.id != exclude_staff_id)
        existing = set(db.scalars(stmt).all())
        for candidate in chunk:
            if candidate.lower() not in existing:
                return candidate

    domain = resolve_staff_domain(tenant_slug=tenant_slug, clinic_name=clinic_name)
    return f"staff.{uuid.uuid4().hex[:6]}@{domain}"


def _escape_like(value: str) -> str:
    """Escape SQL LIKE/ILIKE wildcard characters (\\, %, _) for literal substring matching."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class StaffService:
    def __init__(self, db: Session, repo: Optional[StaffRepository] = None):
        self.db = db
        self.repo = repo or StaffRepository(db)

    def list_staff(
        self,
        doctor_id: uuid.UUID,
        department: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        page_size: Optional[int] = None,
    ) -> List[StaffMember]:
        items, _ = self.repo.list_for_doctor(
            doctor_id=doctor_id,
            department=department,
            role=role,
            status=status,
            search=search,
            page=page,
            page_size=page_size,
        )
        return items

    def list_staff_with_total(
        self,
        doctor_id: uuid.UUID,
        department: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        page_size: Optional[int] = None,
    ) -> tuple[List[StaffMember], int]:
        return self.repo.list_for_doctor(
            doctor_id=doctor_id,
            department=department,
            role=role,
            status=status,
            search=search,
            page=page,
            page_size=page_size,
        )

    def get_staff_by_id(
        self, doctor_id: uuid.UUID, staff_id: uuid.UUID
    ) -> Optional[StaffMember]:
        return self.repo.get_for_doctor(doctor_id, staff_id)

    def create_staff(
        self, doctor_id: uuid.UUID, data: StaffMemberCreate
    ) -> StaffMember:
        email = data.email.strip().lower() if data.email else None
        tenant = self.db.scalar(select(Tenant).where(Tenant.doctor_id == doctor_id))
        tenant_slug = tenant.slug if tenant is not None else "clinic"
        expected_domain = resolve_staff_domain(tenant_slug=tenant_slug)

        # User ID assignment & uniqueness validation (strictly locked to @{tenant.slug}.{TENANT_BASE_DOMAIN})
        auto_generated_username = False
        if data.username and data.username.strip():
            username = _lock_custom_username_to_domain(data.username, expected_domain)
            existing_user = self.db.scalar(
                select(StaffMember).where(func.lower(StaffMember.username) == username)
            )
            if existing_user:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A staff member with this User ID already exists",
                )
        else:
            auto_generated_username = True
            username = generate_unique_staff_username(
                self.db, data.full_name, doctor_id=doctor_id, tenant_slug=tenant_slug
            )

        # Validate email uniqueness against any active login-enabled staff account or doctor
        if email:
            if staff_login_email_exists(self.db, email):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="A staff member with this login email already exists",
                )
            existing_doctor = self.db.scalar(
                select(Doctor).where(func.lower(Doctor.email) == email)
            )
            if existing_doctor:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="An account with this email already exists as a clinic administrator",
                )

        is_doctor = is_doctor_role(data.role)
        staff = StaffMember(
            doctor_id=doctor_id,
            tenant_id=tenant.id if tenant is not None else None,
            full_name=data.full_name.strip(),
            username=username,
            email=email,
            phone=data.phone.strip() if data.phone else None,
            role=data.role.strip(),
            speciality=data.speciality.strip() if data.speciality else None,
            qualification=(
                data.qualification.strip()
                if is_doctor and data.qualification and data.qualification.strip()
                else None
            ),
            registration_number=(
                data.registration_number.strip()
                if is_doctor and data.registration_number and data.registration_number.strip()
                else None
            ),
            department=data.department.strip() if data.department else "Clinical",
            employment_type=data.employment_type,
            status=data.status,
            joining_date=data.joining_date or date.today(),
            base_salary_paise=data.base_salary_paise,
            emergency_contact=data.emergency_contact.strip() if data.emergency_contact else None,
            notes=data.notes.strip() if data.notes else None,
            can_login=data.can_login,
            can_manage_inventory=bool(data.can_manage_inventory),
            hashed_password=None,
            must_change_password=False,
            token_version=1,
        )
        tenant_id_for_rls = tenant.id if tenant is not None else None

        def _queue_staff_created_audit(member: StaffMember) -> None:
            if tenant_id_for_rls is None:
                return
            record_audit_event(
                self.db,
                tenant_id=tenant_id_for_rls,
                actor_type="doctor",
                actor_id=doctor_id,
                action="staff_created",
                metadata={
                    "staff_name": member.full_name,
                    "role": member.role,
                    "username": member.username,
                    "can_login": member.can_login,
                    "can_manage_inventory": member.can_manage_inventory,
                },
            )

        if tenant_id_for_rls is not None:
            set_db_tenant_context(self.db, tenant_id_for_rls)
        self.db.add(staff)
        _queue_staff_created_audit(staff)
        try:
            self.db.commit()
            if tenant_id_for_rls is not None:
                set_db_tenant_context(self.db, tenant_id_for_rls)
            self.db.refresh(staff)
        except IntegrityError as exc:
            self.db.rollback()
            active_exc: IntegrityError = exc
            if auto_generated_username:
                # Concurrent insert may have claimed the generated username; retry with a unique suffix
                domain_part = username.split("@", 1)[1] if "@" in username else "clinic.gosmartclinic.com"
                staff.username = f"staff.{uuid.uuid4().hex[:6]}@{domain_part}"
                if tenant_id_for_rls is not None:
                    set_db_tenant_context(self.db, tenant_id_for_rls)
                self.db.add(staff)
                _queue_staff_created_audit(staff)
                try:
                    self.db.commit()
                    if tenant_id_for_rls is not None:
                        set_db_tenant_context(self.db, tenant_id_for_rls)
                    self.db.refresh(staff)
                    return staff
                except IntegrityError as retry_exc:
                    active_exc = retry_exc
                    self.db.rollback()
            err_msg = str(getattr(active_exc, "orig", active_exc)).lower()
            logger.warning("IntegrityError in create_staff for doctor_id=%s: %s", doctor_id, err_msg)
            is_unique = (
                "unique" in err_msg
                or "duplicate" in err_msg
                or "uq_staff_" in err_msg
            )
            detail = (
                "A database conflict occurred while creating the staff record (duplicate User ID or email)."
                if is_unique
                else "A database constraint prevented creating the staff record. Please verify required fields and database migrations."
            )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=detail,
            )
        return staff

    def update_staff(
        self, doctor_id: uuid.UUID, staff_id: uuid.UUID, data: StaffMemberUpdate
    ) -> Optional[StaffMember]:
        staff = self.get_staff_by_id(doctor_id, staff_id)
        if not staff:
            return None

        update_dict = data.model_dump(exclude_unset=True)

        tenant = self.db.scalar(select(Tenant).where(Tenant.doctor_id == doctor_id))
        tenant_slug = tenant.slug if tenant is not None else "clinic"
        expected_domain = resolve_staff_domain(tenant_slug=tenant_slug)
        previous_role = staff.role
        previous_can_manage_inventory = bool(staff.can_manage_inventory)

        # Handle username update (strictly locked to @{tenant.slug}.{TENANT_BASE_DOMAIN})
        if "username" in update_dict:
            new_username = update_dict.pop("username")
            if new_username:
                new_username = _lock_custom_username_to_domain(new_username, expected_domain)
                existing = self.db.scalar(
                    select(StaffMember).where(
                        and_(
                            func.lower(StaffMember.username) == new_username,
                            StaffMember.id != staff.id,
                        )
                    )
                )
                if existing:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="A staff member with this User ID already exists",
                    )
                staff.username = new_username

        # Handle can_login toggle & status deactivation (revoke active JWTs/codes immediately)
        was_can_login = bool(staff.can_login)
        was_active = staff.status == "active"
        should_bump_token_version = False
        if "can_login" in update_dict and update_dict["can_login"] is True:
            if not staff.username:
                staff.username = generate_unique_staff_username(
                    self.db, staff.full_name, doctor_id=staff.doctor_id, exclude_staff_id=staff.id
                )
        elif was_can_login and "can_login" in update_dict and update_dict["can_login"] is False:
            should_bump_token_version = True
        elif staff.can_login and not staff.username:
            staff.username = generate_unique_staff_username(
                self.db, staff.full_name, doctor_id=staff.doctor_id, exclude_staff_id=staff.id
            )

        if (
            was_active
            and "status" in update_dict
            and isinstance(update_dict["status"], str)
            and update_dict["status"].strip() != "active"
        ):
            should_bump_token_version = True

        if should_bump_token_version:
            staff.token_version = (staff.token_version or 1) + 1
            from app.services.auth_service import revoke_user_refresh_tokens
            revoke_user_refresh_tokens(self.db, "staff", staff.id)

        # Enforce email uniqueness across portal login-enabled accounts
        target_email = update_dict.get("email", staff.email)
        if target_email:
            norm_email = (
                target_email.strip().lower()
                if isinstance(target_email, str) and target_email.strip()
                else None
            )
            if norm_email:
                if staff_login_email_exists(self.db, norm_email, exclude_staff_id=staff.id):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="A staff member with this login email already exists",
                    )
                existing_doctor = self.db.scalar(
                    select(Doctor).where(func.lower(Doctor.email) == norm_email)
                )
                if existing_doctor:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="An account with this email already exists as a clinic administrator",
                    )

        non_nullable_fields = {
            "can_login",
            "can_manage_inventory",
            "full_name",
            "role",
            "department",
            "employment_type",
            "status",
            "joining_date",
        }
        for field, value in update_dict.items():
            if field in non_nullable_fields and value is None:
                continue
            if field == "base_salary_paise":
                staff.base_salary_paise = 0 if value is None else value
            elif field == "email":
                norm_email = value.strip().lower() if (value and isinstance(value, str) and value.strip()) else None
                setattr(staff, "email", norm_email)
            elif field in ("qualification", "registration_number"):
                norm_val = value.strip() if (value and isinstance(value, str) and value.strip()) else None
                setattr(staff, field, norm_val)
            elif value is not None and isinstance(value, str):
                setattr(staff, field, value.strip())
            else:
                setattr(staff, field, value)

        # If role is updated to a non-doctor role, ensure speciality is cleared;
        # if doctor role, guarantee speciality always defaults to "General Physician".
        if "role" in update_dict and not staff.is_doctor:
            if "speciality" not in update_dict:
                staff.speciality = None
        elif staff.is_doctor and not (staff.speciality or "").strip():
            staff.speciality = "General Physician"

        # Non-doctor staff members never retain doctor credentials (even when role is omitted)
        if not staff.is_doctor:
            staff.qualification = None
            staff.registration_number = None

        if tenant is not None:
            if "role" in update_dict and staff.role != previous_role:
                record_audit_event(
                    self.db,
                    tenant_id=tenant.id,
                    actor_type="doctor",
                    actor_id=doctor_id,
                    action="staff_role_changed",
                    metadata={
                        "staff_id": str(staff.id),
                        "old_role": previous_role,
                        "new_role": staff.role,
                    },
                )
            if should_bump_token_version:
                record_audit_event(
                    self.db,
                    tenant_id=tenant.id,
                    actor_type="doctor",
                    actor_id=doctor_id,
                    action="staff_deactivated",
                    metadata={
                        "staff_id": str(staff.id),
                        "status": staff.status,
                        "can_login": bool(staff.can_login),
                    },
                )
            if bool(staff.can_manage_inventory) != previous_can_manage_inventory:
                record_audit_event(
                    self.db,
                    tenant_id=tenant.id,
                    actor_type="doctor",
                    actor_id=doctor_id,
                    action="staff_inventory_access_changed",
                    metadata={
                        "staff_id": str(staff.id),
                        "can_manage_inventory": bool(staff.can_manage_inventory),
                    },
                )

        tenant_id_for_rls = tenant.id if tenant is not None else staff.tenant_id
        try:
            self.db.commit()
            if tenant_id_for_rls is not None:
                set_db_tenant_context(self.db, tenant_id_for_rls)
            self.db.refresh(staff)
        except IntegrityError as exc:
            self.db.rollback()
            err_msg = str(getattr(exc, "orig", exc)).lower()
            logger.warning("IntegrityError in update_staff for staff_id=%s: %s", staff_id, err_msg)
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A database conflict occurred while updating the staff record.",
            )
        return staff

    def delete_staff(
        self, doctor_id: uuid.UUID, staff_id: uuid.UUID
    ) -> bool:
        staff = self.get_staff_by_id(doctor_id, staff_id)
        if not staff:
            return False

        # Guard against silent reassignment and DB slot collision:
        # Check for active (BOOKED) appointments linked to this staff member
        active_appts = self.db.scalar(
            select(func.count(Appointment.id)).where(
                Appointment.doctor_id == doctor_id,
                Appointment.staff_id == staff_id,
                Appointment.status == "BOOKED",
            )
        ) or 0
        if active_appts > 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot delete staff member with {active_appts} active appointment(s). "
                    "Please reassign, reschedule, or cancel their appointments before deleting."
                ),
            )

        # Check for completed historical clinical appointments
        completed_appts = self.db.scalar(
            select(func.count(Appointment.id)).where(
                Appointment.doctor_id == doctor_id,
                Appointment.staff_id == staff_id,
                Appointment.status == "COMPLETED",
            )
        ) or 0
        if completed_appts > 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Cannot delete staff member with {completed_appts} completed consultation record(s). "
                    "Please set their status to 'inactive' to preserve clinical audit trails."
                ),
            )

        # Clean up any CANCELLED historical rows before deleting so staff_id NOT NULL + RESTRICT succeeds
        self.db.query(Appointment).filter(
            Appointment.doctor_id == doctor_id,
            Appointment.staff_id == staff_id,
            Appointment.status == "CANCELLED",
        ).delete(synchronize_session=False)

        from app.services.auth_service import revoke_user_refresh_tokens
        revoke_user_refresh_tokens(self.db, "staff", staff.id)
        self.db.delete(staff)
        self.db.commit()
        return True

    def get_summary_metrics(self, doctor_id: uuid.UUID) -> StaffSummaryMetricsResponse:
        total_staff = self.db.scalar(
            select(func.count(StaffMember.id)).where(StaffMember.doctor_id == doctor_id)
        ) or 0

        active_staff = self.db.scalar(
            select(func.count(StaffMember.id)).where(
                and_(
                    StaffMember.doctor_id == doctor_id,
                    StaffMember.status == "active",
                )
            )
        ) or 0

        roles = self.db.scalars(
            select(StaffMember.role).where(StaffMember.doctor_id == doctor_id)
        ).all()
        doctors_count = sum(1 for r in roles if is_doctor_role(r))

        departments_count = self.db.scalar(
            select(func.count(func.distinct(StaffMember.department))).where(
                StaffMember.doctor_id == doctor_id
            )
        ) or 0

        return StaffSummaryMetricsResponse(
            total_staff=total_staff,
            active_staff=active_staff,
            doctors_count=doctors_count,
            departments_count=departments_count,
        )
