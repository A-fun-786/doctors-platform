# Progress: EMR Track B — Patient Registry, Directory, Booking Lookup & Admin Chart

## Architecture Decisions
- Build directly on Component 1 EMR foundation (`034_emr_foundation.py`, `models/patient.py`, `models/emr.py`, `core/emr_access.py`, `api/deps.py`, `lib/api.ts` role helpers); no new DB migrations needed.
- Atomic `PT-XXXX` generation uses `patient_code_counters` (`SELECT ... FOR UPDATE` on Postgres; transaction-locked update/insert with bounded `IntegrityError` retry on SQLite).
- Strict §2 RBAC enforced server-side via `resolve_emr_actor_role`, `can_read_patient_profile`, `can_read_patient_timeline`, `has_active_assigned_visit` (`get_clinic_today`), and `model_fields_set` field-level `PATCH` allowlists; `TRIAGE` reads have `chronic_conditions=[]` and `medical_history_notes=None` redacted.
- `GET /api/v1/patients/{id}/timeline` uses SQLAlchemy `joinedload`/`selectinload` across `vitals`, `attending_staff`, `doctor`, `appointment`, `prescription.items`, `attachments`, and `amendments` (zero N+1); `include_voided` and `amendments` restricted to `OWNER`.
- `POST /api/v1/doctor/appointments` validates optional `patient_id` (same tenant, `is_active=True`); `POST /api/v1/public/tenants/{slug}/appointments` keeps `patient_id=None` with explicit V1 comment.
- All audit writes (`PATIENT_CREATED`, `PATIENT_UPDATED`, `PATIENT_DEACTIVATED`, `EMR_VIEWED`) go to `audit_events` with UUIDs, `actor_role`, and `changed_fields` names only (zero PHI).
- Frontend follows `AGENTS.md` SSOT: `next/dynamic` lazy `PatientsTab`, `useUrlTabState` for `?tab=patients&patient=<id>`, `table-fixed w-full overflow-x-hidden` directory table, semantic `brand-*`/`hospital-*`/`amber-*`/`rose-*` tokens, modular components `<= 350` lines, registered in `scripts/test_subdomain_config_ssot.mjs`.

## Key Codebase Contracts
- Backend RBAC deps: `require_tenant_scope`, `require_emr_owner`, `require_emr_triage_or_doctor` in `backend/app/api/deps.py`; pure predicates in `backend/app/core/emr_access.py`.
- Frontend RBAC helpers: `canAccessPatientsDirectory`, `canUseEmrTriage`, `canWriteEmrClinical`, `canUploadEmrAttachments` in `lib/api.ts`.
- URL tab/param state: `useUrlTabState` in `hooks/useUrlTabState.ts` (note: `parse` must map `"null"` / `""` / non-UUID to `null` for `popstate` safety).
- Dashboard booking callers: `SlotActionModal.tsx`, `AddAppointmentModal.tsx`, `useCalendarModals.ts`.
- Reusable UI primitives: `Card`, `Badge`, `StatusBadge`, `StatusBanner`, `Modal` in `components/ui/`.
- Reusable `PatientPastVisitsDrawer` contract for `VisitWorkspace`: `{ patientId, isOpen, onClose?, mode?: "sidebar" | "drawer", onSelectAttachment? }` (strictly read-only).

## Phase Outline
- Phase 1: Core `/api/v1/patients` backend (schemas, atomic `PT-XXXX`, lookup, RBAC, field-level PATCH, deactivate, PHI-free audit, `test_patients.py`).
- Phase 2: Eager-loaded `/timeline` API + dashboard booking `patient_id` linking + public booking `NULL` comment (`test_patient_timeline_and_booking_link.py`).
- Phase 3: Frontend `lib/api.ts` patient client, `patientUtils.ts`, reusable `PatientLookupField.tsx`, and dashboard booking prefill (`test_patients_booking_lookup.mjs`).
- Phase 4: Admin `PatientsTab` directory, `DashboardShell` nav item, `next/dynamic` lazy loading, `?tab=patients&patient=<id>` URL state (`test_patients_directory.mjs`).
- Phase 5: `PatientChartView` (5 sub-tabs) + reusable read-only `PatientPastVisitsDrawer` + SSOT registration & full verification (`test_patient_chart_and_drawer.mjs`).

## Files Changed
- `docs/features/plan-and-implement-emr-track-b-patie/00_execution_plan.md` (created)
- `docs/features/plan-and-implement-emr-track-b-patie/plan-and-implement-emr-track-b-patie_progress.md` (created)

