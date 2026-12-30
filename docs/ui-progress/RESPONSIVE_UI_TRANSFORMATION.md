# 📱💻 Universal Responsive UI & Auto-Adaptive Layout System

> **Documentation Date:** November 01, 2026 (Updated)  
> **Status:** ✅ Implemented, Verified, & Production Ready  
> **Target Devices:** Mobile (320px–640px), Tablet (641px–1023px), Laptop/Desktop (1024px–1440px), Ultrawide (1440px+)

---

## 🎯 1. Overview & Objective

Is update ka main maqsad pure doctor platform application ko **Laptop, Tablet, aur Mobile** par pixel-perfect aur responsive banana tha. Saath hi ek aisi **Auto-Responsive Layout Architecture** set karna tha taaki aage chal kar agar koi bhi nayi screen ya feature banaya jaye, toh woh **bina kisi manual breakpoint CSS ke automatically responsive ban jaye**.

---

## 🏗️ 2. Architectural Paradigm: "Primitive-First"

Pehle screens par hardcoded `w-[600px]`, rigid flex rows, aur inconsistent media queries likhi ja rahi thi, jisse mobile par table overflow ho jata tha aur layout toot jata tha.

Ab pura system **5 Core Layout Primitives** par depend karta hai:

```mermaid
graph TD
    RootLayout["app/layout.tsx (Globals & Safe-Area)"] --> AppShell["Adaptive AppShell (components/dashboard/DashboardShell.tsx)"]
    AppShell --> DesktopSidebar["Desktop: Fixed Sidebar"]
    AppShell --> MobileBottomNav["Mobile: Bottom App Bar + Top Bar"]
    AppShell --> PrimitivesWrapper["components/layout/ Primitives"]
    PrimitivesWrapper --> P1["PageContainer (Max-Width Bounds)"]
    PrimitivesWrapper --> P2["ResponsiveGrid (Auto-fit Grid)"]
    PrimitivesWrapper --> P3["AdaptiveStack (Mobile Stack <-> Desktop Row)"]
    PrimitivesWrapper --> P4["AdaptiveDataView (Mobile Cards <-> Desktop Table)"]
    PrimitivesWrapper --> P5["AdaptiveModal (Mobile Bottom Sheet <-> Desktop Dialog)"]
    PrimitivesWrapper --> Screens["Existing & Future Feature Screens"]
```

---

## 📝 3. Detailed File-by-File Changes

### 1. `app/globals.css` (Viewport & Safe-Area Foundation)
- **Safe-Area CSS Variables**:
  ```css
  :root {
    --sat: env(safe-area-inset-top, 0px);
    --sab: env(safe-area-inset-bottom, 0px);
    --sal: env(safe-area-inset-left, 0px);
    --sar: env(safe-area-inset-right, 0px);
  }
  ```
- **Overflow & Viewport Fix**:
  - `html, body`: `overflow-x: hidden`, `max-width: 100vw`, aur `-webkit-tap-highlight-color: transparent`.
  - Added `.pb-safe` aur `.pt-safe` utility classes for notched devices (iPhone / modern Android).
  - Added `.custom-scrollbar` class for smooth scrolling without ugly grey scrollbars.
  - Added universal `min-w-0` enforcement to prevent flex items from expanding beyond parent containers.

---

### 2. `components/layout/` (New Auto-Responsive Primitives)

#### A. `components/layout/PageContainer.tsx`
- **Purpose**: Page ka outer wrapper jo har screen par consistent horizontal margins (`px-4 sm:px-6 lg:px-8`) aur max-width boundary deta hai.
- **Sizes**: `sm` (max-w-3xl), `md` (max-w-5xl), `lg` (max-w-7xl - default), `xl` (max-w-[1400px]), `full`.

#### B. `components/layout/ResponsiveGrid.tsx`
- **Purpose**: Cards, stats, aur widgets ke liye auto-wrapping CSS Grid.
- **Auto-fit Logic**:
  ```css
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr));
  ```
  Is logic ki wajah se mobile screen (360px) par automatically 1 card per row, tablet (768px) par 2 cards, aur laptop (1280px) par 4 cards bina kisi media query ke fit ho jate hain.

#### C. `components/layout/AdaptiveStack.tsx`
- **Purpose**: Mobile par vertical column (`flex-col`) aur laptop/desktop par horizontal row (`md:flex-row`).
- **Use Cases**: Page headers, search/filter bars, action buttons, summary banners.

#### D. `components/layout/AdaptiveDataView.tsx`
- **Purpose**: Tables ko mobile par break hone se bachana.
- **Dual Mode**:
  - **Laptop/Desktop (>= 768px)**: Standard full interactive table with columns.
  - **Mobile (< 768px)**: Converts each row into a clean, swipeable touch Card.
  - **Fallback**: Table ko isolated horizontal scroll container me wrap karta hai with subtle scrollbar indicators.

#### E. `components/layout/AdaptiveModal.tsx`
- **Purpose**: Responsive popup dialogs.
- **Dual Mode**:
  - **Laptop/Desktop**: Centered backdrop modal dialog with max-width.
  - **Mobile**: Native app-like Bottom Sheet with top pull-down pill indicator and `.pb-safe` bottom padding.

#### F. `components/layout/index.ts`
- Barrel export file jisse kisi bhi screen par clean import kiya ja sake:
  ```tsx
  import { PageContainer, ResponsiveGrid, AdaptiveStack, AdaptiveDataView, AdaptiveModal } from "@/components/layout";
  ```

---

### 3. `components/dashboard/DashboardShell.tsx` (Adaptive App Shell & Desktop Top Bar Refactor)
- **Laptop / Desktop (`>= md`)**:
  - **Streamlined Left Sidebar**: Fixed 240px Left Sidebar with Brand Logo and core operational navigation tabs (`desktopNavItems`: Overview, Appointments, Profile). The Android App tab is intentionally excluded from the desktop sidebar to preserve clean enterprise aesthetics.
  - **Elevated Desktop Top Bar (`hidden md:flex`)**:
    - Relocated user profile badge and logout action from the bottom of the sidebar into a dedicated top navigation bar spanning the main content viewport.
    - **Dynamic Section Title**: Displays the current active tab (`Overview`, `Appointments`, `Profile`) dynamically with bold, capitalized typography.
    - **Doctor Profile Pill**: Renders doctor avatar, auto-prefixed clinical title (`Dr. [Name]`), and medical speciality badge (`rounded-full bg-slate-50 border border-slate-200 shadow-2xs`).
    - **Prominent Logout CTA**: Styled in red accents (`bg-red-50 text-red-600 hover:bg-red-600 hover:text-white border-red-200`) with smooth transitions and keyboard accessibility.
- **Mobile Devices (`< md`)**:
  - **Sticky Top Bar**: Compact header with brand logo, doctor avatar badge, and quick logout button.
  - **Fixed Bottom Navigation Bar**: Modern native mobile bottom navigation bar (Overview, Appointments, Profile, and Android App if enabled) with active pills, touch feedback, and `pb-safe` bottom padding.
  - **Viewport Content Buffer**: Added `pb-24` to content area so bottom navigation bar content ko cover na kare.

---

### 4. `components/dashboard/OverviewTab.tsx` (Screen Migration)
- **KPI Stats Cards**: `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` se upgrade karke `<ResponsiveGrid minItemWidth={220}>` me convert kiya gaya.
- **Today's Appointments Section**:
  - Header ko `<AdaptiveStack>` me wrap kiya.
  - Table ko `<AdaptiveDataView<AppointmentEntry>>` me convert kiya gaya. Laptop par table dikhti hai aur mobile par patient details touch cards me convert ho jati hain.
- **Quick Action Buttons**: `<ResponsiveGrid minItemWidth={260}>` me convert kiya gaya.

---

## 🚀 4. Developer Guide: How Future Screens Auto-Adapt

Kisi bhi nayi screen ko banane ke liye developer ko sirf yeh template follow karna hai. Yeh screen 100% har device par automatically responsive banegi:

```tsx
import React from "react";
import { PageContainer, AdaptiveStack, ResponsiveGrid } from "@/components/layout";

export default function AnyNewFeatureScreen() {
  return (
    <PageContainer size="lg">
      {/* 1. Header & Actions: Mobile par vertical, Desktop par horizontal */}
      <AdaptiveStack align="between" className="mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Feature Screen</h1>
          <p className="text-xs sm:text-slate-500">Auto-adaptive across every screen device</p>
        </div>
        <button className="w-full sm:w-auto px-4 py-2 bg-brand-600 text-white rounded-xl text-sm font-semibold">
          Primary Action
        </button>
      </AdaptiveStack>

      {/* 2. Grid Cards: Screen size ke hisaab se auto-wrap honge */}
      <ResponsiveGrid minItemWidth={260} gap="md" className="mb-6">
        <div className="bg-white p-5 rounded-2xl border border-slate-200">Metric 1</div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200">Metric 2</div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200">Metric 3</div>
        <div className="bg-white p-5 rounded-2xl border border-slate-200">Metric 4</div>
      </ResponsiveGrid>

      {/* 3. Responsive 2-Column / 1-Column Content Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-slate-200">
          Primary Content
        </div>
        <div className="bg-white p-6 rounded-2xl border border-slate-200">
          Side Widget
        </div>
      </div>
    </PageContainer>
  );
}
```

---

### 5. `components/dashboard/calendar/` (Calendar Views, Panels & Modals)
- **`MonthView.tsx`**:
  - Wrapped month grid in `overflow-x-auto custom-scrollbar w-full` with inner `min-w-[560px] md:min-w-0` to protect small screens from squishing.
  - Responsive padding (`p-3 sm:p-5 md:p-6`) and compact pill badges on mobile (`L/B` vs `Leave/Block`, `Appt` vs `Booked`).
- **`DayView.tsx` & `WeekView.tsx`**:
  - Full-width time columns with touch-friendly 44px+ minimum height slots, responsive headers, and horizontal scroll isolation.
- **`CalendarHeader.tsx`**:
  - Wrapped date controls and view switcher in mobile-friendly wrap container with full-width toggle buttons on mobile.
- **`CalendarDrawer.tsx`**:
  - Replaced fixed left padding (`pl-6 sm:pl-10`) with `pl-0 sm:pl-10` (`w-full` on mobile phones), added `pb-safe` for iOS home indicator bars.
