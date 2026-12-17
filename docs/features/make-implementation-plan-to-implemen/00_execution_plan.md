# Execution Plan: Deduction-First Pharmacy Dispatch, Owner-Only Stock Intake & Auditable History

> **Source PRD:** `inventory_pharmacist_ui_prd.md` (refined to remove SSE/Redis Pub/Sub, manual batch overrides, redundant `receive-batch`, and distinct `actors` query overkills)
> **Scope:** Full-stack implementation replacing the restock-first inventory table with a 3-tab workspace (`Dispatch` | `Stock Intake` | `History`), linear 2-step automatic FEFO counter dispatch, owner-only stock intake & batch metadata editing, immutable `STOCK_RETURN` dispatch reversals, role-scoped RBAC (Owner vs. Pharmacist vs. non-pharmacist staff), and 10s visibility-aware polling + post-mutation refresh via `apiFetch()`.

---

## Architectural Decisions & Existing Contracts Preserved

1. **Backward-Compatible `STOCK_RETURN` Semantics:**
   - Existing `POST /api/v1/inventory/stock/adjust` (`InventoryStockAdjustRequest.check_direction_matches_type`) requires `quantity_delta < 0` for supplier returns (`STOCK_RETURN`) and is preserved as an **owner-only** endpoint for vendor returns/write-offs.
   - New `POST /api/v1/inventory/transactions/{tx_id}/reverse` creates immutable `STOCK_RETURN` entries with **`quantity_delta > 0`** and `parent_transaction_id = tx.id` returning stock to the source batch. The DB constraint `ck_inventory_tx_quantity_delta_nonzero` (`quantity_delta != 0`) already permits both directions.
2. **Role Classification & RBAC Separation:**
   - `has_inventory_access` (`require_inventory_access`) remains the read/workspace entry gate (Clinic Owner or active login-enabled staff with `can_manage_inventory=True` in `scope == "tenant"`).
   - `require_inventory_owner` restricts catalog mutations, `receive`, `adjust`, and `PATCH /batches/{batch_id}` strictly to the Clinic Owner (`not _is_staff`).
   - `require_inventory_dispatcher` restricts `POST /dispatch` and `POST /transactions/{tx_id}/reverse` to Clinic Owner or active staff whose `role` matches `"pharmacist"` (case-insensitive via `is_pharmacist_role`). Non-pharmacist staff with `can_manage_inventory=True` retain read-only access.
3. **Lean Sync, Unified Intake & Automatic FEFO (Deferred Overkills):**
   - **Sync (`10s` visibility-aware polling + post-mutation refresh):** All reads use `apiFetch()` so silent cookie refresh on 401 works automatically without introducing `redis.asyncio`, `GZipMiddleware` exceptions, SSE DB-pool pinning, or `EventSource` auth-expiry bugs. SSE can be added later if sub-second multi-counter sync is needed.
   - **Unified Stock Intake (`POST /api/v1/inventory/stock/receive`):** Extend `InventoryStockReceiveRequest` with optional `received_date` instead of duplicating a separate `/receive-batch` endpoint; `StockIntakeTab` submits rows through the existing endpoint with per-row `Idempotency-Key` and partial-failure resilience.
   - **Automatic FEFO Dispatch:** `POST /api/v1/inventory/dispatch` and `DispatchConfirmModal` use automatic FEFO allocation (`FOR UPDATE` on Postgres; `computeFefoBatchSplits()` preview in UI), deferring manual `Change batch` overrides.
   - **History Actor Filter:** Reuse existing `GET /api/v1/staff` (`listStaff()`) + clinic owner in the UI and `performed_by_id` / `search` query params on `GET /api/v1/inventory/transactions`, avoiding a separate `actors` DB query/schema.
4. **Frontend SSOT, Line-Budget & Test Gates:**
   - `inventoryConstants.ts` is already 420 lines; only the `STOCK_DISPATCHED` label entry (~4 lines) is added there so it stays `< 450` lines. New workspace/filter/quick-qty configs (`INVENTORY_WORKSPACE_TABS`, `DISPATCH_QUICK_QUANTITIES`, `HISTORY_DIRECTION_FILTERS`, `REVERSAL_STATUS_META`) and pure FEFO/grouping helpers live in `inventoryDispatchUtils.ts`.
   - All components under `components/dashboard/inventory/` stay `< 450` lines, use `@/lib/logger` (no `console.*`), `BRAND_CONFIG` (`config/brand.config.ts`), `config/theme.config.ts` tokens (`brand-*`, `hospital-*`, `amber-*`, `rose-*`, `slate-*`; zero `emerald-*`/`teal-*`/`blue-*`/raw `#hex`), and reuse `Card`, `Badge`, `StatusBanner`, `Toast`, `AdaptiveDataView`, and `AdaptiveModal`.
   - Every new file in `components/dashboard/inventory/` is registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.

---

## Phase 1: Inventory Ledger Schema Extensions & Migration (`033_inventory_dispatch_and_reversals`)

### Files
- `backend/app/models/inventory.py`
- `backend/app/schemas/inventory.py`
- `backend/alembic/versions/033_inventory_dispatch_and_reversals.py`
- `backend/tests/test_migrations_populated.py`

### Edge Cases
- Existing `inventory_transactions` rows created under `032_inventory_management` will have `NULL` for `dispatch_group_id`, `parent_transaction_id`, and `performed_by_role`; schema and serializers must tolerate `NULL` cleanly (falling back to `"Clinic Admin"` when `performed_by_type == "doctor"` else `"Staff"` if `performed_by_role` is `NULL`).
- Self-referential `parent_transaction_id == id` must be rejected at the database level via CHECK constraint.
- `alembic check` / model-vs-migration drift checks must report zero differences across SQLite and PostgreSQL, and `033 -> 032 -> 033` downgrade/re-upgrade must execute cleanly even with populated rows.

### Planned Test Cases & Methods
- `unit`: Validate `InventoryTransactionType` accepts `"STOCK_DISPATCHED"` and `InventoryTransactionResponse` serializes nullable `dispatch_group_id`, `parent_transaction_id`, `performed_by_role`, and reversal summary fields (`reversed_quantity`, `net_quantity_delta`, `reversal_status`, `child_reversal_ids`).
- `integration`: Upgrade `032_inventory_management` -> `033_inventory_dispatch_and_reversals` with pre-seeded inventory rows, assert new columns/indexes/CHECK constraints exist, verify `ck_inventory_tx_parent_not_self` rejects self-referencing `parent_transaction_id`, test `downgrade("032_inventory_management")` -> `upgrade("head")` round-trip, and run model-vs-migration drift check.

### Tasks
1. **Extend ORM model and transaction constants**
   - **Objective & Scope:** Add `STOCK_DISPATCHED` and relational traceability columns/indexes to `InventoryTransaction`.
   - **Relevant Files:** `backend/app/models/inventory.py`
   - **Expected Changes:**
     - Add `"STOCK_DISPATCHED"` to `INVENTORY_TRANSACTION_TYPES`.
     - Add mapped columns on `InventoryTransaction`:
       - `dispatch_group_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, nullable=True)`
       - `parent_transaction_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, ForeignKey("inventory_transactions.id", ondelete="RESTRICT"), nullable=True)`
       - `performed_by_role: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)`
     - Add `CheckConstraint("parent_transaction_id IS NULL OR parent_transaction_id != id", name="ck_inventory_tx_parent_not_self")` and indexes `ix_inventory_tx_tenant_dispatch_group` (`tenant_id`, `dispatch_group_id`), `ix_inventory_tx_parent_tx_id` (`parent_transaction_id`), and `ix_inventory_tx_tenant_type_created` (`tenant_id`, `transaction_type`, `created_at`).
   - **Dependencies & Contracts:** Must stay strictly aligned with Alembic migration `033`. Parallelizable with Task 2 once column names/types are fixed.
   - **Acceptance Criteria:** `InventoryTransaction` ORM metadata includes all new columns, FK, CHECK constraint, and 3 indexes; existing `backend/tests/test_inventory_*.py` continue passing.
   - **Required Tests:** `unit` test verifying `"STOCK_DISPATCHED"` in `INVENTORY_TRANSACTION_TYPES` and model table args.

