# Issue #99 — Remove Concept of Primary Doctor: Plan & Progress

**Issue**: `A-fun-786/doctors-platform#99` — *remove concept of primary doctor. Primary doctor is getting admin rights automatically that should not be the case*
**Branch**: `feat/staff-management`
**Started**: 2026-12-03

---

## Progress Tracker

| Phase | Scope | Status | Notes |
| --- | --- | --- | --- |
| Phase 1 | Database Migration (`019_remove_primary_doctor.py`) & `Appointment` Model | Done | Backfills `staff_id IS NULL`, enforces `NOT NULL` + `RESTRICT`, drops primary unique index/triggers |
| Phase 2 | Backend Schemas, Auth (`Clinic Admin`), RBAC, & Services | Done | `complete` restricted to assigned Staff Doctor; `list_practitioners`, `schedule_service`, `calendar_service`, `staff_service` updated |
| Phase 3 | Frontend API Client, Identity UI, & Calendar Modals/Views | Done | `canCompleteAppointment = isStaffDoctor`, dropped `"PRIMARY"`/`"primary"`/`is_primary`, blocked booking when 0 doctors |
| Phase 4 | Backend & Frontend Tests + Docs | Done | All 315 backend tests, all frontend test suites, `tsc --noEmit`, `next lint`, and `next build` passed |

### Verification Results
- `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`: **315 passed**
- `npm test`: **Passed** (including `test_issue21_staff_filter_empty_slot.mjs`, `test_issue30_reschedule_primary_slots.mjs`, `test_issue99_remove_primary_doctor.mjs`)
- `npx tsc --noEmit`: **Passed** (exit code 0)
- `npm run lint`: **Passed** (0 errors)
- `npm run build`: **Passed** (production build succeeded)

---

## Implementation Plan

### Goal
Decouple clinic administration from clinical practice:
- The signup/owner account (`doctors` table) is strictly a **Clinic Admin** — never listed as a bookable practitioner and never granted implicit clinical doctor privileges.
- Every practicing doctor is created as a **Staff Member** (`staff_members`) with a doctor role and **no admin rights**.
- **Clinic Admin** can book, view, reschedule, and cancel appointments for any doctor, plus manage Staff, Settings, Working Hours, and Schedules — **cannot** mark appointments `COMPLETED` (only the assigned Staff Doctor can).
- All appointments require a non-null `staff_id` (existing `staff_id IS NULL` rows are backfilled automatically via Alembic migration).
- `LEAVE` and `BLOCKED` schedules apply clinic-wide (like `HOLIDAY`).
- Existing `doctors` table and `/api/v1/doctor/*` API routes remain intact for backward compatibility.

### Phase 1: Database Migration & Model Layer
1. **Alembic Migration — `backend/alembic/versions/019_remove_primary_doctor.py`**
   - `revision = "019_remove_primary_doctor"`, `down_revision = "018_add_appointments_doctor_date_status_index"`.
   - Drop old SQLite overlap triggers (`trg_appointment_no_overlap_insert`, `trg_appointment_no_overlap_update`) or PostgreSQL `uq_primary_doctor_no_overlap` before updating rows.
   - Backfill any `appointments` where `staff_id IS NULL` by inserting a `staff_members` doctor record per affected clinic (`role="Doctor"`, `department="Clinical"`, `speciality=doctor.speciality or "General Physician"`, `phone=doctor.phone or "0000000000"`, `email=None`, `username=None`, `can_login=False`, `status="active"`) and updating `appointments.staff_id`.
   - Enforce `staff_id` `nullable=False` with `ondelete="RESTRICT"`, drop `uq_primary_doctor_active_slot`, recreate `uq_staff_doctor_active_slot` (`WHERE status != 'CANCELLED'`), and recreate overlap triggers/constraints without `IS NULL` branches.
   - Implement `downgrade()` to restore nullable `staff_id`, `ondelete="SET NULL"`, `uq_primary_doctor_active_slot`, and original triggers/constraints.
2. **Appointment Model — `backend/app/models/appointment.py`**
   - `staff_id: Mapped[uuid.UUID]` (`ForeignKey("staff_members.id", ondelete="RESTRICT"), nullable=False`).
   - Remove `uq_primary_doctor_active_slot`; simplify `uq_staff_doctor_active_slot` and `_create_appointment_overlap_triggers`.
   - Update `doctor_name` property to return `self.staff_member.full_name if self.staff_member else None`.