- **`AppointmentDetailsPanel.tsx` & `LeaveDetailsPanel.tsx`**:
  - Transformed footer action buttons (`Cancel`, `Mark Completed`, `Edit / Reschedule`) into full-width stacked layouts on mobile (`flex flex-col sm:flex-row`).
- **`SlotSelectorGrid.tsx`**:
  - Updated 30-min slot pill grid to adaptive `grid-cols-2 xs:grid-cols-3 sm:grid-cols-4` with smooth scrolling.
- **Modals (`AddAppointmentModal`, `BlockTimeModal`, `EditWorkingHoursModal`, `SlotActionModal`, `EventDetailsModal`)**:
  - Updated all action footers to responsive `flex-col-reverse sm:flex-row gap-2.5` with `w-full sm:w-auto` buttons.
  - Added horizontal wrapping to break time preview banners.

---

### 6. `components/dashboard/ProfileTab.tsx` (Doctor Practice Profile: Dual-Mode Architecture & Touch UX)

- **Problem & Previous Limitations**:
  - Pehle profile page par form inputs direct render hote the, chahe data pehle se saved ho ya na ho. Isse screen ek generic registration form jaisi lagti thi aur saved information ko review karna inconvenient tha.
  - Mobile screens par profile image, form fields aur action buttons overflow hote the ya horizontal alignment break karte the.
  - Action buttons mobile screen par small touch targets the, jisse misclicks hote the.

- **Dual-Mode UI Architecture (View Mode vs. Edit Mode)**:
  1. **Clean View Mode (`!isEditing`) — Production Display**:
     - **Doctor Practice Profile Summary Card**: High-contrast white card (`rounded-2xl border border-slate-200 shadow-xs`) with clean responsive padding (`p-5 sm:p-7 md:p-8`).
     - **Card Header with Dedicated Edit CTA**: Dynamic header with subtitle and prominent "Edit Profile" button (`inline-flex items-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 text-white rounded-xl shadow-xs min-h-[42px]`) positioned on top-right for desktop and full-width/stacked on mobile.
     - **Doctor Identity Block**:
       - Avatar thumbnail (`w-24 h-24 sm:w-28 sm:h-28 rounded-2xl`) with verification badge (`ShieldCheck` icon, emerald badge) when onboarding is complete.
       - Interactive hover/tap overlay with Camera icon (`group-hover:opacity-100`) triggering Edit Mode on click.
       - Formatted Doctor Full Name with dynamic "Verified Doctor" pill.
       - Speciality display with `Stethoscope` icon (`text-brand-600 font-semibold`).
       - Clinic / Hospital name with `Building2` icon.
     - **Contact & Practice Location Grid**:
       - 3-column responsive grid (`grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4`) with distinct card styling (`bg-slate-50 border border-slate-100 rounded-xl p-3.5`).
       - Displays Practice Location (`MapPin`), Contact Phone (`Phone`), and Registered Email (`Mail`) with uppercase tracking labels and fallback formatting for unset values.
     - **Professional Bio & Philosophy Section**:
       - Rich bio display container (`bg-slate-50 p-4 rounded-xl border border-slate-100 leading-relaxed whitespace-pre-line`).
       - Inline `+ Add Bio` shortcut button if bio has not yet been filled.
     - **Patient Practice Services Status Display**:
       - 4-card responsive status grid (`grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3`).
       - Shows active vs. disabled state pills for:
         - *In-Clinic Visits* (Calendar icon, Blue badge)
         - *Video Consultation* (Video icon, Indigo badge)
         - *Medicine Orders* (Pill icon, Emerald badge)
         - *Lab Reports Portal* (FileText icon, Purple badge)
       - Top-right "Configure Services" link allowing quick jump into service toggle editing.

  2. **Interactive Edit Mode (`isEditing`) — Practice Customization Form**:
     - **Header Actions**: Form title with `Edit3` icon and dual top CTA buttons (`Cancel` and `Save Profile` with animated `Loader2` spinner during API submission).
     - **Doctor Profile Photo Uploader**:
       - Hidden file input ref connected to a custom styled upload trigger.
       - Integrated with `uploadDoctorAvatar` API.
       - Enforces strict file validation (PNG, JPG, WebP only) and a 2MB maximum file size limit with immediate error toast.
       - Includes a "Reset" CTA to revert back to `DEFAULT_DOCTOR_AVATAR`.
     - **Form Grid & Touch-Optimized Inputs**:
       - 2-column responsive layout (`grid-cols-1 md:grid-cols-2 gap-5`) for Doctor Full Name (required with red asterisk), Speciality / Qualifications, Clinic / Hospital Name, Practice Location / City, and Contact Phone.
       - Left icon adornments (`User`, `Stethoscope`, `Building2`, `MapPin`, `Phone`) with focused ring states (`focus:ring-2 focus:ring-brand-500`).
       - Touch targets adhere strictly to mobile usability standards with `min-h-[44px]` height.
     - **Professional Bio Textarea**:
       - Multi-line textarea with dynamic character counter (`{bio.length} characters`).
     - **Interactive Services Toggle Cards**:
       - 2-column interactive grid (`grid-cols-1 sm:grid-cols-2 gap-3.5`).
       - Clickable service card containers with active border transitions, distinctive icon containers, toggle checkboxes, and explanatory subtitles.
     - **Form Action Footer**:
       - Responsive layout: Full-width stacked buttons on mobile (`flex-col sm:flex-row w-full sm:w-auto min-h-[44px]`).
       - Dual CTAs: `Cancel & Discard` (reverts changes to initial profile) and `Save Practice Profile` (submits payload to `updateDoctorProfile`).

  3. **Toast Feedback & Dynamic Synchronization**:
     - Instant feedback toasts with auto-dismiss (4000ms timer) for both successful profile updates and avatar changes.
     - Error banners with dismiss (`X`) buttons for validation failures or network drops.
     - Prop synchronization via `onProfileUpdated(updated)` ensures the top bar profile pill and user identity update in real-time across the entire application shell without page reloads.

---

### 7. Additional Completed Screens
- **`components/dashboard/AndroidAppTab.tsx`**:
  - Responsive download / compile buttons, safe-area console container, and fluid banner layouts.
- **`components/auth/EmailAuthForm.tsx`**:
  - Reduced outer card padding from rigid `p-8` to `p-5 sm:p-8` so input fields fit comfortably on 320px–360px phones.
- **`app/onboarding/page.tsx`**:
  - Fluid padding (`px-3 sm:px-6 py-6 sm:py-10`), stacked card action buttons, and responsive URL link copy boxes.
- **`app/[slug]/page.tsx`**:
  - Added custom scrollbar and overflow isolation to sticky navigation tabs.

---

### 8. Phase 4 Polish & Edge Case Optimizations
- **`components/ui/Toast.tsx`**:
  - Repositioned from rigid `bottom-6 right-6` to `bottom-20 sm:bottom-6 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md mx-auto sm:mx-0`. Floats above the fixed mobile bottom navigation bar (`h-16 pb-safe`) without overlapping.
- **`components/auth/GoogleAuthForm.tsx`**:
  - Updated container and card padding to `px-3 sm:px-4 py-8 sm:py-12` and `p-5 sm:p-8`, matching `EmailAuthForm` across small screens.
- **`components/dashboard/calendar/sidebar/CalendarSidebar.tsx`**:
  - Upgraded container to `grid grid-cols-1 md:grid-cols-2 xl:grid-cols-1 gap-5`. On tablet (`768px–1024px`), `MiniCalendar` and `WorkingHoursCard` sit side-by-side to eliminate wasted space, while stacking on desktop sidebar and mobile.
- **`components/dashboard/calendar/views/DayView.tsx`**:
  - Time intervals upgraded to `min-w-[130px] sm:min-w-[155px] shrink-0 whitespace-nowrap` across all 5 slot types so full time displays in the same row without truncation (see Section 12).
  - Break time slot card converted to responsive inline layout (`shrink-0 whitespace-nowrap`).
  - Outer padding and summary badges converted to fluid layout (`p-3.5 sm:p-5 md:p-6`, `grid-cols-3` KPI cards matching OverviewTab) to prevent squishing on narrow devices.
- **`app/[slug]/page.tsx`**:
  - Time slot selection pills upgraded to `grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 gap-2` for both In-Clinic and Video consultations.
  - Removed duplicate action button in Teleconsultation success state.
- **`app/layout.tsx`**:
  - Added official Next.js 14 `Viewport` export with `viewportFit: "cover"` to ensure CSS `env(safe-area-inset-top)` and `env(safe-area-inset-bottom)` work on all mobile devices with notches.

---

### 9. `components/landing/Navbar.tsx` (Mobile Action Navigation & Direct CTA Access)
- **Problem**:
  - Pehle mobile screens (< 768px) par `Login` aur `Register as Doctor` buttons desktop flex me hide ho jate the, aur mobile screen par sirf hamburger menu icon (`☰`) dikhta tha.
  - Users ko signup ya login karne ke liye pehle drawer open karna padta tha, jisse conversion drop hoti thi.
- **Implementation**:
  - Header me logo aur hamburger menu ke beech ek compact, touch-friendly mobile action container (`flex md:hidden items-center gap-1.5 sm:gap-2`) add kiya gaya.
  - **Direct `Login` Link**: `text-xs sm:text-sm font-semibold text-slate-700 hover:text-brand-600 px-2 sm:px-2.5 py-1.5 rounded-md hover:bg-slate-100 active:scale-95 transition-all` jo seedhe `/login` par route karta hai.
  - **Direct `Sign Up` CTA**: `inline-flex items-center justify-center text-xs sm:text-sm font-semibold text-white bg-brand-600 hover:bg-brand-700 active:scale-95 px-2.5 sm:px-3 py-1.5 rounded-lg shadow-sm transition-all whitespace-nowrap` jo seedhe `/register` par route karta hai.
  - **Small Screen Boundary (320px–360px)**: `BrandLogo` me `shrink-0` aur responsive text class (`text-base sm:text-lg`) add ki taaki ultra-small devices (iPhone SE) par bhi zero line-wrapping aur zero horizontal overflow (`overflow-x`) rahe.
  - **Drawer Consistency**: Hamburger drawer ke andar bhi full-width `Login` aur `Register as Doctor` buttons intact rakhe gaye taaki users dono jagah se access kar sakein.

---

