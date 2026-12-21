# History Ledger Actions — Cleaner `Reverse` Button & Full Owner-Only Stock-Added Editing

**Date:** December 21, 2026  
**Area:** Clinic Inventory Full-Stack (`InventoryHistoryTab` / `EditBatchModal` / `DrawerTransactionsTab` / `PATCH /api/v1/inventory/batches/{batch_id}`)  
**Status:** Resolved

## Symptoms

1. **Cluttered `Edit / Reverse` Action Button:** Dispatched ledger rows in the History tab displayed a bulky `Edit / Reverse` button with heavy border styling and slash-separated dual verbs.
2. **No Editing Option for Stock Added (`STOCK_RECEIVED` / `OPENING_STOCK`):** Neither the History tab nor the Item Drawer's Transactions tab exposed an `Edit` action on stock receipt rows, and `EditBatchModal` / `PATCH /api/v1/inventory/batches/{batch_id}` previously lacked support for correcting mistaken **Quantity Received** (`initial_quantity`) or **Received Date** (`received_date`).

## Root Cause

- `InventoryHistoryTab.tsx` rendered `Edit / Reverse` only for `STOCK_DISPATCHED` rows without a corresponding Owner-only `Edit` action for `STOCK_RECEIVED` and `OPENING_STOCK` entries.
- `InventoryBatchUpdateRequest` and `inventory_service.update_batch_metadata` only accepted five metadata fields (`batch_number`, `expiry_date`, `purchase_price_paise`, `supplier`, `invoice_number`) and prohibited correcting mistaken intake quantities or receipt dates.

## Resolution

1. **Cleaner `Reverse` & Owner-Only `Edit` Action Pills (`InventoryHistoryTab.tsx`, `ReverseDeductionModal.tsx`, `DrawerTransactionsTab.tsx`, `InventoryItemDrawer.tsx`)**
   - Simplified the dispatch reversal action button from `Edit / Reverse` to a compact, subtle `Reverse` pill (`h-7 px-2.5 rounded-lg border-hospital-border bg-hospital-surface/80 text-[11px] font-semibold`, brand-tinted on hover) and updated `ReverseDeductionModal`'s title to `"Reverse Deduction"`.
   - Added a matching Owner-only `Edit` pill (`Pencil` icon + `Edit`, gated by `isInventoryOwner(doctor)`) on `STOCK_RECEIVED` and `OPENING_STOCK` rows in both `InventoryHistoryTab` and `DrawerTransactionsTab`.

2. **Full Stock Intake Correction Across Quantity, Dates & Metadata (`backend/app/schemas/inventory.py`, `backend/app/services/inventory_service.py`, `lib/api.ts`, `EditBatchModal.tsx`)**
   - Extended `InventoryBatchUpdateRequest` and `InventoryBatchUpdatePayload` with optional `initial_quantity` (`Decimal > 0`, up to 3 decimals) and `received_date` (`date`), keeping `remaining_quantity`, `item_id`, and `doctor_id` non-patchable directly.
   - Updated `inventory_service.update_batch_metadata` (under `require_inventory_owner` + `lock_doctor_for_scheduling` + `FOR UPDATE` row lock) to:
     - Recompute `new_remaining = remaining_quantity + (new_initial - old_initial)` and reject reductions below already-consumed stock with `409 Conflict` (`"Cannot reduce received quantity below already used stock (... already used)."`).
     - Append an immutable `STOCK_ADJUSTMENT` ledger transaction (`"Corrected stock intake quantity (<old> -> <new> <unit>)"`) whenever `initial_quantity` changes so ledger balances remain 100% append-only and consistent.
     - Update `batch.received_at` when `received_date` changes and record full before/after diffs in `INVENTORY_BATCH_UPDATED` audit events.
   - Expanded `EditBatchModal` (`"Edit Stock Intake Details"`) with `Quantity Received` (`min="1" step="1"`), `Received Date`, live `Current Batch Stock → New Stock` preview, client-side consumed-quantity floor validation, and clean diff-aware payload construction that omits `initial_quantity` / `received_date` when unchanged.

3. **Regression Coverage (`backend/tests/test_inventory_stock_ledger.py`, `scripts/test_inventory_phase4.mjs`)**
   - Added backend test `test_patch_batch_edits_initial_quantity_and_received_date_with_audit_and_guard` covering quantity correction, `409 Conflict` floor protection, immutable `STOCK_ADJUSTMENT` ledger recording, `received_date` update, and audit diff verification.
   - Expanded frontend tests (`TC-7.6`, `TC-8.2`, `TC-8.3`, `TC-8.6`) verifying the cleaner `Reverse` button, Owner-only `Edit` button on `STOCK_RECEIVED` rows, consumed-stock guard, and `EditBatchModal` integration.

## Files Changed

- `backend/app/schemas/inventory.py`
- `backend/app/services/inventory_service.py`
- `backend/tests/test_inventory_stock_ledger.py`
- `lib/api.ts`
- `components/dashboard/inventory/EditBatchModal.tsx`
- `components/dashboard/inventory/InventoryHistoryTab.tsx`
- `components/dashboard/inventory/ReverseDeductionModal.tsx`
- `components/dashboard/inventory/DrawerTransactionsTab.tsx`
- `components/dashboard/inventory/InventoryItemDrawer.tsx`
- `scripts/test_inventory_phase4.mjs`
- `docs/bugs/inventory/HISTORY_ACTION_BUTTONS_AND_STOCK_INTAKE_EDITING.md`

## Verification

- `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests/test_inventory_*.py` — passed (`44/44`)
- `npm run test:inventory` — passed (Phase 3 `7/7`, Phase 4 `47/47`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed
