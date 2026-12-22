# Desktop Dashboard Redesign — Full-Height Sidebar, Analytics Overview & Typography

**Date:** December 2026
**Status:** Implemented (committed on `mobile-redesign`; follow-up Stitch Appointments Workspace redesign & global UI palette SSOT pass documented in [`RESPONSIVE_UI_TRANSFORMATION.md`](./RESPONSIVE_UI_TRANSFORMATION.md) §19)
**Target Files:**
- [`components/dashboard/DashboardSidebar.tsx`](../../components/dashboard/DashboardSidebar.tsx) (new)
- [`components/dashboard/DashboardShell.tsx`](../../components/dashboard/DashboardShell.tsx)
- [`components/dashboard/OverviewTab.tsx`](../../components/dashboard/OverviewTab.tsx) (orchestrator)
- [`components/dashboard/overview/`](../../components/dashboard/overview/) (new: `OverviewKpiGrid`, `OverviewAnalyticsRow`, `OverviewOperationsRow`, `OverviewTodayAppointments`, `overviewTypes.ts`)
- [`app/dashboard/page.tsx`](../../app/dashboard/page.tsx) (sidebar appointments badge)
- [`app/layout.tsx`](../../app/layout.tsx) & [`tailwind.config.ts`](../../tailwind.config.ts) (font families)
- [`components/layout/AdaptiveDataView.tsx`](../../components/layout/AdaptiveDataView.tsx) (`mobileListClassName` prop)

---

## 1. Summary

| Area | Before | After |
| :--- | :--- | :--- |
| Desktop sidebar | Floating content-hugging cards (`self-start`, `w-60`) under a fixed full-width header | Full-height `DashboardSidebar` rail (`h-full`, `w-64` / `w-20` collapsed) with clinic brand block, `Menu` nav (expandable Inventory submenu), Owner Portal & Sign Out footer |
| Desktop top bar | `fixed` full-width, left-aligned `ClinicHeaderBrand`, right avatar | In-flow `shrink-0` bar in the right column, avatar only (`justify-end`); clinic brand moved into the sidebar |
| Tablet portrait (768–1023px) | Sidebar expanded by default | Sidebar defaults to compact icon rail on mount |
| Overview tab | Welcome banner + booking URL copy, 3 KPI cards (`MobileCarousel` on mobile), Today's Appointments, Quick Actions | Role-aware KPI grid, analytics row (weekly area chart, consultation mix & inventory donuts), staff/inventory operations row, Today's Appointments table/cards |
| Typography | System stack (`font-sans`) | `Instrument Sans` (body), `Red Hat Display` (`font-display`), `Red Hat Mono` (`font-mono`) via `next/font/google` |

---

## 2. Shell Layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ROOT  h-screen w-full flex bg-hospital-surface overflow-hidden overscroll-none │
│ ┌──────────────────────┐ ┌─────────────────────────────────────────────────┐ │
│ │ DashboardSidebar     │ │ RIGHT COLUMN  flex-1 min-w-0 h-full flex-col    │ │
│ │ hidden md:flex h-full│ │ ┌─────────────────────────────────────────────┐ │ │
│ │ w-64 (w-20 collapsed)│ │ │ MobileTopBar / mobile header (< md, fixed)  │ │ │
│ │ ┌──────────────────┐ │ │ │ Desktop top bar (md+, shrink-0, h-16)       │ │ │
│ │ │ Brand block h-16 │ │ │ │                     [Avatar ▾ ProfileMenu]  │ │ │
│ │ ├──────────────────┤ │ │ └─────────────────────────────────────────────┘ │ │
│ │ │ MENU [⇤]         │ │ │ ┌─────────────────────────────────────────────┐ │ │
│ │ │ Overview         │ │ │ │ <main> flex-1 min-h-0 overflow-y-auto       │ │ │
│ │ │ Appointments (3) │ │ │ │ overscroll-contain auto-hide-scrollbar      │ │ │
│ │ │ Inventory …      │ │ │ │ px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8 │ │ │
│ │ ├──────────────────┤ │ │ └─────────────────────────────────────────────┘ │ │
│ │ │ Owner Portal ↗   │ │ └─────────────────────────────────────────────────┘ │
│ │ │ Sign Out         │ │                                                     │
│ └──────────────────────┘                                                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

