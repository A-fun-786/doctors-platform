# Execution Plan: EMR Track D — Clinical Visit Workspace, Vitals, Walk-ins & eRx Builder

**PRD Reference:** `docs/emr/EMR_PRD.md` (§2, §3, §4.2–4.4, §5, §6.3–6.6, §7)  
**Foundation Reference:** `docs/emr/COMPONENT_1_EMR_FOUNDATION.md` (Migration `034`, `backend/app/core/emr_access.py`, `backend/app/models/emr.py`)

## Architectural Overview & Contracts

- **Dedicated Track D Modules (Zero Conflict with Tracks A/B/C/E):**
  - Backend: `emr_encounters` and `emr_prescriptions` schemas, services, and route modules mounted under `/api/v1/emr` with `Depends(require_tenant_scope)`.
  - Frontend: `lib/emrEncountersApi.ts`, `lib/emrVitalsUtils.ts`, and modular components under `components/dashboard/emr/` (`<= 450` lines each), using only semantic `brand-*`, `hospital-*`, `amber-*`, and `rose-*` tokens.
- **Cross-Track Mount Slots on `VisitWorkspace`:**
  - `renderPastVisitsSlot` (Track B: read-only Past Visits sidebar/drawer for Owner & assigned Staff Doctor).
  - `renderAttachmentsSlot` (Track C: private lab/scan uploader + inline viewer).
  - `renderPrintControlsSlot` (Track E: A4/A5 & Pre-printed Letterhead Rx PDF controls).
  - Each slot has a clean, non-blocking default fallback so Track D works standalone and integrates with Tracks B/C/E without refactoring.
- **URL Routing Contract:**
  - `app/dashboard/page.tsx` maps `tab=calendar` -> `"appointment"` in `parseDashboardTab` while preserving `"appointment"` as the canonical `DashboardTabId`.
  - `CalendarTab` syncs the active visit ID via `useUrlTabState({ paramName: "visit", ... })` so `?tab=calendar&visit=<id>` and `?tab=appointment&visit=<id>` restore `VisitWorkspace` on reload and browser Back/Forward.
- **PHI-Free Audit vs. Immutable Amendment Snapshots:**
  - Every sensitive EMR mutation (`EMR_VIEWED`, `EMR_LOCKED`, `EMR_AMENDED`, `EMR_VOIDED`) writes **PHI-free** metadata (UUIDs, actor role, changed field names only) via `record_audit_event(...)`.
  - Full clinical `before_snapshot` / `after_snapshot` JSON diffs live exclusively in `emr_encounter_amendments` (Clinic Owner only).

---

## Phase 1: Backend Encounter, Vitals & Lifecycle APIs

### Files
- `backend/app/schemas/emr_encounters.py` (new)
- `backend/app/services/emr_encounters_service.py` (new)
- `backend/app/api/routes/emr_encounters.py` (new)
- `backend/app/api/router.py` (modify — register `emr_encounters.router`)
- `backend/tests/test_emr_encounters.py` (new)
- `backend/tests/test_emr_permissions.py` (new)

### Edge Cases
- **Clinic-timezone midnight boundary:** "Today's visit" uses `get_clinic_today(tenant)` (default `Asia/Kolkata`), never server UTC; a Staff Doctor or Triage user cannot edit a yesterday `DRAFT` encounter.
- **Role-filtered response projection:** Receptionist/Nurse (`TRIAGE`) receives demographics, allergy alerts (`allergies_status`, `allergies`, `blood_group`), vitals, attachment summaries, and `can_print_rx`, but **never** clinical notes (`chief_complaint`, `clinical_findings`, `diagnosis`, `advice`, `follow_up_date`), prescription items, or `amendments`. Lab Tech (`LAB_TECH`) receives patient code/name + attachment summaries only (**no** vitals, notes, prescription, or amendments). Pharmacist/Other (`NONE`) gets `403`.
- **Optimistic locking (`409 Conflict`):** `PATCH /notes` and `POST /amend` require `version`; stale `version` returns `409` without mutating DB state.
- **Idempotent appointment encounter creation:** `POST /encounters` with `appointment_id` returns the existing encounter if one already exists (handling concurrent `IntegrityError` on `uq_emr_encounters_appointment_id` cleanly) instead of failing with `500`. If `appointment.patient_id` is `NULL`, caller may pass `patient_id` (validated against `tenant_id` & `is_active`) to link the appointment atomically; otherwise reject with `400`.
- **Appointment vitals seeding:** When creating a new encounter from an appointment that has parseable numeric `patient_weight` / `patient_height` and no `EmrVitals` row yet, expose parsed seed hints (or initialize only valid numeric values) without failing on free-text strings like `"70 kg"`.
- **Locking side effects:** `POST /lock` transitions `DRAFT -> LOCKED`, records `locked_at` and `locked_by_id`, transitions linked `BOOKED` appointment to `COMPLETED` in the same transaction, and rejects locking an already `LOCKED`/`AMENDED`/`VOIDED` encounter with `400`/`409`.
- **Admin Amend/Void invariants:** Blank/whitespace-only `amendment_reason` or `void_reason` is rejected (`422`). Amending a `DRAFT` or `VOIDED` encounter is rejected (`400`). Voiding an already `VOIDED` encounter is rejected (`400`).
- **Tenant isolation:** Cross-tenant `encounter_id`, `patient_id`, `appointment_id`, or `attending_staff_id` returns `404` (never leaks existence).
- **Non-doctor attending staff on walk-in:** Rejects non-doctor or inactive `attending_staff_id` with `400`.

