# 🏥 Hospital UI Theme Transformation — Master Plan & Progress Tracker

## 1. Executive Summary & Objective
Transform the entire project UI into an authentic, **Hospital-Centric** medical platform aesthetic.

### 🌟 Active Theme: Option 2 — Clinical Emerald & Vitality Mint (Fresh Healing Theme)
Per strict design principles, there is **no multi-color clutter** (no conflicting mix of separate blues, teals, and cyans). The entire application is architected around a **Single Source of Truth (SSOT)**:
- All colors are declared as string variables in [`config/theme.config.ts`](../config/theme.config.ts).
- The platform is driven by **one unified Clinical Emerald & Vitality Mint color scale (`50` to `950`)**:
  - `brand[950]` / `brand[900]` (`#022c22` / `#064e3b`): Deep clinical forest headers, high-contrast dark accents & CTA surfaces.
  - `brand[600]` (`#059669`): **Primary Brand Color** — CTA action buttons, active navigation indicators, and primary links.
  - `brand[700]` (`#047857`): Interactive hover feedback & WCAG AA accessible text (contrast 5.48:1).
  - `brand[500]` / `brand[400]` (`#10b981` / `#34d399`): Vitality mint accents, icon highlights, and animated live indicator pulses.
  - `brand[100]` / `brand[50]` (`#d1fae5` / `#ecfdf5`): Calming mint tints for badges, active tabs, and subtle pill backgrounds.
  - `brand[200]` (`#a7f3d0`): Crisp clinical borders, pill boundaries, and heartbeat ECG pulse highlights.
  - Clinical surfaces: Sterile pure white (`#ffffff`) and clean clinical ward slate (`#f8fafc`).

---

## 2. Color Palette & Token Design (Active Clinical Emerald Scale)

### A. Primary Brand Scale (50 - 950)
| Token | Hex | Role / Usage in UI |
| :--- | :--- | :--- |
| `brand[50]` | `#ecfdf5` | Ultra-light clinical background tint, subtle badge backgrounds |
| `brand[100]` | `#d1fae5` | Soft mint highlights, selection pills, subtle hover fills |
| `brand[200]` | `#a7f3d0` | Crisp secondary borders, pill outlines, ECG wave stroke |
| `brand[300]` | `#6ee7b7` | Active indicator glow & soft accent rings |
| `brand[400]` | `#34d399` | Vitality mint accent, dark-mode text highlights |
| `brand[500]` | `#10b981` | Secondary action buttons, badge accents, vitality mint icons |
| `brand[600]` | `#059669` | **★ Primary Brand Color** — main buttons, active tabs, key links |
| `brand[700]` | `#047857` | Button hover state, accessible text on white (WCAG AA >= 4.5:1) |
| `brand[800]` | `#065f46` | Deep forest emerald, dark tab active fill, authority titles |
| `brand[900]` | `#064e3b` | Dark clinical header element, deep container backgrounds |
| `brand[950]` | `#022c22` | Deepest Forest Emerald boundary, high-contrast footer & dark CTA |

### B. Hospital Structural & Surface Tokens
| Token | Hex | Role / Usage |
| :--- | :--- | :--- |
| `hospital.navy` | `#064e3b` | Deep Medical Forest Authority — doctor credentials & high-contrast titles |
| `hospital.navyDark` | `#022c22` | Midnight clinical dark for headers and high-contrast boundaries |
| `hospital.cyan` | `#10b981` | Diagnostic Vitality Mint accent |
| `hospital.surfaceBg` | `#f8fafc` | Clean clinic ward background (Slate 50 / subtle off-white) |
| `hospital.cardBg` | `#ffffff` | Sterile Pure White card and modal backgrounds |
| `hospital.border` | `#e2e8f0` | Crisp sterile card & table divider border (Slate 200) |
| `hospital.borderDark`| `#cbd5e1` | Stronger input and boundary border (Slate 300) |
| `hospital.textMain` | `#0f172a` | Deep slate navy (WCAG AAA primary text, 17.85:1 contrast) |
| `hospital.textMuted` | `#475569` | Clinical slate secondary text / timestamps |
| `hospital.textSubtle`| `#64748b` | Tertiary metadata / helper captions |

