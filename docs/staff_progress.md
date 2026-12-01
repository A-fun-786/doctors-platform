# Staff Management & Authentication — Progress Tracker

**Last Updated:** December 1, 2026  
**Overall Status:** Production Ready  
**Architecture Reference:** [`docs/STAFF_MANAGEMENT_ARCHITECTURE.md`](file:///d:/doctors-platform/docs/STAFF_MANAGEMENT_ARCHITECTURE.md) (v2.6.0)

---

## 1. Completed Milestones & Schema Evolution

| Milestone / Migration | Scope | Status |
| :--- | :--- | :--- |
| `010_staff_management.py` | Core `staff_members` table, tenant isolation (`doctor_id` FK), roles, employment types, and roster indexes. | Done |
| `011_staff_authentication.py` | Staff login credentials (`username`, `can_login`, `hashed_password`, `must_change_password`, `last_login_at`, `token_version`). | Done |
| `012_multi_doctor_appointments.py` | Multi-doctor appointment support and partial unique indexes (`uq_primary_doctor_active_slot`, `uq_staff_doctor_active_slot`). | Done |
| `013_add_speciality_to_staff_members.py` | Mandatory `speciality` field for doctor roles (defaulting to `"General Physician"`). | Done |
| `015_staff_case_insensitive_unique_indexes.py` | Functional case-insensitive unique indexes `uq_staff_username_lower` and `uq_staff_login_email_lower`. | Done |

---

## 2. Implemented Features & Security Hardening

### Core Roster, Credentials & UI
- **Name-Derived User IDs:** Automatic candidate generation in [`backend/app/services/staff_service.py`](file:///d:/doctors-platform/backend/app/services/staff_service.py) (`generate_username_candidates`) with collision resolution; email remains optional for staff logins.
- **Dual-Portal Login:** Segregated **Admin** and **Staff** tabs in [`components/auth/EmailAuthForm.tsx`](file:///d:/doctors-platform/components/auth/EmailAuthForm.tsx) backed by [`backend/app/services/auth_service.py`](file:///d:/doctors-platform/backend/app/services/auth_service.py).
- **Executive Roster UI:** [`components/dashboard/StaffTab.tsx`](file:///d:/doctors-platform/components/dashboard/StaffTab.tsx) with KPI filter bar, beside-input password generator (`h-10` flex row), and ephemeral in-memory `recentPasswords` cache for initial credential sharing.
- **Roster Data Isolation:** Compensation (`base_salary_paise`), emergency contacts, and administrative notes are masked to `None` in `GET /api/v1/staff` and `GET /api/v1/staff/{staff_id}` for non-owner staff accounts.
- **Safe Deactivation:** `delete_staff` blocks deletion with `400 Bad Request` if a staff member has `BOOKED` or `COMPLETED` appointments, requiring deactivation (`status = 'inactive'`) instead.

### Role Boundaries & Practitioner Classification
- **Canonical Doctor Classifier:** Unified `is_doctor_role` (`DOCTOR_ROLE_KEYWORDS`, `NON_DOCTOR_ROLE_KEYWORDS`) in [`backend/app/models/staff.py`](file:///d:/doctors-platform/backend/app/models/staff.py) and `isDoctorRole` in [`lib/api.ts`](file:///d:/doctors-platform/lib/api.ts).
- **Staff Doctor & Receptionist Boundaries:** Staff doctors (`is_staff_doctor`) can view and complete only their own appointments; booking, cancelling, and rescheduling are restricted to clinic owners and receptionists. Non-doctor staff are blocked (`403 Forbidden`) from completing appointments.
- **Schedule Mutation Restriction:** `POST /doctor/schedule`, `DELETE /doctor/schedule/{id}`, and `PUT /doctor/working-hours` in [`backend/app/api/routes/schedule.py`](file:///d:/doctors-platform/backend/app/api/routes/schedule.py) enforce `require_doctor_owner` (`403 Forbidden` for staff).

### Hardening & Bug Fixes (Tracked Issues)
- **Issue #29 (Practitioner Availability Boundary):** `GET /doctor/available-slots` and `/public/tenants/{slug}/available-slots` validate `staff_id` before slot generation (`400` for malformed/non-doctor, `404` for nonexistent/foreign, `[]` for on-leave doctors) without falling back to clinic-wide capacity.
- **Issue #30 (Primary Doctor Reschedule Boundary):** Rescheduling primary doctor appointments passes `targetStaffId="primary"` rather than `null`/omitted `staff_id`.
- **Issue #32 (Reschedule Reason & Notes Persistence):** `reschedule_appointment` and the UI reschedule form propagate `reason` and `notes` updates without silent loss.
- **Issue #34 (Mandatory `token_version` Validation):** `get_current_doctor` in [`backend/app/api/deps.py`](file:///d:/doctors-platform/backend/app/api/deps.py) rejects staff JWTs with missing, null, or mismatched `token_version` (`401 Unauthorized`). Password resets (`reset_staff_password`) and credential updates (`update_staff`) increment `token_version` to invalidate active sessions immediately.
- **Issue #35 & Issue #69 (Case-Insensitive Identity Uniqueness & Strict User IDs):** Functional unique indexes (`uq_staff_username_lower`, `uq_staff_login_email_lower`) prevent mixed-case collisions. Staff User IDs reject any `@` symbol on creation and login (`400`/`422`) without stripping or guessing handles.
- **Issue #36 (Cross-Account Email Shadowing Prevention):** `register_email` and Google sign-in reject emails already assigned to login-enabled staff (`can_login = True`); `create_staff` and `update_staff` reject emails belonging to registered `Doctor` accounts.
- **Issue #37 (Mandatory Password Change Enforcement):** Staff with `must_change_password = True` are blocked (`403 Forbidden`) on all non-auth endpoints in `get_current_doctor` until they complete `POST /api/v1/auth/change-password`. On the frontend ([`app/dashboard/page.tsx`](file:///d:/doctors-platform/app/dashboard/page.tsx)), `<DashboardShell>` is unmounted while `must_change_password` is true and `<MandatoryChangePasswordModal />` is rendered instead.

---

## 3. Verification Status

- **Staff Backend Tests (`test_staff.py`, `test_staff_auth.py`):** **PASSED** (35 passed in 30.25s on 2026-12-01 via `ALLOW_MOCK_AUTH=true` pytest).
- **Mandatory Password Change E2E Script:** [`scripts/test_issue37_must_change_password.mjs`](file:///d:/doctors-platform/scripts/test_issue37_must_change_password.mjs) present in repository.

---

## 4. Known Tech Debt / Future Work

1. **Per-Doctor Shift Schedules:** Staff doctors currently inherit the clinic's primary working hours; individual shift schedules are deferred to a future release.
2. **Tenant-Scoped User IDs:** Staff `username` values are currently globally unique (`uq_staff_username_lower`); future multi-tenant scaling may scope them per clinic (`username@clinic-slug`).
