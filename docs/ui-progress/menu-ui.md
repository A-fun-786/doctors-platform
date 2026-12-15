# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "staff" | "settings" | "profile" | "android"`):

- **Clinic Workspace Header (`ClinicHeaderBrand`):**
  - Mobile top bar and desktop top bar render `<ClinicHeaderBrand />` displaying the clinic logo (`clinicLogo` with `DEFAULT_CLINIC_LOGO` fallback and `handleClinicLogoError`) and `clinicName`. Clicking the header brand navigates directly to `overview`.
- **Desktop Sidebar (`desktopNavItems`):**
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Settings` (`settings`) — shown for clinic owners (`!isStaff`); `app/dashboard/page.tsx` also blocks staff from switching to or rendering `settings`
  - `Android App` (`android`) — shown when `enableAndroidBuild && !isStaff`
- **Mobile Slide-Out Drawer (`navItems`):**
  - Replaces a persistent mobile bottom bar so `<main>` keeps full vertical height (`pt-[72px] md:pt-20 pr-1 pb-8`) on narrow viewports.
  - Renders a compact `MENU` header bar with close (`X`) button, followed by a clinic & doctor identity block featuring the rounded-square clinic logo (`bg-brand-700` for `DEFAULT_CLINIC_LOGO`, bordered card for custom logos) with active dot, `clinicName`, and `formattedDoctorName` (clicking navigates to `profile`), an external clinic subdomain link pill (`buildClinicSubdomainUrl`), and a role badge (`Clinic Admin` or staff role) alongside practice status (`Practice Active` / `Setup Pending` / `Practice Suspended`).
  - Includes all `desktopNavItems` (with `bg-brand-50 text-brand-700` active pill styling), `Android App` (`android`) when `enableAndroidBuild && !isStaff`, an `Owner Portal` action for clinic owners, and a rose-bordered `Sign Out` button (`border-rose-200`).
- **Overview Snapshot (`components/dashboard/OverviewTab.tsx`):**
  - Displays a simplified `bg-brand-700` welcome banner, a **Today's Snapshot** KPI section (`<MobileCarousel snapAlign="start" />` on `< md`, 3-column grid on `md+`), **Today's Appointments**, and Quick Actions.
- **Profile Dropdown Menu (`ProfileDropdownMenu`):**
  - Uses `resolveProfileIdentity` (`components/dashboard/profileIdentity.ts`) and `<UserAvatar />` (`components/dashboard/UserAvatar.tsx`) to separate personal identity from clinic workspace branding:
    - **Active Clinic Context Header:** Displays `clinicLogo` and `clinicName`.
    - **Clickable Personal Profile Identity Card:** Displays `UserAvatar` (personal photo or computed initials), `formattedDoctorName` (`Dr.` prefix only for staff doctors), `designation` (`Clinic Admin` or `<Role>`, with `• <speciality>` when present), and `secondaryIdentifier` (`ID: <username>` for staff or real `email` for admins, filtering out `@staff.clinic` fallback addresses), navigating directly to `profile`.
    - **Sign Out Button:** Signs the user out of the current session.

## Profile Tab (`components/dashboard/profile/ProfileViewCard.tsx`)
- Displays `doctor.role` badge (`BadgeCheck`) for staff accounts.
- Shows **User ID** (`doctor.username`) instead of **Registered Email** for staff when `username` is present, and filters out legacy `@staff.clinic` fallback emails (showing `"Not specified"` when no real email is set).
- Hides bio and clinical service edit actions for staff accounts.

## Settings Tab (`components/dashboard/SettingsTab.tsx`)
- Dynamically loaded in `app/dashboard/page.tsx` via `next/dynamic` when `activeTab === "settings"` and `doctor.user_type !== "staff"`.
- Fetches clinic-centric settings via `GET /api/v1/doctor/clinic-settings` and saves owner updates via `POST /api/v1/doctor/clinic-logo` and `PUT /api/v1/doctor/clinic-settings` without mutating doctor personal bio, Android app icon, or onboarding status.
- **Buffered Logo Upload (`hooks/useBufferedImageUpload.ts` & `components/ui/ImageUploader.tsx`):**
  - Selecting a logo previews it locally via `URL.createObjectURL` (with automatic revocation on change/unmount) and defers the `POST /api/v1/doctor/clinic-logo` upload until the user clicks **Save Clinic Profile**; canceling discards the pending file without uploading.
  - Enforces raster image MIME validation (`image/png`, `image/jpeg`, `image/webp`) and a 2MB size limit on both client (`ImageUploader`) and server (magic-byte signature verification in `upload_clinic_logo`).
  - Replacing or resetting a logo triggers cleanup of the superseded `clinic_logos/` object in storage on `PUT /api/v1/doctor/clinic-settings`.
- **Contact Override Semantics:**
  - Sending `""` for `clinic_phone` or `clinic_email` explicitly clears the clinic override without falling back to the owner doctor's personal phone/email; `null` restores owner fallback behavior.
- Renders:
  - **Settings Header & Section Navigation (`SETTINGS_SECTIONS`):** Compact layout (`space-y-2.5` with `<hr>` dividers) featuring a `Clinic Workspace` badge and an extensible section registry containing **Clinic Profile** (`clinic`) and **Working Hours** (`working-hours`).
  - **Clinic Profile (`components/dashboard/settings/ClinicViewCard.tsx` / `ClinicEditForm.tsx`):** Header with a `Building2` icon badge, subtle gradient background, and an icon-only Edit button (`Edit3` / `Loader2` spinner while loading) for clinic owners (`!isStaff`). Displays the clinic logo (with `/gosmartclinic-icon.png` fallback on missing or failed image loads), clinic name, a 3-column contact & location grid (**Location**, **Contact Phone**, **Clinic Email** with icon badges), and **About Clinic**.
  - **Working Hours (`components/dashboard/settings/WorkingHoursSection.tsx` & `WorkingHoursForm.tsx`):** Compact card header with today's open/closed status badge, active shifts, and an icon-only Edit button (`Edit3`) for clinic owners (`!isStaff`). Fetches clinic working hours via `GET /api/v1/doctor/working-hours` (synced to local cache via `saveDoctorWorkingHours`) and lets clinic owners edit per-day schedules (`day_schedules` keyed `'0'`–`'6'`, 30-minute intervals, up to 4 non-overlapping shifts per day, closed-day toggles) persisted via `PUT /api/v1/doctor/working-hours`.