2. **Extend Pydantic transaction types & response schema**
   - **Objective & Scope:** Expose `STOCK_DISPATCHED` and reversal/grouping metadata on `InventoryTransactionResponse`.
   - **Relevant Files:** `backend/app/schemas/inventory.py`
   - **Expected Changes:**
     - Add `"STOCK_DISPATCHED"` to `InventoryTransactionType`.
     - Add `InventoryTransactionReversalStatus = Literal["ACTIVE", "PARTIALLY_REVERSED", "REVERSED"]`.
     - Extend `InventoryTransactionResponse` with `dispatch_group_id: Optional[uuid.UUID] = None`, `parent_transaction_id: Optional[uuid.UUID] = None`, `performed_by_role: Optional[str] = None`, `reversed_quantity: Decimal = Decimal("0")`, `net_quantity_delta: Optional[Decimal] = None`, `reversal_status: Optional[InventoryTransactionReversalStatus] = None`, `child_reversal_ids: List[uuid.UUID] = Field(default_factory=list)`.
   - **Dependencies & Contracts:** Dependent on Task 1 column names; consumed by Phase 3 & Phase 4 services.
   - **Acceptance Criteria:** Existing `InventoryTransactionResponse` instantiation call sites remain valid without requiring new arguments.
   - **Required Tests:** `unit` validation tests for `InventoryTransactionResponse` defaults and `"STOCK_DISPATCHED"` literal.

3. **Create Alembic migration `033_inventory_dispatch_and_reversals.py` and migration tests**
   - **Objective & Scope:** Provide reversible DDL migration and verify zero schema drift.
   - **Relevant Files:** `backend/alembic/versions/033_inventory_dispatch_and_reversals.py`, `backend/tests/test_migrations_populated.py`
   - **Expected Changes:**
     - Create revision `033_inventory_dispatch_and_reversals` (`down_revision = "032_inventory_management"`).
     - `upgrade()`: add `dispatch_group_id`, `parent_transaction_id`, `performed_by_role` to `inventory_transactions`, create FK `fk_inventory_tx_parent_tx_id` (`batch_alter_table` for SQLite compatibility), add `ck_inventory_tx_parent_not_self`, and create the 3 indexes.
     - `downgrade()`: drop the 3 indexes (`if_exists=True`), drop CHECK/FK via `batch_alter_table`, drop the 3 columns.
     - Add populated `032 -> 033 -> 032 -> 033` test in `backend/tests/test_migrations_populated.py`.
   - **Dependencies & Contracts:** Depends on Task 1.
   - **Acceptance Criteria:** `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_migrations_populated.py` passes with zero Alembic drift.
   - **Required Tests:** `integration` migration lifecycle and constraint test in `backend/tests/test_migrations_populated.py`.

---

## Phase 2: Role-Based Inventory Access Boundaries (Owner vs. Pharmacist vs. Non-Pharmacist Staff)

### Files
- `backend/app/models/staff.py`
- `backend/app/api/deps.py`
- `backend/app/api/routes/inventory.py`
- `backend/app/services/inventory_service.py`
- `backend/tests/test_inventory_rbac_and_rls.py`
- `lib/staffUtils.ts`
- `lib/api.ts`
- `scripts/test_inventory_phase3.mjs`

### Edge Cases
- Staff with `role="Pharmacist"`, `"Senior Pharmacist"`, or `"pharmacist"` (mixed case/whitespace) must match `is_pharmacist_role`, while non-pharmacist roles (`"Receptionist"`, `"Nurse"`, `"Lab Technician"`, `"Doctor"`, `None`, `""`) must return `False`.
- A Pharmacist with `can_manage_inventory=False`, `can_login=False`, `status != "active"`, or `must_change_password=True` must still be rejected with 403/401 by `require_inventory_access` (fail-closed).
- `owner_portal` tokens must continue receiving 403 on all inventory routes even when issued to the clinic owner.
- Non-pharmacist staff with `can_manage_inventory=True` can still read inventory (`GET /summary`, `/items`, `/items/{id}`, `/batches`, `/transactions`, `/catalogue`) but must receive 403 on any mutation (`POST /items`, `PATCH /items/{id}`, `DELETE /items/{id}`, `POST /stock/receive`, `POST /stock/adjust`).

### Planned Test Cases & Methods
- `unit`: Test `is_pharmacist_role` (backend) and `isPharmacistRole`, `isInventoryOwner`, `canDispatchInventory` (frontend) across owner, pharmacist variants, non-pharmacist staff, `owner_portal` scope, and missing/null roles.
- `integration`: Verify `POST /items`, `PATCH /items/{id}`, `DELETE /items/{id}`, `POST /stock/receive`, `POST /stock/adjust` return `403` for Pharmacist and Receptionist staff (`can_manage_inventory=True`) and `200/201/204` for Clinic Owner, while `GET` endpoints succeed for permitted Pharmacist & Receptionist.

### Tasks
1. **Add canonical pharmacist role classifier & inventory RBAC dependencies**
   - **Objective & Scope:** Define single-source-of-truth role helpers and owner/dispatcher FastAPI dependencies.
   - **Relevant Files:** `backend/app/models/staff.py`, `backend/app/api/deps.py`, `backend/app/services/inventory_service.py`
   - **Expected Changes:**
     - Add `is_pharmacist_role(role: Optional[str]) -> bool` in `backend/app/models/staff.py` (`bool(role and "pharmacist" in role.strip().lower())`) and `@property def is_pharmacist(self) -> bool` on `StaffMember`.
     - Add `is_clinic_owner(doctor: Doctor) -> bool`, `has_inventory_dispatch_access(doctor: Doctor) -> bool`, `require_inventory_owner`, and `require_inventory_dispatcher` in `backend/app/api/deps.py` (stacked on `require_inventory_access`).
     - Update `_resolve_actor` in `backend/app/services/inventory_service.py` to return `(actor_type, actor_id, actor_name, actor_role)` (`"Clinic Admin"` for owner; `(staff.role or "Staff")[:50]` for staff) and persist `performed_by_role` in `receive_stock` and `adjust_stock`.
   - **Dependencies & Contracts:** Parallelizable with Task 3 (frontend helpers); Task 2 depends on this task.
   - **Acceptance Criteria:** `require_inventory_owner` and `require_inventory_dispatcher` enforce `tenant` scope + active inventory access + owner/pharmacist check.
   - **Required Tests:** `unit` tests for `is_pharmacist_role` and `has_inventory_dispatch_access`.

