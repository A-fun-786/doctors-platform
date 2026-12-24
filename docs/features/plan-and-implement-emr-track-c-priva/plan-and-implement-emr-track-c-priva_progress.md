# Progress: EMR Track C — Private File Storage & EMR Attachments

## Architecture Decisions
- Separate private storage singleton `get_private_storage()` (`PrivateLocalStorage` on unmounted `PRIVATE_STORAGE_LOCAL_DIR`, `PrivateS3Storage` on `EMR_S3_BUCKET` with `public_domain=""` and <=300s presigned URLs) completely isolated from `get_storage()` / `/uploads` / `S3_PUBLIC_CUSTOM_DOMAIN`.
- Config parity: `PRIVATE_STORAGE_BACKEND` (defaults to `STORAGE_BACKEND`), `PRIVATE_STORAGE_LOCAL_DIR`, `EMR_S3_BUCKET`, `EMR_PRESIGNED_URL_TTL_SECONDS` (`30..300`); fail-closed validation rejects dir overlap and `EMR_S3_BUCKET == S3_BUCKET_NAME` without breaking existing `STORAGE_BACKEND="s3"` tests.
- Safe medical upload sanitizer in `backend/app/core/uploads.py`: 10 MB streaming cap (`413`), magic-byte allowlist (PDF/JPG/PNG/WEBP), Pillow `ImageOps.exif_transpose` + re-encode EXIF strip, filename sanitization.
- Standalone router `backend/app/api/routes/emr_attachments.py` mounted under `/api/v1/emr` with `require_tenant_scope` and `require_emr_attachment_uploader`; dual download modes (`stream` default, `presigned` on S3) both returning `Cache-Control: private, no-store`.
- Audit events (`ATTACHMENT_UPLOADED`, `ATTACHMENT_DELETED`, `ATTACHMENT_DOWNLOADED`) store UUIDs + role + category/flags only (zero PHI).
- Reusable prop-driven `EmrAttachmentsPanel` + `EmrAttachmentLightbox` in `components/emr/`, `blob:` added to `frame-src` in `next.config.mjs` for inline PDF preview, and new files added to `scripts/test_subdomain_config_ssot.mjs`.

## Existing Codebase Contracts (Component 1 Foundation)
- Model `EmrAttachment` (`emr_attachments`) already exists in `backend/app/models/emr.py` with migration `034_emr_foundation.py` & RLS.
- `backend/app/core/emr_access.py` already provides `resolve_emr_actor_role`, `get_clinic_today`, `has_active_assigned_visit`, `can_upload_encounter_attachment`, `can_download_emr_attachment`.
- `backend/app/api/deps.py` already provides `require_tenant_scope` and `require_emr_attachment_uploader`.
- `backend/app/services/audit_service.py` provides `record_audit_event(...)` with RLS tenant context binding.
- `backend/requirements.txt` already includes `pillow`, `boto3`, `python-multipart` (no new dependencies).

## Phase Outline
- Phase 1: Isolated Private Storage Backend & Medical File Sanitizer (`config.py`, `storage.py`, `uploads.py`, `test_emr_private_storage.py`).
- Phase 2: EMR Attachment RBAC, Service, Schemas & Dedicated API Router (`emr_access.py`, `schemas/emr_attachments.py`, `services/emr_attachment_service.py`, `routes/emr_attachments.py`, `router.py`, `test_emr_attachments.py`).
- Phase 3: Frontend Attachment API Client, CSP Support & Reusable Lightbox/Panel UI (`lib/api.ts`, `next.config.mjs`, `components/emr/*`, `test_subdomain_config_ssot.mjs`, `test_emr_attachments_ui.mjs`, `package.json`).

## Files Changed
- `docs/features/plan-and-implement-emr-track-c-priva/00_execution_plan.md`
- `docs/features/plan-and-implement-emr-track-c-priva/plan-and-implement-emr-track-c-priva_progress.md`

## Contracts for Next Step (Phase 1)
- Start with Phase 1 in `00_execution_plan.md`: add private storage settings/validation in `config.py`, `PrivateLocalStorage`/`PrivateS3Storage`/`get_private_storage()` in `storage.py`, and `validate_and_sanitize_emr_attachment()` in `uploads.py`.
- Tests: Not run yet (planning phase).

## Plan Critique & Acceptance Criteria

