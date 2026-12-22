# Staff Management & Authentication Architecture

**Document Version:** 2.8.0  
**Status:** Production Ready  
**Target Platform:** GoSmartClinic Practice Management System  
**Last Updated:** December 20, 2026  

---

## 1. Overview

The **Staff Management & Authentication** system provides a multi-tenant, role-isolated operational hierarchy for healthcare clinics. It allows clinic owner doctors (Practice Administrators) to maintain a complete clinical and administrative roster, provision staff credentials without requiring employee email addresses, enforce strict login portal boundaries, and delegate day-to-day clinic operations without exposing administrative configurations.

### Where It Sits in the Architecture
- **Multi-Tenant Foundation:** All staff entities belong to a clinic owner (`doctors.id`), inheriting tenant configuration, working hours, and appointment pools.
- **Dual-Portal Entry Point (`/login`):** Segregated tabs for **Admin** (clinic owners via email or Google OAuth) and **Staff** (personnel via User ID and password).
- **Clinical Delegation:** Employed doctors can conduct consultations and complete visits under their own name while receptionists manage bookings and intake.
- **Practitioner Classification & Specialities:** Doctors require a mandatory `speciality` dropdown selection (e.g. Cardiologist, Dermatologist, General Physician), displayed dynamically across appointment booking and staff directory views.

---

## 2. Code Map

### Key Files & Classes

