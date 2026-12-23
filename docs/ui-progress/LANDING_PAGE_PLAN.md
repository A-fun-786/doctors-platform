# GoSmart Clinic Landing Page — Architecture & Implementation Plan

> **Objective:** Mobile-first SaaS landing page architecture with 4 core navigation sections, interactive desktop/tablet & mobile product screen gallery (`MobileCarousel`), dynamic multi-tenant white-label branding, streamlined "Signup / Login" authentication flow, WCAG 2.1 AA accessibility, and full responsive layout.

---

## 1. Project Branding & Theme Integration

- **Brand Centralization:** Strictly driven by `@/config/brand.config.ts` (`BRAND_CONFIG.name`, `BRAND_CONFIG.slug`, `BRAND_CONFIG.domain`, `BRAND_CONFIG.description`, `BRAND_CONFIG.contact.supportEmail`, `BRAND_CONFIG.copyright()`), supporting runtime white-labeling via `NEXT_PUBLIC_BRAND_NAME` with `"GoSmart Clinic"` default fallback.
- **Dynamic Usage:** All headers, hero gallery URLs (`carewell.${BRAND_CONFIG.domain}`, `app.${BRAND_CONFIG.domain}/*`), testimonials, and footer notices reference `BRAND_CONFIG` dynamically without hardcoded brand literals.
- **Theme & Colors:** Defined in `@/config/theme.config.ts` (`HOSPITAL_THEME_COLORS`) and consumed via semantic Tailwind tokens:
  - Primary Brand: Clinical Emerald (`brand-700` / `#047857`, hover `brand-800` / `#065f46`, accents `brand-100`, `brand-400`, `brand-600`)
  - Background & Surfaces: Clean Clinic Surface (`bg-hospital-surface` / `#f8fafc`), Sterile White Cards (`bg-hospital-card` / `#ffffff`), Borders (`border-hospital-border` / `#e2e8f0`)
  - Text & Dark Contrast: Primary (`text-hospital-textMain` / `#0f172a`), Muted (`text-hospital-textMuted` / `#475569`), Subtle (`text-hospital-textSubtle` / `#64748b`), and dark slate bands (`bg-slate-900` / `bg-slate-800`) for the stats row and footer.
- **Global Utilities (`app/globals.css`):**
  - `.no-scrollbar` hides horizontal scrollbars on the hero screenshot gallery and mobile carousel tracks.
  - `@keyframes stat-lr` / `.animate-stat-lr` powers the subtle desktop horizontal float on the Testimonials 4-stat summary row (pauses on hover).
  - `@keyframes stat-row-lr` / `.animate-stat-row` powers the mobile horizontal marquee float on the Testimonials 4-stat summary row (`md:hidden`, pauses on hover, disabled under `prefers-reduced-motion: reduce`).
- **Visual Design:** High-contrast, clean healthcare presentation with zero color-only status communication.

---

## 2. Navbar Structure (`components/landing/Navbar.tsx`)

### Desktop Navigation (`lg:flex`)
- **Container:** Sticky `bg-hospital-card` header (`h-14 lg:h-16`) with `border-b border-hospital-border`.
- **Left:** `BrandLogo` with responsive sizing (`text-base lg:text-lg`).
- **Center Navigation (`aria-label="Primary"`, Smooth Scrolling Links):**
  1. **Features** (`/#features`)
  2. **How It Works** (`/#how-it-works`)
  3. **Testimonials** (`/#testimonials`)
  4. **FAQ** (`/#faq`)
  - *All links invoke `e.preventDefault()`, scroll smoothly via `scrollIntoView({ behavior: "smooth" })`, and synchronize browser history without jump cuts.*
- **Right Action Button:**
  - Standardized **Signup / Login** button navigating to `/login` with primary brand pill styling (`bg-brand-700 hover:bg-brand-800`).

### Mobile Navigation (`< lg`)
- **Mobile Header:**
  - **Left:** `BrandLogo` (`size="sm"`).
  - **Right:** Compact **Signup / Login** pill button alongside an accessible hamburger toggle button (`aria-label="Toggle navigation menu"`, `aria-expanded={mobileMenuOpen}`).
- **Collapsible Mobile Menu (`<nav aria-label="Mobile navigation">`):**
  - Renders inline below the header bar (`border-t border-hospital-border bg-hospital-card`) when toggled open.
  - Closes automatically on link selection, `Escape` key press, or toggle click.

---

## 3. Core Page Sections (`app/page.tsx`)

`app/page.tsx` wraps `<ApexOwnerAutoRedirect />` and the 7 active landing sections inside `<main id="top" className="min-h-screen flex flex-col bg-hospital-surface">`. Static copy, navigation links, gallery slides, and testimonials live in `components/landing/landingConfig.ts`, and reusable mobile horizontal carousels are powered by `components/ui/MobileCarousel.tsx` (positioned scroll-snap track with synchronized `role="group"` dot indicators that auto-hide when content fits without overflow, plus configurable `snapAlign?: "center" | "start"`).

