# Header Navigation, Scroll Isolation & Profile Menu Architecture

**Document Version:** 3.0.0  
**Target Files:**
- `components/dashboard/DashboardShell.tsx` (Doctor Dashboard Shell & Header)
- `components/dashboard/DashboardSidebar.tsx` (Full-Height Desktop Sidebar)
- `components/landing/Navbar.tsx` (Public Landing Page Navigation)
- `app/globals.css` (Root Scroll Engine, Overscroll Locks & Auto-Hiding Scrollbar)
**Date:** November 2026 (v3.0.0 desktop sidebar update: December 2026)  

> [!NOTE]
> **v3.0.0 (December 2026):** The desktop shell moved to a two-column layout with a full-height [`DashboardSidebar`](../../components/dashboard/DashboardSidebar.tsx) and an in-flow (non-fixed) desktop top bar. Sections 2, 3.1, 3.2, 3.4, 3.5 and 4 reflect the new layout. See [`DESKTOP_DASHBOARD_REDESIGN.md`](./DESKTOP_DASHBOARD_REDESIGN.md) for the full change log.
**Status:** Implemented, Production-Verified & Fully Documented  

---

## 1. Overview & Evolution

### 1.1 Architectural Purpose
This architecture provides a unified, production-grade navigation and viewport scrolling system across the platform. It addresses the user requirements for:
1. **Edge-to-Edge Glassmorphic Transparent Sticky Headers**: Consistent, modern, edge-to-edge frosted headers on both public marketing pages and authenticated doctor dashboards.
2. **Strict Viewport Scroll Isolation**: Complete elimination of rubber-banding, bouncing, and layout jitter on macOS trackpads and mobile Safari when reaching scroll boundaries.
3. **Auto-Hiding Scrollbars with Zero Re-Renders**: Sleek, non-intrusive scrollbars that remain completely invisible at rest and smoothly fade in only while scrolling.
4. **Full-Height Workspace Sidebar**: A full-height rail housing clinic branding, navigation (with count badges), Owner Portal and Sign Out (superseding the v2 content-hugging card sidebar).
5. **Integrated Profile Avatar Popover**: Removal of isolated logout buttons in favor of an intuitive, high-contrast avatar dropdown that cleanly distinguishes read-only doctor identity from clickable actions (**Admin Profile** and **Sign Out**).

---

## 2. Architecture Diagram

```
WINDOW ROOT (h-screen w-full flex bg-hospital-surface overflow-hidden overscroll-none)
├── DashboardSidebar  <aside> hidden md:flex h-full w-64 (w-20 collapsed) border-r bg-white
│     ├── Clinic brand block (h-16, aligned with desktop top bar)
│     ├── WORKSPACE label + collapse toggle
│     ├── <nav> flex-1 min-h-0 overflow-y-auto
│     │     [Overview] [Appointments (badge)] [Inventory] [Manage Staff] [Settings]
│     └── Footer: [Owner Portal ↗] (owners) + [Sign Out]
└── RIGHT COLUMN  flex-1 min-w-0 h-full flex flex-col
      ├── Mobile header (< md): fixed top-0 z-40 h-14 bg-white/80 backdrop-blur-md
      │     [ClinicHeaderBrand / MobileTopBar]            [Avatar + Menu toggle]
      ├── Desktop top bar (md+): in-flow shrink-0 h-16 bg-white/80 backdrop-blur-md
      │                                                    [Avatar Trigger + Dropdown]
      └── WORKSPACE  w-full flex-1 min-h-0 flex flex-col overflow-hidden
            └── <main> flex-1 min-h-0 overflow-y-auto overscroll-contain auto-hide-scrollbar
                       px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8
```

---

## 3. Core Subsystems

### 3.1 Transparent Sticky Header System
Both the marketing homepage ([`components/landing/Navbar.tsx`](../../components/landing/Navbar.tsx)) and the doctor portal ([`components/dashboard/DashboardShell.tsx`](../../components/dashboard/DashboardShell.tsx)) use an edge-to-edge transparent sticky header.