2. **Restrict existing item/receive/adjust routes to Clinic Owner**
   - **Objective & Scope:** Apply `require_inventory_owner` to owner-only routes and update RBAC tests.
   - **Relevant Files:** `backend/app/api/routes/inventory.py`, `backend/tests/test_inventory_rbac_and_rls.py`
   - **Expected Changes:**
     - Switch `Depends(require_inventory_access)` to `Depends(require_inventory_owner)` on `create_inventory_item`, `update_inventory_item`, `delete_inventory_item`, `receive_inventory_stock`, and `adjust_inventory_stock`.
     - Keep `GET` routes on `Depends(require_inventory_access)`.
     - Update `backend/tests/test_inventory_rbac_and_rls.py` (`test_staff_can_manage_inventory_flag_persistence_and_me_surface` previously expected staff to `POST /items`; update to verify staff receives 403 on owner-only mutations while retaining `GET` access when `can_manage_inventory=True`).
   - **Dependencies & Contracts:** Depends on Task 1.
   - **Acceptance Criteria:** All `backend/tests/test_inventory_*.py` pass with strict owner enforcement on catalog/receive/adjust routes.
   - **Required Tests:** `integration` tests for owner vs. pharmacist vs. non-pharmacist staff on existing GET and owner-only POST/PATCH/DELETE routes.

3. **Add frontend Pharmacist role option and inventory capability helpers**
   - **Objective & Scope:** Make `"Pharmacist"` first-class in staff provisioning and expose `isInventoryOwner` / `isPharmacistRole` / `canDispatchInventory`.
   - **Relevant Files:** `lib/staffUtils.ts`, `lib/api.ts`, `scripts/test_inventory_phase3.mjs`
   - **Expected Changes:**
     - Insert `"Pharmacist"` into `STAFF_ROLE_OPTIONS` in `lib/staffUtils.ts` (`["Doctor", "Pharmacist", "Nurse", "Receptionist", "Other"]`).
     - Add `isInventoryOwner`, `isPharmacistRole`, `canDispatchInventory` in `lib/api.ts` using existing `hasInventoryAccess` and `DoctorMeResponse` fields (`user_type`, `scope`, `role`, `can_manage_inventory`).
     - Add assertions for these helpers in `scripts/test_inventory_phase3.mjs`.
   - **Dependencies & Contracts:** Independent of backend edits; consumed by Phases 5–9.
   - **Acceptance Criteria:** `STAFF_ROLE_OPTIONS` includes `"Pharmacist"` and `npm run test:staff && npm run test:inventory` passes.
   - **Required Tests:** `unit` assertions in `scripts/test_inventory_phase3.mjs`.

---

## Phase 3: Atomic Multi-Item FEFO Dispatch, Reversal & Filtered History Backend

### Files
- `backend/app/schemas/inventory.py`
- `backend/app/services/inventory_service.py`
- `backend/app/api/routes/inventory.py`
- `backend/tests/test_inventory_dispatch_and_reversals.py`
- `backend/tests/test_inventory_rbac_and_rls.py`

