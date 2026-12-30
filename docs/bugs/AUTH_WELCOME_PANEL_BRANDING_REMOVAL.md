# Remove Clinic Branding from Login and Registration Welcome Panel (Issue #168)

**Date:** December 23, 2026  
**Area:** Authentication UI (`AuthSplitShell` / `/login` / `/register`)  
**Status:** Resolved

## Symptoms

On the apex login (`/login`) and registration (`/register`) pages, the curved dark-brand welcome panel (`<aside>`) rendered `<BrandLogo size="sm" variant="dark" href="/" />` directly above the welcome heading (`Hello, Welcome!` / `Welcome Back!`), duplicating the clinic/platform logo and name that already appear in the desktop top bar.

## Root Cause

`AuthSplitShell` (`components/auth/AuthSplitShell.tsx`) rendered `BrandLogo` in both the `<header>` top bar and inside the `<aside>` welcome section. Because `EmailAuthForm` wraps both `/login` and `/register` in `AuthSplitShell`, both pages displayed the logo and name inside the welcome panel.

## Resolution

1. **Removed Welcome Panel `BrandLogo` (`components/auth/AuthSplitShell.tsx`)**
   - Removed the `<BrandLogo size="sm" variant="dark" href="/" />` wrapper from the `<aside>` welcome panel while preserving `BrandLogo` in the desktop `<header>` top bar and keeping the welcome heading, subtext, and switch CTA unchanged.

## Files Changed

- `components/auth/AuthSplitShell.tsx`
- `docs/bugs/AUTH_WELCOME_PANEL_BRANDING_REMOVAL.md`
- `docs/ui-progress/theme_ui_progress.md`
- `docs/README.md`

## Verification

- `npx tsc --noEmit` — passed
- `npm run lint` — passed (0 warnings/errors)
- `npm test` — passed
- `npm run build` — passed
