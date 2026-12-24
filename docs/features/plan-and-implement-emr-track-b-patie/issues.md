# Feature Issues: Plan and implement EMR Track B: Patient Regis...

- [DEFERRED] [MEDIUM] `[feat:plan-and-implement-emr-track-b-patie:ec30e049]` (Phase 1): Minor same-tenant patient existence oracle: `get_patient_detail` and `update_patient` query `Patient` and return `404` before rejecting unauthorized roles (`LAB_TECH`, `PHARMACIST`) with `403`, allowing those roles to distinguish existing vs. nonexistent patient UUIDs within their clinic.
- [DEFERRED] [LOW] `[feat:plan-and-implement-emr-track-b-patie:9570607f]` (Phase 1): In `get_patient_detail`, calling `record_audit_event(..., commit=True)` before `_build_patient_detail_response` expires `patient` and triggers an extra reload query; also `status.HTTP_422_UNPROCESSABLE_ENTITY` emits a Starlette deprecation warning.