#### Design Tokens & Configuration:
- **Positioning**: Dashboard mobile header `fixed top-0 left-0 right-0 z-40 w-full`; dashboard desktop top bar is in-flow (`hidden md:block shrink-0 z-40 w-full`) inside the right column; landing `sticky top-0 z-50 w-full`.
- **Surface**: Desktop dashboard `bg-white/80 backdrop-blur-md border-b border-hospital-border`; mobile `bg-white/80 backdrop-blur-md border-b border-slate-200/80 shadow-2xs`.
- **Height**: Mobile `h-14` (56px), Desktop `h-16` (64px) — matched by the sidebar brand block (`h-16`).
- **Clinic Identity**: On mobile, `ClinicHeaderBrand` displays the clinic logo (`DEFAULT_CLINIC_LOGO` fallback with `handleClinicLogoError`) and `clinicName`. On desktop, the identity lives in the `DashboardSidebar` brand block (logo, `clinicName`, and `clinicDisplayHost` derived from `buildClinicSubdomainUrl`); the desktop top bar is `justify-end` and shows only the avatar trigger. Both click through to `overview`.
- **Mobile Navigation**: Uses the top hamburger button + slide-out drawer (with `MENU` header, clinic/doctor identity block, public subdomain link pill, role/practice status row, `navItems`, and rose-bordered `Sign Out` footer) rather than a fixed bottom bar, reclaiming full bottom vertical height (`pb-8`). On the Appointments tab (`activeTab === "appointment"`), `MobileTopBar` also receives `rightAction={mobileProfileMenu}` so practitioners retain direct access to the profile/session popover from the compact mobile top bar.
- **Physical Content Flow**: On mobile, content within `<main>` passes physically underneath the fixed header and `pt-[72px]` offsets it. On desktop the top bar is in-flow, so `<main>` only needs `md:pt-6` breathing room.

---

### 3.2 Viewport Scroll Isolation & Zero-Bounce Physics
A recurring issue on macOS trackpads and mobile touch devices is **rubber-band bouncing**: when reaching the top or bottom of a scrollable section, the entire browser window shifts, causing fixed and sticky elements to visibly jitter.

#### The Multi-Layer Solution:
1. **Root HTML/Body Settings** ([`app/globals.css`](../../app/globals.css)):
   ```css
   html, body {
     scroll-behavior: smooth;
     overflow-x: clip;
     max-width: 100vw;
   }
   ```
   - Note: Overscroll locking is scoped strictly to the dashboard container rather than globally, preserving mobile pull-to-refresh on public and marketing routes.
2. **Dashboard Shell Root Lock** ([`components/dashboard/DashboardShell.tsx`](../../components/dashboard/DashboardShell.tsx)):
   ```tsx
   <div className="h-screen w-full bg-hospital-surface flex text-hospital-textMain overflow-hidden overscroll-none">
     <DashboardSidebar ... />
     <div className="flex-1 min-w-0 h-full flex flex-col">{/* headers + workspace */}</div>
   </div>
   ```
3. **Dedicated Main Scroll Viewport**:
   ```tsx
   <main
     ref={mainRef}
     onScroll={handleMainScroll}
     className="flex-1 min-w-0 min-h-0 overflow-y-auto overscroll-contain auto-hide-scrollbar px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8"
   >
   ```
   - Because `<main>` is the primary scrollable container in the dashboard, any child tab logic requiring programmatic scrolling should target this container (e.g. `mainRef.current?.scrollTo()`) rather than `window.scrollTo()`. Boundary overscroll is isolated via `overscroll-contain`.

---

### 3.3 Auto-Hiding Custom Scrollbar Engine
Native custom scrollbars (`::-webkit-scrollbar`) traditionally stay permanently visible once defined, cluttering the UI. We solved this with a performant CSS + DOM hybrid:

#### 1. CSS Engine ([`app/globals.css`](../../app/globals.css)):
```css
/* At rest: completely invisible */
.auto-hide-scrollbar {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}

/* While scrolling: sleek 6px slate-400 thumb */
.auto-hide-scrollbar.is-scrolling {
  scrollbar-color: #94a3b8 transparent;
}

.auto-hide-scrollbar::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.auto-hide-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}

.auto-hide-scrollbar::-webkit-scrollbar-thumb {
  background-color: transparent;
  border-radius: 9999px;
  transition: background-color 0.2s ease-in-out;
}

.auto-hide-scrollbar.is-scrolling::-webkit-scrollbar-thumb {
  background-color: #94a3b8;
}

.auto-hide-scrollbar::-webkit-scrollbar-thumb:hover {
  background-color: #64748b;
}
```

