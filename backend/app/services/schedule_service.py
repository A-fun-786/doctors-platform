import uuid
from datetime import date, time, datetime
from typing import List, Optional, Tuple, Dict, Union
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core import time as clinic_time
from app.core.database import set_db_tenant_context
from app.models.schedule import Schedule
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.staff import StaffMember, is_doctor_role
from app.models.tenant import Tenant
from app.schemas.schedule import ScheduleCreateRequest, get_shifts_for_day, resolve_doctor_working_hours


def _time_to_minutes(t: time) -> int:
    return t.hour * 60 + t.minute


def _minutes_to_time_str(m: int) -> str:
    hours = m // 60
    minutes = m % 60
    return f"{hours:02d}:{minutes:02d}"


def lock_doctor_for_scheduling(db: Session, doctor_id: uuid.UUID) -> None:
    """
    Serialize schedule mutations and appointment bookings per clinic on PostgreSQL
    using SELECT ... FOR UPDATE on the parent Doctor row to prevent TOCTOU races.
    No-op on SQLite where database-level write locking already serializes writers.
    """
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        db.query(Doctor.id).filter(Doctor.id == doctor_id).with_for_update().first()


def create_schedule_entries(
    doctor_id: uuid.UUID,
    entries: List[ScheduleCreateRequest],
    db: Session,
) -> List[Schedule]:
    """
    Create one or more schedule entries for a doctor.
    Validates time range and rejects overlapping AVAILABLE windows.
    """
    lock_doctor_for_scheduling(db, doctor_id)
    available_by_date: Dict[date, List[ScheduleCreateRequest]] = {}

    for entry in entries:
        if entry.end_time <= entry.start_time:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="end_time must be after start_time",
            )
        if entry.type == "AVAILABLE":
            available_by_date.setdefault(entry.date, []).append(entry)

    tenant_id = db.query(Tenant.id).filter(Tenant.doctor_id == doctor_id).scalar()
    set_db_tenant_context(db, tenant_id)

    for entry_date, date_entries in available_by_date.items():
        # Check internal batch collisions
        for i in range(len(date_entries)):
            a = date_entries[i]
            for j in range(i + 1, len(date_entries)):
                b = date_entries[j]
                if a.start_time < b.end_time and a.end_time > b.start_time:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Overlapping AVAILABLE schedule window detected on date {entry_date}",
                    )

        # Check collisions against existing persisted AVAILABLE records
        existing_available = (
            db.query(Schedule)
            .filter(
                Schedule.doctor_id == doctor_id,
                Schedule.date == entry_date,
                Schedule.type == "AVAILABLE",
            )
            .all()
        )
        for new_entry in date_entries:
            for existing in existing_available:
                if (
                    new_entry.start_time < existing.end_time
                    and new_entry.end_time > existing.start_time
                ):
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=f"Overlapping AVAILABLE schedule window detected on date {entry_date}",
                    )

    created_records: List[Schedule] = []
    for entry in entries:
        record = Schedule(
            doctor_id=doctor_id,
            tenant_id=tenant_id,
            date=entry.date,
            start_time=entry.start_time,
            end_time=entry.end_time,
            type=entry.type,
            reason=entry.reason,
        )
        db.add(record)
        created_records.append(record)

    db.commit()
    set_db_tenant_context(db, tenant_id)
    for record in created_records:
        db.refresh(record)

    return created_records


def get_schedule(
    doctor_id: uuid.UUID,
    from_date: Optional[date],
    to_date: Optional[date],
    page: int,
    page_size: int,
    db: Session,
) -> Tuple[List[Schedule], int]:
    """
    Retrieve paginated schedule entries for a doctor within an optional date range.
    """
    query = db.query(Schedule).filter(Schedule.doctor_id == doctor_id)

    if from_date is not None:
        query = query.filter(Schedule.date >= from_date)
    if to_date is not None:
        query = query.filter(Schedule.date <= to_date)

    query = query.order_by(Schedule.date.asc(), Schedule.start_time.asc())
    total = query.count()

    offset = (page - 1) * page_size
    items = query.offset(offset).limit(page_size).all()

    return items, total


def delete_schedule_entry(
    doctor_id: uuid.UUID,
    schedule_id: uuid.UUID,
    db: Session,
) -> None:
    """
    Delete a single schedule entry belonging to the doctor.
    Raises 404 if not found or owned by another doctor.
    """
    lock_doctor_for_scheduling(db, doctor_id)
    tenant_id = db.query(Tenant.id).filter(Tenant.doctor_id == doctor_id).scalar()
    set_db_tenant_context(db, tenant_id)
    record = (
        db.query(Schedule)
        .filter(Schedule.id == schedule_id)
        .first()
    )

    if not record or record.doctor_id != doctor_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Schedule entry not found",
        )

    resolved_tenant_id = record.tenant_id or tenant_id
    db.delete(record)
    db.commit()
    set_db_tenant_context(db, resolved_tenant_id)