### Phase 2: Backend Schemas, Auth, RBAC, & Services
1. **Schemas (`backend/app/schemas/appointment.py`, `backend/app/schemas/auth.py`)**
   - `AppointmentCreateRequest.staff_id: uuid.UUID` (required) and `AppointmentResponse.staff_id: uuid.UUID`.
   - `PractitionerResponse`: `id: uuid.UUID` (required); remove `is_primary`.
   - `DoctorResponse` and `DoctorMeResponse`: default `role` to `"Clinic Admin"`.
2. **Auth & RBAC (`backend/app/api/routes/auth.py`, `backend/app/services/auth_service.py`, `backend/app/api/deps.py`, `backend/app/api/routes/appointment.py`)**
   - Emit `role="Clinic Admin"` in JWT claims and auth responses for the owner account (keep `user_type="doctor"`).
   - Restrict `POST /doctor/appointments/{id}/complete` to the assigned Staff Doctor only (`403` for Clinic Admin, non-doctor staff, or other doctors).
   - Remove `primary_only` query parameter from `GET /doctor/appointments`.
3. **Services & Repositories**
   - `appointment_service.py`: `list_practitioners()` returns only active clinical `StaffMember`s; `_validate_slot_against_schedule()` applies `["LEAVE", "HOLIDAY", "BLOCKED"]` clinic-wide; `_stage_appointment()` and `reschedule_appointment()` require `staff_id`.
   - `appointment_repository.py`: remove `primary_only` and `staff_id.is_(None)`.
   - `calendar.py` & `calendar_service.py`: remove `primary_only`; pass `staff_id=str(staff_id) if staff_id else None` into `generate_available_slots()`.
   - `schedule.py` & `schedule_service.py`: remove `is_primary_only` and `"primary"` special-case (`staff_id="primary"` returns `400`); treat `LEAVE`/`BLOCKED` as clinic-wide; set `total_capacity = len(active_staff_docs)` (`[]` if `0`).
   - `staff_service.py`: in `delete_staff()`, delete `CANCELLED` appointments for that `staff_id` (after verifying `0` `BOOKED` and `0` `COMPLETED`) before deleting the `StaffMember`.

### Phase 3: Frontend API Client & Dashboard UI
1. `lib/api.ts`: `Practitioner.id: string` (no `is_primary`), `AppointmentCreatePayload.staff_id: string`, remove `"PRIMARY"` / `primary_only` in `getDoctorCalendar()`.
2. `CalendarTab.tsx`: `canCompleteAppointment = isStaffDoctor`; remove `"PRIMARY"` from `effectiveStaffId`.
3. `DashboardShell.tsx`, `OverviewTab.tsx`, `EmailAuthForm.tsx`: auto-prefix `"Dr. "` only for `isStaffDoctor`; label owner as `"Clinic Admin"` / `"Clinic Administrator"`; remove `"Primary Doctor"` fallbacks.
4. `calendarUtils.ts`, `AddAppointmentModal.tsx`, `SlotActionModal.tsx`, `useCalendarModals.ts`: remove `"primary"` / `is_primary`, auto-select first practitioner, block booking with inline warning when `practitioners.length === 0`, treat `LEAVE` as clinic-wide.
5. `AppointmentRescheduleForm.tsx`, `SlotSelectorGrid.tsx`, `CalendarHeader.tsx`, `AgendaView.tsx`, `DayView.tsx`, `AppointmentDetailsPanel.tsx`: remove `"primary"` / `"PRIMARY"` / `is_primary` / `"Practice Owner"` / `"Primary Doctor"` fallbacks.

### Phase 4: Tests & Documentation
- Add `backend/tests/test_issue99_remove_primary_doctor.py` and `scripts/test_issue99_remove_primary_doctor.mjs`.
- Update impacted backend test suites and frontend test scripts (`test_issue21_staff_filter_empty_slot.mjs`, `test_issue30_reschedule_primary_slots.mjs`).
- Update `AGENTS.md`, `docs/APPOINTMENT_SYSTEM.md`, and `docs/STAFF_MANAGEMENT_ARCHITECTURE.md`.
- Run `pytest`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build`.
