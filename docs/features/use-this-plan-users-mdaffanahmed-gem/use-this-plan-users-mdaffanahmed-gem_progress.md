# Progress: use this plan /Users/mdaffanahmed/.gemini/ant...

Plan: `docs/features/use-this-plan-users-mdaffanahmed-gem/00_execution_plan.md`

## Phase 1: Data Layer, Migration & Seed
- **Done:**
  - Extended `StaffMember` with `can_manage_inventory` (`Boolean`, `nullable=False`, `server_default=false()`).
  - Created `backend/app/models/inventory.py` (`InventoryCatalogueItem`, `InventoryItem`, `InventoryBatch`, `InventoryTransaction`, plus `INVENTORY_CATEGORIES`, `INVENTORY_UNITS`, `INVENTORY_TRANSACTION_TYPES` SSOT constants) and exported all models in `backend/app/models/__init__.py`.
  - Created `backend/app/data/inventory_catalogue_seed.json` (209 curated India NLEM 2022 outpatient medicines and clinic supplies using the 5 categories and 11 PRD units) and idempotent `seed_global_catalogue` / `load_catalogue_seed_entries` / `build_catalogue_search_text` in `backend/app/services/inventory_seed.py`.
  - Created Alembic migration `032_inventory_management.py` (`revises: 031_rls_cross_tenant_helpers`) adding `staff_members.can_manage_inventory`, the 4 inventory tables, indexes, `CHECK` constraints, PostgreSQL `ENABLE/FORCE ROW LEVEL SECURITY` + `tenant_isolation` policies on `inventory_items`, `inventory_batches`, and `inventory_transactions`, and online idempotent catalogue seeding.
  - Updated `RLS_TENANT_TABLES` (and parameterized `verify_rls_setup` table query) in `scripts/provision_rls_app_user.py` and added inventory RLS coverage in `backend/tests/test_rls_postgres.py` + DDL/metadata/constraint/seed tests in `backend/tests/test_migrations_populated.py`.
- **Key Choices / Contracts for Phase 2:**
  - `InventoryItem`, `InventoryBatch`, and `InventoryTransaction` require active `set_db_tenant_context(db, tenant_id)` under RLS; `InventoryCatalogueItem` is global and outside RLS.
  - `InventoryTransaction` is append-only (no `updated_at`), enforces `quantity_delta != 0` and `balance_after_batch >= 0`, and uses `ON DELETE RESTRICT` on `item_id` and `batch_id`.
  - `uq_inventory_items_doctor_sku_lower` enforces case-insensitive uniqueness per doctor when `sku IS NOT NULL` while permitting multiple `NULL` SKUs.
  - `seed_global_catalogue(db, commit=...)` chunks inserts (50 rows) with dialect-native `ON CONFLICT DO NOTHING` (`catalogue_code`) for SQLite/Postgres safety.
- **Files Changed:** `backend/app/models/staff.py`, `backend/app/models/inventory.py`, `backend/app/models/__init__.py`, `backend/app/data/inventory_catalogue_seed.json`, `backend/app/services/inventory_seed.py`, `backend/alembic/versions/032_inventory_management.py`, `scripts/provision_rls_app_user.py`, `backend/tests/test_rls_postgres.py`, `backend/tests/test_migrations_populated.py`, `docs/features/use-this-plan-users-mdaffanahmed-gem/use-this-plan-users-mdaffanahmed-gem_progress.md`.
- **Tests Run:** `ALLOW_MOCK_AUTH=true "/Users/mdaffanahmed/VS Code/Full stack/Doctors Platform/backend/.venv/bin/pytest" tests/test_migrations_populated.py tests/test_rls_postgres.py tests/core/test_rls_role_separation.py -v` -> 68 passed, 7 skipped (live PostgreSQL tests skipped when `TEST_DATABASE_URL`/`RLS_APP_DATABASE_URL` not PostgreSQL).
- QA P1 R1 (PASS): [LOW] seed_global_catalogue accumulates int(result.rowcount or 0) without clamping negative driver rowcount (-1) to 0, though psycopg and sqlite return >= 0 for INSERT.
