# UI/UX Agent Test & Professional Designer's Checklist Review

> **Repository:** `doctors-platform` (GoSmartClinic)  
> **Review Scope:** Automated frontend test suites (`npm test`, `npx tsc --noEmit`, `npm run lint`) + static & component-level UI/UX review across public, auth, onboarding, clinic dashboard, and owner portal screens.  
> **Status:** Automated Node/SSR/SSOT checks pass (`100%`), while live-browser visual/accessibility coverage and specific component-level UI/UX polish items require attention before full design sign-off.

---

## 1. Professional Designer's Checklist — Audit Summary

Before approving any screen, evaluate these 10 designer criteria against both **what automated tests verify** and **what code inspection reveals**:

| # | Checklist Criterion | Automated Test Coverage (`npm test`) | Code & Design Review Status | Key Evidence & Gaps |
| :-: | :--- | :--- | :--- | :--- |
| 1 | **Clear visual hierarchy** | **Partial** (`test:dashboard`, `test:calendar:all`, `test:inventory`) | **Pass (with minor crowding)** | `OverviewTab`, `OnboardingLayout`, `PortalHeader`, and `Card` establish clear title/subtitle/action hierarchy (`CardTitle`, `CardDescription`, `brand-600` primary CTAs). `PublicClinicPortal.tsx` (`1,118` lines) and `DashboardShell.tsx` (`963` lines) mix dense multi-section markup inline. |
| 2 | **Consistent spacing and alignment** | **Partial** (`test:calendar:all`, `test:inventory`) | **Pass (minor token drift)** | Shared layout primitives (`AdaptiveDataView`, `CardHeader`/`CardContent` using `p-4 sm:p-6`, `ResponsiveGrid`) enforce predictable rhythm. Minor variance in modal padding (`Modal.tsx` uses `p-5 sm:p-6`; `AdaptiveModal.tsx` uses `p-5`) and status badge styles (`StatusBanner.tsx` uses `red-*` while `DashboardShell.tsx` uses `rose-*`). |
| 3 | **Reusable components** | **Partial** (`test:onboarding`, `test:staff`, `test:subdomains`) | **Partial — Gaps Found** | Strong shared primitives exist (`components/ui/Card.tsx`, `Badge.tsx`, `StatusBanner.tsx`, `Toast.tsx`, `Modal.tsx`, `components/layout/AdaptiveModal.tsx`, `AdaptiveDataView.tsx`, `hooks/useOverlayBehavior.ts`). However, two parallel modal primitives exist (`Modal.tsx` and `AdaptiveModal.tsx`), `PublicClinicPortal.tsx` (`1,118` lines) and `EmailAuthForm.tsx` (`871` lines) remain large, and `StaffTab.tsx` / `AndroidAppTab.tsx` / `PublicClinicPortal.tsx` fall back to browser `alert()` / `window.confirm()` instead of shared modal/banner primitives. |
| 4 | **Proper typography and color contrast** | **Partial** (off-theme palette SSOT checks in `test:subdomains`, `test:calendar:all`, `test:inventory`) | **Needs Attention** | `config/theme.config.ts` defines accessible primary tokens (`hospital.textMain` `#0f172a`, `textMuted` `#475569`, `brand-700` `#047857`). However, readable micro-labels use `text-slate-400` (`#94a3b8` on `#ffffff`, ~2.54:1 contrast, below WCAG AA 4.5:1) in `DashboardShell.tsx` (`line 272`, `line 869`) and `text-rose-500/80` (`line 324`). `Toast.tsx` (`lines 18, 20`) and `StatusBanner.tsx` (`lines 28-29, 34-36`) also retain `sky-400`, `emerald-*`, and `red-*` classes rather than strict `brand-*` / `rose-*` tokens. |
| 5 | **Desktop, tablet and mobile responsiveness** | **Strong (SSR/Contract)** (`test:calendar:all`, `test:dashboard`, `test:inventory`, `test:issues`) | **Pass (needs live viewport check)** | `app/globals.css` (`overflow-x: clip`, `.pb-safe`, `.pt-safe`), `app/layout.tsx` (`viewportFit: "cover"`, `maximumScale: 5`), `DashboardShell.tsx` (collapsible `md:` sidebar `w-20`/`w-60`, mobile drawer, `MobileTopBar`), `AdaptiveModal.tsx` (bottom sheet on mobile, centered dialog on `md+`), and `AdaptiveDataView.tsx` (mobile cards `< md`, table `>= md`) cover all three breakpoints. **Gap:** no headless-browser (Playwright/DevTools) geometry test checks real horizontal overflow or sticky overlap across `375px`, `768px`, and `1440px`. |
| 6 | **Loading, empty, error and success states** | **Strong** (`test:inventory`, `test:calendar:all`, `test:api-resilience`) | **Partial — Gaps Found** | `app/dashboard/page.tsx` (`TabLoader`), `OverviewTab.tsx`, `PublicClinicPortal.tsx` (`loading`, `notFound`, `errorMessage`), `StatusBanner.tsx`, and `Toast.tsx` cover most states cleanly. **Gap:** `PublicClinicPortal.tsx` (`lines 171, 192`) uses blocking `window.alert(...)` on medicine/report submission errors instead of inline `StatusBanner` or `Toast`. |
| 7 | **Form validation and user feedback** | **Strong** (`test:onboarding`, `test:staff`, `test:settings`, `test:issues`) | **Partial — Gaps Found** | Strong client + schema validation in `EmailAuthForm.tsx` (`isValidEmail`, `isValidStaffUsername`, `PasswordStrengthChecklist`), `OnboardingStepContent.tsx` + `PhoneInput.tsx`, `StaffTab.tsx` + `CountryPhoneInput.tsx`, and `SettingsTab.tsx`. **Gap:** `StaffTab.tsx` (`lines 376, 414`) uses native `window.confirm(...)` and `AndroidAppTab.tsx` (`lines 111, 131`) uses `alert(...)` instead of in-app confirmation modals and `StatusBanner` feedback. |
| 8 | **Keyboard accessibility** | **Partial** (`test:calendar:all`, `test:onboarding`, `test:issue127`) | **Needs Attention** | `useOverlayBehavior.ts` closes overlays on `Escape` and locks body scroll; `DashboardShell.tsx` and `Navbar.tsx` include `aria-expanded`, `aria-current`, `Escape` handlers, and `focus-visible:ring-2`. **Gaps:** (1) Neither `Modal.tsx` nor `AdaptiveModal.tsx` implements focus trapping (`Tab` can escape behind the backdrop) or restores focus to the trigger element on close; (2) No skip-to-main-content link in `RootLayout` or `DashboardShell.tsx`; (3) `PortalHeader.tsx` (`lines 63, 76, 124-138`) lacks `focus-visible:ring-2` styling and roving arrow-key navigation on `role="tablist"`; (4) `Modal.tsx` (`line 63`) and `AdaptiveModal.tsx` (`line 79`) close buttons lack explicit `focus-visible:ring-2` classes. |
| 9 | **Consistent navigation** | **Strong** (`test:dashboard`, `test:settings`, `test:issue127`, `test:legal`, `test:subdomains`) | **Pass (minor label mismatch)** | `useUrlTabState` + `useBackOverlay` unify URL tab state and mobile hardware-back navigation (`DashboardShell`, `PublicClinicPortal`). `Navbar.tsx` and `PortalHeader.tsx` keep primary navigation clean. **Minor inconsistency:** In `DashboardShell.tsx`, clinic owners see `"Log out everywhere"` in `ProfileDropdownMenu` (`line 322`), while the mobile drawer footer (`line 846`) displays `"Sign Out"` for the same `onLogout` action. |
| 10 | **No unnecessary UI elements** | **Partial** (`test:calendar:all`, `test:onboarding`, `test:inventory`) | **Pass (1 documented tech-debt exception)** | `AGENTS.md` and `test:calendar:all` enforce static toolbar labels, staff-doctor action hiding (`!isStaffDoctor`), and owner-only settings visibility (`!isStaff`). **Known exception:** `CalendarTab.tsx` intentionally keeps `<CalendarSidebar>` mounted inside `<div className="hidden" aria-hidden="true">` solely to satisfy legacy test assertions. |

