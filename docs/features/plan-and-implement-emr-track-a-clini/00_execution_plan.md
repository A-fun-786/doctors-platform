# Execution Plan: EMR Track A — Clinic EMR Settings & Doctor Credentials

## Context & Architectural Summary
- **PRD Reference:** `docs/emr/EMR_PRD.md` (§4.3 `vitals_temp_unit`, §4.4 doctor `qualification`/`registration_number` & A4/A5 letterhead defaults, §5 Profile/Staff/Settings UI additions, §6.8 DB schema).
- **Schema Status:** Alembic migration `034_emr_foundation.py` and SQLAlchemy models already define the required columns and DB `CHECK` constraints:
  - `doctors.qualification` (`String(120)`, nullable) and `doctors.registration_number` (`String(80)`, nullable) in `backend/app/models/doctor.py`.
  - `staff_members.qualification` (`String(120)`, nullable) and `staff_members.registration_number` (`String(80)`, nullable) in `backend/app/models/staff.py`.
  - `tenants.timezone` (`String(64)`, default `"Asia/Kolkata"`), `tenants.vitals_temp_unit` (`'F'|'C'`, default `'F'`), `tenants.rx_paper_size` (`'A4'|'A5'`, default `'A4'`), `tenants.rx_letterhead_mode` (`'digital'|'preprinted'`, default `'digital'`), and `tenants.rx_letterhead_top_margin_mm` (`Integer >= 0`, default `35`) in `backend/app/models/tenant.py`.
- **No new DB migration or third-party dependencies** are required. Validation uses Python stdlib `zoneinfo.ZoneInfo` / `ZoneInfoNotFoundError` (matching `backend/app/core/config.py`).
- **RBAC & Security Boundaries:**
  - `PUT /api/v1/doctor/clinic-settings` and `PUT /api/v1/doctor/profile` remain guarded by `require_doctor_owner` (non-owners receive `403`).
  - `POST/PUT /api/v1/staff` remain owner-only; `GET /api/v1/doctor/clinic-settings` and `GET /api/v1/auth/me` remain readable by authenticated owners and staff within their tenant.
  - All tests must isolate config/DB via `conftest.py` fixtures (in-memory SQLite + overridden auth/env), never relying on `.env*`.

---

## Phase 1: Backend Schemas, Validation, Routes & Tests

### Files
- `backend/app/schemas/profile.py`
- `backend/app/schemas/staff.py`
- `backend/app/schemas/auth.py`
- `backend/app/api/routes/doctor.py`
- `backend/app/api/routes/auth.py`
- `backend/app/services/staff_service.py`
- `backend/tests/test_clinic_settings.py`
- `backend/tests/profile/test_profile_and_public.py`
- `backend/tests/test_staff.py`

### Edge Cases
- Explicit `null` sent in `PUT /api/v1/doctor/clinic-settings` for any non-nullable EMR column (`timezone`, `vitals_temp_unit`, `rx_paper_size`, `rx_letterhead_mode`, `rx_letterhead_top_margin_mm`) must return `422` rather than raising a DB integrity error.
- Invalid or blank IANA timezones (e.g., `""`, `"   "`, `"Mars/Olympus"`, `"IST"`, `"../etc/passwd"`) must return `422`.
- Invalid enum values for `vitals_temp_unit` (e.g., `"K"`, `"f"`), `rx_paper_size` (e.g., `"Letter"`, `"a4"`), or `rx_letterhead_mode` (e.g., `"custom"`) must return `422`.
- Out-of-range or boolean `rx_letterhead_top_margin_mm` (`-1`, `121`, `true`, `false`, `"abc"`) must return `422`; boundary values `0` and `120` must succeed.
- Partial `PUT /api/v1/doctor/clinic-settings` updating only EMR fields must NOT overwrite or clear `clinic_name`, `location`, `clinic_phone`, `clinic_email`, `clinic_bio`, or `clinic_logo_url` (and vice versa).
- Sending `""` or `null` for `qualification` or `registration_number` on `PUT /api/v1/doctor/profile` or `PUT /api/v1/staff/{id}` must clear the field to `None`; omitting the field must preserve the existing persisted value.
- Exceeding `max_length` (`qualification > 120`, `registration_number > 80`) must return `422`.
- Creating a non-doctor staff member or changing a staff doctor's role to a non-doctor role must clear `qualification` and `registration_number` to `None` (mirroring `speciality` behavior).
- Non-owner staff (doctor, receptionist, etc.) calling `PUT /api/v1/doctor/clinic-settings`, `PUT /api/v1/doctor/profile`, or `POST/PUT /api/v1/staff` must receive `403 Forbidden`.
- Non-owner staff calling `GET /api/v1/doctor/clinic-settings` and `GET /api/v1/auth/me` must see the clinic's saved EMR defaults and (for staff doctors) their own `qualification`/`registration_number`.

