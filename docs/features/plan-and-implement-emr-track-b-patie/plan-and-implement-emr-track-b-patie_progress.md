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
