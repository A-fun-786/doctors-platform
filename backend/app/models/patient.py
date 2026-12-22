"""SQLAlchemy models for clinic Patient registry and atomic patient code sequencing."""

import uuid
from datetime import date
from typing import List, Optional, TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.doctor import Doctor
    from app.models.tenant import Tenant

PATIENT_ALLERGY_STATUSES = ("UNASSESSED", "NKDA", "RECORDED")


class Patient(Base, TimestampMixin):
    """Clinic-scoped patient demographic and background medical profile."""

    __tablename__ = "patients"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("doctors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    patient_code: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
    )
    full_name: Mapped[str] = mapped_column(
        String(150),
        nullable=False,
    )
    phone: Mapped[str] = mapped_column(
        String(32),
        nullable=False,
    )
    gender: Mapped[Optional[str]] = mapped_column(
        String(30),
        nullable=True,
    )
    date_of_birth: Mapped[Optional[date]] = mapped_column(
        Date,
        nullable=True,
    )
    age_years: Mapped[Optional[int]] = mapped_column(
        Integer,
        nullable=True,
    )
    blood_group: Mapped[Optional[str]] = mapped_column(
        String(10),
        nullable=True,
    )
    address: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    emergency_contact: Mapped[Optional[str]] = mapped_column(
        String(150),
        nullable=True,
    )
    allergies_status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="UNASSESSED",
        server_default="UNASSESSED",
    )
    allergies: Mapped[List[str]] = mapped_column(
        JSON().with_variant(JSONB(astext_type=Text()), "postgresql"),
        nullable=False,
        default=list,
    )
    chronic_conditions: Mapped[List[str]] = mapped_column(
        JSON().with_variant(JSONB(astext_type=Text()), "postgresql"),
        nullable=False,
        default=list,
    )
    medical_history_notes: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
        server_default=true(),
    )
    created_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        nullable=True,
    )

    tenant: Mapped["Tenant"] = relationship("Tenant")
    doctor: Mapped["Doctor"] = relationship("Doctor")

    __table_args__ = (
        UniqueConstraint("tenant_id", "patient_code", name="uq_patients_tenant_code"),
        CheckConstraint(
            "allergies_status IN ('UNASSESSED', 'NKDA', 'RECORDED')",
            name="ck_patients_allergies_status",
        ),
        CheckConstraint(
            "age_years IS NULL OR age_years >= 0",
            name="ck_patients_age_years_non_negative",
        ),
        Index("ix_patients_tenant_phone", "tenant_id", "phone"),
        Index("ix_patients_tenant_name_lower", "tenant_id", func.lower(full_name)),
    )


class PatientCodeCounter(Base):
    """Per-tenant atomic sequence counter for human-friendly patient codes (PT-0001)."""

    __tablename__ = "patient_code_counters"

    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        primary_key=True,
    )
    next_seq: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )

    __table_args__ = (
        CheckConstraint(
            "next_seq >= 1",
            name="ck_patient_code_counters_next_seq_positive",
        ),
    )