### Adversarial Critique
- **Scope & atomicity**: Phases 1–3 are cleanly partitioned with zero DB migrations required (`emr_attachments` and `audit_events` exist in `034_emr_foundation.py`); Phase 1 and Phase 2 leave existing avatar `/uploads` and `get_storage()` untouched.
- **Pillow pixel cap vs dimension cap (`drift_risk: true`)**: `backend/app/core/uploads.py` sets module-global `Image.MAX_IMAGE_PIXELS = 4096 * 4096` (~16.77 MP), which triggers `DecompressionBombError` (HTTP `400`) on valid images larger than 4096×4096 even if below Task 1.3's `EMR_ATTACHMENT_MAX_DIMENSION_PX = 8192`.
- **MIME vs magic-byte spoofing gap (`drift_risk: true`)**: Task 1.3 specifies checking `file.content_type` in the PDF branch, but omits checking `file.content_type` in the image branch, which would allow PNG bytes with `application/pdf` MIME to pass instead of failing with `400`.
- **`Settings` & `PrivateS3Storage` initialization traps (`drift_risk: true`)**: `Path("").resolve()` maps an empty `PRIVATE_STORAGE_LOCAL_DIR` to `cwd`; `S3Storage.__init__()` logs `S3_BUCKET_NAME` and reads `S3_PUBLIC_CUSTOM_DOMAIN`; `boto3.generate_presigned_url` rejects `None` values inside `Params`.
- **Audit actor_type & route sync traps (`drift_risk: true`)**: `AuditEvent._validate_actor_type` accepts only `("doctor", "staff", "system")` (passing `"owner"` raises `ValueError`); `emr_attachments.py` endpoints must be synchronous `def` (not `async def`) to match `file.file.read()` and sync SQLAlchemy `Session` + `with_for_update()`.
- **Auth & dependency ordering**: `require_emr_attachment_uploader` in `deps.py` rejects `NONE` roles (e.g., Pharmacist, `owner_portal` scope) with `403` before tenant resource lookup; cross-tenant `404` checks apply only after passing the uploader role dependency.
- **Frontend `fetchEmrAttachmentBlob` & SSR test mocks (`drift_risk: true`)**: `fetchEmrAttachmentBlob` bypasses `apiFetch` (JSON parser), so it risks drifting from `apiFetch` on `X-Request-ID`/`X-Session-ID`, 401 refresh-failure `AUTH_SESSION_EXPIRED_EVENT` dispatch, and `AUTH_FORBIDDEN_EVENT`; `Modal` imports `@/hooks/useOverlayBehavior`, which `scripts/test_emr_attachments_ui.mjs` must mock for SSR rendering.
- **Patch P1**: In `uploads.py`, keep `Image.MAX_IMAGE_PIXELS = 4096 * 4096` unchanged (preserving avatar DoS cap) and either set `EMR_ATTACHMENT_MAX_DIMENSION_PX = 4096` or enforce `width <= 8192`, `height <= 8192`, and `width * height <= 4096 * 4096`.
- **Patch P2**: In `validate_and_sanitize_emr_attachment()`, reject non-empty `file.content_type` outside `{"image/jpeg", "image/jpg", "image/png", "image/webp", "application/octet-stream"}` when image magic bytes are detected, and check `b"%%EOF"` in the trailing 2048 bytes of PDF payloads.
- **Patch P3**: In `config.py`, reject blank `PRIVATE_STORAGE_LOCAL_DIR` when effective private backend is `"local"`; in `PrivateS3Storage.__init__()`, validate `EMR_S3_BUCKET` and non-equality with `S3_BUCKET_NAME` before S3 client init and force `self.public_domain = ""`; in `PrivateS3Storage.get_url()`, include `ResponseContentDisposition` and `ResponseContentType` in `Params` only when non-None.
- **Patch P4**: In `emr_attachment_service.py`, `_resolve_actor_identity` must emit `actor_type="doctor"` + `actor_id=current_doctor.id` for `OWNER` and `actor_type="staff"` + `actor_id=staff.id` for staff; `emr_attachments.py` routes must be sync `def`, and `DELETE /attachments/{id}` must merge `payload.delete_reason` (when provided) with query `delete_reason`.
- **Patch P5**: In `lib/api.ts`, `fetchEmrAttachmentBlob` must mirror `apiFetch` headers (`X-Request-ID`, `X-Session-ID`), 401 refresh + `AUTH_SESSION_EXPIRED_EVENT` on failure, `AUTH_FORBIDDEN_EVENT` on 403, and `ApiError` detail parsing; `deleteEmrAttachment` must omit `body` when `deleteReason === undefined`.