### 10. `components/dashboard/calendar/mobile/` & `CalendarTab.tsx` (Mobile Calendar Experience & Adaptive Islands)
- **Problem & Motivation**:
  - Desktop par `CalendarSidebar` (Mini-Calendar + Working Hours Card) right side par 4-columns width leti thi. Mobile aur tablet screens (`< 1280px`) par yeh entire sidebar ya toh screen par bohot zyada vertical height consume kar leti thi ya phir main calendar schedule view ko block kar deti thi.
  - Doctors ko mobile phone se schedule monitor karte waqt live clinic status dekhne (e.g. Clinic Open, Lunch Break, ya Closed), 7 din ke schedule me instant switch karne, aur working hours access karne ke liye touch-native interface ki zaroorat thi.
- **Implementation**:
  1. **`MobileClinicStatusCapsule.tsx` (`components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx`)**:
     - Real-time clinic status badge jo dynamically calculate karta hai doctor ke working shifts aur lunch/tea break intervals (`getDoctorBreakInterval`).
     - **Dynamic Status Indicators**:
       - 🟢 **Clinic Open (Active Shift)**: Pulse animation indicator (`animate-ping`) ke sath current shift timings show karta hai.
       - 🟡 **Lunch / Tea Break**: Break interval ke timing ke sath automatic status shift.
       - 🔵 **Shift Starting Soon**: Upcoming shift ka proactive timing alert.
       - ⚪ **Clinic Closed Today / Closed for the Day**: Off-hours and weekly off indication.
     - **Quick-Access Action**: Direct "View Shift Hours" button jo click karne par clinic timings ka Bottom Sheet trigger karta hai.
  2. **`MobileHorizonDayStrip.tsx` (`components/dashboard/calendar/mobile/MobileHorizonDayStrip.tsx`)**:
     - Modern, ultra-responsive 7-day horizontal touch strip jo mobile viewports par rapid date switching deta hai.
     - **Smart Activity Dots**: Har date ke neeche appointment activity (`emerald-500`) aur leaves/blocked time (`rose-500`) ke live dot indicators display karta hai.
     - **Active Highlight State**: Selected date ko prominent gradient background (`bg-brand-600 text-white shadow-md`) ke sath visually distinct banata hai.
     - **Integrated "Full Month" Button**: Right-aligned touch button jo doctor ko instant month view pick karne ke liye MiniCalendar Bottom Sheet open karta hai.
  3. **`MobileBottomSheet.tsx` (`components/dashboard/calendar/mobile/MobileBottomSheet.tsx`)**:
     - Reusable, WCAG-compliant mobile bottom sheet modal (`xl:hidden`) with native touch feel.
     - Top pull-down affordance pill indicator (`w-12 h-1.5 bg-slate-300 rounded-full`).
     - Smooth backdrop blur (`backdrop-blur-sm bg-slate-900/60`).
     - Slide-up bottom animation with maximum height bounding (`max-h-[85vh] overflow-y-auto`).
     - Body scroll lock (`document.body.style.overflow = "hidden"`) during open state.
     - ESC key and backdrop tap dismissal with smooth unmount transition.
  4. **`CalendarSidebar.tsx` Responsive Optimization**:
     - Desktop sidebar ko `hidden xl:grid` class di gayi taaki mobile (`< 1280px`) par redundant sidebar DOM hide ho sake aur mobile screen clean aur focused rahe.
  5. **`CalendarTab.tsx` Orchestration**:
     - Mobile-only Smart Controls Island (`xl:hidden space-y-3`) add kiya gaya jo `MobileClinicStatusCapsule` aur `MobileHorizonDayStrip` ko render karta hai.
     - State management hook integration:
       - `showMobileMiniCal` &rarr; Renders `<MiniCalendar>` inside `<MobileBottomSheet title="Select Date">`.
       - `showMobileWorkingHours` &rarr; Renders `<WorkingHoursCard>` inside `<MobileBottomSheet title="Clinic Working Hours">` with seamless flow to edit working hours modal.

---

### 11. `components/dashboard/OverviewTab.tsx` (Clinical Terminology Alignment & Card Polish)
- **Clinical Alignment**: Clinical usability ke hisaab se dashboard navigation aur metric references me "Calendar" ko "Appointments" me rename kiya gaya taaki doctor workflows me clarity rahe.
- **Card & Navigation Flow**: Today's appointments count, quick actions, aur tab routing ko seamless multi-device testing ke sath synchronize kiya gaya.

---

### 12. `scripts/start-servers.ps1` & `scripts/stop-servers.ps1` (Windows Server Automation & Process Reliability)
- **Problem**:
  - Windows environment par `powershell -File scripts/start-servers.ps1` run karne par agar `.env.development.local` missing ho toh frontend remote/stale endpoints par fall back ho sakta tha.
  - Next.js dev server execution me Windows local paths ke sath module resolution aur shell-wrapping (`cmd.exe /c npm run dev`) issues the, causing unexpected subshell terminates.
  - FastAPI uvicorn execution me relative module resolution (`app.main:app`) root directory switch hone par break ho sakti thi.
- **Enhancement**:
  - Added `--app-dir "$backendDir"` to `uvicorn` invocation for guaranteed reload reliability and module resolution regardless of execution shell working directory.
  - Upgraded frontend launcher to execute `npm.cmd` directly via `(Get-Command npm.cmd -ErrorAction SilentlyContinue).Source` instead of wrapping inside `cmd.exe`.
  - Added `.env.development.local` auto-generation (points automatically to `NEXT_PUBLIC_API_URL=http://localhost:8000`).
  - Next.js dev process execution me explicit `NODE_PATH` support aur process lifecycle handling ensure ki gayi.
  - `stop-servers.ps1` updated with robust port kill detection across 8000 and 3000 to cleanly eliminate orphaned node and python processes.

---

### 13. `components/dashboard/calendar/views/DayView.tsx` (Complete Time Row Display & Slot Alignment)
- **Problem**:
  - DayView ke 30-minute time slot cards par pehle `w-24 sm:w-36 shrink-0 truncate` classes lagi hui thi.
  - Monospace font me `"10:00 AM – 10:30 AM"` jaise ~21-character time intervals `w-24` (96px) ya `w-36` (144px) container me fit nahi hote the, jiski wajah se mobile aur small screens par time cut ho kar `"10:00 AM – 1..."` dikhta tha.
- **Solution & Implementation**:
  - Narrow fixed widths aur `truncate` ko time container se hata kar `min-w-[130px] sm:min-w-[155px] shrink-0 whitespace-nowrap` implement kiya gaya.
  - **Full Time in Single Row**: Har slot card me time container ko `shrink-0 whitespace-nowrap` diya gaya taaki time kabhi bhi wrap ya truncate na ho aur same row me 100% visible rahe.
  - **Neat Column Alignment**: `min-w-[130px] sm:min-w-[155px]` se time column sabhi rows me vertically align rehta hai, chahe single digit ho ya double digit time (`9:00 AM` ya `12:30 PM`).
  - **Applied Across All 5 Slot Types**:
    1. **Booked Appointments**: Full start-end time (`min-w-[130px] sm:min-w-[155px] shrink-0 whitespace-nowrap`), patient name with User icon (`min-w-0 flex-1 truncate`), aur status badge right side par.
    2. **Doctor Leaves / Clinic Holidays**: Full start-end time, leave reason with Coffee icon, aur leave type badge in the same row.
    3. **Blocked Periods**: Full start-end time, reason with Lock icon, aur BLOCKED badge in the same row.
    4. **Empty Slots (Click to Book)**: Full slot interval, dot indicator with "Empty Slot" text, aur EMPTY badge in the same row.
    5. **Break-free Layout**: Intrusive break banner rows removed; calendar seamlessly focuses purely on operational appointment and doctor availability intervals.

---

### 14. Working Hours Overhaul: Break Removal & Dynamic Schedule Windows (`EditWorkingHoursModal.tsx` & Calendar Views)
- **Problem & User Requirement**:
  - Previously, the system forced an artificial "Break Time" / Coffee banner between Morning and Evening shifts.
  - Break indicators cluttered the calendar legend bar, injected unwanted break rows into DayView and WeekView, and locked the schedule into rigid predefined shifts.
  - Requirement: Remove all "Break" elements, allow doctors to define clean Start Time & End Time, and provide a flow to configure additional schedule windows (Start to End Time) on demand.
- **Architectural Solution & Best Practices Implemented**:
  1. **Dynamic Schedule Sessions (Start ➔ End Time)**:
     - Replaced rigid hardcoded shifts with dynamic schedule windows (`Schedule 1`, `Schedule 2`, etc.).
     - Added **`+ Add Another Schedule Window (Start to End Time)`** CTA in `EditWorkingHoursModal.tsx`, allowing doctors to configure multiple distinct operating windows per day (up to the backend schema limit of 4).
     - Individual sessions can be enabled/disabled via a custom toggle or removed using the delete button (while preserving at least 1 primary session).
     - Added editable session labels so doctors can personalize their clinic timings.
  2. **Real-time Capacity & Validation Engine**:
     - Real-time 30-minute slot computation for each session (`calculateShiftSlotCount`) and a top banner displaying Total Daily Capacity (e.g., `16 slots (8h 0m)`).
     - Strict frontend validation ensuring `End Time > Start Time` and preventing chronological overlaps between any two active sessions.
  3. **Zero Break Clutter & Dark Border System on Time Discontinuity**:
     - **No Extra Rows or Break Banners**: Completely avoided rendering synthetic off-duty rows or break banners between operating sessions.
     - **Time Continuity Detection (`isDiscontinuous`)**: Calendar computes `currentSlotStartM > prevSlotEndM` dynamically across the operating slots stream.
     - **`DayView.tsx` Schedule Divider**: When transitioning between distinct schedule sessions (e.g. Schedule 1 to Schedule 2), a clean full-width divider (`border-t border-slate-200 py-2.5`) is injected immediately prior to the new session block without any disruptive text banners.
     - **`WeekView.tsx` Full-Width Dark Grid Border**: The row where time discontinuity occurs (`isDiscontinuous = prevSlotEndM !== null && currentSlotStartM > prevSlotEndM`) receives a prominent top border (`border-t-[3px] border-slate-700/90 shadow-2xs`), clearly delineating the new schedule window across all 7 weekday columns.
     - **`MobileClinicStatusCapsule.tsx`**: Removed the "In Break" state; status now cleanly displays active operating session, next upcoming window, or clinic closed.
     - **`WorkingHoursCard.tsx`**: Updated sidebar card to list active schedule sessions with slot count and clean clock icons without rigid morning/evening icons.
     - **`calendarUtils.ts`**: Safely updated `DEFAULT_WORKING_HOURS` (removed `breakTime`), set `getDoctorBreakInterval` to return `null`, and streamlined `isSlotWithinWorkingHours`.
  4. **Calendar Bold Time & Strict Working-Slot Borders (`WeekView.tsx` & `DayView.tsx`)**:
     - **100% Bold Time Typography**: Both start and end times across WeekView's left time column and DayView's slot cards are styled with high-contrast `font-bold text-slate-900` across all 30-minute intervals for crisp legibility.
     - **Borders Strictly on Active Working Slots**: Evaluates `isSlotWithinWorkingHours(day, start, end)` per cell. Active bookable working slots receive crisp card borders (`border border-slate-200/90 bg-white hover:border-blue-400 shadow-2xs`). Non-working hours or closed days (e.g. Sundays) render cleanly with muted background (`bg-slate-100/35`) and zero working borders or clickable buttons.
  5. **Backend Non-Breaking Compatibility**:
     - Backend schema (`DoctorWorkingHoursUpdate`) and database required **0 breaking changes or migrations**.
     - All 153 backend test cases in `backend/tests` pass with 100% success rate.