### C. Clinical Triage Indicators (Standardized Medical Statuses)
| Medical Status | Solid | Background Tint | Border | Usage |
| :--- | :--- | :--- | :--- | :--- |
| **Confirmed** | `#059669` (Emerald) | `#ecfdf5` | `#a7f3d0` | Booked & confirmed appointments |
| **Reschedule / Attention**| `#d97706` (Amber) | `#fffbeb` | `#fde68a` | Needs rescheduling / doctor attention |
| **Emergency / Cancelled** | `#e11d48` (Crimson) | `#fff1f2` | `#fecdd3` | Cancelled, emergency, or slot blocked |
| **Teleconsultation** | `#10b981` (Mint) | `#f0fdf4` | `#a7f3d0` | Video & remote consultation mode |

---

## 3. Transformation Roadmap & Phase Progress

| Phase | Description | Target Files | Status |
| :--- | :--- | :--- | :---: |
| **Phase 1** | **Master Theme Configuration & Automated Unit Tests** | `config/theme.config.ts`, `scripts/test_theme_config.mjs` | ✅ **DONE** |
| **Phase 2** | **Tailwind & CSS Variable Binding** | `tailwind.config.ts`, `app/globals.css` | ✅ **DONE** |
| **Phase 3** | **Brand Identity & SVG Elements** | `components/brand/BrandLogo.tsx`, `StethoscopeHeartPulseIcon.tsx` | ✅ **DONE** |
| **Phase 4** | **Landing Page Revamp (Home Page)** | `Navbar.tsx`, `Hero.tsx`, `Features.tsx`, `HowItWorks.tsx`, `PreviewSection.tsx`, `CTA.tsx` | ✅ **DONE** |
| **Phase 5** | **Doctor Dashboard Shell & Primary Tabs** | `DashboardShell.tsx`, `OverviewTab.tsx`, `ProfileTab.tsx`, `AndroidAppTab.tsx` | ✅ **DONE** |
| **Phase 5.1** | **Working Hours & Calendar Nav Core (Batch 1/4)** | `EditWorkingHoursModal.tsx`, `WorkingHoursCard.tsx`, `MobileClinicStatusCapsule.tsx`, `CalendarHeader.tsx` | ✅ **DONE (Local)** |
| **Phase 5.2** | **Calendar Grids & Date Strips (Batch 2/4)** | `MiniCalendar.tsx`, `MobileHorizonDayStrip.tsx`, `MonthView.tsx`, `WeekView.tsx`, `DayView.tsx` | ✅ **DONE (Local)** |
| **Phase 5.3** | **Appointment Modals & Reschedule Panels (Batch 3/4)**| `AddAppointmentModal.tsx`, `BlockTimeModal.tsx`, `EventDetailsModal.tsx`, `SlotActionModal.tsx`, `SlotSelectorGrid.tsx`, `RescheduleConfirmModal.tsx` | ✅ **DONE (Local)** |
| **Phase 6** | **Patient Booking Webpage & Shared Globals (Batch 4/4)**| `app/[slug]/page.tsx`, `Badge.tsx`, `Toast.tsx`, `global-error.tsx` | ✅ **DONE (Local)** |
| **Phase 7** | **Auth & Onboarding** | `app/login/page.tsx`, `app/register/page.tsx`, `app/onboarding/page.tsx` | ✅ **DONE** |
| **Phase 8** | **Automated QA & Regression Verification** | `npm test`, `npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint` | ✅ **100% PASS** |
| **Phase 9** | **Stitch Appointments Workspace & Global UI Palette SSOT Cleanup (Dec 2026)** | `AppointmentsSummaryStrip.tsx`, `CalendarHeader.tsx`, `AgendaView.tsx`, `CalendarDrawer.tsx`, `AppointmentDetailsPanel.tsx`, `components/ui/*`, `components/auth/*`, `components/layout/*`, `app/error.tsx` | ✅ **DONE** |
| **Phase 10** | **Stitch Clinic Portal (`/portal`) 5-Viewport Redesign & EMR Service Alignment (Dec 2026)** | `OwnerPortal.tsx`, `PortalHeader.tsx`, `PortalSidebar.tsx`, `PortalOverviewTab.tsx`, `PortalAnalyticsRow.tsx`, `PortalAccountTab.tsx`, `PortalSetupTab.tsx`, `portalConfig.ts` | ✅ **DONE** |

