# Execution Plan: EMR Track E — Backend PDF Engine (Rx PDF & Full Chart Export)

**Feature Slug:** `plan-and-implement-emr-track-e-backe`  
**PRD Reference:** `docs/emr/EMR_PRD.md` (§2, §4.4–4.5, §5, §6, §7, §8)  
**Foundation Reference:** `docs/emr/COMPONENT_1_EMR_FOUNDATION.md` (Migration `034_emr_foundation.py`, `backend/app/core/emr_access.py`, `backend/app/models/emr.py`, `backend/app/models/patient.py`)

---

## Architecture & Design Decisions

1. **Pure-Python In-Memory PDF Generation (Multi-Worker Safe):**
   - Use **ReportLab** (`reportlab>=4.2.0,<5.0.0`) writing into an in-memory `io.BytesIO` buffer (zero temp files on disk, zero headless browser processes, safe across multi-worker Railway containers).
   - Bundle a permissively licensed Unicode TTF font family (`DejaVuSans.ttf` + `DejaVuSans-Bold.ttf` + `LICENSE.txt`) under `backend/app/assets/fonts/` (automatically copied into runtime image by `backend/Dockerfile` `COPY --chown=appuser:appuser . /app`).
   - Register fonts idempotently once per process (guarded by a module-level lock) with `pdfmetrics.registerFont` + `registerFontFamily`, ensuring full Unicode rendering for regional patient/doctor names and medical symbols (`°C`, `°F`, `µg`, `₹`, `±`, `≥`, `≤`).
   - Escape all user-supplied text via `xml.sax.saxutils.escape` before passing to ReportLab `Paragraph` flowables so characters like `<`, `>`, `&` never cause XML parse errors.

2. **Clinic Logo Handling (Fail-Closed, Zero SSRF):**
   - In Digital Header mode, load `tenant.clinic_logo_url` **only** via `get_storage().get_file(key)` when `clinic_logo_url` normalizes to an internal storage key (no arbitrary external HTTP fetches / SSRF). Any missing file, invalid image, or decode error falls back cleanly to a text-only clinic header.

