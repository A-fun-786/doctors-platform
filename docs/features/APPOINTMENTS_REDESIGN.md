# Appointments Module Redesign (`components/dashboard/appointments-v2/`)

## Overview
The Appointments module has been redesigned as a responsive multi-doctor daily schedule matrix replacing the legacy `CalendarTab` (`components/dashboard/CalendarTab.tsx` and `components/dashboard/calendar/{views,panels,modals,sidebar,mobile,hooks}`).

Shared date/working-hours utilities (`components/dashboard/calendar/calendarUtils.ts`, `constants.ts`, and `types.ts`) are retained for `SettingsTab`, `OverviewTab`, and `public-booking`.

## Component Architecture
- **[`NewAppointmentsTab.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/NewAppointmentsTab.tsx)**: Main orchestrator for the `appointment` tab in `app/dashboard/page.tsx`. Loads practitioners (`getClinicPractitioners`), working hours (`getDoctorWorkingHours`), and daily events (`getDoctorCalendar`), and enforces staff-doctor RBAC (`canBook`, `canCancel`, `canComplete = isStaffDoctor`). Supports browsing past dates (up to 1 year back) while restricting new bookings to today and upcoming dates.
- **[`AppointmentToolbar.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/AppointmentToolbar.tsx)**: Responsive 3-layout header:
  - **Desktop (`>= 1100px`)**: Single-row toolbar with title, doctor filter, patient search, date stepper + picker, and `+ Book appointment`.
  - **Tablet (`700px–1099px`)**: Two-row header with title/date/CTA on row 1 and full-width doctor filter + search on row 2.
  - **Mobile (`<= 699px`)**: Compact header with back button, stacked doctor filter and full-width search, and fixed circular `+` Floating Action Button.
- **[`AppointmentSummaryStrip.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/AppointmentSummaryStrip.tsx)**: Live status counters (**Booked**, **Waiting**, **In consult**, **Completed**, plus **Free** when filtered to a single doctor). Renders as a flex strip on desktop/tablet and a 4-column grid on mobile.
- **[`AppointmentMatrixGrid.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/AppointmentMatrixGrid.tsx)**: Sticky time column with per-doctor columns and universally distinct slot states:
  - **Booked**: Solid teal (`#E0F1EF` / `#0F6E66`)
  - **Waiting**: Solid amber (`#FFF1D6` / `#C98A1B`)
  - **In consult**: Solid blue (`#E5EDFF` / `#2563EB`)
  - **Completed**: Solid success green (`#DCFCE7` / `#16A34A` / `#166534`)
  - **Break**: Diagonal hatched neutral grey (`#F4F6F8` / `#E8EDF1`, `#D5DCE1` border)
  - **+ Free (bookable)**: Pure white hollow card with `1.5px dashed #14B8A6` border (`#F0FDFA` on hover)
  - **+ Free (past/closed)**: Transparent, muted `#C1CBD2`, disabled
- **[`AppointmentDrawer.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/AppointmentDrawer.tsx)**: Portaled to `document.body` with translucent backdrop (`rgba(0, 0, 0, 0.3)`), right-side `340px` drawer on desktop/tablet, and bottom sheet on mobile. Supports appointment inspection, queue transitions (`Check in`, `Start consult`, `Mark completed`), two-step cancellation, and new booking creation via `getDoctorAvailableSlots` + `createAppointment`.
- **Anchored Popovers**: [`DoctorPickerPopover.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/DoctorPickerPopover.tsx), [`DatePickerPopover.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/DatePickerPopover.tsx), and [`TimePickerPopover.tsx`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/TimePickerPopover.tsx) — all portaled to `document.body` and positioned synchronously via `useLayoutEffect` to prevent layout flicker.
- **[`appointments-v2.css`](file:///Users/emanur/doctors-platform/components/dashboard/appointments-v2/appointments-v2.css)**: Imported in `app/layout.tsx` for reliable dev HMR and Node test compatibility, scoped to `.appt-v2*` classes.

## Verification
- `npx tsc --noEmit`
- `NEXT_PUBLIC_API_URL="" npm run lint`
- `npm run test:calendar:all && npm run test:dashboard && npm run test:settings && npm run test:issues`
