# Mobile Browser Back Navigation & Session Guard Architecture (Issue #127)

*Last updated: December 10, 2026*  
*Issue:* `A-fun-786/doctors-platform#127` — *"pressing back anywhere in any screen signs out in mobile and goes back to login screen"*

---

## 1. Scope & Problem Statement

In mobile web browsers (Android Chrome and iOS Safari hardware Back button / edge-swipe Back), navigating inside the application previously exited directly to `/login` or appeared to sign the user out. (The Android APK was unaffected.)

### Root Causes
1. **Auth/onboarding routes remained in browser history:** `EmailAuthForm.tsx`, `ResetPasswordForm.tsx`, `StaffResetPasswordForm.tsx`, and `app/onboarding/page.tsx` used `router.push(...)` instead of `router.replace(...)`, leaving `/login` and `/onboarding` directly behind `/dashboard`.
2. **In-app overlays, date-pickers, sub-views, and tabs had no history entries:** Dashboard tabs (`activeTab`), modals/drawers/bottom sheets, calendar date-pickers, appointment/staff sub-views, onboarding steps (`1–4`), and public portal tabs lived solely in React state. Pressing mobile Back popped `/dashboard` immediately.
3. **Auth pages did not redirect active sessions (including mobile bfcache):** Visiting `/login` or `/register` via Back/Forward Cache (`pageshow` with `event.persisted === true`) did not redirect already-authenticated users.
4. **Over-eager session error redirect:** `loadDoctor()` in `app/dashboard/page.tsx` redirected to `/login` on *any* caught error, including `AbortError` or transient offline errors when resuming mobile tabs (`visibilitychange`).

---

## 2. Architecture Overview

```mermaid
flowchart TD
    Back["Mobile Browser Back / popstate"] --> HS["lib/historyStack.ts"]
    HS -->|"pendingProgrammaticBack > 0"| Ignore["Decrement & Ignore (UI Close)"]
    HS -->|"overlayStack.length > 0"| PopOverlay["Pop Top Entry & Call onClose()"]
    HS -->|"overlayStack empty"| TabSubs["Notify subscribeTabPopstate()"]
    TabSubs --> UrlTab["hooks/useUrlTabState.ts"]
    UrlTab -->|"Dashboard ?tab= / Onboarding ?step= / Portal ?view="| Restore["Restore Previous Tab/Step"]
    TabSubs -->|"At root Overview"| Exit["Exit /dashboard cleanly (session intact)"]
```

### Design Principles (SOLID & Modularity)
- **Single Responsibility (SRP):**
  - `lib/api.ts` (`silentAuth` / `getOptionalCurrentDoctor()`) handles non-broadcasting session probing.
  - `lib/historyStack.ts` owns the global LIFO overlay stack and `popstate` dispatch.
  - `hooks/useUrlTabState.ts` owns URL query/history synchronization for multi-view containers.
- **Don't Repeat Yourself (DRY) & Open/Closed (OCP):**
  - `hooks/useOverlayBehavior.ts` unifies Back-button unwinding, `Escape` key handling, and body scroll locking across all 4 shared overlay primitives (`Modal`, `AdaptiveModal`, `CalendarDrawer`, `MobileBottomSheet`).
  - `hooks/useRedirectIfAuthenticated.ts` centralizes mount + bfcache (`pageshow`) redirects across all auth forms.
- **Race-Free State-Verified Unwind:**
  - Closing an overlay via UI (`popOverlay(id)`) calls `window.history.back()` **only** when `window.history.state?.__dpOverlayId === id`, preventing state-swap races (e.g., `StaffTab` switching between view and edit modes) and preventing overshoots into `/login`.
  - `pushOverlay` / `useUrlTabState` always spread `{ ...window.history.state }` so Next.js internal App Router state keys are preserved.

---

## 3. Component & Hook Inventory

### A. Auth & Session Guards
| File | Change |
| :--- | :--- |
| `lib/api.ts` | Added `silentAuth?: boolean` to `ApiFetchOptions`, `SilentAuthError`, optional `getCurrentDoctor(token?, { silentAuth })`, and `getOptionalCurrentDoctor()` (retries once via `refreshSession()` on `401` without dispatching `AUTH_SESSION_EXPIRED_EVENT` or logout broadcasts). |
| `hooks/useRedirectIfAuthenticated.ts` | Runs `getOptionalCurrentDoctor()` on mount and `window` `pageshow` (`event.persisted`), calling `router.replace("/dashboard")` or `router.replace("/onboarding")` when signed in. |
| `components/auth/EmailAuthForm.tsx` | Switched post-auth `router.push` → `router.replace`; wired `useRedirectIfAuthenticated(mode === "login" || mode === "register")`. |
| `components/auth/ResetPasswordForm.tsx` | Switched post-reset `router.push` → `router.replace`; wired `useRedirectIfAuthenticated(true)`. |
| `components/auth/StaffResetPasswordForm.tsx` | Switched `router.push("/login?reset=1")` → `router.replace("/login?reset=1")`; wired `useRedirectIfAuthenticated(true)`. |
| `components/auth/ForgotPasswordForm.tsx` | Wired `useRedirectIfAuthenticated(true)`. |
| `app/onboarding/page.tsx` | Switched completion `router.push("/dashboard")` → `router.replace("/dashboard")`. |
| `app/dashboard/page.tsx` | `loadDoctor()` ignores `AbortError` and keeps the active session with a non-destructive toast on transient non-401/403 errors when `doctorRef.current` is already populated. |

