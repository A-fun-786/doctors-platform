# GoSmart Clinic Landing Page — Architecture & Implementation Plan

> **Objective:** SaaS landing page architecture with 4 core navigation sections, interactive desktop/tablet product screen gallery, dynamic multi-tenant white-label branding, streamlined "Signup / Login" authentication flow, WCAG 2.1 AA accessibility, and full responsive layout.

---

## 1. Project Branding & Theme Integration

- **Brand Centralization:** Strictly driven by `@/config/brand.config.ts` (`BRAND_CONFIG.name`, `BRAND_CONFIG.slug`, `BRAND_CONFIG.domain`, `BRAND_CONFIG.description`, `BRAND_CONFIG.contact.supportEmail`, `BRAND_CONFIG.copyright()`), supporting runtime white-labeling via `NEXT_PUBLIC_BRAND_NAME` with `"GoSmart Clinic"` default fallback.
- **Dynamic Usage:** All headers, hero gallery URLs (`carewell.${BRAND_CONFIG.domain}`, `app.${BRAND_CONFIG.domain}/*`), mobile preview mockup domains (`carewellpolyclinic.${BRAND_CONFIG.domain}`), testimonials, and footer notices reference `BRAND_CONFIG` dynamically without hardcoded brand literals.
- **Theme & Colors:** Defined in `@/config/theme.config.ts` (`HOSPITAL_THEME_COLORS`) and consumed via semantic Tailwind tokens:
  - Primary Brand: Clinical Emerald (`brand-700` / `#047857`, hover `brand-800` / `#065f46`, accents `brand-100`, `brand-400`, `brand-600`)
  - Background & Surfaces: Clean Clinic Surface (`bg-hospital-surface` / `#f8fafc`), Sterile White Cards (`bg-hospital-card` / `#ffffff`), Borders (`border-hospital-border` / `#e2e8f0`)
  - Text & Dark Contrast: Primary (`text-hospital-textMain` / `#0f172a`), Muted (`text-hospital-textMuted` / `#475569`), Subtle (`text-hospital-textSubtle` / `#64748b`), and dark slate bands (`bg-slate-900` / `bg-slate-800`) for the stats row and footer.
- **Global Utilities (`app/globals.css`):**
  - `.no-scrollbar` hides horizontal scrollbars on the hero screenshot gallery track.
  - `@keyframes stat-float-lr` / `.animate-stat-lr` powers the subtle desktop horizontal float on the Testimonials 4-stat summary row (pauses on hover).
- **Visual Design:** High-contrast, clean healthcare presentation with zero color-only status communication.

---

## 2. Navbar Structure (`components/landing/Navbar.tsx`)

### Desktop Navigation
- **Container:** Sticky `bg-hospital-card` header (`h-16`) with `border-b border-hospital-border`.
- **Left:** `BrandLogo` with responsive sizing.
- **Center Navigation (`aria-label="Primary"`, Smooth Scrolling Links):**
  1. **Features** (`/#features`)
  2. **How It Works** (`/#how-it-works`)
  3. **Testimonials** (`/#testimonials`)
  4. **FAQ** (`/#faq`)
  - *All links invoke `e.preventDefault()`, scroll smoothly via `scrollIntoView({ behavior: "smooth" })`, and synchronize browser history without jump cuts.*
- **Right Action Button:**
  - Standardized **Signup / Login** button navigating to `/login` with primary brand pill styling (`bg-brand-700 hover:bg-brand-800`).

### Mobile Navigation (Header & Slide-in Drawer)
- **Mobile Header (< lg):**
  - **Left:** Accessible hamburger toggle button (`aria-label="Open navigation menu"`), followed by `BrandLogo`.
  - **Right:** Symmetrical **Signup / Login** button for 1-tap direct access.
- **Drawer Panel:**
  - Slides in from left (`animate-in slide-in-from-left duration-300`).
  - Contains navigation links and a full-width **Signup / Login** CTA button at the bottom.
  - Automatically closes on link selection, backdrop tap, or `Escape` key press.
  - Locks body scroll while open.

---

## 3. Core Page Sections (`app/page.tsx`)

`app/page.tsx` wraps `<ApexOwnerAutoRedirect />` and the 7 active landing sections inside `<main id="top" className="min-h-screen flex flex-col bg-hospital-surface">`. The legacy standalone `PreviewSection.tsx` and `CTA.tsx` components were removed; live product previews are now integrated directly into `Hero.tsx`.

