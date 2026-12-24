# Progress: EMR Track E — Backend PDF Engine (Rx PDF & Full Chart Export)

## Planning Summary (Chat 0)
- **Arch decisions:**
  - Pure-Python ReportLab (`reportlab>=4.2.0,<5.0.0`) rendering into in-memory `BytesIO` (multi-worker safe, no temp files) with bundled `DejaVuSans.ttf` / `DejaVuSans-Bold.ttf` under `backend/app/assets/fonts/` for Unicode & medical symbol safety (`°C`, `°F`, `µg`, `₹`).
  - Dedicated FastAPI router `backend/app/api/routes/emr_pdfs.py` mounted in `backend/app/api/router.py` under `require_tenant_scope`; expose `Content-Disposition` in `backend/app/main.py` CORS `expose_headers`.
  - Reuse existing Component 1 foundation (`backend/app/models/emr.py`, `patient.py`, `tenant.py`, `backend/app/core/emr_access.py`, `backend/app/api/deps.py`, `backend/app/services/audit_service.py`).
  - Strict clinic-timezone RBAC (`get_clinic_today(tenant)` + `can_print_encounter_rx` + `require_emr_triage_or_doctor` / `require_emr_owner`), `Cache-Control: private, no-store`, PHI-free filenames (`patient_code` only), and UUID-only `RX_PRINTED` / `CHART_EXPORTED` audit events.
  - Binary PDF fetch helper (`apiFetchBlob`) in `lib/api.ts` + reusable prop-driven `components/dashboard/emr/PrescriptionPrintControls.tsx` styled with semantic `brand-*`/`hospital-*`/`rose-*` tokens and registered in `scripts/test_subdomain_config_ssot.mjs`.
- **Key codebase contracts:**
  - `Tenant` already has `timezone`, `vitals_temp_unit` (`F`|`C`), `rx_paper_size` (`A4`|`A5`), `rx_letterhead_mode` (`digital`|`preprinted`), `rx_letterhead_top_margin_mm`.
  - `Doctor` & `StaffMember` already have `qualification` and `registration_number`; `EmrPrescription` has `prescribed_by_*` snapshot columns.
  - `backend/app/core/emr_access.py` already provides `PRINTABLE_RX_STATUSES = ("LOCKED", "AMENDED")`, `resolve_emr_actor_role`, `get_clinic_today`, `can_print_encounter_rx`.
  - `backend/app/api/deps.py` already provides `require_emr_owner`, `require_emr_triage_or_doctor`, `require_tenant_scope`.
- **Phase outline:**
  - Phase 1: ReportLab dependency, bundled Unicode fonts (`DejaVuSans`), and `backend/app/services/emr_pdf_service.py` + unit tests (`backend/tests/test_emr_pdf_service.py`).
  - Phase 2: Dedicated `backend/app/api/routes/emr_pdfs.py` router, `router.py`/`main.py` wiring, clinic-timezone RBAC, `Cache-Control: private, no-store`, PHI-free `RX_PRINTED`/`CHART_EXPORTED` audit logs + integration tests (`backend/tests/test_emr_pdfs.py`).
  - Phase 3: Binary PDF helpers in `lib/api.ts`, reusable `components/dashboard/emr/PrescriptionPrintControls.tsx`, SSOT test registration, `scripts/test_emr_pdf_controls.mjs` + `package.json` `test:emr` + full repo verification.
- **Files changed:**
  - `docs/features/plan-and-implement-emr-track-e-backe/00_execution_plan.md`
  - `docs/features/plan-and-implement-emr-track-e-backe/plan-and-implement-emr-track-e-backe_progress.md`
- **Contracts for Phase 1:**
  - `render_prescription_pdf(encounter, tenant, *, paper_size, letterhead_mode, top_margin_mm, include_vitals=True) -> bytes`
  - `render_patient_chart_pdf(patient, encounters, attachments, tenant, *, generated_at_utc=None) -> bytes`
  - `resolve_rx_print_options(tenant, paper=None, letterhead=None) -> Tuple[str, str, int]`
