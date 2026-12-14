"""Append-only per-tenant audit logging and owner query service (FR-16)."""
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
import uuid

from fastapi import Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.database import set_db_tenant_context
from app.core.rate_limit import get_client_ip
from app.models.audit_event import AuditEvent


def record_audit_event(
    db: Session,
    tenant_id: Optional[uuid.UUID],
    actor_type: str,
    actor_id: Optional[uuid.UUID],
    action: str,
    request: Optional[Request] = None,
    metadata: Optional[Dict[str, Any]] = None,
    commit: bool = False,
) -> Optional[AuditEvent]:
    """
    Append an audit event for `tenant_id`.
    Ensures transaction-local PostgreSQL RLS context is bound to `tenant_id` before insert
    so `WITH CHECK` passes on both apex (`owner_portal`) and subdomain (`tenant`) transactions.
    """
    if tenant_id is None:
        return None

    set_db_tenant_context(db, tenant_id)

    ip: Optional[str] = None
    user_agent: Optional[str] = None
    if request is not None:
        try:
            ip = (get_client_ip(request) or "")[:64] or None
        except Exception:
            ip = None
        ua_raw = (request.headers.get("user-agent") or "").strip()
        user_agent = ua_raw[:512] if ua_raw else None

    evt = AuditEvent(
        tenant_id=tenant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        ip=ip,
        user_agent=user_agent,
        metadata_json=dict(metadata) if metadata is not None else None,
    )
    db.add(evt)
    if commit:
        db.commit()
        set_db_tenant_context(db, tenant_id)
        db.refresh(evt)
    return evt


def list_audit_events(
    db: Session,
    tenant_id: uuid.UUID,
    page: int = 1,
    page_size: int = 25,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    actor_type: Optional[str] = None,
    actor_id: Optional[uuid.UUID] = None,
    action: Optional[str] = None,
) -> Tuple[List[AuditEvent], int]:
    """Return paginated, filtered audit events strictly scoped to `tenant_id`."""
    set_db_tenant_context(db, tenant_id)

    query = db.query(AuditEvent).filter(AuditEvent.tenant_id == tenant_id)

    if from_date is not None:
        start_dt = datetime.combine(from_date, time.min, tzinfo=timezone.utc)
        query = query.filter(AuditEvent.created_at >= start_dt)

    if to_date is not None:
        end_dt = datetime.combine(to_date + timedelta(days=1), time.min, tzinfo=timezone.utc)
        query = query.filter(AuditEvent.created_at < end_dt)

    if actor_type:
        query = query.filter(AuditEvent.actor_type == actor_type.strip().lower())

    if actor_id is not None:
        query = query.filter(AuditEvent.actor_id == actor_id)

    if action:
        query = query.filter(AuditEvent.action == action.strip())

    total = int(
        query.with_entities(func.count(AuditEvent.id)).scalar() or 0
    )
    offset = max(0, (page - 1) * page_size)
    items = (
        query.order_by(AuditEvent.created_at.desc(), AuditEvent.id.desc())
        .offset(offset)
        .limit(page_size)
        .all()
    )
    return items, total
