# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "staff" | "settings" | "profile" | "android"`):

- **Desktop Sidebar & Mobile Bottom Bar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Settings` (`settings`)
- **Mobile Slide-Out Drawer (`navItems`):**
  - Includes all `desktopNavItems`, plus `Android App` (`android`) when `enableAndroidBuild && !isStaff`, keeping the mobile bottom bar uncluttered on narrow screens.
- **Profile Dropdown Menu (`ProfileDropdownMenu`):**
  - Displays user avatar, formatted name, email, and speciality/role.
  - Actions: **Admin Profile** / **My Profile** (navigates to `profile`) and **Sign Out**.

## Settings Tab (`components/dashboard/SettingsTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "settings"`.
- Fetches clinic-centric settings via `GET /api/v1/doctor/clinic-settings` for both clinic owners and staff members, and saves owner updates via `POST /api/v1/doctor/clinic-logo` and `PUT /api/v1/doctor/clinic-settings` without mutating doctor personal bio, Android app icon, or onboarding status.
- Renders:
  - **Settings Header & Section Navigation (`SETTINGS_SECTIONS`):** Extensible section registry starting with **Clinic Profile** (`clinic`).
  - **Clinic Profile (`ClinicViewCard` / `ClinicEditForm`):** Displays the clinic logo (with `/gosmartclinic-icon.png` fallback), clinic name, copyable clinic ID/slug, an **Edit Clinic Profile** button for clinic owners, a 3-column contact & location grid (**Clinic Location**, **Contact Phone**, **Clinic Email**), and **About Clinic**.
  - **Admin & Doctor Profile / My Profile Card:** Displays the logged-in user's name and email and navigates to the `profile` tab on click.