---

## 4. 4-Phase Calendar & Remaining UI Migration Breakdown

The remaining components have been categorized into a structured 4-phase rollout:

### 🟢 Batch 1: Doctor Working Hours & Calendar Navigation Core (Status: ✅ DONE LOCALLY)
- **Target Files (4 files + 1 test suite):**
  1. [`components/dashboard/calendar/modals/EditWorkingHoursModal.tsx`](../components/dashboard/calendar/modals/EditWorkingHoursModal.tsx)
  2. [`components/dashboard/calendar/sidebar/WorkingHoursCard.tsx`](../components/dashboard/calendar/sidebar/WorkingHoursCard.tsx)
  3. [`components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx`](../components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx)
  4. [`components/dashboard/calendar/views/CalendarHeader.tsx`](../components/dashboard/calendar/views/CalendarHeader.tsx)
  5. [`scripts/test_commit1_best_practices.mjs`](../scripts/test_commit1_best_practices.mjs) (Automated QA verification)
- **Key Tokens & Best Practice Fixes Applied:**
  - Modal icon container: `bg-brand-50 text-brand-600 border-brand-100`
  - Capacity banner: `from-brand-50/90 via-brand-50/60 to-brand-50/90 border-brand-200/80 text-brand-950` (strict brand tokens)
  - Total slots pill: `bg-brand-600 text-white`
  - Shift card hover: `hover:border-brand-200`, Shift badge: `bg-brand-50 text-brand-700 border-brand-200`
  - Shift slots badge: `bg-brand-50 text-brand-800 border-brand-200`
  - Shift toggle active switch: `peer-checked:bg-brand-600` with accessible `aria-label` for screen-reader compatibility
  - Form selects focus: `focus:outline-none focus:ring-brand-500/20 focus:border-brand-500` (Tailwind v3 compatible)
  - Add schedule window CTA: `border-dashed border-brand-300 bg-brand-50/40 text-brand-700 hover:bg-brand-100/70`
  - Save button: `bg-brand-600 hover:bg-brand-700`
  - WorkingHoursCard Edit CTA: `text-brand-700 bg-brand-50/80 border-brand-200 hover:bg-brand-100/80`
  - Capacity indicator dot: `bg-brand-500` with `aria-hidden="true"`
  - Mobile clinic capsule gradient: `from-brand-50/80 via-brand-50/40 to-slate-50 border-brand-100` with `aria-hidden="true"` on pulse dots
  - Upcoming shift dot: `bg-brand-500`
  - CalendarHeader View Switcher: Day/Week/Month active `bg-brand-600 hover:bg-brand-700 text-white`, inactive hover `hover:text-brand-700 hover:bg-brand-50/70`, focus `focus-visible:outline-none focus-visible:ring-brand-500`

---

### 🟢 Batch 2: Calendar Grid Views, MiniCalendar & Mobile Date Strip (Status: ✅ DONE LOCALLY)
- **Target Files (5 files + 1 test suite):**
  1. [`components/dashboard/calendar/sidebar/MiniCalendar.tsx`](../components/dashboard/calendar/sidebar/MiniCalendar.tsx)
  2. [`components/dashboard/calendar/mobile/MobileHorizonDayStrip.tsx`](../components/dashboard/calendar/mobile/MobileHorizonDayStrip.tsx)
  3. [`components/dashboard/calendar/views/MonthView.tsx`](../components/dashboard/calendar/views/MonthView.tsx)
  4. [`components/dashboard/calendar/views/WeekView.tsx`](../components/dashboard/calendar/views/WeekView.tsx)
  5. [`components/dashboard/calendar/views/DayView.tsx`](../components/dashboard/calendar/views/DayView.tsx)
  6. [`scripts/test_commit2_best_practices.mjs`](../scripts/test_commit2_best_practices.mjs) (Automated QA verification)