- The desktop header is no longer `fixed`; `<main>` therefore uses `md:pt-6` (was `md:pt-20`). Mobile keeps the fixed header and `pt-[72px]`.
- Horizontal page padding moved from the workspace wrapper onto `<main>` (`px-3 sm:px-6 lg:px-8`) so the scrollbar sits at the viewport edge.
- Scroll isolation (`overflow-hidden overscroll-none` root, `overscroll-contain` `<main>`, `handleMainScroll` class toggling) is unchanged.

---

## 3. `DashboardSidebar`

Pure presentational component; all state stays in `DashboardShell`.

```ts
interface DashboardSidebarProps {
  navItems: DashboardSidebarNavItem[];          // desktopNavItems from DashboardShell (RBAC already applied)
  activeTab: DashboardTabId;
  onTabChange: (tab: DashboardTabId) => void;
  inventorySubTab?: SidebarInventorySubTabId;  // "dispatch" | "intake" | "history"
  onInventorySubTabChange?: (subTab: SidebarInventorySubTabId) => void;
  showInventoryIntake?: boolean;               // !isStaff && doctor.scope !== "owner_portal"
  navBadges?: Partial<Record<DashboardTabId, number>>;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  clinicLogo: string;
  clinicName: string;
  clinicDisplayHost: string;                   // buildClinicSubdomainUrl(clinicSlug, "/") without scheme / trailing slash
  onLogoError: (e: React.SyntheticEvent<HTMLImageElement>) => void;
  showOwnerPortal: boolean;                    // !isStaff
  openingPortal: boolean;
  onOpenPortal: () => void;
  onLogout: () => void;
}
```

- **Brand block (`h-16`)** aligns with the desktop top bar. `DEFAULT_CLINIC_LOGO` renders on a `bg-brand-600` tile; custom logos render on a bordered white tile. Clicking navigates to `overview`.
- **Section label & expandable Inventory submenu:** Section label is `Menu` (`collapsed` hides label and submenu). When expanded (`!collapsed`), the `Inventory` item toggles an indented `INVENTORY_SUB_ITEMS` group (`Dispatch`, owner-only `Stock Intake`, `History`), auto-expanding when `activeTab === "inventory"`. `app/dashboard/page.tsx` owns `inventorySubTab` state and blocks non-owner switching to `"intake"`.
- **Nav items:** active = `bg-brand-50 text-brand-700 font-semibold`; badge pill (`bg-brand-100 text-brand-700`) when `navBadges[id] > 0`, otherwise a brand dot on the active item. Collapsed mode shows icons only with a small brand dot for non-zero badges.
- **Footer:** Owner Portal (owners only) and a rose-styled Sign Out (rose reserved for the destructive action per theme rules).
- Nav item visibility is still computed in `DashboardShell` (`Overview`, `Appointments`, `Inventory` via `hasInventoryAccess`, `Manage Staff` when `can_manage_staff !== false`, `Settings` for owners). `Android App` remains in the mobile drawer only.

### Appointments badge (`app/dashboard/page.tsx`)
- `todayBookedCount` = today's `BOOKED` appointments, fetched with `getDoctorAppointments({ from: today, to: today, status: "BOOKED", page_size: 1 })` and read from `total` (O(1) payload, per the Scalable KPI Queries rule).
- `today` is derived from local date components (no UTC skew).
- Skipped while `must_change_password` is true; refreshed whenever `activeTab` changes. Failures log via `logger.warn` and leave the badge at 0.
- Passed as `navBadges={{ appointment: todayBookedCount }}`.

---

## 4. Overview Tab Composition

`OverviewTab.tsx` is now a state/API orchestrator (~300 lines). It issues a single `Promise.allSettled` batch:

| Request | Purpose | Gate |
| :--- | :--- | :--- |
| `getDoctorAppointments({ from: today, to: today, page_size: 100 })` | Today's list + `total` | — |
| `getDoctorAppointments({ status: "BOOKED", page_size: 1 })` | Upcoming booked `total` | — |
| `getDoctorAppointments({ status: "COMPLETED", page_size: 1 })` | Completed `total` | — |
| `getDoctorAppointments({ from: today-6, to: today, page_size: 100 })` | Weekly volume series | — |
| `listStaff()` | Staff on duty, doctor load | `can_manage_staff !== false` |
| `getInventorySummary()` | Stock units, low/out counts | `hasInventoryAccess(doctor)` |
| `getInventoryItems({ include_inactive: false, page_size: 50 })` | Top 3 inventory alerts | `hasInventoryAccess(doctor)` |

Only the three core appointment requests surface errors in the banner; secondary metric failures are logged via `logger.warn` and degrade gracefully.

