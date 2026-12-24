# Execution Plan: EMR Track C — Private File Storage & EMR Attachments

## Architecture Overview

Track C builds on Component 1 EMR Foundation (`emr_attachments` table, migration `034_emr_foundation.py`, `backend/app/core/emr_access.py`, and `require_emr_attachment_uploader` in `backend/app/api/deps.py`) to deliver:
1. **Isolated Private Storage (`get_private_storage()`)**: Completely separate from public `/uploads` (`STORAGE_LOCAL_DIR`) and `S3_PUBLIC_CUSTOM_DOMAIN` (`S3_BUCKET_NAME`), backed by `PRIVATE_STORAGE_LOCAL_DIR` (unmounted) in local mode and `EMR_S3_BUCKET` (private bucket, 5-min max presigned URLs) in S3/R2 mode.
2. **Safe Medical File Sanitizer**: Streaming 10 MB cap, strict magic-byte validation for PDF/JPG/PNG/WEBP, EXIF orientation + metadata stripping via Pillow, and safe filename sanitization.
3. **Standalone Attachment API (`emr_attachments`)**: Dedicated service, schemas, and router under `/api/v1/emr` enforcing §2 RBAC (Admin, Staff Doctor, Receptionist/Nurse, Lab Tech, Pharmacist/Other), 10-files-per-encounter cap, draft soft-delete (and Admin anytime with reason), authenticated streaming / 5-min presigned URLs with `Cache-Control: private, no-store`, and PHI-free `audit_events` (UUIDs only).
4. **Reusable Prop-Driven UI (`EmrAttachmentsPanel` & `EmrAttachmentLightbox`)**: Typed API helpers in `lib/api.ts`, inline image/PDF lightbox viewer with `blob:` object URL cleanup, and role-aware upload/list/soft-delete panel ready for both `VisitWorkspace` and `PatientChartView`.

---

## Phase 1: Isolated Private Storage Backend & Medical File Sanitizer

### Files
- `backend/app/core/config.py` (modify)
- `backend/app/core/storage.py` (modify)
- `backend/app/core/uploads.py` (modify)
- `backend/tests/test_emr_private_storage.py` (create)