- **Scope, Tokens & Best Practice Fixes Applied:**
  - `MiniCalendar`: Selected date `bg-brand-600`, today badge `border-2 border-brand-600 text-brand-600 bg-brand-50 hover:bg-brand-100`, appointment day pill `bg-brand-100 text-brand-800 hover:bg-brand-200`, event dots `bg-brand-600` with `aria-hidden="true"`, date buttons announce `aria-current="date"` and `aria-pressed`.
  - `MobileHorizonDayStrip`: Jump to Today link `text-brand-600`, selected chip `bg-brand-600`, today chip `border-brand-300 bg-brand-50 text-brand-900 hover:bg-brand-100` (standard tokens without arbitrary opacities), date buttons with `aria-current="date"`, `aria-pressed`, and `aria-hidden="true"` on activity indicators.
  - `MonthView`: Selected day cell `bg-brand-50 border-brand-500`, today circle `border-brand-300 bg-brand-50` and `bg-brand-600 text-white`, booked pill `bg-brand-100 text-brand-800`, day cells with `role="button"`, `aria-current="date"`, and `aria-pressed`.
  - `WeekView`: Today column header tint `bg-brand-50 hover:bg-brand-100`, selected column header `bg-brand-50 shadow-inner`, day name `text-brand-600`, today circle `border-2 border-brand-600 text-brand-600`, selected circle `bg-brand-600 text-white`, appointment legend dot `bg-brand-600 border-brand-700` with `aria-hidden="true"`, today dot with `aria-hidden="true"`, day headers with `role="button"`, `aria-current="date"`, and `aria-pressed`.
  - `DayView`: Patient legend dot `bg-brand-500`, small slot dot `bg-brand-600` with `aria-hidden="true"`.
  - 🔒 *Note: `SHIFT_THEME_PALETTES` (multi-shift appointment slot colors) across DayView & WeekView are preserved as-is per user specification. Line 108 Summary KPI icon (`bg-blue-50 text-blue-600`) in DayView is also preserved.*

---

### 🟢 Batch 3: Appointment Booking, Time-Blocking & Rescheduling (Status: ✅ DONE LOCALLY)
- **Target Files (9 files + 1 test suite):**
  1. [`components/dashboard/calendar/modals/AddAppointmentModal.tsx`](../components/dashboard/calendar/modals/AddAppointmentModal.tsx)
  2. [`components/dashboard/calendar/modals/BlockTimeModal.tsx`](../components/dashboard/calendar/modals/BlockTimeModal.tsx)
  3. [`components/dashboard/calendar/modals/EventDetailsModal.tsx`](../components/dashboard/calendar/modals/EventDetailsModal.tsx)
  4. [`components/dashboard/calendar/modals/SlotActionModal.tsx`](../components/dashboard/calendar/modals/SlotActionModal.tsx)
  5. [`components/dashboard/calendar/panels/SlotSelectorGrid.tsx`](../components/dashboard/calendar/panels/SlotSelectorGrid.tsx)
  6. [`components/dashboard/calendar/panels/AppointmentRescheduleForm.tsx`](../components/dashboard/calendar/panels/AppointmentRescheduleForm.tsx)
  7. [`components/dashboard/calendar/panels/RescheduleConfirmModal.tsx`](../components/dashboard/calendar/panels/RescheduleConfirmModal.tsx)
  8. [`components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx`](../components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx)
  9. [`components/dashboard/calendar/panels/LeaveDetailsPanel.tsx`](../components/dashboard/calendar/panels/LeaveDetailsPanel.tsx)
  10. [`scripts/test_commit3_best_practices.mjs`](../scripts/test_commit3_best_practices.mjs) (Automated QA verification)