### B. History Stack & Overlay Primitives
| File | Responsibility |
| :--- | :--- |
| `lib/historyStack.ts` | LIFO stack (`pushOverlay`, `popOverlay`, `resetOverlayStack`), single global `popstate` listener, and `subscribeTabPopstate`. |
| `hooks/useBackOverlay.ts` | Strict-Mode-safe React hook registering an open overlay/sub-view with `lib/historyStack.ts`. |
| `hooks/useOverlayBehavior.ts` | Shared hook composing `useBackOverlay`, `Escape` closing, and body scroll lock. |
| `components/ui/Modal.tsx` | Uses `useOverlayBehavior` (covers `AddAppointmentModal`, `SlotActionModal`, `BlockTimeModal`, `EventDetailsModal`, `RescheduleConfirmModal`, `LeaveDetailsPanel` confirm modal). |
| `components/layout/AdaptiveModal.tsx` | Uses `useOverlayBehavior` (also adds `Escape` key support). |
| `components/dashboard/calendar/panels/CalendarDrawer.tsx` | Uses `useOverlayBehavior({ isOpen, onClose, lockBodyScroll: false })` (preserves mobile-only scroll lock). |
| `components/dashboard/calendar/mobile/MobileBottomSheet.tsx` | Uses `useOverlayBehavior` (covers mobile **"Select Date"** and **"Clinic Working Hours"** sheets). |

### C. Navigation Drawers, Date-Pickers & Sub-Views
| File | Wired Back-Navigable State |
| :--- | :--- |
| `components/dashboard/DashboardShell.tsx` | `isMobileMenuOpen` (mobile slide-out navigation drawer). |
| `components/dashboard/calendar/views/CalendarHeader.tsx` | `isDatePickerOpen` (calendar date-picker popover). |
| `components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx` | `isEditing` (reschedule form returns to details) and `showCancelModal`. |
| `components/dashboard/StaffTab.tsx` | Unified `Boolean(selectedStaff || editingStaff)` guard (invokes `cancelEditingStaff()` when editing or `setSelectedStaff(null)` when viewing), plus `isAddStaffOpen` and `credentialsModal`. |

*Note:* Desktop/header dropdowns (`isProfileMenuOpen`, `isDoctorDropdownOpen`) and inline section edit toggles (`SettingsTab`, `WorkingHoursSection`, `ProfileTab`) intentionally remain ephemeral local state.

### D. Tab & Wizard URL History (`hooks/useUrlTabState.ts`)
| Container | Query Param | State Key | Behavior |
| :--- | :--- | :--- | :--- |
| `app/dashboard/page.tsx` | `?tab=` | `__dpTab` | Validates `DashboardTabId` + staff role restrictions (`settings`, `android`); omits `?tab=` for `"overview"`. Calls `resetOverlayStack()` before `router.replace("/login")` on logout/session expiry. |
| `app/onboarding/page.tsx` | `?step=` | `__dpOnboardingStep` | Syncs steps `1–4` across `handleNext`, `handleBack`, and validation jumps. |
| `components/public-booking/PublicClinicPortal.tsx` | `?view=` | `__dpPortalView` | Syncs `"home"`, `"appointments"`, `"teleconsult"`, `"medicines"`, `"reports"` (omits `?view=` for `"home"`). |

---

## 4. Verification & Regression Suite

- **Regression Test:** `scripts/test_issue127_mobile_back_navigation.mjs` (registered in `package.json` under `test:issue127` and `test:issues`).
  - Verifies `lib/historyStack.ts` LIFO ordering, Next.js `history.state` preservation, state-mismatch overshoot protection, and `resetOverlayStack()`.
  - Verifies `getOptionalCurrentDoctor()` (`silentAuth: true`) on `200`, `401` + refresh, and `401` without `dp:auth-session-expired` or `BroadcastChannel` logout.
  - Verifies static integration contracts across auth forms, `useRedirectIfAuthenticated`, `DashboardPage`, `OnboardingPage`, `PublicClinicPortal`, overlay primitives, and `StaffTab`.
- **Checks Executed After Final Edit:**
  - `npx tsc --noEmit` — passed
  - `npm run lint` — passed (0 warnings, 0 errors)
  - `npm test` — passed (all suites including `test:issue127`)
  - `npm run build` — passed
  - `ALLOW_MOCK_AUTH=true ./backend/.venv/bin/pytest backend/tests` — 462 passed, 1 skipped