### Planned Test Cases & Methods
- **Integration (`backend/tests/test_clinic_settings.py`):**
  - Default EMR values returned on `GET /api/v1/doctor/clinic-settings` and `GET /api/v1/auth/me` (`Asia/Kolkata`, `F`, `A4`, `digital`, `35`).
  - Owner updates all 5 EMR fields and partial subsets via `PUT /api/v1/doctor/clinic-settings`; verify persistence, response payload, and non-interference with existing clinic profile fields.
  - Boundary values `rx_letterhead_top_margin_mm=0` and `rx_letterhead_top_margin_mm=120` succeed.
  - Invalid IANA timezone, invalid enums, negative/oversized/boolean margin, and explicit `null` for any EMR field all return `422`.
  - Non-owner staff (receptionist and staff doctor) receive `403` on `PUT /api/v1/doctor/clinic-settings` with EMR fields, while `GET /api/v1/doctor/clinic-settings` returns updated clinic EMR settings.
- **Integration (`backend/tests/profile/test_profile_and_public.py`):**
  - Owner sets, updates, preserves on omission, and clears (`""` / `null`) `qualification` and `registration_number` via `PUT /api/v1/doctor/profile`; verify `GET /api/v1/doctor/profile` and `GET /api/v1/auth/me`.
  - Oversized `qualification` (>120) or `registration_number` (>80) returns `422`.
  - Non-owner staff receives `403` on `PUT /api/v1/doctor/profile`.
- **Integration (`backend/tests/test_staff.py`):**
  - Owner creates and updates a staff doctor with `qualification` and `registration_number`; verify persistence in `GET /api/v1/staff`, `GET /api/v1/staff/{id}`, and staff doctor's `GET /api/v1/auth/me`.
  - Non-doctor staff creation ignores/clears credentials to `None`; changing a staff doctor's role to a non-doctor role clears `qualification` and `registration_number` to `None`.
  - Oversized credentials return `422`.

### Tasks

1. **Extend Profile & Clinic Settings Schemas with EMR Validation** *(can run in parallel with Tasks 2 & 3)*
   - **Objective & Scope:** Add doctor credential fields to profile schemas and clinic EMR/print preference fields with strict validation to clinic settings schemas.
   - **Files:** `backend/app/schemas/profile.py`
   - **Expected Changes:**
     - Export `VitalsTempUnit = Literal["F", "C"]`, `RxPaperSize = Literal["A4", "A5"]`, `RxLetterheadMode = Literal["digital", "preprinted"]`, and `MAX_RX_LETTERHEAD_TOP_MARGIN_MM = 120`.
     - Add `qualification: Optional[str] = None` and `registration_number: Optional[str] = None` to `DoctorProfileResponse`.
     - Add `qualification: Optional[str] = Field(default=None, max_length=120)` and `registration_number: Optional[str] = Field(default=None, max_length=80)` to `DoctorProfileUpdateRequest` with whitespace-stripping validator (empty string normalizes to `None`).
     - Add `timezone: str = "Asia/Kolkata"`, `vitals_temp_unit: VitalsTempUnit = "F"`, `rx_paper_size: RxPaperSize = "A4"`, `rx_letterhead_mode: RxLetterheadMode = "digital"`, `rx_letterhead_top_margin_mm: int = 35` to `ClinicSettingsResponse`.
     - Add optional partial update fields for all 5 EMR settings to `ClinicSettingsUpdateRequest`, with:
       - `timezone` validator checking non-empty trimmed string via `ZoneInfo(tz)` (catching `ZoneInfoNotFoundError`, `ValueError`, `KeyError`).
       - `rx_letterhead_top_margin_mm` validator rejecting `bool` explicitly (`mode="before"`) and enforcing `ge=0, le=120`.
   - **Dependencies & Contracts:** Must match column lengths and `CHECK` constraints in `backend/app/models/doctor.py` and `backend/app/models/tenant.py`.
   - **Acceptance Criteria:** Pydantic validation accepts valid values and raises `ValidationError` (422) for invalid IANA timezones, enums, lengths, booleans, and out-of-range margins.
   - **Required Tests:** Covered by Task 5 (`test_clinic_settings.py`, `test_profile_and_public.py`).

