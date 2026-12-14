import uuid
from datetime import datetime
from typing import Optional, TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, Index, String, UniqueConstraint, Uuid
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.models.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.tenant import Tenant

TENANT_DOMAIN_TYPES = ("primary", "redirect", "hold", "custom")


class TenantDomain(Base, TimestampMixin):
    """Domain/hostname routing record belonging to a Tenant (primary, 90-day redirect, 90-day hold, or custom)."""

    __tablename__ = "tenant_domains"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        primary_key=True,
        default=uuid.uuid4,
    )
    tenant_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("tenants.id", ondelete="CASCADE"),
        index=True,
        nullable=False,
    )
    hostname: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )
    type: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
    )
    verified_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )
    expires_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    tenant: Mapped["Tenant"] = relationship(
        "Tenant",
        back_populates="domains",
    )

    __table_args__ = (
        UniqueConstraint("hostname", name="uq_tenant_domains_hostname"),
        Index("ix_tenant_domains_tenant_type", "tenant_id", "type"),
        Index("ix_tenant_domains_type_expires", "type", "expires_at"),
    )

    @validates("hostname")
    def _normalize_hostname(self, _key: str, value: str) -> str:
        norm = (value or "").strip().lower()
        if not norm:
            raise ValueError("TenantDomain hostname cannot be empty.")
        return norm

    @validates("type")
    def _validate_type(self, _key: str, value: str) -> str:
        norm = (value or "").strip().lower()
        if norm not in TENANT_DOMAIN_TYPES:
            raise ValueError(f"Invalid TenantDomain type '{value}'. Must be one of {TENANT_DOMAIN_TYPES}.")
        return norm