---

## 2. Automated Verification Results Observed

All repository frontend verification commands ran cleanly in this environment:

| Command | Scope | Result | Key Counts Observed |
| :--- | :--- | :--- | :--- |
| `npm test` | Full frontend automated suite (12 sub-scripts) | **PASS** (exit `0`) | `test:calendar:all` (incl. `test_past_slot_and_4xx_logging` 9/9, `test_calendar_responsive_ui` 21/21), `test:onboarding` (21/21), `test:dashboard` (18/18), `test:settings` (20/20), `test:staff` (13/13), `test:issues` (incl. `test_issue75` 8/8, `test_issue99` 7/7, `test_issue127` 7/7), `test:session-sync` (5/5), `test:api-resilience` (13/13), `test:public-isr`, `test:subdomains` (`ssot` 14/14, `middleware` 22/22, `auth_ui` 8/8, `edge_proxy` 8/8), `test:legal` (8/8), `test:inventory` (`phase3` 7/7, `phase4` 47/47) |
| `npx tsc --noEmit` | TypeScript compilation check | **PASS** (exit `0`) | `0` errors |
| `npm run lint` | Next.js ESLint check | **PASS** (exit `0`) | `0` warnings, `0` errors |

> **Important Coverage Limitation:** Existing `npm test` suites run in Node using `renderToStaticMarkup`, mocked modules, and source-code assertions. Even `scripts/tests/e2e/e2e_full_verification.mjs` checks HTTP endpoints via `fetch()` rather than a real headless browser. Therefore, **computed contrast, real pixel alignment, keyboard Tab order, focus traps, and live mobile/tablet layout geometry are not yet automatically verified.**