### Edge Cases
- **Multi-batch FEFO split:** Item with Batch A (`4` units, earlier expiry) and Batch B (`10` units, later expiry) dispatched for `10` units must create two `STOCK_DISPATCHED` rows sharing one `dispatch_group_id` (`-4` from A, `-6` from B), leaving A at `0` and B at `4`.
- **Concurrent depletion (`409 Conflict`):** If another request depletes Batch A before commit or `usable_quantity < requested`, `POST /dispatch` must roll back the entire multi-item dispatch atomically and return `409 Conflict` (never partial deduction across items).
- **Duplicate `item_id`s in dispatch cart:** Reject duplicate `item_id` lines in `InventoryDispatchRequest` with `422` to preserve 1:1 cart semantics.
- **Reversal over-return / double-reversal (`409 Conflict`):** Concurrent or repeated reversal exceeding `abs(tx.quantity_delta) - already_reversed` must fail with `409 Conflict`. Reversing non-`STOCK_DISPATCHED` transactions must fail with `400`.
- **Idempotency across multi-object responses:** `_reserve_idempotency_record` and `_recover_idempotency_or_raise_conflict` must accept `response_model: Type[T]` (`InventoryDispatchResponse`, `InventoryTransactionReverseResponse`, `InventoryStockMutationResponse`) without duplicating idempotency logic.
- **SQL injection / LIKE wildcards in History `search`:** Escape `%`, `_`, `\` via `_escape_like` and keep query count O(1) per page when hydrating `reversed_quantity`, `net_quantity_delta`, `reversal_status`, and `child_reversal_ids`.

### Planned Test Cases & Methods
- `unit`: Validate `InventoryDispatchRequest` (positive qty, max 3 decimals, no duplicate `item_id`s) and `InventoryTransactionReverseRequest` (`return_quantity > 0` when provided, required non-blank `reason`).
- `integration`:
  - Multi-item automatic FEFO split dispatch + idempotency replay/mismatch + full rollback when second item has insufficient usable stock (`409`).
  - Concurrent `ThreadPoolExecutor` dispatch race against shared batch verifying only one succeeds (`201`) and the other receives `409 Conflict` with non-negative `remaining_quantity`.
  - Full reversal and partial correction (`10 -> 4`, creating `+6` `STOCK_RETURN` linked via `parent_transaction_id`), sequential double reversal blocked with `409`, and `GET /transactions` returning updated `reversal_status` (`PARTIALLY_REVERSED`, `REVERSED`), `net_quantity_delta`, and `child_reversal_ids`.
  - Enhanced `GET /transactions` filtering by `direction`, `search`, `date_from`/`date_to` (clinic timezone), `performed_by_id`, and `dispatch_group_id`.
  - RBAC: Owner & Pharmacist succeed (`201`/`200`); Receptionist (`can_manage_inventory=True`) and unauthorized staff get `403`; cross-tenant tx/item access returns `404`.

### Tasks
1. **Define dispatch, reversal, and history filter schemas**
   - **Objective & Scope:** Add request/response Pydantic models for `/dispatch` and `/transactions/{tx_id}/reverse`.
   - **Relevant Files:** `backend/app/schemas/inventory.py`
   - **Expected Changes:**
     - Add `InventoryDispatchLineRequest` (`item_id`, `quantity > 0`), `InventoryDispatchRequest` (`items` 1..100 unique `item_id`s, `reference_number`, `reason`/`notes`), and `InventoryDispatchResponse` (`dispatch_group_id`, `items`, `transactions`).
     - Add `InventoryTransactionReverseRequest` (`return_quantity: Optional[Decimal]` > 0 when present, `reason` required non-blank 1..255 chars) and `InventoryTransactionReverseResponse` (`item`, `batch`, `reversal_transaction`, `original_transaction`).
     - Add `InventoryTransactionDirectionFilter = Literal["all", "dispatched", "added", "returns", "adjustments"]`.
   - **Dependencies & Contracts:** Depends on Phase 1 schemas.
   - **Acceptance Criteria:** Invalid quantities, duplicate `item_id`s, and blank reversal reasons fail validation cleanly with 422.
   - **Required Tests:** `unit` Pydantic validation tests.

2. **Generalize idempotency & batch aggregation helpers and implement `dispatch_stock`, `reverse_dispatch_transaction`, and `list_transactions` filters**
   - **Objective & Scope:** Implement core dispatch, reversal, and filtered history ledger queries in `inventory_service.py`.
   - **Relevant Files:** `backend/app/services/inventory_service.py`
   - **Expected Changes:**
     - Parameterize `_reserve_idempotency_record` and `_recover_idempotency_or_raise_conflict` with `response_model: Type[T]` so all mutating endpoints reuse one idempotency implementation.
     - Add `_fetch_aggregated_items_map(db, doctor_id, item_ids, clinic_today)` for O(1) multi-item serialization.
     - Implement `dispatch_stock(...)`: acquire `lock_doctor_for_scheduling`, validate all active items exist, lock non-expired batches deterministically by sorted `item_id` (`with_for_update()` on Postgres) ordered FEFO (`expiry_date.asc().nulls_last()`, `received_at.asc()`, `id.asc()`), allocate greedily across batches, atomically decrement `remaining_quantity` with `>= 0` guard (raising `409 Conflict` on shortage), write `STOCK_DISPATCHED` transactions sharing `dispatch_group_id`, record audit event `INVENTORY_STOCK_DISPATCHED`, commit.
     - Implement `reverse_dispatch_transaction(...)`: acquire `lock_doctor_for_scheduling`, lock target `InventoryTransaction` + `InventoryBatch`, verify `STOCK_DISPATCHED` and `remaining_reversible > 0` (`409` if exhausted or `return_quantity > remaining_reversible`), atomically increment `batch.remaining_quantity`, append positive `STOCK_RETURN` linked via `parent_transaction_id=tx.id` and `dispatch_group_id=tx.dispatch_group_id`, record audit event `INVENTORY_DISPATCH_REVERSED`, commit, return updated item/batch/reversal/original tx.
     - Extend `list_transactions(...)`: add `direction`, `search`, `date_from`, `date_to` (converted via `clinic_time.get_clinic_timezone()`), `performed_by_id`, `dispatch_group_id`; hydrate reversal summaries (`reversed_quantity`, `net_quantity_delta`, `reversal_status`, `child_reversal_ids`) in 1 batch query across page `tx_ids`.
   - **Dependencies & Contracts:** Depends on Task 1 and Phase 2 `_resolve_actor`.
   - **Acceptance Criteria:** Multi-item FEFO splits, concurrent conflict rollbacks, reversals, and O(1) reversal summary hydration work atomically under SQLite & Postgres.
   - **Required Tests:** `integration` and concurrency tests in `backend/tests/test_inventory_dispatch_and_reversals.py`.

3. **Expose dispatch, reversal, and enhanced history routes**
   - **Objective & Scope:** Wire HTTP endpoints in `inventory.py` with proper RBAC and status codes.
   - **Relevant Files:** `backend/app/api/routes/inventory.py`, `backend/tests/test_inventory_dispatch_and_reversals.py`, `backend/tests/test_inventory_rbac_and_rls.py`
   - **Expected Changes:**
     - Add `POST /api/v1/inventory/dispatch` (`status_code=201`, `Idempotency-Key`, `Depends(require_inventory_dispatcher)`).
     - Add `POST /api/v1/inventory/transactions/{tx_id}/reverse` (`status_code=200`, `Idempotency-Key`, `Depends(require_inventory_dispatcher)`).
     - Extend `GET /api/v1/inventory/transactions` and `GET /api/v1/inventory/items/{item_id}/transactions` query params (`direction`, `search`, `date_from`, `date_to`, `performed_by_id`, `dispatch_group_id`).
   - **Dependencies & Contracts:** Depends on Task 2 and Phase 2 `require_inventory_dispatcher`.
   - **Acceptance Criteria:** Full test suite `backend/tests/test_inventory_*.py` passes with Pharmacist, Owner, Receptionist, and cross-tenant assertions.
   - **Required Tests:** `integration` route, RBAC, RLS/cross-tenant, and concurrency tests.

---

## Phase 4: Owner-Only Batch Metadata Edit & Unified Stock Receive Date Support

### Files
- `backend/app/schemas/inventory.py`
- `backend/app/services/inventory_service.py`
- `backend/app/api/routes/inventory.py`
- `backend/tests/test_inventory_stock_ledger.py`
- `backend/tests/test_inventory_rbac_and_rls.py`

### Edge Cases
- **Unified `received_date` on `POST /stock/receive`:** When `received_date` (`date`) is omitted, existing behavior (`utc_now`) is unchanged. When provided, if `received_date == clinic_today` use `utc_now`, otherwise normalize to `12:00` in `clinic_time.get_clinic_timezone()` converted to UTC so `received_at` never shifts calendar dates across timezones.
- **`PATCH /batches/{batch_id}` guardrails:**
  - Must NEVER allow changing `initial_quantity`, `remaining_quantity`, `item_id`, or `doctor_id` (`ConfigDict(extra="forbid")`).
  - Must reject clearing `expiry_date=None` when parent item has `is_expiry_controlled=True` (`422`).
  - Must reject explicit `null` for `purchase_price_paise` (`422`) and empty patch payloads (`422`).
  - Re-serializing parent item after editing `expiry_date` must immediately recalculate `usable_quantity`, `expired_quantity`, `expiring_soon_quantity`, `nearest_expiry_date`, and `stock_status`.

### Planned Test Cases & Methods
- `unit`: Validate `InventoryStockReceiveRequest` optional `received_date` and `InventoryBatchUpdateRequest` (`extra="forbid"`, non-null `purchase_price_paise`, at least one field in `model_fields_set`).
- `integration`:
  - `POST /api/v1/inventory/stock/receive` with explicit `received_date` persists expected `received_at` and remains 100% backward-compatible when omitted.
  - `PATCH /api/v1/inventory/batches/{batch_id}` updates `batch_number`, `expiry_date`, `purchase_price_paise`, `supplier`, `invoice_number`, rejects `extra` quantity fields (`422`), rejects clearing `expiry_date` on expiry-controlled item (`422`), updates parent item expiry metrics, and records `INVENTORY_BATCH_UPDATED` audit log.
  - RBAC: Pharmacist and Receptionist receive `403 Forbidden` on `PATCH /batches/{batch_id}`; Clinic Owner succeeds (`200`); cross-tenant clinic receives `404`.

### Tasks
1. **Extend `InventoryStockReceiveRequest` and add `InventoryBatchUpdateRequest` schemas**
   - **Objective & Scope:** Support `received_date` on unified stock receipt and strict metadata patching on batches.
   - **Relevant Files:** `backend/app/schemas/inventory.py`
   - **Expected Changes:**
     - Add `received_date: Optional[date] = None` to `InventoryStockReceiveRequest`.
     - Add `InventoryBatchUpdateRequest` (`extra="forbid"`, optional `batch_number`, `expiry_date`, `purchase_price_paise`, `supplier`, `invoice_number`, validating non-empty `model_fields_set` and non-null `purchase_price_paise`) and `InventoryBatchMutationResponse` (`item`, `batch`).
   - **Dependencies & Contracts:** Depends on Phase 1–3 schemas.
   - **Acceptance Criteria:** Schema validation rejects extra quantity fields, explicit null `purchase_price_paise`, and empty patch payloads with 422.
   - **Required Tests:** `unit` validation tests.

2. **Support `received_date` in `receive_stock` and implement `update_batch_metadata`**
   - **Objective & Scope:** Persist custom receipt date in `receive_stock` and implement audited batch metadata editing.
   - **Relevant Files:** `backend/app/services/inventory_service.py`
   - **Expected Changes:**
     - In `receive_stock(...)`: compute `received_at` from `payload.received_date` when provided (preserving `utc_now` when omitted or equal to `clinic_today`).
     - Implement `update_batch_metadata(...)`: acquire `lock_doctor_for_scheduling`, lock target `InventoryBatch` (`with_for_update()`), verify item expiry constraint, apply `model_fields_set` updates, record `INVENTORY_BATCH_UPDATED` audit log with before/after diff, commit, and return `InventoryBatchMutationResponse`.
   - **Dependencies & Contracts:** Depends on Task 1.
   - **Acceptance Criteria:** Batch expiry edits dynamically recompute parent item stock/expiry aggregations without touching batch quantities.
   - **Required Tests:** `integration` tests in `backend/tests/test_inventory_stock_ledger.py`.

3. **Register `PATCH /api/v1/inventory/batches/{batch_id}` route**
   - **Objective & Scope:** Expose owner-only batch metadata patch endpoint in `inventory.py`.
   - **Relevant Files:** `backend/app/api/routes/inventory.py`, `backend/tests/test_inventory_stock_ledger.py`, `backend/tests/test_inventory_rbac_and_rls.py`
   - **Expected Changes:**
     - Add `PATCH /api/v1/inventory/batches/{batch_id}` (`status_code=200`, `Depends(require_inventory_owner)`).
   - **Dependencies & Contracts:** Depends on Task 2 and Phase 2 `require_inventory_owner`.
   - **Acceptance Criteria:** Owner succeeds (`200`); Pharmacist/Receptionist receive `403`; cross-tenant receives `404`.
   - **Required Tests:** `integration` route and RBAC/cross-tenant tests.

---

## Phase 5: Frontend API Client, Config Constants & `inventoryDispatchUtils.ts`

### Files
- `lib/api.ts`
- `components/dashboard/inventory/inventoryConstants.ts`
- `components/dashboard/inventory/inventoryDispatchUtils.ts`
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_inventory_phase4.mjs`

