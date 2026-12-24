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