---

## 3. Detailed UI/UX Review Findings (Actionable Improvements)

### Priority 1 — User-Facing Feedback & Accessibility
1. **Replace native `alert()` and `window.confirm()` calls with shared UI primitives:**
   - `components/public-booking/PublicClinicPortal.tsx:171,192` — Replace `alert(...)` in `handleMedicineSubmit` and `handleReportSubmit` with inline `StatusBanner` (`variant="error"`) or `Toast` (`type="error"`).
   - `components/dashboard/AndroidAppTab.tsx:111,131` — Replace `alert(...)` with `StatusBanner` or `Toast`.
   - `components/dashboard/StaffTab.tsx:376,414` — Replace `window.confirm(...)` with an accessible `Modal` / `AdaptiveModal` confirmation dialog (matching `PortalAccountTab.tsx`).
2. **Add real focus management & keyboard rings to modals and tabs:**
   - `components/ui/Modal.tsx` & `components/layout/AdaptiveModal.tsx` — Trap `Tab` / `Shift+Tab` inside the active `[role="dialog"]`, move initial focus into the dialog on open, restore focus to the invoking trigger on close, and add `focus-visible:ring-2 focus-visible:ring-brand-500` to close buttons (`Modal.tsx:63`, `AdaptiveModal.tsx:79`).
   - `components/portal/PortalHeader.tsx:63,76,124-138` — Add explicit `focus-visible:ring-2 focus-visible:ring-brand-500` classes on header action buttons and tabs, plus `ArrowLeft` / `ArrowRight` keyboard navigation for `role="tablist"`.
   - `app/layout.tsx` / `components/dashboard/DashboardShell.tsx` — Add a visually hidden `"Skip to main content"` link (`sr-only focus:not-sr-only`) targeting `<main>`.
3. **Fix low-contrast muted text (`WCAG AA >= 4.5:1`):**
   - `components/dashboard/DashboardShell.tsx:272,869` — Upgrade `text-slate-400` on white/light surfaces (e.g., `secondaryIdentifier` and `"Menu"` label) to `text-hospital-textSubtle` (`#64748b`, ~4.76:1 on `#ffffff`) or `text-hospital-textMuted` (`#475569`).
   - `components/dashboard/DashboardShell.tsx:324` — Replace `text-rose-500/80` subtitle in `ProfileDropdownMenu` with `text-rose-700` for reliable contrast.

### Priority 2 — Component Consistency & Maintainability
4. **Align theme tokens in shared feedback components:**
   - `components/ui/Toast.tsx:18,20` — Replace `text-sky-400` / `text-emerald-400` with `brand-*` / semantic tokens from `config/theme.config.ts`.
   - `components/ui/StatusBanner.tsx:28-29,34-36` — Align `emerald-*` / `red-*` classes with `brand-*` / `rose-*` tokens used across the rest of the app.