### Phasewise Acceptance Criteria
#### Phase 1: Isolated Private Storage Backend & Medical File Sanitizer
- AC-1.1 [P0] Config rejects overlapping `PRIVATE_STORAGE_LOCAL_DIR`/`STORAGE_LOCAL_DIR`, blank `PRIVATE_STORAGE_LOCAL_DIR` in local mode, `EMR_S3_BUCKET == S3_BUCKET_NAME`, TTL outside `[30, 300]`, and `PRIVATE_STORAGE_BACKEND="s3"` without bucket/keys, while preserving `STORAGE_BACKEND="s3"` tests without `EMR_S3_BUCKET` | `backend/app/core/config.py` `Settings.validate_production_security` | `pytest backend/tests/test_emr_private_storage.py`
- AC-1.2 [P0] `get_private_storage()`/`reset_private_storage()` maintain an independent singleton from `get_storage()`; `PrivateLocalStorage.get_url()` raises `NotImplementedError`, `_resolve_safe_path` blocks traversal, and `PrivateS3Storage` forces `EMR_S3_BUCKET`, `public_domain=""`, `ExpiresIn <= 300`, and `ResponseCacheControl="private, no-store"` | `backend/app/core/storage.py` | `pytest backend/tests/test_emr_private_storage.py`
- AC-1.3 [P0] `validate_and_sanitize_emr_attachment` accepts valid PDF/JPG/PNG/WEBP, preserves EXIF orientation via `exif_transpose` while stripping EXIF tags, rejects `>10 MB` with `413`, and rejects 0-byte, SVG/HTML/GIF, MIME-magic spoofs, and corrupted/truncated files with `400` | `backend/app/core/uploads.py` | `pytest backend/tests/test_emr_private_storage.py`
- AC-1.4 [P1] `sanitize_attachment_filename` strips traversal segments, control/CRLF chars, and quotes, clamps length `<= 180`, and falls back safely on empty names; existing `validate_and_sanitize_image` and `get_storage()` behavior passes unchanged | `backend/app/core/uploads.py`, `backend/tests/core/test_storage_and_containers.py` | `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`

#### Phase 2: EMR Attachment RBAC, Service, Schemas & Dedicated API Router
- AC-2.1 [P0] `can_delete_emr_attachment` and `can_list_encounter_attachments` enforce tenant isolation, `OWNER` anytime delete, `STAFF_DOCTOR` active-assigned-visit list (until `clinic_today` midnight) and own-today-draft delete, `TRIAGE`/`LAB_TECH` today-draft list and uploader-only delete, and `NONE` denial | `backend/app/core/emr_access.py` | `pytest backend/tests/test_emr_attachments.py`
- AC-2.2 [P0] Dedicated `/api/v1/emr` attachment routes enforce `require_tenant_scope` + `require_emr_attachment_uploader`, 10-active-files-per-encounter cap (freed on soft-delete), non-draft upload `400`/`403`, Owner-only non-draft delete requiring non-blank `delete_reason` (`400`), and cross-tenant `404` | `backend/app/api/routes/emr_attachments.py`, `backend/app/services/emr_attachment_service.py`, `backend/app/api/router.py` | `pytest backend/tests/test_emr_attachments.py`
- AC-2.3 [P0] Orphan storage cleanup deletes written object if DB commit fails; attachment responses omit `storage_key`; `GET /uploads/<storage_key>` returns `404`; stream downloads return `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`; presigned mode returns 5-min URL JSON on S3 and `400` on local | `backend/app/services/emr_attachment_service.py`, `backend/app/schemas/emr_attachments.py`, `backend/app/api/routes/emr_attachments.py` | `pytest backend/tests/test_emr_attachments.py`
- AC-2.4 [P1] `ATTACHMENT_UPLOADED`, `ATTACHMENT_DOWNLOADED`, and `ATTACHMENT_DELETED` rows in `audit_events` use valid `actor_type` (`"doctor"`/`"staff"`) and store UUIDs, `actor_role`, and enum/boolean flags only with zero PHI (`original_filename`, `title`, `delete_reason`, patient name) | `backend/app/services/emr_attachment_service.py` | `pytest backend/tests/test_emr_attachments.py` + full `pytest backend/tests`

#### Phase 3: Frontend Attachment API Client, CSP Support & Reusable Lightbox/Panel UI
- AC-3.1 [P0] `lib/api.ts` attachment helpers (`listEmrAttachments`, `uploadEmrAttachment`, `deleteEmrAttachment`, `fetchEmrAttachmentBlob`) use `credentials: "include"`, `retries = 0` on `POST`/`DELETE`, 401 refresh-retry parity, and parse `Content-Disposition`/`ApiError`; `next.config.mjs` `frame-src` includes `blob:` | `lib/api.ts`, `next.config.mjs` | `node scripts/test_emr_attachments_ui.mjs` + `npx tsc --noEmit`
- AC-3.2 [P0] `EmrAttachmentsPanel` and `EmrAttachmentLightbox` enforce client file/size guardrails (`10 MB`, PDF/JPG/PNG/WEBP), disable upload at `10/10` or non-`DRAFT`, gate Preview/Remove via `can_download`/`can_delete`, require non-blank `delete_reason` for non-draft deletes, abort in-flight blob fetches, and revoke `blob:` URLs on change/unmount | `components/emr/emrAttachmentConstants.ts`, `components/emr/EmrAttachmentLightbox.tsx`, `components/emr/EmrAttachmentsPanel.tsx` | `node scripts/test_emr_attachments_ui.mjs`
- AC-3.3 [P0] All new `components/emr/*` files pass SSOT brand/palette/hex checks in `SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES` and stay under 350 lines each; full test, lint, type-check, and production build gates pass | `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_emr_attachments_ui.mjs`, `package.json` | `npm test && npx tsc --noEmit && npm run lint && npm run build`

