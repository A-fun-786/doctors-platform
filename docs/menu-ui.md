# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "staff" | "settings" | "profile" | "android"`):

- **Desktop Sidebar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Settings` (`settings`)
- **Mobile Navigation (`navItems`):**
  - Includes all `desktopNavItems`, plus `Android App` (`android`) when `enableAndroidBuild && !isStaff`.
- **Profile Dropdown Menu (`ProfileDropdownMenu`):**
  - Displays user avatar, formatted name, email, and speciality/role.
  - Actions: **Admin Profile** / **My Profile** (navigates to `profile`) and **Sign Out**.

## Settings Tab (`components/dashboard/SettingsTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "settings"`.
- Renders a header card (`Settings`), a **Clinic Profile** card, and a settings section card:
  - **Clinic Profile:** Displays an identity header (clinic logo/icon, clinic name, clinic ID/slug with copy action, and an **Edit Clinic Profile** button for clinic owners), a 2×2 contact & address grid (**Clinic Name**, **Mobile Number**, **Email Address**, **Clinic Address** with full text wrapping), and active clinic service badges (sourced from `profile` with fallback to `doctor.tenant`).
  - **Admin & Clinic Profile** (for clinic owners) / **My Profile** (for staff members): displays populated profile summary details (`full_name`, `email`, `speciality`/`role`) and navigates to the `profile` tab on click.
- **Recent Change:** Removed **Working Hours & Schedule**, **Staff & Access Control**, and **Account Security** cards from `SettingsTab.tsx`, and added the **Clinic Information** card.