- **Scope, Tokens & Best Practice Fixes Applied:**
  - `SlotActionModal`: Replaced 13 instances of `outline-hidden` with `outline-none` for Tailwind v3 compatibility. Added `role="tablist"` and `role="tab"` with `aria-selected` on booking/leave tabs. Added `aria-hidden="true"` to Lucide icons and `htmlFor`/`id` bindings for accessible form inputs.
  - `AppointmentDetailsPanel`: Replaced `outline-hidden` with `outline-none` on cancellation reason input. Removed rogue `via-teal-50/30` in patient header card, harmonizing with `from-brand-50 via-brand-50/40 to-slate-50 border-brand-200`. Added `aria-label` to copy buttons and `aria-hidden="true"` to action icons.
  - `SlotSelectorGrid`: Added `aria-pressed` and dynamic `aria-label` announcing slot interval, duration, and selection state to candidate slot buttons. Standardized brand tokens by eliminating arbitrary opacities (`border-brand-200/80` ➔ `border-brand-200 hover:border-brand-300 hover:bg-brand-50`, `ring-brand-500/30` ➔ `ring-brand-500/20`).
  - `BlockTimeModal`: Added accessible `aria-label="Full Day Exclusion"` to the toggle switch. Linked labels to inputs via `htmlFor` and `id`. Added `aria-hidden="true"` to icons.
  - `AddAppointmentModal`: Linked form labels to inputs with `htmlFor` and `id`. Added `aria-hidden="true"` on indicator icons.
  - `AppointmentRescheduleForm`: Standardized callout container to `bg-brand-50 rounded-xl border border-brand-200`. Linked form fields with `htmlFor` and `id`.
  - `RescheduleConfirmModal`: Standardized new time card to `bg-brand-50 rounded-xl border border-brand-200` and added `aria-hidden="true"` on arrows and icons.
  - `LeaveDetailsPanel`: Standardized reassurance card to clean `border-brand-200 text-brand-950` without arbitrary `/80` opacity. Added `aria-label="Copy Leave ID"` and `aria-hidden="true"` on icons.

---

### 🟢 Batch 4: Public Patient Portal & Shared UI Globals (Status: ✅ DONE LOCALLY)
- **Target Files (4 files + 1 test suite):**
  1. [`app/[slug]/page.tsx`](../app/[slug]/page.tsx)
  2. [`components/ui/Badge.tsx`](../components/ui/Badge.tsx)
  3. [`components/ui/Toast.tsx`](../components/ui/Toast.tsx)
  4. [`app/global-error.tsx`](../app/global-error.tsx)
  5. [`scripts/test_commit4_best_practices.mjs`](../scripts/test_commit4_best_practices.mjs) (Automated QA verification)
- **Scope, Tokens & Best Practice Fixes Applied:**
  - `Toast.tsx`: Uses `bg-hospital-textMain`, `text-brand-400` (success), `text-brand-300` (info), and `text-rose-400` (error) to stay 100% compliant with the strict `brand-*` / `hospital-*` / `amber-*` / `rose-*` palette SSOT gate.
  - `app/[slug]/page.tsx`:
    - Replaced untokenized diagnostic banner gradient (`from-purple-700 to-slate-900`) with Clinical Emerald brand gradient (`from-brand-600 to-brand-800 text-brand-100`).
    - Harmonized diagnostic report submission form and service cards (`Diagnostics` card, confidentiality badge, input focus states `focus:ring-brand-500`, file upload dropzone `border-brand-200 bg-brand-50/40 text-brand-600`, and submit CTA `bg-brand-600 hover:bg-brand-700`).
    - Standardized healthcare commitment pillar icon container to `bg-brand-100 text-brand-700`.
    - Added accessible `htmlFor`/`id` bindings and `aria-label` / `aria-hidden` attributes across diagnostic form elements.
    - Decoupled monolithic booking flow into dedicated components under `components/public-booking/` (`AppointmentBookingForm.tsx`, `BookingConfirmationCard.tsx`, `TimeSlotPicker.tsx`).
  - `Badge.tsx`: Standardized default variant to `bg-brand-50 text-brand-700 border-brand-200`.
  - `global-error.tsx`: Retained `bg-brand-600 hover:bg-brand-700`.

---

## 5. Phase Execution Log

### ✅ Phase 1: Master Theme Configuration (Completed)
- Created [`config/theme.config.ts`](../config/theme.config.ts) containing typed brand scales, hospital surfaces, and clinical triage status tokens.
- Created [`scripts/test_theme_config.mjs`](../scripts/test_theme_config.mjs) automated test suite verifying hex formats and dynamic WCAG 2.1 AA/AAA contrast ratios.
- Integrated `npm run test:theme` into root test suite.

