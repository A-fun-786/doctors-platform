# Inventory Filter Dropdowns — Balanced Custom Chevron Arrows & Intrinsic Filter Widths

**Date:** December 21, 2026  
**Area:** Clinic Inventory UI (`InventoryTab` / `InventoryHistoryTab` / `DrawerTransactionsTab`)  
**Status:** Resolved

## Symptoms

In the Dispatch filter bar (`All Categories`, `All Statuses`) and the History tab (`All Staff Actors`), the dropdown chevron arrow sat pinned to the far right edge of the select box rather than staying visually balanced with the left text padding. On wide viewports in the History tab, `All Staff Actors` also stretched across an entire 25% grid column, pushing its native arrow far away from the label.

## Root Cause

1. **Unstyled Browser-Native `<select>` Arrows:** All three filter `<select>` elements omitted `appearance-none` and used symmetric `px-3` padding without right-side icon clearance. Browsers render native `<select>` indicators flush against the right border (~2px inset) while the label had 12px left padding.
2. **Equal-Column Grid Stretching in `InventoryHistoryTab.tsx`:** `InventoryHistoryTab` laid out Search, From Date, To Date, and `All Staff Actors` in `grid-cols-1 sm:grid-cols-2 lg:grid-cols-4` with `w-full`, forcing `All Staff Actors` to occupy a full quarter of full-width desktop viewports.

## Resolution

1. **Custom Positioned `ChevronDown` & Symmetric Padding (`InventoryTab.tsx`, `InventoryHistoryTab.tsx`, `DrawerTransactionsTab.tsx`)**
   - Wrapped filter `<select>` controls in `relative inline-flex items-center` containers with `appearance-none pl-3.5 pr-9 cursor-pointer` and a pointer-transparent `ChevronDown` icon anchored at `right-3 top-1/2 -translate-y-1/2`, balancing left label inset (`14px`) and right chevron inset (`12px`).
2. **Intrinsic Filter Bar Layout in History Tab (`InventoryHistoryTab.tsx`)**
   - Replaced the `lg:grid-cols-4` filter row with a `flex-1` search field paired with intrinsic-width (`w-full sm:w-auto`) date and `All Staff Actors` controls, matching the Dispatch tab toolbar geometry.
3. **Regression Coverage (`scripts/test_inventory_phase4.mjs`)**
   - Added SSR assertions confirming `appearance-none` and balanced `pl-3.5 pr-9` select ergonomics on both `InventoryTab` and `InventoryHistoryTab`.

## Files Changed

- `components/dashboard/inventory/InventoryTab.tsx`
- `components/dashboard/inventory/InventoryHistoryTab.tsx`
- `components/dashboard/inventory/DrawerTransactionsTab.tsx`
- `scripts/test_inventory_phase4.mjs`
- `docs/bugs/inventory/BALANCED_FILTER_SELECT_DROPDOWNS.md`

## Verification

- `npm run test:inventory` — passed (Phase 3 `7/7`, Phase 4 `47/47`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed
