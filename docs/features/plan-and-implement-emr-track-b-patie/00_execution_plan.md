# Execution Plan: EMR Track B — Patient Registry, Directory, Booking Lookup & Admin Chart

**Feature Slug:** `plan-and-implement-emr-track-b-patie`  
**PRD Reference:** `docs/emr/EMR_PRD.md` (v1.1 — §2, §3 Journeys 1 & 3, §4.1/4.3/4.5, §5, §6.1–6.2, §7, §8)  
**Foundation Reference:** `docs/emr/COMPONENT_1_EMR_FOUNDATION.md` (Migration `034_emr_foundation.py`, `backend/app/models/patient.py`, `backend/app/models/emr.py`, `backend/app/core/emr_access.py`, `backend/app/api/deps.py`, `lib/api.ts`)

---

## Architecture & Scope Summary

Component 1 already provisioned all 8 EMR tables (`patients`, `patient_code_counters`, `emr_encounters`, `emr_encounter_amendments`, `emr_vitals`, `emr_prescriptions`, `emr_prescription_items`, `emr_attachments`), PostgreSQL RLS policies, nullable `appointments.patient_id` FK (`ON DELETE RESTRICT`), and canonical backend/frontend RBAC helpers (`EmrActorRole`, `resolve_emr_actor_role`, `can_read_patient_profile`, `can_read_patient_timeline`, `has_active_assigned_visit`, `get_clinic_today`, `require_emr_owner`, `require_emr_triage_or_doctor`, `canAccessPatientsDirectory`, `canUseEmrTriage`, `canWriteEmrClinical`).

This track implements:
1. **Complete `/api/v1/patients` Backend** — directory, lightweight phone/name lookup with soft-duplicate warning, atomic per-tenant `PT-XXXX` creation, role-scoped profile read and field-level `PATCH`, Admin soft-deactivation, eager-loaded `/timeline`, and PHI-free `audit_events`.
2. **Dashboard Booking Patient Linking** — `POST /api/v1/doctor/appointments` accepts and validates optional `patient_id`; public booking (`POST /api/v1/public/tenants/{slug}/appointments`) stays `patient_id = NULL` with explicit V1 comment.
3. **Frontend Patient Lookup & Prefill** — reusable `PatientLookupField` wired into `SlotActionModal` and `AddAppointmentModal` via `useCalendarModals`.
4. **Admin `PatientsTab` & URL-Backed Routing** — owner-only sidebar tab, `next/dynamic` lazy loading, `useUrlTabState` for `?tab=patients&patient=<id>`, fixed-width `table-fixed w-full overflow-x-hidden` directory table, KPI stat cards, search/filter pills, and `+ New Patient` modal.
5. **`PatientChartView` (5 Sub-Tabs) & Reusable `PatientPastVisitsDrawer`** — Timeline, Vitals History (trends + out-of-range highlights + `°F`/`°C` toggle), Prescriptions, Lab Reports & Files (metadata + callback hook for future private download), Profile & Health Info, plus a read-only `PatientPastVisitsDrawer` ready for `VisitWorkspace`.

**Explicit Non-Goals (Handled by Other EMR Tracks):**
- `/api/v1/emr/*` encounter creation/notes/vitals/Rx/attachment upload/download routes.
- ReportLab PDF generation (`/export/pdf`, `/prescription/pdf`).
- Automated duplicate patient merging (V1.1) and public booking auto-linking.

---

## Phase 1: Core `/api/v1/patients` Backend (CRUD, Atomic `PT-XXXX`, Lookup, RBAC, Deactivate & PHI-Free Audit)

### Files
- `backend/app/schemas/patient.py` (new)
- `backend/app/services/patient_service.py` (new)
- `backend/app/api/routes/patient.py` (new)
- `backend/app/api/router.py` (modify — mount `patient.router` with `Depends(require_tenant_scope)`)
- `backend/tests/test_patients.py` (new)

### Edge Cases
- Concurrent patient creation in the same clinic must never produce duplicate `PT-XXXX` codes or fail with unhandled `IntegrityError` (use `patient_code_counters` row lock `SELECT ... FOR UPDATE` on PostgreSQL and atomic update/insert with bounded retry on SQLite).
- Phone normalization: strip whitespace, dashes, spaces, and punctuation into canonical digits (preserving leading `+` if E.164 or normalized digits consistently) so `+91 98765-43210` and `9876543210` match reliably in lookup and soft-duplicate detection.
- Shared family phone: multiple active patients with the same phone and different names are allowed; exact normalized `phone` + case-insensitive `full_name` returns a soft warning (`duplicate_warning` / `potential_duplicates`), never a hard 409 block.
- Allergy status invariants: if `allergies` is non-empty, `allergies_status` must be `"RECORDED"` (or auto-normalized/validated); if `allergies_status` is `"UNASSESSED"` or `"NKDA"`, `allergies` must be `[]`.
- Field-level `PATCH` RBAC:
  - `OWNER`: all demographic + clinical background fields.
  - `TRIAGE` (Receptionist/Nurse): demographics + `allergies_status`, `allergies`, `blood_group` ONLY; attempting to set `chronic_conditions` or `medical_history_notes` in `model_fields_set` returns `403 Forbidden`.
  - `STAFF_DOCTOR` (only when `has_active_assigned_visit` is `True` on `clinic_today`): `allergies_status`, `allergies`, `chronic_conditions`, `medical_history_notes` ONLY; attempting to modify demographic fields (`full_name`, `phone`, `gender`, `date_of_birth`, `age_years`, `blood_group`, `address`, `emergency_contact`) returns `403 Forbidden`; without an active assigned visit today, returns `403 Forbidden`.
  - `LAB_TECH` and `NONE` (Pharmacist/Other/owner_portal scope): `403 Forbidden` on all patient endpoints.