### Planned Test Cases & Methods
- `integration`: `POST /api/v1/emr/encounters` creates idempotent `APPOINTMENT` draft, links `patient_id` when appointment is unlinked, and creates `WALK_IN` draft for Owner (`attending_staff_id=None`) or active Staff Doctor.
- `integration`: `GET /api/v1/emr/walk-ins?date=YYYY-MM-DD` returns all clinic walk-ins for Owner/Triage/Lab Tech, filters to `attending_staff_id == current_staff.id` for Staff Doctor, excludes `VOIDED` by default, and returns `403` for Pharmacist/Other.
- `integration`: `PUT /api/v1/emr/encounters/{id}/vitals` computes BMI (`weight_kg / (height_m^2)`), converts °F input to canonical `temperature_c`, returns abnormal flags (`fever`, `bp_high`, `bp_low`, `low_spo2`, `pulse_abnormal`), and enforces Triage/Doctor/Owner draft-only RBAC.
- `integration`: `PATCH /api/v1/emr/encounters/{id}/notes` enforces `version` optimistic lock (`409` on stale version), increments `version`, blocks Triage/Lab Tech (`403`), and blocks Staff Doctor after Lock (`403`/`409`) or on another doctor's draft (`403`).
- `integration`: `POST /api/v1/emr/encounters/{id}/lock` locks encounter, marks linked `BOOKED` appointment `COMPLETED`, and writes PHI-free `EMR_LOCKED` audit event.
- `integration`: `POST /api/v1/emr/encounters/{id}/amend` and `/void` (Owner only, `403` for Staff Doctor/Triage/Lab Tech) write immutable `emr_encounter_amendments` before/after snapshots and PHI-free `audit_events` (asserting no clinical text appears in `audit_events.metadata_json`).
- `integration`: Full 5-role permission matrix & cross-tenant isolation tests in `test_emr_permissions.py` covering `GET /encounters/{id}` field redaction and clinic-timezone midnight boundary.
- `unit`: Pure vitals BMI & abnormal-flag helper tests (edge values: `37.9°C` vs `38.0°C`, `139/89` vs `140/90`, `89/60`, `SpO2 94` vs `95`, `pulse 49/111`).

### Tasks
1. **Define Encounter, Vitals, Walk-in & Amendment Schemas**
   - **Objective:** Create Pydantic v2 request/response schemas with strict role-safe projection shapes and input validation.
   - **Files:** `backend/app/schemas/emr_encounters.py`
   - **Changes:** Define `EncounterCreateRequest` (`visit_type`, `appointment_id`, `patient_id`, `attending_staff_id`, `visit_date`), `VitalsUpsertRequest` (supports `temperature_c` or `temperature` + `temperature_unit: Literal["C", "F"]`, physiological bounds), `VitalsAbnormalFlags`, `VitalsResponse` (includes `bmi` and `abnormal_flags`), `EncounterNotesUpdateRequest` (requires `version >= 1`), `EncounterAmendRequest` (requires non-blank `amendment_reason`, `version`, optional clinical/vitals/Rx fields), `EncounterVoidRequest` (requires non-blank `void_reason`), `EncounterAmendmentResponse`, `EncounterPatientContextResponse`, `EncounterDetailResponse` (nullable clinical fields for redacted roles + `actor_permissions` flags like `can_edit_vitals`, `can_edit_clinical`, `can_upload_attachments`, `can_lock`, `can_amend`, `can_void`, `can_print_rx`), and `WalkInListItemResponse` / `WalkInListResponse`.
   - **Dependencies:** Independent (first task in Phase 1).
   - **Acceptance Criteria:** Blank reasons fail `422`; physiological out-of-range values fail `422`; schema supports both full clinical and role-redacted serialization.
   - **Required Tests:** Validated via `test_emr_encounters.py`.

2. **Implement Encounter, Vitals & Lifecycle Service**
   - **Objective:** Implement transactional business logic, BMI/abnormal calculations, optimistic locking, appointment completion on lock, immutable amendments, and PHI-free audit logging.
   - **Files:** `backend/app/services/emr_encounters_service.py`
   - **Changes:** Implement `compute_bmi`, `compute_vitals_abnormal_flags`, `list_walk_ins`, `create_or_get_encounter`, `get_encounter_for_actor` (eager-loading `patient`, `vitals`, `prescription.items`, `attachments`, `amendments`, `attending_staff` and projecting fields strictly by `EmrActorRole`), `upsert_vitals`, `update_notes` (atomic version check -> `409`), `lock_encounter` (marks linked `BOOKED` appointment `COMPLETED`), `amend_encounter` (snapshots before/after into `EmrEncounterAmendment`, increments `version`), and `void_encounter` (snapshots into `EmrEncounterAmendment`). Always call `set_db_tenant_context(db, tenant_id)` after commits and `record_audit_event(...)` with UUIDs/changed field names only.
   - **Dependencies:** Depends on Task 1; uses `backend/app/core/emr_access.py`, `backend/app/services/audit_service.py`, `backend/app/models/emr.py`.
   - **Acceptance Criteria:** Zero PHI in `audit_events`; `409` on stale `version`; `LOCKED` encounter marks linked appointment `COMPLETED`; cross-tenant lookups return `404`.
   - **Required Tests:** Unit + integration tests in `test_emr_encounters.py` and `test_emr_permissions.py`.

3. **Expose EMR Encounter Routes & Register Router**
   - **Objective:** Wire FastAPI endpoints under `/api/v1/emr` with canonical RBAC dependencies and rate limiting.
   - **Files:** `backend/app/api/routes/emr_encounters.py`, `backend/app/api/router.py`
   - **Changes:** Add routes: `GET /emr/walk-ins`, `POST /emr/encounters`, `GET /emr/encounters/{encounter_id}`, `PUT /emr/encounters/{encounter_id}/vitals`, `PATCH /emr/encounters/{encounter_id}/notes`, `POST /emr/encounters/{encounter_id}/lock`, `POST /emr/encounters/{encounter_id}/amend`, `POST /emr/encounters/{encounter_id}/void`. Guard with `require_emr_attachment_uploader` / `require_emr_triage_or_doctor` / `require_emr_doctor` / `require_emr_owner` plus service-level policy checks from `emr_access.py`. Register `emr_encounters.router` in `backend/app/api/router.py` with `dependencies=[Depends(require_tenant_scope)]`.
   - **Dependencies:** Depends on Task 2.
   - **Acceptance Criteria:** All 8 endpoints reachable under `/api/v1/emr/*`, enforce tenant scope, and return `403` for unauthorized roles.
   - **Required Tests:** `backend/tests/test_emr_encounters.py` and `backend/tests/test_emr_permissions.py`.