## Status
- Planning complete; ready for Phase 1 implementation.

## Plan Critique & Acceptance Criteria

### Adversarial Critique
- **Phone normalization vs single `Patient.phone` column (`drift_risk: true`)**: `backend/app/models/patient.py` has only `phone: String(32)` with `ix_patients_tenant_phone` (no `phone_normalized` column), and `conftest.py` runs tests on SQLite `:memory:` which lacks Postgres `regexp_replace`.
- **Staff actor attribution & tenant resolution (`drift_risk: true`)**: `get_current_doctor` returns the owner `Doctor` instance for staff (`_is_staff=True`, `_staff_id=staff.id`, `_jwt_tenant_id`), without setting `_tenant_id`; passing `current_doctor.id` to `created_by_id` or `record_audit_event(..., actor_id=...)` would misattribute staff actions to the owner.
- **SQLite `StaticPool` concurrency test trap (`drift_risk: true`)**: `conftest.py` shares a single SQLite `:memory:` connection via `StaticPool`; multi-threaded tests sharing one `Session` or colliding on SQLite write locks can fail spuriously unless threads open isolated sessions with bounded retry.
- **FastAPI route shadowing**: Declaring `GET /patients/{patient_id}` before `GET /patients/lookup` in `backend/app/api/routes/patient.py` will cause UUID validation `422` on `/lookup`.
- **Dual `useUrlTabState` history & hydration race (`drift_risk: true`)**: `app/dashboard/page.tsx` hydrates from `useEffect` (initial render has `activeTab="overview"`), and `useUrlTabState` converts `history.state` values via `String(...)` (`"null"`). Naive cleanup `useEffect` or `pushPatientId(null)` during tab switches would either wipe `?tab=patients&patient=<id>` on load or push duplicate history entries.
- **`AddAppointmentModal` vs `SlotActionModal` field mismatch**: `AddAppointmentModal.tsx` currently accepts only `patientName`, `patientContact`, `date`, `startTime`, `endTime`, `reason` (unlike `SlotActionModal` which has gender/age/blood group/address), and `useCalendarModals.ts` runs `Number(data.patientAge)` which turns `""` into `0`.
- **Legacy palette files vs SSOT script**: `SlotActionModal.tsx`, `AddAppointmentModal.tsx`, `DashboardShell.tsx`, and `app/dashboard/page.tsx` contain pre-existing `blue-*`/`slate-*` classes; only new `components/dashboard/patients/*` files should be added to `SUBDOMAIN_PALETTE_STRICT_FILES`.
- **Patch P1 (Phone Storage & Lookup)**: Normalize `Patient.phone` consistently on write (or canonical digits with E.164 `+` stripped/handled uniformly) and implement `lookup_patients` using SQLite+Postgres-portable `LIKE`/digits matching without `regexp_replace`.
- **Patch P2 (Staff Actor & Tenant Resolution)**: In `patient_service.py`, resolve `tenant_id` via `getattr(current_doctor.tenant, "id", None) or getattr(current_doctor, "_jwt_tenant_id", None) or getattr(current_doctor._current_staff, "tenant_id", None)`, keep `Patient.doctor_id = current_doctor.id`, and pass `actor_type="staff", actor_id=current_doctor._staff_id` (and `created_by_id=current_doctor._staff_id`) when `_is_staff=True`, calling `set_db_tenant_context(db, tenant_id)` before `patients`/`patient_code_counters` writes.
- **Patch P3 (Route Ordering)**: Declare `GET /patients/lookup` before `GET /patients/{patient_id}` in `backend/app/api/routes/patient.py`.
- **Patch P4 (URL State Cleanup)**: Clear `patient` via `replacePatientId(null)` inside `onTabChange` (when leaving `"patients"`) and in the post-load non-owner guard, rather than an unguarded `useEffect` on `activeTab` initial state; `parsePatientParam` must map `null`, `""`, `"null"`, and invalid UUIDs to `null`.
- **Patch P5 (Modal Prefill & Age Guard)**: In `AddAppointmentModal`, wire `PatientLookupField` to prefill `patientName`, `patientContact`, and `selectedPatientId`; in `SlotActionModal`/`useCalendarModals`, only pass `patient_age: Number(data.patientAge)` when `String(data.patientAge ?? "").trim() !== ""`.

### Phasewise Acceptance Criteria