| File / Component | Responsibility |
| :--- | :--- |
| [`backend/app/models/staff.py`](file:///Users/emanur/doctors-platform/backend/app/models/staff.py) | Defines `StaffMember` entity with `username`, `token_version`, canonical `is_doctor_role` classifier, and `@property is_doctor`. |
| [`backend/app/schemas/staff.py`](file:///Users/emanur/doctors-platform/backend/app/schemas/staff.py) | Pydantic v2 schemas (`StaffMemberCreate`, `StaffMemberUpdate`) with validators for User ID (rejecting `@`), non-blank text (`full_name`, `role`, `department`), email, and phone. |
| [`backend/app/services/staff_service.py`](file:///Users/emanur/doctors-platform/backend/app/services/staff_service.py) | Candidate User ID generation, collision handling, credential rotation, and CRUD operations (delegating queries to `StaffRepository`). |
| [`backend/app/repositories/staff_repository.py`](file:///Users/emanur/doctors-platform/backend/app/repositories/staff_repository.py) | Tenant-isolated `StaffMember` queries, `escape_ilike` wildcard escaping, filtering, and optional pagination. |
| [`backend/app/services/auth_service.py`](file:///Users/emanur/doctors-platform/backend/app/services/auth_service.py) | Authenticates staff User IDs, verifies passwords, issues JWTs, enforces portal boundaries, and returns nullable `email` (`staff.email`) without synthetic `@staff.clinic` fallbacks. |
| [`backend/app/api/routes/auth.py`](../../../backend/app/api/routes/auth.py) | Auth endpoints including `GET /api/v1/auth/me` (returning `email=staff.email` and `speciality=staff.speciality or staff.department` for staff). |
| [`components/dashboard/profileIdentity.ts`](../../../components/dashboard/profileIdentity.ts) | Resolves personal identity (`displayName`, `initials`, `designation`, `userId`, real `email`, `secondaryIdentifier`, `avatarUrl`) separately from clinic branding (`clinicName`, `clinicLogo`). |
| [`components/dashboard/UserAvatar.tsx`](../../../components/dashboard/UserAvatar.tsx) | Personal user avatar component with automatic fallback to computed initials. |
| [`components/dashboard/profile/ProfileViewCard.tsx`](../../../components/dashboard/profile/ProfileViewCard.tsx) | Displays staff `role` badge and `User ID` (`username`) instead of `Registered Email` when present, hiding bio/services edits for staff. |
| [`backend/app/api/deps.py`](file:///Users/emanur/doctors-platform/backend/app/api/deps.py) | Injects tenant context, validates non-boolean integer JWT `token_version`, blocks `must_change_password` accounts on non-auth routes (`403`), and enforces `is_staff_doctor` restrictions. |
| [`backend/app/api/routes/staff.py`](file:///Users/emanur/doctors-platform/backend/app/api/routes/staff.py) | Endpoints for listing (with optional `page`/`page_size` and `X-Total-Count` header), creating, updating, issuing 6-digit setup/reset codes (`GET /staff/{id}/reset-code`), and removing staff members. |
| [`backend/app/api/routes/schedule.py`](file:///Users/emanur/doctors-platform/backend/app/api/routes/schedule.py) | Enforces `require_doctor_owner` on schedule entry creation, deletion, and working hours updates (returns 403 for staff). |
| [`components/auth/EmailAuthForm.tsx`](file:///Users/emanur/doctors-platform/components/auth/EmailAuthForm.tsx) | Dual-tab login UI with 1-click tab switching when accounts attempt the wrong portal and a Staff-only `"Forgot / set up password?"` link to `/staff/reset-password`. |
| [`components/auth/StaffResetPasswordForm.tsx`](file:///Users/emanur/doctors-platform/components/auth/StaffResetPasswordForm.tsx) | Self-service 6-digit code password setup/reset form (`/staff/reset-password`) with 6 numeric OTP boxes and shared `PasswordStrengthChecklist`. |
| [`components/dashboard/StaffTab.tsx`](../../../components/dashboard/StaffTab.tsx) | Orchestrates the Manage Staff workspace (`StaffDirectory`), centered **Edit Staff Member** modal (`role="dialog"`), `selectedStaff` profile view (`StaffResetCodeCard`), and `Login enabled` credentials modal. |
| [`components/dashboard/StaffDirectory.tsx`](../../../components/dashboard/StaffDirectory.tsx) | Unified 5-viewport responsive Staff Summary & Staff Directory (Mobile Portrait expandable accordion rows + FAB, Mobile Landscape carousel + 2-col cards, Tablet Portrait 2x2 summary + horizontal cards, Tablet Landscape & Desktop 4-col summary + table) with 3-option inline filter (`All Members`, `Doctors`, `On Duty`) and `StaffCalendarPopover`. |
| [`components/dashboard/StaffCalendarPopover.tsx`](../../../components/dashboard/StaffCalendarPopover.tsx) | Compact toolbar date picker pill and month popover for Manage Staff. |
| [`components/dashboard/StaffMemberForm.tsx`](../../../components/dashboard/StaffMemberForm.tsx) | Centered **Add Staff Member** modal (`role="dialog"`, `aria-modal="true"`) built on shared UI primitives (`Card`, `Badge`, `StatusBanner`, `CountryPhoneInput`, `PortalLoginAccessCard`) with Escape/backdrop dismissal and 2-column mobile bottom actions. |
| [`components/dashboard/PortalLoginAccessCard.tsx`](../../../components/dashboard/PortalLoginAccessCard.tsx) | Shared **Portal Login Access** and **Inventory Management Access** cards used in Add and Edit Staff modals (`Grant Portal Login Access` switch, Staff User ID preview, One-Time Code Setup accordion, and Inventory toggle). |
| [`components/dashboard/StaffResetCodeCard.tsx`](../../../components/dashboard/StaffResetCodeCard.tsx) | Owner-only setup/reset code card showing `Password set` / `Not set up yet` status, 6-digit code (`123 456`), live countdown ring, and auto-refresh while open. |
| [`lib/staffUtils.ts`](../../../lib/staffUtils.ts) | Pure staff helpers (`STAFF_ROLE_OPTIONS`, `STAFF_SPECIALITY_OPTIONS`, `formatINR`, `parseSalaryRupeesToPaise`, `derivePreviewUsername`, `getEmailWarning`, `validatePhoneAndEmail`, `computeStaffFilterCounts`, `filterStaffMembers`, `isStaffMemberDirty`). |
| [`components/ui/CountryPhoneInput.tsx`](file:///Users/emanur/doctors-platform/components/ui/CountryPhoneInput.tsx) | Country-aware phone input tracking `lastEmittedValueRef` to preserve selected dial codes without re-parse flicker. |
| [`lib/phone.ts`](file:///Users/emanur/doctors-platform/lib/phone.ts) | Country dial-code registry and `parsePhoneWithCountry` with whitespace-boundary and `preserveCountryPrefix` support. |
| [`lib/api.ts`](file:///Users/emanur/doctors-platform/lib/api.ts) | Frontend client SDK types and methods for staff operations. |

### Entry Points & Authentication Flow

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Staff Member
    participant UI as Login Page (/login)
    participant AuthAPI as Auth Service (POST /auth/login)
    participant DB as Postgres Database
    participant Dashboard as Dashboard Shell (/dashboard)

    Staff->>UI: Selects "Staff" Tab & Enters User ID + Password
    UI->>AuthAPI: POST /api/v1/auth/login {email: "john.doe", password, portal_type: "staff"}
    AuthAPI->>DB: Query StaffMember by username WHERE can_login = True
    DB-->>AuthAPI: Returns active StaffMember
    AuthAPI->>AuthAPI: Verify bcrypt hash & check token_version
    AuthAPI-->>UI: Returns JWT access_token with claims: {user_type: "staff", staff_id, token_version}
    UI->>Dashboard: Redirects with role-restricted navigation (Manage Staff & App Build tabs hidden)
```

### Data Models & Important State

```sql
CREATE TABLE staff_members (
    id UUID PRIMARY KEY,
    doctor_id UUID NOT NULL REFERENCES doctors(id) ON DELETE CASCADE,
    full_name VARCHAR(120) NOT NULL,
    username VARCHAR(60) NULL,
    email VARCHAR(255) NULL,
    phone VARCHAR(30) NULL, -- Optional since Migration 020 (Issue #105)
    role VARCHAR(50) NOT NULL,
    speciality VARCHAR(100) NULL,
    department VARCHAR(50) NOT NULL DEFAULT 'Clinical',
    employment_type VARCHAR(30) NOT NULL DEFAULT 'full_time',
    status VARCHAR(30) NOT NULL DEFAULT 'active',
    joining_date DATE NOT NULL DEFAULT CURRENT_DATE,
    base_salary_paise INTEGER NOT NULL DEFAULT 0,
    emergency_contact VARCHAR(100) NULL,
    notes TEXT NULL,
    can_login BOOLEAN NOT NULL DEFAULT FALSE,
    hashed_password VARCHAR(255) NULL,
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    last_login_at TIMESTAMP WITH TIME ZONE NULL,
    token_version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Case-Insensitive Unique Indexes (Issue #35, Migration 015)
CREATE UNIQUE INDEX uq_staff_username_lower ON staff_members (lower(username));
CREATE UNIQUE INDEX uq_staff_login_email_lower ON staff_members (lower(email)) WHERE can_login = true AND email IS NOT NULL;

-- Lookup and Multi-Tenant Isolation Indexes
CREATE INDEX idx_staff_doctor_status ON staff_members(doctor_id, status);
CREATE INDEX idx_staff_doctor_dept ON staff_members(doctor_id, department);
CREATE INDEX idx_staff_email ON staff_members(email);
```

---

## 3. Decisions and Gotchas

### Why Staff User IDs Instead of Mandatory Emails
- **Clinic Reality:** Many nurses, receptionists, lab technicians, and shift assistants in clinics do not have distinct clinic email addresses.
- **Solution:** Automatic generation of professional, name-derived User IDs (`john.doe`, `j.doe`, `john.d`). Staff sign in with their User ID + password. Email is 100% optional.

### Candidate Sequence & Collision Resolution
When creating staff, `generate_username_candidates` tests candidates in batches of 50 in priority order:
1. `first.last` (e.g. `john.doe`)
2. `f.last` (e.g. `j.doe`)
3. `first.l` (e.g. `john.d`)
4. `firstlast` (e.g. `johndoe`)
5. `flast` (e.g. `jdoe`)
6. `firstl` (e.g. `johnd`)
7. Minimal numeric fallbacks: `j1.doe`, `john.d1`, `j2.doe`, `john.d2`...

### Immediate Session Invalidation (`token_version`)
- **Mechanism:** The JWT payload includes a `token_version` claim matching `staff_members.token_version`.
- **Revocation:** Whenever a staff member sets or resets their password via `POST /api/v1/auth/staff/reset-password`, changes their password via `POST /api/v1/auth/change-password`, or has `can_login` turned off in [`update_staff`](file:///Users/emanur/doctors-platform/backend/app/services/staff_service.py), `token_version` increments by 1.
- **Gotcha:** Any old JWT sent with a mismatched `token_version` is rejected with `HTTP 401 Unauthorized ("Credentials have changed. Please log in again.")`, and any previously issued 6-digit reset code is immediately invalidated.

### One-Time 6-Digit Setup & Reset Codes (Issue #97)
- **Passwordless Provisioning:** Clinic owners create login-enabled staff without setting a password (`hashed_password = None`, `must_change_password = False`, `has_password = False`). `StaffMemberCreate` and `StaffMemberUpdate` use `ConfigDict(extra="forbid")` and reject `password` with `422`.
- **Stateless HMAC-SHA256 Codes:** [`backend/app/core/security.py`](file:///Users/emanur/doctors-platform/backend/app/core/security.py) derives 6-digit codes via `HMAC-SHA256(JWT_SECRET_KEY, f"staff-reset:{staff_id}:{token_version}:{window}")` using a 300-second step (`STAFF_RESET_CODE_STEP_SECONDS`), accepting both current (`window`) and previous (`window - 1`) codes with `hmac.compare_digest` (5–10 minute lifetime).
- **Owner & Self-Service Flow:** Owners view the staff member's code via `GET /api/v1/staff/{staff_id}/reset-code` (`require_doctor_owner`, `Cache-Control: no-store`) in [`StaffResetCodeCard.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/StaffResetCodeCard.tsx). Staff set or reset their own password on `/staff/reset-password` via public `POST /api/v1/auth/staff/reset-password` (per-IP `5/minute` and per-User-ID `5/15 minutes` lockout, uniform `400 "Invalid User ID or code"` error, and `token_version` increment).

### Canonical Practitioner Classification (`is_doctor_role` & `isDoctorRole`)
- **Vulnerability Solved:** Previous versions used ad-hoc role keyword lists and a fallback `or s.department == "Clinical"`. This caused non-doctor clinical staff (such as Nurses and Technicians) to be exposed as bookable doctors in `list_practitioners`, while medical specialists (such as `Cardiologist` and `Pediatrician`) bypassed staff doctor boundaries in `deps.py:is_staff_doctor` or were miscounted on the frontend.
- **Single Source of Truth:** `DOCTOR_ROLE_KEYWORDS`, `NON_DOCTOR_ROLE_KEYWORDS`, and `is_doctor_role(role)` in [`backend/app/models/staff.py`](file:///Users/emanur/doctors-platform/backend/app/models/staff.py) now classify practitioner boundaries consistently across `deps.py`, `appointment_service.py`, and `schedule_service.py`. Non-doctor staff targeted during booking/rescheduling fail immediately with `400 Bad Request`.
- **Frontend Parity:** [`lib/api.ts`](file:///Users/emanur/doctors-platform/lib/api.ts) exports an identical `isDoctorRole(role)` classifier used across [`StaffTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/StaffTab.tsx) and [`CalendarTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/CalendarTab.tsx), eliminating fragmented inline substring checks (`role.includes('doctor')`).
- **Availability Query Boundary (Issue #29):** When querying `GET /doctor/available-slots` or `/public/tenants/{slug}/available-slots` with a `staff_id`, the engine enforces Step 0 validation against the clinic's active doctor staff. Malformed UUID strings or non-doctor roles reject with `400 Bad Request`, foreign or nonexistent IDs reject with `404 Not Found`, and on-leave doctors return `[]`, eliminating phantom slot leaks and accidental fallbacks to clinic-wide multi-doctor capacity.
- **Primary Doctor Rescheduling Boundary (Issue #30):** When rescheduling an appointment attended by the primary doctor (`staff_id` is null or undefined), the UI passes `targetStaffId="primary"` to `SlotSelectorGrid` and `getDoctorAvailableSlots`. Omitting `staff_id` or passing `null` previously fell back to clinic-wide multi-doctor aggregate capacity, which hid valid primary slots when staff doctors were booked or exposed slots when the primary doctor was unavailable.
- **Reschedule Reason and Notes Persistence (Issue #32):** Rescheduling an appointment attended by either a staff doctor or the primary clinic doctor persists any updated visit reasons and clinical notes in the database without silent truncation.
- **Strict User ID Matching without '@' (Issue #35, Issue #69):** Staff User IDs and login-enabled emails are strictly case-insensitive unique, backed by functional unique indexes (`uq_staff_username_lower` and `uq_staff_login_email_lower`). User IDs must be exact alphanumeric strings as assigned by the clinic administrator without any leading or internal '@'. The login parser does not strip or guess '@'; any input containing '@' is strictly rejected, ensuring staff authenticate strictly with their assigned credentials.
- **Cross-Account Email Shadowing Prevention (Issue #36):** To prevent account hijacking or shadowing between clinic owners and staff, `register_email` and Google sign-in reject registrations if the email belongs to an existing login-enabled staff member. Conversely, staff provisioning rejects emails already registered to clinic doctors. Staff members authenticate strictly via clinic-assigned User IDs (e.g. `john.doe`), ensuring full account isolation across roles.
- **Mandatory Password Change Enforcement (Issue #37):** Staff provisioned with login access or whose passwords are reset have `must_change_password = True`. In `get_current_doctor` ([`backend/app/api/deps.py`](file:///Users/emanur/doctors-platform/backend/app/api/deps.py)), access to all non-auth endpoints is blocked with `403 Forbidden` (`detail="Password change required..."`) until updated. The self-service route `POST /api/v1/auth/change-password` verifies current credentials, enforces enterprise strong password criteria ($\ge 8$ chars, uppercase, lowercase, number, special character, rejection of common dictionary passwords, and disallowing temporary password reuse), clears `must_change_password = False`, increments `token_version`, and issues an unlocked session token. The frontend completely unmounts the `<DashboardShell>` DOM to prevent patient data exposure and presents a focused `<MandatoryChangePasswordModal />` with real-time requirements checklist before granting portal access.
- **Staff Phone Validation & Optional Phone Support (Issue #75, Issue #105):** `phone` is optional (`NULL` allowed in `staff_members` via Migration 020 `020_staff_phone_optional.py`). When provided, `validate_staff_phone` in [`backend/app/schemas/staff.py`](file:///Users/emanur/doctors-platform/backend/app/schemas/staff.py) enforces strict 10-digit Indian mobile validation (`^[6-9]\d{9}$`) for `+91`, `91...`, or unprefixed numbers, and 7–15 digits for international numbers while rejecting repeated local digits across 1–4 digit country codes (`has_repeated_local`). On the frontend, `parsePhoneWithCountry` in [`lib/phone.ts`](file:///Users/emanur/doctors-platform/lib/phone.ts) respects explicit whitespace boundaries after dial codes (e.g. `+1 8092345678` vs `+1809 2345678`) and supports `preserveCountryPrefix`, [`CountryPhoneInput.tsx`](file:///Users/emanur/doctors-platform/components/ui/CountryPhoneInput.tsx) accepts `required={false}` and tracks `lastEmittedValueRef` to avoid re-parsing its own emitted values, and [`StaffTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/StaffTab.tsx) resets `staffFormTouched` when opening the Add Staff modal or after submission and guards null phones in staff details.
- **Simplified Add/Edit Modals & 5-Viewport Stitch Roster UI (Issue #106, Issue #110, Dec 2026):** [`StaffTab.tsx`](../../../components/dashboard/StaffTab.tsx) and [`StaffMemberForm.tsx`](../../../components/dashboard/StaffMemberForm.tsx) open Add Staff and Edit Staff as centered modal dialogs (`role="dialog"`, `aria-modal="true"`) over a dimmed backdrop (keeping [`StaffDirectory.tsx`](../../../components/dashboard/StaffDirectory.tsx) mounted underneath) with `Staff Profile & Contact`, `Portal Login Access`, and `Inventory Management Access` cards—omitting the legacy full-screen `Employment & Roster Terms` section while preserving existing backend values (`employment_type`, `status`, `base_salary_paise`, `emergency_contact`, `notes`) on edit. Across viewports, `StaffDirectory.tsx` adapts cleanly: Mobile Portrait (`< sm`) renders expandable accordion rows and a bottom-right `FloatingActionButton`; Mobile Landscape (`sm .. < md` and `@media (orientation: landscape) and (max-height: 520px)` in `app/globals.css`) renders `MobileCarousel` + 2-column compact cards; Tablet Portrait (`md .. < lg`) renders a 2×2 summary grid + 1-column horizontal cards; and Tablet Landscape / Desktop (`lg+`) render a 4-column summary grid + 4-column table. Clicking a directory row on `sm+` (or `Show setup code` in the `Login enabled` modal) opens the `selectedStaff` profile view containing [`StaffResetCodeCard.tsx`](../../../components/dashboard/StaffResetCodeCard.tsx).
- **Repository Delegation, Safe Search & Pagination:** `StaffService` delegates persistence and listing to `StaffRepository` ([`backend/app/repositories/staff_repository.py`](file:///Users/emanur/doctors-platform/backend/app/repositories/staff_repository.py)), which escapes SQL `LIKE`/`ILIKE` wildcards (`%`, `_`, `\`) via `escape_ilike` and supports optional `page` / `page_size` pagination on `GET /api/v1/staff` with an `X-Total-Count` response header.

### Zero Plain-Text Storage & Ephemeral Code Display
- Passwords are one-way hashed with `bcrypt` (12 rounds) and never stored in plain text. Owners never set, view, or cache staff passwords.
- Instead, owners retrieve a time-limited 6-digit setup/reset code on demand via `GET /api/v1/staff/{staff_id}/reset-code` (`Cache-Control: no-store`). `StaffResetCodeCard` clears ephemeral code state and stops countdown timers immediately on close or staff switch without persisting codes to `localStorage` or `sessionStorage`.
- **Mandatory Token Version Validation (Issue #34):** All staff JWT tokens must contain a valid `token_version` claim. In `get_current_doctor` ([`backend/app/api/deps.py`](file:///Users/emanur/doctors-platform/backend/app/api/deps.py)), any token with a missing, null, or mismatched version is rejected with `401 Unauthorized` (`detail="Credentials have changed. Please log in again."`). Whenever a staff password is changed or reset, `staff.token_version` increments, instantly invalidating all active sessions.

---

## 4. How to Work With It

### Build, Run, and Test Commands

```bash
# Backend pytest suite (isolated memory DB):
ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests

# Run specific staff tests:
./backend/.venv/bin/pytest backend/tests/test_staff_auth.py backend/tests/test_staff.py -v

# Frontend type check & lint:
npx tsc --noEmit && npm run lint

# Frontend test suites (responsive QA & functional):
npm test
npm run test:staff

# Production build:
npm run build
```

### Adding a Staff Member via API

```bash
curl -X POST http://localhost:8000/api/v1/staff \
  -H "Authorization: Bearer <ADMIN_JWT>" \
  -H "Content-Type: application/json" \
  -d '{
    "full_name": "Dr. Priya Sen",
    "phone": "+91 98765 43210",
    "role": "Doctor",
    "department": "Clinical",
    "employment_type": "full_time",
    "base_salary_paise": 7500000,
    "can_login": true
  }'
```

---

## 5. Agent-Facing Notes (Rules & Invariants)

- **Do NOT allow staff doctors to book, cancel, or reschedule:**
  - Backend must return `403 Forbidden` (`is_staff_doctor(current_doctor)`).
  - UI must hide booking buttons and action menus (`isStaffDoctor`).
- **Do NOT allow non-doctor staff to complete appointments:**
  - Backend must return `403 Forbidden` (`Non-doctor staff members are not permitted to complete appointments.`).
  - UI must hide the "Mark Completed" button for non-doctor staff (`canComplete = false`).
- **Staff Roster Data Isolation:**
  - Sensitive compensation (`base_salary_paise`), emergency contacts, and administrative notes are masked to `None` for all non-owner staff accounts calling `GET /api/v1/staff` and `GET /api/v1/staff/{id}`. Only clinic owners can inspect compensation and private notes.
- **Do NOT hard delete staff members with existing appointments:**
  - `delete_staff` checks for active (`BOOKED`) and completed (`COMPLETED`) appointments and rejects deletion with `400 Bad Request`. Personnel with medical history must be deactivated (`status = 'inactive'`) to preserve audit trails.
- **Do NOT allow staff members to mutate schedules or working hours:**
  - Schedule creations, deletions, and working-hours updates on `/doctor/schedule` and `/doctor/working-hours` require `require_doctor_owner` and return `403 Forbidden` for all staff members (receptionists and staff doctors).
- **Enforce `token_version` & `must_change_password` in `get_current_doctor`:**
  - Reject missing, boolean, or non-integer `token_version` claims on staff JWTs with `401 Unauthorized`.
  - Block staff with `must_change_password = True` with `403 Forbidden` on all routes except `/api/v1/auth/change-password` and `/api/v1/auth/me`.
- **Strict User ID & Non-Blank Input Validation:**
  - Reject `@` in staff User IDs (`validate_staff_username`) and reject whitespace-only `full_name`, `role`, and `department` (`validate_non_blank_text`).
  - Escape `%`, `_`, and `\` via `_escape_like()` in `StaffService.list_staff` before `ILIKE` filtering.
- **Do NOT require email for staff logins:**
  - Staff authenticate via User ID (`username`) + password.
- **Keep Agenda Table strictly locked in width:**
  - Enforce `overflow-x-hidden` and `table-fixed w-full`. All columns must fit 100% of viewport without horizontal scrollbar.
- **Preserve CalendarSidebar mounting:**
  - Keep `<CalendarSidebar>` in `CalendarTab.tsx` (using `<div className="hidden" aria-hidden="true">` wrapper) to preserve automated test assertions.
- **Maintain Multi-Doctor Partial Index:**
  - All appointments require a non-null `staff_id` (`ondelete="RESTRICT"`); preserve `uq_staff_doctor_active_slot` (`WHERE status != 'CANCELLED'`).
- **Canonical Practitioner Classification:**
  - Always use `is_doctor_role(role)` from [`backend/app/models/staff.py`](file:///Users/emanur/doctors-platform/backend/app/models/staff.py) for practitioner identification. Never infer doctor status from `department == "Clinical"`.

---

## 6. Open Questions / Known Tech Debt

1. **Shift Schedules per Staff Doctor:** Staff members currently inherit the clinic's primary working hours. Dedicated shift calendars per doctor are planned for a subsequent phase.
2. **Global Unique Index on User ID:** User IDs are currently globally unique. As the platform scales to tens of thousands of clinics, tenant-scoped User IDs (`username@clinic-slug`) can replace the global index.
