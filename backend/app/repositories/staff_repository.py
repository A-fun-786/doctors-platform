from typing import List, Optional, Tuple
import uuid
from sqlalchemy import select, func, or_
from sqlalchemy.orm import Session

from app.models.staff import StaffMember
from app.repositories.base import BaseRepository, escape_ilike


class StaffRepository(BaseRepository[StaffMember]):
    """Repository for tenant-isolated StaffMember queries, filtering, and pagination."""

    def __init__(self, db: Session) -> None:
        super().__init__(db, StaffMember)

    def get_for_doctor(self, doctor_id: uuid.UUID, staff_id: uuid.UUID) -> Optional[StaffMember]:
        """Return a staff member only if they belong to the given clinic owner doctor."""
        stmt = select(StaffMember).where(
            StaffMember.id == staff_id,
            StaffMember.doctor_id == doctor_id,
        )
        return self.db.scalar(stmt)

    def _build_filter_conditions(
        self,
        doctor_id: uuid.UUID,
        department: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
    ) -> list:
        conditions = [StaffMember.doctor_id == doctor_id]
        if department and department.strip():
            conditions.append(StaffMember.department.ilike(f"%{escape_ilike(department.strip())}%", escape="\\"))
        if role and role.strip():
            conditions.append(StaffMember.role.ilike(f"%{escape_ilike(role.strip())}%", escape="\\"))
        if status:
            conditions.append(StaffMember.status == status)
        if search and search.strip():
            escaped = escape_ilike(search.strip())
            pattern = f"%{escaped}%"
            conditions.append(
                or_(
                    StaffMember.full_name.ilike(pattern, escape="\\"),
                    StaffMember.email.ilike(pattern, escape="\\"),
                    StaffMember.phone.ilike(pattern, escape="\\"),
                    StaffMember.role.ilike(pattern, escape="\\"),
                    StaffMember.username.ilike(pattern, escape="\\"),
                )
            )
        return conditions

    def list_for_doctor(
        self,
        doctor_id: uuid.UUID,
        department: Optional[str] = None,
        role: Optional[str] = None,
        status: Optional[str] = None,
        search: Optional[str] = None,
        page: Optional[int] = None,
        page_size: Optional[int] = None,
    ) -> Tuple[List[StaffMember], int]:
        """
        List staff members for a clinic with optional filters and optional pagination.
        Returns (items, total_count).
        """
        conditions = self._build_filter_conditions(
            doctor_id=doctor_id,
            department=department,
            role=role,
            status=status,
            search=search,
        )
        total = self.db.scalar(
            select(func.count()).select_from(StaffMember).where(*conditions)
        ) or 0

        stmt = select(StaffMember).where(*conditions).order_by(StaffMember.full_name.asc())
        if page is not None and page_size is not None:
            offset = (page - 1) * page_size
            stmt = stmt.offset(offset).limit(page_size)

        items = list(self.db.scalars(stmt).all())
        return items, total