#### Phase 1: Core `/api/v1/patients` Backend
- AC-1.1 [P0] Sequential per-tenant `PT-XXXX` allocation is collision-free under concurrent creation and independent across tenants (`PT-0001` per tenant) | `POST /api/v1/patients`, `patient_code_counters` | `backend/tests/test_patients.py` concurrency & multi-tenant tests pass
- AC-1.2 [P0] Shared family phone creates multiple active patients with different names; exact normalized phone + case-insensitive `full_name` sets `duplicate_warning` without returning `409`; formatted phone variants (`+91 98765-43210` vs `9876543210`) match in `/lookup` | `POST /api/v1/patients`, `GET /api/v1/patients/lookup` | `backend/tests/test_patients.py` lookup & soft-duplicate tests pass
- AC-1.3 [P0] Lookup returns lightweight non-clinical fields only (`chronic_conditions`, `medical_history_notes`, `allergies` omitted) and excludes inactive patients | `GET /api/v1/patients/lookup` | `backend/tests/test_patients.py` lookup projection & inactive filter assertions pass
- AC-1.4 [P0] 5-role RBAC + cross-tenant + `owner_portal` scope enforced: `OWNER` full access; `TRIAGE` create/lookup/profile-read/demographics+allergy+blood_group `PATCH` (`403` on `chronic_conditions`/`medical_history_notes`, redacted on `GET`); `STAFF_DOCTOR` only with active assigned visit on `clinic_today` for profile-read and clinical-background `PATCH` (`403` on demographics/lookup/directory/create/deactivate); `LAB_TECH` & `PHARMACIST` & `owner_portal` `403`; foreign tenant `404` | `backend/app/api/routes/patient.py`, `patient_service.py` | `backend/tests/test_patients.py` RBAC matrix & isolation tests pass
- AC-1.5 [P0] Allergy status invariant enforced: non-empty `allergies` requires `"RECORDED"`; `"UNASSESSED"` or `"NKDA"` rejects non-empty `allergies` (`422`/`400`); negative `age_years` or blank `full_name` rejected | `backend/app/schemas/patient.py` | `backend/tests/test_patients.py` schema validation tests pass
- AC-1.6 [P0] Soft-deactivation blocks with `400` when any `BOOKED` appointment or `DRAFT` `EmrEncounter` exists, sets `is_active=False` otherwise, and never hard-deletes | `PATCH /api/v1/patients/{patient_id}/deactivate` | `backend/tests/test_patients.py` deactivate guard tests pass
- AC-1.7 [P0] `PATIENT_CREATED`, `PATIENT_UPDATED`, `PATIENT_DEACTIVATED`, `EMR_VIEWED` audit rows use valid `actor_type` (`"doctor"`/`"staff"`), accurate `actor_id` (`staff.id` for staff), and zero PHI substrings in `metadata_json` | `audit_events`, `record_audit_event` | `backend/tests/test_patients.py` audit assertions pass
- AC-1.8 [P1] Admin directory `GET /api/v1/patients` computes `stats` (`total_patients`, `visits_today` using `get_clinic_today`, `open_drafts_count`) and paginated summaries with bounded SQL queries (no N+1) | `GET /api/v1/patients` | `backend/tests/test_patients.py` directory & query-count tests pass

#### Phase 2: Eager-Loaded Timeline API & Booking Patient Linking
- AC-2.1 [P0] `GET /api/v1/patients/{patient_id}/timeline` executes a constant bounded query count (`<= 10` SQL statements) regardless of encounter/item/attachment count using `joinedload`/`selectinload` | `patient_service.get_patient_timeline` | `backend/tests/test_patient_timeline_and_booking_link.py` SQL listener assertion passes
- AC-2.2 [P0] Timeline RBAC & clinic-timezone boundary: `OWNER` allowed anytime; `STAFF_DOCTOR` allowed on `clinic_today` even after encounter `LOCKED`, denied (`403`) on `clinic_today + 1` or unassigned patient; `TRIAGE`/`LAB_TECH`/`PHARMACIST` denied (`403`); foreign tenant `404` | `GET /api/v1/patients/{patient_id}/timeline` | `backend/tests/test_patient_timeline_and_booking_link.py` RBAC & timezone tests pass
- AC-2.3 [P0] `VOIDED` encounters excluded by default (`include_voided=True` & `amendments` populated for `OWNER` only); soft-deleted attachments (`deleted_at IS NOT NULL`) always excluded; PHI-free `EMR_VIEWED` written | `GET /api/v1/patients/{patient_id}/timeline` | `backend/tests/test_patient_timeline_and_booking_link.py` void/amendment/attachment/audit tests pass
- AC-2.4 [P0] Dashboard `POST /api/v1/doctor/appointments` links valid active same-tenant `patient_id` onto `Appointment.patient_id`, returns `404` for missing/foreign `patient_id`, `400` for inactive `patient_id`, and keeps `NULL` when omitted | `AppointmentCreateRequest`, `_stage_appointment` | `backend/tests/test_patient_timeline_and_booking_link.py` + existing `backend/tests` pass
- AC-2.5 [P0] Public booking `POST /api/v1/public/tenants/{slug}/appointments` always creates appointments with `patient_id=None` | `backend/app/api/routes/public.py` | `backend/tests/test_patient_timeline_and_booking_link.py` passes