### ✅ Phase 2: Tailwind CSS & Global CSS Bindings (Completed)
- **Tailwind Binding:** Updated [`tailwind.config.ts`](../tailwind.config.ts) to import `HOSPITAL_THEME_COLORS` directly from `config/theme.config.ts`, replacing legacy blue with unified `brand` (50–950) and `hospital` surface tokens.
- **Global CSS Binding:** Updated [`app/globals.css`](../app/globals.css) to expose `:root` CSS custom properties (`--brand-50` through `--brand-950`, `--hospital-surface`, `--hospital-card`, `--hospital-border`, etc.) for seamless reactivity in SVGs and inline styling.

### ✅ Phase 3: Brand Identity & SVG Elements (Completed)
- **Brand Logo Icon:** Updated [`components/brand/StethoscopeHeartPulseIcon.tsx`](../components/brand/StethoscopeHeartPulseIcon.tsx) SVG squircle container to use a vibrant clinical gradient (`#10B981` Vitality Mint ➔ `#047857` Deep Emerald) with `#A7F3D0` ECG pulse line.
- Verified dynamic logo rendering in [`components/brand/BrandLogo.tsx`](../components/brand/BrandLogo.tsx).

### ✅ Phase 4: Landing Page UI Revamp (Home Page) (Completed)
Updated all landing page components to reflect Option 2 (Clinical Emerald & Vitality Mint):
- **Navbar ([`Navbar.tsx`](../components/landing/Navbar.tsx)):** Frosted glassmorphism header (`bg-white/90 backdrop-blur-md border-emerald-100/70`), active button glow (`shadow-brand-600/25`), smooth emerald hover states.
- **Hero Section ([`Hero.tsx`](../components/landing/Hero.tsx)):** Ambient radial glow, multi-tenant live pulse badge, dual-tone gradient headline, doctor profile mockup.
- **Features ([`Features.tsx`](../components/landing/Features.tsx)):** Feature icon containers with emerald tints and hover inversion (`group-hover:bg-brand-600 group-hover:text-white`), `hover:border-brand-300`.
- **How It Works ([`HowItWorks.tsx`](../components/landing/HowItWorks.tsx)):** Gradient step connector (`from-emerald-200 via-emerald-400 to-emerald-200`), counter badges (`bg-emerald-50 border-emerald-100 text-emerald-800`).
- **CTA Banner ([`CTA.tsx`](../components/landing/CTA.tsx)):** Dark gradient (`from-brand-950 via-brand-900 to-slate-950`), emerald dot grid mesh, ambient center glow, high-contrast CTA button.
- **Preview Section ([`PreviewSection.tsx`](../components/landing/PreviewSection.tsx)):** Unified with active `brand-*` emerald tokens for all mockup components and tags.

### ✅ Phase 5: Doctor Dashboard Shell & Primary Tabs (Completed)
- **Dashboard Shell ([`DashboardShell.tsx`](../components/dashboard/DashboardShell.tsx)):**
  - **Header Architecture & Redundancy Removal**: Streamlined desktop tab header by removing duplicate profile pill and logout button, establishing the floating glassmorphic top bar as the single source of truth for session and profile management.
  - **Tailwind v3 Incompatibility Fix**: Replaced all 8 instances of `focus-visible:outline-hidden` with `focus-visible:outline-none` across hamburger toggle, header logout, drawer close, nav items, sidebar collapse toggle, and bottom navigation.
  - **Accessibility (a11y) & WCAG Compliance**:
    - Added `aria-hidden="true"` to active tab live pulsing dot (`bg-brand-500`).
    - Added `aria-hidden="true"` across all decorative Lucide icons (`Menu`, `LogOut`, `X`, `PanelLeftOpen`, `PanelLeftClose`, `Activity`, and nav icons).
    - Added `aria-current="page"` dynamic announcements on active navigation buttons across mobile drawer, desktop collapsible sidebar, and mobile bottom nav bar.
    - Standardized doctor display name to `{formattedDoctorName}` across all desktop and mobile drawer headers.
  - **Automated Verification**: [`scripts/test_commit5_best_practices.mjs`](../scripts/test_commit5_best_practices.mjs) (7/7 tests passed, 100%).
