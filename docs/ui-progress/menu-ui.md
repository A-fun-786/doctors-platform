# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "inventory" | "staff" | "settings" | "profile" | "android"`):

- **Desktop Sidebar & Mobile Bottom Bar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Inventory` (`inventory`) — shown when `hasInventoryAccess(doctor)` is true
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Clinic Settings` (`settings`) — shown for clinic owners (`!isStaff`); `app/dashboard/page.tsx` also blocks staff from switching to or rendering `settings`. Opens in full-screen mode (`isFullScreenTab`), hiding the outer desktop sidebar, mobile top bar, and mobile bottom bar.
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

## Clinic Settings Tab (`components/dashboard/ClinicModuleTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "settings"` and `doctor.user_type !== "staff"`.
- **Responsive Multi-Viewport Layout:**
  - **Desktop (`>= 1024px`):** Fixed `208px` left sub-settings rail (`Clinic details`, `Schedules`, `Fees & billing`, `Modules`, `Notifications`) + independently scrollable 2-column card grid on the right.
  - **Tablet (`768px–1023px`):** Fixed `176px` left rail + independently scrollable 1-column card stack.
  - **Mobile (`< 768px`):** Opens a left slide-over menu drawer (`min(84%, 340px)`) over a dimmed backdrop; tapping any item opens a full-screen detail view with a fixed `← <Section>` header, scrollable cards, and a fixed bottom `Save changes` bar.
  - Switching sub-settings automatically resets scroll position (`scrollTop = 0`) on both desktop and mobile containers.
- **Modular Sub-Views (`components/dashboard/clinic-module/`):**
  - `clinicModuleTypes.ts`: Section registry (`CLINIC_MODULE_SECTIONS`) and typed state interfaces.
  - `EditableListCard.tsx`: Shared `EditableListCard` and `ToggleRowListCard` primitives.
  - `ClinicSectionView.tsx`: **Clinic details** — clinic icon upload (buffered via `useBufferedImageUpload`, uploaded on save via `POST /api/v1/doctor/clinic-logo`), clinic name/address/phone/email (`GET`/`PUT /api/v1/doctor/clinic-settings`), working hours summary, holidays, and busy hours.
  - `SchedulesSectionView.tsx`: **Schedules** — staff doctor selector (hydrated via `getClinicPractitioners()`), slot length, walk-ins, weekly sessions, breaks, and leave.
  - `FeesSectionView.tsx`: **Fees & billing** (consultation fees, service price list, Cash/UPI/Card toggles, invoice settings).
  - `ModulesAndNotificationsViews.tsx`: **Modules** (plan feature toggles) and **Notifications** (event triggers and message template).
