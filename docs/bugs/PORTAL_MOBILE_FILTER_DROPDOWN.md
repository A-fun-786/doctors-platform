# Owner Portal Mobile Alignment & Filter Dropdown Optimization (Issue #174)

**Date:** December 28, 2026  
**Area:** Shared UI Primitives (`components/ui/FilterDropdown.tsx`, `components/ui/SummarySection.tsx`), Owner Portal (`components/portal/PortalOverviewTab.tsx`)  
**Status:** Resolved

## Symptoms

On narrow mobile viewports (e.g., `360px` width) in the Owner Portal Overview (`PortalOverviewTab`):
1. **Unbalanced Workspace Header & Wrapped Filter Bar:** The top workspace context card used `flex-wrap` with `SegmentedTabs` (`fullWidthOnMobile={false}`), causing the `Day | Week | Month` filter strip and `CopyButton` to wrap below the clinic identity block as an unstretched `auto`-width row with unused space on the right.
2. **Awkward Hostname Wrapping & Icon Alignment:** Long workspace domains (such as `md-matloob-alam.staging.gosmartclinic.com`) lacked `min-w-0` / truncation containment next to the vertically centered clinic logo icon.
3. **Summary Card Label Clipping & Service Badge Squeeze:** In `SummarySection` (`< md` carousel), `"Appointments Today"` truncated mid-word to `"APPOINTMENT..."`, and `Service Benefits` status badges (`"Active • 21 visits"`) lacked `shrink-0 whitespace-nowrap`.

## Root Cause

- `PortalOverviewTab` rendered a wide 3-pill `SegmentedTabs` bar on `< sm` mobile viewports without a dedicated compact dropdown alternative or mobile divider/full-width alignment.
- `SummarySection` applied single-line `truncate` + `tracking-wide` to `compactMobile` carousel headers inside `w-[calc(50%-5px)]` cards.

## Resolution

1. **Created Reusable `FilterDropdown` Component (`components/ui/FilterDropdown.tsx`, exported via `components/ui/index.ts`)**
   - Accessible `aria-haspopup="listbox"` trigger (`h-10 sm:h-9 rounded-xl`) paired with a `role="listbox"` option popover, `Check` active indicator, optional `prefixLabel` and leading `icon`, and outside-click/`Escape` dismissal via `hooks/useDismissable.ts`.
   - Styled strictly with `hospital-*` and `brand-*` theme SSOT tokens.
2. **Optimized `PortalOverviewTab` Mobile Layout (`components/portal/PortalOverviewTab.tsx`)**
   - Switched the workspace card to `flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3` with `items-start sm:items-center` on the clinic identity row and `min-w-0` + `truncate` (`title={workspaceDomain}`) on the domain and location spans.
   - Added a mobile-only divider (`pt-2.5 border-t border-hospital-border/60 sm:pt-0 sm:border-t-0`) and paired `FilterDropdown` (`flex-1 min-w-0 sm:hidden`, `prefixLabel="Period"`) with `CopyButton` (`h-10 w-10 sm:h-9 sm:w-9`) on `< sm`, while preserving `SegmentedTabs` (`hidden sm:inline-flex`) on `sm+` viewports.
   - Added `items-center` and `shrink-0 whitespace-nowrap` on `Service Benefits` module rows and badges.
3. **Fixed Mobile Carousel Label Truncation (`components/ui/SummarySection.tsx`)**
   - Updated `compactMobile` header cards to use `items-start`, `leading-tight line-clamp-2 tracking-normal`, and `items-stretch` on the carousel track so two-word labels wrap cleanly at equal card heights.
4. **Updated Tests & SSOT Gates**
   - Registered `components/ui/FilterDropdown.tsx` in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` inside `scripts/test_subdomain_config_ssot.mjs`.
   - Added `FilterDropdown` SSR/listbox selection assertions and wired `PortalLogoUploadField` mocks in `scripts/test_subdomain_auth_ui.mjs`.

## Verification

- `npm run test:subdomains` — passed (`14/14`, `22/22`, `10/10`, `8/8`)
- `npx tsc --noEmit` — passed
- `npm run lint` — passed
- `npm test` — passed
- `npm run build` — passed