2. **Extend Staff Schemas & Service for Doctor Credentials** *(can run in parallel with Tasks 1 & 3)*
   - **Objective & Scope:** Expose `qualification` and `registration_number` on staff create/update/response schemas and persist/clear them in `StaffService`.
   - **Files:** `backend/app/schemas/staff.py`, `backend/app/services/staff_service.py`
   - **Expected Changes:**
     - Add `qualification: Optional[str] = Field(None, max_length=120)` and `registration_number: Optional[str] = Field(None, max_length=80)` to `StaffMemberCreate` and `StaffMemberUpdate` (note `extra="forbid"` is set on both).
     - Add `qualification: Optional[str] = None` and `registration_number: Optional[str] = None` to `StaffMemberResponse`.
     - In `StaffMemberCreate` / `StaffMemberUpdate` validators: strip whitespace (blank -> `None`); when `role` is present and `not is_doctor_role(self.role)`, normalize `qualification = None` and `registration_number = None`.
     - In `StaffService.create_staff`: persist `qualification` and `registration_number` (only when `is_doctor_role(data.role)` else `None`).
     - In `StaffService.update_staff`: handle blank string -> `None` for `qualification`/`registration_number`, and clear both to `None` whenever `"role" in update_dict and not staff.is_doctor`.
   - **Dependencies & Contracts:** Preserves `_serialize_staff_member` masking (credentials are clinical metadata, not masked HR salary/notes) and canonical `is_doctor_role()` from `app.models.staff`.
   - **Acceptance Criteria:** Doctor staff roles persist and clear credentials; non-doctor roles never retain doctor credentials.
   - **Required Tests:** Covered by Task 5 (`test_staff.py`).

3. **Expose Credentials & Clinic EMR Defaults on `/auth/me`** *(can run in parallel with Tasks 1 & 2)*
   - **Objective & Scope:** Include clinic EMR defaults on `TenantResponse` and practitioner credentials on `DoctorMeResponse`.
   - **Files:** `backend/app/schemas/auth.py`, `backend/app/api/routes/auth.py`
   - **Expected Changes:**
     - Add `timezone`, `vitals_temp_unit`, `rx_paper_size`, `rx_letterhead_mode`, `rx_letterhead_top_margin_mm` (with model defaults) to `TenantResponse`.
     - Add `qualification: Optional[str] = None` and `registration_number: Optional[str] = None` to `DoctorMeResponse`.
     - In `get_me` (`backend/app/api/routes/auth.py`), populate `qualification` and `registration_number` from `staff` (for staff users) or `current_doctor` (for owner doctors).
   - **Dependencies & Contracts:** Consumed by frontend `DoctorMeResponse` and `Tenant` interfaces in Phase 2.
   - **Acceptance Criteria:** `GET /api/v1/auth/me` returns tenant EMR defaults and actor credentials for both owners and staff.
   - **Required Tests:** Covered by Task 5 (`test_clinic_settings.py`, `test_profile_and_public.py`, `test_staff.py`).