### Edge Cases
- **Line budget:** `inventoryConstants.ts` is already 420 lines; add ONLY the `STOCK_DISPATCHED` entry to `INVENTORY_TRANSACTION_LABELS` (~4 lines -> ~424 lines `< 450`). Place `INVENTORY_WORKSPACE_TABS`, `DISPATCH_QUICK_QUANTITIES`, `HISTORY_DIRECTION_FILTERS`, `REVERSAL_STATUS_META`, `computeFefoBatchSplits`, and `groupTransactionsByDispatch` inside `inventoryDispatchUtils.ts`.
- Fractional quantities (up to 3 decimal places, e.g. `1.250`) in FEFO auto-split math must use integer milli-units (`Math.round(qty * 1000)`) to avoid floating-point drift.
- Expired batches (`is_expired === true` or `remaining_quantity <= 0`) must be excluded from FEFO dispatch split previews.
- `groupTransactionsByDispatch` must preserve chronological ordering, handle legacy rows (`dispatch_group_id: null`) as standalone entries, and summarize net dispatched quantities when partial/full reversals exist.

### Planned Test Cases & Methods
- `unit`:
  - Test `computeFefoBatchSplits()` (single batch, multi-batch FEFO split, expired batch exclusion, milli-unit decimal precision, shortage flagging).
  - Test `groupTransactionsByDispatch()` (grouping shared `dispatch_group_id` rows into expandable groups with net/total quantities, handling standalone rows).
  - Test `INVENTORY_WORKSPACE_TABS`, `INVENTORY_TRANSACTION_LABELS.STOCK_DISPATCHED`, `DISPATCH_QUICK_QUANTITIES`, `HISTORY_DIRECTION_FILTERS` config shapes.
- `mock`:
  - Verify `dispatchInventoryStock`, `reverseInventoryTransaction`, `updateInventoryBatch`, optional `received_date` on `receiveInventoryStock`, and enhanced `getInventoryTransactions` query serialization in `lib/api.ts`.

### Tasks
1. **Add dispatch, reversal, batch-edit, and filtered history methods to `lib/api.ts`**
   - **Objective & Scope:** Expose typed client methods aligned 1:1 with Phases 1–4 backend contracts (`apiFetch()` with automatic silent cookie refresh).
   - **Relevant Files:** `lib/api.ts`
   - **Expected Changes:**
     - Add `"STOCK_DISPATCHED"` to `InventoryTransactionType`; add `InventoryTransactionReversalStatus`, `InventoryTransactionDirectionFilter`, `InventoryDispatchLinePayload`, `InventoryDispatchPayload`, `InventoryDispatchResponse`, `InventoryTransactionReversePayload`, `InventoryTransactionReverseResponse`, `InventoryBatchUpdatePayload`, `InventoryBatchMutationResponse`.
     - Add `received_date?: string | null` to `InventoryStockReceivePayload`.
     - Extend `InventoryTransaction` (`dispatch_group_id`, `parent_transaction_id`, `performed_by_role`, `reversed_quantity`, `net_quantity_delta`, `reversal_status`, `child_reversal_ids`).
     - Implement `dispatchInventoryStock`, `reverseInventoryTransaction`, `updateInventoryBatch`, and extend `getInventoryTransactions` / `getInventoryItemTransactions` with `direction`, `search`, `date_from`, `date_to`, `performed_by_id`, `dispatch_group_id`.
   - **Dependencies & Contracts:** Mirrors Phases 1–4 backend contracts. Parallelizable with Task 2 once types are agreed.
   - **Acceptance Criteria:** `npx tsc --noEmit` passes with zero errors.
   - **Required Tests:** `mock` URL/payload serialization checks.

2. **Add `STOCK_DISPATCHED` label to `inventoryConstants.ts` and create `inventoryDispatchUtils.ts`**
   - **Objective & Scope:** Keep `inventoryConstants.ts` under 450 lines while adding data-driven workspace/filter configs and pure FEFO/grouping helpers.
   - **Relevant Files:** `components/dashboard/inventory/inventoryConstants.ts`, `components/dashboard/inventory/inventoryDispatchUtils.ts`, `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_inventory_phase4.mjs`
   - **Expected Changes:**
     - In `inventoryConstants.ts`: add `STOCK_DISPATCHED` entry to `INVENTORY_TRANSACTION_LABELS` (`label: "Dispatched"`, `badgeClassName: "bg-rose-50 text-rose-700 border-rose-200"`).
     - In `inventoryDispatchUtils.ts`: define `INVENTORY_WORKSPACE_TABS` (`dispatch`, `intake` with `ownerOnly: true`, `history`), `DISPATCH_QUICK_QUANTITIES = [1, 2, 5, 10]`, `HISTORY_DIRECTION_FILTERS`, `REVERSAL_STATUS_META`, `computeFefoBatchSplits`, and `groupTransactionsByDispatch` (using integer milli-unit math and `sortBatchesFefo()`).
     - Register `inventoryDispatchUtils.ts` in `scripts/test_subdomain_config_ssot.mjs` (`SUBDOMAIN_BRAND_SCOPED_FILES` & `SUBDOMAIN_PALETTE_STRICT_FILES`).
   - **Dependencies & Contracts:** Depends on Task 1 types.
   - **Acceptance Criteria:** `inventoryConstants.ts` < 430 lines, `inventoryDispatchUtils.ts` < 450 lines, `npm run test:subdomains` passes.
   - **Required Tests:** `unit` tests in `scripts/test_inventory_phase4.mjs`.

---

## Phase 6: Tab 1 (`Dispatch`) 2-Step Deduction Workspace UI

