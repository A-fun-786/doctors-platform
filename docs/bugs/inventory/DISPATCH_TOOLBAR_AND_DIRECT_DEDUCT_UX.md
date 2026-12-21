# Dispatch Workspace — Toolbar Cleanup, Redundant Select Removal & One-Click `Deduct 1`

**Date:** December 21, 2026  
**Area:** Clinic Inventory UI (`InventoryTab` / `DispatchItemsTable`)  
**Status:** Resolved

## Symptoms

1. **Redundant `Select` Button in Actions Column:** Every dispatchable row and mobile card rendered a right-side `Select` / `✓ Selected` action button in addition to the selectable checkbox already rendered on the left side of the row.
2. **Cluttered Two-Step `Quick Deduct` Action:** The row action displayed a `⚡ Quick Deduct` button that still opened `DispatchConfirmModal` instead of cleanly showing and executing a direct 1-unit deduction (`Deduct 1`).
3. **Redundant `Show Inactive` & `Refresh` Top-Bar Controls:** The Dispatch filter bar exposed `Show Inactive` and manual `Refresh` controls even though active counter dispatch operates on active items and `InventoryTab` already runs 10-second visibility-aware background polling plus automatic post-mutation refreshes.

## Root Cause

- `DispatchItemsTable.tsx` duplicated row-selection triggers across both the leading checkbox column and the trailing `Actions` cell / mobile footer, stacking two buttons vertically per row.
- `InventoryTab.tsx` wired `handleQuickDeduct` to `setDispatchModalState({ items: [item], fromQueue: false })`, requiring a second modal confirmation step even for single-unit counter deductions.
- `InventoryTab.tsx` retained legacy manual refresh and inactive-item filter controls in the top bar alongside the automated silent polling lifecycle.

## Resolution

1. **Single Left-Checkbox Selection & Clean `Deduct 1` Action (`components/dashboard/inventory/DispatchItemsTable.tsx`)**
   - Removed the duplicate `Select` / `✓ Selected` button from desktop `Actions` cells and mobile cards, keeping the leading checkbox (`aria-label="Select <item>"`) as the single multi-select control.
   - Replaced `⚡ Quick Deduct` with a clean `Deduct 1` button (`Minus` icon + `Deduct 1`, switching to `Loader2` + `Deducting...` while in flight).
   - Disabled `Deduct 1` when `usable_quantity < 1` (e.g., fractional remainders like `0.5`) so fractional stock can still be dispatched via checkbox selection without triggering 1-unit shortage errors.

2. **Direct One-Click FEFO Deduction & Toolbar Simplification (`components/dashboard/inventory/InventoryTab.tsx`)**
   - Updated `handleQuickDeduct` to call `dispatchInventoryStock({ items: [{ item_id: item.id, quantity: 1 }] }, generateIdempotencyKey())` directly with per-item in-flight deduplication (`deductingSetRef`), confirmation toast feedback, silent post-mutation refresh, and zero mutation to any active multi-select queue.
   - Removed `Show Inactive` and manual `Refresh` from the Dispatch top filter bar, always querying active items (`include_inactive: false`) for counter dispatch and updating the filtered empty-state copy accordingly.

3. **Regression Coverage (`scripts/test_inventory_phase4.mjs`)**
   - Updated and expanded Dispatch table and `InventoryTab` tests (`TC-6.3`, `TC-6.5`, `TC-9.2`, `TC-9.4`) to verify removal of `Show Inactive`, `Refresh`, and right-hand `Select` buttons, fractional `< 1` button disabling, and direct one-click `Deduct 1` API execution with `Idempotency-Key` and queue preservation.

## Files Changed

- `components/dashboard/inventory/DispatchItemsTable.tsx`
- `components/dashboard/inventory/InventoryTab.tsx`
- `scripts/test_inventory_phase4.mjs`
- `docs/bugs/inventory/DISPATCH_TOOLBAR_AND_DIRECT_DEDUCT_UX.md`

## Verification

- `npm run test:inventory` — passed (Phase 3 `7/7`, Phase 4 `47/47`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed
