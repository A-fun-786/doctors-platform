# Feature Issues: make implementation plan to implement /Users/...

- [DEFERRED] [LOW] `[feat:make-implementation-plan-to-implemen:06cc2cc4]` (Phase 1): _compare_inventory_metadata in backend/tests/test_migrations_populated.py duplicates the inv_tables and _only_inventory_objects filter defined inline in test_sqlite_head_matches_inventory_metadata_and_constraints.
- [DEFERRED] [LOW] `[feat:make-implementation-plan-to-implemen:d47cacd5]` (Phase 2): In _resolve_actor (backend/app/services/inventory_service.py:180), `(staff.role or "Staff")[:50]` does not strip whitespace, so a whitespace-only role string would persist as blank spaces instead of falling back to "Staff".
- [DEFERRED] [LOW] `[feat:make-implementation-plan-to-implemen:239512a4]` (Phase 2): `_resolve_actor` uses `(staff.role or "Staff")[:50]` without stripping whitespace, so a whitespace-only role string would persist blank spaces instead of falling back to `"Staff"`.
