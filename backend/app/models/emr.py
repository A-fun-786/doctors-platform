"""SQLAlchemy models for Electronic Medical Records (encounters, vitals, eRx, attachments, amendments)."""

import uuid
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    JSON,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.appointment import Appointment
    from app.models.doctor import Doctor
    from app.models.inventory import InventoryItem
    from app.models.patient import Patient
    from app.models.staff import StaffMember
    from app.models.tenant import Tenant

EMR_VISIT_TYPES = ("APPOINTMENT", "WALK_IN")
EMR_ENCOUNTER_STATUSES = ("DRAFT", "LOCKED", "AMENDED", "VOIDED")
EMR_AMENDMENT_ACTIONS = ("AMEND", "VOID")
EMR_ATTACHMENT_CATEGORIES = (
    "LAB_REPORT",
    "SCAN_IMAGING",
    "OLD_PRESCRIPTION",
    "DISCHARGE_SUMMARY",
    "OTHER",
)


class EmrEncounter(Base, TimestampMixin):
    """Clinical visit (encounter) linked to an appointment or walk-in."""

    __tablename__ = "emr_encounters"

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
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    appointment_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey("appointments.id", ondelete="SET NULL"),
        nullable=True,
    )
    attending_staff_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey("staff_members.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    visit_type: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )
    visit_date: Mapped[date] = mapped_column(
        Date,
        nullable=False,
        index=True,
    )
    status: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="DRAFT",
        server_default="DRAFT",
    )
    chief_complaint: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    clinical_findings: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    diagnosis: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    advice: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    follow_up_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    locked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    locked_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    last_amended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    last_amended_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    amendment_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    voided_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    voided_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )

    tenant: Mapped["Tenant"] = relationship("Tenant")
    doctor: Mapped["Doctor"] = relationship("Doctor")
    patient: Mapped["Patient"] = relationship("Patient")
    appointment: Mapped[Optional["Appointment"]] = relationship("Appointment")
    attending_staff: Mapped[Optional["StaffMember"]] = relationship("StaffMember")

    vitals: Mapped[Optional["EmrVitals"]] = relationship(
        "EmrVitals",
        back_populates="encounter",
        uselist=False,
        cascade="all, delete-orphan",
    )
    prescription: Mapped[Optional["EmrPrescription"]] = relationship(
        "EmrPrescription",
        back_populates="encounter",
        uselist=False,
        cascade="all, delete-orphan",
    )
    attachments: Mapped[List["EmrAttachment"]] = relationship(
        "EmrAttachment",
        back_populates="encounter",
        cascade="all, delete-orphan",
    )
    amendments: Mapped[List["EmrEncounterAmendment"]] = relationship(
        "EmrEncounterAmendment",
        back_populates="encounter",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        UniqueConstraint("appointment_id", name="uq_emr_encounters_appointment_id"),
        CheckConstraint(
            "visit_type IN ('APPOINTMENT', 'WALK_IN')",
            name="ck_emr_encounters_visit_type",
        ),
        CheckConstraint(
            "status IN ('DRAFT', 'LOCKED', 'AMENDED', 'VOIDED')",
            name="ck_emr_encounters_status",
        ),
        CheckConstraint(
            "version >= 1",
            name="ck_emr_encounters_version_positive",
        ),
        Index("ix_emr_encounters_tenant_date_status", "tenant_id", "visit_date", "status"),
        Index("ix_emr_encounters_tenant_patient_date", "tenant_id", "patient_id", "visit_date"),
        Index("ix_emr_encounters_tenant_staff_date", "tenant_id", "attending_staff_id", "visit_date"),
    )


