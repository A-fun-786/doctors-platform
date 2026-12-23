# Menu & Settings UI Architecture

## Overview
This document summarizes the dashboard navigation menu and Settings tab UI structure.

## Navigation Menu (`components/dashboard/DashboardShell.tsx`)
The dashboard shell defines `DashboardTabId` (`"overview" | "appointment" | "inventory" | "staff" | "settings" | "profile" | "android"`):

- **Clinic Workspace Identity:**
  - **Mobile:** the top bar renders `<ClinicHeaderBrand />` displaying the clinic logo (`clinicLogo` with `DEFAULT_CLINIC_LOGO` fallback and `handleClinicLogoError`) and `clinicName`.
  - **Desktop (`md+`):** the brand block at the top of [`DashboardSidebar`](../../components/dashboard/DashboardSidebar.tsx) shows the logo, `clinicName`, and the clinic subdomain host (`clinicDisplayHost`, derived from `buildClinicSubdomainUrl`). The desktop top bar now contains only the avatar/profile trigger.
  - Clicking either brand navigates directly to `overview`.
- **Desktop Sidebar (`DashboardSidebar` fed by `desktopNavItems`):**
  - Full-height rail (`w-64`, collapsible to a `w-20` icon rail; collapsed by default on tablet portrait 768–1023px) with a `Workspace` label + collapse toggle, nav list, and footer (`Owner Portal` for owners, rose `Sign Out`).
  - Optional `navBadges` pills — `Appointments` shows today's confirmed (`BOOKED`) visit count supplied by `app/dashboard/page.tsx`.
  - `Overview` (`overview`)
  - `Appointments` (`appointment`)
  - `Inventory` (`inventory`) — shown when `hasInventoryAccess(doctor)`
  - `Manage Staff` (`staff`) — shown when `doctor.can_manage_staff !== false`
  - `Settings` (`settings`) — shown for clinic owners (`!isStaff`); `app/dashboard/page.tsx` also blocks staff from switching to or rendering `settings`
  - Note: `Android App` (`android`) is intentionally excluded from `desktopNavItems` and only appended to mobile drawer `navItems` when `enableAndroidBuild && !isStaff`.
- **Mobile Slide-Out Drawer (`navItems`):**
  - Replaces a persistent mobile bottom bar so `<main>` keeps full vertical height (`px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8`) on narrow viewports.
  - Renders a compact `MENU` header bar with close (`X`) button, followed by a clinic & doctor identity block featuring the rounded-square clinic logo (`bg-brand-700` for `DEFAULT_CLINIC_LOGO`, bordered card for custom logos) with active dot, `clinicName`, and `formattedDoctorName` (clicking navigates to `profile`), an external clinic subdomain link pill (`buildClinicSubdomainUrl`), and a role badge (`Clinic Admin` or staff role) alongside practice status (`Practice Active` / `Setup Pending` / `Practice Suspended`).
  - Includes all `desktopNavItems` (with `bg-brand-50 text-brand-700` active pill styling), `Android App` (`android`) when `enableAndroidBuild && !isStaff`, an `Owner Portal` action for clinic owners, and a rose-bordered `Sign Out` button (`border-rose-200`).
- **Overview (`components/dashboard/OverviewTab.tsx` + `components/dashboard/overview/*`):**
  - `OverviewTab` is a data orchestrator; it renders `OverviewKpiGrid` (**Today's Snapshot**: Appointments Today, Staff On Duty *or* Upcoming Booked, Inventory Stock when permitted, Completion Rate), `OverviewAnalyticsRow` (weekly volume area chart, consultation mix & inventory health donuts), `OverviewOperationsRow` (staff shift/doctor load and inventory alerts), and `OverviewTodayAppointments`.
  - The former welcome banner, booking-URL copy pill, mobile KPI carousel, and Quick Actions were removed. See [`DESKTOP_DASHBOARD_REDESIGN.md`](./DESKTOP_DASHBOARD_REDESIGN.md).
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
- **Buffered Logo Upload (`hooks/useBufferedImageUpload.ts` & `ClinicEditForm.tsx`):**
  - Selecting a logo previews it locally via `URL.createObjectURL` (with automatic revocation on change/unmount) and defers the `POST /api/v1/doctor/clinic-logo` upload until the user clicks **Save Profile**; canceling discards the pending file without uploading.
  - Enforces raster image MIME validation (`ALLOWED_IMAGE_MIME_TYPES`: `image/png`, `image/jpeg`, `image/webp`) and a 2MB size limit on both client (`ClinicEditForm`) and server (magic-byte signature verification in `upload_clinic_logo`), resetting the file input on every change.
  - Replacing or resetting a logo triggers cleanup of the superseded `clinic_logos/` object in storage on `PUT /api/v1/doctor/clinic-settings`.
- **Contact Override Semantics:**
  - Sending `""` for `clinic_phone` or `clinic_email` explicitly clears the clinic override without falling back to the owner doctor's personal phone/email; `null` restores owner fallback behavior.
- Renders a clean `max-w-4xl flex flex-col gap-4` stack of cards and accordions matching all 5 Stitch Settings viewports:
  - **Clinic Identity Card & Inline Profile Editor (`components/dashboard/settings/ClinicViewCard.tsx` / `ClinicEditForm.tsx`):** Compact horizontal identity summary card with circular clinic logo (falling back to clinic initials via `getClinicInitials` when unset or broken), active status indicator, clinic name, email, subdomain host (`buildClinicSubdomainUrl`, without trailing slash), and an owner-only `Edit` / `Cancel` trigger (`aria-expanded` / `aria-controls="clinic-profile-drawer"`) that expands the inline **Clinic Profile** edit card directly below. `ClinicEditForm` presents the horizontal circular `Clinic Image` uploader (`Upload Image`, `PNG, JPG, WebP (max 2MB)`, `Reset`) and 4 clean fields (`Clinic Name`, `Location`, `Mobile`, `Email`) with `Cancel` and `Save Profile`.
  - **Clinic Hours Accordion (`components/dashboard/settings/WorkingHoursSection.tsx` & `WorkingHoursForm.tsx`):** Collapsible accordion showing today's live open/closed status and slot summary (`Day: Start – End • N slots` or `Day: Closed`). Fetches clinic working hours via `GET /api/v1/doctor/working-hours` (synced to local cache via `saveDoctorWorkingHours`) and lets clinic owners expand to edit per-day schedules (`day_schedules` keyed `'0'`–`'6'`, 30-minute intervals, up to 4 non-overlapping shifts per day, `Open All 7 Days`, `Copy to Open Days`, and closed-day toggles; normalizing fallback and per-day schedules to active shifts where `enabled !== false`) with a horizontal snap-scroll day strip and scroll dots on mobile (`< sm`) and a 7-column day grid on tablet/desktop (`sm+`), persisted via `PUT /api/v1/doctor/working-hours`.
  - **Clinic Address & Subdomain Accordion (`components/dashboard/settings/ClinicSubdomainSection.tsx`):** Collapsible accordion (`acc-card-subdomain`, `acc-btn-subdomain`, `acc-body-subdomain`) showing the left vertical `brand-700` accent bar and current subdomain host when collapsed, expanding to expose live URL copy/open actions, availability check, suggestions, 90-day rename redirect confirmation modal, and post-rename staff User ID rewrite summary.
  - **Mobile Sign Out Action (`SettingsTab.tsx`):** When `onLogout` is passed from `app/dashboard/page.tsx`, renders a mobile-only (`md:hidden`) full-width `Sign Out` button below the accordion stack for Mobile Portrait and Mobile Landscape viewports.
