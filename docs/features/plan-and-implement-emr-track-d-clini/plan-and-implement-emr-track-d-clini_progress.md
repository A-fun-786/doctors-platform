# Progress: EMR Track D — Clinical Visit Workspace, Vitals, Walk-ins & eRx Builder

## Architecture & Key Codebase Contracts
- Foundation (`d09aa34`, migration `034`) already provides all 8 EMR tables (`backend/app/models/emr.py`, `patient.py`), clinic timezone/Rx prefs on `Tenant`, doctor/staff `qualification` & `registration_number`, RLS policies, and canonical RBAC helpers in `backend/app/core/emr_access.py`, `backend/app/api/deps.py`, and `lib/api.ts`.
- Dedicated Track D backend modules (`emr_encounters`, `emr_prescriptions` schemas/services/routes) mounted under `/api/v1/emr` with `Depends(require_tenant_scope)` to stay conflict-free with Tracks A/B/C/E.
- Dedicated Track D frontend modules (`lib/emrEncountersApi.ts`, `lib/emrVitalsUtils.ts`, `components/dashboard/emr/*`) using semantic `brand-*`/`hospital-*`/`amber-*`/`rose-*` tokens only and `Card`/`Badge`/`StatusBanner`/`Modal` primitives.
- `app/dashboard/page.tsx` uses `DashboardTabId = "appointment"` for `CalendarTab`; `parseDashboardTab` will alias `"calendar"` -> `"appointment"` and `CalendarTab` will sync `visit=<id>` via `useUrlTabState` so `?tab=calendar&visit=<id>` restores `VisitWorkspace` on reload/Back.
- `VisitWorkspace` exposes typed mount slots (`renderPastVisitsSlot` for Track B, `renderAttachmentsSlot` for Track C, `renderPrintControlsSlot` for Track E) with standalone defaults.
- PHI-free `audit_events` (`record_audit_event`) stores UUIDs/roles/changed field names only; full before/after clinical snapshots live exclusively in `emr_encounter_amendments` (Admin-only).

## Phase Outline
- [ ] Phase 1: Backend Encounter, Vitals & Lifecycle APIs (`emr_encounters` schemas/service/routes + `test_emr_encounters.py` & `test_emr_permissions.py`)
- [ ] Phase 2: Backend Prescription, Repeat Last Rx & Medicine Autocomplete APIs (`emr_prescriptions` schemas/service/routes + `test_emr_prescriptions.py`)
- [ ] Phase 3: Appointment ↔ EMR Lifecycle Sync & Calendar Enrichment (`appointment_service.py`, `calendar_service.py` + `test_emr_appointment_sync.py`)
- [ ] Phase 4: Frontend EMR Client, Vitals Utilities & `CalendarTab` Walk-in Queue (`emrEncountersApi.ts`, `emrVitalsUtils.ts`, `WalkInQueueStrip`, `StartWalkInModal`, `CalendarTab` URL routing + `test_emr_calendar_walkins.mjs`)
- [ ] Phase 5: Frontend `VisitWorkspace`, Vitals, Clinical Notes & Cross-Track Mount Slots (`AllergySafetyBanner`, `VitalsSection`, `ClinicalNotesSection`, `AmendVoidModals`, `VisitWorkspace` + `test_emr_visit_workspace.mjs`)
- [ ] Phase 6: Frontend `PrescriptionBuilder`, SSOT Registration & Full Verification (`PrescriptionBuilder`, `test_subdomain_config_ssot.mjs`, `test_emr_prescription_builder.mjs`, full repo gate)

## Planning Status
- Planning complete. No source or test files modified.