class EmrEncounterAmendment(Base):
    """Immutable clinical diff log for Admin amendments or voids on encounters."""

    __tablename__ = "emr_encounter_amendments"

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
    encounter_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("emr_encounters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    action: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
    )
    actor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        nullable=False,
    )
    reason: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )
    before_snapshot: Mapped[Optional[Dict[str, Any]]] = mapped_column(
        JSON().with_variant(JSONB(astext_type=Text()), "postgresql"),
        nullable=True,
    )
    after_snapshot: Mapped[Optional[Dict[str, Any]]] = mapped_column(
        JSON().with_variant(JSONB(astext_type=Text()), "postgresql"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    encounter: Mapped["EmrEncounter"] = relationship("EmrEncounter", back_populates="amendments")

    __table_args__ = (
        CheckConstraint(
            "action IN ('AMEND', 'VOID')",
            name="ck_emr_encounter_amendments_action",
        ),
    )


class EmrVitals(Base):
    """Patient vitals recorded during an encounter."""

    __tablename__ = "emr_vitals"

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
    encounter_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("emr_encounters.id", ondelete="CASCADE"),
        nullable=False,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    bp_systolic: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    bp_diastolic: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    pulse_bpm: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    temperature_c: Mapped[Optional[Decimal]] = mapped_column(Numeric(5, 2), nullable=True)
    spo2_pct: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    weight_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(6, 2), nullable=True)
    height_cm: Mapped[Optional[Decimal]] = mapped_column(Numeric(6, 2), nullable=True)
    bmi: Mapped[Optional[Decimal]] = mapped_column(Numeric(5, 2), nullable=True)
    respiratory_rate: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    recorded_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    recorded_by_role: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    recorded_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    encounter: Mapped["EmrEncounter"] = relationship("EmrEncounter", back_populates="vitals")
    patient: Mapped["Patient"] = relationship("Patient")

    __table_args__ = (
        UniqueConstraint("encounter_id", name="uq_emr_vitals_encounter_id"),
        CheckConstraint(
            "spo2_pct IS NULL OR (spo2_pct >= 0 AND spo2_pct <= 100)",
            name="ck_emr_vitals_spo2_pct_range",
        ),
    )


class EmrPrescription(Base, TimestampMixin):
    """Digital prescription header for an encounter."""

    __tablename__ = "emr_prescriptions"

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
    encounter_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("emr_encounters.id", ondelete="CASCADE"),
        nullable=False,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    prescribed_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    prescribed_by_name: Mapped[Optional[str]] = mapped_column(String(150), nullable=True)
    prescribed_by_qualification: Mapped[Optional[str]] = mapped_column(String(120), nullable=True)
    prescribed_by_registration_no: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    general_instructions: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    encounter: Mapped["EmrEncounter"] = relationship("EmrEncounter", back_populates="prescription")
    patient: Mapped["Patient"] = relationship("Patient")
    items: Mapped[List["EmrPrescriptionItem"]] = relationship(
        "EmrPrescriptionItem",
        back_populates="prescription",
        cascade="all, delete-orphan",
        order_by="EmrPrescriptionItem.sort_order",
    )

    __table_args__ = (
        UniqueConstraint("encounter_id", name="uq_emr_prescriptions_encounter_id"),
    )


class EmrPrescriptionItem(Base):
    """Individual medicine line item inside an EmrPrescription."""

    __tablename__ = "emr_prescription_items"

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
    prescription_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("emr_prescriptions.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    inventory_item_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        Uuid,
        ForeignKey("inventory_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    medicine_name: Mapped[str] = mapped_column(String(200), nullable=False)
    dosage: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    frequency: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    meal_timing: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    duration: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )

    prescription: Mapped["EmrPrescription"] = relationship("EmrPrescription", back_populates="items")
    inventory_item: Mapped[Optional["InventoryItem"]] = relationship("InventoryItem")

    __table_args__ = (
        CheckConstraint(
            "sort_order >= 0",
            name="ck_emr_prescription_items_sort_order_non_negative",
        ),
    )


class EmrAttachment(Base):
    """Private lab report or scan attachment linked to an encounter and patient."""

    __tablename__ = "emr_attachments"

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
    encounter_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("emr_encounters.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("patients.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
    )
    category: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="OTHER",
        server_default="OTHER",
    )
    title: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    original_filename: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    mime_type: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    file_size_bytes: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)

    uploaded_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    uploaded_by_role: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_by_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)
    delete_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    encounter: Mapped["EmrEncounter"] = relationship("EmrEncounter", back_populates="attachments")
    patient: Mapped["Patient"] = relationship("Patient")

    __table_args__ = (
        CheckConstraint(
            "category IN ('LAB_REPORT', 'SCAN_IMAGING', 'OLD_PRESCRIPTION', 'DISCHARGE_SUMMARY', 'OTHER')",
            name="ck_emr_attachments_category",
        ),
        CheckConstraint(
            "file_size_bytes IS NULL OR file_size_bytes >= 0",
            name="ck_emr_attachments_file_size_non_negative",
        ),
    )
