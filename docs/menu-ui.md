# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "staff" | "settings" | "profile" | "android"`):

- **Desktop Sidebar & Mobile Bottom Bar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Settings` (`settings`) — shown only to clinic owners (`!isStaff`)
- **Mobile Slide-Out Drawer (`navItems`):**
  - Includes all `desktopNavItems`, plus `Android App` (`android`) when `enableAndroidBuild && !isStaff`, keeping the mobile bottom bar uncluttered on narrow screens.
- **Profile Dropdown Menu (`ProfileDropdownMenu`):**
  - Renders a single clickable identity card displaying the clinic logo, clinic name, formatted doctor/staff name, and email that navigates directly to `profile`, followed by a **Sign Out** button.

## Settings Tab (`components/dashboard/SettingsTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` and restricted to clinic owners (`activeTab === "settings" && doctor.user_type !== "staff"`).
- Fetches clinic-centric settings via `GET /api/v1/doctor/clinic-settings` for both clinic owners and staff members, and saves owner updates via `POST /api/v1/doctor/clinic-logo` and `PUT /api/v1/doctor/clinic-settings` without mutating doctor personal bio, Android app icon, or onboarding status.
- **Buffered Logo Upload (`hooks/useBufferedImageUpload.ts` & `components/ui/ImageUploader.tsx`):**
  - Selecting a logo previews it locally via `URL.createObjectURL` (with automatic revocation on change/unmount) and defers the `POST /api/v1/doctor/clinic-logo` upload until the user clicks **Save Clinic Profile**; canceling discards the pending file without uploading.
  - Enforces raster image MIME validation (`image/png`, `image/jpeg`, `image/webp`) and a 2MB size limit on both client (`ImageUploader`) and server (magic-byte signature verification in `upload_clinic_logo`).
  - Replacing or resetting a logo triggers cleanup of the superseded `clinic_logos/` object in storage on `PUT /api/v1/doctor/clinic-settings`.
- **Contact Override Semantics:**
  - Sending `""` for `clinic_phone` or `clinic_email` explicitly clears the clinic override without falling back to the owner doctor's personal phone/email; `null` restores owner fallback behavior.
- Renders:
  - **Settings Header & Section Navigation (`SETTINGS_SECTIONS`):** Extensible section registry starting with **Clinic Profile** (`clinic`).
  - **Clinic Profile (`components/dashboard/settings/ClinicViewCard.tsx` / `ClinicEditForm.tsx`):** Displays the clinic logo (with `/gosmartclinic-icon.png` fallback on missing or failed image loads), clinic name, an **Edit Clinic Profile** button for clinic owners (`!isStaff`), a 3-column contact & location grid (**Clinic Location**, **Contact Phone**, **Clinic Email**), and **About Clinic**.
