# Role-Based Overview Redesign (`components/dashboard/overview/`)

## Overview
`OverviewTab` adapts its layout, KPIs, and operational cards based on the authenticated user's role across three responsive layouts (Desktop, Tablet, and Mobile `<= 720px`).

## Architecture
- **[`OverviewTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/OverviewTab.tsx)**: Orchestrator that resolves the active role via `resolveOverviewRole`, fetches only role-permitted APIs in parallel (`Promise.allSettled` with stale-request sequence guards), preserves the patient booking URL banner, and dispatches to the matching role component via `ROLE_VIEW_MAP`.
- **[`overview.css`](file:///Users/emanur/doctors-platform/components/dashboard/overview/overview.css)**: Imported in `app/layout.tsx`. Full-width workspace layout with teal/white palette (`#0F6E66`, `#E0F1EF`, `#F6F8F9`), `3fr / 2fr` desktop & tablet grid, and `<= 720px` mobile layout (full-width highlighted KPI + 2-column secondary KPIs, single-column stacked cards, full-width action buttons).
- **[`overviewUtils.ts`](file:///Users/emanur/doctors-platform/components/dashboard/overview/overviewUtils.ts)** & **[`OverviewPrimitives.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/OverviewPrimitives.tsx)**: Pure `O(N)` helpers (`resolveOverviewRole`, `computeDoctorProgress`, `buildTokenMap`, `summarizeAppointments`, `buildStockAlerts`, `buildTodaySessions`) and shared cards (`OverviewStatCard`, `OverviewCard`, `OverviewQueueItem`, `OverviewInfoRow`, `DoctorsOnDutyCard`).

## Role Views
1. **[`AdminOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/AdminOverview.tsx)** (Clinic Owner): Clinic KPIs, per-doctor progress bars, today's appointment queue, needs-attention stock/roster alerts, inventory summary, and active staff on duty.
2. **[`DoctorOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/DoctorOverview.tsx)**: Personal KPIs, active consultation card (`Finish` calls `completeAppointment`), waiting/upcoming queue, today's working sessions & break, and follow-ups due.
3. **[`NurseOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/NurseOverview.tsx)**: Vitals pending/done KPIs, check-in & vitals queue, doctors on duty, and clinical scope guidance.
4. **[`ReceptionistOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/ReceptionistOverview.tsx)**: Arrival/waiting/consult/done KPIs, check-in & send-to-doctor queue, quick booking actions, and doctors on duty.
5. **[`PharmacistOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/PharmacistOverview.tsx)**: Live inventory KPIs (`getInventorySummary`), stock alerts (`getInventoryItems`), and direct navigation to the Inventory workspace.

## Verification
- `npx tsc --noEmit`
- `NEXT_PUBLIC_API_URL="" npm run lint`
- `npm run test:dashboard` (includes `test_overview_utils.mjs`)
- `node scripts/test_subdomain_config_ssot.mjs && node scripts/test_subdomain_auth_ui.mjs && node scripts/test_issue99_remove_primary_doctor.mjs && npm run test:inventory`
