import re
import uuid
from datetime import date
from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy import select, func, and_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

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

logger = get_logger("staff_service")

HONORIFICS = {
    "dr", "dr.", "doctor", "mr", "mr.", "mrs", "mrs.", "ms", "ms.",
    "prof", "prof.", "nurse", "sister", "brother"
}
USERNAME_REGEX = re.compile(r"^[a-zA-Z0-9._-]+(?:@[a-zA-Z0-9.-]+)?$")


def sanitize_clinic_slug(clinic_name: Optional[str], tenant_slug: Optional[str] = None) -> str:
    """Normalize clinic name (or tenant slug) into a compact lowercase alphanumeric domain label."""
    raw = (clinic_name or "").strip() or (tenant_slug or "").strip() or "clinic"
    cleaned = re.sub(r"[^a-z0-9]+", "", raw.lower())[:30]
    return cleaned or "clinic"


def generate_username_candidates(
    full_name: str,
    clinic_name: Optional[str] = None,
    tenant_slug: Optional[str] = None,
) -> List[str]:
    """
    Generate candidate staff User IDs using Issue #108 format:
    Default: name@clinicname.gosmartclinic.com
    On collision within clinic: name1@clinicname.gosmartclinic.com, name2@clinicname.gosmartclinic.com, ...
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

    clinic_slug = sanitize_clinic_slug(clinic_name, tenant_slug)
    domain = f"{clinic_slug}.gosmartclinic.com"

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
    if clinic_name is None and tenant_slug is None and doctor_id is not None:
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

    clinic_slug = sanitize_clinic_slug(clinic_name, tenant_slug)
    return f"staff.{uuid.uuid4().hex[:6]}@{clinic_slug}.gosmartclinic.com"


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

        # User ID assignment & uniqueness validation
        auto_generated_username = False
        if data.username and data.username.strip():
            username = data.username.strip().lower()
            if not (3 <= len(username) <= 150 and USERNAME_REGEX.match(username)):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="User ID must be between 3 and 150 characters (e.g. name@clinicname.gosmartclinic.com).",
                )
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
                self.db, data.full_name, doctor_id=doctor_id
            )

        # Validate email uniqueness against any active login-enabled staff account or doctor
        if email:
            existing_staff = self.db.scalar(
                select(StaffMember).where(
                    and_(
                        func.lower(StaffMember.email) == email,
                        StaffMember.can_login.is_(True),
                    )
                )
            )
            if existing_staff:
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

        staff = StaffMember(
            doctor_id=doctor_id,
            full_name=data.full_name.strip(),
            username=username,
            email=email,
            phone=data.phone.strip() if data.phone else None,
            role=data.role.strip(),
            speciality=data.speciality.strip() if data.speciality else None,
            department=data.department.strip() if data.department else "Clinical",
            employment_type=data.employment_type,
            status=data.status,
            joining_date=data.joining_date or date.today(),
            base_salary_paise=data.base_salary_paise,
            emergency_contact=data.emergency_contact.strip() if data.emergency_contact else None,
            notes=data.notes.strip() if data.notes else None,
            can_login=data.can_login,
            hashed_password=None,
            must_change_password=False,
            token_version=1,
        )
        self.db.add(staff)
        try:
            self.db.commit()
            self.db.refresh(staff)
        except IntegrityError as exc:
            self.db.rollback()
            active_exc: IntegrityError = exc
            if auto_generated_username:
                # Concurrent insert may have claimed the generated username; retry with a unique suffix
                domain_part = username.split("@", 1)[1] if "@" in username else "clinic.gosmartclinic.com"
                staff.username = f"staff.{uuid.uuid4().hex[:6]}@{domain_part}"
                self.db.add(staff)
                try:
                    self.db.commit()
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

        # Handle username update
        if "username" in update_dict:
            new_username = update_dict.pop("username")
            if new_username:
                new_username = new_username.strip().lower()
                if not (3 <= len(new_username) <= 150 and USERNAME_REGEX.match(new_username)):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="User ID must be between 3 and 150 characters (e.g. name@clinicname.gosmartclinic.com).",
                    )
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
                existing_email_staff = self.db.scalar(
                    select(StaffMember).where(
                        and_(
                            func.lower(StaffMember.email) == norm_email,
                            StaffMember.id != staff.id,
                            StaffMember.can_login.is_(True),
                        )
                    )
                )
                if existing_email_staff:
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

        for field, value in update_dict.items():
            if field == "email":
                norm_email = value.strip().lower() if (value and isinstance(value, str) and value.strip()) else None
                setattr(staff, "email", norm_email)
            elif value is not None and isinstance(value, str):
                setattr(staff, field, value.strip())
            else:
                setattr(staff, field, value)

        # If role is updated to a non-doctor role, ensure speciality is cleared
        if "role" in update_dict and not staff.is_doctor:
            if "speciality" not in update_dict:
                staff.speciality = None

        try:
            self.db.commit()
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