1. **Navbar (`Navbar.tsx`, client):** Sticky navigation bar with desktop inline links and collapsible mobile menu driven by `LANDING_SECTION_LINKS`.
2. **Hero (`Hero.tsx`, client):**
   - **Visible Page Heading:** Renders a responsive `<h1>` headline above the gallery across both mobile and desktop viewports for clear visual hierarchy, SEO, and screen-reader accessibility.
   - **Desktop & Tablet (`hidden md:block`):** Interactive horizontal scroll-snap product gallery (`GALLERY_SLIDES`) showcasing 4 clinic screens (`01 Portal`, `02 Schedules`, `03 Billing`, `04 Reports`) rendered via `next/image` from `public/images/landing/` (`portal-preview.jpg`, `schedules-preview.jpg`, `billing-preview.jpg`, `reports-preview.jpg`), complete with browser chrome, previous/next chevron buttons, centered `role="group"` slide indicator dots, and centered **Get Started** (`/register`) + **Explore Features** (`#features`) CTAs.
   - **Mobile (`md:hidden`):** Renders the same 4-screen `GALLERY_SLIDES` inside `<MobileCarousel>` with browser chrome, `next/image` previews, captions, and dot indicators, followed by a 2-column **Get Started** (`/register`) + **Explore Features** (`#features`) CTA grid.
3. **Features (`Features.tsx`, `#features`):** 5 core operational modules (Billing & Accounts, Appointments & Live Queue, Doctor and Staff Management, Medicine Inventory Management, Prescriptions & Lab Reports).
   - **Mobile (`md:hidden`):** `<MobileCarousel>` horizontal snap-card track with dot indicators.
   - **Tablet & Desktop (`hidden md:grid`):** Asymmetric 2 + 3 bento grid (`lg:grid-cols-12`: two `lg:col-span-6` highlight cards with feature chips + three `lg:col-span-4` cards) with deterministic React keys (`key={feature.title}`).
4. **How It Works (`HowItWorks.tsx`, `#how-it-works`):** 3-step clinic onboarding flow (`STEP 01` Create Your Clinic Account, `STEP 02` Add Doctors & Timings, `STEP 03` Start Welcoming Patients) using dynamic `{BRAND_CONFIG.name}` and deterministic keys (`key={item.step}`).
   - **Mobile (`md:hidden`):** `<MobileCarousel>` step cards with dot indicators.
   - **Tablet & Desktop (`hidden md:grid`):** 3-column grid (`md:grid-cols-3`).
5. **Testimonials (`Testimonials.tsx`, `#testimonials`):**
   - **4-Stat Summary Row:** Dark slate cards (`bg-slate-900`) displaying `250+` Clinics Onboarded, `180K+` Appointments Booked, `99.9%` System Uptime, and `4.9 / 5` Doctor Satisfaction — rendered as an `.animate-stat-row` horizontal strip on mobile (`md:hidden`) and a 2x2 / 4-column `.animate-stat-lr` grid on tablet/desktop (`hidden md:block`).
   - **Doctor Testimonials:** 3 verified clinic director cards with 5-star ratings, metric badges, and dynamic `{BRAND_CONFIG.name}` quotes — rendered via `<MobileCarousel>` on mobile (`md:hidden`) and a 3-column grid (`hidden md:grid md:grid-cols-2 lg:grid-cols-3`) on tablet/desktop.
6. **FAQ Accordion (`FAQ.tsx`, `#faq`, client):** 5 accessible questions and answers with tightened mobile padding (`py-10 md:py-16`), semantic `<button type="button" aria-expanded={isOpen} aria-controls="faq-answer-*">` headers, and `role="region"` panels.
7. **Footer (`Footer.tsx`):** Dark clinical footer (`bg-slate-900`) with decorative brand waves and ECG heartbeat SVG, Brand & description column (`md:col-span-5`), unified 2-column Quick Links & Clinic Portals grid (`md:col-span-7 grid-cols-2`), and bottom copyright bar (`bg-slate-800`) linking to `/terms`, `/privacy`, and `mailto:${supportEmail}` (`Contact`).

---

## 4. Verification & Quality Assurance

- [x] Zero hardcoded brand literals across landing components; full `BRAND_CONFIG` dynamic binding and semantic `hospital-*` / `brand-*` palette tokens.
- [x] Reusable `MobileCarousel.tsx` powers horizontal snap-scroll galleries with synchronized dot indicators across Hero, Features, How It Works, and Testimonials on mobile viewports.
- [x] Plan documentation maintained in `docs/ui-progress/LANDING_PAGE_PLAN.md` with zero root drift.
- [x] Clean deterministic keys used in `Hero`, `Features`, `HowItWorks`, `Testimonials`, and `FAQ`.
- [x] Single semantic `<button>` accordion with full ARIA attributes (`aria-expanded`, `aria-controls`, `aria-labelledby`, `role="region"`) in `FAQ.tsx`, and `role="region"` / `role="group"` controls in `Hero.tsx` and `MobileCarousel.tsx`.
- [x] Competing smooth-scroll behavior eliminated in `Navbar.tsx` via `e.preventDefault()`.
- [x] Dead footer anchors removed; all links resolve to valid sections (`/#top`, `/#features`, `/#how-it-works`, `/#testimonials`, `/#faq`) or routes (`/register`, `/login`, `/terms`, `/privacy`, `mailto:`).
- [x] `scripts/test_subdomain_config_ssot.mjs` covers `ApexOwnerAutoRedirect.tsx` and `Footer.tsx`.
- [x] TypeScript type checking (`tsc --noEmit`), ESLint linting, and automated test suite.
