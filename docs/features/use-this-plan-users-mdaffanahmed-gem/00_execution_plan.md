# Inventory Management V1 — Execution Plan

Source Plan: `/Users/mdaffanahmed/.gemini/antigravity/brain/8c1c98b7-c055-405a-9170-f91fedaa550a/implementation_plan.md`

## Core Architectural Decisions & Invariants
- **Tenant Isolation & Shared Catalogue**:
  - `inventory_catalogue_items`: global shared reference table (no `tenant_id`), outside PostgreSQL RLS; clinics search and copy attributes into clinic-owned items without mutating global rows.
  - `inventory_items`, `inventory_batches`, `inventory_transactions`: strictly scoped with `doctor_id` and `tenant_id` (`tenants.id ON DELETE CASCADE`), protected by PostgreSQL `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + `tenant_isolation` policy (`app.tenant_id`).
  - Independent of `Tenant.service_medicine_inventory` (which only controls the patient-facing public portal tab in `PublicClinicPortal.tsx`).
- **Flag-Based Access Control**:
  - Clinic Owner (`user_type == "doctor"`, `scope == "tenant"`) always has full inventory access.
  - `StaffMember.can_manage_inventory` (`Boolean`, `server_default=false`) grants inventory access only when `can_login == True` and `status == "active"`.
  - Backend guard `has_inventory_access(doctor)` and `require_inventory_access` (stacked on `require_tenant_scope` in `backend/app/api/deps.py`) rejects unauthorized staff and `owner_portal`-scoped sessions with `403 Forbidden`.
  - Surfaced as `can_manage_inventory` on `DoctorMeResponse` (`/api/v1/auth/me`) for UI nav & `?tab=inventory` gating.
- **Ledger-Driven Balances, Batch Traceability & Clinic Timezone**:
  - Adding/importing an item creates `inventory_items` at `0` stock (no batch or ledger row until stock is received).
  - Every `OPENING_STOCK` / `STOCK_RECEIVED` receipt creates a dedicated `inventory_batches` row (`batch_number`, `expiry_date`, `purchase_price_paise`, `supplier`, `invoice_number`, `initial_quantity`, `remaining_quantity`, `received_at`) and an immutable `inventory_transactions` ledger row referencing `batch_id`.
  - Expiry evaluated against `clinic_today = get_clinic_now().date()` (`backend/app/core/time.py`, `Asia/Kolkata` default):
    - Expired batch: `expiry_date is not None and expiry_date < clinic_today`.
    - `usable_quantity`: sum of `remaining_quantity` where `expiry_date IS NULL OR expiry_date >= clinic_today`.
    - `expired_quantity`: sum of `remaining_quantity` where `expiry_date < clinic_today`.
    - Stock status from `usable_quantity` vs `min_stock_threshold`: `OUT_OF_STOCK` (`== 0`), `LOW_STOCK` (`0 < qty <= min_stock_threshold`), `IN_STOCK` (`> min_stock_threshold`).
  - Transaction types: `OPENING_STOCK` (`+`), `STOCK_RECEIVED` (`+`), `STOCK_ADJUSTMENT` (`+`/`-`, mandatory reason), `DAMAGED_STOCK` (`-`, non-expired FEFO batch, mandatory reason), `EXPIRED_STOCK` (`-`, expired/expiring target batch without blocking on `usable == 0`, mandatory reason), `STOCK_RETURN` (`-`, FEFO batch, mandatory reason).
  - Immutable ledger: no update or delete endpoints on `inventory_transactions`.
  - Soft deactivation (`is_active = False`) vs delete (`DELETE /items/{id}` allowed only with `0` transactions; otherwise `400 Bad Request`).
- **Concurrency & Idempotency**:
  - Acquire `lock_doctor_for_scheduling(db, doctor_id)` and `SELECT ... FOR UPDATE` on target `inventory_batches` row during stock mutations; enforce SQL `CHECK (remaining_quantity >= 0)`, `CHECK (purchase_price_paise >= 0)`, `CHECK (initial_quantity > 0)`, `CHECK (quantity_delta != 0)`, `CHECK (balance_after_batch >= 0)`, `CHECK (min_stock_threshold >= 0)`.
  - `POST /api/v1/inventory/stock/receive` and `POST /api/v1/inventory/stock/adjust` accept optional `Idempotency-Key` via `app.services.idempotency_service` (always passing `tenant_id` into `build_idempotency_record` since `idempotency_records.tenant_id` is non-null).

---

## Phase 1: Data Layer, Migration & Seed

### Goal & Choices
- Extend `StaffMember` with `can_manage_inventory: Mapped[bool]` (`Boolean`, `nullable=False`, `server_default=false()`).
- Add SQLAlchemy models in `backend/app/models/inventory.py` and register in `backend/app/models/__init__.py`:
  - `InventoryCatalogueItem` (`inventory_catalogue_items`): `id` (`Uuid` PK), `catalogue_code` (`String(64)`, unique), `name` (`String(200)`, indexed), `category` (`String(50)`, indexed), `default_unit` (`String(30)`), `brand` (`String(120)` nullable), `generic_name` (`String(200)` nullable), `composition` (`Text` nullable), `strength` (`String(100)` nullable), `formulation` (`String(100)` nullable), `synonyms` (`JSON().with_variant(JSONB(), "postgresql")` nullable), `is_expiry_controlled` (`Boolean`, default `True`), `description` (`Text` nullable), `search_text` (`Text`, indexed/ILIKE-friendly normalized concatenation).
  - `InventoryItem` (`inventory_items`): `id`, `doctor_id` (FK `doctors.id`), `tenant_id` (FK `tenants.id ON DELETE CASCADE`), `catalogue_item_id` (nullable FK `inventory_catalogue_items.id ON DELETE SET NULL`), `name`, `category`, `unit`, `brand`, `sku`, `min_stock_threshold` (`Numeric(12, 3)` with `CHECK >= 0`), `is_expiry_controlled`, `description`, medicine snapshot fields (`generic_name`, `composition`, `strength`, `formulation`), `is_active` (`Boolean`, default `True`), partial unique index `uq_inventory_items_doctor_sku_lower` on `(doctor_id, lower(sku)) WHERE sku IS NOT NULL`, composite index `ix_inventory_items_tenant_active_cat` on `(tenant_id, is_active, category)`.
  - `InventoryBatch` (`inventory_batches`): `id`, `doctor_id`, `tenant_id`, `item_id` (FK `inventory_items.id ON DELETE RESTRICT`), `batch_number` (`String(100)` nullable), `expiry_date` (`Date` nullable), `purchase_price_paise` (`Integer`, `CHECK >= 0`), `supplier` (`String(200)` nullable), `invoice_number` (`String(100)` nullable), `initial_quantity` (`Numeric(12, 3)`, `CHECK > 0`), `remaining_quantity` (`Numeric(12, 3)`, `CHECK >= 0`), `received_at` (`DateTime(timezone=True)`), indexes `(tenant_id, item_id, expiry_date)` and `(item_id, remaining_quantity)`.
  - `InventoryTransaction` (`inventory_transactions`): `id`, `doctor_id`, `tenant_id`, `item_id` (FK `inventory_items.id ON DELETE RESTRICT`), `batch_id` (FK `inventory_batches.id ON DELETE RESTRICT`), `transaction_type` (`String(30)`), `quantity_delta` (`Numeric(12, 3)`, `CHECK != 0`), `balance_after_batch` (`Numeric(12, 3)`, `CHECK >= 0`), `unit_price_paise` (`Integer` nullable), `reason` (`String(255)` nullable), `reference_number` (`String(100)` nullable), `performed_by_type` (`"doctor" | "staff"`), `performed_by_id` (`Uuid`), `performed_by_name` (`String(120)`), `created_at` (`DateTime(timezone=True)`, `server_default=func.now()`), indexes `(tenant_id, item_id, created_at)` and `(tenant_id, created_at)`.
- Create `backend/app/data/inventory_catalogue_seed.json` (~180–220 curated India NLEM 2022 outpatient medicines + Medical Consumables, Procedure Supplies, Lab Supplies, General Supplies using only the 11 PRD units: `Piece`, `Box`, `Strip`, `Bottle`, `Pack`, `Vial`, `Tube`, `ml`, `Litre`, `Pair`, `Roll`) and an idempotent `seed_global_catalogue(db)` helper.
- Create Alembic migration `032_inventory_management.py` revising `031_rls_cross_tenant_helpers`, adding `staff_members.can_manage_inventory`, creating the 4 tables, indexes, and constraints, enabling + forcing PostgreSQL RLS on the 3 tenant tables (`inventory_items`, `inventory_batches`, `inventory_transactions`), and seeding `inventory_catalogue_items`.
- Update `RLS_TENANT_TABLES` in `scripts/provision_rls_app_user.py` and add the 3 new tables to `backend/tests/test_rls_postgres.py`.

### Files
- `backend/app/models/staff.py` (update: add `can_manage_inventory`)
- `backend/app/models/inventory.py` (new: `InventoryCatalogueItem`, `InventoryItem`, `InventoryBatch`, `InventoryTransaction`)
- `backend/app/models/__init__.py` (update: export new models)
- `backend/app/data/inventory_catalogue_seed.json` (new: ~180–220 global catalogue entries)
- `backend/app/services/inventory_seed.py` (or inside `inventory_service.py`: idempotent `seed_global_catalogue`)
- `backend/alembic/versions/032_inventory_management.py` (new: schema, indexes, CHECK constraints, RLS policies, catalogue seed)
- `scripts/provision_rls_app_user.py` (update: add 3 inventory tenant tables to `RLS_TENANT_TABLES`)
- `backend/tests/test_rls_postgres.py` (update: cover `inventory_items`, `inventory_batches`, `inventory_transactions`)
- `backend/tests/test_migrations_populated.py` (verify `alembic check` and offline PostgreSQL DDL generation pass)

### Edge Cases
- Idempotent re-execution of `seed_global_catalogue` (by `catalogue_code`) across SQLite and PostgreSQL without duplicating rows or failing on unique constraint.
- Case-insensitive partial unique SKU index `uq_inventory_items_doctor_sku_lower` allowing multiple `NULL` SKUs per doctor while blocking `"SKU-1"` and `"sku-1"`.
- Cross-dialect compatibility (`JSON().with_variant(JSONB(), "postgresql")`, partial index DDL, RLS statements gated on `dialect.name == "postgresql"`).
- `alembic check` passes cleanly with zero un-migrated model drift.

### Planned Test Cases & Methods
- `unit` / `integration`: Run `backend/tests/test_migrations_populated.py` and `alembic check` to validate migration `032` SQLite & offline PostgreSQL DDL and model parity.
- `integration`: Seed idempotency test (running `seed_global_catalogue` twice yields identical row count, all items validate against the 5 categories and 11 units).
- `integration`: `backend/tests/test_rls_postgres.py` covering cross-tenant isolation on `inventory_items`, `inventory_batches`, and `inventory_transactions` (SQLite simulated RLS + Postgres RLS when available).

---

## Phase 2: Backend API & Concurrency

### Goal & Choices
- Create `backend/app/schemas/inventory.py` with strict `Literal` validation for the 5 categories (`Medicines`, `Medical Consumables`, `Procedure Supplies`, `Lab Supplies`, `General Supplies`), 11 units, and 6 transaction types (`OPENING_STOCK`, `STOCK_RECEIVED`, `STOCK_ADJUSTMENT`, `DAMAGED_STOCK`, `EXPIRED_STOCK`, `STOCK_RETURN`), `extra="forbid"` on write schemas, non-blank string normalization, expiry requirement when `is_expiry_controlled` is true on receipts, and mandatory `reason` on `STOCK_ADJUSTMENT`, `DAMAGED_STOCK`, `EXPIRED_STOCK`, and `STOCK_RETURN`.
- Update `backend/app/schemas/staff.py` (`can_manage_inventory` on create/update/response) and `backend/app/schemas/auth.py` (`DoctorMeResponse.can_manage_inventory`).
- Update `backend/app/api/routes/auth.py` (`/me`) and `backend/app/services/staff_service.py` (`create_staff`, `update_staff`) to persist, validate, and surface `can_manage_inventory` (effective only when `can_login == True` and `status == "active"`).
- Add `has_inventory_access(doctor)` and `require_inventory_access` stacked on `require_tenant_scope` in `backend/app/api/deps.py`.
- Implement `backend/app/services/inventory_service.py`:
  - `O(1)` SQL aggregation (`CASE WHEN` on `expiry_date >= clinic_today` using `get_clinic_now().date()`) for `list_items` and `get_summary` without N+1 batch queries.
  - `create_item`, `update_item`, `delete_item` (block with `400` if any transaction exists), `get_item_detail`, `list_batches` (FEFO ordering), `list_transactions`.
  - `receive_stock(...)` & `adjust_stock(...)` acquiring `lock_doctor_for_scheduling(db, doctor_id)`, `with_for_update()` on target batch rows, `set_db_tenant_context(db, tenant_id)`, `idempotency_service` replay/conflict handling (`422` on payload mismatch), and `record_audit_event(...)` (`INVENTORY_ITEM_CREATED`, `INVENTORY_ITEM_DEACTIVATED`, `INVENTORY_STOCK_RECEIVED`, `INVENTORY_STOCK_ADJUSTED`).
- Create `backend/app/api/routes/inventory.py` and mount in `backend/app/api/router.py` with `Depends(require_tenant_scope)` and `Depends(require_inventory_access)` covering all 12 planned endpoints.

### Files
- `backend/app/schemas/inventory.py` (new)
- `backend/app/schemas/staff.py` (update: `can_manage_inventory`)
- `backend/app/schemas/auth.py` (update: `DoctorMeResponse.can_manage_inventory`)
- `backend/app/api/deps.py` (update: `has_inventory_access`, `require_inventory_access`)
- `backend/app/api/routes/auth.py` (update: `/me` response `can_manage_inventory`)
- `backend/app/services/staff_service.py` (update: persist/validate `can_manage_inventory` on create/update)
- `backend/app/services/inventory_service.py` (new)
- `backend/app/api/routes/inventory.py` (new)
- `backend/app/api/router.py` (update: mount `inventory.router`)
- `backend/tests/test_inventory_catalogue_and_items.py` (new)
- `backend/tests/test_inventory_stock_ledger.py` (new)
- `backend/tests/test_inventory_concurrency_and_expiry.py` (new)
- `backend/tests/test_inventory_rbac_and_rls.py` (new)

### Edge Cases
- Staff with `can_manage_inventory=True` but `can_login=False` or `status="inactive"` cannot authenticate or access inventory; `/me` returns `can_manage_inventory=False` when inactive/disabled.
- `owner_portal` tokens and unauthorized staff receive `403 Forbidden` on all `/api/v1/inventory/*` endpoints.
- Staff with `must_change_password=True` remain blocked by `get_current_doctor` (`403`) on inventory endpoints until password is changed.
- Receiving stock on an inactive item (`is_active=False`) is rejected (`400 Bad Request`).
- `EXPIRED_STOCK` write-off deducts from expired target batch (`remaining_quantity >= qty`) even when `usable_quantity == 0`; `DAMAGED_STOCK` rejects already-expired target batches or missing reason; `STOCK_ADJUSTMENT` negative or `STOCK_RETURN` rejects deducting more than batch `remaining_quantity`.
- `Idempotency-Key` replay returns the cached response without creating duplicate batches/ledger rows; reusing the same key with a different payload returns `422`.
- Concurrent stock deductions never produce negative `remaining_quantity` or lost updates.
- Cross-tenant `item_id` or `batch_id` lookups return `404 Not Found`.

### Planned Test Cases & Methods
- `integration`: `backend/tests/test_inventory_catalogue_and_items.py` — catalogue search/synonyms/pagination, custom & catalogue-linked item creation at 0 stock, duplicate SKU case-insensitive `400`, update, soft deactivate/reactivate, hard delete blocked when transactions exist (`400`) and allowed when 0 transactions (`200/204`).
- `integration`: `backend/tests/test_inventory_stock_ledger.py` — `OPENING_STOCK`, `STOCK_RECEIVED`, `STOCK_ADJUSTMENT` (+/-), `DAMAGED_STOCK`, `EXPIRED_STOCK`, `STOCK_RETURN`, mandatory reason checks, expiry-controlled validation, FEFO batch sorting, immutable ledger ordering, `O(1)` summary/list counts, audit events.
- `integration` / `unit`: `backend/tests/test_inventory_concurrency_and_expiry.py` — clinic timezone boundary (`clinic_today` vs `expiry_date`), usable vs expired aggregation, concurrent deduction race protection, `Idempotency-Key` replay and payload-mismatch `422`.
- `integration`: `backend/tests/test_inventory_rbac_and_rls.py` — clinic owner vs permitted staff vs unpermitted staff (`403`) vs `owner_portal` scope (`403`), `can_manage_inventory` flag persistence via `/api/v1/staff` and `/api/v1/auth/me`, cross-tenant isolation across Clinic A & Clinic B.

---

## Phase 3: Frontend Types, Nav & Staff Flag UI

### Goal & Choices
- Add inventory TypeScript types, API client helpers (`getInventoryCatalogue`, `getInventorySummary`, `getInventoryItems`, `createInventoryItem`, `getInventoryItem`, `updateInventoryItem`, `deleteInventoryItem`, `receiveInventoryStock`, `adjustInventoryStock`, `getInventoryItemBatches`, `getInventoryTransactions`), and `can_manage_inventory?: boolean` on `DoctorMeResponse`, `StaffMember`, `StaffCreateInput`, `StaffUpdateInput` in `lib/api.ts`.
- Extend `DashboardTabId` (`"inventory"`) and navigation items in `components/dashboard/DashboardShell.tsx`, visible only when `doctor.user_type !== "staff" || Boolean(doctor.can_manage_inventory)`.
- Update `app/dashboard/page.tsx`:
  - Dynamically import `InventoryTab` via `next/dynamic` (preserving bundle splitting).
  - Add `"inventory"` to `ALLOWED_DASHBOARD_TABS`, and redirect unauthorized `?tab=inventory` access back to `"overview"`.
- Extend `components/dashboard/PortalLoginAccessCard.tsx` (or a modular `StaffPermissionsCard` in `StaffTab.tsx`) with an accessible **"Inventory Management Access"** (`can_manage_inventory`) switch, helper note when `can_login` is disabled, and a compact `"Inventory Access"` badge on the staff profile card in `components/dashboard/StaffTab.tsx`.

### Files
- `lib/api.ts` (update: inventory types, client functions, `can_manage_inventory` fields)
- `components/dashboard/DashboardShell.tsx` (update: `DashboardTabId`, nav item visibility)
- `app/dashboard/page.tsx` (update: dynamic `InventoryTab` import, tab allowlist & RBAC redirect)
- `components/dashboard/PortalLoginAccessCard.tsx` (update: Inventory Management Access toggle & `can_login` helper note)
- `components/dashboard/StaffTab.tsx` (update: wire `can_manage_inventory` state/payload & `"Inventory Access"` badge)

### Edge Cases
- Staff user navigating directly to `/dashboard?tab=inventory` without `can_manage_inventory` is smoothly redirected to `"overview"` without crashing or rendering `InventoryTab`.
- Toggling `can_manage_inventory` on a staff member whose `can_login` is off shows clear guidance / ensures `can_login` requirement is communicated cleanly.
- `apiFetch` invariants preserved: mutations (`POST`/`PATCH`/`DELETE`) never auto-retried, `Idempotency-Key` header forwarded cleanly on stock receive/adjust calls.
- All modified UI files pass `npm run test:subdomains` (zero raw `#hex` colors, zero forbidden Tailwind palettes, brand SSOT compliant).

### Planned Test Cases & Methods
- `unit` / `mock`: Frontend tests verifying `hasInventoryAccess` / `DashboardShell` tab visibility for owner, permitted staff, and unpermitted staff, plus `?tab=inventory` unauthorized redirect logic.
- `unit`: `npx tsc --noEmit` and `npm run test:subdomains` after Phase 3 edits.

---

## Phase 4: Inventory UI Modules

### Goal & Choices
- Build modular UI under `components/dashboard/inventory/` using existing primitives (`Card`, `Badge`, `StatusBanner`, `AdaptiveDataView`, `AdaptiveModal`, `ResponsiveGrid`, `Toast`) and strict semantic tokens (`brand-*`, `hospital-*`, `slate-*`, `amber-*` for Low Stock / Expiring Soon, `rose-*` for Out of Stock / Expired / Damaged; zero raw `#hex` or `emerald-*`/`teal-*`/`cyan-*`/`sky-*`/`blue-*`/`indigo-*`):
  - `inventoryConstants.ts`: PRD 5 categories, 11 units, transaction types, status badge helpers, INR/paise formatting (`paise <-> ₹`).
  - `InventorySummaryBar.tsx`: `Total Inventory Items`, `Total Available Stock`, clickable `Low Stock (N)` and `Out of Stock (N)` quick-filter pills.
  - `InventoryItemsTable.tsx`: `AdaptiveDataView` desktop table + mobile cards (`Item Name` with Brand/Strength/SKU subline + `Expiry Controlled` tag, `Category`, `Available Qty` + expired quantity indicator, `Unit`, `Stock Status`, `+ Add Stock` & `View Batches / Ledger` actions).
  - `AddItemModal.tsx`: 3-step Catalogue-First Wizard (`Step 1` auto-focused global catalogue search + category pills + `"Already Added"` pill + **Create Custom Item** fallback; `Step 2` Review & Save pre-populated form creating item at `0` stock; `Step 3` confirmation with **Add Initial Stock** handoff to `AddStockModal` or **Done**).
  - `AddStockModal.tsx`: Minimal default fields (`Item` selector with unit chip & current usable qty, `Quantity Received`, `Purchase Price (₹ / unit)` with live total `₹(qty × price)` caption, `Expiry Date` marked `* Required` when expiry-controlled + expired-date warning badge), collapsible `"More Details"` accordion (`Batch Number`, `Supplier`, `Invoice Number`, `Transaction Type`, `Notes`), client-generated `Idempotency-Key`, confirmation toast.
  - `InventoryItemDrawer.tsx`: Slide-over/drawer with **Batches Tab** (FEFO/expiry tags `Expired` / `Expiring <= 30d` / `Valid`, `Record Adjustment / Write-Off` per batch), **Transactions Tab** (immutable chronological ledger), and **Overview & Edit Tab** (inline edit, `Deactivate`/`Reactivate` toggle, `Delete Item` enabled only when transaction count is `0`).
  - `StockAdjustmentModal.tsx`: Type (`Stock Adjustment`, `Damaged Stock`, `Expired Stock`, `Stock Return`), `Add +` / `Deduct -` toggle for `Stock Adjustment`, FEFO-sorted batch picker (defaulting to expired batches when `Expired Stock` is chosen), quantity, and **Mandatory Reason** with quick-select chips.
  - `InventoryTab.tsx`: Orchestrator managing summary, debounced search, category/status/`Show Inactive` filters, listing, and modal/drawer state.
- Register all new files in `scripts/test_subdomain_config_ssot.mjs` (`SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES`).

### Files
- `components/dashboard/inventory/inventoryConstants.ts` (new)
- `components/dashboard/inventory/InventorySummaryBar.tsx` (new)
- `components/dashboard/inventory/InventoryItemsTable.tsx` (new)
- `components/dashboard/inventory/AddItemModal.tsx` (new)
- `components/dashboard/inventory/AddStockModal.tsx` (new)
- `components/dashboard/inventory/InventoryItemDrawer.tsx` (new)
- `components/dashboard/inventory/StockAdjustmentModal.tsx` (new)
- `components/dashboard/inventory/InventoryTab.tsx` (new)
- `scripts/test_subdomain_config_ssot.mjs` (update: register all new inventory components in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`)

### Edge Cases
- Double-click on Save Stock / Submit Adjustment prevented while in flight AND backed by client-generated `Idempotency-Key`.
- Decimal / fractional quantities for liquids/units (`ml`, `Litre`) vs integer quantities formatted cleanly without floating-point precision artifacts in INR total (`Math.round(rupees * 100)` paise conversion).
- Expired date selected during Add Stock triggers clear warning badge while still allowing opening/historical lot entry if needed, or strictly enforcing mandatory expiry date when `is_expiry_controlled` is true.
- Empty states for zero clinic items, zero search matches, and `"Show Inactive"` toggle.
- Mobile responsive layout via `AdaptiveDataView`, `AdaptiveModal`, and `ResponsiveGrid` with no horizontal overflow.

### Planned Test Cases & Methods
- `unit` / `mock`: Frontend tests for `inventoryConstants` (INR/paise formatting, status computation, FEFO/expiry badge helpers), `AddItemModal` 3-step catalogue-first & `"Already Added"` flow, `AddStockModal` expiry validation & `"More Details"` accordion, `StockAdjustmentModal` mandatory reason & FEFO batch filtering, and `InventoryTab` filter/summary interactions.
- `unit`: `npm run test:subdomains` verifying every new file passes palette & brand SSOT checks.

---

## Phase 5: Verification & Hardening

### Goal & Choices
- Run all backend and frontend verification gates after final edits, verify Alembic migration & RLS test coverage, verify zero lint/type/build/SSOT regressions, and review error handling, accessibility, and multi-tenant isolation end-to-end.

### Files
- Existing and new test suites across `backend/tests/` and frontend tests (`scripts/`, `__tests__/` or configured test runner).
- `docs/features/use-this-plan-users-mdaffanahmed-gem/use-this-plan-users-mdaffanahmed-gem_progress.md` (final verification status).

### Edge Cases
- Ensure test suites isolate from `.env*` / host env overrides and pass with `ALLOW_MOCK_AUTH=true`.
- Confirm `next.config.mjs` production build succeeds cleanly with dynamic `InventoryTab` chunking.

### Planned Test Cases & Methods
- `integration` & `unit`: `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` (all new inventory suites + full existing backend suite).
- `unit`: `npx tsc --noEmit`
- `unit`: `npm run lint`
- `unit` / `mock`: `npm test` (including `npm run test:subdomains`)
- `e2e` / build verification: `npm run build`