def generate_available_slots(
    doctor_id: uuid.UUID,
    query_date: date,
    db: Session,
    staff_id: Optional[Union[uuid.UUID, str]] = None,
    now: Optional[datetime] = None,
    preloaded_schedules: Optional[List[Schedule]] = None,
    preloaded_appointments: Optional[List[Appointment]] = None,
    preloaded_doctor: Optional[Doctor] = None,
    preloaded_active_staff_doctors: Optional[List[StaffMember]] = None,
    preloaded_target_staff: Optional[StaffMember] = None,
) -> List[Dict[str, str]]:
    """
    Deterministic 30-minute slot generation engine:
    1. Precedence Rule: Check explicit AVAILABLE schedule intervals on query_date.
    2. Shift Fallback: If no AVAILABLE records exist and doctor has working_hours:
       - Check query_date against closed_days (Schema standard: Sun=0, Mon=1 ... Sat=6).
       - Slice enabled shifts into 30m slots.
    3. Past-Slot Guard: Return [] if query_date is in the past; if query_date == clinic today,
       filter out candidate intervals where end_time <= clinic_now.time().
    4. Multi-Doctor Capacity & Exclusions:
       - Subtract clinic-wide HOLIDAY, LEAVE, and BLOCKED schedules.
       - If specific staff doctor requested: subtract their occupied appointments.
       - If clinic-wide query (staff_id is None):
         - Total clinic capacity = active staff doctors (returns [] if 0).
         - At each slot, count booked staff doctors; if booked < total capacity, slot is available.
    5. Return deduplicated, sorted available slots.
    """
    # Step 0: Practitioner validation
    target_staff: Optional[StaffMember] = None

    if staff_id is not None and str(staff_id).strip() != "":
        clean_staff = str(staff_id).strip()
        try:
            target_staff_uuid = uuid.UUID(clean_staff) if isinstance(clean_staff, str) else clean_staff
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid practitioner staff ID format: '{clean_staff}'. Expected a valid UUID.",
            )

        if (
            preloaded_target_staff is not None
            and preloaded_target_staff.id == target_staff_uuid
            and preloaded_target_staff.doctor_id == doctor_id
        ):
            target_staff = preloaded_target_staff
        else:
            target_staff = (
                db.query(StaffMember)
                .filter(
                    StaffMember.id == target_staff_uuid,
                    StaffMember.doctor_id == doctor_id,
                )
                .first()
            )
        if not target_staff:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Selected staff doctor was not found in this practice.",
            )

        if not is_doctor_role(target_staff.role):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Staff member {target_staff.full_name} ({target_staff.role}) is not a clinical doctor.",
            )

        if target_staff.status == "on_leave":
            return []

        if target_staff.status != "active":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Staff doctor {target_staff.full_name} is {target_staff.status} and cannot accept appointments.",
            )

    current_dt = clinic_time.get_clinic_now(now)
    if query_date < current_dt.date():
        return []

    if preloaded_schedules is not None:
        available_schedules = sorted(
            [s for s in preloaded_schedules if s.type == "AVAILABLE"],
            key=lambda s: s.start_time,
        )
    else:
        available_schedules = (
            db.query(Schedule)
            .filter(
                Schedule.doctor_id == doctor_id,
                Schedule.date == query_date,
                Schedule.type == "AVAILABLE",
            )
            .order_by(Schedule.start_time.asc())
            .all()
        )

    candidate_slots: List[Tuple[int, int]] = []

    if available_schedules:
        # Step A: Explicit AVAILABLE schedule records take precedence
        for sched in available_schedules:
            start_m = _time_to_minutes(sched.start_time)
            end_m = _time_to_minutes(sched.end_time)
            curr = start_m
            while curr + 30 <= end_m:
                candidate_slots.append((curr, curr + 30))
                curr += 30
    else:
        # Step B: Shift Fallback from Doctor.working_hours (or default shifts if unconfigured)
        doctor = (
            preloaded_doctor
            if preloaded_doctor is not None
            else db.query(Doctor).filter(Doctor.id == doctor_id).first()
        )
        if doctor:
            working_hours = resolve_doctor_working_hours(doctor.working_hours)

            # Evaluate closed days using schema standard convention (0=Sun, 1=Mon, ..., 6=Sat)
            day_index = (query_date.weekday() + 1) % 7
            shifts = get_shifts_for_day(working_hours, day_index)
            for shift in shifts:
                    if shift.get("enabled", True):
                        start_h, start_m = map(int, shift["start"].split(":"))
                        end_h, end_m = map(int, shift["end"].split(":"))
                        s_start = start_h * 60 + start_m
                        s_end = end_h * 60 + end_m
                        curr = s_start
                        while curr + 30 <= s_end:
                            candidate_slots.append((curr, curr + 30))
                            curr += 30

    if not candidate_slots:
        return []

    # Step C: Past-Slot Guard
    # If query_date is today, filter out candidate intervals where end_time <= now.time()
    if query_date == current_dt.date():
        curr_time = current_dt.time()
        filtered_candidates: List[Tuple[int, int]] = []
        for s_start, s_end in candidate_slots:
            slot_end_t = time(s_end // 60, s_end % 60) if s_end < 1440 else time(23, 59, 59)
            if slot_end_t > curr_time:
                filtered_candidates.append((s_start, s_end))
        candidate_slots = filtered_candidates

    if not candidate_slots:
        return []

    # Step D: Exclusions & Active Appointments
    # Query clinic schedules for query_date
    if preloaded_schedules is not None:
        all_schedules = [
            s for s in preloaded_schedules if s.type in ("LEAVE", "HOLIDAY", "BLOCKED")
        ]
    else:
        all_schedules = (
            db.query(Schedule)
            .filter(
                Schedule.doctor_id == doctor_id,
                Schedule.date == query_date,
                Schedule.type.in_(["LEAVE", "HOLIDAY", "BLOCKED"]),
            )
            .all()
        )

    # Check clinic-wide holiday
    has_holiday = any(s.type == "HOLIDAY" for s in all_schedules)
    if has_holiday:
        return []

    # Query active appointments for query_date
    if preloaded_appointments is not None:
        appointments = [
            a for a in preloaded_appointments if a.status in ("BOOKED", "COMPLETED")
        ]
    else:
        appointments = (
            db.query(Appointment)
            .filter(
                Appointment.doctor_id == doctor_id,
                Appointment.date == query_date,
                Appointment.status.in_(["BOOKED", "COMPLETED"]),
            )
            .all()
        )

    # Clinic-wide leave/block intervals (apply to all practitioners)
    clinic_exclusions: List[Tuple[int, int]] = []
    for s in all_schedules:
        if s.type in ("LEAVE", "BLOCKED"):
            s_st = _time_to_minutes(s.start_time)
            s_en = 24 * 60 if s.end_time >= time(23, 59) else _time_to_minutes(s.end_time)
            clinic_exclusions.append((s_st, s_en))

    # Handle specific practitioner slot generation
    if target_staff is not None:
        blocked_intervals: List[Tuple[int, int]] = list(clinic_exclusions)
        for apt in appointments:
            if apt.staff_id == target_staff.id:
                a_st = _time_to_minutes(apt.start_time)
                a_en = 24 * 60 if apt.end_time >= time(23, 59) else _time_to_minutes(apt.end_time)
                blocked_intervals.append((a_st, a_en))

        valid_slots: List[Dict[str, str]] = []
        seen_slots = set()
        for s_start, s_end in candidate_slots:
            if (s_start, s_end) in seen_slots:
                continue
            seen_slots.add((s_start, s_end))

            is_blocked = any(s_start < b_end and s_end > b_start for b_start, b_end in blocked_intervals)
            if not is_blocked:
                valid_slots.append({
                    "start": _minutes_to_time_str(s_start),
                    "end": _minutes_to_time_str(s_end),
                })
        valid_slots.sort(key=lambda s: s["start"])
        return valid_slots

    # Multi-Doctor Capacity (staff_id is None):
    # Total active doctor capacity = active staff doctors (no implicit primary doctor)
    if preloaded_active_staff_doctors is not None:
        active_staff_docs = preloaded_active_staff_doctors
    else:
        staff_members = (
            db.query(StaffMember)
            .filter(
                StaffMember.doctor_id == doctor_id,
                StaffMember.status == "active",
            )
            .all()
        )
        active_staff_docs = [s for s in staff_members if is_doctor_role(s.role)]
    total_capacity = len(active_staff_docs)
    if total_capacity == 0:
        return []

    valid_slots = []
    seen_slots = set()
    for s_start, s_end in candidate_slots:
        if (s_start, s_end) in seen_slots:
            continue
        seen_slots.add((s_start, s_end))

        # Clinic-wide LEAVE/BLOCKED blocks all capacity
        if any(s_start < l_en and s_end > l_st for l_st, l_en in clinic_exclusions):
            continue

        # Count unavailable staff doctors during this interval
        unavailable_count = 0
        for s in active_staff_docs:
            staff_booked = any(
                apt.staff_id == s.id
                and s_start < (_time_to_minutes(apt.end_time) if apt.end_time < time(23, 59) else 1440)
                and s_end > _time_to_minutes(apt.start_time)
                for apt in appointments
            )
            if staff_booked:
                unavailable_count += 1

        # If at least one doctor is free, slot is available!
        if unavailable_count < total_capacity:
            valid_slots.append({
                "start": _minutes_to_time_str(s_start),
                "end": _minutes_to_time_str(s_end),
            })

    valid_slots.sort(key=lambda s: s["start"])
    return valid_slots