- `GET /api/v1/patients/{patient_id}` redaction: for `TRIAGE`, `chronic_conditions` is returned as `[]` and `medical_history_notes` as `None` (never leaked).
- Cross-tenant access: requesting a `patient_id` belonging to Tenant B from Tenant A returns `404 Not Found` (fail closed, no existence leak).
- Deactivate guard: `PATCH /api/v1/patients/{patient_id}/deactivate` returns `400 Bad Request` if the patient has any `BOOKED` appointment or any `DRAFT` `EmrEncounter`; already-inactive patient is idempotent or returns `400` with clear message; never hard-deletes.
- Zero PHI in audit logs: `audit_events.metadata_json` may contain only `patient_id` (UUID string), `actor_role`, `changed_fields` (list of field names, never values), and boolean flags — never `full_name`, `phone`, `address`, `allergies`, `chronic_conditions`, or `medical_history_notes`.

### Planned Test Cases & Methods
- `integration`: Concurrent `POST /api/v1/patients` calls in the same tenant produce strictly unique sequential `PT-0001`, `PT-0002`, ... codes; separate tenants each start at `PT-0001`.
- `integration`: `GET /api/v1/patients/lookup` returns lightweight non-clinical matches for shared family phone, flags `has_exact_duplicate=True` on exact phone+name match, excludes inactive patients, and omits `chronic_conditions`/`medical_history_notes`/`allergies`.
- `integration`: Full 5-role RBAC matrix (`OWNER`, `STAFF_DOCTOR` with/without active assigned visit on `clinic_today`, `TRIAGE`, `LAB_TECH`, `PHARMACIST`) across `GET /patients`, `GET /patients/lookup`, `POST /patients`, `GET /patients/{id}`, `PATCH /patients/{id}`, and `PATCH /patients/{id}/deactivate`.
- `integration`: Field-level `PATCH` RBAC (`TRIAGE` blocked on `chronic_conditions`/`medical_history_notes`; `STAFF_DOCTOR` blocked on demographics; `OWNER` allowed all) and `GET /patients/{id}` redaction for `TRIAGE`.
- `integration`: `PATCH /patients/{id}/deactivate` succeeds when no active `BOOKED` appointments or `DRAFT` encounters exist, and returns `400` when either exists.
- `integration`: Cross-tenant isolation (`Tenant A` cannot list, lookup, read, update, or deactivate `Tenant B` patients) and `owner_portal` scope token rejected with `403`.
- `unit` / `integration`: Audit log assertions confirming `PATIENT_CREATED`, `PATIENT_UPDATED`, `PATIENT_DEACTIVATED`, `EMR_VIEWED` rows are written to `audit_events` and contain zero PHI substrings.

### Tasks

1. **Create Pydantic Schemas (`backend/app/schemas/patient.py`)**
   - **Objective & Scope:** Define request/response schemas for patient creation, lookup, directory listing, profile read, field-level update, and deactivation.
   - **Files:** `backend/app/schemas/patient.py`
   - **Responsibilities:**
     - `PatientAllergyStatus = Literal["UNASSESSED", "NKDA", "RECORDED"]`
     - `PatientCreateRequest`: `full_name` (stripped, non-blank, max 150), `phone` (stripped, min 7 digits), optional `gender` (`Male`/`Female`/`Other`), `date_of_birth`, `age_years` (`0..130`), `blood_group`, `address`, `emergency_contact`, `allergies_status` (default `"UNASSESSED"`), `allergies` (list of stripped non-empty strings, max 50), `chronic_conditions` (list of strings, max 50), `medical_history_notes`. Validate allergy status consistency.
     - `PatientUpdateRequest`: all fields optional; callers inspect `payload.model_fields_set` for field-level RBAC.
     - `PatientLookupItem` (lightweight non-clinical: `id`, `patient_code`, `full_name`, `phone`, `age_years`, `date_of_birth`, `gender`, `blood_group`, `address`) and `PatientLookupResponse` (`items`, `has_exact_duplicate: bool`).
     - `PatientSummaryResponse` (directory row: `id`, `patient_code`, `full_name`, `phone`, `gender`, `date_of_birth`, `age_years`, `blood_group`, `allergies_status`, `allergies`, `chronic_conditions`, `is_active`, `last_visit_date`, `has_open_draft`, `total_visits`, `created_at`).
     - `PatientDirectoryResponse` (`items`, `page`, `page_size`, `total`, `stats: PatientDirectoryStats` with `total_patients`, `visits_today`, `open_drafts_count`).
     - `PatientDetailResponse`: full profile + `total_visits`, `last_visit_date`, `has_open_draft`, `duplicate_warning: Optional[str] = None`, `can_edit_demographics: bool`, `can_edit_clinical_background: bool`, `can_view_timeline: bool`, `can_deactivate: bool`.
   - **Dependencies:** Independent of routes/services (build first).
   - **Acceptance Criteria:** All schemas validate cleanly with Pydantic v2 `ConfigDict(from_attributes=True)` and reject invalid allergy status / negative age / blank name.
   - **Required Tests:** Schema validation covered in `backend/tests/test_patients.py`.

