/**
 * =========================================================================
 * 🎨 MASTER HOSPITAL COLOR CONFIGURATION (Single Source of Truth)
 * =========================================================================
 * Theme: Option 2 - Clinical Emerald & Vitality Mint (Fresh Healing Theme)
 * =========================================================================
 */

export const HOSPITAL_THEME_COLORS = {
  // -----------------------------------------------------------------------
  // 1. BRAND SCALE: Deep Clinical Teal (Unified Guide Palette)
  // -----------------------------------------------------------------------
  brand: {
    50: "#E0F1EF",  // Soft clinical teal tint / active nav & badge background
    100: "#CDEBE8", // Mint-teal avatar & highlight background
    200: "#BFE0DB", // Subtle teal pill & badge border
    300: "#8FD0C7", // Active indicator glow & soft accent
    400: "#4BB2A5", // Mid clinical teal accent
    500: "#14877D", // Secondary clinical teal
    600: "#0F6E66", // ★ PRIMARY BRAND COLOR (Buttons, Active Tabs, Key Links)
    700: "#0C5B54", // Accessible high-contrast text & button hover state
    800: "#0A4D47", // Deep clinical teal / dark active surface
    900: "#073834", // Dark clinical header / banner element
    950: "#042421", // Deepest clinical teal boundary
  },

  // -----------------------------------------------------------------------
  // 2. HOSPITAL STRUCTURAL & SURFACE TOKENS
  // -----------------------------------------------------------------------
  hospital: {
    navy: "#0A4D47",        // Deep Clinical Teal (Authority text)
    navyDark: "#042421",    // Midnight clinical dark for headers
    cyan: "#14877D",        // Diagnostic Teal
    surfaceBg: "#F6F8F9",   // Clean clinic background
    cardBg: "#ffffff",      // Pure White card background
    border: "#D5DCE1",      // Subtle card & table divider border
    borderDark: "#BFC9D1",  // Stronger input border
    textMain: "#17212B",    // Primary clinical ink (WCAG AAA)
    textMuted: "#53616C",   // Clinical slate secondary text / timestamps
    textSubtle: "#53616C",  // Tertiary metadata / helper captions
  },

  // -----------------------------------------------------------------------
  // 3. CLINICAL TRIAGE & STATUS TOKENS
  // -----------------------------------------------------------------------
  status: {
    confirmed: {
      bg: "#E0F1EF",
      text: "#0A4D47",
      border: "#BFE0DB",
      solid: "#0F6E66",
    },
    reschedule: {
      bg: "#fffbeb",        // Soft amber-50
      text: "#92400e",      // High contrast amber-800
      border: "#fde68a",    // Amber-200
      solid: "#d97706",     // Triage Amber (Pending / Reschedule required)
    },
    emergency: {
      bg: "#fff1f2",        // Soft rose-50
      text: "#9f1239",      // High contrast rose-800
      border: "#fecdd3",    // Rose-200
      solid: "#e11d48",     // Surgical Crimson (Emergency / Cancelled)
    },
    teleconsult: {
      bg: "#E0F1EF",
      text: "#0C5B54",
      border: "#BFE0DB",
      solid: "#0F6E66",
    },
  },

  // -----------------------------------------------------------------------
  // 4. BRAND GRADIENTS (Logo, Hero & Stethoscope Icons)
  // -----------------------------------------------------------------------
  gradients: {
    brandFrom: "#0F6E66",
    brandTo: "#0A4D47",
    stethoscopeFrom: "#14877D",
    stethoscopeTo: "#0C5B54",
    heroGlowFrom: "rgba(15, 110, 102, 0.15)",
    heroGlowTo: "rgba(10, 77, 71, 0.08)",
  },
} as const;

export type HospitalThemeColors = typeof HOSPITAL_THEME_COLORS;
