# Replace Copy Button Text with Icon-Only Reusable Component (Issue #172)

**Date:** December 24, 2026  
**Area:** Shared UI Primitives (`components/ui/CopyButton.tsx`), Owner Portal, Settings, Staff & Android App Tabs  
**Status:** Resolved

## Symptoms

Across the Owner Portal (`PortalOverviewTab`), Clinic Settings (`ClinicSubdomainSection`), Staff Management (`StaffTab`, `StaffResetCodeCard`), and Android App (`AndroidAppTab`), copy actions rendered verbose text labels (such as `"Copy Staff URL"`, `"Copy URL"`, `"Copy New URL"`, `"Copy all IDs"`, `"Copy Link"`, `"Copy code"`, `"Copy instructions"`, and `"Copy ID"`) alongside duplicated local `copied` state, `setTimeout` timers, and `navigator.clipboard.writeText` handlers.

## Root Cause

Each screen implemented its own inline `<button>` with custom label text and local clipboard/timer state instead of a shared, icon-only copy primitive.

## Resolution

1. **Created Reusable `CopyButton` Component (`components/ui/CopyButton.tsx`)**
   - Renders an icon-only `Copy` button (`Check` on success) styled strictly with `brand-*` and `hospital-*` theme SSOT tokens.
   - Supports `size` (`"xs" | "sm" | "md"`), `variant` (`"ghost" | "outline"`), `tooltip` / `copiedTooltip`, `resetDelayMs` (default `2000`), `onCopy`, and `onCopyError`.
   - Includes a hover/focus-within tooltip and `title` / `aria-label` attributes, plus `useEffect` timer cleanup on unmount and re-click.
2. **Adopted `CopyButton` Consistently Across Screens**
   - `components/portal/PortalOverviewTab.tsx` & `components/portal/OwnerPortal.tsx`: Replaced `"Copy Staff URL"` and `"Copy"` buttons; removed redundant `copiedUrl` state and `handleCopyUrl` from `OwnerPortal`.
   - `components/dashboard/settings/ClinicSubdomainSection.tsx`: Replaced `"Copy URL"`, `"Copy New URL"`, and `"Copy all IDs"` buttons and removed local `copiedKey` state.
   - `components/dashboard/AndroidAppTab.tsx`: Replaced `"Copy Link"` button and removed local `copiedApkUrl` state.
   - `components/dashboard/StaffResetCodeCard.tsx`: Replaced `"Copy code"` and `"Copy instructions"` buttons and removed local `copiedKey` state.
   - `components/dashboard/StaffTab.tsx`: Replaced `"Copy ID"` buttons in both the fullscreen staff profile and credentials modal and removed local `copiedStaffId` state.
3. **Updated Regression Test Mocks**
   - Wired `components/ui/CopyButton.tsx` into `scripts/test_subdomain_auth_ui.mjs`, `scripts/test_subdomain_config_ssot.mjs`, and `scripts/test_staff_tab_suite.mjs`.

## Verification

- `npx tsc --noEmit` — passed
- `npm run lint` — passed (0 warnings/errors)
- `npm test` — passed
- `npm run build` — passed
