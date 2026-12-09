import base64
import binascii
import json
import re
from datetime import date, time
from typing import List, Optional, Tuple
import uuid
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, joinedload

from app.models.appointment import Appointment
from app.repositories.base import BaseRepository


_BASE64URL_RE = re.compile(r"^[A-Za-z0-9_-]+$")


def encode_appointment_cursor(appointment: Appointment) -> str:
    """Encode an appointment's deterministic sort key (date, start_time, id) as base64url JSON."""
    payload = {
        "d": appointment.date.isoformat(),
        "t": appointment.start_time.isoformat(),
        "id": str(appointment.id),
    }
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_appointment_cursor(cursor: str) -> Tuple[date, time, uuid.UUID]:
    """Decode and strictly validate an appointment keyset pagination cursor."""
    if (
        not isinstance(cursor, str)
        or not cursor
        or len(cursor) > 512
        or not _BASE64URL_RE.fullmatch(cursor)
    ):
        raise ValueError("Invalid pagination cursor.")
    padded = cursor + ("=" * (-len(cursor) % 4))
    try:
        decoded_bytes = base64.urlsafe_b64decode(padded.encode("ascii"))
        payload = json.loads(decoded_bytes.decode("utf-8"))
    except (ValueError, UnicodeDecodeError, binascii.Error) as exc:
        raise ValueError("Invalid pagination cursor.") from exc

    if not isinstance(payload, dict) or set(payload.keys()) != {"d", "t", "id"}:
        raise ValueError("Invalid pagination cursor.")

    raw_date = payload["d"]
    raw_time = payload["t"]
    raw_id = payload["id"]
    if not (isinstance(raw_date, str) and isinstance(raw_time, str) and isinstance(raw_id, str)):
        raise ValueError("Invalid pagination cursor.")

    try:
        parsed_date = date.fromisoformat(raw_date)
        parsed_time = time.fromisoformat(raw_time)
        parsed_id = uuid.UUID(raw_id)
    except ValueError as exc:
        raise ValueError("Invalid pagination cursor.") from exc

    if parsed_time.tzinfo is not None:
        raise ValueError("Invalid pagination cursor.")

    return parsed_date, parsed_time, parsed_id


class AppointmentRepository(BaseRepository[Appointment]):
    """Repository for tenant-isolated Appointment queries, filtering, and pagination."""

    def __init__(self, db: Session) -> None:
        super().__init__(db, Appointment)

    def get_for_doctor(self, doctor_id: uuid.UUID, appointment_id: uuid.UUID) -> Optional[Appointment]:
        """Fetch an appointment scoped to the clinic owner doctor."""
        stmt = (
            select(Appointment)
            .options(joinedload(Appointment.staff_member), joinedload(Appointment.doctor))
            .where(Appointment.id == appointment_id, Appointment.doctor_id == doctor_id)
        )
        return self.db.scalar(stmt)

    def _list_for_doctor_page(
        self,
        doctor_id: uuid.UUID,
        status_filter: Optional[str] = None,
        staff_id: Optional[uuid.UUID] = None,
        from_date: Optional[date] = None,
        to_date: Optional[date] = None,
        page: int = 1,
        page_size: int = 20,
        cursor: Optional[str] = None,
    ) -> Tuple[List[Appointment], int, Optional[str], bool]:
        """Shared implementation for offset and keyset-cursor appointment pagination."""
        base_conditions = [Appointment.doctor_id == doctor_id]
        if status_filter:
            base_conditions.append(Appointment.status == status_filter)
        if staff_id is not None:
            base_conditions.append(Appointment.staff_id == staff_id)
        if from_date is not None:
            base_conditions.append(Appointment.date >= from_date)
        if to_date is not None:
            base_conditions.append(Appointment.date <= to_date)

        # Validate cursor eagerly before issuing any database queries
        cursor_key: Optional[Tuple[date, time, uuid.UUID]] = (
            decode_appointment_cursor(cursor) if cursor is not None else None
        )

        total = self.db.scalar(
            select(func.count()).select_from(Appointment).where(*base_conditions)
        ) or 0

        query_conditions = list(base_conditions)
        if cursor_key is not None:
            c_date, c_time, c_id = cursor_key
            query_conditions.append(Appointment.date >= c_date)
            query_conditions.append(
                or_(
                    Appointment.date > c_date,
                    and_(Appointment.date == c_date, Appointment.start_time > c_time),
                    and_(
                        Appointment.date == c_date,
                        Appointment.start_time == c_time,
                        Appointment.id > c_id,
                    ),
                )
            )

        stmt = (
            select(Appointment)
            .options(joinedload(Appointment.staff_member), joinedload(Appointment.doctor))
            .where(*query_conditions)
            .order_by(Appointment.date.asc(), Appointment.start_time.asc(), Appointment.id.asc())
        )
        if cursor_key is None:
            stmt = stmt.offset((page - 1) * page_size)
        stmt = stmt.limit(page_size + 1)

        rows = list(self.db.scalars(stmt).all())
        has_more = len(rows) > page_size
        items = rows[:page_size]
        next_cursor = encode_appointment_cursor(items[-1]) if has_more and items else None
        return items, total, next_cursor, has_more

    def list_for_doctor(
        self,
        doctor_id: uuid.UUID,
        status_filter: Optional[str] = None,
        staff_id: Optional[uuid.UUID] = None,
        from_date: Optional[date] = None,
        to_date: Optional[date] = None,
        page: int = 1,
        page_size: int = 20,
        cursor: Optional[str] = None,
    ) -> Tuple[List[Appointment], int]:
        """List appointments with filtering and offset or keyset-cursor pagination."""
        items, total, _, _ = self._list_for_doctor_page(
            doctor_id=doctor_id,
            status_filter=status_filter,
            staff_id=staff_id,
            from_date=from_date,
            to_date=to_date,
            page=page,
            page_size=page_size,
            cursor=cursor,
        )
        return items, total

    def list_for_doctor_paginated(
        self,
        doctor_id: uuid.UUID,
        status_filter: Optional[str] = None,
        staff_id: Optional[uuid.UUID] = None,
        from_date: Optional[date] = None,
        to_date: Optional[date] = None,
        page: int = 1,
        page_size: int = 20,
        cursor: Optional[str] = None,
    ) -> Tuple[List[Appointment], int, Optional[str], bool]:
        """List appointments returning items, total count, next_cursor, and has_more."""
        return self._list_for_doctor_page(
            doctor_id=doctor_id,
            status_filter=status_filter,
            staff_id=staff_id,
            from_date=from_date,
            to_date=to_date,
            page=page,
            page_size=page_size,
            cursor=cursor,
        )
