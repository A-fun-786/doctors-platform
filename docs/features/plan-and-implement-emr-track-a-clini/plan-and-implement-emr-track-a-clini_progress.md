# Progress: EMR Track A — Clinic EMR Settings & Doctor Credentials

## Architecture & Codebase Findings
- DB schema & constraints already exist from `034_emr_foundation.py`: `doctors`/`staff_members` (`qualification` VARCHAR 120, `registration_number` VARCHAR 80) and `tenants` (`timezone` VARCHAR 64 default `Asia/Kolkata`, `vitals_temp_unit` `F|C` default `F`, `rx_paper_size` `A4|A5` default `A4`, `rx_letterhead_mode` `digital|preprinted` default `digital`, `rx_letterhead_top_margin_mm` INT >= 0 default `35`). No new Alembic migration needed.
- IANA timezone validation pattern: Python stdlib `zoneinfo.ZoneInfo` / `ZoneInfoNotFoundError` (matching `backend/app/core/config.py`).
- Existing RBAC: `PUT /api/v1/doctor/profile`, `PUT /api/v1/doctor/clinic-settings`, and `POST/PUT /api/v1/staff` already enforce `require_doctor_owner` (403 for non-owners); `GET /api/v1/doctor/clinic-settings` and `GET /api/v1/auth/me` allow authenticated owners and staff.
- Frontend SSOT: `scripts/test_subdomain_config_ssot.mjs` enforces zero hardcoded brand strings, `#hex`, or off-theme Tailwind palettes (`emerald-`, `teal-`, `cyan-`, `sky-`, `blue-`, `indigo-`); new `EmrPreferencesSection.tsx` will be registered in both SSOT file lists.
- Canonical role boundary: use `is_doctor_role()` (`backend/app/models/staff.py`) and `isDoctorRole()` (`lib/api.ts`) for conditional staff doctor credentials.

## Contracts for Implementation
- `ClinicSettingsUpdateRequest`: partial update; explicit `null` on any non-nullable EMR field returns `422`; `rx_letterhead_top_margin_mm` rejects booleans and enforces `0 <= margin <= 120`.
- `DoctorProfileUpdateRequest` / `StaffMemberCreate` / `StaffMemberUpdate`: `qualification` (max 120), `registration_number` (max 80), trimmed with blank -> `None`; cleared to `None` for non-doctor staff roles.
- `/api/v1/auth/me`: `TenantResponse` includes all 5 EMR defaults; `DoctorMeResponse` includes `qualification` and `registration_number`.

## Phase Outline
- **Phase 1 (Pending):** Backend schemas, IANA/enum/margin validation, routes (`/doctor/profile`, `/doctor/clinic-settings`, `/auth/me`), `StaffService`, and pytest coverage.
- **Phase 2 (Pending):** Frontend `lib/api.ts` types, `app/dashboard/page.tsx` state sync, `ProfileTab` & `StaffTab` doctor credentials UI, and frontend tests.
- **Phase 3 (Pending):** Modular `EmrPreferencesSection` in `SettingsTab`, SSOT registration in `test_subdomain_config_ssot.mjs`, settings tests, and full repo verification suite.

## Files Changed (Planning)
- `docs/features/plan-and-implement-emr-track-a-clini/00_execution_plan.md`
- `docs/features/plan-and-implement-emr-track-a-clini/plan-and-implement-emr-track-a-clini_progress.md`