- **Overview Tab ([`OverviewTab.tsx`](../components/dashboard/OverviewTab.tsx)):** Hero banner revamped to clinical emerald gradient (`from-brand-900 via-emerald-800 to-slate-900`), metrics cards with clean slate borders and brand accents, quick action CTAs (`bg-brand-600 hover:bg-brand-700`).
- **Android App Tab ([`AndroidAppTab.tsx`](../components/dashboard/AndroidAppTab.tsx)):** APK build progress track (`bg-brand-600`), notice callout boxes, and download CTA buttons aligned with brand emerald tokens.
- **Profile Tab ([`ProfileTab.tsx`](../components/dashboard/ProfileTab.tsx) & `profile/*`):** Profile view card, edit form, and avatar uploader migrated from legacy blue/indigo to clinical emerald (`brand-600`, `brand-50`, `border-brand-200`).

### ✅ Phase 5.1: Working Hours & Calendar Nav Core (Completed Locally)
- **Edit Working Hours Modal ([`EditWorkingHoursModal.tsx`](../components/dashboard/calendar/modals/EditWorkingHoursModal.tsx)):**
  - Replaced legacy `blue-*` & `indigo-*` with `brand-*` tokens across header icon, capacity banner, slot badges, input focus states, toggle switch, and primary Save button.
- **Working Hours Card ([`WorkingHoursCard.tsx`](../components/dashboard/calendar/sidebar/WorkingHoursCard.tsx)):**
  - Standardized header clock icon, "Edit" button, shift row hover states, slot pills, and capacity dots to clinical tokens.
- **Mobile Clinic Status Capsule ([`MobileClinicStatusCapsule.tsx`](../components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx)):**
  - Updated gradient container, status icon wrapper, upcoming status dot, and action links to fresh clinical mint/teal tokens.
- **Calendar Header Switcher ([`CalendarHeader.tsx`](../components/dashboard/calendar/views/CalendarHeader.tsx)):**
  - Day / Week / Month view toggle buttons unified with `bg-brand-600 hover:bg-brand-700 text-white` active state and `focus-visible:ring-brand-500` accessibility rings.