### Open Gaps / Assumptions
- None (Component 1 EMR foundation models, RLS policies, `emr_access.py`, `require_emr_attachment_uploader`, and `audit_service.py` are already present and verified; `VisitWorkspace` / `PatientChartView` wiring is intentionally deferred to Track D/E).

## Phase 1: Isolated Private Storage Backend & Medical File Sanitizer
- **Arch decisions**: Added isolated private storage config (`PRIVATE_STORAGE_BACKEND`, `PRIVATE_STORAGE_LOCAL_DIR`, `EMR_S3_BUCKET`, `EMR_PRESIGNED_URL_TTL_SECONDS`) validated in `Settings.validate_production_security`; added `PrivateLocalStorage`, `PrivateS3Storage`, and independent `get_private_storage()`/`reset_private_storage()` singleton; added `validate_and_sanitize_emr_attachment()` and `sanitize_attachment_filename()` in `uploads.py` preserving `Image.MAX_IMAGE_PIXELS = 4096 * 4096` and `validate_and_sanitize_image()`.
- **Files changed**: `backend/app/core/config.py`, `backend/app/core/storage.py`, `backend/app/core/uploads.py`, `backend/tests/test_emr_private_storage.py`.
- **Patterns followed**: `Settings` validation preserves legacy `STORAGE_BACKEND="s3"` tests without `EMR_S3_BUCKET` while failing closed in `PrivateS3Storage.__init__()`; `PrivateS3Storage.get_url()` caps `ExpiresIn <= 300`, forces `ResponseCacheControl="private, no-store"`, and omits `None` response params; image sanitizer enforces `width/height <= 8192` + `width*height <= 4096*4096`, `ImageOps.exif_transpose`, EXIF metadata clearing, MIME-magic parity, and PDF `%%EOF` check.
- **Contracts for next phase**: Phase 2 (`emr_attachment_service.py`) imports `get_private_storage`, `PrivateLocalStorage`, `PrivateS3Storage` from `app.core.storage` and `EMR_ATTACHMENT_MAX_BYTES`, `sanitize_attachment_filename`, `validate_and_sanitize_emr_attachment` from `app.core.uploads`.
- **Tests**: Not run in Phase 1 (deferred to QA); `python3 -m py_compile` passed on all 4 Phase 1 files.
- QA P1 R1 (FAIL): [CRITICAL] Required AC-1.3 test test_validate_emr_attachment_strips_exif_and_honors_orientation fails with TypeError in Pillow's exif.tobytes() because GPS rational coordinates in exif[0x8825] use (12, 1) tuples instead of float, Fraction, or IFDRational.; [MEDIUM] Minor edge-case test gaps: PrivateLocalStorage.__init__ does not test parent-of-STORAGE_LOCAL_DIR overlap (only equal and nested), and validate_and_sanitize_emr_attachment tests do not cover DecompressionBombError / total pixel cap.; [HIGH] Observed failing test not reported by QA: tests/test_emr_private_storage.py::test_validate_emr_attachment_strips_exif_and_honors_orientation | Tests: 55 passed, 1 failed: `tests/test_emr_private_storage.py::test_validate_emr_attachment_strips_exif_and_honors_orientation`

### Fix — Phase 1
- **RCA**: Pillow's `Image.Exif.tobytes()` (`TiffImagePlugin._limit_rational`) requires `float`, `Fraction`, or `IFDRational` for rational EXIF tags, causing `TypeError: bad operand type for abs(): 'tuple'` when `exif[0x8825]` GPS coordinates were constructed with `(12, 1)` integer tuples.
- **Fix**: Replaced `(int, int)` GPS rational tuples in `exif[0x8825]` with `fractions.Fraction` instances and asserted both input GPS presence and complete GPS IFD removal after sanitization.
- **Files**: `backend/tests/test_emr_private_storage.py`, `docs/features/plan-and-implement-emr-track-c-priva/plan-and-implement-emr-track-c-priva_progress.md`
- **Tests**: 17 passed (in `backend/tests/test_emr_private_storage.py`), 0 failed.
- QA P1 R2 (PASS): None | Tests: 26 passed