#### 2. Zero-Re-Render Event Listener ([`components/dashboard/DashboardShell.tsx`](../../components/dashboard/DashboardShell.tsx)):
```tsx
const mainRef = useRef<HTMLElement>(null);
const scrollTimeoutRef = useRef<NodeJS.Timeout | null>(null);

const handleMainScroll = () => {
  // Direct DOM class manipulation avoids triggering React reconciliation cycles
  if (mainRef.current && !mainRef.current.classList.contains("is-scrolling")) {
    mainRef.current.classList.add("is-scrolling");
  }
  if (scrollTimeoutRef.current) {
    clearTimeout(scrollTimeoutRef.current);
  }
  scrollTimeoutRef.current = setTimeout(() => {
    if (mainRef.current) {
      mainRef.current.classList.remove("is-scrolling");
    }
  }, 900);
};

useEffect(() => {
  return () => {
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
  };
}, []);
```
- **Performance**: 0 React re-renders while scrolling (60fps/120fps smooth performance).
- **Interaction**: The scrollbar appears instantly on scroll, and gently fades out 900ms after the user stops scrolling.

---

### 3.4 Full-Height Sidebar Navigation (`DashboardSidebar`)

> [!NOTE]
> v2 used a content-hugging `self-start` card sidebar (`w-60`) beneath a fixed header. v3 replaces it with a full-height rail extracted into [`DashboardSidebar.tsx`](../../components/dashboard/DashboardSidebar.tsx).

- **Structure**: `<aside className="hidden md:flex h-full shrink-0 flex-col bg-white border-r border-hospital-border">` with three zones: brand block (`h-16`), `Workspace` label + collapse toggle and scrollable `<nav>` (`flex-1 min-h-0 overflow-y-auto`), and a footer (Owner Portal for owners, rose Sign Out).
- **Width**: Expanded `w-64` (256px), collapsed icon rail `w-20` (80px). `DashboardShell` defaults to collapsed on tablet portrait (`768px ≤ width < 1024px`) on mount.
- **Nav Items**: Supplied by `DashboardShell` (`desktopNavItems`: **Overview**, **Appointments**, and role-permitted **Inventory**, **Manage Staff**, **Settings**). Active item uses `bg-brand-50 text-brand-700 font-semibold`.
- **Count Badges**: Optional `navBadges` (`Partial<Record<DashboardTabId, number>>`) render brand pills when expanded and a brand dot when collapsed. `app/dashboard/page.tsx` currently supplies `{ appointment: todayBookedCount }`.
- **Profile Relocation**: Profile navigation stays out of the sidebar; it is accessible via the top-right avatar popover.

---

### 3.5 Avatar Trigger & Profile Popover Dropdown Architecture

#### 1. High-Contrast Avatar Trigger:
- **Pill Container (desktop)**: `gap-2.5 p-1 pr-3 rounded-full bg-white hover:bg-slate-50 border border-hospital-border shadow-2xs`.
- **Open Active State**: When `isProfileMenuOpen` is true, the pill activates `border border-brand-500 ring-2 ring-brand-500/20`.
- **Avatar Image**: `UserAvatar` (`w-8 h-8`) with `border border-brand-200` and a `bg-brand-500 ring-2 ring-white` presence dot.

