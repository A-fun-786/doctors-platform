# Progress SSOT: `make-implementation-plan-to-implemen`

## Done / Changed
- Created full 10-phase execution plan at `docs/features/make-implementation-plan-to-implemen/00_execution_plan.md` implementing `inventory_pharmacist_ui_prd.md`.
- Kept source code, tests, builds, and git history untouched (planning-only phase).

## Key Codebase Findings & Contracts
- **Existing `STOCK_RETURN` direction in `/stock/adjust`:** `backend/app/schemas/inventory.py` (`check_direction_matches_type`) and `backend/tests/test_inventory_stock_ledger.py` enforce negative `quantity_delta` for vendor `STOCK_RETURN`; DB constraint `ck_inventory_tx_quantity_delta_nonzero` permits both signs, so `/transactions/{tx_id}/reverse` will write positive `STOCK_RETURN` rows linked via `parent_transaction_id` without breaking `/stock/adjust`.
- **RBAC shift required:** `backend/app/api/routes/inventory.py` currently uses `require_inventory_access` on all endpoints, and `backend/tests/test_inventory_rbac_and_rls.py` expects permitted staff to `POST /items`; Phase 2 introduces `is_pharmacist_role`, `require_inventory_owner`, and `require_inventory_dispatcher` and updates that RBAC test accordingly.
- **Staff Pharmacist role:** `backend/app/models/staff.py` includes `"pharmacist"` in `NON_DOCTOR_ROLE_KEYWORDS`, but `lib/staffUtils.ts` (`STAFF_ROLE_OPTIONS`) lacks `"Pharmacist"`; Phase 2 adds `"Pharmacist"` to `STAFF_ROLE_OPTIONS`.
- **Idempotency helper coupling:** `_reserve_idempotency_record` and `_recover_idempotency_or_raise_conflict` in `backend/app/services/inventory_service.py` hardcode `InventoryStockMutationResponse`; Phase 3 generalizes them via a `response_model` parameter.
- **Multi-worker & DB pool constraints:** `backend/app/core/config.py` requires `REDIS_URL` in production/staging; Phase 5 uses Redis Pub/Sub (`gsc:inventory:events:{tenant_id}`) with an in-memory fallback and releases the SQLAlchemy DB session before streaming SSE responses.
- **Frontend SSOT gates:** Every file in `components/dashboard/inventory/` must stay `< 450` lines, use `config/theme.config.ts` tokens (`brand-*`, `hospital-*`, `amber-*`, `rose-*`, `slate-*`) and `BRAND_CONFIG`, and be registered in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in `scripts/test_subdomain_config_ssot.mjs`.

## Phase Outline
- **Phase 1:** Inventory ledger schema extensions (`STOCK_DISPATCHED`, `dispatch_group_id`, `parent_transaction_id`, `performed_by_role`) & Alembic migration `033_inventory_dispatch_and_reversals`.
- **Phase 2:** Role-based inventory access boundaries (`is_pharmacist_role`, `require_inventory_owner`, `require_inventory_dispatcher`, `STAFF_ROLE_OPTIONS`, `lib/api.ts` RBAC helpers).
- **Phase 3:** Atomic multi-item automatic FEFO `POST /dispatch`, `POST /transactions/{tx_id}/reverse`, and filtered `GET /transactions` with reversal summaries.
- **Phase 4:** Unified `received_date` support on `POST /stock/receive` and owner-only `PATCH /batches/{batch_id}` metadata editing.
- **Phase 5:** Frontend API client methods, `STOCK_DISPATCHED` label in `inventoryConstants.ts` (< 450 lines), and `inventoryDispatchUtils.ts` (configs + FEFO/grouping helpers).
- **Phase 6:** Tab 1 (`Dispatch`) UI (`DispatchItemsTable`, `DispatchSelectionBar`, `DispatchConfirmModal`).
- **Phase 7:** Tab 2 (`Stock Intake` owner-only) UI (`StockIntakeTab` using unified `receiveInventoryStock`, `EditBatchModal`, and read-only Pharmacist drawer gating).
- **Phase 8:** Tab 3 (`History`) UI (`InventoryHistoryTab` Linear/Grouped views, `ReverseDeductionModal`, `DrawerTransactionsTab` updates).
- **Phase 9:** `InventoryTab` 3-tab orchestrator, `10s` visibility-aware `apiFetch()` polling + post-mutation refresh, retirement of `InventoryItemsTable.tsx`, SSOT/UI test updates, and full verification.

## Plan Refinement
- Removed SSE / Redis Pub/Sub (`inventory_events.py`, `GET /inventory/stream`, `EventSource`, `GZipMiddleware` changes) in favor of `apiFetch()`-backed `10s` visibility-aware polling + post-mutation refresh so silent cookie refresh on 401 works without new infra or SSE auth-expiry issues.
- Removed manual `Change batch` overrides in Step 2 (`DispatchConfirmModal` & `POST /dispatch`); dispatch uses automatic FEFO (`FOR UPDATE` + `computeFefoBatchSplits()`).
- Removed separate `POST /inventory/receive-batch` endpoint; unified `StockIntakeTab` onto existing `POST /api/v1/inventory/stock/receive` extended with optional `received_date` (per-row `Idempotency-Key`s).
- Removed distinct `actors` query/schema from `GET /transactions`; `InventoryHistoryTab` reuses existing `listStaff()` (`GET /api/v1/staff`) + clinic owner for actor filtering.
- Kept `inventoryConstants.ts` under 450 lines (~424 lines) by placing `INVENTORY_WORKSPACE_TABS`, `DISPATCH_QUICK_QUANTITIES`, `HISTORY_DIRECTION_FILTERS`, and `REVERSAL_STATUS_META` alongside pure helpers in `inventoryDispatchUtils.ts`.
