# Mobile Bottom Toolbar Removal & Top Padding Fix (Issue #164)

## Problem
1. On mobile viewports (`< 768px`), [`DashboardShell.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/DashboardShell.tsx) rendered a fixed bottom navigation bar (`aria-label="Mobile Navigation"`) in addition to the top-left hamburger menu drawer. This consumed vertical viewport space and overlapped mobile floating action buttons.
2. The `<main>` container used `pt-18`, which is not a valid spacing token in Tailwind v3.4 (`tailwind.config.ts`), causing `<main>` to have `0px` top padding under the `56px` fixed mobile top bar (`h-14`) and clipping top content on small windows.

## Changes
- Removed the fixed mobile bottom navigation bar (`<nav aria-label="Mobile Navigation">`) from [`DashboardShell.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/DashboardShell.tsx); mobile tab navigation remains available via the top-left hamburger menu drawer.
- Updated `<main>` padding in [`DashboardShell.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/DashboardShell.tsx) from `pt-18 md:pt-20 pr-1 pb-24 md:pb-8` to `pt-16 md:pt-20 pr-1 pb-4 md:pb-8`.

## Verification
- `npm run test:dashboard`
- `npx tsc --noEmit`
- `NEXT_PUBLIC_API_URL="" npm run lint`
- `NEXT_PUBLIC_API_URL="" npm run build`