### Edge Cases
- `PRIVATE_STORAGE_LOCAL_DIR` equal to, nested inside, or parent of `STORAGE_LOCAL_DIR` → must raise `ValueError` at `Settings` validation and in `PrivateLocalStorage.__init__`.
- `EMR_S3_BUCKET` equal to `S3_BUCKET_NAME` (even with leading/trailing spaces) → must raise `ValueError` at `Settings` validation and in `PrivateS3Storage.__init__`.
- Existing tests instantiating `Settings(STORAGE_BACKEND="s3", S3_BUCKET_NAME="bucket", ...)` without `EMR_S3_BUCKET` → must continue passing when `PRIVATE_STORAGE_BACKEND` is unset; fail-closed validation triggers when `PRIVATE_STORAGE_BACKEND == "s3"` or when `get_private_storage()` is invoked in S3 mode without `EMR_S3_BUCKET`.
- `PrivateLocalStorage.get_url()` called accidentally → must raise `NotImplementedError` (never return `/uploads/...`).
- `PrivateS3Storage.get_url()` called with `expires_in > 300` or when `S3_PUBLIC_CUSTOM_DOMAIN` is configured → must ignore `S3_PUBLIC_CUSTOM_DOMAIN`, cap `ExpiresIn` at `300`, and include `ResponseCacheControl="private, no-store"`.
- Polyglot/spoofed files: SVG/HTML/EXE renamed to `.pdf` or `.jpg`, PNG bytes with `application/pdf` MIME, corrupted/truncated JPEG/PNG/WEBP, decompression bomb exceeding `Image.MAX_IMAGE_PIXELS`, empty 0-byte file, file exceeding `10 * 1024 * 1024` bytes (HTTP `413`).
- Phone-captured JPEG with EXIF GPS/camera tags and EXIF Orientation tag (e.g., rotated 90°/270°) → `ImageOps.exif_transpose` preserves visual orientation while Pillow re-encoding strips all EXIF metadata.
- Malicious filenames containing `../`, `\`, null bytes, CRLF (`\r\n`), or quotes → sanitized before DB storage and `Content-Disposition` rendering.
- Path traversal (`../../etc/passwd`) passed to `PrivateLocalStorage` → rejected by `_resolve_safe_path`.

### Planned Test Cases & Methods
- `unit`: `Settings` validation rejects overlapping `PRIVATE_STORAGE_LOCAL_DIR` / `STORAGE_LOCAL_DIR`, rejects `EMR_S3_BUCKET == S3_BUCKET_NAME`, rejects `EMR_PRESIGNED_URL_TTL_SECONDS` outside `[30, 300]`, rejects `PRIVATE_STORAGE_BACKEND="s3"` without `EMR_S3_BUCKET`, and preserves compatibility with existing `STORAGE_BACKEND="s3"` tests.
- `unit`: `PrivateLocalStorage` saves/reads/deletes in unmounted directory, blocks path traversal, and raises `NotImplementedError` on `get_url()`.
- `mock`: `PrivateS3Storage` (mocked boto3 client) uses `EMR_S3_BUCKET`, ignores `S3_PUBLIC_CUSTOM_DOMAIN`, never passes public ACL on `put_object`, caps `ExpiresIn <= 300`, and sets `ResponseCacheControl="private, no-store"` on `generate_presigned_url`.
- `unit`: `get_private_storage()` and `reset_private_storage()` maintain an independent singleton from `get_storage()` and fail closed when S3 mode lacks `EMR_S3_BUCKET`.
- `unit`: `validate_and_sanitize_emr_attachment()` accepts valid PDF (`%PDF-`), JPEG, PNG, and WEBP; strips EXIF GPS/Make/Model metadata while honoring EXIF orientation; rejects >10 MB with `413`; rejects 0-byte, SVG, HTML, GIF, spoofed MIME/magic bytes, and corrupted binaries with `400`.
- `unit`: `sanitize_attachment_filename()` strips path traversal, control/CRLF chars, and falls back cleanly on empty names.

### Tasks

#### Task 1.1: Private Storage Configuration & Startup Validation
- **Objective**: Add dedicated private EMR storage settings with fail-closed isolation validation.
- **Files**: `backend/app/core/config.py`
- **Expected Changes**:
  - Add settings fields alongside existing storage config:
    - `PRIVATE_STORAGE_BACKEND: str = ""` (empty inherits `STORAGE_BACKEND`; when set must be `"local"` or `"s3"`).
    - `PRIVATE_STORAGE_LOCAL_DIR: str = "private_emr_storage"`.
    - `EMR_S3_BUCKET: str = ""`.
    - `EMR_PRESIGNED_URL_TTL_SECONDS: int = 300`.
  - In `Settings.validate_production_security()`:
    - Validate `PRIVATE_STORAGE_BACKEND` (if non-empty) is `"local"` or `"s3"`.
    - Validate `30 <= self.EMR_PRESIGNED_URL_TTL_SECONDS <= 300`.
    - Resolve `STORAGE_LOCAL_DIR` and `PRIVATE_STORAGE_LOCAL_DIR` via `Path(...).resolve()`; raise `ValueError` if equal or if either `is_relative_to` the other.
    - If both `EMR_S3_BUCKET` and `S3_BUCKET_NAME` are non-empty and match after `.strip()`, raise `ValueError`.
    - If `PRIVATE_STORAGE_BACKEND.lower() == "s3"`, require non-empty `EMR_S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`.
- **Dependencies**: None (parallelizable with Task 1.3).
- **Acceptance Criteria**: All invalid overlap/bucket/TTL configs raise `ValueError`; existing `Settings` tests remain unaffected.
- **Required Tests**: Config validation `unit` tests in `backend/tests/test_emr_private_storage.py`.

#### Task 1.2: `PrivateLocalStorage`, `PrivateS3Storage`, and `get_private_storage()`
- **Objective**: Provide a strictly isolated private storage backend that can never leak files through `/uploads` or `S3_PUBLIC_CUSTOM_DOMAIN`.
- **Files**: `backend/app/core/storage.py`
- **Expected Changes**:
  - Add `PrivateLocalStorage(LocalStorage)`:
    - Defaults `base_dir` to `settings.PRIVATE_STORAGE_LOCAL_DIR`.
    - Verifies `self.base_dir` does not equal or overlap `Path(settings.STORAGE_LOCAL_DIR).resolve()`.
    - Overrides `get_url()` to raise `NotImplementedError("Private local storage files must be served via authenticated streaming.")`.
  - Add `PrivateS3Storage(S3Storage)`:
    - Accepts explicit `bucket_name` (defaults to `settings.EMR_S3_BUCKET`); raises `ValueError` if empty or equal to `settings.S3_BUCKET_NAME`.
    - Hardcodes `self.public_domain = ""` (never reads `S3_PUBLIC_CUSTOM_DOMAIN`).
    - Overrides `get_url(self, file_path: str, expires_in: int = 300, response_content_disposition: Optional[str] = None, response_content_type: Optional[str] = None) -> str` to cap `ExpiresIn = min(max(1, expires_in), min(settings.EMR_PRESIGNED_URL_TTL_SECONDS, 300))` and include `ResponseCacheControl="private, no-store"` (plus optional `ResponseContentDisposition` and `ResponseContentType`).
  - Add `_private_storage_instance: Optional[BaseStorage] = None`, `get_private_storage() -> BaseStorage`, and `reset_private_storage() -> None`.
  - Resolve effective backend via `(settings.PRIVATE_STORAGE_BACKEND or settings.STORAGE_BACKEND).lower()`; instantiate `PrivateS3Storage` for `"s3"` and `PrivateLocalStorage` for `"local"`.
- **Dependencies**: Depends on Task 1.1.
- **Acceptance Criteria**: `get_private_storage()` is completely separate from `get_storage()`; local mode never returns `/uploads/...`; S3 mode always uses `EMR_S3_BUCKET` and capped presigned URLs.
- **Required Tests**: `unit` and `mock` storage tests in `backend/tests/test_emr_private_storage.py`.

#### Task 1.3: Medical File Magic-Byte Validator, EXIF Stripper & Filename Sanitizer
- **Objective**: Enforce safe medical file validation (PDF/JPG/PNG/WEBP, 10 MB cap, EXIF removal, safe filenames) without altering existing avatar validation.
- **Files**: `backend/app/core/uploads.py`
- **Expected Changes**:
  - Add constants `EMR_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024` and `EMR_ATTACHMENT_MAX_DIMENSION_PX = 8192`.
  - Add `sanitize_attachment_filename(raw_filename: Optional[str], fallback_ext: str) -> str` that strips directory components, control/CRLF/quote chars, collapses unsafe chars, limits length to 180 chars, and ensures a safe filename with `fallback_ext`.
  - Add `validate_and_sanitize_emr_attachment(file: UploadFile, max_bytes: int = EMR_ATTACHMENT_MAX_BYTES) -> Tuple[bytes, str, str]`:
    - Streams in 64 KB chunks; raises `413` if `total_read > max_bytes`, `400` if `total_read == 0`.
    - Inspects leading magic bytes:
      - PDF (`raw_bytes.startswith(b"%PDF-")`): validates declared MIME (if present and non-empty, must be `application/pdf` or `application/octet-stream`), validates basic PDF header/EOF marker, returns `(raw_bytes, ".pdf", "application/pdf")`.
      - Images: checks magic bytes for JPEG (`\xff\xd8\xff`), PNG (`\x89PNG\r\n\x1a\n`), or WEBP (`raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP"`). Rejects all other types (SVG, HTML, GIF, etc.) with `400`.
      - Runs Pillow `verify()`, reopens, checks dimensions `<= EMR_ATTACHMENT_MAX_DIMENSION_PX`, applies `ImageOps.exif_transpose(img)`, converts mode safely, and re-encodes without EXIF metadata (`JPEG` quality=90, `PNG` optimize=True, `WEBP` quality=90).
    - Returns `(sanitized_bytes, safe_ext, canonical_mime)`.