---

## Phase 2: Backend Prescription, Repeat Last Rx & Medicine Autocomplete APIs

### Files
- `backend/app/schemas/emr_prescriptions.py` (new)
- `backend/app/services/emr_prescriptions_service.py` (new)
- `backend/app/api/routes/emr_prescriptions.py` (new)
- `backend/app/api/router.py` (modify — register `emr_prescriptions.router`)
- `backend/tests/test_emr_prescriptions.py` (new)

### Edge Cases
- **Doctor credential snapshotting:** `PUT /prescription` snapshots `prescribed_by_id`, `prescribed_by_name`, `prescribed_by_qualification`, and `prescribed_by_registration_no` from the attending `StaffMember` (or clinic owner `Doctor` if `attending_staff_id is None`) so later profile edits don't rewrite historical prescriptions.
- **Cross-tenant `inventory_item_id` spoofing:** Any supplied `inventory_item_id` must exist in `InventoryItem` for `tenant_id == encounter.tenant_id`; otherwise reject with `400`.
- **Custom medicines:** `inventory_item_id = None` with arbitrary non-blank `medicine_name` is always accepted.
- **Autocomplete ranking & deduplication:** Clinic active `InventoryItem` rows matching `q` (across `name`, `generic_name`, `brand`, `composition`, `strength`) appear first; `InventoryCatalogueItem` rows matching `q` (across `search_text`, `name`, `generic_name`, `composition`) fill remaining slots, excluding catalogue items already linked by a returned clinic `InventoryItem.catalogue_item_id`. Empty/whitespace `q` returns an empty list (or top clinic items if `q` length >= 1; require `min_length=1` after strip, returning `[]` for blank).
- **Repeat Last Rx immutability & RBAC:** `GET /emr/patients/{patient_id}/last-prescription` only reads the patient's most recent `LOCKED` or `AMENDED` encounter (ordered by `visit_date DESC, locked_at DESC`, excluding `VOIDED` and `DRAFT`), never mutates prior prescriptions, and enforces `can_read_patient_timeline(...)` (Owner always; Staff Doctor only during active assigned visit today; Triage/Lab Tech/Pharmacist -> `403`). Returns `{ encounter_id: null, items: [] }` (or `200` with `has_previous: false`) cleanly when no prior Rx exists.
- **Empty items list:** Saving an empty `items: []` clears items on the draft prescription cleanly without error.

### Planned Test Cases & Methods
- `integration`: `PUT /api/v1/emr/encounters/{id}/prescription` creates/replaces structured items with `sort_order`, snapshots doctor `qualification` and `registration_number`, accepts custom medicines (`inventory_item_id=None`), and rejects foreign-tenant `inventory_item_id` (`400`).
- `integration`: `PUT /prescription` rejects Triage/Lab Tech/Pharmacist (`403`), rejects Staff Doctor on another doctor's draft or after Lock (`403`).
- `integration`: `GET /api/v1/emr/patients/{patient_id}/last-prescription` returns most recent `LOCKED`/`AMENDED` prescription items (ignoring `DRAFT` and `VOIDED`), allows Owner & assigned Staff Doctor today, blocks unassigned Staff Doctor and Triage (`403`), and confirms copying into a new draft leaves history untouched.
- `integration`: `GET /api/v1/emr/medicines/autocomplete?q=para` returns clinic `InventoryItem` matches before global `InventoryCatalogueItem` matches, deduplicates linked catalogue items, matches synonyms/generic names, excludes inactive or other-tenant `InventoryItem` rows, and blocks non-doctors (`403`).

### Tasks
1. **Define Prescription & Medicine Autocomplete Schemas**
   - **Objective:** Create Pydantic schemas for prescription upserts, repeat-last-Rx responses, and medicine autocomplete items.
   - **Files:** `backend/app/schemas/emr_prescriptions.py`
   - **Changes:** Define `PrescriptionItemInput` (`inventory_item_id`, `medicine_name`, `dosage`, `frequency`, `meal_timing`, `duration`, `notes`, `sort_order`), `PrescriptionUpsertRequest` (`general_instructions`, `items`), `PrescriptionItemResponse`, `PrescriptionResponse`, `LastPrescriptionResponse` (`has_previous`, `source_encounter_id`, `visit_date`, `general_instructions`, `items`), and `MedicineAutocompleteItem` / `MedicineAutocompleteResponse`.
   - **Dependencies:** Independent of Phase 1 routes, depends on existing models in `backend/app/models/emr.py`.
   - **Acceptance Criteria:** Non-blank `medicine_name` enforced; `sort_order >= 0` enforced; `meal_timing` validated against allowed values (`Before Food`, `After Food`, `Anytime`, or `None`).
   - **Required Tests:** Validated via `test_emr_prescriptions.py`.