### Files
- `components/dashboard/inventory/DispatchItemsTable.tsx`
- `components/dashboard/inventory/DispatchSelectionBar.tsx`
- `components/dashboard/inventory/DispatchConfirmModal.tsx`
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_inventory_phase4.mjs`

### Edge Cases
- **Zero horizontal scroll (`table-fixed w-full overflow-x-hidden`):** Columns strictly `6% | 46% | 20% | 14% | 14%`; long item names (`line-clamp-2`) and sublines (`truncate`) must never overflow horizontally.
- **Zero-stock rows:** Rows with `usable_quantity <= 0` or `is_active === false` must have disabled checkboxes and omit `Quick Deduct`, while clicking the item name still opens `InventoryItemDrawer`.
- **Single-item `Quick Deduct` vs. Multi-select:** Clicking `Quick Deduct` opens `DispatchConfirmModal` directly for `[item]` without overwriting the user's multi-select queue.
- **Non-dispatcher staff (read-only):** When `canDispatch === false`, hide row checkboxes, `Select` / `Quick Deduct` buttons, and `DispatchSelectionBar`; retain clickable item names to view drawer.
- **Concurrent stock depletion (`409 Conflict`):** If `dispatchInventoryStock` returns 409, keep `DispatchConfirmModal` open, surface the server message inside a `StatusBanner` (`variant="error"`), and offer a `Refresh Availability` button to re-fetch batch quantities without losing user-entered notes/quantities where still valid.

### Planned Test Cases & Methods
- `unit`: Render `DispatchItemsTable` (desktop `table-fixed` widths `6%`/`46%`/`20%`/`14%`/`14%`, disabled checkbox when `usable=0`, shield icon when `is_expiry_controlled`, `Quick Deduct` button, read-only mode when `canDispatch=false`, empty & filtered states).
- `unit`: Render `DispatchSelectionBar` (hidden when `selectedCount === 0`, renders `"3 items selected"`, `Clear`, and `Enter Quantities & Dispatch` when `>= 1`).
- `unit`: Render `DispatchConfirmModal` (single-item and multi-item states, `[ − | qty | + ]` stepper, `DISPATCH_QUICK_QUANTITIES` chips, live automatic FEFO multi-batch split preview, `Patient / Rx # / Note`, and `409 Conflict` `StatusBanner`).
- `mock`: Simulate `dispatchInventoryStock` submission with `Idempotency-Key` and verify `onSuccess` payload propagation.

### Tasks
1. **Build `DispatchItemsTable.tsx` (Step 1 lightweight table + mobile cards)**
   - **Objective & Scope:** Create full-width `table-fixed` Step 1 selection table with `AdaptiveDataView`.
   - **Relevant Files:** `components/dashboard/inventory/DispatchItemsTable.tsx`
   - **Expected Changes:**
     - Render 5 fixed-width columns (`6%`, `46%`, `20%`, `14%`, `14%`) inside `overflow-x-hidden`: checkbox, Item Name (`line-clamp-2` button opening drawer + shield icon) & `Category · Subline`, right-aligned `tabular-nums` `Qty Unit` + expiring/nearest-expiry line, `Badge` via `getStockStatusMeta()`, and `Select` / `✓ Selected` + `Quick Deduct` buttons (omitted when `!canDispatch`).
     - Render matching responsive mobile cards via `AdaptiveDataView`.
   - **Dependencies & Contracts:** Depends on Phase 5 constants/types. Parallelizable with Task 2.
   - **Acceptance Criteria:** `< 450` lines, zero raw `#hex` or forbidden Tailwind colors, and clean empty/loading/read-only states.
   - **Required Tests:** `unit` rendering & RBAC tests in `scripts/test_inventory_phase4.mjs`.

2. **Build `DispatchSelectionBar.tsx` (sticky bottom selection bar)**
   - **Objective & Scope:** Provide sticky bottom multi-select bar triggering Step 2.
   - **Relevant Files:** `components/dashboard/inventory/DispatchSelectionBar.tsx`
   - **Expected Changes:**
     - Sticky bar rendered when `canDispatch && selectedItems.length > 0` displaying `{N} item(s) selected`, `Clear` action, and `Enter Quantities & Dispatch` (`bg-brand-600 text-white`).
   - **Dependencies & Contracts:** Depends on Phase 5 types. Parallelizable with Task 1.
   - **Acceptance Criteria:** `< 150` lines, keyboard accessible, and strictly follows `config/theme.config.ts`.
   - **Required Tests:** `unit` visibility & label checks in `scripts/test_inventory_phase4.mjs`.

3. **Build `DispatchConfirmModal.tsx` (Step 2 quantity entry, live automatic FEFO split & confirm)**
   - **Objective & Scope:** Implement Step 2 review/deduction modal using `AdaptiveModal`.
   - **Relevant Files:** `components/dashboard/inventory/DispatchConfirmModal.tsx`, `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_inventory_phase4.mjs`
   - **Expected Changes:**
     - Fetch/refresh item batches (`getInventoryItemBatches(item.id, { include_empty: false })`) for all items in Step 2 (plus `Refresh Availability` action on `409 Conflict`).
     - Auto-focus first quantity input (`default = 1`, clamped at `usable_quantity`), provide `[ − | qty | + ]` stepper + `DISPATCH_QUICK_QUANTITIES` chips, compute live automatic FEFO batch splits via `computeFefoBatchSplits()`, optional `Patient / Rx #` (`reference_number`) and `Note` (`notes`), and submit `dispatchInventoryStock` with `generateIdempotencyKey()`.
     - Display `409 Conflict` or API errors in an inline `StatusBanner` inside the modal.
     - Register all 3 components in `scripts/test_subdomain_config_ssot.mjs`.
   - **Dependencies & Contracts:** Depends on Phase 5 (`computeFefoBatchSplits`, `dispatchInventoryStock`).
   - **Acceptance Criteria:** `< 450` lines, `npm run test:subdomains` passes, and unit/mock tests verify single-item, multi-item FEFO split, and `409` handling.
   - **Required Tests:** `unit` and `mock` tests in `scripts/test_inventory_phase4.mjs`.

---

## Phase 7: Tab 2 (`Stock Intake` · Owner-Only) & Drawer Batch Metadata Edit / Read-Only RBAC UI

### Files
- `components/dashboard/inventory/StockIntakeTab.tsx`
- `components/dashboard/inventory/EditBatchModal.tsx`
- `components/dashboard/inventory/InventoryItemDrawer.tsx`
- `components/dashboard/inventory/DrawerBatchesTab.tsx`
- `components/dashboard/inventory/DrawerOverviewTab.tsx`
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_inventory_phase4.mjs`

### Edge Cases
- **Owner-only isolation:** If a non-owner mounts `InventoryItemDrawer`, `DrawerBatchesTab`, or `DrawerOverviewTab`, `Add Stock`, `Edit Details`, `Adjust Qty`, `Save Changes`, `Deactivate`, and `Delete Item` controls must be completely absent (fail-closed `isOwner = false` default), and `StockIntakeTab` is never rendered for non-owners.
- **Multi-row submission via unified `POST /stock/receive`:** Every row with `is_expiry_controlled === true` requires an `expiry_date` before submission; on submit, rows execute with distinct per-row `Idempotency-Key`s via `receiveInventoryStock(..., received_date)`. If row `k` fails, already-succeeded rows `0..k-1` are removed/marked saved so re-clicking Submit never double-receives succeeded rows!
- **Write-off quick view:** Items with `expired_quantity > 0` appear in the `Write-Off Expired / Damaged` panel so the owner can jump directly into `StockAdjustmentModal`.
- **`EditBatchModal` constraints:** Only edits metadata (`batch_number`, `expiry_date`, `purchase_price_paise`, `supplier`, `invoice_number`); `expiry_date` cannot be cleared if `item.is_expiry_controlled` is `true`.

### Planned Test Cases & Methods
- `unit`: Render `StockIntakeTab` (shared `Supplier`/`Invoice #`/`Received Date`, dynamic add/remove rows, expiry validation for expiry-controlled items, `+ New Catalog Item` button, `Write-Off Expired / Damaged` quick list).
- `unit`: Render `EditBatchModal` (pre-populated metadata fields, INR->paise conversion, expiry-controlled required check).
- `unit`: Render `InventoryItemDrawer`, `DrawerBatchesTab`, `DrawerOverviewTab` with `isOwner={true}` vs `isOwner={false}` (Pharmacist) and verify all Add/Edit/Adjust/Delete controls are rendered for Owner and completely omitted for Pharmacist.
- `mock`: Submit multi-row intake via `receiveInventoryStock` (with `received_date` and per-row idempotency keys, including partial failure recovery) and batch metadata edit via `updateInventoryBatch`.

