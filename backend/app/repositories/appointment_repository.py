from datetime import date
from typing import List, Optional, Tuple
import uuid
from sqlalchemy import select, func
from sqlalchemy.orm import Session, joinedload

from app.models.appointment import Appointment
from app.repositories.base import BaseRepository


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

    def list_for_doctor(
        self,
        doctor_id: uuid.UUID,
        status_filter: Optional[str] = None,
        staff_id: Optional[uuid.UUID] = None,
        primary_only: Optional[bool] = None,
        from_date: Optional[date] = None,
        to_date: Optional[date] = None,
        page: int = 1,
        page_size: int = 20,
    ) -> Tuple[List[Appointment], int]:
        """List appointments with filtering and offset/limit pagination."""
        conditions = [Appointment.doctor_id == doctor_id]
        if status_filter:
            conditions.append(Appointment.status == status_filter)
        if primary_only:
            conditions.append(Appointment.staff_id.is_(None))
        elif staff_id is not None:
            conditions.append(Appointment.staff_id == staff_id)
        if from_date is not None:
            conditions.append(Appointment.date >= from_date)
        if to_date is not None:
            conditions.append(Appointment.date <= to_date)

        total = self.db.scalar(
            select(func.count()).select_from(Appointment).where(*conditions)
        ) or 0

        stmt = (
            select(Appointment)
            .options(joinedload(Appointment.staff_member), joinedload(Appointment.doctor))
            .where(*conditions)
            .order_by(Appointment.date.asc(), Appointment.start_time.asc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        items = list(self.db.scalars(stmt).all())
        return items, total