- **Dependencies**: None (parallelizable with Task 1.1).
- **Acceptance Criteria**: Valid PDF/JPG/PNG/WEBP pass; EXIF tags are stripped; spoofed/oversized/corrupted files return exact 400/413 HTTP errors.
- **Required Tests**: `unit` sanitizer & filename tests in `backend/tests/test_emr_private_storage.py`.

---

## Phase 2: EMR Attachment RBAC, Service, Schemas & Dedicated API Router

### Files
- `backend/app/core/emr_access.py` (modify)
- `backend/app/schemas/emr_attachments.py` (create)
- `backend/app/services/emr_attachment_service.py` (create)
- `backend/app/api/routes/emr_attachments.py` (create)
- `backend/app/api/router.py` (modify)
- `backend/tests/test_emr_attachments.py` (create)

### Edge Cases
- **10-files-per-encounter limit**: Uploading an 11th non-deleted attachment to an encounter must fail with `400`; soft-deleting 1 attachment frees a slot so a new upload succeeds (count filters `deleted_at IS NULL`). Lock the encounter row (`with_for_update()` on Postgres) before counting to prevent race conditions.
- **Orphaned file cleanup**: If DB commit fails after `private_storage.save_file(...)`, delete the written storage object in `except` before re-raising.
- **Non-draft encounters**:
  - Uploading to a `LOCKED`, `AMENDED`, or `VOIDED` encounter must fail (`400` for authorized roles, `403` for unauthorized roles).
  - Soft-deleting on a non-`DRAFT` encounter is allowed ONLY for `OWNER` (Admin) and requires a non-empty `delete_reason` (`400` if omitted/blank); Staff Doctor, Triage, and Lab Tech receive `403`.
