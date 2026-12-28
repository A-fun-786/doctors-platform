# Owner Portal Plan & Services Mobile Overflow & Alignment Fix (Issue #175)

**Date:** December 28, 2026  
**Area:** Owner Portal (`components/portal/PortalAccountTab.tsx`, `components/portal/PortalHeader.tsx`, `components/portal/OwnerPortal.tsx`, `components/portal/PortalOverviewTab.tsx`, `components/portal/PortalSetupTab.tsx`, `components/portal/PortalSetupPreviewCard.tsx`, `components/ui/StatusBanner.tsx`)  
**Status:** Resolved

## Symptoms

On narrow mobile viewports (e.g., `360px` CSS width) in the Owner Portal **Plan & Services** tab (`PortalAccountTab`):
1. **Horizontal Overflow & Left-Edge Clipping:** Service module cards (`Appointment Scheduling`, `EMR Service`, `Medicine Inventory`, `Lab Reports`) expanded past the parent `Card` border, causing `<main>` to scroll horizontally and clipping `"Clinic Services & Modules"`, the `"3 of 4 enabled"` badge, card icons, and expanded card descriptions off the left edge under the fixed mobile header.
2. **Truncated Benefit Copy:** Single-line `truncate` (`white-space: nowrap`) on service benefit descriptions forced grid tracks wider than the mobile viewport instead of wrapping cleanly.
3. **Unconstrained Subdomain & Action Wrapping:** Long clinic subdomains and mobile workspace status action buttons lacked `min-w-0` / `break-all` / full-width mobile button alignment.

## Root Cause

- `PortalAccountTab` declared `grid sm:grid-cols-2` without `grid-cols-1` (`minmax(0, 1fr)`) and omitted `min-w-0 overflow-hidden` on both the outer `Card` containers and each service card item. Combined with `truncate` (`white-space: nowrap`) on `{item.benefit}`, CSS Grid sized the `< sm` single column to fit the unwrapped text width.
- `PortalHeader`'s `<main>` used `overflow-y-auto` without `overflow-x-hidden` (causing CSS `overflow-x` to compute to `auto`), allowing overflowing children to scroll the main viewport horizontally.

## Resolution

1. **Fixed Service Card Grid & Text Containment (`components/portal/PortalAccountTab.tsx`)**
   - Added `grid-cols-1` to `grid grid-cols-1 sm:grid-cols-2`, `min-w-0 overflow-hidden` to outer `Card`s and each service card item, and `min-w-0 flex-1` + `break-all` on the `workspaceDomain` span and confirmation slug codes.
   - Replaced `truncate` with `leading-snug line-clamp-2 sm:line-clamp-1` on service benefit copy so mobile users can read the full description without overflow and `sm+` viewports render single-line ellipsis cleanly, added `shrink-0 whitespace-nowrap` on status badges, adjusted top alignment (`items-start sm:items-center`) for wrapped rows, and made mobile workspace status buttons `w-full sm:w-auto justify-center`.
2. **Hardened Portal Viewport & Sibling Views (`PortalHeader.tsx`, `OwnerPortal.tsx`, `PortalOverviewTab.tsx`, `PortalSetupTab.tsx`, `PortalSetupPreviewCard.tsx`, `StatusBanner.tsx`)**
   - Added `overflow-x-hidden` on `<main>` in `PortalHeader.tsx` and `min-w-0` / `grid-cols-1` / `break-words` containment across Owner Portal tabs, setup subdomain suffix, and `StatusBanner`.
3. **Added Regression Gate (`scripts/test_subdomain_auth_ui.mjs`)**
   - Verified `overflow-x-hidden`, `grid grid-cols-1 sm:grid-cols-2`, `min-w-0 overflow-hidden`, and `line-clamp-2 sm:line-clamp-1` in rendered `PortalAccountTab` markup.
