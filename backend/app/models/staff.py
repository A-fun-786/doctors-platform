import uuid
from datetime import date, datetime
from typing import TYPE_CHECKING, Optional
from sqlalchemy import (
    String,
    Text,
    Date,
    DateTime,
    Integer,
    Boolean,
    ForeignKey,
    Index,
    Uuid,
    and_,
    false,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.doctor import Doctor

DOCTOR_ROLE_KEYWORDS = (
    "doctor",
    "physician",
    "specialist",
    "consultant",
    "surgeon",
    "pediatrician",
    "cardiologist",
    "dermatologist",
    "gynecologist",
    "orthopedic",
    "neurologist",
    "dentist",
    "practitioner",
    "resident",
    "fellow",
)

NON_DOCTOR_ROLE_KEYWORDS = (
    "assistant",
    "technician",
    "nurse",
    "receptionist",
    "pharmacist",
    "billing",
    "admin",
    "clerk",
    "attendant",
)


def is_doctor_role(role: Optional[str]) -> bool:
    """
    Returns True if the role string represents a medical doctor / practitioner.
    Excludes non-doctor support personnel (nurses, assistants, technicians, etc.)
    even if their role or department mentions clinical keywords.
    """
    if not role:
        return False
    r = role.strip().lower()
    if any(non_kw in r for non_kw in NON_DOCTOR_ROLE_KEYWORDS):
        return False
    return any(kw in r for kw in DOCTOR_ROLE_KEYWORDS)


EMR_TRIAGE_ROLE_KEYWORDS = (
    "receptionist",
    "front desk",
    "nurse",
    "nursing",
    "medical assistant",
    "triage",
)

LAB_TECH_ROLE_KEYWORDS = (
    "lab technician",
    "lab tech",
    "laboratory",
    "pathology",
    "pathologist assistant",
    "diagnostic",
    "phlebotomist",
    "radiographer",
    "x-ray technician",
)


def is_pharmacist_role(role: Optional[str]) -> bool:
    """Return True if the role string represents a pharmacist."""
    return bool(role and "pharmacist" in role.strip().lower())


def is_lab_tech_role(role: Optional[str]) -> bool:
    """Return True if the role string represents laboratory/diagnostics staff."""
    if not role or is_doctor_role(role) or is_pharmacist_role(role):
        return False
    r = role.strip().lower()
    return any(kw in r for kw in LAB_TECH_ROLE_KEYWORDS)


def is_emr_triage_role(role: Optional[str]) -> bool:
    """Return True if the role string represents EMR triage/front-desk/nursing staff."""
    if not role or is_doctor_role(role) or is_pharmacist_role(role) or is_lab_tech_role(role):
        return False
    r = role.strip().lower()
    return any(kw in r for kw in EMR_TRIAGE_ROLE_KEYWORDS)


class StaffMember(Base, TimestampMixin):
    """
    Staff member record under a clinic/doctor.
    Supports Doctors, Junior Doctors, Nurses, Receptionists, and clinic personnel.
    Multi-tenant isolation strictly enforced by doctor_id.
    """
    __tablename__ = "staff_members"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("doctors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    phone: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    role: Mapped[str] = mapped_column(String(50), nullable=False)  # Doctor, Junior Doctor, Nurse, Receptionist, Pharmacist, Lab Technician, Billing Executive, etc.
    speciality: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)  # Mandatory for doctors: Cardiologist, Pediatrician, General Physician, etc.
    qualification: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    registration_number: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    department: Mapped[str] = mapped_column(String(50), nullable=False, default="Clinical")  # Clinical, Nursing, Front Desk, Pharmacy, Laboratory, Administration, Emergency, General
    employment_type: Mapped[str] = mapped_column(String(30), nullable=False, default="full_time")  # full_time, part_time, contract, shift
    status: Mapped[str] = mapped_column(String(30), nullable=False, default="active")  # active, on_leave, inactive, terminated
    joining_date: Mapped[date] = mapped_column(Date, nullable=False, default=date.today)
    
    # Financial compensation stored strictly in integer paise (₹1 = 100 paise)
    base_salary_paise: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    emergency_contact: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    avatar_url: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Authentication & Portal Access fields
    username: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    can_login: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    hashed_password: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    can_manage_inventory: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default=false(),
    )

    # Doctor relationship
    doctor: Mapped["Doctor"] = relationship("Doctor")

    @property
    def is_doctor(self) -> bool:
        """Returns True if this staff member is a qualified medical practitioner."""
        return is_doctor_role(self.role)

    @property
    def is_pharmacist(self) -> bool:
        """Returns True if this staff member holds a pharmacist role."""
        return is_pharmacist_role(self.role)

    @property
    def is_lab_tech(self) -> bool:
        """Returns True if this staff member holds a lab/diagnostics role."""
        return is_lab_tech_role(self.role)

    @property
    def is_emr_triage(self) -> bool:
        """Returns True if this staff member holds an EMR triage/front-desk/nursing role."""
        return is_emr_triage_role(self.role)

    @property
    def has_password(self) -> bool:
        """Returns True if this staff member has configured a portal password."""
        return self.hashed_password is not None

    __table_args__ = (
        Index("idx_staff_doctor_status", "doctor_id", "status"),
        Index("idx_staff_doctor_dept", "doctor_id", "department"),
        Index("idx_staff_email", "email"),
        Index("uq_staff_username_lower", func.lower(username), unique=True),
        Index(
            "uq_staff_login_email_lower",
            func.lower(email),
            unique=True,
            postgresql_where=and_(can_login.is_(True), email.isnot(None)),
            sqlite_where=and_(can_login.is_(True), email.isnot(None)),
        ),
    )
