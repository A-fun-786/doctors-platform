# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "inventory" | "staff" | "settings" | "profile" | "android"`):

- **Desktop Sidebar & Mobile Bottom Bar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Inventory` (`inventory`) — shown when `hasInventoryAccess(doctor)` is true
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`. On mobile (`< md`), switches the top bar to `← Manage Staff`, hides the bottom nav bar, and locks `<main>` scroll (`overflow-hidden`) so only the directory list scrolls.
  - `Clinic Settings` (`settings`) — shown for clinic owners (`!isStaff`); `app/dashboard/page.tsx` also blocks staff from switching to or rendering `settings`. Opens inside the normal dashboard layout with a YouTube-style collapsible submodule tree (`Clinic details`, `Schedules`, `Fees & billing`, `Modules`, `Notifications`) in the main left sidebar (`DashboardShell.tsx`).
- **Mobile Slide-Out Drawer (`navItems`):**
  - Includes all `desktopNavItems`, plus `Android App` (`android`) when `enableAndroidBuild && !isStaff`, keeping the mobile bottom bar uncluttered on narrow screens.
- **Profile Dropdown Menu (`ProfileDropdownMenu`):**
  - Uses `resolveProfileIdentity` (`components/dashboard/profileIdentity.ts`) and `<UserAvatar />` (`components/dashboard/UserAvatar.tsx`) to separate personal identity from clinic workspace branding:
    - **Active Clinic Context Header:** Displays `clinicLogo` and `clinicName`.
    - **Clickable Personal Profile Identity Card:** Displays `UserAvatar` (personal photo or computed initials), `formattedDoctorName` (`Dr.` prefix only for staff doctors), `designation` (`Clinic Admin` or `<Role>`, with `• <speciality>` when present), and `secondaryIdentifier` (`ID: <username>` for staff or real `email` for admins, filtering out `@staff.clinic` fallback addresses), navigating directly to `profile`.
    - **Sign Out Button:** Signs the user out of the current session.

## Profile Tab (`components/dashboard/profile/ProfileViewCard.tsx`)
- Displays `doctor.role` badge (`BadgeCheck`) for staff accounts.
- Shows **User ID** (`doctor.username`) instead of **Registered Email** for staff when `username` is present, and filters out legacy `@staff.clinic` fallback emails (showing `"Not specified"` when no real email is set).
- Hides bio and clinical service edit actions for staff accounts.

## Manage Staff Tab (`components/dashboard/StaffRedesignTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "staff"`.
- **Modular Subcomponents (`components/dashboard/staff-redesign/`):**
  - `StaffToolbar.tsx`: Single-row (`flex-nowrap`) search bar, role/duty filter dropdown with live counts, date picker popover, and `Add Staff` CTA (replaced by a floating `+` FAB on mobile `< md`).
  - `StaffSummaryCard.tsx`: Compact 3-column KPI strip (`Members`, `Doctors`, `On Duty`).
  - `StaffDirectoryCard.tsx`: Independently scrollable staff directory (`flex-1 min-h-0 overflow-y-auto` inside a viewport-locked container) with a 4-column sticky-header table on desktop/tablet (`md:table-fixed`), stacked cards on mobile, and a shared `DutyStatusButton` (guarding `"terminated"` staff).
  - `StaffFormDrawer.tsx`: Fixed-header/fixed-footer `440px` slide-over drawer (`z-[60]`, `Escape`-key support) with `Doctor` speciality selector, `YYYY-MM-DD` joining date normalization, `StaffResetCodeCard` (`compact` mode) below User ID, **Can access** (`Appointments` + `Inventory Management`), and a confirmation dialog (`role="alertdialog"`, `z-[70]`) for deletion.

## Clinic Settings Tab (`components/dashboard/ClinicModuleTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "settings"` and `doctor.user_type !== "staff"`.
- **Responsive Layout (Normal Workspace + Collapsible Sidebar Submodules):**
  - Sub-sections (`Clinic details`, `Schedules`, `Fees & billing`, `Modules`, `Notifications`) live in the main `DashboardShell` sidebar tree (desktop & mobile drawer) using the shared `CollapsibleNavGroup`, synced via `?tab=settings&settings_section=<id>` and reset when leaving `settings`.
  - Pinned section header + `Save changes` button (fixed bottom bar on mobile `< sm`) with an independently scrollable content area (`flex-1 min-h-0 overflow-y-auto overscroll-contain`).
  - Switching sub-settings automatically resets scroll position (`scrollTop = 0`) and clears status banners.
- **Modular Sub-Views (`components/dashboard/clinic-module/`):**
  - `clinicModuleTypes.ts`: Section registry (`CLINIC_MODULE_SECTIONS`) and typed state interfaces.
  - `EditableListCard.tsx`: Shared `EditableListCard` and `ToggleRowListCard` primitives.
  - `ClinicSectionView.tsx`: **Clinic details** — clinic icon upload (buffered via `useBufferedImageUpload`, uploaded on save via `POST /api/v1/doctor/clinic-logo`), clinic name/address/phone/email (`GET`/`PUT /api/v1/doctor/clinic-settings`), working hours summary, holidays, and busy hours.
  - `SchedulesSectionView.tsx`: **Schedules** — staff doctor selector (hydrated via `getClinicPractitioners()`), slot length, walk-ins, weekly sessions, breaks, and leave.
  - `FeesSectionView.tsx`: **Fees & billing** (consultation fees, service price list, Cash/UPI/Card toggles, invoice settings).
  - `ModulesAndNotificationsViews.tsx`: **Modules** (plan feature toggles) and **Notifications** (event triggers and message template).