#### 2. Reusable Modular Popover (`ProfileDropdownMenu`):
Extracted into a reusable subcomponent shared between mobile and desktop headers, backed by `resolveProfileIdentity` ([`components/dashboard/profileIdentity.ts`](file:///d:/doctors-platform/components/dashboard/profileIdentity.ts)) and [`UserAvatar.tsx`](file:///d:/doctors-platform/components/dashboard/UserAvatar.tsx):

```tsx
interface ProfileDropdownMenuProps {
  clinicLogo: string;
  clinicName: string;
  formattedDoctorName: string;
  designation: string;
  secondaryIdentifier: string;
  avatarUrl?: string | null;
  initials: string;
  isStaff?: boolean;
  onNavigateProfile: () => void;
  onLogout: () => void;
  className?: string;
}
```

#### 3. Visual Information vs. Action Hierarchy:
- **Active Clinic Context Header:** Compact top strip (`bg-slate-50/70 border border-slate-100 rounded-lg`) displaying `clinicLogo` (with `DEFAULT_CLINIC_LOGO` fallback) and `clinicName`.
- **Clickable Personal Profile Identity Card:** Interactive button (`bg-slate-50/90 hover:bg-brand-50/80 border border-slate-100 hover:border-brand-200/80 rounded-xl shadow-2xs`) showing `UserAvatar` (personal photo or `getInitials` fallback), emerald active presence dot, `formattedDoctorName`, `designation` (e.g. `Clinic Admin • <speciality>` or `<Role> • <speciality>`), `secondaryIdentifier` (`ID: <username>` for staff or email for admins), and a right-pointing `ChevronRight` to navigate to `profile`.
- **Sign Out Action Button:** Highlighted with rose accents (`hover:bg-rose-50 border-slate-100 hover:border-rose-200/80`).
- **Scale**: Compact `w-[268px]` (desktop) and `w-[264px]` (mobile).

---

## 4. Invariant Rules for Future Developers & AI Agents

> [!IMPORTANT]
> When modifying navigation, headers, or scrolling anywhere in this repository, follow these non-negotiable rules:

1. **Do NOT Re-Introduce Window-Level Scrolling**:
   - The root shell must remain `h-screen overflow-hidden overscroll-none`.
   - Never remove `overscroll-contain` or `h-full overflow-y-auto` from `<main>`. Doing so causes trackpad bounce on macOS and breaks scroll isolation.

2. **Do NOT Use React State for Continuous Scrollbar Toggling**:
   - Use direct class manipulation (`classList.add("is-scrolling")`) on `mainRef` via `handleMainScroll`.
   - Never call `setState()` on every scroll event, as this forces React to re-render the entire dashboard tree at 60Hz.

3. **Keep `DashboardSidebar` Presentational & Full-Height**:
   - Nav item RBAC stays in `DashboardShell`; badge data stays in `app/dashboard/page.tsx`. Do not fetch data inside the sidebar.
   - Keep `h-full` on `<aside>` and `flex-1 min-h-0 overflow-y-auto` on `<nav>` so the footer actions stay pinned to the bottom and long nav lists scroll inside the rail.

4. **Keep `ProfileDropdownMenu` as the Single Source of Truth**:
   - Both the mobile top bar and the desktop top bar render `<ProfileDropdownMenu ... />`.
   - Never duplicate the popover JSX; make all changes inside `ProfileDropdownMenu`.

5. **Maintain Visible Avatar Borders**:
   - The desktop avatar uses `border border-brand-200` inside a `border-hospital-border` pill.
   - Never revert to transparent or faint borders (`border-slate-200/50`), which blend into the white frosted header.

6. **Do NOT Re-Fix the Desktop Top Bar Without Restoring Offsets**:
   - The desktop top bar is in-flow; `<main>` uses `md:pt-6`. Making it `fixed` again requires restoring `md:pt-20` and re-aligning the sidebar brand block.

---

## 5. Verification Checklist

- [x] `npx tsc --noEmit` compiles with 0 errors.
- [x] Window rubber-banding locked on macOS trackpad and mobile Safari.
- [x] Mobile content scrolls physically behind the fixed 56px header with frosted blur; desktop top bar stays in-flow above `<main>`.
- [x] Scrollbar remains completely invisible at rest and appears smoothly only during active scrolling.
- [x] Profile avatar dropdown works identically on mobile and desktop viewports.
- [x] Desktop sidebar spans full height with brand block aligned to the 64px top bar, and collapses to a `w-20` icon rail (default on tablet portrait).
- [x] Appointments nav badge shows today's confirmed visit count (pill expanded, dot collapsed).
- [x] Clicking outside or pressing `Escape` dismisses the profile popover and mobile drawer.