3. **Dedicated PDF Router & Strict RBAC Ordering:**
   - Place both endpoints in a dedicated `backend/app/api/routes/emr_pdfs.py` router mounted in `backend/app/api/router.py` with `dependencies=[Depends(require_tenant_scope)]`.
   - **Rx PDF (`GET /api/v1/emr/encounters/{encounter_id}/prescription/pdf`):**
     - Route dependency: `require_emr_triage_or_doctor` (blocks unauthenticated `401`, `owner_portal` `403`, `must_change_password` `403`, Lab Tech `403`, Pharmacist `403`, Billing/Other `403`).
     - Tenant-scoped query (`EmrEncounter.tenant_id == tenant_id`) with eager loading (`joinedload`/`selectinload` for `tenant`, `doctor`, `attending_staff`, `patient`, `vitals`, `prescription` + `items`). Missing or cross-tenant encounter returns `404`.
     - Evaluate clinic-timezone role/date/assignment boundary **before** status check so Staff Doctor & Triage on past-date visits (or Staff Doctor on another doctor's visit) deterministically receive `403 Forbidden`.
     - Reject non-printable encounter statuses (`DRAFT`, `VOIDED`; i.e., `status not in PRINTABLE_RX_STATUSES`) with `400 Bad Request`, verified against `can_print_encounter_rx(current_doctor, encounter, clinic_today)`.
   - **Full Chart Export (`GET /api/v1/patients/{patient_id}/export/pdf`):**
     - Route dependency: `require_emr_owner` (strictly Clinic Admin/Owner with `tenant` scope; all staff roles and `owner_portal` tokens receive `403 Forbidden`).
     - Tenant-scoped query for `Patient` (`404` if missing/cross-tenant) plus eager-loaded encounters, vitals, prescriptions/items, and non-deleted attachments.
   - **Security Headers & PHI-Free Filenames:**
     - Both endpoints set `Content-Type: application/pdf`, `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, and PHI-free `Content-Disposition` filenames using only opaque `patient_code` (`rx-PT-0042-2026-12-24.pdf` / `chart-PT-0042.pdf`).
     - Expose `Content-Disposition` in `CORSMiddleware(expose_headers=...)` in `backend/app/main.py`.
   - **PHI-Free Audit Logging:**
     - Record `RX_PRINTED` and `CHART_EXPORTED` via `record_audit_event(..., commit=True)` containing **UUIDs and non-PHI metadata only** (`encounter_id`, `patient_id`, `prescription_id`, `actor_role`, `paper_size`, `letterhead_mode`, `encounter_count`) — zero patient names, phones, diagnoses, or drug names.

4. **Frontend Binary Fetch & Reusable `PrescriptionPrintControls`:**
   - Add `apiFetchBlob`, `fetchEncounterPrescriptionPdf`, and `fetchPatientChartExportPdf` to `lib/api.ts` preserving `fetchWithTimeout`, `credentials: "include"`, 401 refresh-and-retry, bounded `GET` retry, `403` event broadcast, and JSON `ApiError` parsing.
   - Build `components/dashboard/emr/PrescriptionPrintControls.tsx` as a standalone, prop-driven component with A4/A5, Digital vs Pre-printed Letterhead, and Include Vitals overrides, 1-click Download PDF and Print (hidden iframe + `window.open` fallback), semantic Tailwind tokens (`brand-*`, `hospital-*`, `rose-*`), and zero PHI in `logger.*`.

---

## Phase 1: ReportLab Dependency, Bundled Unicode Font & Core PDF Rendering Service

### Files
- `backend/requirements.txt` (modify — add `reportlab>=4.2.0,<5.0.0`)
- `backend/app/assets/fonts/DejaVuSans.ttf` (new — bundled Unicode Regular TTF)
- `backend/app/assets/fonts/DejaVuSans-Bold.ttf` (new — bundled Unicode Bold TTF)
- `backend/app/assets/fonts/LICENSE.txt` (new — Bitstream Vera / DejaVu font license)
- `backend/app/services/emr_pdf_service.py` (new — pure-Python ReportLab rendering service)
- `backend/tests/test_emr_pdf_service.py` (new — unit tests for PDF engine)

### Edge Cases
- **Unicode & XML Special Characters:** Patient/doctor/medicine names containing Devanagari/accented Latin/symbols (`°C`, `°F`, `µg`, `₹`, `±`) and XML metacharacters (`<`, `>`, `&`, `"`) must render without crashing ReportLab `Paragraph`.
- **Pre-printed Letterhead Top Margin Overflow on A5:** `tenant.rx_letterhead_top_margin_mm` could be configured large (e.g., `80mm` on an `A5` page of `210mm` height); clamp top margin safely (e.g., `min(max(0, top_margin_mm), 90)` on A4 and `min(max(0, top_margin_mm), 65)` on A5) so ReportLab never raises `LayoutError`.
- **Missing/Optional Clinical Data:** Encounter with no `EmrVitals`, no `EmrPrescription` or 0 `EmrPrescriptionItem` rows, missing `qualification`/`registration_number`, missing `date_of_birth` & `age_years`, or patient with 0 encounters / 0 attachments must still produce valid, well-formatted PDFs.
- **Doctor Identity Resolution Fallback:** Prescription header uses `prescription.prescribed_by_*` snapshot first, falling back to `encounter.attending_staff` (if non-null), then clinic owner `encounter.doctor`.
- **Vitals Temperature Unit Conversion:** `EmrVitals.temperature_c` is stored in Celsius; format as `°F` (`(c * 9/5) + 32`) when `tenant.vitals_temp_unit == "F"` and `°C` when `"C"`.
- **Clinic Logo Failures:** Missing, unreadable, or external-URL `clinic_logo_url` must degrade gracefully without raising exceptions or making outbound network calls.
- **Amended / Voided Indicators:** `AMENDED` encounters display an explicit `"AMENDED"` indicator (and `amendment_reason` in Full Chart Export); `VOIDED` encounters in Full Chart Export are clearly marked `[VOIDED]` with `void_reason` and excluded from the active vitals history table.
- **Thread-Safe Font Registration:** Concurrent requests in multi-threaded workers must not race during `pdfmetrics.registerFont`.

### Planned Test Cases & Methods
- `unit` — Verify bundled font files exist and `ensure_unicode_fonts_registered()` is idempotent and registers `DejaVuSans` and `DejaVuSans-Bold`.
- `unit` — Verify `render_prescription_pdf()` produces valid PDF bytes (`b"%PDF-"` header and `b"%%EOF"` trailer) for both `A4` (`~595x842 pt`) and `A5` (`~420x595 pt`) page boxes.
- `unit` — Verify `preprinted` mode omits digital clinic header text and reserves the configured `rx_letterhead_top_margin_mm` (vs `digital` mode rendering clinic name, address, phone, doctor qualification, and registration number).
- `unit` — Verify Unicode characters (`₹`, `°F`, `°C`, `µg`, accented names) and XML special characters (`<500mg & >250mg`) render cleanly without raising exceptions.
- `unit` — Verify `include_vitals=True` vs `include_vitals=False` and `vitals_temp_unit` (`F` vs `C`) formatting.
- `unit` — Verify `AMENDED` status badge and empty prescription/vitals fallback rendering.
- `unit` — Verify `render_patient_chart_pdf()` compiles demographics, allergies (`RECORDED`/`NKDA`/`UNASSESSED`), chronic conditions, vitals history table, chronological encounters with prescriptions, and non-deleted attachment index (excluding soft-deleted attachments), plus empty-patient case.
- `mock` — Verify invalid/missing clinic logo key degrades gracefully to text header without network calls.

### Tasks
1. **Add ReportLab Dependency & Bundle Unicode Fonts**
   - **Objective & Scope:** Add `reportlab>=4.2.0,<5.0.0` to `backend/requirements.txt` and vendor `DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`, and `LICENSE.txt` into `backend/app/assets/fonts/`.
   - **Files:** `backend/requirements.txt`, `backend/app/assets/fonts/DejaVuSans.ttf`, `backend/app/assets/fonts/DejaVuSans-Bold.ttf`, `backend/app/assets/fonts/LICENSE.txt`.
   - **Expected Changes & Responsibilities:** Pin ReportLab minor range; place verified TTF files + license in `backend/app/assets/fonts/` (referenced via `Path(__file__).resolve().parents[1] / "assets" / "fonts"`).
   - **Dependencies & Contracts:** None (first task in Phase 1).
   - **Acceptance Criteria:** `reportlab` is listed in `backend/requirements.txt`; both TTF files are non-empty valid TrueType fonts readable via relative module path.
   - **Required Tests:** `unit` font presence & registration test in `backend/tests/test_emr_pdf_service.py`.

2. **Implement Pure-Python PDF Rendering Service (`emr_pdf_service.py`)**
   - **Objective & Scope:** Build `backend/app/services/emr_pdf_service.py` with thread-safe Unicode font registration, XML text sanitization, safe local-storage clinic logo loader, `render_prescription_pdf(...)`, and `render_patient_chart_pdf(...)`.
   - **Files:** `backend/app/services/emr_pdf_service.py`.
   - **Expected Changes & Responsibilities:**
     - `ensure_unicode_fonts_registered() -> Tuple[str, str]` returning `("DejaVuSans", "DejaVuSans-Bold")`.
     - `resolve_rx_print_options(tenant, paper=None, letterhead=None) -> Tuple[str, str, int]` resolving defaults from `tenant.rx_paper_size`, `tenant.rx_letterhead_mode`, `tenant.rx_letterhead_top_margin_mm` with query overrides (`letterhead=True` → `"preprinted"`, `letterhead=False` → `"digital"`).
     - `render_prescription_pdf(encounter, tenant, *, paper_size, letterhead_mode, top_margin_mm, include_vitals=True) -> bytes`: A4/A5 `SimpleDocTemplate` with digital header or reserved blank top margin, patient/allergy bar, optional vitals strip, diagnosis/chief complaint, ordered medicine table (`sort_order`), advice, follow-up date, signature block, and page footer.
     - `render_patient_chart_pdf(patient, encounters, attachments, tenant, *, generated_at_utc=None) -> bytes`: A4 clinic-branded full chart with demographics & safety banner, vitals history table, chronological visits (with prescriptions & `AMENDED`/`VOIDED` badges), and non-deleted attachment index.
   - **Dependencies & Contracts:** Depends on Task 1. Consumes SQLAlchemy models `Tenant`, `Patient`, `EmrEncounter`, `EmrVitals`, `EmrPrescription`, `EmrPrescriptionItem`, `EmrAttachment`, `Doctor`, `StaffMember`. Must not log any PHI.
   - **Acceptance Criteria:** Both render functions return valid PDF `bytes` in memory, respect paper/letterhead/vitals options, handle all edge cases cleanly, and pass all unit tests.
   - **Required Tests:** All `unit` and `mock` tests in `backend/tests/test_emr_pdf_service.py`.

---

## Phase 2: EMR PDF API Router, Clinic-Timezone RBAC & PHI-Free Audit Logging

### Files
- `backend/app/api/routes/emr_pdfs.py` (new — dedicated router for Rx PDF & Full Chart Export endpoints)
- `backend/app/api/router.py` (modify — include `emr_pdfs.router` with `Depends(require_tenant_scope)`)
- `backend/app/main.py` (modify — add `"Content-Disposition"` to CORS `expose_headers`)
- `backend/tests/test_emr_pdfs.py` (new — integration tests for RBAC, timezone, headers, overrides, tenant isolation, and PHI-free audit logs)

### Edge Cases
- **Clinic Timezone Midnight Boundary:** When UTC date differs from `tenant.timezone` date (e.g., `20:30Z` UTC is next day `02:00` in `Asia/Kolkata`), `get_clinic_today(tenant)` determines "today" — never `date.today()` or UTC date.
- **Role vs Status Precedence:** A Staff Doctor or Receptionist/Nurse requesting a past-date encounter (even if `DRAFT` or `LOCKED`) must receive `403 Forbidden`, not `400`. A Staff Doctor requesting another Staff Doctor's today encounter must receive `403 Forbidden`.
- **Unprintable Statuses (`DRAFT` / `VOIDED`):** An authorized caller (Owner, or today's attending Doctor/Triage) requesting Rx PDF for a `DRAFT` or `VOIDED` encounter receives `400 Bad Request` with a clear non-PHI message.
- **Non-EMR & Restricted Staff Roles:** Lab Technician, Pharmacist, Billing/Other Staff, inactive staff, `can_login=False` staff, `must_change_password=True` staff, and `owner_portal`-scoped tokens must receive `403 Forbidden` on both endpoints.
- **Cross-Tenant Isolation:** Requesting an `encounter_id` or `patient_id` belonging to Tenant B while authenticated as Tenant A must return `404 Not Found` (never leaking existence).
- **Invalid Query Parameters:** `?paper=Letter` or `?letterhead=maybe` must return `422 Unprocessable Entity`.
- **Zero PHI in Audit Logs & Response Headers:** `audit_events.metadata_json` and `Content-Disposition` filenames must contain only UUIDs, opaque `patient_code` (sanitized), dates, and non-PHI print options — never patient name, phone, diagnosis, or medicine names.

### Planned Test Cases & Methods
- `integration` — **Rx PDF Happy Path & Clinic Defaults:** Owner downloads locked & amended Rx PDF; verifies `200 OK`, `Content-Type: application/pdf`, `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition`, valid `%PDF-` payload, and default clinic `rx_paper_size`/`rx_letterhead_mode`.
- `integration` — **Rx PDF Query Overrides:** Verify `?paper=A5&letterhead=true`, `?paper=A4&letterhead=false`, `?include_vitals=false`, and invalid `?paper=B5` (`422`).
- `integration` — **Rx PDF Full 5-Role RBAC & Clinic-Timezone Matrix:**
  - Owner: `200` on today AND past-date locked/amended visits.
  - Staff Doctor: `200` on own today's locked visit; `403` on past-date visit; `403` on another doctor's today visit.
  - Receptionist / Nurse (Triage): `200` on today's locked visit; `403` on past-date visit.
  - Lab Technician & Pharmacist: `403` on today and past-date visits.
  - Clinic timezone boundary test (mocking `datetime.now` at UTC midnight skew e.g. `20:00Z` with `Asia/Kolkata` vs `America/New_York`).
- `integration` — **Rx PDF Encounter Status & Isolation:** `400` on `DRAFT` and `VOIDED` encounters for authorized caller; `404` on unknown or cross-tenant `encounter_id`; `403` for `owner_portal` scope.
- `integration` — **Full Chart Export RBAC & Isolation:** Owner receives `200` with `application/pdf`, `Cache-Control: private, no-store`, valid `%PDF-` bytes; Staff Doctor, Receptionist/Nurse, Lab Tech, Pharmacist, and `owner_portal` token all receive `403`; cross-tenant or missing `patient_id` returns `404`.
- `integration` — **PHI-Free Audit Logging:** Assert `RX_PRINTED` and `CHART_EXPORTED` rows exist in `audit_events` with expected `actor_type`, `actor_id`, `tenant_id`, and UUID-only `metadata_json`; assert patient `full_name`, `phone`, `diagnosis`, and `medicine_name` do NOT appear anywhere in serialized `metadata_json`.

### Tasks
1. **Create Dedicated `emr_pdfs.py` Router & Wire Into API**
   - **Objective & Scope:** Implement `GET /api/v1/emr/encounters/{encounter_id}/prescription/pdf` and `GET /api/v1/patients/{patient_id}/export/pdf` in `backend/app/api/routes/emr_pdfs.py`, register in `backend/app/api/router.py`, and add `"Content-Disposition"` to `expose_headers` in `backend/app/main.py`.
   - **Files:** `backend/app/api/routes/emr_pdfs.py`, `backend/app/api/router.py`, `backend/app/main.py`.
   - **Expected Changes & Responsibilities:**
     - Use `require_emr_triage_or_doctor` on Rx PDF route and `require_emr_owner` on Chart Export route.
     - Resolve `tenant_id` via `current_doctor.tenant.id` (binding `set_db_tenant_context(db, tenant_id)` before queries).
     - Eager-load encounter/patient relations to keep DB queries `O(1)`.
     - Enforce clinic-timezone RBAC via `get_clinic_today(tenant)`, `resolve_emr_actor_role(current_doctor)`, and `can_print_encounter_rx(current_doctor, encounter, clinic_today)`.
     - Call `render_prescription_pdf` / `render_patient_chart_pdf` from `emr_pdf_service.py`.
     - Record `RX_PRINTED` and `CHART_EXPORTED` via `record_audit_event(..., commit=True)` with zero PHI in `metadata`.
     - Stream response via `StreamingResponse(io.BytesIO(pdf_bytes), media_type="application/pdf", headers=...)` with `Cache-Control: private, no-store`, `Pragma: no-cache`, `X-Content-Type-Options: nosniff`, and sanitized ASCII `Content-Disposition`.
   - **Dependencies & Contracts:** Depends on Phase 1 (`emr_pdf_service.py`). Reuses `app.core.emr_access`, `app.api.deps`, `app.services.audit_service`.
   - **Acceptance Criteria:** Both endpoints stream valid PDFs with required headers, enforce strict RBAC/tenant isolation/clinic timezone, and log PHI-free audit events.
   - **Required Tests:** All `integration` tests in `backend/tests/test_emr_pdfs.py`.

---

## Phase 3: Frontend Binary PDF API Helpers & Reusable `PrescriptionPrintControls` Component

### Files
- `lib/api.ts` (modify — add `RxPaperSize`, `RxLetterheadMode`, `RxPdfOptions`, `PdfBlobResult`, `apiFetchBlob`, `fetchEncounterPrescriptionPdf`, `fetchPatientChartExportPdf`)
- `components/dashboard/emr/PrescriptionPrintControls.tsx` (new — reusable prop-driven Rx print & download control)
- `scripts/test_subdomain_config_ssot.mjs` (modify — add `components/dashboard/emr/PrescriptionPrintControls.tsx` to `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`)
- `scripts/test_emr_pdf_controls.mjs` (new — frontend unit/SSR/mock verification suite)
- `package.json` (modify — append `&& node scripts/test_emr_pdf_controls.mjs` to `test:emr` script)

### Edge Cases
- **Binary Fetch Error Handling:** If backend returns `403`, `400`, or `404` JSON on a PDF endpoint, `apiFetchBlob` must parse `detail` into `ApiError` (and dispatch `AUTH_FORBIDDEN_EVENT` on `403`), never returning an invalid JSON blob as a PDF.
- **401 Session Refresh on PDF Fetch:** `apiFetchBlob` must mirror `apiFetch`'s single silent token refresh + retry on `401` so printing/downloading does not fail abruptly when the short-lived access cookie expires.
- **Object URL & Iframe Cleanup:** Created `blob:` URLs and temporary hidden `<iframe>` elements used for printing must be cleaned up reliably to avoid browser memory leaks.
- **Double-Click / Concurrent Print Prevention:** Disable action buttons while a PDF request is in flight (`isLoading`), showing clear busy state (`aria-busy`, spinner).
- **Disabled Encounter State:** When `disabled={true}` (e.g., encounter is `DRAFT` or `VOIDED`), render disabled controls with `disabledReason` tooltip/title without firing requests.
- **Theme & Brand SSOT:** Zero hardcoded `#hex` colors, zero off-theme palettes (`emerald-*`, `blue-*`, `teal-*`, etc.), zero hardcoded brand names, and zero PHI in `logger.*` calls.

### Planned Test Cases & Methods
- `unit` — Verify `fetchEncounterPrescriptionPdf` builds correct endpoint URL and query params (`paper`, `letterhead`, `include_vitals`) and extracts filename from `Content-Disposition` (plus safe fallback when absent).
- `unit` — Verify `fetchPatientChartExportPdf` hits `/api/v1/patients/{id}/export/pdf` with `credentials: "include"` and returns `{ blob, filename }`.
- `mock` — Verify `apiFetchBlob` throws `ApiError` with server `detail` on `403`/`400` JSON error responses (and does not return a bogus PDF blob).
- `unit` — Verify `PrescriptionPrintControls` SSR renders (`renderToStaticMarkup`) with default clinic props (`A4`/`A5`, `digital`/`preprinted`), compact vs full layout, disabled state with `disabledReason`, and accessible button labels (`Download PDF`, `Print Rx`).
- `unit` — Static assertions confirming `PrescriptionPrintControls.tsx` uses only semantic `brand-*`/`hospital-*`/`rose-*` tokens, uses `logger` (no `console.*`), and logs no PHI.
- `integration` — Full repository verification suite: `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test` (including `test:subdomains` and `test:emr`), `npx tsc --noEmit`, `npm run lint`, `npm run build`.

### Tasks
1. **Add Binary PDF Helpers to `lib/api.ts`**
   - **Objective & Scope:** Implement `apiFetchBlob` and typed EMR PDF helpers (`fetchEncounterPrescriptionPdf`, `fetchPatientChartExportPdf`) in `lib/api.ts`.
   - **Files:** `lib/api.ts`.
   - **Expected Changes & Responsibilities:**
     - Export `RxPaperSize`, `RxLetterheadMode`, `RxPdfOptions`, `PdfBlobResult`.
     - Implement `apiFetchBlob(endpoint, options)` reusing `fetchWithTimeout`, `RETRYABLE_STATUS_CODES` (GET-only), 401 `refreshSession` retry, `AUTH_FORBIDDEN_EVENT` on 403, `ApiError` JSON parsing, and `Content-Disposition` filename parsing.
     - Export `fetchEncounterPrescriptionPdf(encounterId, options)` and `fetchPatientChartExportPdf(patientId)`.
   - **Dependencies & Contracts:** Aligns 1:1 with Phase 2 backend endpoint paths and query parameter contracts.
   - **Acceptance Criteria:** Typed exports compile cleanly; unit/mock tests verify query construction, blob return, filename parsing, and error handling.
   - **Required Tests:** `unit` and `mock` API tests in `scripts/test_emr_pdf_controls.mjs`.

2. **Build Reusable `PrescriptionPrintControls` Component & Wire Frontend Tests**
   - **Objective & Scope:** Create `components/dashboard/emr/PrescriptionPrintControls.tsx`, register it in `scripts/test_subdomain_config_ssot.mjs`, add `scripts/test_emr_pdf_controls.mjs`, and wire into `package.json`.
   - **Files:** `components/dashboard/emr/PrescriptionPrintControls.tsx`, `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_emr_pdf_controls.mjs`, `package.json`.
   - **Expected Changes & Responsibilities:**
     - Implement prop-driven `PrescriptionPrintControls` (`encounterId`, `defaultPaperSize`, `defaultLetterheadMode`, `defaultIncludeVitals`, `disabled`, `disabledReason`, `compact`, `showOptionsToggle`, `onSuccess`, `onError`, `fetchPdf`).
     - Support per-print overrides: Paper (`A4` | `A5`), Header (`Digital Header` | `Pre-printed Letterhead`), and `Include Vitals` toggle.
     - Implement Download PDF (anchor download + `URL.revokeObjectURL`) and Print Rx (hidden iframe `contentWindow.print()` with `window.open` fallback + cleanup).
     - Keep component modular (< 260 lines), styled strictly with `brand-*` / `hospital-*` / `rose-*` tokens, using `logger` with `encounterId` only (no PHI).
     - Add `PrescriptionPrintControls.tsx` to `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.
     - Create `scripts/test_emr_pdf_controls.mjs` and add to `package.json` `"test:emr"`.
   - **Dependencies & Contracts:** Depends on Task 1 (`lib/api.ts` helpers).
   - **Acceptance Criteria:** Component renders cleanly in compact and expanded modes, passes SSOT palette/brand guard, passes `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and full backend pytest suite.
   - **Required Tests:** `scripts/test_emr_pdf_controls.mjs`, `npm run test:subdomains`, `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`.