5. **Standardize modal primitives & decompose large screens:**
   - Consolidate `Modal.tsx` and `AdaptiveModal.tsx` (or document clearly when each is required) so padding (`p-5 sm:p-6`), header typography, and focus behavior are identical.
   - Modularize `PublicClinicPortal.tsx` (`1,118` lines), `DashboardShell.tsx` (`963` lines), and `EmailAuthForm.tsx` (`871` lines) into focused subcomponents following the `PortalHeader` / `PortalOverviewTab` / `PortalAccountTab` pattern.
6. **Unify sign-out wording across desktop and mobile navigation:**
   - `components/dashboard/DashboardShell.tsx:846` — Match the profile dropdown copy (`isStaff ? "Sign Out" : "Log out everywhere"`) in the mobile drawer footer so clinic owners see consistent session terminology everywhere.
7. **Remove hidden `<CalendarSidebar>` test workaround when tests are updated:**
   - `components/dashboard/CalendarTab.tsx` — Migrate any test asserting hidden `<CalendarSidebar>` DOM presence to assert visible header/sheet controls instead, then remove the `<div className="hidden" aria-hidden="true">` wrapper.

---

## 4. UI/UX Agent Test Protocol (Screen Approval Gate)

When an AI agent or QA engineer reviews or tests any screen in `doctors-platform`, run this two-stage gate before marking the screen **Approved**:

### Stage A — Automated Repository Checks
Run and confirm `0` failures:
```bash
npm test
npx tsc --noEmit
npm run lint
```

### Stage B — Live Browser & Designer Checklist Verification
Inspect the target route/screen in Chrome DevTools or Playwright at **Mobile (`375×812`)**, **Tablet (`768×1024`)**, and **Desktop (`1440×900`)**:

1. **Clear visual hierarchy**
   - One clear primary CTA per viewport (`bg-brand-600` / `bg-brand-700`); headings follow logical `h1 -> h2 -> h3` order without skipped emphasis.
2. **Consistent spacing and alignment**
   - Cards, form groups, and headers align cleanly on the shared container grid (`px-3 sm:px-6 lg:px-8`), with no jagged baselines or misaligned icons/inputs.
3. **Reusable components**
   - Reuses `Card`, `Badge`, `StatusBanner`, `Toast`, `AdaptiveModal` / `Modal`, `AdaptiveDataView`, `BrandLogo`, and `PhoneInput` / `CountryPhoneInput` instead of bespoke one-off markup or `alert()` / `confirm()`.
4. **Proper typography and color contrast**
   - Body text `>= 14px` (`text-sm`/`text-base`), inputs `>= 16px` on mobile where needed to prevent iOS zoom, readable metadata uses `hospital-textSubtle` (`#64748b`) or darker (`>= 4.5:1`), and zero off-theme `blue-*`/`sky-*`/`indigo-*`/`teal-*` classes.
5. **Desktop, tablet and mobile responsiveness**
   - `document.documentElement.scrollWidth <= window.innerWidth` at `375px`, `768px`, and `1440px`; no clipped labels, colliding sticky headers, or obscured content behind bottom bars/sheets.
6. **Loading, empty, error and success states**
   - Every async fetch/mutation displays a non-jarring loader (preserving layout dimensions), an actionable empty state, a dismissible `StatusBanner` / inline error message, and visible success confirmation (`Toast` / `StatusBanner`).
7. **Form validation and user feedback**
   - Invalid fields show specific remedial text next to or above the control; submit buttons disable and show a spinner (`Loader2`) while in flight to prevent double submission.
8. **Keyboard accessibility**
   - Full flow is operable with `Tab`, `Shift+Tab`, `Enter`, `Space`, and `Escape`; active element always has a visible focus ring (`focus-visible:ring-2`); open dialogs trap focus and return focus on close; all icon-only buttons have `aria-label`.
9. **Consistent navigation**
   - Active tab/route is clearly indicated (`aria-current`), browser/hardware Back closes open overlays before switching tabs (`useBackOverlay`), and shared actions (e.g., Sign Out / Owner Portal) use identical labels across viewports.
10. **No unnecessary UI elements**
    - Role-restricted controls (e.g., Settings for staff, booking/cancel FAB for staff doctors) are absent from DOM/UI; no dead buttons, duplicate banners, or decorative clutter competing with clinical tasks.
