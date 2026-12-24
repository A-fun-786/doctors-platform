import collections
import uuid
from datetime import date
from typing import Any, Dict, List, Optional, Tuple
from sqlalchemy.orm import Session

from app.core.database import set_db_tenant_context
from app.models.appointment import Appointment
from app.models.doctor import Doctor
from app.models.emr import EmrEncounter
from app.models.schedule import Schedule
from app.models.staff import StaffMember, is_doctor_role
from app.services.schedule_service import generate_available_slots


def get_doctor_calendar(
    doctor_id: uuid.UUID,
    from_date: date,
    to_date: date,
    db: Session,
    staff_id: Optional[uuid.UUID] = None,
    doctor: Optional[Doctor] = None,
) -> Dict[str, Any]:
    """
    Composes schedules and appointments into a unified, time-ordered calendar view.

    1. Query schedules in range [from_date, to_date] for doctor.
    2. Query active appointments (BOOKED, COMPLETED) in range [from_date, to_date] for doctor.
    3. Group schedules and appointments by date.
    4. For each date with events:
       - Generate available 30m slots using slot generation engine.
       - Include non-AVAILABLE schedules (LEAVE, HOLIDAY, BLOCKED).
       - Include active appointments (BOOKED, COMPLETED).
       - Exclude CANCELLED appointments (they do not block slots or appear on calendar).
       - Sort events chronologically by start time.
    5. Return dates list.
    """
    schedules = (
        db.query(Schedule)
        .filter(
            Schedule.doctor_id == doctor_id,
            Schedule.date >= from_date,
            Schedule.date <= to_date,
        )
        .order_by(Schedule.date.asc(), Schedule.start_time.asc())
        .all()
    )

    apt_query = (
        db.query(Appointment)
        .filter(
            Appointment.doctor_id == doctor_id,
            Appointment.date >= from_date,
            Appointment.date <= to_date,
            Appointment.status.in_(["BOOKED", "COMPLETED"]),
        )
    )
    if staff_id is not None:
        apt_query = apt_query.filter(Appointment.staff_id == staff_id)

    appointments = (
        apt_query
        .order_by(Appointment.date.asc(), Appointment.start_time.asc())
        .all()
    )

    encounter_by_appt_id: Dict[uuid.UUID, Tuple[str, str]] = {}
    if appointments:
        tenant_id = getattr(appointments[0], "tenant_id", None)
        if tenant_id is None and doctor is not None:
            tenant_id = getattr(doctor, "tenant_id", None)
        if tenant_id is not None:
            set_db_tenant_context(db, tenant_id)
        appt_ids = [a.id for a in appointments]
        enc_rows = (
            db.query(EmrEncounter.appointment_id, EmrEncounter.id, EmrEncounter.status)
            .filter(
                EmrEncounter.doctor_id == doctor_id,
                EmrEncounter.appointment_id.in_(appt_ids),
                EmrEncounter.status != "VOIDED",
            )
            .all()
        )
        for row in enc_rows:
            if row.appointment_id is not None:
                encounter_by_appt_id[row.appointment_id] = (str(row.id), row.status)

    schedules_by_date: Dict[date, List[Schedule]] = collections.defaultdict(list)
    for s in schedules:
        schedules_by_date[s.date].append(s)

    appointments_by_date: Dict[date, List[Appointment]] = collections.defaultdict(list)
    for a in appointments:
        appointments_by_date[a.date].append(a)

    active_dates = sorted(set(schedules_by_date.keys()) | set(appointments_by_date.keys()))

    has_available_days = any(
        s.type == "AVAILABLE"
        for d in active_dates
        for s in schedules_by_date.get(d, [])
    )
    preloaded_target_staff: Optional[StaffMember] = None
    preloaded_active_staff_doctors: Optional[List[StaffMember]] = None
    if has_available_days:
        if staff_id is not None:
            preloaded_target_staff = (
                db.query(StaffMember)
                .filter(
                    StaffMember.id == staff_id,
                    StaffMember.doctor_id == doctor_id,
                )
                .first()
            )
        else:
            active_staff = (
                db.query(StaffMember)
                .filter(
                    StaffMember.doctor_id == doctor_id,
                    StaffMember.status == "active",
                )
                .all()
            )
            preloaded_active_staff_doctors = [s for s in active_staff if is_doctor_role(s.role)]

    calendar_dates: List[Dict[str, Any]] = []

    for d in active_dates:
        events: List[Dict[str, Any]] = []

        day_schedules = schedules_by_date.get(d, [])
        day_appointments = appointments_by_date.get(d, [])

        # Step A: Generate available slots if there are AVAILABLE schedules
        if any(s.type == "AVAILABLE" for s in day_schedules):
            available_slots = generate_available_slots(
                doctor_id=doctor_id,
                query_date=d,
                db=db,
                staff_id=str(staff_id) if staff_id else None,
                preloaded_schedules=day_schedules,
                preloaded_appointments=day_appointments,
                preloaded_doctor=doctor,
                preloaded_active_staff_doctors=preloaded_active_staff_doctors,
                preloaded_target_staff=preloaded_target_staff,
            )
            for slot in available_slots:
                events.append({
                    "type": "AVAILABLE",
                    "start": slot["start"],
                    "end": slot["end"],
                })

        # Step B: Add non-AVAILABLE schedules (LEAVE, HOLIDAY, BLOCKED)
        for s in day_schedules:
            if s.type in ("LEAVE", "HOLIDAY", "BLOCKED"):
                ev: Dict[str, Any] = {
                    "type": s.type,
                    "start": s.start_time.strftime("%H:%M"),
                    "end": s.end_time.strftime("%H:%M"),
                    "schedule_id": str(s.id),
                    "doctor_id": str(s.doctor_id),
                }
                if s.reason:
                    ev["reason"] = s.reason
                events.append(ev)

        # Step C: Add active appointments (BOOKED, COMPLETED)
        for a in day_appointments:
            ev = {
                "type": "APPOINTMENT",
                "start": a.start_time.strftime("%H:%M"),
                "end": a.end_time.strftime("%H:%M"),
                "patient_name": a.patient_name,
                "status": a.status,
                "appointment_id": str(a.id),
                "doctor_id": str(a.doctor_id),
            }
            if a.patient_id:
                ev["patient_id"] = str(a.patient_id)
            if a.created_at:
                ev["created_at"] = a.created_at.isoformat()
            if a.patient_contact:
                ev["patient_contact"] = a.patient_contact
            if a.patient_gender:
                ev["patient_gender"] = a.patient_gender
            if a.patient_age is not None:
                ev["patient_age"] = a.patient_age
            if a.patient_height:
                ev["patient_height"] = a.patient_height
            if a.patient_weight:
                ev["patient_weight"] = a.patient_weight
            if a.patient_blood_group:
                ev["patient_blood_group"] = a.patient_blood_group
            if a.patient_address:
                ev["patient_address"] = a.patient_address
            if a.reason:
                ev["reason"] = a.reason
            if a.notes:
                ev["notes"] = a.notes
            if a.staff_id:
                ev["staff_id"] = str(a.staff_id)
            if a.staff_name:
                ev["staff_name"] = a.staff_name
            if a.doctor_name:
                ev["doctor_name"] = a.doctor_name
            enc_info = encounter_by_appt_id.get(a.id)
            if enc_info is not None:
                ev["emr_encounter_id"] = enc_info[0]
                ev["emr_encounter_status"] = enc_info[1]
            events.append(ev)

        # Step D: Sort chronologically by start time, then end time
        events.sort(key=lambda e: (e["start"], e["end"]))

        if events:
            calendar_dates.append({
                "date": d.isoformat(),
                "events": events,
            })

    return {"dates": calendar_dates}
