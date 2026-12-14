import uuid
from datetime import datetime
from typing import List, Optional, TYPE_CHECKING
from sqlalchemy import Boolean, DateTime, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates
from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.doctor import Doctor
    from app.models.tenant_domain import TenantDomain

TENANT_STATUSES = ("pending", "active", "suspended", "deleted")


class Tenant(Base, TimestampMixin):
    """Tenant entity representing an isolated workspace owned by a Doctor."""

    __tablename__ = "tenants"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    doctor_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("doctors.id", ondelete="CASCADE"),
        unique=True,
        index=True,
        nullable=False,
    )
    slug: Mapped[str] = mapped_column(
        String(100),
        unique=True,
        index=True,
        nullable=False,
    )
    slug_changed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    status: Mapped[str] = mapped_column(
        String(50),
        default="active",
        nullable=False,
    )
    clinic_name: Mapped[Optional[str]] = mapped_column(
        String(255),
        nullable=True,
    )
    location: Mapped[Optional[str]] = mapped_column(
        String(500),
        default="India",
        nullable=True,
    )
    clinic_phone: Mapped[Optional[str]] = mapped_column(
        String(50),
        nullable=True,
    )
    clinic_email: Mapped[Optional[str]] = mapped_column(
        String(255),
        nullable=True,
    )
    clinic_bio: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )
    clinic_logo_url: Mapped[Optional[str]] = mapped_column(
        Text,
        nullable=True,
    )

    # Platform Services offered by Doctor
    service_appointment: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )
    service_video_consultation: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )
    service_medicine_inventory: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )
    service_lab_reports: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )

    # 1:1 Relationship with Doctor
    doctor: Mapped["Doctor"] = relationship(
        "Doctor",
        back_populates="tenant",
    )

    domains: Mapped[List["TenantDomain"]] = relationship(
        "TenantDomain",
        back_populates="tenant",
        cascade="all, delete-orphan",
    )

    @validates("status")
    def _validate_status(self, _key: str, value: str) -> str:
        norm = (value or "").strip().lower()
        if norm not in TENANT_STATUSES:
            raise ValueError(f"Invalid tenant status '{value}'. Must be one of {TENANT_STATUSES}.")
        return norm