### Tasks
1. **Build `StockIntakeTab.tsx` (Owner-only multi-row intake + catalog/disposal tools)**
   - **Objective & Scope:** Implement Tab 2 workspace for recording multi-row new batch receipts via unified `receiveInventoryStock`, adding catalog items, and triggering write-offs.
   - **Relevant Files:** `components/dashboard/inventory/StockIntakeTab.tsx`
   - **Expected Changes:**
     - Shared intake header fields: `Receipt Type` (`STOCK_RECEIVED` / `OPENING_STOCK`), `Supplier`, `Invoice #`, `Received Date` (`getLocalTodayIso()`).
     - Multi-row table/cards: `Item` select (active items), `Batch #`, `Expiry Date`, `Qty Received`, optional `Unit Cost (₹)`, `Add Row` / `Remove Row`, live line & grand total INR summary, and sequential submission via `receiveInventoryStock` with per-row `Idempotency-Key`s and partial-failure preservation.
     - Catalog & Disposal Tools card: `+ New Catalog Item` (calls `onOpenAddItem()`) and `Write-Off Expired / Damaged` quick list showing items with `expired_quantity > 0` (plus picker for any active item) calling `onOpenWriteOff(item)`.
   - **Dependencies & Contracts:** Depends on Phase 5 `receiveInventoryStock` (`received_date`). Parallelizable with Task 2.
   - **Acceptance Criteria:** `< 450` lines; adheres strictly to `theme.config.ts` and `h-10 rounded-xl` input ergonomics.
   - **Required Tests:** `unit` and `mock` tests in `scripts/test_inventory_phase4.mjs`.

2. **Build `EditBatchModal.tsx` and update Drawer components for Owner-only mutations vs. Pharmacist read-only**
   - **Objective & Scope:** Enable owner batch metadata editing and enforce read-only drawer access for non-owners.
   - **Relevant Files:** `components/dashboard/inventory/EditBatchModal.tsx`, `components/dashboard/inventory/InventoryItemDrawer.tsx`, `components/dashboard/inventory/DrawerBatchesTab.tsx`, `components/dashboard/inventory/DrawerOverviewTab.tsx`, `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_inventory_phase4.mjs`
   - **Expected Changes:**
     - Create `EditBatchModal.tsx` using `AdaptiveModal` calling `updateInventoryBatch(batch.id, payload)`.
     - Add `isOwner?: boolean` prop (default `false` — fail-closed) to `InventoryItemDrawer`, `DrawerBatchesTab`, and `DrawerOverviewTab`.
     - In `DrawerBatchesTab`: when `isOwner` is true, show `Edit Details` (`onEditBatch`) and `Adjust Qty` (`onAdjustBatch`); when `isOwner` is false, omit both and the header `Adjust Stock` button.
     - In `InventoryItemDrawer`: gate header `Add Stock` button, `EditBatchModal` state, and `DrawerOverviewTab` edit/deactivate/delete actions to `isOwner` (render `Overview` fields read-only without mutation buttons when `!isOwner`).
     - Register `StockIntakeTab.tsx` and `EditBatchModal.tsx` in `scripts/test_subdomain_config_ssot.mjs`.
   - **Dependencies & Contracts:** Depends on Phase 5 `updateInventoryBatch`.
   - **Acceptance Criteria:** All files `< 450` lines, `npm run test:subdomains` passes, and non-owner drawer markup contains zero mutation buttons.
   - **Required Tests:** `unit` RBAC markup tests and `mock` update submission tests in `scripts/test_inventory_phase4.mjs`.

---

## Phase 8: Tab 3 (`History`) Ledger, Grouped View & Deduction Reversal UI

### Files
- `components/dashboard/inventory/InventoryHistoryTab.tsx`
- `components/dashboard/inventory/ReverseDeductionModal.tsx`
- `components/dashboard/inventory/DrawerTransactionsTab.tsx`
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_inventory_phase4.mjs`

### Edge Cases
- **Linear vs. Grouped view:** `Linear` is default (flat per-batch rows). `Grouped` collapses transactions sharing `dispatch_group_id` into expandable dispatch cards showing total items/units, `Rx #`/note, actor, and net status, while keeping standalone non-grouped receipts/adjustments inline.
- **Reversal state display:**
  - `REVERSED`: `slate` badge (`"Reversed"`), `Edit / Reverse` button hidden, link/reference to child `STOCK_RETURN` row visible.
  - `PARTIALLY_REVERSED`: `amber` badge (`"Updated · Net −{abs(net_quantity_delta)}"`), `Edit / Reverse` button still available for remaining reversible qty (`abs(quantity_delta) - reversed_quantity`).
- **Correct Actual Qty calculation:** If original dispatch was `10` and `4` were already returned (`net = 6`), entering Actual Qty `2` computes `return_quantity = 6 - 2 = 4`; entering `>= currentNet` or `< 0` shows inline validation error before submitting.
- **Staff Actor filter reuse:** Populate the Staff Actor dropdown via existing `listStaff()` + clinic owner (with best-effort error handling if `listStaff` fails so History still loads seamlessly) rather than adding a dedicated backend `actors` query.
- **Non-dispatcher staff (read-only):** When `canDispatch === false`, `Edit / Reverse` buttons are omitted across `InventoryHistoryTab`.

### Planned Test Cases & Methods
- `unit`: Render `InventoryHistoryTab` in `Linear` and `Grouped` modes with `STOCK_DISPATCHED` (active, `PARTIALLY_REVERSED`, `REVERSED`), `STOCK_RETURN`, `STOCK_RECEIVED`, and `EXPIRED_STOCK` rows; verify `HISTORY_DIRECTION_FILTERS` pills, search/date/actor filters, and `Edit / Reverse` visibility for `canDispatch={true}` vs `false`.
- `unit`: Render `ReverseDeductionModal` toggling between `Full Reverse` and `Correct Actual Qty` (verifying live `+N` return preview and validation bounds) and surfacing `409 Conflict` via `StatusBanner`.
- `unit`: Render `DrawerTransactionsTab` with `STOCK_DISPATCHED` and reversal status badges.
- `mock`: Submit reversal via `reverseInventoryTransaction` with `Idempotency-Key` and verify parent row refresh.

### Tasks
1. **Build `ReverseDeductionModal.tsx` (Full Reverse & Correct Actual Qty modal)**
   - **Objective & Scope:** Allow Owner & Pharmacist to reverse or correct a `STOCK_DISPATCHED` transaction cleanly.
   - **Relevant Files:** `components/dashboard/inventory/ReverseDeductionModal.tsx`
   - **Expected Changes:**
     - `AdaptiveModal` showing original item, batch number, original dispatched qty, already-returned qty, and current net qty.
     - Mode toggle: **Full Reverse** (`return_quantity = remainingReversible`) vs. **Correct Actual Qty** (input bounded `[0, remainingReversible)`, live preview `"Returns +{diff} {unit} to {batch}"`).
     - Required `Reason` input + quick reason chips, submits `reverseInventoryTransaction(tx.id, payload, idempotencyKey)`, and renders errors/`409 Conflict` in an inline `StatusBanner`.
   - **Dependencies & Contracts:** Depends on Phase 5 `reverseInventoryTransaction`. Parallelizable with Task 2 once props are defined.
   - **Acceptance Criteria:** `< 450` lines; enforces positive return delta and surfaces 409 conflict without losing modal context.
   - **Required Tests:** `unit` and `mock` tests in `scripts/test_inventory_phase4.mjs`.