2. **Implement Patient Service (`backend/app/services/patient_service.py`)**
   - **Objective & Scope:** Implement atomic `PT-XXXX` generation, phone normalization, soft-duplicate lookup, directory queries with KPI stats, role-filtered profile read/update, soft-deactivation, and PHI-free audit logging.
   - **Files:** `backend/app/services/patient_service.py`
   - **Responsibilities:**
     - `normalize_phone(raw: str) -> str`: strips non-digits (keeping canonical digits) for consistent indexing/lookup.
     - `_next_patient_code(db: Session, tenant_id: UUID) -> str`: atomically increments `PatientCodeCounter.next_seq` using `with_for_update()` on PostgreSQL (or atomic `UPDATE ... SET next_seq = next_seq + 1` / insert-on-missing with `IntegrityError` retry on SQLite) and formats `f"PT-{seq:04d}"`.
     - `lookup_patients(db, tenant_id, phone, name, limit=10)`: searches active patients in `tenant_id` matching normalized phone substring (or name substring if phone omitted), computes `has_exact_duplicate` when normalized `phone` matches AND `func.lower(full_name) == name.strip().lower()`.
     - `create_patient(db, current_doctor, payload, request)`: checks `EmrActorRole in (OWNER, TRIAGE)`; if `TRIAGE` supplies `chronic_conditions` or `medical_history_notes`, raises `403`; checks soft duplicate (returns `duplicate_warning` string if exact match exists); allocates `PT-XXXX`; inserts `Patient`; writes PHI-free `record_audit_event(..., action="PATIENT_CREATED", metadata={"patient_id": str(patient.id), "actor_role": role.value})`.
     - `list_patients_directory(db, current_doctor, q, has_open_draft, include_inactive, chronic_condition, page, page_size)`: Admin-only; single paginated query with aggregated `last_visit_date`, `has_open_draft`, `total_visits` via subqueries/outerjoins (no N+1); computes `stats` (`total_patients` active, `visits_today` using `get_clinic_today(tenant)`, `open_drafts_count`).
     - `get_patient_detail(db, current_doctor, patient_id, request)`: fetches tenant-scoped patient (`404` if missing), enforces `can_read_patient_profile(db, current_doctor, patient, clinic_today)` (`403` otherwise), redacts `chronic_conditions=[]` and `medical_history_notes=None` for `TRIAGE`, sets capability booleans, and records PHI-free `EMR_VIEWED` audit event for `OWNER`/`STAFF_DOCTOR`.
     - `update_patient(db, current_doctor, patient_id, payload, request)`: enforces role & field-level allowlists using `payload.model_fields_set` (returning `403` on disallowed fields or inactive assigned visit for `STAFF_DOCTOR`), updates fields, and records PHI-free `PATIENT_UPDATED` with `changed_fields=sorted(payload.model_fields_set)`.
     - `deactivate_patient(db, current_doctor, patient_id, request)`: Owner-only; blocks with `400` if any `Appointment.status == "BOOKED"` or `EmrEncounter.status == "DRAFT"` exists for `(tenant_id, patient_id)`; sets `is_active = False`; records PHI-free `PATIENT_DEACTIVATED`.
   - **Dependencies:** Depends on Task 1 (`schemas/patient.py`), `models/patient.py`, `models/emr.py`, `core/emr_access.py`, `services/audit_service.py`.
   - **Acceptance Criteria:** Zero N+1 queries in directory listing; zero PHI in `audit_events`; atomic `PT-XXXX` under concurrency.
   - **Required Tests:** Integration & concurrency tests in `backend/tests/test_patients.py`.

3. **Create Patient Routes & Register Router (`backend/app/api/routes/patient.py`, `backend/app/api/router.py`)**
   - **Objective & Scope:** Expose `/api/v1/patients` endpoints with explicit FastAPI dependencies and rate limiting.
   - **Files:** `backend/app/api/routes/patient.py`, `backend/app/api/router.py`
   - **Responsibilities:**
     - `GET /patients` (`Depends(require_emr_owner)`)
     - `GET /patients/lookup` (`Depends(require_emr_triage_or_doctor)` + explicit check allowing `OWNER` & `TRIAGE` only, `403` for `STAFF_DOCTOR`/`LAB_TECH`)
     - `POST /patients` (`Depends(get_current_doctor)` + service role gate `OWNER`/`TRIAGE`)
     - `GET /patients/{patient_id}` (`Depends(get_current_doctor)`)
     - `PATCH /patients/{patient_id}` (`Depends(get_current_doctor)`)
     - `PATCH /patients/{patient_id}/deactivate` (`Depends(require_emr_owner)`)
     - Register `patient.router` in `backend/app/api/router.py` with `dependencies=[Depends(require_tenant_scope)]`.
   - **Dependencies:** Depends on Task 2.
   - **Acceptance Criteria:** All routes registered under `/api/v1/patients`, fail-closed on `owner_portal` tokens and unauthorized roles.
   - **Required Tests:** Full endpoint test suite in `backend/tests/test_patients.py`.

---

## Phase 2: Eager-Loaded Patient Timeline API & Dashboard Booking Patient-Linking Backend

### Files
- `backend/app/schemas/patient.py` (modify — add timeline encounter, vitals, Rx, attachment, amendment schemas)
- `backend/app/services/patient_service.py` (modify — add `get_patient_timeline`)
- `backend/app/api/routes/patient.py` (modify — add `GET /patients/{patient_id}/timeline`)
- `backend/app/schemas/appointment.py` (modify — add optional `patient_id: Optional[uuid.UUID] = None` to `AppointmentCreateRequest`)
- `backend/app/services/appointment_service.py` (modify — validate and persist `payload.patient_id` in `_stage_appointment`)
- `backend/app/api/routes/public.py` (modify — add explicit V1 comment confirming `patient_id=None` on public booking)
- `backend/tests/test_patient_timeline_and_booking_link.py` (new)

### Edge Cases
- N+1 prevention on `GET /api/v1/patients/{patient_id}/timeline`: must use SQLAlchemy `joinedload` (`vitals`, `attending_staff`, `doctor`, `appointment`) and `selectinload` (`prescription` -> `items`, `attachments`, `amendments`) so fetching a patient with 15 encounters executes a bounded constant number of SQL queries (e.g. `<= 10` total queries regardless of encounter count).
- Voided encounters & amendments visibility:
  - By default (`include_voided=False`), `VOIDED` encounters are excluded from the timeline.
  - Only `OWNER` may pass `include_voided=True` (for `STAFF_DOCTOR`, `VOIDED` encounters are always excluded).
  - `amendments` list is populated for `OWNER` only (`[]` for `STAFF_DOCTOR`).