1. **Navbar (`Navbar.tsx`, client):** Sticky navigation bar and accessible mobile drawer.
2. **Hero (`Hero.tsx`, client):**
   - **Desktop & Tablet (`hidden md:block`):** Visible headline and value proposition above an interactive horizontal scroll-snap product gallery (`GALLERY_SLIDES`) showcasing 4 clinic screens (`01 Portal`, `02 Schedules`, `03 Billing`, `04 Reports`) rendered via `next/image` from `public/images/landing/` (`portal-preview.jpg`, `schedules-preview.jpg`, `billing-preview.jpg`, `reports-preview.jpg`), complete with browser chrome, previous/next chevron buttons (`md:`), centered `role="group"` slide indicator dots, and centered **Get Started** (`/register`) + **Explore Features** (`#features`) CTAs.
   - **Mobile (`md:hidden`):** Preserved mobile hero with headline, value proposition, CTAs, and CSS clinic website browser mockup (`carewellpolyclinic.${BRAND_CONFIG.domain}`).
3. **Features (`Features.tsx`, `#features`):** 5 core operational modules (Billing & Accounts, Appointments & Live Queue, Doctor and Staff Management, Medicine Inventory Management, Prescriptions & Lab Reports) in an asymmetric 2 + 3 desktop bento grid (`lg:grid-cols-12`: two `lg:col-span-6` highlight cards with feature chips + three `lg:col-span-4` cards) with deterministic React keys (`key={feature.title}`).
4. **How It Works (`HowItWorks.tsx`, `#how-it-works`):** 3-step clinic onboarding flow (`STEP 01` Create Your Clinic Account, `STEP 02` Add Doctors & Timings, `STEP 03` Start Welcoming Patients) using dynamic `{BRAND_CONFIG.name}` and deterministic keys (`key={item.step}`).
5. **Testimonials (`Testimonials.tsx`, `#testimonials`):** Dark 4-stat summary row (`bg-slate-900`, `lg:animate-stat-lr` horizontal float animation: `250+` Clinics Onboarded, `180K+` Appointments Booked, `99.9%` System Uptime, `4.9 / 5` Doctor Satisfaction) followed by 3 verified clinic director testimonial cards with 5-star ratings, metric badges, dynamic `{BRAND_CONFIG.name}` quotes, and deterministic keys (`key={item.name}`).
6. **FAQ Accordion (`FAQ.tsx`, `#faq`, client):** 5 accessible questions and answers with semantic `<button type="button" aria-expanded={isOpen} aria-controls="faq-answer-*">` headers and `role="region"` panels.
7. **Footer (`Footer.tsx`):** Dark clinical footer (`bg-slate-900`) with decorative brand waves and ECG heartbeat SVG, 3-column grid (Brand & description, Quick Links including `Home` `/#top`, Clinic Portals `/register` & `/login`), and bottom copyright bar (`bg-slate-800`) linking to `/terms`, `/privacy`, and `mailto:${supportEmail}` (`Contact`).

---

## 4. Verification & Quality Assurance

- [x] Zero hardcoded brand literals across landing components; full `BRAND_CONFIG` dynamic binding and semantic `hospital-*` / `brand-*` palette tokens.
- [x] Standalone `PreviewSection.tsx` and `CTA.tsx` removed; 4-screen product gallery integrated into `Hero.tsx` with assets in `public/images/landing/`, and `ApexOwnerAutoRedirect.tsx` preserved in `app/page.tsx`.
- [x] Plan documentation maintained in `docs/ui-progress/LANDING_PAGE_PLAN.md` with zero root drift.
- [x] Clean deterministic keys used in `Hero`, `Features`, `HowItWorks`, `Testimonials`, and `FAQ`.
- [x] Single semantic `<button>` accordion with full ARIA attributes (`aria-expanded`, `aria-controls`, `aria-labelledby`, `role="region"`) in `FAQ.tsx`, and `role="region"` / `role="group"` controls in `Hero.tsx`.
- [x] Competing smooth-scroll behavior eliminated in `Navbar.tsx` via `e.preventDefault()`.
- [x] Dead footer anchors removed; all links resolve to valid sections (`/#top`, `/#features`, `/#how-it-works`, `/#testimonials`, `/#faq`) or routes (`/register`, `/login`, `/terms`, `/privacy`, `mailto:`).
- [x] `scripts/test_subdomain_config_ssot.mjs` covers `ApexOwnerAutoRedirect.tsx` and `Footer.tsx`.
- [x] TypeScript type checking (`tsc --noEmit`), ESLint linting, and automated test suite 100% passed.