4. **Wire Profile & Clinic Settings Routes to Persist New Fields** *(depends on Task 1)*
   - **Objective & Scope:** Serialize and persist doctor credentials in `/doctor/profile` and EMR defaults in `/doctor/clinic-settings`.
   - **Files:** `backend/app/api/routes/doctor.py`
   - **Expected Changes:**
     - Update `_build_profile_response` to include `qualification=doctor.qualification` and `registration_number=doctor.registration_number`.
     - Update `update_doctor_profile` to check `"qualification" in payload.model_fields_set` and `"registration_number" in payload.model_fields_set` so omitted fields are preserved and `""`/`None` clears to `None`.
     - Update `_build_clinic_settings_response` to return `timezone`, `vitals_temp_unit`, `rx_paper_size`, `rx_letterhead_mode`, `rx_letterhead_top_margin_mm` from `tenant` (with defaults when `tenant is None`).
     - Update `update_clinic_settings` to apply each of the 5 EMR fields when present in `fields_set`, raising `HTTPException(422, detail="... cannot be null.")` if an explicit `None` is sent.
   - **Dependencies & Contracts:** Depends on Task 1 schemas; keeps `require_doctor_owner` on both `PUT` routes and `get_current_doctor` on `GET /clinic-settings`.
   - **Acceptance Criteria:** `GET/PUT /api/v1/doctor/profile` and `GET/PUT /api/v1/doctor/clinic-settings` round-trip all new fields cleanly and return `403`/`422` on violations.
   - **Required Tests:** Covered by Task 5.

5. **Add Backend Pytest Coverage for Phase 1** *(depends on Tasks 1–4)*
   - **Objective & Scope:** Add integration tests covering all new fields, validation errors, partial updates, role transitions, and RBAC boundaries.
   - **Files:** `backend/tests/test_clinic_settings.py`, `backend/tests/profile/test_profile_and_public.py`, `backend/tests/test_staff.py`
   - **Expected Changes:** Implement all planned test cases listed above using existing isolated pytest fixtures.
   - **Dependencies & Contracts:** Depends on Tasks 1–4.
   - **Acceptance Criteria:** `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` passes with zero failures.
   - **Required Tests:** All integration cases listed in `### Planned Test Cases & Methods`.

---

## Phase 2: Frontend Contracts, Dashboard State & Doctor Credentials UI (`ProfileTab` & `StaffTab`)

### Files
- `lib/api.ts`
- `app/dashboard/page.tsx`
- `components/dashboard/ProfileTab.tsx`
- `components/dashboard/profile/types.ts`
- `components/dashboard/profile/ProfileViewCard.tsx`
- `components/dashboard/profile/ProfileEditForm.tsx`
- `components/dashboard/StaffTab.tsx`
- `scripts/test_staff_tab_suite.mjs`
- `scripts/test_emr_track_a_credentials.mjs` (new)
- `package.json`

### Edge Cases
- Clearing `qualification` or `registration_number` in `ProfileEditForm` or `StaffTab` edit form must send `""` / `null` so previously saved credentials can be removed.
- Cancelling edit mode in `ProfileTab` must revert `qualification` and `registration_number` to the last saved values.
- Switching a staff member's role from Doctor to Receptionist (or custom non-doctor role) in `StaffTab` must hide and clear `qualification` and `registration_number` inputs and send `null` on update.
- Staff doctors viewing `ProfileTab` (read-only mode) should see their own `qualification` and `registration_number` when populated, without any Edit button.
- All new inputs must follow standard ergonomics (`h-11 pl-11 pr-3.5` in `ProfileEditForm`, `h-10 pl-11 pr-3.5` in `StaffTab`) and semantic theme tokens (`brand-*`, `slate-*`, no hardcoded `#hex` or off-theme Tailwind palettes).

### Planned Test Cases & Methods
- **Unit / Static & Harness (`scripts/test_emr_track_a_credentials.mjs`, registered in `npm run test:emr`):**
  - Verify `lib/api.ts` exports `VitalsTempUnit`, `RxPaperSize`, `RxLetterheadMode` and includes `qualification`/`registration_number` on profile/staff/me types and EMR fields on `Tenant`/`ClinicSettings*` types.
  - Verify `ProfileTab`, `ProfileViewCard`, `ProfileEditForm` wire `qualification` and `registration_number` (view, edit, cancel reset, submit payload, `maxLength` 120/80).
  - Verify `app/dashboard/page.tsx` syncs updated credentials in `handleProfileUpdated` and updated EMR settings in `handleClinicSettingsUpdated`.
- **Unit / Suite Extension (`scripts/test_staff_tab_suite.mjs`):**
  - Verify `StaffTab.tsx` conditionally renders `qualification` and `registration_number` inputs only when `isDoctorRole` is true (create + edit), clears them when switching to non-doctor roles, sends them in create/update payloads, and displays them in the staff detail view.

### Tasks