- Soft-deleted attachments (`deleted_at IS NOT NULL`) are excluded from timeline attachment lists.
- Clinic-timezone midnight boundary: a `STAFF_DOCTOR` with an appointment/encounter on `clinic_today` (e.g. `Asia/Kolkata`) can read `/timeline` even after the encounter is `LOCKED`, and loses access immediately after clinic midnight (`clinic_today + 1`).
- Dashboard booking `patient_id` validation:
  - If `payload.patient_id` is `None`, appointment is created with `patient_id=None` (backward-compatible with existing appointment tests).
  - If `payload.patient_id` is provided, verify `Patient` exists in `staff.tenant_id` (else `404 Not Found`) and `patient.is_active is True` (else `400 Bad Request`).
  - Public booking (`POST /api/v1/public/tenants/{slug}/appointments`) always leaves `patient_id=None` with an inline comment referencing PRD §3 Journey 1 & §6.

### Planned Test Cases & Methods
- `integration`: SQLAlchemy `before_cursor_execute` listener asserts `GET /api/v1/patients/{id}/timeline` with 10 encounters (each having vitals, prescription + 3 items, 2 attachments, 1 amendment) executes `<= 10` SQL queries (zero N+1).
- `integration`: Timeline RBAC — `OWNER` allowed anytime; `STAFF_DOCTOR` allowed during active assigned visit on `clinic_today` (including after lock), denied (`403`) on unassigned patient or next clinic day; `TRIAGE`, `LAB_TECH`, `PHARMACIST` denied (`403`).
- `integration`: `include_voided=True` and `amendments` returned for `OWNER`, suppressed for `STAFF_DOCTOR`; soft-deleted attachments excluded.
- `integration`: `POST /api/v1/doctor/appointments` with valid `patient_id` links `appointments.patient_id`; cross-tenant `patient_id` returns `404`; inactive `patient_id` returns `400`; omitted `patient_id` remains `NULL`.
- `integration`: `POST /api/v1/public/tenants/{slug}/appointments` creates appointment with `patient_id=None`.
- `integration`: Timeline read writes PHI-free `EMR_VIEWED` audit event.

### Tasks

1. **Add Timeline Schemas & Eager-Loaded Timeline Service/Route**
   - **Objective & Scope:** Implement `GET /api/v1/patients/{patient_id}/timeline` with strict RBAC and eager loading.
   - **Files:** `backend/app/schemas/patient.py`, `backend/app/services/patient_service.py`, `backend/app/api/routes/patient.py`
   - **Responsibilities:**
     - Add `TimelineVitalsItem`, `TimelinePrescriptionItem`, `TimelinePrescription`, `TimelineAttachmentItem`, `TimelineAmendmentItem`, `TimelineEncounterItem`, `PatientTimelineResponse` (`items`, `page`, `page_size`, `total`, `vitals_temp_unit`).
     - In `get_patient_timeline(db, current_doctor, patient_id, include_voided, page, page_size, request)`: verify tenant-scoped patient (`404`), enforce `can_read_patient_timeline(db, current_doctor, patient, clinic_today)` (`403`), query `EmrEncounter` ordered by `visit_date DESC, created_at DESC` with `joinedload`/`selectinload`, strip `amendments` and force `status != "VOIDED"` for non-owners, exclude soft-deleted attachments, and log PHI-free `EMR_VIEWED`.
   - **Dependencies:** Depends on Phase 1.
   - **Acceptance Criteria:** Constant SQL query count under eager loading; strict role & tenant boundaries; zero PHI in audit logs.
   - **Required Tests:** Timeline N+1, RBAC, timezone, and voided/amendment tests in `backend/tests/test_patient_timeline_and_booking_link.py`.

2. **Wire Optional `patient_id` Linking in Dashboard Appointments & Comment Public Booking**
   - **Objective & Scope:** Enable dashboard appointments to link to a verified clinic `Patient` while keeping public booking explicitly unlinked (`NULL`).
   - **Files:** `backend/app/schemas/appointment.py`, `backend/app/services/appointment_service.py`, `backend/app/api/routes/public.py`
   - **Responsibilities:**
     - Add `patient_id: Optional[uuid.UUID] = None` to `AppointmentCreateRequest`.
     - In `_stage_appointment(...)`, when `payload.patient_id is not None`, query `Patient` filtered by `(Patient.id == payload.patient_id, Patient.tenant_id == staff.tenant_id)`; raise `404` if missing, `400` if `not patient.is_active`; set `Appointment.patient_id = patient.id`.
     - In `backend/app/api/routes/public.py`, pass `patient_id=None` with an explicit comment explaining public online booking stays unlinked in V1 until check-in linking.
   - **Dependencies:** Can run in parallel with Task 1 (separate files).
   - **Acceptance Criteria:** Dashboard booking persists verified `appointments.patient_id`; cross-tenant/inactive rejected; existing appointment tests remain green.
   - **Required Tests:** Booking link & public booking `NULL` tests in `backend/tests/test_patient_timeline_and_booking_link.py`.

---

## Phase 3: Frontend Patient API Client, Shared Vitals/Patient Utilities & Dashboard Booking Lookup/Prefill

### Files
- `lib/api.ts` (modify — add Patient & Timeline types and API functions; add `patient_id?: string | null` to `createAppointment`)
- `components/dashboard/patients/patientUtils.ts` (new)
- `components/dashboard/patients/PatientLookupField.tsx` (new)
- `components/dashboard/calendar/modals/SlotActionModal.tsx` (modify — integrate `PatientLookupField` & `patientId` in `SlotBookingFormData`)
- `components/dashboard/calendar/modals/AddAppointmentModal.tsx` (modify — integrate `PatientLookupField` & `selectedPatientId`)
- `components/dashboard/calendar/hooks/useCalendarModals.ts` (modify — pass `patient_id` to `createAppointment` and reset on open/submit)
- `scripts/test_patients_booking_lookup.mjs` (new)
- `scripts/test_subdomain_config_ssot.mjs` (modify — register new patient files in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`)
- `package.json` (modify — wire new script into `test:emr`)

### Edge Cases
- Debounced lookup (250–300ms) with stale-response cancellation (request counter / `AbortController`) so fast typing never overwrites newer results with older responses.
- Selecting a patient prefills `patientName`, `patientContact`, `patientGender`, `patientAge` (derived from `age_years` or `date_of_birth`), `patientBloodGroup`, `patientAddress`, and sets `patientId`. Manually editing the name/phone after selection should allow unlinking ("Clear linked patient") so the receptionist does not accidentally book Person B under Person A's `patient_id`.
- Inline "+ New Patient" quick-create inside `PatientLookupField` calls `POST /api/v1/patients`, displays any `duplicate_warning` cleanly, and immediately selects & prefills the newly created `PT-XXXX` patient.
- Role safety: `PatientLookupField` only calls `/api/v1/patients/lookup` when `canUseEmrTriage(doctor)` is true (graceful no-op if unavailable).
- Zero PHI in browser `logger.*` calls (log only `patientId` or action counts).
- Strict theme SSOT: only `brand-*`, `hospital-*`, `amber-*`, `rose-*` tokens — zero raw `#hex` or off-theme Tailwind palettes (`emerald-*`, `blue-*`, `indigo-*`, etc.).

### Planned Test Cases & Methods
- `unit`: `patientUtils.ts` vitals abnormal flag detection (fever `>= 38.0 °C`, BP `>= 140/90` or `< 90/60`, SpO2 `< 95%`, pulse `< 50` or `> 110`), `°C` ↔ `°F` conversion, BMI calculation, and allergy status badge metadata (`UNASSESSED`, `NKDA`, `RECORDED`).
- `unit` / `mock`: `lib/api.ts` patient API functions (`listPatients`, `lookupPatients`, `createPatient`, `getPatient`, `updatePatient`, `deactivatePatient`, `getPatientTimeline`) construct expected URLs/query params and respect `GET`-only retry rules.
- `unit` / `mock`: `PatientLookupField` + `SlotActionModal` / `AddAppointmentModal` source & render verification confirming `patient_id` propagation to `createAppointment`, prefill behavior, unlink control, and soft-duplicate warning display.
- `unit`: `npm run test:subdomains` passes with all new files under `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`.

### Tasks

1. **Extend `lib/api.ts` with Patient & Timeline Contracts**
   - **Objective & Scope:** Add TypeScript interfaces and `apiFetch` helpers for all `/api/v1/patients/*` endpoints and add optional `patient_id` to `createAppointment`.
   - **Files:** `lib/api.ts`
   - **Responsibilities:**
     - Export types: `PatientAllergyStatus`, `PatientLookupItem`, `PatientLookupResponse`, `PatientSummary`, `PatientDirectoryStats`, `PatientDirectoryResponse`, `PatientDetail`, `PatientCreatePayload`, `PatientUpdatePayload`, `TimelineVitals`, `TimelinePrescriptionItem`, `TimelinePrescription`, `TimelineAttachment`, `TimelineAmendment`, `TimelineEncounter`, `PatientTimelineResponse`.
     - Export functions: `listPatients`, `lookupPatients`, `createPatient`, `getPatient`, `updatePatient`, `deactivatePatient`, `getPatientTimeline`.
     - Add `patient_id?: string | null` to `createAppointment` payload type.
   - **Dependencies:** Depends on Phase 1 & Phase 2 backend contracts.
   - **Acceptance Criteria:** Zero TypeScript errors; follows existing `apiFetch` conventions (no retry on mutations, `encodeURIComponent` on IDs).
   - **Required Tests:** Tested in `scripts/test_patients_booking_lookup.mjs`.

2. **Create `patientUtils.ts` & Reusable `PatientLookupField.tsx`**
   - **Objective & Scope:** Provide pure formatting/vitals-threshold helpers and a compact, reusable lookup/quick-create widget for dashboard booking modals.
   - **Files:** `components/dashboard/patients/patientUtils.ts`, `components/dashboard/patients/PatientLookupField.tsx`
   - **Responsibilities:**
     - `patientUtils.ts`: `celsiusToFahrenheit`, `fahrenheitToCelsius`, `formatTemperature`, `evaluateVitalsAlerts` (returning `{ bp, temp, spo2, pulse }` severity `"normal" | "warning" | "danger"`), `computePatientAge`, `getAllergyBannerTone`, `BLOOD_GROUP_OPTIONS`.
     - `PatientLookupField.tsx`: debounced `lookupPatients({ phone, name })`, displays matching clinic patients (`PT-0042` badge, name, phone, age/gender, blood group), soft-duplicate amber banner when `has_exact_duplicate`, selected-patient chip with "Unlink" button, and compact inline "+ New Patient" creation form. Keep under ~300 lines.
   - **Dependencies:** Depends on Task 1.
   - **Acceptance Criteria:** Follows `h-10` input ergonomics, semantic `brand-*`/`hospital-*`/`amber-*` tokens, zero PHI in `logger.*`.
   - **Required Tests:** Unit & render tests in `scripts/test_patients_booking_lookup.mjs`.

3. **Integrate `PatientLookupField` into Dashboard Booking Modals & Hook**
   - **Objective & Scope:** Prefill patient fields and persist `patient_id` when booking from `SlotActionModal` or `AddAppointmentModal`.
   - **Files:** `components/dashboard/calendar/modals/SlotActionModal.tsx`, `components/dashboard/calendar/modals/AddAppointmentModal.tsx`, `components/dashboard/calendar/hooks/useCalendarModals.ts`, `scripts/test_patients_booking_lookup.mjs`, `scripts/test_subdomain_config_ssot.mjs`, `package.json`
   - **Responsibilities:**
     - Add `patientId?: string | null` to `SlotBookingFormData` and `useCalendarModals` (`newPatientId` state, reset on `openAddAppointment` and after submit).
     - Mount `PatientLookupField` in `SlotActionModal` (booking tab) and `AddAppointmentModal`, wiring `onSelectPatient` to prefill name, contact, gender, age, blood group, address, and `patientId`.
     - Pass `patient_id: patientId || undefined` in both `createAppointment` calls inside `useCalendarModals.ts`.
     - Register new files in `scripts/test_subdomain_config_ssot.mjs` and wire `scripts/test_patients_booking_lookup.mjs` into `package.json` (`test:emr`).
   - **Dependencies:** Depends on Task 2.
   - **Acceptance Criteria:** Selecting an existing or newly quick-created patient prefills booking fields and submits `patient_id`; existing calendar tests (`npm run test:calendar:all`, `test_issue64_slot_booking_reset.mjs`) remain green.
   - **Required Tests:** `scripts/test_patients_booking_lookup.mjs` and `npm run test:subdomains`.

---

## Phase 4: Admin `PatientsTab` Directory, Sidebar Navigation & URL-Backed `?tab=patients&patient=<id>` Routing

### Files
- `components/dashboard/DashboardShell.tsx` (modify — add `"patients"` to `DashboardTabId` and owner-only nav item gated by `canAccessPatientsDirectory`)
- `app/dashboard/page.tsx` (modify — add `"patients"` to `ALLOWED_DASHBOARD_TABS`, owner-only redirect guard, `next/dynamic` lazy `PatientsTab`, and `useUrlTabState` for `patient` query param)
- `components/dashboard/patients/PatientsTab.tsx` (new)
- `components/dashboard/patients/PatientsTable.tsx` (new)
- `components/dashboard/patients/NewPatientModal.tsx` (new)
- `scripts/test_patients_directory.mjs` (new)
- `scripts/test_subdomain_config_ssot.mjs` (modify — add new directory files to SSOT arrays)
- `package.json` (modify — wire `test_patients_directory.mjs` into `test:emr`)

### Edge Cases
- URL state restoration (`?tab=patients&patient=<id>`):
  - `parsePatientParam(raw)` must safely treat `null`, `""`, `"null"`, or invalid non-UUID strings as `null` (avoiding `String(null) === "null"` in `useUrlTabState` `popstate`).
  - Navigating away from `patients` tab to another tab clears the `patient` query param cleanly so URLs stay canonical (`?tab=appointment`, not `?tab=appointment&patient=...`).
  - Refreshing the browser or pressing browser Back/Forward restores `?tab=patients` (directory) or `?tab=patients&patient=<id>` (chart) accurately.
- Owner-only boundary: if a Staff user manually navigates to `/dashboard?tab=patients&patient=<id>`, `app/dashboard/page.tsx` redirects to `"overview"` and clears `patient`, and `DashboardShell` omits the `Patients` nav item (`!canAccessPatientsDirectory(doctor)`).
- Fixed-width directory table (`table-fixed w-full overflow-x-hidden`): column widths strictly sum to 100% (`11%`, `28%`, `16%`, `12%`, `15%`, `18%`) with `truncate` on text cells so zero horizontal scrollbars appear.
- Empty states & error recovery: clear empty state for zero search results / zero open drafts, and retry banner on API error.

### Planned Test Cases & Methods
- `unit` / `mock`: `buildDashboardNavItems` includes `"patients"` for clinic owner (`user_type: "doctor"`) and excludes it for staff doctor, receptionist, nurse, lab tech, and pharmacist.
- `unit` / `mock`: `app/dashboard/page.tsx` dynamically imports `PatientsTab` via `next/dynamic`, includes `"patients"` in `ALLOWED_DASHBOARD_TABS`, redirects non-owners away from `"patients"`, and wires `useUrlTabState` for `paramName: "patient"`.
- `unit` / `mock`: `PatientsTable` renders with `table-fixed w-full` and `overflow-x-hidden`, explicit column percentage widths summing to 100%, allergy/draft/inactive semantic badges, and zero hardcoded hex/off-theme palette classes.
- `unit` / `mock`: `NewPatientModal` renders allergy status selector (`UNASSESSED` / `NKDA` / `RECORDED`), validates required name/phone, and surfaces soft-duplicate warning.

### Tasks

1. **Wire `"patients"` Tab, Owner Guard & `?patient=<id>` URL State in `DashboardShell.tsx` & `app/dashboard/page.tsx`**
   - **Objective & Scope:** Expose the Admin-only `Patients` sidebar tab and URL-backed selected patient state.
   - **Files:** `components/dashboard/DashboardShell.tsx`, `app/dashboard/page.tsx`
   - **Responsibilities:**
     - Add `"patients"` to `DashboardTabId` and insert `{ id: "patients", label: "Patients", icon: Contact }` (or `FolderHeart` from `lucide-react`) right after `Appointments` when `canAccessPatientsDirectory(doctor)` is true.
     - In `app/dashboard/page.tsx`: lazy-load `PatientsTab` via `next/dynamic(..., { loading: TabLoader })`, add `"patients"` to `ALLOWED_DASHBOARD_TABS`, add `useUrlTabState<string | null>` for `paramName: "patient"` (`stateKey: "__dpPatient"`), clear `patient` when switching away from `"patients"`, and redirect non-owners (`!canAccessPatientsDirectory(doctor)`) back to `"overview"`.
   - **Dependencies:** Depends on Phase 3 (`lib/api.ts`).
   - **Acceptance Criteria:** `?tab=patients&patient=<uuid>` survives page reload and Back/Forward; staff roles never see or mount `PatientsTab`; `test_inventory_phase3.mjs` and `test_settings_tab.mjs` stay green.
   - **Required Tests:** Tested in `scripts/test_patients_directory.mjs`.

2. **Build `PatientsTab.tsx`, `PatientsTable.tsx` & `NewPatientModal.tsx`**
   - **Objective & Scope:** Implement the Admin Patients Directory screen with stats, search/filters, fixed-width table, and patient creation modal.
   - **Files:** `components/dashboard/patients/PatientsTab.tsx`, `components/dashboard/patients/PatientsTable.tsx`, `components/dashboard/patients/NewPatientModal.tsx`, `scripts/test_patients_directory.mjs`, `scripts/test_subdomain_config_ssot.mjs`, `package.json`
   - **Responsibilities:**
     - `PatientsTab.tsx` (~250–350 lines): KPI summary cards (`Total Patients`, `Visits Today`, `Active Drafts`) reusing `Card`, debounced search input (`PT-XXXX`, Name, Phone), filter pills (`All`, `Open Drafts`, `Inactive`), pagination, `+ New Patient` button, and conditional rendering of `PatientChartView` placeholder/slot when `selectedPatientId` is set (fully wired in Phase 5).
     - `PatientsTable.tsx` (~200 lines): `overflow-x-hidden` container + `table-fixed w-full` table with columns `Patient ID (11%)`, `Patient Name & Alerts (28%)`, `Phone (16%)`, `Age / Gender (12%)`, `Last Visit (15%)`, `Actions (18%)`, reusing `Badge` / `StatusBadge`.
     - `NewPatientModal.tsx` (~250 lines): wraps `Modal`, collects demographics + `allergies_status` + allergy/chronic tags + notes, checks soft duplicates on phone/name blur or typing, submits `createPatient`, and optionally opens the new patient chart.
     - Register all 3 files in `scripts/test_subdomain_config_ssot.mjs` and wire `scripts/test_patients_directory.mjs` into `package.json`.
   - **Dependencies:** Depends on Task 1.
   - **Acceptance Criteria:** Fixed-width table with zero horizontal overflow; all components modular (`<= 350` lines); passes SSOT & lint/typecheck.
   - **Required Tests:** `scripts/test_patients_directory.mjs` and `npm run test:subdomains`.

---

## Phase 5: `PatientChartView` (5 Sub-Tabs) & Reusable Read-Only `PatientPastVisitsDrawer`

### Files
- `components/dashboard/patients/PatientChartView.tsx` (new)
- `components/dashboard/patients/PatientTimelineSubTab.tsx` (new)
- `components/dashboard/patients/PatientVitalsSubTab.tsx` (new)
- `components/dashboard/patients/PatientPrescriptionsSubTab.tsx` (new)
- `components/dashboard/patients/PatientAttachmentsSubTab.tsx` (new)
- `components/dashboard/patients/PatientProfileSubTab.tsx` (new)
- `components/dashboard/patients/PatientPastVisitsDrawer.tsx` (new)
- `components/dashboard/patients/PatientsTab.tsx` (modify — mount `PatientChartView` when `selectedPatientId` is active)
- `scripts/test_patient_chart_and_drawer.mjs` (new)
- `scripts/test_subdomain_config_ssot.mjs` (modify — register all 7 new files in SSOT arrays)
- `package.json` (modify — wire `test_patient_chart_and_drawer.mjs` into `test:emr`)

### Edge Cases
- Allergy safety banner in both `PatientChartView` and `PatientPastVisitsDrawer` is NEVER silent:
  - `RECORDED` → prominent `rose-*` banner listing all allergies.
  - `UNASSESSED` → prominent `amber-*` banner ("Allergies Not Assessed").
  - `NKDA` → neutral `brand-*`/`hospital-*` badge ("No Known Drug Allergies (NKDA)").
- Vitals history trends: handle sparse/partial vitals rows gracefully (e.g., weight recorded without BP or vice versa), convert `temperature_c` to `°F` or `°C` based on clinic default `vitals_temp_unit` with user toggle, and render lightweight accessible inline SVG sparklines only when `>= 2` data points exist.
- Deactivation flow in `PatientChartView`: uses a confirmation modal, surfaces backend `400` errors (e.g., active `BOOKED` appointments or `DRAFT` visits) clearly via `StatusBanner`, and updates UI state cleanly on success.
- `PatientPastVisitsDrawer` contract for `VisitWorkspace` (Track A/C):
  - Props: `{ patientId: string; isOpen: boolean; onClose?: () => void; mode?: "sidebar" | "drawer"; onSelectAttachment?: (attachment: TimelineAttachment) => void }`.
  - Strictly read-only (no edit, deactivate, amend, or void controls).
  - Fetches `getPatient(patientId)` and `getPatientTimeline(patientId)` in parallel with loading skeleton, error retry state, and stale-request guard when `patientId` changes.
- `PatientAttachmentsSubTab` accepts optional `onPreviewAttachment?: (attachment: TimelineAttachment) => void` so Track C/D's private lightbox/download endpoint plugs in without refactoring.
- All components kept modular (`<= 350` lines each), zero raw `#hex` or off-theme Tailwind palettes, zero PHI in `logger.*`.

### Planned Test Cases & Methods
- `unit` / `mock`: `PatientChartView` renders sticky top banner (with `PT-XXXX`, all 3 allergy banner states `RECORDED`/`UNASSESSED`/`NKDA`, chronic condition pills) and all 5 sub-tabs (`Timeline`, `Vitals History`, `Prescriptions`, `Lab Reports & Files`, `Profile & Health Info`).
- `unit` / `mock`: `PatientTimelineSubTab` renders encounters, amendment badges/accordion, and Admin *"Show voided"* toggle.
- `unit` / `mock`: `PatientVitalsSubTab` renders trend table, `°F`/`°C` toggle, BMI, and `amber-*`/`rose-*` out-of-range highlights.
- `unit` / `mock`: `PatientPastVisitsDrawer` renders in both `"sidebar"` and `"drawer"` modes, displays sticky allergy/background banner + collapsible past visits, and contains zero mutation controls (strictly read-only).
- `unit`: Full repo verification (`npm test`, `npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`).

### Tasks

1. **Build the 5 Modular Chart Sub-Tab Components**
   - **Objective & Scope:** Implement each of the 5 `PatientChartView` sub-tabs as focused, reusable, theme-compliant components.
   - **Files:** `components/dashboard/patients/PatientTimelineSubTab.tsx`, `components/dashboard/patients/PatientVitalsSubTab.tsx`, `components/dashboard/patients/PatientPrescriptionsSubTab.tsx`, `components/dashboard/patients/PatientAttachmentsSubTab.tsx`, `components/dashboard/patients/PatientProfileSubTab.tsx`
   - **Responsibilities:**
     - `PatientTimelineSubTab`: chronological encounter cards (visit date, type badge `APPOINTMENT`/`WALK_IN`, status badge, attending doctor, chief complaint, diagnosis, advice, vitals strip, Rx count, attachment count), Admin *"Show voided"* toggle, and expandable immutable amendment history accordion (`emr_encounter_amendments`).
     - `PatientVitalsSubTab`: `°F`/`°C` unit toggle, mini SVG trend sparklines (BP systolic/diastolic, Weight/BMI, Temp) when `>= 2` points exist, and full chronological vitals table with semantic abnormal highlights via `evaluateVitalsAlerts`.
     - `PatientPrescriptionsSubTab`: chronological list of encounter prescriptions showing doctor name/qualification/reg no., general instructions, and structured medicine table (medicine, dosage, frequency, meal timing, duration, notes).
     - `PatientAttachmentsSubTab`: flat/grouped list of lab reports & scans across encounters with category badges, file size, uploader role, date, and optional `onPreviewAttachment` action hook.
     - `PatientProfileSubTab`: Admin form to edit demographics, `allergies_status` + allergy tags, `chronic_conditions` tags, and `medical_history_notes`, calling `updatePatient` with inline save feedback via `StatusBanner`.
   - **Dependencies:** Depends on Phase 3 (`lib/api.ts`, `patientUtils.ts`). Can be implemented in parallel with each other.
   - **Acceptance Criteria:** Each file `<= 350` lines, semantic theme tokens only, clean empty states.
   - **Required Tests:** Covered in `scripts/test_patient_chart_and_drawer.mjs`.

2. **Build `PatientChartView.tsx` & Wire into `PatientsTab.tsx`**
   - **Objective & Scope:** Assemble the top patient banner, 5-tab navigation, deactivation modal, and data orchestration for `?tab=patients&patient=<id>`.
   - **Files:** `components/dashboard/patients/PatientChartView.tsx`, `components/dashboard/patients/PatientsTab.tsx`
   - **Responsibilities:**
     - Fetch `getPatient(patientId)` and `getPatientTimeline(patientId, { include_voided })` with loading/error states and back-to-directory button.
     - Top banner: Back button, full name, `PT-XXXX` badge, age/gender, phone, blood group, always-visible allergy & chronic condition safety banner, and Admin Deactivate button (with confirmation `Modal` + error display).
     - Tab bar switching between the 5 sub-tabs without losing fetched data; refreshes cleanly after profile edit or `include_voided` toggle.
     - Replace placeholder in `PatientsTab.tsx` with `<PatientChartView />`.
   - **Dependencies:** Depends on Task 1 and Phase 4.
   - **Acceptance Criteria:** Refreshing `?tab=patients&patient=<id>` loads directly into the chart; Back button returns to directory; Deactivate updates state cleanly.
   - **Required Tests:** Covered in `scripts/test_patient_chart_and_drawer.mjs`.

3. **Build Reusable Read-Only `PatientPastVisitsDrawer.tsx` & Complete Verification Suite**
   - **Objective & Scope:** Deliver the read-only patient context sidebar/drawer for `VisitWorkspace`, register all new files in SSOT checks, and add frontend tests.
   - **Files:** `components/dashboard/patients/PatientPastVisitsDrawer.tsx`, `scripts/test_patient_chart_and_drawer.mjs`, `scripts/test_subdomain_config_ssot.mjs`, `package.json`
   - **Responsibilities:**
     - `PatientPastVisitsDrawer.tsx`: accepts `{ patientId, isOpen, onClose, mode = "drawer", onSelectAttachment }`; fetches `getPatient` + `getPatientTimeline` in parallel; displays sticky allergy banner + blood group + chronic conditions + medical history notes + collapsible chronological past visits (vitals, diagnosis, clinical findings, prescriptions, attachments); zero edit/mutate buttons.
     - Register all 7 new files from Phase 5 in `scripts/test_subdomain_config_ssot.mjs` (`SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`).
     - Wire `scripts/test_patient_chart_and_drawer.mjs` into `package.json` (`test:emr`).
   - **Dependencies:** Depends on Task 1 & Task 2.
   - **Acceptance Criteria:** Strictly read-only, responsive (`sidebar` & `drawer` modes), passes full backend + frontend verification suite (`pytest`, `npm test`, `tsc --noEmit`, `npm run lint`, `npm run build`).
   - **Required Tests:** `scripts/test_patient_chart_and_drawer.mjs` + full repo verification suite.