---

### 15. Icon Normalization & Clinical Brand Refinements
- **Problem**:
  - Inconsistent visual presentation where generic AI sparkles and conflicting icon glyphs were used in medical appointment cards, onboarding, and sidebar widgets.
- **Solution & Standardization**:
  - Replaced ambiguous AI/sparkle icons across `app/[slug]/page.tsx`, `app/not-found.tsx`, `app/onboarding/page.tsx`, `components/auth/GoogleAuthForm.tsx`, `AppointmentDetailsPanel.tsx`, `WorkingHoursCard.tsx`, and `Hero.tsx`.
  - Standardized on industry-recognized clinical Lucide icons (`Activity`, `Calendar`, `Clock`, `Stethoscope`, `ShieldCheck`, `FileText`), ensuring patient trust and high-clarity clinical UI semantics.

---

### 16. PR Review Feedback & Hygiene Refactorings
- Cleaned up obsolete temporary migration and assertion scripts (`append_shift_themes.mjs`, `apply_dayview_cleanups.mjs`, `fix_dayview_imports.mjs`, `fix_import_now.mjs`, `update_dayview_schedule_borders.mjs`, `update_weekview_schedule_borders.mjs`).
- Refined `calendarUtils.ts` exports, eliminating legacy unused helper artifacts and maintaining zero unused dead code.
- Polished `EditWorkingHoursModal.tsx` schedule validations, capacity computations, and day/week view boundary definitions.
- Aligned test assertions for shortened action button labels (`Edit / Reschedule`).

---

## 🧪 16. Automated Testing & Verification Suite

1. **TypeScript Static Typecheck (`npx tsc --noEmit`)**:
   - Status: ✅ **0 Errors / 100% Type-safe**.
2. **Backend Automated Pytest Suite (`python -m pytest backend/tests -q`)**:
   - 153 / 153 Tests across appointment lifecycle, slot generation, dynamic working hours engine, security, rate limiting, and calendar isolation.
   - Status: ✅ **153 / 153 Tests Passed (100%)**.
3. **Frontend Comprehensive Regression Suite (`npm test`)**:
   - Combined test run executing 9 specialized suites:
     - `test_appointments_comprehensive.mjs` (30/30 passed)
     - `test_calendar_utils.mjs` (32/32 passed)
     - `test_break_time_suite.mjs` (11/11 passed)
     - `test_sidebar_quick_actions_clean.mjs` (passed)
     - `verify_appointment_ui_integration.mjs` (passed)
     - `test_dashboard_shell.mjs` (14/14 passed)
     - `test_responsive_qa_suite.mjs` (50/50 passed)
     - `test_dayview_mobile_layout.mjs` (10/10 passed)
     - `test_calendar_no_demo_fallback.mjs` (11/11 passed)
   - Status: ✅ **All 9 Frontend Suites Passed (100%)**.
4. **Mobile Calendar & Working Hours Integration Tests (`node scripts/test_mobile_calendar_view.mjs`)**:
   - Automated unit & integration verification suite for mobile calendar components and bottom sheets:
     - T1: MobileBottomSheet component rendering & backdrop blur
     - T2: MobileClinicStatusCapsule live shift status & schedule interval calculations
     - T3: MobileHorizonDayStrip 7-day touch navigation & activity dots
     - T4: CalendarSidebar responsive visibility (`hidden xl:grid`)
     - T5: CalendarTab mobile island controls & modal state integration
   - Status: ✅ **5 / 5 Tests Passed (100%)**.
5. **Automated Responsive QA Suite (`npm run test:responsive-qa`)**:
   - 50/50 Checks across Layout (8), Navigation (8), Components (8), Forms (8), Accessibility (8), and Performance (10).
   - Status: ✅ **50 / 50 Checks Passed (100%)**.
6. **Comprehensive Platform QA Suite (`npm run test:qa`)**:
   - Automated live checks for Functionality (6/6), Responsiveness (5/5), WCAG Accessibility (5/5), and Boundary Edge cases (8/8).
   - Status: ✅ **24 / 24 Checks Passed (100%)**.
7. **Live E2E Verification Suite (`npm run test:e2e`)**:
   - Live HTTP validation for root landing page, mobile direct action buttons, doctor auth & JWT issuance, unified calendar, double booking conflict rejection, and public booking.
   - Status: ✅ **13 / 13 Checks Passed (100%)**.
8. **Live Comprehensive Manual & Integration Suite (`npm run test:live:manual`)**:
   - Full live verification covering health probe, CORS, doctor profile, working hours API validation, slot generator engine, schedule exceptions, appointment lifecycle, patient vitals, and security rate limiting.
   - Status: ✅ **62 / 62 Tests Passed (100%)**.
9. **Full Platform Master QA Suite (`npm run test:all`)**:
   - Chained multi-suite execution (`test:shell` ➔ `test:responsive-qa` ➔ `test` ➔ `test:e2e` ➔ `test:live` ➔ `test:qa`).
   - Status: ✅ **100% Passed across all suites**.

---

## 📱 17. Manual Testing Verification Matrix

| Area / Feature | Viewport / Breakpoint | Test Method | Expected Behavior | Verification Status |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop Top Bar & Profile Pill** | Laptop / Desktop (>= 768px) | Manual + Script | Top bar displays active section title, formatted doctor pill (`Dr. [Name]`), speciality, and red logout CTA; sidebar omits Android App tab. | ✅ Verified & Tested |
| **Doctor Practice Profile (Dual-Mode)** | All Viewports (Mobile & Desktop) | Manual + Form Test | Clean View Mode displays only saved doctor details with contact grid, verified badge, bio, and 4-service pills; Edit Mode provides image uploader with format/size limits, bio textarea with char counter, services toggles, and min-h-44px touch targets; toast notifications confirm saves. | ✅ Verified & Tested |
| **Icon Normalization** | All Viewports | Visual Audit | Standard clinical Lucide icons used across app; ambiguous AI sparkle glyphs replaced with enterprise clinical markers. | ✅ Verified & Tested |
| **DayView Time Slot Cards** | Mobile (<640px) | Manual + Script | Time intervals (`10:00 AM – 10:30 AM`) remain strictly on single row without wrapping or truncation; patient names truncate cleanly. | ✅ Verified & Tested |
| **Dynamic Schedule Windows** | Desktop & Mobile | Manual + Live API | Doctors can configure 1 to 4 customizable schedule windows (`Start Time` to `End Time`) via modal; slot capacity recalculates in real-time. | ✅ Verified & Tested |
| **Zero Break Clutter** | DayView & WeekView | Manual + Automated | No synthetic coffee/break rows or banners; schedule discontinuities indicated via clean divider borders. | ✅ Verified & Tested |
| **WeekView Grid Alignment** | Tablet / Desktop | Manual Inspection | All 7 days fit horizontally in equal columns with bold 12-hour timestamps and active slot card borders. | ✅ Verified & Tested |
| **Mobile Bottom Sheet** | Mobile (<768px) | Touch Emulation | Mini calendar and working hours open as swipeable bottom sheets with backdrop blur and `.pb-safe` bottom padding. | ✅ Verified & Tested |
| **Appointments & Vitals** | Desktop & Mobile | Live E2E API | Patient appointments record full vitals and adhere to double-booking prevention and slot freeing on reschedule/cancellation. | ✅ Verified & Tested |
| **WCAG 2.1 AA Compliance** | All Viewports | Automated QA | Semantic dialog roles, color-plus-text legends, focus indicators, and touch target minimums (>= 36/44px). | ✅ Verified & Tested |

---

## 📱 18. Mobile Calendar Header, Unified Search/Filter & Compact Shift Legend Redesign

- **`CalendarTab.tsx`**:
  - Enforces mobile view-mode normalization (`max-width: 767px`): `week` and `month` views automatically fall back to `agenda`.
  - Lifts `agendaSearchQuery`, `agendaStatusFilter` (`"ALL" | "BOOKED" | "COMPLETED"`), and `agendaStatusCounts` into `CalendarTab` so `CalendarHeader` and `AgendaView` stay synchronized.
  - Renders a mobile-only `FloatingActionButton` (`md:hidden`) for non-staff-doctors to trigger `openSlotActionModal` ("Slot Action").
- **`CalendarHeader.tsx`**:
  - Splits into a dedicated mobile header (`md:hidden`) and desktop header (`hidden md:block`).
  - Mobile header includes the practitioner selector + compact `MMM d` date pill + Prev/Today/Next controls, a unified `Search patient or phone...` input with status filter dropdown (`All`, `Confirmed`, `Completed` with live counts), and a 2-option `Agenda | Day` segmented view switcher.
- **`AgendaView.tsx`**:
  - Accepts controlled `searchQuery`, `onSearchQueryChange`, `statusFilter`, and `onStatusFilterChange` props (with local state fallback) and hides duplicate mobile search/filter controls (`hidden md:flex`) now handled by `CalendarHeader`.
- **`DayView.tsx`, `WeekView.tsx` & `calendarUtils.ts`**:
  - Added `formatCompact12Hour()` in `calendarUtils.ts` (`9a`, `1p`, `9:30a`) for compact mobile shift legend pills on `< sm` while preserving `format12Hour()` on `sm+`.