1. **Update Frontend API Types & Dashboard State Sync** *(prerequisite for Tasks 2 & 3)*
   - **Objective & Scope:** Add TypeScript interfaces for doctor credentials and clinic EMR settings and sync them in dashboard state callbacks.
   - **Files:** `lib/api.ts`, `app/dashboard/page.tsx`
   - **Expected Changes:**
     - In `lib/api.ts`: export `VitalsTempUnit`, `RxPaperSize`, `RxLetterheadMode`; add `timezone`, `vitals_temp_unit`, `rx_paper_size`, `rx_letterhead_mode`, `rx_letterhead_top_margin_mm` to `Tenant`, `ClinicSettingsResponse`, `ClinicSettingsUpdateRequest`; add `qualification` and `registration_number` to `Doctor`, `DoctorMeResponse`, `DoctorProfileResponse`, `DoctorProfileUpdateRequest`, `StaffMember`, `StaffMemberCreatePayload`, `StaffMemberUpdatePayload`.
     - In `app/dashboard/page.tsx`: update `handleProfileUpdated` to sync `qualification` and `registration_number` onto `doctor`, and update `handleClinicSettingsUpdated` to sync all 5 EMR fields onto `doctor.tenant`.
   - **Dependencies & Contracts:** Matches Phase 1 backend response/request contracts.
   - **Acceptance Criteria:** `npx tsc --noEmit` passes with zero errors; dashboard state stays synchronized after saves without full page reload.
   - **Required Tests:** Covered by Task 4.

2. **Add Doctor Credentials to `ProfileTab`, `ProfileViewCard` & `ProfileEditForm`** *(depends on Task 1; can run in parallel with Task 3)*
   - **Objective & Scope:** Allow Clinic Owners to view and edit `qualification` and `registration_number` in `ProfileTab`, and display them in `ProfileViewCard` (including read-only view for staff doctors).
   - **Files:** `components/dashboard/ProfileTab.tsx`, `components/dashboard/profile/types.ts`, `components/dashboard/profile/ProfileViewCard.tsx`, `components/dashboard/profile/ProfileEditForm.tsx`
   - **Expected Changes:**
     - `ProfileTab.tsx`: add `qualification` and `registrationNumber` state initialized/synced from `initialProfile` / `doctor`, reset in `handleCancelEdit`, and include trimmed values in `updateDoctorProfile(...)`.
     - `types.ts`: add `qualification`, `registrationNumber`, and change handlers to `ProfileViewCardProps` and `ProfileEditFormProps`.
     - `ProfileEditForm.tsx`: add `Qualification` (`maxLength={120}`, placeholder `"e.g. MBBS, MD"`) and `Registration Number` (`maxLength={80}`, placeholder `"e.g. NMC-123456"`) inputs in the identity grid using `h-11 pl-11 pr-3.5` and semantic `brand-*` styling; clarify the existing Speciality label to `"Speciality"`.
     - `ProfileViewCard.tsx`: render `Qualification` and `Registration Number` in the profile details grid (for owners, and for staff when set).
   - **Dependencies & Contracts:** Depends on Task 1 types.
   - **Acceptance Criteria:** Owner can edit, save, clear, and cancel changes to both fields; view mode displays updated credentials cleanly.
   - **Required Tests:** Covered by Task 4.

3. **Add Doctor Credentials to `StaffTab` (Doctor Roles Only)** *(depends on Task 1; can run in parallel with Task 2)*
   - **Objective & Scope:** Allow Clinic Owners to enter, edit, and view `qualification` and `registration_number` for doctor-role staff members in `StaffTab`.
   - **Files:** `components/dashboard/StaffTab.tsx`
   - **Expected Changes:**
     - Extend create form state (`staffForm`) and edit state (`editingStaff` / `openEditModal`) with `qualification` and `registration_number`.
     - Render `Qualification` (`maxLength={120}`) and `Registration Number` (`maxLength={80}`) inputs (`h-10 pl-11 pr-3.5`) conditionally inside the doctor-role section (guarded by `isDoctorRole`) in both the Add Staff modal and Edit Staff modal.
     - Clear both fields in state when role changes to a non-doctor role; send `qualification` / `registration_number` (trimmed or `null`) on `createStaffMember` and `updateStaffMember`.
     - Display `Qualification` and `Registration Number` in the Staff Detail Drawer (`selectedStaff`) when present for doctor roles.
   - **Dependencies & Contracts:** Depends on Task 1 types; uses canonical `isDoctorRole` from `@/lib/api`.
   - **Acceptance Criteria:** Credentials appear only for doctor roles in create/edit/detail views, persist via API, and clear on non-doctor role switch.
   - **Required Tests:** Covered by Task 4.

