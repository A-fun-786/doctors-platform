# Feature Issues: Plan and implement EMR Track C: Private File ...

- [DEFERRED] [MEDIUM] `[feat:plan-and-implement-emr-track-c-priva:35844205]` (Phase 1): Minor edge-case test gaps: PrivateLocalStorage.__init__ does not test parent-of-STORAGE_LOCAL_DIR overlap (only equal and nested), and validate_and_sanitize_emr_attachment tests do not cover DecompressionBombError / total pixel cap.
- [DEFERRED] [MEDIUM] `[feat:plan-and-implement-emr-track-c-priva:3eee211f]` (Phase 2): `list_encounter_attachments` invokes `can_download_emr_attachment` per attachment in a loop, causing N+1 `has_active_assigned_visit` DB queries (up to 10x) for `STAFF_DOCTOR` callers even though encounter-level active-visit access was already verified.
