# Feature Issues: Plan and implement EMR Track A: Clinic EMR Se...

- [DEFERRED] [LOW] `[feat:plan-and-implement-emr-track-a-clini:4dc9dc29]` (Phase 1): normalize_optional_credential logic is duplicated between backend/app/schemas/profile.py and backend/app/schemas/staff.py.
- [DEFERRED] [LOW] `[feat:plan-and-implement-emr-track-a-clini:bf46dadb]` (Phase 1): New explicit-null EMR guard uses deprecated status.HTTP_422_UNPROCESSABLE_ENTITY (consistent with existing line 206, triggers StarletteDeprecationWarning).
- [DEFERRED] [LOW] `[feat:plan-and-implement-emr-track-a-clini:4c6cadb5]` (Phase 2): The `AC-2.3` check in `scripts/test_staff_tab_suite.mjs` names role-switch clearing in its title but does not assert the role-switch clearing logic in `StaffTab.tsx` (though the implementation itself clears both fields correctly).