4. **Add Frontend Tests for Phase 2** *(depends on Tasks 1–3)*
   - **Objective & Scope:** Add automated tests verifying contracts, `ProfileTab` credentials flow, `StaffTab` doctor-role credentials flow, and dashboard state sync.
   - **Files:** `scripts/test_emr_track_a_credentials.mjs` (new), `scripts/test_staff_tab_suite.mjs`, `package.json`
   - **Expected Changes:**
     - Create `scripts/test_emr_track_a_credentials.mjs` covering `lib/api.ts`, `app/dashboard/page.tsx`, and `ProfileTab`/`ProfileViewCard`/`ProfileEditForm`.
     - Extend `scripts/test_staff_tab_suite.mjs` with doctor credentials checks.
     - Wire `scripts/test_emr_track_a_credentials.mjs` into `test:emr` in `package.json`.
   - **Dependencies & Contracts:** Depends on Tasks 1–3.
   - **Acceptance Criteria:** `npm run test:emr`, `npm run test:staff`, `npx tsc --noEmit`, and `npm run lint` pass.
   - **Required Tests:** All cases listed in `### Planned Test Cases & Methods`.

---

## Phase 3: Clinic EMR & Print Preferences UI (`SettingsTab` & `EmrPreferencesSection`) + Full Verification

### Files
- `components/dashboard/settings/EmrPreferencesSection.tsx` (new)
- `components/dashboard/SettingsTab.tsx`
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_settings_tab.mjs`

### Edge Cases
- `EmrPreferencesSection` must remain modular (<350 lines) and strictly adhere to brand/theme SSOT: zero hardcoded brand strings, zero `#hex` colors, zero `emerald-*`/`teal-*`/`cyan-*`/`sky-*`/`blue-*`/`indigo-*` utility classes (use `brand-*`, `hospital-*`, `slate-*`, `amber-*`/`rose-*` only).
- Switching `rx_letterhead_mode` between `"digital"` and `"preprinted"` must show/enable the `rx_letterhead_top_margin_mm` numeric input when `"preprinted"` is selected while preserving its value if the user toggles back before saving.
- Client-side validation must block empty timezone or non-integer/out-of-range margin (`< 0` or `> 120`) before sending `PUT /api/v1/doctor/clinic-settings`, and must surface server `422`/`403` errors via `onError`.
- Dirty-field diffing: `EmrPreferencesSection` must send only changed EMR fields (or all EMR fields safely without touching clinic name/logo) and must NOT mutate `clinic_name`, `location`, `clinic_phone`, `clinic_email`, `clinic_bio`, or `clinic_logo_url`.
- If the tenant has a valid custom IANA timezone not in the curated preset list, the dropdown/selector must still display and preserve it cleanly.
- Non-owners (`isStaff === true`) must see a read-only view with no Edit button.

### Planned Test Cases & Methods
- **Unit / Component & Static (`scripts/test_settings_tab.mjs`):**
  - Verify `SETTINGS_SECTIONS` includes `"emr-preferences"` and `SettingsTab.tsx` mounts `<EmrPreferencesSection>`.
  - Verify `EmrPreferencesSection.tsx` supports all 5 EMR fields (`timezone`, `vitals_temp_unit`, `rx_paper_size`, `rx_letterhead_mode`, `rx_letterhead_top_margin_mm`), enforces owner-only edit guard (`!isStaff`), validates margin bounds (`0..120`), calls `updateClinicSettings`, and propagates updates via callback.
- **SSOT Regression (`scripts/test_subdomain_config_ssot.mjs`):**
  - Register `components/dashboard/settings/EmrPreferencesSection.tsx` in both `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` so `npm run test:subdomains` enforces brand & palette compliance permanently.