### ✅ Phase 7: Auth & Onboarding Flow (Completed)
- **Split-Panel Auth Architecture ([`EmailAuthForm.tsx`](../components/auth/EmailAuthForm.tsx), [`AuthSplitShell.tsx`](../components/auth/AuthSplitShell.tsx), [`AuthInput.tsx`](../components/auth/AuthInput.tsx), [`PasswordStrengthChecklist.tsx`](../components/auth/PasswordStrengthChecklist.tsx)):** Full-screen split-panel layout with curved dark-brand welcome panel (`from-brand-700 to-brand-900`, kept free of duplicate `BrandLogo` branding per Issue #168), soft-surface `AuthInput` fields (`bg-hospital-surface`, `focus:ring-brand-600`), 4-segment `PasswordStrengthMeter` and `PasswordStrengthChecklist`, `StatusBanner` alerts, Google Identity Services integration, and `BRAND_CONFIG` SSOT header/footer.
- **Onboarding Multi-Step Flow ([`page.tsx`](../app/onboarding/page.tsx)):** Frosted glassmorphism header, dual-tone gradient progress indicator, doctor photo container (`border-brand-200`), clinical services selector (`ring-brand-500/20 border-brand-600`), and launch success CTAs.

### ✅ Phase 9: Stitch Appointments Workspace & Global UI Palette SSOT Cleanup (December 2026)
- **Appointments Workspace (`AppointmentsSummaryStrip.tsx`, `CalendarHeader.tsx`, `AgendaView.tsx`, `CalendarDrawer.tsx`, `AppointmentDetailsPanel.tsx`, `AddAppointmentModal.tsx`, `SlotActionModal.tsx`, `LeaveDetailsPanel.tsx`, `RescheduleConfirmModal.tsx`):** Migrated all surfaces, borders, text, icons, and interactive states strictly to `brand-*`, `hospital-*`, `amber-*` (warning/upcoming), and `rose-*` (error/cancel) tokens. Registered `AppointmentsSummaryStrip.tsx` in `scripts/test_subdomain_config_ssot.mjs` (`SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES`).
- **Global UI Primitives, Auth Forms & Public Booking (`app/error.tsx`, `components/ui/*`, `components/layout/*`, `components/auth/ForgotPasswordForm.tsx`, `ResetPasswordForm.tsx`, `StaffResetPasswordForm.tsx`, `MandatoryChangePasswordModal.tsx`, `components/dashboard/AndroidAppTab.tsx`, `PortalLoginAccessCard.tsx`, `StaffResetCodeCard.tsx`, `components/public-booking/*`):** Eliminated remaining off-theme `emerald-*`, `sky-*`, `blue-*`, `red-*`, and raw `slate-*` / `bg-white` classes in favor of semantic `brand-*`, `hospital-*`, and `rose-*` tokens.
- **Automated Enforcement:** Verified with zero off-theme token matches across all calendar and global refactored files in `scripts/tests/calendar/test_calendar_responsive_ui.mjs` (Suite 6 & Suite 8) and `scripts/test_subdomain_config_ssot.mjs`.

### ✅ Phase 10: Stitch Clinic Portal (`/portal`) 5-Viewport Redesign & EMR Service Alignment (December 2026)
- **Dashboard-Matched 5-Viewport Portal Shell & Analytics (`PortalHeader.tsx`, `PortalSidebar.tsx`, `PortalOverviewTab.tsx`, `PortalAnalyticsRow.tsx`):** Rebuilt `/portal` to match the Clinic Dashboard Overview shell (`w-64` collapsible sidebar / `w-20` default tablet-portrait icon-rail, frosted `h-16` top bar with `BrandLogo` + status `Badge` + `UserAvatar` dropdown, `h-14` mobile header + `PortalMobileDrawer`), compact workspace context & `SegmentedTabs` (`Day` / `Week` / `Month`) bar, collapsible `SummarySection` (`Portal Summary`), SVG Area Line Chart + 2 SVG Donut Charts (`var(--brand-*)` / `var(--hospital-*)` & `stroke-brand-*` tokens with zero `#hex` literals), and 2-column `Team & Practitioner Utilisation` + `Service Benefits` cards.
- **EMR Service Module Alignment (`portalConfig.ts`, `PortalAccountTab.tsx`):** Replaced `Video Consultation` with **`EMR Service`** across all 5 Stitch Clinic Portal viewports and local `/portal` views (while preserving the wire `service_video_consultation` API flag key) and replaced the legacy `Standard Clinic Plan` card with expandable `Clinic Services & Modules` cards.
- **Automated Enforcement:** Registered `PortalSidebar.tsx` and `PortalAnalyticsRow.tsx` in `scripts/test_subdomain_config_ssot.mjs` (`14/14` passed) and expanded SSR assertions in `scripts/test_subdomain_auth_ui.mjs` (`8/8` passed).

---

## 6. Verification Protocols & Test Results

### A. Automated Verification Suites
* **`npm run test:theme`:**
  * ✅ **File Integrity:** Verifies `config/theme.config.ts` exists and exports typed tokens.
  * ✅ **Hex Code Validity:** Every brand token (50–950), surface token, and status color strictly validated against `^#[0-9A-Fa-f]{6}$`.
  * ✅ **WCAG 2.1 Contrast Ratio Verification (Dynamic Calculation):**
    * Accessible brand text (`#047857` on white `#ffffff`): **5.48:1** (Passes WCAG AA >= 4.5:1)
    * Primary text (`#0f172a` on white `#ffffff`): **17.85:1** (Passes WCAG AAA >= 7.0:1)
    * Hospital Navy (`#064e3b` on white `#ffffff`): **9.72:1** (Passes WCAG AAA >= 7.0:1)
* **`npx tsc --noEmit`:** Passed with **0 errors** across the entire project codebase.
* **`npm test` (Full Suite):** Passed **30/30 functional test cases** and **50/50 responsive QA checks** (100% pass rate).

---

## 7. How to Update Colors in the Future (Single Point of Control)

To change any color across the entire application in the future:
1. Open [`config/theme.config.ts`](../config/theme.config.ts).
2. Edit the string variable (e.g., change `brand[600]`).
3. Save the file — the application will automatically reflect the change across all components, Tailwind classes, and pages without needing manual file-by-file edits.
