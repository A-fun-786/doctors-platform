# Role & Permission-Based Overview Redesign (`components/dashboard/overview/`)

## Overview
`OverviewTab` adapts its layout, KPIs, operational cards, top action buttons, and API fetches based on both the authenticated user's **role** and their **granted permissions** (`can_manage_inventory`, `can_manage_staff`, `user_type`, `isDoctorRole`, `isPharmacistRole`) across three responsive layouts (Desktop, Tablet `<= 860px`, and Mobile `<= 720px`).

## Architecture
- **[`OverviewTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/OverviewTab.tsx)**: Orchestrator that derives `OverviewPermissions` via `resolveOverviewPermissions(doctor)`, fetches only permission-authorized APIs in parallel (`Promise.allSettled` with stale-request sequence guards), renders permission-gated top action buttons, hosts inline modals/flows (`OverviewBookModal`, `PharmacySaleView`), and dispatches to the matching role component via `ROLE_VIEW_MAP`.
- **[`overview.css`](file:///Users/emanur/doctors-platform/components/dashboard/overview/overview.css)**: Imported in `app/layout.tsx` and bound to the SSOT deep clinical teal tokens (`config/theme.config.ts` / `app/globals.css`). Full-width workspace layout with `3fr / 2fr` desktop grid, `<= 860px` single-column tablet stacking, and `<= 720px` mobile layout (full-width highlighted KPI + 2-column secondary KPIs, single-column stacked cards, full-width action buttons).
- **[`overviewUtils.ts`](file:///Users/emanur/doctors-platform/components/dashboard/overview/overviewUtils.ts)** & **[`OverviewPrimitives.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/OverviewPrimitives.tsx)**: Pure `O(N)` helpers (`resolveOverviewRole`, `resolveOverviewPermissions`, `computeDoctorProgress`, `buildTokenMap`, `summarizeAppointments`, `buildStockAlerts`, `buildTodaySessions`, `computePharmacySaleTotals`, `validatePharmacySale`, `formatOverviewInr`, `formatOverviewTxTime`) and shared cards (`OverviewStatCard`, `OverviewCard`, `OverviewQueueItem`, `OverviewInfoRow`, `DoctorsOnDutyCard`, `InventorySnapshotCard`, `StaffOnDutyCard`, `NoModulesAssignedCard`).

## Role × Permission Views
1. **[`AdminOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/AdminOverview.tsx)** (Clinic Owner): Clinic KPIs, per-doctor progress bars, today's appointment queue, needs-attention stock/roster alerts, permission-gated `InventorySnapshotCard`, and `StaffOnDutyCard`.
2. **[`DoctorOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/DoctorOverview.tsx)**: Personal KPIs, active consultation card (`Finish` gated on `canCompleteAppointments`), waiting/upcoming queue, today's working sessions & break, follow-ups due, plus `InventorySnapshotCard` / `StaffOnDutyCard` if granted.
3. **[`NurseOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/NurseOverview.tsx)**: Vitals pending/done KPIs, check-in & vitals queue, doctors on duty, clinical scope guidance, plus `InventorySnapshotCard` / `StaffOnDutyCard` if granted.
4. **[`ReceptionistOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/ReceptionistOverview.tsx)**: Arrival/waiting/consult/done KPIs, check-in & send-to-doctor queue, quick booking modal (`OverviewBookModal`), doctors on duty, plus `InventorySnapshotCard` / `StaffOnDutyCard` if granted.
5. **[`PharmacistOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/PharmacistOverview.tsx)**: Live sales/dues/stock/expiry KPIs, `Prescriptions waiting` queue, `Stock alerts`, searchable `Sales history`, inline counter sale POS (`PharmacySaleView` + printable `PharmacyInvoiceModal` backed by `dispatchInventoryStock`), and `NoModulesAssignedCard` fallback when inventory access is disabled.
6. **[`CustomRoleOverview.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/overview/CustomRoleOverview.tsx)** (`Other` — e.g. Technician, Lab Assistant): Dynamically composes KPIs, appointment/doctor cards, `InventorySnapshotCard`, `StaffOnDutyCard`, or `NoModulesAssignedCard` strictly from granted permissions.

## Verification
- `npx tsc --noEmit`
- `NEXT_PUBLIC_API_URL="" npm run lint`
- `npm run test:dashboard` (includes `test_overview_utils.mjs`)
- `node scripts/test_subdomain_config_ssot.mjs && node scripts/test_subdomain_auth_ui.mjs && node scripts/test_issue99_remove_primary_doctor.mjs && npm run test:inventory`