- **`MobileClinicStatusCapsule.tsx` & `MobileHorizonDayStrip.tsx`**:
  - Streamlined mobile capsule styling (`bg-brand-50/80`, circular white icon badge, `bg-brand-500` active indicator) and refined `Quick Week Jump` spacing.
- **Settings, Auth, Shell & Landing Responsive Polish**:
  - `SettingsTab.tsx` (`ClinicViewCard`, `ClinicEditForm`, `WorkingHoursSection`, `WorkingHoursForm`) and calendar `WeekView.tsx` / `MonthView.tsx` received responsive layout and spacing refinements, verified by `npm run test:settings` (`scripts/test_settings_tab.mjs`) and `npm run test:calendar:all` (`scripts/tests/calendar/test_calendar_responsive_ui.mjs`).
  - `WorkingHoursForm.tsx` preserves disabled shifts (`enabled: false`) in fallback and per-day schedules (avoiding silent fallback or deletion on save) and provides per-shift enable/disable switch toggles (`handleToggleShift`) plus inline editable shift labels (`handleLabelChange`).
  - `DashboardShell.tsx` uses `bg-brand-500` for the profile avatar online indicator dot (SSOT palette compliance), `Testimonials.tsx` uses `overflow-x-auto no-scrollbar` on the mobile stat strip, and `EmailAuthForm.tsx` conditionally renders the Google Sign-In section only when `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is configured.
  - `StaffDirectory.tsx` hides the desktop column header row on mobile (`hidden sm:grid`), and `Hero.tsx` includes a single `<h1 className="sr-only">` for accessibility/SEO while leading directly with the 4-slide `GALLERY_SLIDES` showcase on desktop/tablet (`hidden md:block`).
  - `StaffTab.tsx`, `CalendarHeader.tsx`, `AgendaView.tsx`, `DayView.tsx`, and `calendarUtils.ts` (`getDayStatus`, `SHIFT_THEME_PALETTES` Shift 2 `brand-*` & Shift 3 `slate-*`) are aligned to SSOT `brand-*` / `slate-*` tokens, with `calendarUtils.ts` using `logger.error` from `@/lib/logger` and verified by `scripts/tests/calendar/test_calendar_utils.mjs` and `scripts/tests/calendar/test_past_slot_and_4xx_logging.mjs`.

---

## 📱 19. Stitch-Aligned Appointments Workspace Redesign, Global SSOT Cleanup & Full-Stack Edge-Case Testing (Dec 2026)

### A. 3-Band Appointments Workspace (`CalendarTab.tsx`)
- **Removed Legacy Mobile Overlays**: Retired `MobileClinicStatusCapsule`, `MobileHorizonDayStrip`, and `MobileBottomSheet` from `CalendarTab.tsx` in favor of a unified 3-band layout across all 5 breakpoints (Mobile Portrait, Mobile Landscape, Tablet Portrait, Tablet Landscape, Desktop) while keeping `<CalendarSidebar>` mounted in a hidden wrapper (`className="hidden" aria-hidden="true"`).
- **Band 1 — Unified Sticky `CalendarHeader.tsx`**:
  - Single search bar (`Search patient, doctor...`) with embedded right-side controls flex container: Clear (`X`) button, staff-doctor `My Bookings` badge (with expanded `sm:pr-44` padding so search text, Clear, badge, and filter never overlap), and unified Doctor + Status filter popover (`role="menu"`, `menuitemradio` items with live status counts).
  - Compact date picker pill (`MMM d`) opening a 35/42-cell month matrix with `Jump to Today`, plus strict `YYYY-MM-DD` calendar validation (rejecting impossible dates like `2026-02-30` without rollover).
  - Inline `+ New Appointment` CTA on `sm+` (`CalendarHeader`), `AgendaView` empty-state `Book Appointment` CTA, and Mobile Portrait (`< sm`) `FloatingActionButton` (`sm:hidden`, hidden for staff doctors) all invoke `handleNewAppointmentClick` in `CalendarTab.tsx`, seeding `SlotActionModal` via `findDefaultOpenSlot()` so clicking New Appointment opens **Slot Action** across all 5 screen sizes.
- **Unified `SlotActionModal.tsx` Booking & Doctor Selection**:
  - Includes an inline **Date** (`min={todayStr}`), **Start Time** (`TIME_OPTIONS_30M`), and auto `+30m` **End Time** selector card inside **Slot Action** (with dynamic `getEventsForDate` conflict & `isSlotInPast` validation via `useCalendarModals`), preventing stale/elapsed-slot dead-ends when opened from `+ New Appointment` or Mobile FAB.
  - Refreshes active clinic doctors via `getClinicPractitioners()` on open and embeds the **Attending Doctor / Specialist** selector directly inside the **Patient Details** section (`id="slot-attending-doctor"`): auto-selects when a single doctor exists or a doctor filter is active, and shows a `Select Doctor` placeholder when multiple added doctors exist under the All Doctors view.
- **Band 2 — Collapsible `AppointmentsSummaryStrip.tsx`**:
  - 4-metric KPI strip (`Booked`, `Completed`, `Upcoming`, `Open Slots`) with interactive status filtering (clicking a filter card also ensures `viewMode === "agenda"`).
  - Adaptive layout: Mobile Portrait (`< sm`) horizontal snap-scroll carousel with 4 indicator dots; Mobile Landscape (`@media (orientation: landscape) and (max-height: 520px)` in `app/globals.css`) 4-column compact grid; Tablet Portrait (`sm`) 2-column grid; Tablet Landscape & Desktop (`lg+`) 4-column grid.
  - `openSlots` calculation excludes `CANCELLED` appointments, clinic `closed_days`, `HOLIDAY` events, and days where all shifts are disabled (`getShiftsForDay`), and `handleJumpToNextOpenDay` skips closed days, holidays, and all-disabled shift days.
- **Band 3 — 5-State `AgendaView.tsx`**:
  - Explicit states: (1) Loading skeleton (`aria-busy="true"`), (2) Error Retry panel (`CloudOff` + `Retry`), (3) Clinic Closed / Holiday panel (`CalendarOff` + `Jump to Next Open Day`, including all-disabled shifts), (4) Filtered-Empty (`Clear filters`) / Unfiltered-Empty (`Book Appointment`), and (5) Active Schedule.
  - Active Schedule renders 3-column touch rows on Mobile Portrait (`sm:hidden`) and a locked-width `table-fixed overflow-x-hidden` 5-column table on `sm+` with 44x44px chevron targets, keyboard row activation (`Enter` / `Space`), and shift-break dividers.
  - **Staff Doctor RBAC Parity**: When `onEmptySlotClick` is `undefined` (staff doctor), both mobile portrait and desktop open-slot rows omit `+ Book`, `role="button"`, `tabIndex`, and booking `aria-label`s.
  - **Holiday & Cancelled Consistency**: Holidays suppress open-slot rows even if a pre-existing appointment is rendered, and `CANCELLED` rows do not suppress open slots.
- **Sheets, Drawers & Mobile Header Polish**:
  - `CalendarDrawer.tsx`: Mobile drag-handle pill, 3/4 bottom sheet (`h-[82vh] rounded-t-2xl`) on `< sm`, slide-in right drawer on `sm+`, `w-11 h-11` close button, semantic `hospital-*` tokens.
  - `AppointmentDetailsPanel.tsx`: Syncs local state via `useEffect` on `[initialEvent, initialDate]` to prevent stale state if the drawer switches events while mounted; 44px minimum touch targets; 2-column `Close` / `Cancel Visit` footer.
  - `Modal.tsx`: Bottom-anchored (`items-end sm:items-center rounded-t-2xl sm:rounded-3xl`) on mobile with `hospital-*` surface tokens.
  - `DashboardShell.tsx`: Passes `rightAction={activeTab === "appointment" ? mobileProfileMenu : undefined}` to `MobileTopBar` on the Appointments tab.

### B. Global UI Palette SSOT Cleanup
- Replaced remaining off-theme `emerald-*`, `sky-*`, `blue-*`, `red-*`, and raw `slate-*` / `bg-white` classes with semantic `brand-*`, `hospital-*`, `amber-*`, and `rose-*` tokens across `app/error.tsx`, `components/ui/*` (`Badge`, `Card`, `Modal`, `StatusBanner`, `Toast`, `PhoneInput`, `CountryPhoneInput`, `ErrorBoundary`, `FloatingActionButton`, `ImageUploader`, `MobileSummaryCard`), `components/layout/*` (`AdaptiveDataView`, `AdaptiveModal`), `components/auth/*` (`ForgotPasswordForm`, `ResetPasswordForm`, `StaffResetPasswordForm`, `MandatoryChangePasswordModal`), `components/dashboard/*` (`AndroidAppTab`, `PortalLoginAccessCard`, `StaffResetCodeCard`, `profile/*`), and `components/public-booking/*` (`PublicClinicPortal`, `BookingConfirmationCard`).
- Registered `AppointmentsSummaryStrip.tsx` in `scripts/test_subdomain_config_ssot.mjs`.

### C. Full-Stack Edge-Case Test Coverage (Frontend, Backend & Database)
- **Frontend (`scripts/tests/calendar/test_calendar_responsive_ui.mjs` — 32+ tests across 8 suites + `scripts/test_subdomain_config_ssot.mjs` — 14/14 checks)**:
  - Staff doctor open-slot RBAC parity across mobile & desktop, all-screen `handleNewAppointmentClick` -> `SlotActionModal` routing + editable Date/Time + Patient Details doctor selector (`Select Doctor` multi-doctor prompt), `findDefaultOpenSlot` unit checks (`test_calendar_utils.mjs`), holiday/all-disabled-shift open-slot suppression, cancelled appointment slot handling, impossible calendar date rejection (`2026-02-30`), Staff Doctor search Clear/badge non-overlap, `AppointmentsSummaryStrip` zero/large counts & non-agenda state, `AppointmentDetailsPanel` RBAC & prop-sync contract, and global palette SSOT checks across all refactored UI files.
- **Backend & Database (`backend/tests/test_calendar_and_database_edge_cases.py` — 12 tests + full pytest suite)**:
  - Calendar 31-day exact boundary vs 32-day rejection, leap-year (`2028-02-29`) & non-leap-year (`2026-02-29` -> 422) and cross-year ordering, staff-doctor colleague `staff_id` override lock, on-leave doctor session rejection (401) & owner view with 0 available slots, receptionist completion/working-hours 403 boundaries, reschedule reason/notes clearing, terminal state guards, `Idempotency-Key` replay / blank / oversized / payload-mismatch checks, per-day `day_schedules` & `HOLIDAY` suppression, database partial unique index (`uq_staff_doctor_active_slot`) & overlap re-activation trigger, `ON DELETE RESTRICT` FK enforcement on `appointments.staff_id`, functional case-insensitive unique indexes (`uq_staff_username_lower`, `uq_staff_login_email_lower`), `IdempotencyRecord` composite uniqueness, `NOT NULL` enforcement on `appointments.staff_id`, and transaction rollback atomicity.

---

## 📱 20. Stitch-Aligned Manage Staff 5-Viewport Redesign & Centered Modals (Dec 20, 2026)

### A. 5-Viewport Responsive Directory & Summary (`StaffDirectory.tsx` & `app/globals.css`)
- **Unified Toolbar (`StaffDirectory.tsx`)**:
  - Search input (`Search staff, role, or specialty...`, matching `full_name`, `username`, `role`, `speciality`, `phone`, and `email`) with embedded clear button and inline 4-option filter listbox (`All Members`, `Doctors`, `On Duty`, `Off Duty`).
  - [`StaffCalendarPopover.tsx`](../../components/dashboard/StaffCalendarPopover.tsx) compact date picker (`Dec 19` on `< sm`, `Dec 19, 2026` on `sm+`) wired to `StaffTab` (`getDoctorSchedule`) to display date-scoped clinic schedule notices (`HOLIDAY`, `LEAVE`, `BLOCKED`), with month matrix popover and `Today` shortcut.
  - Inline `Add Staff` CTA on `sm+` and mobile-only `FloatingActionButton` (`sm:hidden`).
- **Adaptive Staff Summary (`StaffSummarySection.tsx`: `Members`, `Doctors`, `On Duty`, `Off Duty`)**:
  - Neutral card borders at rest (`bg-hospital-surface border-hospital-border`), highlighting only when a non-`all` filter is active.
  - **Mobile Portrait (`< sm`) & Mobile Landscape (`@media (orientation: landscape) and (max-height: 520px)` via `.staff-summary-carousel`)**: Horizontal snap-scroll `MobileCarousel` (`w-[160px]`) with 4 indicator dots.
  - **Tablet Portrait (`md .. < lg`)**: 2×2 grid.
  - **Tablet Landscape & Desktop (`lg+`)**: 4-column grid.
- **Adaptive Staff Directory (`StaffDirectoryViews.tsx` & `StaffDirectoryPrimitives.tsx`)**:
  - **Mobile Portrait (`< sm`)**: Expandable **accordion rows** (`aria-expanded`), showing Avatar, Name, Role badge, Duty pill, and chevron when collapsed, and revealing `Specialty`, `Shift`, mono identifier, `Inventory: Enabled/Disabled`, `Profile / Code` (`onSelectStaff`, preserving mobile portrait access to `StaffResetCodeCard`), and `Edit` (`onEditStaff`).
  - **Mobile Landscape (`sm .. < md` and `.staff-mobile-landscape-cards` under `@media (orientation: landscape) and (max-height: 520px)`)**: 2-column compact cards with Avatar, Name, Specialty, Duty pill, Role badge, and `Edit` button.
  - **Tablet Portrait (`md .. < lg`)**: 1-column horizontal cards (`w-11 h-11` avatar, inline role badge, `Specialty • Shift`, mono identifier, Duty pill, and `Edit`).
  - **Tablet Landscape & Desktop (`lg+`)**: 4-column table (`Staff Member`, `Role & Shift`, `Duty Status`, `Actions`).

### B. Centered Add & Edit Staff Modals (`StaffMemberForm.tsx`, `EditStaffModal.tsx` & `StaffTab.tsx`)
- Replaced full-screen Add/Edit forms with centered modal dialogs (`role="dialog"`, `aria-modal="true"`, `max-w-md sm:max-w-xl lg:max-w-2xl`, `max-h-[92vh]` scrollable body) over a dimmed blurred backdrop while keeping `StaffDirectory` mounted underneath.
- Extracted [`StaffProfileContactCard.tsx`](../../components/dashboard/StaffProfileContactCard.tsx) (shared between `StaffMemberForm` and `EditStaffModal`) and [`EditStaffModal.tsx`](../../components/dashboard/EditStaffModal.tsx) from `StaffTab.tsx`, rendering `Staff Profile & Contact`, `Employment & Duty Status` (supporting `active`, `on_leave`, `inactive` deactivation, `employment_type`, `base_salary_paise` with `step="1"`, `emergency_contact`, and `notes`), `Portal Login Access`, and `Inventory Management Access` (`PortalLoginAccessCard`), plus `submitting` disabled/spinner/close guards on both Add and Edit modals.
- `SlotActionModal.tsx` enforces integer-only `patientAge` validation and active practitioner membership checks; backend `appointment_service.py` validates active practitioner status on reschedule, and `staff_service.py` guards non-nullable update fields and doctor default speciality.
- `selectedStaff` profile view (`StaffResetCodeCard`) remains accessible from directory row click on `sm+` or via `Show setup code` in the `Login enabled` confirmation modal.
- **Verification**: Updated [`scripts/test_staff_tab_suite.mjs`](../../scripts/test_staff_tab_suite.mjs), [`scripts/test_issue21_staff_filter_empty_slot.mjs`](../../scripts/test_issue21_staff_filter_empty_slot.mjs), [`scripts/test_issue75_staff_phone_validation.mjs`](../../scripts/test_issue75_staff_phone_validation.mjs), and [`backend/tests/test_calendar_and_database_edge_cases.py`](../../backend/tests/test_calendar_and_database_edge_cases.py); verified with `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and `pytest backend/tests`.

---

## 📱 21. Stitch-Aligned Settings 5-Viewport Redesign (Dec 20, 2026)

Updated the clinic Settings workspace across Desktop, Tablet Portrait, Tablet Landscape, Mobile Portrait, and Mobile Landscape to match the Stitch Settings design 1:1:

- **Compact Clinic Identity Card ([`ClinicViewCard.tsx`](../../components/dashboard/settings/ClinicViewCard.tsx))**:
  - Streamlined to the circular clinic avatar (falling back to clinic initials via `getClinicInitials` when no custom logo is uploaded or on load error, with active green dot), clinic name, `mailto:` email, monospace subdomain host, and owner-only `Edit` button.
  - Removed the redundant 3-column contact strip and bio row from the view card.
- **Inline Clinic Profile Edit Card ([`ClinicEditForm.tsx`](../../components/dashboard/settings/ClinicEditForm.tsx))**:
  - Uses the left-accent `Clinic Profile` section header and horizontal `Clinic Image` uploader card (`rounded-2xl bg-slate-50`) featuring a circular initials/logo preview, `Upload Image` trigger (`ALLOWED_IMAGE_MIME_TYPES`, 2 MB cap, unconditional input reset), `PNG, JPG` hint, and `Reset` action.
  - Uses the clean 4-field icon-free grid (`Clinic Name`, `Location`, `Mobile`, `Email`) with `rounded-2xl` inputs and `Cancel` / `Save Profile` actions.
- **Collapsible Subdomain Accordion ([`ClinicSubdomainSection.tsx`](../../components/dashboard/settings/ClinicSubdomainSection.tsx))**:
  - Converted into a collapsible accordion (`acc-card-subdomain`, `acc-btn-subdomain`, `acc-body-subdomain`) matching `WorkingHoursSection`, displaying the left vertical `brand-700` accent bar, `Clinic Address & Subdomain` title, live subdomain host subtitle, and rotating chevron when collapsed, while keeping the SSR body mounted via `hidden={!isExpanded}` and `hidden`/`block` visibility classes.
  - Preserves live availability checking, suggestions, 90-day rename redirect modal, and post-rename staff User ID summary.
- **Mobile Sign Out Action ([`SettingsTab.tsx`](../../components/dashboard/SettingsTab.tsx) & [`app/dashboard/page.tsx`](../../app/dashboard/page.tsx))**:
  - Passed `onLogout` from `DashboardPage` to `SettingsTab`, rendering a mobile-only (`md:hidden`) full-width `Sign Out` button below the accordion stack for Mobile Portrait and Mobile Landscape viewports.
- **Verification**: Updated [`scripts/test_settings_tab.mjs`](../../scripts/test_settings_tab.mjs) (`22/22` passing); verified `npm run test:subdomains`, `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npm run build`.

---

## 📱 22. Stitch-Aligned Clinic Portal (`/portal`) 5-Viewport Redesign & EMR Service Alignment (Dec 23, 2026)

Redesigned the private Owner / Clinic Portal (`/portal` and all 5 Stitch **Clinic Portal** screens in `GoSmart Clinic Project`: `ClinicPortalDesktop`, `ClinicPortalTabletPortrait`, `ClinicPortalTabletLandscape`, `ClinicPortalMobilePortrait`, `ClinicPortalMobileLandscape` + `components/clinic-portal-app.js`) to follow the **Clinic Dashboard Overview** layout, shell, and visual hierarchy 1:1 across Desktop, Tablet Portrait, Tablet Landscape, Mobile Portrait, and Mobile Landscape, and replaced `Video Consultation` with **`EMR Service`** across all Clinic Portal screens.

### A. 5-Viewport App Shell & Collapsible Sidebar ([`PortalHeader.tsx`](../../components/portal/PortalHeader.tsx) & [`PortalSidebar.tsx`](../../components/portal/PortalSidebar.tsx))
- **Full-Height Workspace Shell (`h-screen w-full bg-hospital-surface flex overflow-hidden overscroll-none`)**:
  - Extracted [`PortalSidebar.tsx`](../../components/portal/PortalSidebar.tsx) (`PortalSidebar`, `PortalMobileDrawer`, `ClinicBrandEmblem`, `PORTAL_NAV_ITEMS`) from `PortalHeader.tsx` to mirror `DashboardShell` + `DashboardSidebar` modularity and keep every portal component under ~410 lines.
  - **Desktop & Tablet Landscape (`lg+`)**: Expanded `w-64` left rail with clinic logo/emblem, clinic name + monospace subdomain (`{slug}.{baseDomain}`), `Workspace` collapse toggle (`PanelLeftClose` / `PanelLeftOpen`), `Overview` / `Plan & Services` (with live `{enabled}/{total}` module pill) / pending-only `Clinic Setup` nav items, and footer `Clinic Dashboard` handoff + rose `Sign Out` actions.
  - **Tablet Portrait (`768px–1023px`)**: Auto-collapses to the compact `w-20` icon-rail on mount (`window.innerWidth >= 768 && window.innerWidth < 1024`), matching `DashboardShell`.
  - **Top Frosted Header (`md+`, `h-16`) & Mobile Top Bar (`< md`, fixed `h-14`)**: In-flow frosted desktop header with `BrandLogo`, workspace status `Badge` (`Workspace Active` / `Suspended` / `Setup Pending`), and right-aligned `UserAvatar` owner profile dropdown (`Open clinic dashboard`, `Plan & Services`, `Log out everywhere`); mobile `h-14` bar opens the accessible `role="dialog"` slide-out `PortalMobileDrawer` (`Escape` & backdrop dismissal).
  - **Scroll Isolation**: `<main>` serves as the sole viewport scroll container (`overflow-y-auto overscroll-contain px-3 sm:px-6 lg:px-8 pt-[72px] md:pt-6 pb-8`).

### B. Clinic Dashboard Overview Parity ([`PortalOverviewTab.tsx`](../../components/portal/PortalOverviewTab.tsx) & [`PortalAnalyticsRow.tsx`](../../components/portal/PortalAnalyticsRow.tsx))
- **Compact Workspace Context & Timeframe Bar**: Replaced the legacy full-width green hero banner with a crisp `bg-hospital-card` context bar displaying the clinic emblem, name, status `Badge`, monospace subdomain, location, phone, `Copy Staff URL` button, and `SegmentedTabs` (`Day` / `Week` / `Month`) timeframe filter.
- **Collapsible 4-KPI `Portal Summary`**: Reuses the shared [`SummarySection`](../../components/ui/SummarySection.tsx) (`Appointments Today`, `Last 7 Days`, `Last 30 Days`, `Completion Rate`), rendering a horizontal snap-scroll `MobileCarousel` + indicator dots on `< md`, a 2×2 grid on Tablet Portrait, and a 4-column grid on `lg+`.
- **12-Column Analytics Row ([`PortalAnalyticsRow.tsx`](../../components/portal/PortalAnalyticsRow.tsx))**:
  - Mirrors [`OverviewAnalyticsRow.tsx`](../../components/dashboard/overview/OverviewAnalyticsRow.tsx) with a 3-slide `MobileCarousel` on `< md` and a 12-column grid on `md+`:
    1. **Visit Volume SVG Area Line Chart** (`col-span-6`, dynamically reactive to `Day` / `Week` / `Month` via `buildPortalVolumeSeries`).
    2. **30-Day Visit Mix SVG Donut** (`col-span-3`: `Completed`, `Booked`, `Cancelled`).
    3. **Workspace Health SVG Donut** (`col-span-3`: `Active Modules`, `Slot Utilisation`, `Active Staff`).
  - Styled strictly via CSS custom properties (`var(--brand-600)`, `var(--brand-700)`, `var(--hospital-border)`, `var(--hospital-card)`) and semantic Tailwind `stroke-brand-*` / `stroke-rose-600` classes with **zero raw `#hex` literals**.
- **2-Column Operations & Service Benefits Row**:
  - Left card: **Team & Practitioner Utilisation** (slot utilisation, 30-day visit completion, active doctor roster progress bars, `Open Dashboard` handoff pill, and bottom-anchored `mt-auto` staff login URL + `Copy` control).
  - Right card: **Service Benefits (`{enabled}/{total}`)** with per-module operational impact descriptions, timeframe-reactive status labels, and brand progress bars (`Configure ->` jumps to `Plan & Services`).

### C. `EMR Service` Module Replacement & Account/Setup Polish ([`portalConfig.ts`](../../components/portal/portalConfig.ts), [`PortalAccountTab.tsx`](../../components/portal/PortalAccountTab.tsx) & [`PortalSetupTab.tsx`](../../components/portal/PortalSetupTab.tsx))
- **Replaced `Video Consultation` with `EMR Service` across all screens**:
  - Updated `SERVICE_MODULES` in [`portalConfig.ts`](../../components/portal/portalConfig.ts) (and `modules` in Stitch `components/clinic-portal-app.js` across all 5 Stitch Clinic Portal viewports) from `Video Consultation` to **`EMR Service`** (*"Electronic medical records, clinical notes, and digital prescriptions"* / *"Structured digital case sheets, prescriptions & visit history"*, `ClipboardList` icon in React / `clinical_notes` in Stitch).
  - Preserves the wire API property key `service_video_consultation` on `OwnerServicesFlags` (`GET /api/v1/owner/portal` and `PATCH /api/v1/owner/services`) so toggling `EMR Service` remains 100% compatible with existing backend schemas and PostgreSQL columns.
- **Expandable `Clinic Services & Modules` (`PortalAccountTab.tsx`)**: Replaced the legacy static `Standard Clinic Plan` card with Stitch-matched 2-column expandable module cards (`Active` / `Off` `Badge`, `accent-brand-600` checkbox toggles, and collapsible clinical capability details) above the `Clinic Workspace Status` suspend/reactivate/delete card.
- **Clean Surface `Workspace Preview` & Clinic Setup Redesign ([`PortalSetupTab.tsx`](../../components/portal/PortalSetupTab.tsx), [`PortalSetupPreviewCard.tsx`](../../components/portal/PortalSetupPreviewCard.tsx), [`PortalLogoUploadField.tsx`](../../components/portal/PortalLogoUploadField.tsx))**:
  - Redesigned the Clinic Setup view with a live [`PortalSetupPreviewCard`](../../components/portal/PortalSetupPreviewCard.tsx) showing the clinic emblem/logo, clinic name, location, and live `{slug}.{baseDomain}` URL, plus an extracted [`PortalLogoUploadField`](../../components/portal/PortalLogoUploadField.tsx) for buffered logo selection (`PNG`, `JPG`, `JPEG`, `WebP`, max 2 MB) backed by owner-scoped `POST /api/v1/owner/clinic-logo` (`save_clinic_logo` in [`backend/app/core/uploads.py`](../../backend/app/core/uploads.py)).
  - Added image-load error fallback in `ClinicBrandEmblem` ([`PortalSidebar.tsx`](../../components/portal/PortalSidebar.tsx)) and preserved all `useState` hooks, live slug availability checks, and suggestion chips.

### D. Verification & SSOT Regression Gates
- Registered `components/portal/PortalSidebar.tsx` and `components/portal/PortalAnalyticsRow.tsx` in `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in [`scripts/test_subdomain_config_ssot.mjs`](../../scripts/test_subdomain_config_ssot.mjs) (`14/14` passed).
- Updated [`scripts/test_subdomain_auth_ui.mjs`](../../scripts/test_subdomain_auth_ui.mjs) (`8/8` passed) to verify `PortalSidebar`, `PortalAnalyticsRow`, `SummarySection`, `SegmentedTabs`, `UserAvatar`, `Portal Summary`, SVG analytics charts, `Service Benefits`, and `EMR Service` (asserting zero `Video Consultation`, raw `#hex`, or off-theme palette leaks).
- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and `pytest backend/tests/test_owner_portal_and_suspension.py backend/tests/test_tenant_auth_isolation.py` (`10/10` passed): all passed with zero errors.

---

## 📱 23. Stitch-Aligned Clinic Inventory 5-Viewport Redesign & Shared UI Primitives (Dec 22–23, 2026)

Refactored the Clinic Inventory workspace across Desktop, Tablet Portrait, Tablet Landscape, Mobile Portrait, and Mobile Landscape, wired Inventory sub-navigation into `DashboardSidebar`, and extracted reusable UI primitives into `components/ui/`.

### A. Sidebar Inventory Submenu & Mobile Navigation
- **`DashboardSidebar.tsx`, `DashboardShell.tsx` & `app/dashboard/page.tsx`**:
  - Renamed the sidebar section header to `Menu` and added an expandable `INVENTORY_SUB_ITEMS` group (`Dispatch`, owner-only `Stock Intake`, `History`) synced to `inventorySubTab` state in `app/dashboard/page.tsx` (with staff guard forcing `"intake"` back to `"dispatch"`).
  - Updated the mobile header title in `DashboardShell.tsx` to `"Clinic Inventory"`.
- **[`InventoryMobileFab.tsx`](../../components/dashboard/inventory/InventoryMobileFab.tsx)**:
  - Mobile-only (`md:hidden`) floating action button with dismissable menu (`useDismissable`) to switch between `Dispatch`, owner-only `Stock Intake`, and `History` (hidden while `DispatchDetailsSubview` is open, and lifted from `bottom-5` to `bottom-20` via `offsetBottom` when `DispatchSelectionBar` is visible so it never overlaps the mobile `Checkout` CTA).
- **[`InventoryTab.tsx`](../../components/dashboard/inventory/InventoryTab.tsx)**:
  - Supports controlled (`activeSubTab` / `onSubTabChange`) and uncontrolled tab state while retaining an `sr-only` `SegmentedTabs` bar for keyboard/screen-reader accessibility and existing test contracts.
  - Resets `showDispatchDetails` in a `useEffect` whenever `effectiveTab !== "dispatch"` (so switching sub-tabs from `DashboardSidebar` never leaves a stale checkout screen open upon returning to `Dispatch`) and stores `selectedItems` + `selectedQuantities` in a single atomic `selection` state with pure updaters (StrictMode-safe).

### B. 5-Viewport Dispatch Workspace & In-Screen Checkout
- **Controls & Summary (`InventoryFilterPopover.tsx` & `InventorySummaryBar.tsx`)**:
  - `InventoryFilterPopover.tsx` wraps the shared `SearchFilterPopover` with `Category` and `Status` sections, `Show Inactive` toggle, `Refresh Inventory` action, and visually hidden synced `<select>` controls.
  - `InventorySummaryBar.tsx` wraps the shared collapsible `SummarySection` (`Total Items`, clickable `Low Stock` / `Out of Stock` filters, `Expired Stock`) with `.inv-summary-carousel` and `.inv-summary-grid` rules in `app/globals.css`.
- **Adaptive Table & Mobile Cards (`DispatchItemsTable.tsx`, `DispatchMobileCards.tsx` & `app/globals.css`)**:
  - Desktop/tablet (`md+`, plus mobile landscape via `@media (orientation: landscape) and (max-height: 520px)` `.inv-desktop-table-wrap`): `table-fixed w-full` table with responsive column visibility (`.inv-desktop-only-col` for `Category` at `xl+`, `.inv-tablet-landscape-col` for `Batch & Expiry` at `lg+`, `.inv-tablet-portrait-sub` subtitle below `lg`).
  - Mobile portrait (`< md`, hidden in mobile landscape via `.inv-mobile-cards`): compact card list with `SelectionDot` and `QuantityStepper`.
- **Sticky Cart Bar & Dispatch Details (`DispatchSelectionBar.tsx` & `DispatchDetailsSubview.tsx`)**:
  - `DispatchSelectionBar.tsx` shows a sticky shopping-cart footer with live total unit badge, `Clear`, and `Checkout` (mobile) / `Confirm` (`sm+`) triggers.
  - [`DispatchDetailsSubview.tsx`](../../components/dashboard/inventory/DispatchDetailsSubview.tsx) provides an in-screen checkout view with FEFO batch preview, editable `QuantityStepper` rows, remove controls, patient/prescribing doctor fields, payment mode selector (`Cash`, `UPI`, `Card`, `Insurance` using `radiogroup`/`radio` ARIA), `Idempotency-Key` submission, and `submitLockRef` double-submit guard.

### C. Stock Intake & History Refactors
- **[`StockIntakeTab.tsx`](../../components/dashboard/inventory/StockIntakeTab.tsx) & [`StockIntakeItemSearch.tsx`](../../components/dashboard/inventory/StockIntakeItemSearch.tsx)**:
  - Extracted the searchable item combobox (`useDismissable` outside-click / Escape dismissal) and `"Other (Fill Item Name)"` registration trigger into `StockIntakeItemSearch.tsx`, with `#intake-display-name` unconditionally `readOnly` (clicking opens `AddItemModal` when the catalog is empty).
  - Required `*` indicators appear strictly on validated required fields (`Item name`, `Quantity received`, `Received date`, and conditional `Expiry date` for expiry-controlled items); optional fields (`Purchase price / unit`, `Supplier`, `Invoice number`, `Purchase date`, `Batch number`) omit `*`.
  - Intentionally retired the legacy inline `Write-Off Expired / Damaged` card from `StockIntakeTab` to match the 5-viewport Stitch Stock Intake design; batch write-offs and stock adjustments remain available through `InventoryItemDrawer` → `Batches` → `StockAdjustmentModal`.
- **[`InventoryHistoryTab.tsx`](../../components/dashboard/inventory/InventoryHistoryTab.tsx)**:
  - Adopted `SearchFilterPopover`, `EmptyState`, and `PaginationBar` (`HISTORY_PAGE_SIZE = 25`), preserving `linear` and `grouped` views, direction filters, and reversal controls, and formatting ISO timestamps via local `Date` calendar components (`toShortDate` anchoring `/^\d{4}-\d{2}-\d{2}$/` for date-only strings).

### D. Extracted Shared UI Primitives & Hook
- Added barrel export [`components/ui/index.ts`](../../components/ui/index.ts) and extracted reusable SSOT-compliant primitives:
  - [`EmptyState.tsx`](../../components/ui/EmptyState.tsx) (`card`, `dashed`, `inline` variants)
  - [`PaginationBar.tsx`](../../components/ui/PaginationBar.tsx) (ellipsized page tokens + optional page-size select; `InventoryPaginationBar.tsx` re-exports as a compatibility shim)
  - [`QuantityStepper.tsx`](../../components/ui/QuantityStepper.tsx) (`outlined` / `solid` variants, optional editable numeric input, `+ Add` pill when `value <= 0`)
  - [`SearchFilterPopover.tsx`](../../components/ui/SearchFilterPopover.tsx) (multi-section `role="menu"` popover with `role="menuitemradio"` + `aria-checked` option buttons, `footer`, and `hiddenExtras` slots)
  - [`SegmentedTabs.tsx`](../../components/ui/SegmentedTabs.tsx) (accessible pill tab switcher with optional `fullWidthOnMobile`)
  - [`SelectionDot.tsx`](../../components/ui/SelectionDot.tsx) (`aria-pressed` circular multi-select button)
  - [`SummarySection.tsx`](../../components/ui/SummarySection.tsx) (collapsible KPI strip backed by `MobileCarousel` on mobile and responsive grid on `md+`)
  - [`hooks/useDismissable.ts`](../../hooks/useDismissable.ts) (shared outside-pointer / `Escape` dismissal hook)
- Registered all 7 new `components/ui/*` primitives and 6 new `components/dashboard/inventory/*` modules in both `SUBDOMAIN_BRAND_SCOPED_FILES` and `SUBDOMAIN_PALETTE_STRICT_FILES` in [`scripts/test_subdomain_config_ssot.mjs`](../../scripts/test_subdomain_config_ssot.mjs).

### E. Verification
- `npm run test:inventory`: `Phase 3 Scorecard: 7/7 checks passed`, `Phase 4 Scorecard: 49/49 checks passed`.
- `npm run test:subdomains`: `14/14`, `22/22`, `8/8`, and `8/8` checks passed.
- `npx tsc --noEmit`, `npm run lint`, `npm test`, and `npm run build`: all passed with zero errors.

---

## 📱 24. Owner Portal Mobile Alignment & Reusable `FilterDropdown` (Issue #174, Dec 28, 2026)

Optimized the Owner Portal Overview mobile layout (`< sm`, 320px–639px) and introduced a reusable accessible filter dropdown primitive:
- **[`FilterDropdown.tsx`](../../components/ui/FilterDropdown.tsx) (exported from [`components/ui/index.ts`](../../components/ui/index.ts))**: Reusable `aria-haspopup="listbox"` + `role="listbox"` selector backed by [`useDismissable.ts`](../../hooks/useDismissable.ts), supporting optional `prefixLabel`, leading `icon`, item counts, and `brand-*` / `hospital-*` SSOT tokens.
- **[`PortalOverviewTab.tsx`](../../components/portal/PortalOverviewTab.tsx)**:
  - Switched the top workspace card to `flex-col sm:flex-row` with `items-start sm:items-center` on the clinic identity block and `min-w-0` + `truncate` (`title={workspaceDomain}`) on domain/location metadata so long subdomains never distort vertical alignment on 360px screens.
  - Added a subtle mobile separator (`pt-2.5 border-t border-hospital-border/60 sm:pt-0 sm:border-t-0`) and paired a full-width `FilterDropdown` (`flex-1 min-w-0 sm:hidden`, `prefixLabel="Period"`) with `CopyButton` (`h-10 w-10 sm:h-9 sm:w-9`) on mobile while preserving `SegmentedTabs` (`hidden sm:inline-flex`) on `sm+` viewports.
  - Hardened `Service Benefits` module rows (`items-center`) and badges (`shrink-0 whitespace-nowrap`) against wrapping on narrow screens.
- **[`SummarySection.tsx`](../../components/ui/SummarySection.tsx)**: Updated `compactMobile` KPI cards to use `items-start`, `leading-tight line-clamp-2 tracking-normal`, and `items-stretch` on the carousel track so `"Appointments Today"` renders cleanly without mid-word clipping.
- **Verification**: Registered `FilterDropdown.tsx` in [`scripts/test_subdomain_config_ssot.mjs`](../../scripts/test_subdomain_config_ssot.mjs), added `FilterDropdown` SSR/selection assertions in [`scripts/test_subdomain_auth_ui.mjs`](../../scripts/test_subdomain_auth_ui.mjs), and verified `npm run test:subdomains`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build`.

---

## 📱 25. Owner Portal Plan & Services Mobile Overflow & Alignment Fix (Issue #175, Dec 28, 2026)

Resolved mobile horizontal overflow, left-edge clipping, and tight text/button alignment in the Owner Portal (`Plan & Services` tab and shell):
- **[`PortalAccountTab.tsx`](../../components/portal/PortalAccountTab.tsx)**: Constrained the service cards grid to `grid-cols-1 sm:grid-cols-2`, added `min-w-0 overflow-hidden` on cards and module items, changed mobile benefit text from `truncate` to `leading-snug line-clamp-2 sm:line-clamp-1`, enforced `shrink-0 whitespace-nowrap` on status badges and `break-all` on long workspace subdomains/slugs, aligned mobile card icons/chevrons/checkboxes (`items-start sm:items-center`), and made workspace status CTAs `w-full sm:w-auto justify-center`.
- **[`PortalHeader.tsx`](../../components/portal/PortalHeader.tsx) & Sibling Views**: Added `overflow-x-hidden` on `<main>` in `PortalHeader.tsx`, `min-w-0` / `grid-cols-1` containment in `OwnerPortal.tsx`, `PortalOverviewTab.tsx`, `PortalSetupTab.tsx`, `PortalSetupPreviewCard.tsx`, and `break-words` + `min-w-0 flex-1` in [`StatusBanner.tsx`](../../components/ui/StatusBanner.tsx).
- **Root-Cause Doc & Tests**: Documented in [`docs/bugs/PORTAL_MOBILE_SERVICES_OVERFLOW.md`](../bugs/PORTAL_MOBILE_SERVICES_OVERFLOW.md) and covered by mobile containment assertions in [`scripts/test_subdomain_auth_ui.mjs`](../../scripts/test_subdomain_auth_ui.mjs).

---

## 📱 26. Icon-Only Mobile Inventory Menu (`InventoryMobileFab`, Issue #179, Dec 30, 2026)

Updated the mobile (`< md`) floating Inventory section switcher to display an icon-only menu instead of text labels and descriptions:
- **[`InventoryMobileFab.tsx`](../../components/dashboard/inventory/InventoryMobileFab.tsx)**:
  - Replaced the `w-56` label + description popover with a compact vertical icon-only pill (`w-12`, `rounded-full`, `p-1`, `gap-1.5`) aligned flush above the `w-12 h-12` FAB trigger (`bottom-14 right-0`), preserving `bottom-20` vs `bottom-5` `offsetBottom` clearance above `DispatchSelectionBar`.
  - Rendered each visible section (`Dispatch`, owner-only `Stock Intake`, `History`) as a `w-10 h-10 rounded-full` `role="menuitem"` button with `w-5 h-5` Lucide icons, `aria-label`, `title`, `aria-current="page"` on the active section, and `focus-visible:ring-2 focus-visible:ring-brand-500`.
- **Verification**: Extended [`scripts/test_inventory_phase4.mjs`](../../scripts/test_inventory_phase4.mjs) to assert icon-only rendering (no visible label or description text), `aria-label` / `role="menuitem"` accessibility, owner vs. non-owner `showIntake` filtering, and menu dismissal upon selection; verified via `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build`.