### Subcomponents (`components/dashboard/overview/`)

| File | Renders |
| :--- | :--- |
| `OverviewKpiGrid.tsx` | `Today's Snapshot` cards: **Appointments Today** (confirmed / done / left), **Staff On Duty** (owners/managers) *or* **Upcoming Booked**, **Inventory Stock** (inventory access; warning tone when low/out > 0), **Completion Rate** (with next visit time). Each card navigates to its tab. Grid adapts to 2/3/4 cards. |
| `OverviewAnalyticsRow.tsx` | `Clinic Analytics`: SVG **Weekly Appointment Volume** area chart (7 days, trend vs. first half of week), **Consultation Mix** donut (Confirmed/Completed/Cancelled), **Inventory Health** donut (In/Low/Out of stock, inventory access only). |
| `OverviewOperationsRow.tsx` | **Staff Shift & Doctor Load** (top 3 active doctors by today's visit share, support staff on duty, on leave) and **Inventory Alerts** (top 3 out/low stock items). Returns `null` when neither permission applies. |
| `OverviewTodayAppointments.tsx` | `Today's Appointments` via `AdaptiveDataView` — `table-fixed` desktop table, 1/2-column card grid on mobile (`mobileListClassName`), status pills, link to the Appointments tab. |
| `overviewTypes.ts` | Pure, unit-testable helpers: `buildWeeklyVolumeSeries`, `buildAreaChartGeometry`, `buildStatusBreakdown`, `buildDoctorLoadRows`, `selectInventoryAlertItems`, `computeCompletionRate`, `computeNextUpcomingLabel`, `countRemainingToday`, `buildSessionWindowLabel`, `formatSlotWindow12Hour`, `summarizeInventoryUnits`. Doctor classification uses `isDoctorRole`. |

### Removed from Overview
- Welcome banner (eyebrow, `Welcome back, Dr. …`, subtitle) — the `Dr.` prefix is no longer rendered here.
- Public booking URL pill + **Copy link** — the clinic host is now shown in the sidebar brand block (`DashboardShell` derives it via `buildClinicSubdomainUrl(clinicSlug, "/")`).
- Quick Actions cards and the mobile KPI `MobileCarousel`.

---

## 5. Typography

- `app/layout.tsx` loads `Instrument_Sans` (400–700), `Red_Hat_Display` (600–700) and `Red_Hat_Mono` (500–600) with `display: "swap"` and applies their CSS variables on `<html>`.
- `tailwind.config.ts` maps `font-sans` → `--font-instrument-sans`, `font-display` → `--font-red-hat-display`, `font-mono` → `--font-red-hat-mono` (each with system fallbacks). `<body>` keeps `font-sans`.
- Use `font-display` for headline numbers/section titles and `font-mono tabular-nums` for times and counts.

---

## 6. Test & SSOT Gate Updates

| Script | Change |
| :--- | :--- |
| `scripts/test_subdomain_config_ssot.mjs` | Adds `DashboardSidebar.tsx` and all `overview/*` files to brand-scoped and palette-strict lists; Owner Portal block is extracted from `DashboardSidebar`; whole `OverviewTab.tsx` must be palette/hex clean; `DashboardShell` must derive the clinic host via `buildClinicSubdomainUrl(clinicSlug`. |
| `scripts/test_subdomain_auth_ui.mjs` | `buildClinicSubdomainUrl(clinicSlug` asserted in `DashboardShell`; `OverviewTab` must not contain absolute `https://` URLs. |
| `scripts/test_inventory_phase3.mjs` | `loadComponent` sandbox now resolves `./DashboardSidebar`. |
| `scripts/test_issue99_remove_primary_doctor.mjs` | Asserts `OverviewTab` no longer renders a `` `Dr. ${name}` `` banner. |

---

## 7. Invariants

1. Keep `DashboardSidebar` presentational — RBAC for nav items lives in `DashboardShell`, badge data in `app/dashboard/page.tsx`.
2. Badge and KPI counts must use `page_size: 1` + `total`; never fetch full lists for counts.
3. Overview subcomponents use only `brand-*` / `hospital-*` tokens (`amber-*` / `rose-*` for warning/destructive states) and must be registered in the SSOT test file lists when added.
4. Gate staff and inventory requests on `can_manage_staff` / `hasInventoryAccess` so non-authorized roles never hit 403s from the Overview.
5. `<main>` remains the only scroll container (`overscroll-contain`); do not reintroduce a `fixed` desktop header without restoring `md:pt-20`.