#### Phase 3: Frontend Patient Client, Utilities & Booking Lookup
- AC-3.1 [P0] `lib/api.ts` exports all Patient & Timeline types/functions and optional `patient_id` on `createAppointment`; mutations never auto-retry and path IDs use `encodeURIComponent` | `lib/api.ts` | `scripts/test_patients_booking_lookup.mjs` + `npx tsc --noEmit` pass
- AC-3.2 [P0] `PatientLookupField` debounces `/api/v1/patients/lookup` only when `canUseEmrTriage(doctor)` is true, cancels/ignores stale responses, surfaces `has_exact_duplicate` amber banner, and allows unlinking a selected patient | `PatientLookupField.tsx` | `scripts/test_patients_booking_lookup.mjs` passes
- AC-3.3 [P0] Selecting or quick-creating a patient in `SlotActionModal` or `AddAppointmentModal` prefills modal fields and propagates `patient_id` through `useCalendarModals` to `createAppointment`, resetting `selectedPatientId` on open/submit without passing `NaN`/`0` for blank age | `SlotActionModal.tsx`, `AddAppointmentModal.tsx`, `useCalendarModals.ts` | `scripts/test_patients_booking_lookup.mjs` + `npm run test:calendar:all` pass
- AC-3.4 [P1] `patientUtils.ts` vitals thresholds, `°C`/`°F` conversions, BMI, and allergy tones match clinical bounds; all new Phase 3 files pass `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` checks | `patientUtils.ts`, `scripts/test_subdomain_config_ssot.mjs` | `scripts/test_patients_booking_lookup.mjs` + `npm run test:subdomains` pass

#### Phase 4: Admin `PatientsTab` Directory & URL-Backed Routing
- AC-4.1 [P0] `DashboardShell` includes `"patients"` nav item iff `canAccessPatientsDirectory(doctor)` is true (`OWNER` only; hidden for all staff roles & `owner_portal`), without breaking `test_inventory_phase3.mjs` callers omitting `scope` | `DashboardShell.tsx`, `buildDashboardNavItems` | `scripts/test_patients_directory.mjs` + `npm run test:inventory` pass
- AC-4.2 [P0] `app/dashboard/page.tsx` lazy-loads `PatientsTab` via `next/dynamic`, restricts `"patients"` to owners (redirecting non-owners to `"overview"` and clearing `patient`), restores `?tab=patients&patient=<uuid>` across reload/`popstate`, safely parses `"null"`/invalid UUIDs as `null`, and clears `patient` via `replaceState` when leaving `"patients"` | `app/dashboard/page.tsx` | `scripts/test_patients_directory.mjs` passes
- AC-4.3 [P0] `PatientsTable` enforces `overflow-x-hidden` + `table-fixed w-full` with column widths summing to 100%, search/filter pills, KPI cards, and `+ New Patient` modal with soft-duplicate warning and zero raw hex/off-theme palette tokens | `PatientsTab.tsx`, `PatientsTable.tsx`, `NewPatientModal.tsx` | `scripts/test_patients_directory.mjs` + `npm run test:subdomains` pass