- **Uploader-only draft removal & verification**: On today's `DRAFT` encounter, Receptionist/Nurse and Lab Tech can upload, download/preview, and soft-delete ONLY attachments they uploaded (`uploaded_by_id == current_staff.id`), and receive `403` when attempting to download or delete another user's attachment or any attachment on a past/future visit date.
- **Clinic-timezone "today" boundary**: A UTC timestamp that is yesterday/tomorrow in UTC but "today" in `tenant.timezone` (e.g., `Asia/Kolkata`) must follow `get_clinic_today(tenant)`, never server UTC.
- **Staff Doctor active assigned visit boundary**: Staff Doctor can download past encounter attachments for a patient ONLY while they have an active assigned visit for that patient on `clinic_today` (including after locking today's visit until clinic midnight), and can upload/delete ONLY on their own `attending_staff_id` today's `DRAFT`.
- **Cross-tenant isolation**: Clinic A accessing Clinic B's `encounter_id` or `attachment_id` must receive `404` (never leak existence).
- **Soft-deleted attachments**: Downloading or re-deleting an already soft-deleted attachment must return `404`.
- **Static `/uploads` isolation**: Requesting `/uploads/<storage_key>` via FastAPI `TestClient` must return `404`.
- **PHI-free audit events**: `audit_events.metadata_json` for `ATTACHMENT_UPLOADED`, `ATTACHMENT_DELETED`, and `ATTACHMENT_DOWNLOADED` must contain ONLY UUIDs (`attachment_id`, `encounter_id`, `patient_id`), `actor_role`, `category` (enum), and booleans/counts — NEVER `original_filename`, `title`, `delete_reason`, or patient names.
- **Presigned vs stream download**: `mode=stream` (default) streams bytes with `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, and `Content-Disposition: inline|attachment; filename="..."`. `mode=presigned` returns `200` JSON with 5-min presigned URL and `Cache-Control: private, no-store` on `PrivateS3Storage`, and `400` when private storage is local.
- **Never expose `storage_key`**: API responses must never include internal storage keys or filesystem paths.

### Planned Test Cases & Methods
- `unit`: `can_delete_emr_attachment` and `can_list_encounter_attachments` across all 5 roles (`OWNER`, `STAFF_DOCTOR`, `TRIAGE`, `LAB_TECH`, `NONE`), draft vs locked, uploader vs non-uploader, today vs non-today, and cross-tenant boundaries.
- `integration`: Full upload → list → stream download → soft-delete lifecycle via `TestClient` against isolated SQLite DB and `tmp_path` `PrivateLocalStorage`, asserting `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, EXIF stripped in downloaded bytes, and `GET /uploads/<key>` returns `404`.
- `integration`: Full 5-role RBAC matrix on `POST /encounters/{id}/attachments`, `GET /encounters/{id}/attachments`, `DELETE /attachments/{id}`, and `GET /attachments/{id}/download` (including Lab Tech on today's draft, Staff Doctor on active assigned visit vs unassigned patient, Receptionist/Nurse uploader-only delete/download, Pharmacist/Billing `403`, and Owner non-draft delete requiring `delete_reason`).
- `integration`: Validation enforcement — magic-byte spoof rejection (`400`), >10 MB rejection (`413`), 11th file rejection (`400`), soft-delete freeing slot for 11th upload, and cross-tenant `404` isolation.
- `integration`: Audit log verification — `ATTACHMENT_UPLOADED`, `ATTACHMENT_DOWNLOADED`, and `ATTACHMENT_DELETED` rows exist in `audit_events` with UUIDs only and zero PHI (no filename, title, patient name, or reason text).
- `mock`: `GET /api/v1/emr/attachments/{id}/download?mode=presigned` with mocked `PrivateS3Storage` returns 5-min presigned URL JSON + `Cache-Control: private, no-store`, never containing `S3_PUBLIC_CUSTOM_DOMAIN`.

### Tasks

#### Task 2.1: Add Delete & List Access Predicates to `emr_access.py`
- **Objective**: Centralize attachment soft-delete and list RBAC rules in the EMR access SSOT module.
- **Files**: `backend/app/core/emr_access.py`
- **Expected Changes**:
  - Add `can_delete_emr_attachment(current_doctor: Doctor, attachment: EmrAttachment, encounter: EmrEncounter, clinic_today: date) -> bool`:
    - Rejects if `attachment.deleted_at is not None`, `attachment.encounter_id != encounter.id`, or tenant mismatch.
    - `OWNER` → `True`.
    - `STAFF_DOCTOR` → `encounter.status == "DRAFT"` and `encounter.visit_date == clinic_today` and `encounter.attending_staff_id == staff_id`.
    - `TRIAGE` / `LAB_TECH` → `encounter.status == "DRAFT"` and `encounter.visit_date == clinic_today` and `attachment.uploaded_by_id == staff_id`.
    - Otherwise `False`.
  - Add `can_list_encounter_attachments(db: Session, current_doctor: Doctor, encounter: EmrEncounter, clinic_today: date) -> bool`:
    - Rejects tenant mismatch.
    - `OWNER` → `True`.
    - `STAFF_DOCTOR` → `has_active_assigned_visit(db, encounter.tenant_id, staff_id, encounter.patient_id, clinic_today)`.
    - `TRIAGE` / `LAB_TECH` → `encounter.status == "DRAFT"` and `encounter.visit_date == clinic_today`.
    - Otherwise `False`.
- **Dependencies**: None (parallelizable with Task 2.2).
- **Acceptance Criteria**: Pure functions with zero side effects matching PRD §2 & §7 rules.
- **Required Tests**: `unit` RBAC matrix tests in `backend/tests/test_emr_attachments.py`.

#### Task 2.2: Create Pydantic Schemas for EMR Attachments
- **Objective**: Define strict request/response contracts excluding internal `storage_key`.
- **Files**: `backend/app/schemas/emr_attachments.py`
- **Expected Changes**:
  - Define `EmrAttachmentCategory = Literal["LAB_REPORT", "SCAN_IMAGING", "OLD_PRESCRIPTION", "DISCHARGE_SUMMARY", "OTHER"]`.
  - Define `EmrAttachmentResponse` (`id`, `encounter_id`, `patient_id`, `category`, `title`, `original_filename`, `mime_type`, `file_size_bytes`, `uploaded_by_id`, `uploaded_by_role`, `created_at`, `can_download`, `can_delete`).
  - Define `EmrAttachmentListResponse` (`items`, `total`, `max_attachments`).
  - Define `EmrAttachmentDeleteRequest` (`delete_reason: Optional[str] = Field(default=None, max_length=500)`).
  - Define `EmrAttachmentDeleteResponse` (`id`, `encounter_id`, `deleted_at`, `delete_reason`).
  - Define `EmrAttachmentPresignedResponse` (`url`, `expires_in`, `mime_type`, `filename`, `delivery: Literal["presigned"] = "presigned"`).
- **Dependencies**: None (parallelizable with Task 2.1).
- **Acceptance Criteria**: Schemas serialize `EmrAttachment` cleanly and never expose `storage_key`.
- **Required Tests**: Covered by `integration` tests in `backend/tests/test_emr_attachments.py`.

#### Task 2.3: Implement `emr_attachment_service.py`
- **Objective**: Implement tenant-scoped, RBAC-enforced upload, list, soft-delete, and download preparation with PHI-free auditing and orphan cleanup.
- **Files**: `backend/app/services/emr_attachment_service.py`
- **Expected Changes**:
  - Constants: `MAX_ATTACHMENTS_PER_ENCOUNTER = 10`, `ALLOWED_ATTACHMENT_CATEGORIES`.
  - Helper `_resolve_actor_identity(current_doctor)` returning `(actor_id, actor_type, actor_role_label, emr_role)` and `_get_tenant_and_today(db, current_doctor)`.
  - `list_encounter_attachments(db, current_doctor, encounter_id) -> EmrAttachmentListResponse`:
    - Sets RLS tenant context, loads encounter by `(id, tenant_id)` (`404` if missing), checks `can_list_encounter_attachments` (`403` if denied), queries non-deleted attachments ordered by `created_at ASC`, computes per-item `can_download` and `can_delete`.
  - `upload_encounter_attachment(db, current_doctor, encounter_id, file, category, title, request) -> EmrAttachmentResponse`:
    - Validates `category` in `ALLOWED_ATTACHMENT_CATEGORIES` (`400`), trims `title` (max 200 chars).
    - Loads encounter scoped by `tenant_id` (`404`); if encounter is not `DRAFT`, checks role first (`403` for unauthorized roles, `400` for non-draft encounter); enforces `can_upload_encounter_attachment` (`403`).
    - Locks encounter row (`with_for_update()` when dialect is PostgreSQL), counts active (`deleted_at IS NULL`) attachments; raises `400` if `>= 10`.
    - Calls `validate_and_sanitize_emr_attachment(file)` and `sanitize_attachment_filename(file.filename, ext)`.
    - Generates UUID `attachment_id` and key `emr/{tenant_id}/{patient_id}/{encounter_id}/{attachment_id}{ext}`.
    - Saves to `get_private_storage().save_file(sanitized_bytes, storage_key, content_type=canonical_mime)`.
    - Inserts `EmrAttachment`, records PHI-free `ATTACHMENT_UPLOADED` audit event via `record_audit_event`, commits; on exception after storage write, deletes `storage_key` from private storage before re-raising.
  - `soft_delete_attachment(db, current_doctor, attachment_id, delete_reason, request) -> EmrAttachmentDeleteResponse`:
    - Loads non-deleted attachment + encounter scoped by `tenant_id` (`404` if missing/deleted).
    - Enforces `can_delete_emr_attachment` (`403`).
    - If `encounter.status != "DRAFT"`, requires non-empty trimmed `delete_reason` (`400`).
    - Sets `deleted_at`, `deleted_by_id`, `delete_reason`; records PHI-free `ATTACHMENT_DELETED` audit event (UUIDs + `actor_role` + `has_reason` only); commits.
  - `prepare_attachment_download(db, current_doctor, attachment_id, request) -> Tuple[EmrAttachment, BaseStorage]`:
    - Loads non-deleted attachment + encounter scoped by `tenant_id` (`404`).
    - Enforces `can_download_emr_attachment` (`403`).
    - Records PHI-free `ATTACHMENT_DOWNLOADED` audit event (UUIDs + `actor_role`); commits.
    - Returns `(attachment, get_private_storage())`.
- **Dependencies**: Depends on Phase 1, Task 2.1, Task 2.2.
- **Acceptance Criteria**: All invariants (tenant scope, RBAC, 10-file limit, orphan cleanup, PHI-free audit) enforced cleanly in service layer.
- **Required Tests**: `integration` and `mock` tests in `backend/tests/test_emr_attachments.py`.

#### Task 2.4: Create Dedicated `emr_attachments.py` Router & Register in `api_router`
- **Objective**: Expose attachment endpoints in a standalone router with strict security headers and dual stream/presigned download support.
- **Files**: `backend/app/api/routes/emr_attachments.py`, `backend/app/api/router.py`
- **Expected Changes**:
  - Create `router = APIRouter(prefix="/emr", tags=["emr-attachments"])` with:
    - `GET /encounters/{encounter_id}/attachments` → `list_encounter_attachments` (depends on `require_emr_attachment_uploader`).
    - `POST /encounters/{encounter_id}/attachments` (status `201`) → `upload_encounter_attachment` accepting `file: UploadFile = File(...)`, `category: str = Form("OTHER")`, `title: Optional[str] = Form(None)` (depends on `require_emr_attachment_uploader`).
    - `DELETE /attachments/{attachment_id}` → `soft_delete_attachment` accepting optional `payload: Optional[EmrAttachmentDeleteRequest] = Body(default=None)` or `delete_reason: Optional[str] = Query(default=None, max_length=500)` (depends on `require_emr_attachment_uploader`).
    - `GET /attachments/{attachment_id}/download` → `prepare_attachment_download` with `disposition: Literal["inline", "attachment"] = Query("inline")` and `mode: Literal["stream", "presigned"] = Query("stream")`:
      - When `mode == "presigned"`: verifies `isinstance(storage, PrivateS3Storage)` (`400` otherwise), generates 5-min presigned URL with `ResponseContentDisposition` and `ResponseContentType`, returns `JSONResponse` with `Cache-Control: private, no-store`.
      - When `mode == "stream"`: fetches bytes via `storage.get_file(attachment.storage_key)` (`404` if missing), returns `Response` with `media_type=attachment.mime_type or "application/octet-stream"` and headers `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Content-Disposition: {disposition}; filename="{safe_name}"`.
  - Register `emr_attachments.router` in `backend/app/api/router.py` with `dependencies=[Depends(require_tenant_scope)]`.
- **Dependencies**: Depends on Task 2.3.
- **Acceptance Criteria**: All 4 routes mounted under `/api/v1/emr/*`, tenant-scoped, returning exact status codes and `Cache-Control: private, no-store`.
- **Required Tests**: Full `backend/tests/test_emr_attachments.py` suite.

---

## Phase 3: Frontend Attachment API Client, CSP Support & Reusable Lightbox/Panel UI

### Files
- `lib/api.ts` (modify)
- `next.config.mjs` (modify)
- `components/emr/emrAttachmentConstants.ts` (create)
- `components/emr/EmrAttachmentLightbox.tsx` (create)
- `components/emr/EmrAttachmentsPanel.tsx` (create)
- `scripts/test_subdomain_config_ssot.mjs` (modify)
- `scripts/test_emr_attachments_ui.mjs` (create)
- `package.json` (modify)

### Edge Cases
- **Memory leak prevention**: `EmrAttachmentLightbox` must revoke `URL.createObjectURL(blob)` in effect cleanup and on attachment change/unmount.
- **Stale async fetch race**: Switching attachments rapidly or closing lightbox mid-fetch must abort the in-flight request via `AbortController` and ignore stale results.
- **CSP compatibility**: `next.config.mjs` `frame-src` must allow `blob:` so inline PDF `<iframe src={blobUrl}>` renders without CSP violations in production.
- **No auto-retry on mutations**: `uploadEmrAttachment` (`POST`) and `deleteEmrAttachment` (`DELETE`) use `apiFetch` (which enforces `retries = 0` on mutations), preserving user form state on failure.
- **Authenticated binary fetch + 401 refresh**: `fetchEmrAttachmentBlob` must send `credentials: "include"`, use `AbortController` timeout, and handle 401 refresh-retry identically to `apiFetch`, without logging any PHI (UUID/endpoint only).
- **Client-side guardrails**: Reject unsupported MIME/extensions or files >10 MB in `EmrAttachmentsPanel` before network upload, and disable upload UI when `attachments.length >= maxAttachments` or `encounterStatus !== "DRAFT"`.
- **Admin non-draft delete UX**: When `encounterStatus !== "DRAFT"` and `item.can_delete` is true, require a non-empty deletion reason before calling `deleteEmrAttachment`.
- **Design System & SSOT compliance**: Zero raw `#hex` colors, zero off-theme Tailwind palettes (`blue-*`, `emerald-*`, `teal-*`, `cyan-*`, `sky-*`, `indigo-*`), zero hardcoded brand strings; reuse `Modal`, `Badge`, `StatusBanner` from `components/ui/`.

### Planned Test Cases & Methods
- `unit`: `validateEmrAttachmentClientFile` accepts PDF/JPG/PNG/WEBP <= 10 MB, rejects > 10 MB and unsupported types (SVG/GIF/TXT); `formatAttachmentFileSize` formats B/KB/MB accurately.
- `mock`: `lib/api.ts` helpers (`listEmrAttachments`, `uploadEmrAttachment`, `deleteEmrAttachment`, `fetchEmrAttachmentBlob`) send expected HTTP methods, `FormData` fields, `credentials: "include"`, and parse responses/errors cleanly without retrying `POST`/`DELETE`.
- `unit`: `EmrAttachmentsPanel` SSR render assertions across role/status states:
  - Draft + `canUpload=true` renders upload dropzone, category select, title input, and `X / 10` counter.
  - Draft + `attachments.length === 10` hides/disables upload controls and shows limit notice.
  - Locked encounter + `canUpload=false` hides upload form while keeping Preview button for `can_download=true` items and Remove button for `can_delete=true` items.
  - Items with `can_download=false` omit Preview button; items with `can_delete=false` omit Remove button.
- `unit`: `EmrAttachmentLightbox` SSR render assertions for open/closed states, image vs PDF metadata display, and accessible dialog attributes.
- `integration`: `npm run test:subdomains` passes with all new `components/emr/*` files registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`.

### Tasks

#### Task 3.1: Add Typed EMR Attachment Helpers to `lib/api.ts` & Enable `blob:` PDF Frame CSP
- **Objective**: Expose typed attachment CRUD + authenticated binary blob fetching in `lib/api.ts` and permit `blob:` frames in `next.config.mjs`.
- **Files**: `lib/api.ts`, `next.config.mjs`
- **Expected Changes**:
  - In `lib/api.ts`:
    - Export `EmrAttachmentCategory`, `EmrAttachmentItem`, `EmrAttachmentListResponse`, `EmrAttachmentDeleteResponse`.
    - Export `listEmrAttachments(encounterId: string): Promise<EmrAttachmentListResponse>` (`GET /api/v1/emr/encounters/${encounterId}/attachments`, `requireAuth: true`).
    - Export `uploadEmrAttachment(encounterId: string, payload: { file: File; category: EmrAttachmentCategory; title?: string }): Promise<EmrAttachmentItem>` (`POST` `FormData` with `file`, `category`, optional `title`, `requireAuth: true`).
    - Export `deleteEmrAttachment(attachmentId: string, deleteReason?: string): Promise<EmrAttachmentDeleteResponse>` (`DELETE /api/v1/emr/attachments/${attachmentId}`, optional JSON body `{ delete_reason }`, `requireAuth: true`).
    - Export `fetchEmrAttachmentBlob(attachmentId: string, options?: { disposition?: "inline" | "attachment"; signal?: AbortSignal }): Promise<{ blob: Blob; contentType: string; filename: string }>` using `fetchWithTimeout`, `credentials: "include"`, 401 refresh-retry, and `ApiError` parsing on non-OK responses.
  - In `next.config.mjs`:
    - Update `frame-src` CSP directive from `"frame-src 'self' https://accounts.google.com"` to `"frame-src 'self' blob: https://accounts.google.com"`.
- **Dependencies**: Depends on Phase 2 API contracts (parallelizable with Task 3.2).
- **Acceptance Criteria**: All helpers type-check cleanly, respect `GET`-only retry rules, and support authenticated inline preview & download.
- **Required Tests**: `mock` API tests in `scripts/test_emr_attachments_ui.mjs`.

#### Task 3.2: Create `emrAttachmentConstants.ts`, `EmrAttachmentLightbox.tsx`, and `EmrAttachmentsPanel.tsx`
- **Objective**: Build modular, prop-driven, theme-compliant EMR attachment UI components (<350 lines each) reusable in `VisitWorkspace` and `PatientChartView`.
- **Files**: `components/emr/emrAttachmentConstants.ts`, `components/emr/EmrAttachmentLightbox.tsx`, `components/emr/EmrAttachmentsPanel.tsx`
- **Expected Changes**:
  - `emrAttachmentConstants.ts`: Category labels/options, `EMR_ATTACHMENT_MAX_BYTES` (`10 * 1024 * 1024`), `EMR_ATTACHMENT_MAX_COUNT` (`10`), `EMR_ATTACHMENT_ACCEPT` (`".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"`), `validateEmrAttachmentClientFile(file)`, `formatAttachmentFileSize(bytes)`, `isPdfAttachment(mimeType, filename)`.
  - `EmrAttachmentLightbox.tsx`:
    - Uses `Modal` from `@/components/ui/Modal` (`maxWidth="xl"`) and `StatusBanner` for errors.
    - Fetches blob via `fetchBlob ?? fetchEmrAttachmentBlob` with `AbortController`, manages `objectUrl` lifecycle with `URL.revokeObjectURL` cleanup.
    - Renders `<img>` (with zoom in/out toggle) for images and `<iframe src={objectUrl} className="w-full h-[70vh] rounded-xl border border-hospital-border" />` for PDFs, plus a Download button triggering a client download from the fetched blob.
  - `EmrAttachmentsPanel.tsx`:
    - Prop-driven interface (`encounterId`, `encounterStatus`, `attachments`, `canUpload`, `isAdmin`, `maxAttachments`, `isLoading`, `onUploaded`, `onDeleted`, `onRefresh`, optional `uploadFn`/`deleteFn`/`fetchBlobFn`).
    - Upload section (shown when `canUpload && encounterStatus === "DRAFT"`): category `<select>`, optional title `<input>` (`h-10`), file dropzone/input, client validation, Upload button, disabled/banner state at `10/10` limit.
    - Attachment list: category `Badge`, title/filename, size, uploader role & timestamp, Preview button (`item.can_download` → opens `EmrAttachmentLightbox`), Remove button (`item.can_delete` → inline confirmation, requiring `delete_reason` when `encounterStatus !== "DRAFT"`).
    - Optional Refresh button when `onRefresh` is supplied.
- **Dependencies**: Depends on Task 3.1.
- **Acceptance Criteria**: Components use only `brand-*`/`hospital-*`/`amber-*`/`rose-*` tokens, reuse `components/ui/*` primitives, stay under 350 lines each, and handle all loading/error/empty/limit states cleanly.
- **Required Tests**: `unit` render & helper tests in `scripts/test_emr_attachments_ui.mjs`.

#### Task 3.3: SSOT Registration, Frontend Test Suite & Full Repo Verification
- **Objective**: Wire new EMR components into SSOT guardrails and `npm test`, and verify the entire repository passes.
- **Files**: `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_emr_attachments_ui.mjs`, `package.json`
- **Expected Changes**:
  - Add `components/emr/emrAttachmentConstants.ts`, `components/emr/EmrAttachmentLightbox.tsx`, and `components/emr/EmrAttachmentsPanel.tsx` to `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.
  - Create `scripts/test_emr_attachments_ui.mjs` testing constants/validation, `lib/api.ts` attachment helpers (with mocked `fetch`), and SSR rendering of `EmrAttachmentsPanel` and `EmrAttachmentLightbox`.
  - Update `package.json` `"test:emr"` script to run `node scripts/test_emr_role_helpers.mjs && node scripts/test_emr_attachments_ui.mjs`.
- **Dependencies**: Depends on Task 3.2.
- **Acceptance Criteria**:
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` passes.
  - `npm test` (including `test:emr` and `test:subdomains`) passes.
  - `npx tsc --noEmit`, `npm run lint`, and `npm run build` pass cleanly.
- **Required Tests**: `scripts/test_emr_attachments_ui.mjs` + full repo verification commands.
