# Stock Intake Form — Duplicate Plus Icon, Past-Expiry Restriction & Numeric Stepper Ergonomics

**Date:** December 21, 2026  
**Area:** Clinic Inventory UI (`StockIntakeTab` / `AddStockModal` / `AddStockMoreDetails` / `EditBatchModal`)  
**Status:** Resolved

## Symptoms

1. **Duplicate Plus Icon on `New Catalog Item`:** The button rendered `<Plus />` alongside `+ New Catalog Item` text, showing two consecutive plus icons (`+ + New Catalog Item`).
2. **Past Expiry Dates Permitted in Stock Intake:** The expiry date picker allowed selecting dates earlier than today and permitted submitting already-expired batches via the Stock Intake UI.
3. **Non-Integer `Qty Received` Stepper Increments:** Clicking the browser increment/decrement arrows on `Qty Received` (`min="0.001" step="any"`) stepped from `0.001` to `1.001` instead of clean integer increments (`1, 2, 3...`).
4. **Fine `0.01` `Unit Cost` Stepper Increments:** Clicking the increment/decrement arrows on `Unit Cost` (`step="0.01"`) adjusted INR cost by single paise (`0.01`) instead of `0.5` rupee steps.

## Root Cause

- `StockIntakeTab.tsx` combined a `<Plus className="w-4 h-4" />` icon with a literal `+` prefix inside `<span>+ New Catalog Item</span>`.
- `StockIntakeTab.tsx` and `AddStockModal.tsx` omitted `min={todayIso}` on expiry `<input type="date">` fields and treated past expiry dates as a non-blocking amber warning rather than a validation error.
- `Qty Received` used `min="0.001" step="any"`, causing browser number steppers to anchor `stepBase` at `0.001`, while `Unit Cost` used `step="0.01"`.

## Resolution

1. **Single Leading `Plus` Icon (`components/dashboard/inventory/StockIntakeTab.tsx`)**
   - Updated the catalog button text from `+ New Catalog Item` to `New Catalog Item` alongside the existing `<Plus />` icon.
2. **Past Expiry Date Prevention (`StockIntakeTab.tsx`, `AddStockModal.tsx`, `AddStockMoreDetails.tsx`)**
   - Added `min={todayIso}` (`getLocalTodayIso()`) to expiry `<input type="date">` controls so past calendar dates are disabled in the date picker.
   - Enforced `isDateExpired(trimmedExpiry, todayIso)` rejection (`"Expiry date cannot be in the past."`) in `validateIntakeDraft` and `validateAndBuildReceivePayload`, surfacing immediate inline error feedback before submission.
3. **Integer Quantity & `0.5` Unit Cost Steppers (`StockIntakeTab.tsx`, `AddStockModal.tsx`, `EditBatchModal.tsx`)**
   - Set `min="1" step="1"` on `Qty Received` number inputs so spinner arrows step by integers (`1, 2, 3...`).
   - Set `min="0" step="0.5"` on `Unit Cost` number inputs so spinner arrows step by `₹0.5` (`0, 0.5, 1, 1.5...`), paired with `noValidate` on `<form>` elements so manually entered decimal values (up to 3 decimals for quantity and 2 decimals for INR paise) continue to pass through custom React validation without HTML5 `stepMismatch` blocking.
4. **Regression Coverage (`scripts/test_inventory_phase4.mjs`)**
   - Added assertions verifying absence of `+ New Catalog Item`, `min={todayIso}` and past-expiry rejection, `min="1" step="1"` on quantity inputs, and `min="0" step="0.5"` on unit cost inputs.

## Files Changed

- `components/dashboard/inventory/StockIntakeTab.tsx`
- `components/dashboard/inventory/AddStockModal.tsx`
- `components/dashboard/inventory/AddStockMoreDetails.tsx`
- `components/dashboard/inventory/EditBatchModal.tsx`
- `scripts/test_inventory_phase4.mjs`
- `docs/bugs/inventory/STOCK_INTAKE_FORM_CONTROLS_AND_VALIDATION.md`

## Verification

- `npm run test:inventory` — passed (Phase 3 `7/7`, Phase 4 `47/47`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed
