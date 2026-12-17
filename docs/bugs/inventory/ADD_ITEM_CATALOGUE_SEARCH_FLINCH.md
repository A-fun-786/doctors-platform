# Add Inventory Item — Catalogue Search Modal Flinch & Refresh Flicker

**Date:** December 17, 2026  
**Area:** Clinic Inventory UI (`AddItemModal` / `AddItemStepCatalogue` / `AdaptiveModal`)  
**Status:** Resolved

## Symptoms

When typing into the search field (`Search medicines, consumables, brand, generic, or strength...`) inside Step 1 of the **Add Inventory Item** modal (`AddItemModal`), the entire popup visibly flinched/jumped vertically and appeared to refresh its contents on every debounced search query.

## Root Cause

Three compounding UI behaviors caused the flinch and refresh flicker:

1. **Unmounting Existing Results While Loading (`AddItemStepCatalogue.tsx`)**
   - `AddItemModal.tsx` debounces `searchTerm` by `250ms`, updates `debouncedQuery`, and sets `catalogueLoading = true` before calling `getInventoryCatalogue()`.
   - Previously, `AddItemStepCatalogue.tsx` branched on `catalogueLoading ? <Spinner /> : ...`, which unmounted all visible `catalogueItems` rows and replaced them with a single `"Searching clinic catalogue..."` block on every search.

2. **Variable List Container Height (`max-h-72` instead of `h-72`)**
   - The scrollable results container used `max-h-72` without a fixed or minimum height.
   - Collapsing from ~4+ items (`288px`) down to the `~64px` spinner—and then expanding back to the new match count—changed the modal height by up to `~224px` per search cycle.
   - Because `AdaptiveModal` centers the dialog vertically on desktop (`md:justify-center md:items-center`), shrinking and expanding the list shifted the entire modal (header, search input, category pills, and footer) up and down by `~112px`.

3. **Dialog Layout Transition Over Backdrop Blur (`AdaptiveModal.tsx`)**
   - `AdaptiveModal` applied `transition-all` to the dialog element (`role="dialog"`). Any height change inside the dialog animated across frames over the `backdrop-blur-xs` overlay, accentuating the visual flinch across the screen.

## Resolution

1. **Fixed List Viewport & Stale-While-Revalidate Rendering (`components/dashboard/inventory/AddItemStepCatalogue.tsx`)**
   - Changed the scrollable results container from `max-h-72` to fixed `h-72` (`288px`) with `aria-busy={catalogueLoading}`, locking the modal height across initial loading, empty state, and populated results.
   - Kept existing `catalogueItems` mounted during subsequent searches so rows never flash away.
   - Moved the active search spinner (`Loader2`) inside the right side of the search input (`pr-10` on the input) whenever `catalogueLoading` is `true`.
   - Restricted the centered `"Searching clinic catalogue..."` empty-state loader to `catalogueLoading && catalogueItems.length === 0`, and vertically centered both the initial loader and `"No catalogue matches found"` state inside `h-full`.

2. **Removed Layout-Animating Transition (`components/layout/AdaptiveModal.tsx`)**
   - Removed `transition-all` from the dialog container so internal content updates never trigger whole-dialog resize animations over the backdrop.

3. **Regression Coverage (`scripts/test_inventory_phase4.mjs`)**
   - Added SSR assertions verifying `h-72 overflow-y-auto`, preservation of rendered `catalogueItems` + `aria-busy="true"` during active searches (`catalogueLoading: true` with items), and initial empty-state loading output (`catalogueLoading: true` with `[]`).

## Files Changed

- `components/dashboard/inventory/AddItemStepCatalogue.tsx`
- `components/layout/AdaptiveModal.tsx`
- `scripts/test_inventory_phase4.mjs`
- `docs/bugs/inventory/ADD_ITEM_CATALOGUE_SEARCH_FLINCH.md`

## Verification

- `npm test` — passed (including `test:inventory` Phase 3 `6/6` and Phase 4 `8/8`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed with no warnings or errors
- `npm run build` — passed (`next build`, 21/21 static pages)