2. **Implement Prescription, Repeat Last Rx & Autocomplete Service**
   - **Objective:** Implement transactional prescription persistence, prior-Rx lookup, and prioritized Inventory -> Catalogue search.
   - **Files:** `backend/app/services/emr_prescriptions_service.py`
   - **Changes:** Implement `upsert_prescription` (checks `can_edit_encounter_clinical`, validates `inventory_item_id` tenant ownership, snapshots prescriber credentials, replaces items preserving `sort_order`, updates encounter `updated_at`), `get_last_prescription_for_patient` (checks `can_read_patient_timeline`, queries latest `LOCKED`/`AMENDED` encounter with a prescription), and `autocomplete_medicines` (case-insensitive search on tenant's active `InventoryItem` first, then `InventoryCatalogueItem` fallback with `catalogue_item_id` deduplication, bounded by `limit`, default 15, max 30).
   - **Dependencies:** Depends on Task 1.
   - **Acceptance Criteria:** Clinic items always precede catalogue items; no cross-tenant leakage; Repeat Last Rx is strictly read-only.
   - **Required Tests:** `backend/tests/test_emr_prescriptions.py`.

3. **Expose Prescription & Autocomplete Routes & Register Router**
   - **Objective:** Mount the 3 eRx endpoints under `/api/v1/emr` with `require_emr_doctor` guards.
   - **Files:** `backend/app/api/routes/emr_prescriptions.py`, `backend/app/api/router.py`
   - **Changes:** Add `PUT /emr/encounters/{encounter_id}/prescription`, `GET /emr/patients/{patient_id}/last-prescription`, and `GET /emr/medicines/autocomplete`. Register `emr_prescriptions.router` in `backend/app/api/router.py` with `dependencies=[Depends(require_tenant_scope)]`.
   - **Dependencies:** Depends on Task 2.
   - **Acceptance Criteria:** All 3 endpoints return expected payloads and enforce 5-role RBAC.
   - **Required Tests:** `backend/tests/test_emr_prescriptions.py`.

---

## Phase 3: Appointment ↔ EMR Lifecycle Sync & Calendar Enrichment

### Files
- `backend/app/services/appointment_service.py` (modify)
- `backend/app/api/routes/appointment.py` (modify — pass actor/request context for audit event on auto-void)
- `backend/app/schemas/appointment.py` (modify — optional `emr_encounter_id`, `emr_encounter_status`)
- `backend/app/schemas/calendar.py` (modify — optional `emr_encounter_id`, `emr_encounter_status`)
- `backend/app/services/calendar_service.py` (modify — batch-load linked encounters in O(1) queries)
- `backend/tests/test_emr_appointment_sync.py` (new)

### Edge Cases
- **Cancel with empty Draft:** If a `BOOKED` appointment has a linked `DRAFT` encounter with **no** clinical notes (all 5 note fields null/blank) and **no** prescription items (vitals/attachments alone do not block cancellation per §3), cancelling the appointment auto-transitions the draft to `VOIDED` (`void_reason="Appointment cancelled"`), records an `EmrEncounterAmendment(action="VOID")` or PHI-free `EMR_VOIDED` audit event, and succeeds with `200`.
- **Cancel with clinical Draft:** If the linked `DRAFT` encounter has any non-blank clinical note (`chief_complaint`, `clinical_findings`, `diagnosis`, `advice`, or `follow_up_date`) OR >= 1 `EmrPrescriptionItem`, `cancel_appointment` raises `409 Conflict` and leaves both appointment and draft untouched.
- **Reschedule / Reassign sync:** Updating `date` and/or `staff_id` via `reschedule_appointment` atomically syncs `visit_date = appointment.date` and `attending_staff_id = appointment.staff_id` on any linked `DRAFT` encounter in the same DB transaction. Non-`DRAFT` encounters are never mutated by reschedule (and `COMPLETED` appointments cannot be rescheduled anyway).
- **Calendar O(1) query budget:** `get_doctor_calendar()` fetches linked `EmrEncounter` rows for all returned appointments in a single `EmrEncounter.appointment_id.in_(appt_ids)` query (excluding `VOIDED` encounters so a re-started/cancelled state doesn't confuse the UI), preserving O(1) query count.
- **Backward compatibility:** Existing appointment & calendar tests with no EMR encounters continue passing unchanged (`emr_encounter_id: None`, `emr_encounter_status: None`).

### Planned Test Cases & Methods
- `integration`: Cancelling a `BOOKED` appointment with an empty `DRAFT` encounter (even with vitals recorded) succeeds (`200`), transitions draft to `VOIDED`, and logs PHI-free `EMR_VOIDED` audit event.
- `integration`: Cancelling a `BOOKED` appointment whose `DRAFT` encounter has `chief_complaint` or a prescription item fails with `409 Conflict` and preserves both appointment (`BOOKED`) and encounter (`DRAFT`).
- `integration`: Rescheduling a `BOOKED` appointment to a new `date` and/or new `staff_id` updates `emr_encounters.visit_date` and `emr_encounters.attending_staff_id` atomically.
- `integration`: `GET /api/v1/doctor/calendar` and `GET /api/v1/doctor/appointments/{id}` return `emr_encounter_id` and `emr_encounter_status` for appointments with non-voided encounters and `None` otherwise.

### Tasks
1. **Sync Appointment Cancel & Reschedule with Linked Draft Encounters**
   - **Objective:** Implement §3 Appointment ↔ EMR edge cases atomically inside `appointment_service.py`.
   - **Files:** `backend/app/services/appointment_service.py`, `backend/app/api/routes/appointment.py`
   - **Changes:** In `cancel_appointment`, query linked `EmrEncounter` (`appointment_id == appointment.id`, `status != "VOIDED"`). If `DRAFT` with clinical notes or `EmrPrescriptionItem` rows, raise `HTTPException(409, ...)`. If empty `DRAFT`, set `status = "VOIDED"`, `voided_at = now_utc`, `voided_by_id = actor_id`, `void_reason = "Appointment cancelled"`, and call `record_audit_event(..., action="EMR_VOIDED", ...)`. In `reschedule_appointment`, if a linked `DRAFT` encounter exists, sync `encounter.visit_date = appointment.date` and `encounter.attending_staff_id = appointment.staff_id` before `db.commit()`.
   - **Dependencies:** Depends on Phase 1 & Phase 2 models/services.
   - **Acceptance Criteria:** Both cancel rules and reschedule sync execute atomically in one transaction; existing `test_appointments.py` passes without regression.
   - **Required Tests:** `backend/tests/test_emr_appointment_sync.py`.

2. **Enrich Calendar & Appointment Responses with Encounter Metadata**
   - **Objective:** Expose `emr_encounter_id` and `emr_encounter_status` on `CalendarEvent` and `AppointmentResponse` without N+1 queries.
   - **Files:** `backend/app/schemas/calendar.py`, `backend/app/services/calendar_service.py`, `backend/app/schemas/appointment.py`, `backend/app/services/appointment_service.py`
   - **Changes:** Add optional `emr_encounter_id: Optional[str] = None` and `emr_encounter_status: Optional[str] = None` to `CalendarEvent` (and `Optional[uuid.UUID]` / `Optional[str]` to `AppointmentResponse`). In `calendar_service.get_doctor_calendar`, run one batched query for non-voided `EmrEncounter` rows matching the calendar's `appointment_ids` and attach to each event dict. In `appointment_service.get_appointment`, attach the linked non-voided encounter summary if present.
   - **Dependencies:** Parallelizable with Task 1 (merge in `appointment_service.py`).
   - **Acceptance Criteria:** Calendar query count remains O(1); `VOIDED` encounters are not surfaced as active on calendar events.
   - **Required Tests:** `backend/tests/test_emr_appointment_sync.py`.

---

## Phase 4: Frontend EMR Client, Vitals Utilities & `CalendarTab` Walk-in Queue

### Files
- `lib/emrEncountersApi.ts` (new)
- `lib/emrVitalsUtils.ts` (new)
- `lib/api.ts` (modify — add optional `emr_encounter_id`, `emr_encounter_status` to `CalendarEvent` & `AppointmentEntry`)
- `components/dashboard/emr/WalkInQueueStrip.tsx` (new)
- `components/dashboard/emr/StartWalkInModal.tsx` (new)
- `components/dashboard/calendar/views/CalendarHeader.tsx` (modify — optional `onStartWalkIn` button)
- `components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx` (modify — role-aware EMR action buttons + "Open & Lock Visit" prompt on Complete with `DRAFT`)
- `components/dashboard/CalendarTab.tsx` (modify — Walk-in Queue strip, `+ Walk-in Visit` modal, URL-backed `visit` param via `useUrlTabState`, dynamic `VisitWorkspace` mount)
- `app/dashboard/page.tsx` (modify — map `tab=calendar` alias to `"appointment"` in `parseDashboardTab`)
- `scripts/test_emr_calendar_walkins.mjs` (new)
- `package.json` (modify — wire new script into `test:emr`)

### Edge Cases
- **URL compatibility:** `?tab=calendar&visit=<id>` and `?tab=appointment&visit=<id>` both open `CalendarTab` and render `VisitWorkspace` for `<id>`, while `?tab=appointment` (without `visit`) preserves all existing calendar behavior and tests.
- **Role-aware Calendar actions:**
  - Owner & assigned Staff Doctor: `"Start Visit"` / `"Open Visit"`.
  - Receptionist / Nurse (`isEmrTriageRole`): `"Add Vitals / Reports"` (and `"Open Visit (Print Rx)"` when `emr_encounter_status` is `LOCKED`/`AMENDED` today).
  - Lab Technician (`isLabTechRole`): `"Upload Lab Report"` on today's visits.
  - Pharmacist / Other: all EMR buttons & Walk-in Queue strip hidden.
- **Complete button with existing Draft (§3):** In `AppointmentDetailsPanel`, if `canComplete` is true and `currentEvent.emr_encounter_status === "DRAFT"`, clicking "Mark Completed" shows a clear prompt/action to **"Open & Lock Visit"** (opening `VisitWorkspace`) so clinical notes aren't left hanging, with an explicit secondary option if they still want to navigate directly.
- **CalendarSidebar mounting invariant (`AGENTS.md`):** Keep `<CalendarSidebar>` mounted inside `<div className="hidden" aria-hidden="true">` in `CalendarTab.tsx` even when `WalkInQueueStrip` is added.
- **Decoupled patient lookup in `StartWalkInModal`:** Calls `GET /api/v1/patients/lookup` & `POST /api/v1/patients` (Track B endpoints) with graceful error/fallback handling if a patient is selected or created inline; never crashes if lookup returns empty.
- **Staff Doctor Walk-in visibility:** Staff Doctor sees their own assigned walk-ins in `WalkInQueueStrip` (filtered by backend) and can click `"Open Visit"` directly, but does NOT see the `"+ Walk-in Visit"` creation button (reserved for Owner & Triage).

### Planned Test Cases & Methods
- `unit` (`scripts/test_emr_calendar_walkins.mjs`): Tests `lib/emrVitalsUtils.ts` (BMI rounding, °F↔°C conversions, abnormal thresholds: fever, high/low BP, low SpO2, low/high pulse), `parseDashboardTab("calendar") === "appointment"`, role-aware EMR action label resolver for all 5 roles, and `lib/emrEncountersApi.ts` request builders (including no retry on `POST`/`PUT`/`PATCH`).
- `mock` (`scripts/test_emr_calendar_walkins.mjs`): Verifies `CalendarTab` preserves hidden `<CalendarSidebar>`, mounts `WalkInQueueStrip` for clinical/triage/lab roles, hides it for Pharmacist, and wires `?visit=<id>` URL state.

### Tasks
1. **Create `lib/emrVitalsUtils.ts` and `lib/emrEncountersApi.ts`**
   - **Objective:** Establish typed frontend API helpers and pure vitals calculation/flagging utilities.
   - **Files:** `lib/emrVitalsUtils.ts`, `lib/emrEncountersApi.ts`, `lib/api.ts`
   - **Changes:** In `lib/emrVitalsUtils.ts`, implement `calculateBmi(weightKg, heightCm)`, `fahrenheitToCelsius(f)`, `celsiusToFahrenheit(c)`, and `evaluateVitalsAbnormalFlags(vitals)` matching PRD §4.3 thresholds. In `lib/emrEncountersApi.ts`, implement typed functions calling `apiFetch` (`listWalkIns`, `createOrGetEncounter`, `getEncounter`, `upsertEncounterVitals`, `updateEncounterNotes`, `lockEncounter`, `amendEncounter`, `voidEncounter`, `upsertEncounterPrescription`, `getLastPatientPrescription`, `autocompleteMedicines`) plus `lookupPatientsForWalkIn` / `createPatientForWalkIn` helpers targeting `/api/v1/patients/lookup` and `/api/v1/patients`. Update `CalendarEvent` and `AppointmentEntry` interfaces in `lib/api.ts` with optional `emr_encounter_id?: string | null` and `emr_encounter_status?: string | null`.
   - **Dependencies:** Depends on Phase 1–3 API contracts.
   - **Acceptance Criteria:** Strict TypeScript types; uses `apiFetch` without altering `GET`-only retry rules; zero raw `#hex` or hardcoded domains.
   - **Required Tests:** `scripts/test_emr_calendar_walkins.mjs`.

2. **Build `WalkInQueueStrip.tsx` and `StartWalkInModal.tsx`**
   - **Objective:** Build the "Today's Walk-ins / Queue" strip and "+ Walk-in Visit" creation modal.
   - **Files:** `components/dashboard/emr/WalkInQueueStrip.tsx`, `components/dashboard/emr/StartWalkInModal.tsx`
   - **Changes:** `WalkInQueueStrip` renders today's walk-in encounters (patient name, `patient_code`, attending doctor, status badge, role-aware action button) using `Card` & `Badge` primitives and semantic `brand-*`/`hospital-*` tokens. `StartWalkInModal` uses `Modal`, supports searching existing patients by phone/name or quick-creating a patient, selecting an attending practitioner (or Clinic Owner), and calling `createOrGetEncounter({ visit_type: "WALK_IN", ... })` before opening `VisitWorkspace`.
   - **Dependencies:** Depends on Task 1.
   - **Acceptance Criteria:** Responsive layout; accessible `h-10` inputs (`pl-11 pr-3.5` when prefixed with icon); semantic tokens only.
   - **Required Tests:** `scripts/test_emr_calendar_walkins.mjs`.

3. **Integrate Walk-in Queue, EMR Entry Points & URL-Backed Visit Routing into `CalendarTab` & Dashboard**
   - **Objective:** Wire `+ Walk-in Visit`, `WalkInQueueStrip`, role-aware appointment EMR buttons, Complete-with-Draft prompt, and `?tab=calendar&visit=<id>` URL state.
   - **Files:** `app/dashboard/page.tsx`, `components/dashboard/CalendarTab.tsx`, `components/dashboard/calendar/views/CalendarHeader.tsx`, `components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx`
   - **Changes:** In `app/dashboard/page.tsx`, normalize `raw === "calendar"` to `"appointment"` in `parseDashboardTab`. In `CalendarTab.tsx`, add `useUrlTabState<string | null>({ paramName: "visit", defaultValue: null, ... })`, fetch `listWalkIns(selectedDate)` when actor has EMR access, render `WalkInQueueStrip` above the calendar grid, render `StartWalkInModal`, and when `activeVisitId` is non-null render dynamically-imported `VisitWorkspace` (Phase 5 stub/component). In `CalendarHeader.tsx`, render `"+ Walk-in Visit"` when `onStartWalkIn` is provided. In `AppointmentDetailsPanel.tsx`, add role-aware EMR action button (`onOpenVisit`) and guard "Mark Completed" when `emr_encounter_status === "DRAFT"` with an `"Open & Lock Visit"` prompt.
   - **Dependencies:** Depends on Task 2.
   - **Acceptance Criteria:** Reloading `?tab=calendar&visit=<id>` restores the visit; existing calendar tests (`npm run test:calendar:all`) remain 100% green.
   - **Required Tests:** `scripts/test_emr_calendar_walkins.mjs` wired into `npm run test:emr`.

---

## Phase 5: Frontend `VisitWorkspace`, Vitals, Clinical Notes & Cross-Track Mount Slots

### Files
- `components/dashboard/emr/AllergySafetyBanner.tsx` (new)
- `components/dashboard/emr/VitalsSection.tsx` (new)
- `components/dashboard/emr/ClinicalNotesSection.tsx` (new)
- `components/dashboard/emr/AmendVoidModals.tsx` (new)
- `components/dashboard/emr/VisitWorkspace.tsx` (new)
- `components/dashboard/CalendarTab.tsx` (modify — pass real `VisitWorkspace` via `next/dynamic`)
- `scripts/test_emr_visit_workspace.mjs` (new)
- `package.json` (modify — wire into `test:emr`)

### Edge Cases
- **Allergy banner never silent:** Explicitly renders `rose-*` danger bar with allergy chips when `allergies_status === "RECORDED"`, neutral/brand badge `"No Known Drug Allergies (NKDA)"` when `"NKDA"`, and `amber-*` warning `"Allergies Not Assessed"` when `"UNASSESSED"`.
- **Autosave resilience (`apiFetch` never retries writes):** Debounced autosave (e.g., 1.8s) tracks explicit status: `"Saved Xs ago"` | `"Saving..."` | `"Unsaved changes"` | `"Save failed — Retry"`. On network/5xx failure, preserves all in-memory form state and displays a clickable **Retry** button in the sticky footer.
- **Optimistic locking `409 Conflict` UX:** If `PATCH /notes` returns `409`, pauses autosave and opens a clear conflict banner/modal offering **"Reload Latest Visit"** (discarding stale local version) so concurrent edits are never silently overwritten.
- **Unsaved-changes guards:** Registers `window.addEventListener("beforeunload", ...)` when dirty (`hasUnsavedChanges`), and confirms before navigating back to Calendar via the "Back to Calendar" button.
- **Live Nurse/Lab → Doctor handoff:** Provides a **"Refresh Vitals & Files"** button in Section 1 and revalidates vitals + attachments on `window` `focus` event (without clobbering dirty clinical note inputs in local state!).
- **Strict role-gated DOM rendering:** Receptionist/Nurse (`TRIAGE`) never mounts `ClinicalNotesSection` or `PrescriptionBuilder`. Lab Tech (`LAB_TECH`) only sees patient header + Attachments mount slot (never `VitalsSection`, `ClinicalNotesSection`, or `PrescriptionBuilder`). Staff Doctor cannot edit after `LOCKED`.
- **Responsive Past Visits context pane:** Desktop (`>= lg`) shows sticky left sidebar; tablet/mobile (`< lg`) opens a slide-over drawer triggered by a "Past Visits" button in the top bar.

### Planned Test Cases & Methods
- `unit` / `mock` (`scripts/test_emr_visit_workspace.mjs`):
  - Verifies `AllergySafetyBanner` renders distinct states for `UNASSESSED`, `NKDA`, and `RECORDED` (with allergy list).
  - Verifies `VisitWorkspace` role-gating: hides `ClinicalNotesSection` and `PrescriptionBuilder` for Triage & Lab Tech; hides `VitalsSection` for Lab Tech; disables editing for Staff Doctor when `status === "LOCKED"`; shows Admin Amend/Void controls only for Owner on `LOCKED`/`AMENDED`.
  - Verifies autosave failure transitions to `"Save failed — Retry"` without losing draft note text, `409` triggers conflict reload prompt, and `beforeunload` guard is active when dirty.
  - Verifies live refresh merges fresh `vitals`/`attachments` without overwriting dirty clinical notes.
  - Verifies clean mount slots (`renderPastVisitsSlot`, `renderAttachmentsSlot`, `renderPrintControlsSlot`) receive expected typed context props.

### Tasks
1. **Build `AllergySafetyBanner.tsx` and `VitalsSection.tsx`**
   - **Objective:** Implement the sticky patient safety header and interactive vitals form with °F/°C toggle, auto-BMI, and abnormal reading cues.
   - **Files:** `components/dashboard/emr/AllergySafetyBanner.tsx`, `components/dashboard/emr/VitalsSection.tsx`
   - **Changes:** `AllergySafetyBanner` displays patient name, `PT-XXXX` badge, age/gender, blood group, and explicit `UNASSESSED`/`NKDA`/`RECORDED` banner. `VitalsSection` renders BP (sys/dia), Pulse, Temp (with clinic-default °F/°C toggle converting seamlessly to `temperature_c` on save), SpO2, Weight (kg), Height (cm), Respiratory Rate, live BMI badge, and subtle `amber-*`/`rose-*` abnormal badges from `lib/emrVitalsUtils.ts`, plus a **"Refresh Vitals & Files"** action.
   - **Dependencies:** Depends on Phase 4 (`lib/emrVitalsUtils.ts`, `lib/emrEncountersApi.ts`).
   - **Acceptance Criteria:** Components < 300 lines each; semantic tokens only; read-only state cleanly disables inputs when `!canEditVitals`.
   - **Required Tests:** `scripts/test_emr_visit_workspace.mjs`.

2. **Build `ClinicalNotesSection.tsx` and `AmendVoidModals.tsx`**
   - **Objective:** Implement doctor visit notes form and Admin-only Amend/Void modals + amendment history viewer.
   - **Files:** `components/dashboard/emr/ClinicalNotesSection.tsx`, `components/dashboard/emr/AmendVoidModals.tsx`
   - **Changes:** `ClinicalNotesSection` renders Chief Complaint, Clinical Findings, Diagnosis, Advice, and Follow-up Date with clean disabled/read-only presentation after Lock. `AmendVoidModals` implements `AmendEncounterModal` (mandatory reason + editable clinical fields), `VoidEncounterModal` (mandatory reason + confirmation), and `AmendmentHistoryAccordion` (Admin-only immutable history display).
   - **Dependencies:** Depends on Phase 4 (`lib/emrEncountersApi.ts`).
   - **Acceptance Criteria:** Mandatory non-blank reason enforced in UI before submit; semantic `amber-*`/`rose-*` styling for Amend/Void warnings.
   - **Required Tests:** `scripts/test_emr_visit_workspace.mjs`.

3. **Build `VisitWorkspace.tsx` Orchestrator & Wire Dynamic Import in `CalendarTab.tsx`**
   - **Objective:** Assemble the responsive split-pane workspace with autosave resilience, `409` recovery, `beforeunload` guard, focus refresh, and Track B/C/E mount slots.
   - **Files:** `components/dashboard/emr/VisitWorkspace.tsx`, `components/dashboard/CalendarTab.tsx`
   - **Changes:** Implement `VisitWorkspace` (<= 450 lines) coordinating `getEncounter`, debounced `updateEncounterNotes` autosave with Retry & `409` modal, `lockEncounter`, `amendEncounter`, `voidEncounter`, window-focus vitals/attachments refresh, responsive Past Visits sidebar/drawer (`renderPastVisitsSlot`), Attachments slot (`renderAttachmentsSlot`), Print Controls slot (`renderPrintControlsSlot`), and a placeholder/slot for `PrescriptionBuilder` (wired in Phase 6). Dynamically import `VisitWorkspace` in `CalendarTab.tsx` via `next/dynamic`.
   - **Dependencies:** Depends on Tasks 1 & 2.
   - **Acceptance Criteria:** Preserves unsaved edits on autosave failure; `409` opens reload prompt; `beforeunload` triggers when dirty; zero PHI in `logger.*` calls (log encounter/patient UUIDs only).
   - **Required Tests:** `scripts/test_emr_visit_workspace.mjs` wired into `npm run test:emr`.

---

## Phase 6: Frontend `PrescriptionBuilder`, SSOT Registration & Full Verification

### Files
- `components/dashboard/emr/PrescriptionBuilder.tsx` (new)
- `components/dashboard/emr/VisitWorkspace.tsx` (modify — mount `PrescriptionBuilder`)
- `scripts/test_emr_prescription_builder.mjs` (new)
- `scripts/test_subdomain_config_ssot.mjs` (modify — register all new `components/dashboard/emr/*` files in `SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES`)
- `package.json` (modify — wire `test_emr_prescription_builder.mjs` into `test:emr`)

### Edge Cases
- **Autocomplete race conditions:** Rapid typing cancels/ignores stale `autocompleteMedicines` responses using a monotonic request sequence ref; selecting a suggestion populates `medicine_name`, `inventory_item_id` (when `source === "inventory"`), and pre-fills `dosage`/`strength` if empty.
- **Custom medicine entry:** Pressing Enter or blurring without picking a dropdown suggestion keeps the doctor's typed `medicine_name` with `inventory_item_id: null`.
- **Repeat Last Rx behavior:** Clicking **"Repeat Last Rx"** calls `getLastPatientPrescription(patientId)`, appends/loads copied items (clearing item IDs so they are fresh draft rows, never mutating prior prescriptions), marks prescription dirty, and shows a non-intrusive status message if no prior locked Rx exists.
- **Row ordering & deletion:** Moving rows up/down re-indexes `sort_order` (`0..n-1`) cleanly; deleting all rows and saving persists an empty prescription cleanly.
- **Locked / Read-only view:** When `!canEditClinical`, renders a clean read-only medicine table with no edit/add/delete/Repeat buttons.
- **SSOT & Palette Guard:** Zero raw `#hex`, zero `emerald-*`/`teal-*`/`cyan-*`/`sky-*`/`blue-*`/`indigo-*` utility classes, zero hardcoded brand strings across all new files.

### Planned Test Cases & Methods
- `unit` / `mock` (`scripts/test_emr_prescription_builder.mjs`):
  - Verifies autocomplete displays Clinic Inventory badge before Master Catalogue badge and allows custom free-text medicine names (`inventory_item_id: null`).
  - Verifies "Repeat Last Rx" copies prior locked items into draft rows with stripped IDs and calls `upsertEncounterPrescription` without mutating source history.
  - Verifies frequency quick-pick chips (`1-0-1`, `1-1-1`, `0-0-1`, `SOS`), meal timing toggles (`Before Food`, `After Food`, `Anytime`), row reorder (`sort_order` re-indexing), and row delete.
  - Verifies read-only rendering when encounter is `LOCKED`.
- `e2e` / full verification gate:
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`
  - `npm test` (including `npm run test:emr` and `npm run test:subdomains`)
  - `npx tsc --noEmit`
  - `npm run lint`
  - `npm run build`

### Tasks
1. **Build `PrescriptionBuilder.tsx` & Wire into `VisitWorkspace.tsx`**
   - **Objective:** Implement the structured eRx builder with Inventory/Catalogue autocomplete, Repeat Last Rx, quick-pick chips, and row management.
   - **Files:** `components/dashboard/emr/PrescriptionBuilder.tsx`, `components/dashboard/emr/VisitWorkspace.tsx`
   - **Changes:** Build `PrescriptionBuilder` (<= 450 lines) with debounced `autocompleteMedicines` dropdown (prioritizing Clinic Stock vs. Catalogue badges + custom entry), 1-click **"Repeat Last Rx"** button, per-row Dosage, Frequency quick-pick chips (`1-0-1`, `1-1-1`, `0-0-1`, `SOS`), Meal Timing (`Before Food`, `After Food`, `Anytime`), Duration, Notes, Move Up/Down & Delete controls, General Instructions textarea, and explicit Save / autosave integration with `VisitWorkspace`'s dirty/saving indicator.
   - **Dependencies:** Depends on Phase 5 (`VisitWorkspace.tsx`) and Phase 2 (`emr_prescriptions` API).
   - **Acceptance Criteria:** All structured Rx fields round-trip cleanly through `PUT /api/v1/emr/encounters/{id}/prescription`; custom medicines and Repeat Last Rx work smoothly; locked visits render read-only.
   - **Required Tests:** `scripts/test_emr_prescription_builder.mjs`.

2. **Register EMR Files in SSOT Guard & Run Full Verification Suite**
   - **Objective:** Enforce brand/palette SSOT on all new EMR UI files and verify the entire backend + frontend suite passes.
   - **Files:** `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_emr_prescription_builder.mjs`, `package.json`
   - **Changes:** Add all new `components/dashboard/emr/*.tsx` files to `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`. Wire `scripts/test_emr_prescription_builder.mjs` into `test:emr` in `package.json`. Run full verification suite (`pytest`, `npm test`, `tsc --noEmit`, `lint`, `build`).
   - **Dependencies:** Depends on Task 1.
   - **Acceptance Criteria:** All 5 verification commands exit `0` with zero errors or warnings introduced.
   - **Required Tests:** Full backend pytest suite + `npm test` + `tsc` + `lint` + `build`.