2. **Build `InventoryHistoryTab.tsx` and update `DrawerTransactionsTab.tsx`**
   - **Objective & Scope:** Implement clinic-wide ledger view with `Linear` | `Grouped` toggle, direction pills, search/date/actor filters, and reversal linkage.
   - **Relevant Files:** `components/dashboard/inventory/InventoryHistoryTab.tsx`, `components/dashboard/inventory/DrawerTransactionsTab.tsx`, `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_inventory_phase4.mjs`
   - **Expected Changes:**
     - Build `InventoryHistoryTab.tsx`: view switcher (`Linear` default | `Grouped` via `groupTransactionsByDispatch`), `HISTORY_DIRECTION_FILTERS` pills, search input, `date_from`/`date_to` inputs, `Staff Actor` dropdown (reusing `listStaff()` + clinic owner), semantic `+qty` (`text-brand-700`) / `−qty` (`text-rose-700`) formatting, `Reversed` / `Updated · Net −X` badges, parent/child return linkage indicator, pagination, and `Edit / Reverse` button (when `canDispatch && tx.transaction_type === "STOCK_DISPATCHED" && tx.reversal_status !== "REVERSED"`) opening `ReverseDeductionModal`.
     - Update `DrawerTransactionsTab.tsx` to display `performed_by_role` and `reversal_status` badges on `STOCK_DISPATCHED` entries.
     - Register `InventoryHistoryTab.tsx` and `ReverseDeductionModal.tsx` in `scripts/test_subdomain_config_ssot.mjs`.
   - **Dependencies & Contracts:** Depends on Task 1 and Phase 5 `getInventoryTransactions` / `groupTransactionsByDispatch`.
   - **Acceptance Criteria:** `< 450` lines per file, `npm run test:subdomains` passes, and unit tests verify both Linear and Grouped rendering.
   - **Required Tests:** `unit` tests in `scripts/test_inventory_phase4.mjs`.

---

## Phase 9: `InventoryTab` Workspace Orchestration, 10s Visibility-Aware Polling & Full Verification

### Files
- `components/dashboard/inventory/InventoryTab.tsx`
- `components/dashboard/inventory/InventoryItemsTable.tsx` (delete superseded table component)
- `scripts/test_subdomain_config_ssot.mjs`
- `scripts/test_inventory_phase4.mjs`

### Edge Cases
- **Role-based default & guarded tab switching:** Default active tab is `"dispatch"`. If `doctor` changes or is non-owner, `activeTab === "intake"` must guard/fall back to `"dispatch"` and never mount `StockIntakeTab`, `AddItemModal`, `AddStockModal`, or `StockAdjustmentModal`.
- **10s visibility-aware polling + post-mutation refresh:**
  - Uses standard `apiFetch()` calls so token refresh on 401 works automatically.
  - Polls every `10_000ms` ONLY while `document.visibilityState === "visible"` (pauses when hidden, triggers an immediate silent refresh on `visibilitychange` back to `"visible"`).
  - Background polls and post-mutation refreshes run silently without flashing full-page loading skeletons or wiping `selectedItemIds` for still-active, still-usable items.
- **Clean removal of superseded `InventoryItemsTable.tsx`:** Remove `InventoryItemsTable.tsx` and its references from `scripts/test_subdomain_config_ssot.mjs` and `scripts/test_inventory_phase4.mjs` once `DispatchItemsTable.tsx` replaces it in `InventoryTab.tsx`, keeping zero dead components.
- **Line count & SSOT compliance:** `InventoryTab.tsx` stays `< 450` lines and passes `npm run test:subdomains`, `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, and full `pytest`.

### Planned Test Cases & Methods
- `unit`: Test `InventoryTab` tab visibility and rendering for Owner (sees `Dispatch`, `Stock Intake`, `History`), Pharmacist (sees `Dispatch` and `History` only; `Stock Intake`, `+ Add Stock`, `+ Add Item` absent), and non-pharmacist staff with `can_manage_inventory=True` (sees read-only `Dispatch` and `History`; no selection/deduct/reverse/intake controls).
- `mock`: Test 10s visibility-aware polling lifecycle (pauses on `visibilityState === "hidden"`, resumes + refreshes on `"visible"`, clears interval on unmount) and post-mutation refresh without clearing valid selection.
- `e2e` / full verification suite: Run `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build`.

### Tasks
1. **Refactor `InventoryTab.tsx` as thin 3-tab orchestrator with 10s visibility-aware polling**
   - **Objective & Scope:** Wire `Dispatch`, `Stock Intake` (owner-only), `History`, `InventoryItemDrawer`, owner modals (`AddItemModal`, `StockAdjustmentModal`), and visibility-aware polling.
   - **Relevant Files:** `components/dashboard/inventory/InventoryTab.tsx`
   - **Expected Changes:**
     - Compute `isOwner = isInventoryOwner(doctor)` and `canDispatch = canDispatchInventory(doctor)`.
     - Render data-driven workspace tab bar from `INVENTORY_WORKSPACE_TABS.filter((t) => !t.ownerOnly || isOwner)` (`Dispatch` | `Stock Intake` | `History`) inside header card; remove old top-header `+ Add Stock` / `+ Add Item` buttons.
     - Wire Tab 1 (`InventorySummaryBar` + filter card + `DispatchItemsTable` + `DispatchSelectionBar` + `DispatchConfirmModal`), Tab 2 (`StockIntakeTab` gated by `isOwner`, launching `AddItemModal` / `StockAdjustmentModal`), Tab 3 (`InventoryHistoryTab` with `canDispatch` & `refreshSignal`), and `InventoryItemDrawer` with `isOwner`.
     - Add `10s` visibility-aware silent refresh interval (`document.visibilityState === "visible"` + `visibilitychange` listener) plus immediate post-mutation refresh across active views.
   - **Dependencies & Contracts:** Depends on Phases 5–8.
   - **Acceptance Criteria:** `InventoryTab.tsx` is `< 450` lines and supports Owner, Pharmacist, and read-only staff workflows cleanly.
   - **Required Tests:** `unit` and `mock` orchestrator + polling tests in `scripts/test_inventory_phase4.mjs`.

2. **Retire `InventoryItemsTable.tsx`, finalize `test_subdomain_config_ssot.mjs` & `test_inventory_phase4.mjs`, and run full verification**
   - **Objective & Scope:** Clean up superseded table file and verify all automated backend, frontend, SSOT, typecheck, lint, and build checks pass.
   - **Relevant Files:** `components/dashboard/inventory/InventoryItemsTable.tsx` (delete), `scripts/test_subdomain_config_ssot.mjs`, `scripts/test_inventory_phase4.mjs`
   - **Expected Changes:**
     - Remove `InventoryItemsTable.tsx` and update `scripts/test_subdomain_config_ssot.mjs` arrays to match the final `components/dashboard/inventory/*` file set.
     - Update `scripts/test_inventory_phase4.mjs` to test `DispatchItemsTable`, `DispatchSelectionBar`, `DispatchConfirmModal`, `StockIntakeTab`, `EditBatchModal`, `InventoryHistoryTab`, `ReverseDeductionModal`, updated `InventoryItemDrawer` RBAC, and the 3-tab `InventoryTab` orchestrator.
   - **Dependencies & Contracts:** Depends on Task 1.
   - **Acceptance Criteria:**
     - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` passes 100%.
     - `npm test` (including `test:subdomains` and `test:inventory`) passes 100%.
     - `npx tsc --noEmit`, `npm run lint`, and `npm run build` succeed with zero errors.
   - **Required Tests:** All `unit`, `integration`, `mock`, and build gates above.