#### Phase 5: `PatientChartView` & Reusable `PatientPastVisitsDrawer`
- AC-5.1 [P0] `PatientChartView` renders sticky patient header (`PT-XXXX`, non-silent `RECORDED`/`UNASSESSED`/`NKDA` allergy banner, chronic pills), all 5 sub-tabs (`Timeline`, `Vitals History`, `Prescriptions`, `Lab Reports & Files`, `Profile & Health Info`), and Admin deactivation modal surfacing backend `400` blockers cleanly | `PatientChartView.tsx`, 5 sub-tab components | `scripts/test_patient_chart_and_drawer.mjs` passes
- AC-5.2 [P0] `PatientProfileSubTab` enforces allergy invariant (`NKDA`/`UNASSESSED` clears `allergies` before `PATCH`); `PatientTimelineSubTab` displays amendment accordions & Admin *"Show voided"* toggle; `PatientVitalsSubTab` handles partial vitals, `°F`/`°C` toggle, and sparklines only for `>= 2` points; `PatientAttachmentsSubTab` wires optional `onPreviewAttachment` | `Patient*SubTab.tsx` | `scripts/test_patient_chart_and_drawer.mjs` passes
- AC-5.3 [P0] `PatientPastVisitsDrawer` supports `"sidebar"` and `"drawer"` modes, guards stale `patientId` races, renders sticky allergy/background banner + collapsible past visits, and contains zero mutation controls | `PatientPastVisitsDrawer.tsx` | `scripts/test_patient_chart_and_drawer.mjs` passes
- AC-5.4 [P0] Full repository verification passes after final edits with zero skipped/relaxed assertions | backend + frontend suites | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test`, `npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint`, `npm run build` all exit 0

### Open Gaps / Assumptions
- `None` (assuming Patches P1–P5 are applied during implementation).

## Phase 1: Core `/api/v1/patients` Backend (CRUD, Atomic `PT-XXXX`, Lookup, RBAC, Deactivate & PHI-Free Audit)
- Arch decisions: Normalized `Patient.phone` to digits on write with SQL-portable `REPLACE()` + 10-digit suffix matching in `lookup_patients`; atomic `PT-XXXX` allocation via `pg_insert(...).on_conflict_do_nothing` + `FOR UPDATE` on PostgreSQL and CAS `UPDATE ... WHERE next_seq == seq` + `begin_nested()` retry on SQLite; field-level `PATCH` allowlists via `payload.model_fields_set` plus merged allergy status invariant check.
- Files changed: `backend/app/schemas/patient.py` (new), `backend/app/services/patient_service.py` (new), `backend/app/api/routes/patient.py` (new), `backend/app/api/router.py` (mounted `patient.router` under `require_tenant_scope`), `backend/tests/test_patients.py` (new).
- Patterns followed: `_resolve_tenant_id` calling `set_db_tenant_context(db, tenant_id)`, `_resolve_actor` attributing staff actions to `("staff", staff.id)`, `/patients/lookup` registered before `/patients/{patient_id}`, O(1) outerjoin encounter aggregation in directory listing, PHI-free `record_audit_event` (`commit=True` on `GET` `EMR_VIEWED`), `py_compile` static check passed.
- Contracts for next phase: Reuse `_resolve_tenant_id`, `_resolve_tenant`, `_resolve_actor`, and `patient.router` (`prefix="/patients"`) when adding `GET /api/v1/patients/{patient_id}/timeline`; Phase 2 tests should run in QA (`test_patients.py` not executed by implementer per phase rules).
- QA P1 R1 (FAIL): [CRITICAL] Admin directory search (`GET /api/v1/patients?q=PT-0001`) spuriously matches unrelated patients whose phone numbers contain the digits extracted from the patient code (`normalize_phone('PT-0001') == '0001'`), causing `test_admin_directory_stats_filters_and_bounded_query_count` to fail (`assert 2 == 1`).; [MEDIUM] Minor same-tenant patient existence oracle: `get_patient_detail` and `update_patient` query `Patient` and return `404` before rejecting unauthorized roles (`LAB_TECH`, `PHARMACIST`) with `403`, allowing those roles to distinguish existing vs. nonexistent patient UUIDs within their clinic.; [LOW] In `get_patient_detail`, calling `record_audit_event(..., commit=True)` before `_build_patient_detail_response` expires `patient` and triggers an extra reload query; also `status.HTTP_422_UNPROCESSABLE_ENTITY` emits a Starlette deprecation warning.; [HIGH] Observed failing test not reported by QA: tests/test_patients.py::test_admin_directory_stats_filters_and_bounded_query_count | Tests: 13 passed, 1 failed: `tests/test_patients.py::test_admin_directory_stats_filters_and_bounded_query_count`

### Fix — Phase 1
- RCA: `list_patients_directory` ran `normalize_phone(q_clean)` unconditionally when `len(q_digits) >= 3`, extracting `"0001"` from `"PT-0001"` and matching unrelated patient phones containing `"0001"`.
- Fix: Added `_PHONE_QUERY_RE` (`^[\d\s+\-()]+$`) in `list_patients_directory` so digit-normalized phone predicates only run for strictly phone-shaped `q` queries; added regression assertions for alphanumeric non-phone queries and formatted phone queries.
- Files: `backend/app/services/patient_service.py`, `backend/tests/test_patients.py`
- Tests: 8 passed
- QA P1 R2 (PASS): None | Tests: 8 passed