- **Full Repo Verification:**
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`
  - `npm test` (includes `npm run test:subdomains`, `npm run test:settings`, `npm run test:staff`, `npm run test:emr`)
  - `npx tsc --noEmit`
  - `npm run lint`
  - `npm run build`

### Tasks

1. **Create Modular `EmrPreferencesSection` Component** *(prerequisite for Task 2)*
   - **Objective & Scope:** Build a dedicated, self-contained view/edit card for clinic-wide EMR and prescription print preferences.
   - **Files:** `components/dashboard/settings/EmrPreferencesSection.tsx` (new)
   - **Expected Changes:**
     - Accept props: `clinicSettings: ClinicSettingsResponse | null`, `loading: boolean`, `isStaff: boolean`, `onSettingsUpdated: (updated: ClinicSettingsResponse) => void`, `onSuccess: (message: string) => void`, `onError: (message: string | null) => void`.
     - Provide curated IANA timezone options (starting with `Asia/Kolkata`, plus major global timezones, dynamically including the tenant's current timezone if custom), segmented controls for `vitals_temp_unit` (`°F` / `°C`), `rx_paper_size` (`A4` / `A5`), and `rx_letterhead_mode` (`Digital Header` / `Pre-printed Letterhead`), and a validated numeric input (`0`–`120` mm) for `rx_letterhead_top_margin_mm` when `preprinted` is selected.
     - Use existing UI primitives (`Card` / `Badge` where appropriate) and semantic `brand-*` / `slate-*` / `hospital-*` tokens only.
     - Submit dirty EMR fields via `updateClinicSettings(payload)`, propagate the response to `onSettingsUpdated`, and surface feedback via `onSuccess` / `onError`.
   - **Dependencies & Contracts:** Depends on Phase 2 `lib/api.ts` types and `updateClinicSettings`.
   - **Acceptance Criteria:** Component is <350 lines, passes SSOT brand/palette checks, supports view/edit/cancel/save for owners, and is read-only for staff.
   - **Required Tests:** Covered by Tasks 3 & 4.

2. **Integrate `EmrPreferencesSection` into `SettingsTab`** *(depends on Task 1)*
   - **Objective & Scope:** Wire the new EMR & Print Preferences section into `SettingsTab` and synchronize state with the dashboard shell.
   - **Files:** `components/dashboard/SettingsTab.tsx`
   - **Expected Changes:**
     - Add `"emr-preferences"` to `SettingsSectionId` and `SETTINGS_SECTIONS`.
     - Render `<EmrPreferencesSection>` inside `SettingsTab` with `clinicSettings`, `loading={isLoadingSettings}`, `isStaff`, `onSettingsUpdated` (updating local `clinicSettings` and calling `onClinicSettingsUpdated`), `onSuccess={showSaveSuccess}`, and `onError={setSaveError}`.
   - **Dependencies & Contracts:** Depends on Task 1; keeps `SettingsTab.tsx` concise and leaves existing clinic profile/logo, working hours, and subdomain sections intact.
   - **Acceptance Criteria:** SettingsTab renders EMR & Print Preferences and persists changes without affecting other clinic settings.
   - **Required Tests:** Covered by Task 3.

3. **Register SSOT Guards & Add Settings Tab Tests** *(depends on Tasks 1–2)*
   - **Objective & Scope:** Add SSOT coverage and frontend tests for `EmrPreferencesSection` and `SettingsTab`.
   - **Files:** `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_settings_tab.mjs`
   - **Expected Changes:**
     - Add `"components/dashboard/settings/EmrPreferencesSection.tsx"` to `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.
     - Add tests in `scripts/test_settings_tab.mjs` asserting EMR section registration, all 5 controls, margin validation, owner-only edit guard, and `updateClinicSettings` wiring.
   - **Dependencies & Contracts:** Depends on Tasks 1–2.
   - **Acceptance Criteria:** `npm run test:subdomains` and `npm run test:settings` pass.
   - **Required Tests:** All cases listed in `### Planned Test Cases & Methods`.

4. **Run Full Repository Verification Suite** *(depends on Tasks 1–3)*
   - **Objective & Scope:** Execute all required backend, frontend, typecheck, lint, and production build gates.
   - **Files:** None (verification only).
   - **Expected Changes:** Confirm all suites pass cleanly with zero regressions.
   - **Dependencies & Contracts:** Depends on all prior phases and tasks.
   - **Acceptance Criteria:** `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` all exit 0.
   - **Required Tests:** Full backend + frontend + SSOT + typecheck + lint + production build suite.
