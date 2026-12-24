#!/usr/bin/env node

/**
 * GoSmartClinic Platform - Settings Tab, ClinicViewCard, ClinicEditForm & RBAC Verification Suite
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");

const stats = { total: 0, passed: 0, failed: 0, suites: 0 };

function describe(name, fn) {
  stats.suites++;
  console.log(`\n============================================================`);
  console.log(`🧪 SUITE [${stats.suites}]: ${name}`);
  console.log(`============================================================`);
  fn();
}

function test(name, fn) {
  stats.total++;
  try {
    fn();
    stats.passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    stats.failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     ${err.message}`);
  }
}

const readRel = (relPath) =>
  fs.readFileSync(path.join(projectRoot, relPath), "utf-8");

const dashboardShellSrc = readRel("components/dashboard/DashboardShell.tsx");
const dashboardPageSrc = readRel("app/dashboard/page.tsx");
const settingsTabSrc = readRel("components/dashboard/SettingsTab.tsx");
const clinicViewCardSrc = readRel("components/dashboard/settings/ClinicViewCard.tsx");
const clinicEditFormSrc = readRel("components/dashboard/settings/ClinicEditForm.tsx");
const imageUploaderSrc = readRel("components/ui/ImageUploader.tsx");
const calendarTabSrc = readRel("components/dashboard/CalendarTab.tsx");
const workingHoursFormSrc = readRel("components/dashboard/settings/WorkingHoursForm.tsx");
const workingHoursSectionSrc = readRel("components/dashboard/settings/WorkingHoursSection.tsx");
const emrPreferencesSectionSrc = readRel("components/dashboard/settings/EmrPreferencesSection.tsx");

describe("Settings Tab Admin-Only Visibility & Staff Privacy Guards", () => {
  test("DashboardShell gates Settings nav item behind !isStaff", () => {
    assert.match(
      dashboardShellSrc,
      /if\s*\(\s*!isStaff\s*\)\s*\{\s*desktopNavItems\.push\(\{\s*id:\s*"settings"/,
      "Settings nav item must be gated behind !isStaff"
    );
  });

  test("DashboardPage skips getDoctorProfile() for staff users", () => {
    assert.match(
      dashboardPageSrc,
      /if\s*\(\s*meData\.user_type\s*!==\s*"staff"\s*\)\s*\{\s*getDoctorProfile\(\)/,
      "DashboardPage must only call getDoctorProfile() for clinic owners"
    );
  });

  test("DashboardPage blocks staff navigation and rendering for SettingsTab", () => {
    assert.match(
      dashboardPageSrc,
      /newTab\s*===\s*"settings"\s*&&\s*doctor\?\.user_type\s*===\s*"staff"/,
      "handleTabChange must ignore settings navigation for staff"
    );
    assert.match(
      dashboardPageSrc,
      /activeTab\s*===\s*"settings"\s*&&\s*doctor\.user_type\s*!==\s*"staff"\s*&&\s*\(\s*<SettingsTab/,
      "SettingsTab rendering must be guarded by doctor.user_type !== 'staff'"
    );
  });
});

describe("SettingsTab & ClinicViewCard Accessibility and Validation", () => {
  test("SettingsTab validates trimmed clinicName before saving", () => {
    assert.ok(
      settingsTabSrc.includes("const trimmedName = clinicName.trim();") &&
        settingsTabSrc.includes("if (!trimmedName)"),
      "SettingsTab must reject whitespace-only clinicName"
    );
  });

  test("ClinicViewCard uses semantic button for logo edit trigger and disables while loading", () => {
    assert.ok(
      clinicViewCardSrc.includes('type="button"') &&
        clinicViewCardSrc.includes('aria-label="Edit clinic logo"') &&
        clinicViewCardSrc.includes("disabled={loading}"),
      "ClinicViewCard logo click target must use an accessible button disabled during loading"
    );
    assert.ok(
      !clinicViewCardSrc.includes("<div\n            onClick"),
      "ClinicViewCard must not use a clickable div for the clinic logo"
    );
  });

  test("ClinicViewCard handles broken logo fallback cleanly", () => {
    assert.ok(
      clinicViewCardSrc.includes("setImgFailed(true)") &&
        clinicViewCardSrc.includes("DEFAULT_CLINIC_LOGO"),
      "ClinicViewCard must fall back to DEFAULT_CLINIC_LOGO via imgFailed state"
    );
  });
});

describe("ClinicEditForm & ImageUploader Hardening", () => {
  test("ClinicEditForm delegates logo upload to ImageUploader with DEFAULT_CLINIC_LOGO fallback", () => {
    assert.ok(
      clinicEditFormSrc.includes("<ImageUploader") &&
        clinicEditFormSrc.includes("fallbackSrc={DEFAULT_CLINIC_LOGO}"),
      "ClinicEditForm must render ImageUploader with DEFAULT_CLINIC_LOGO fallback"
    );
  });

  test("ImageUploader enforces PNG/JPG/WebP MIME types and resets input value on change", () => {
    assert.ok(
      imageUploaderSrc.includes('"image/png"') &&
        imageUploaderSrc.includes('"image/jpeg"') &&
        imageUploaderSrc.includes('"image/webp"'),
      "ImageUploader must whitelist PNG, JPG, and WebP MIME types"
    );
    assert.ok(
      imageUploaderSrc.includes("fileInputRef.current.value = \"\""),
      "ImageUploader must reset file input value on every change"
    );
  });
});

describe("Settings Working Hours Staff Gating & Structured Logging", () => {
  test("WorkingHoursForm & WorkingHoursSection use structured logger instead of console.error", () => {
    assert.ok(
      workingHoursFormSrc.includes('from "@/lib/logger"') &&
        workingHoursFormSrc.includes("logger.error(") &&
        !workingHoursFormSrc.includes("console.error(") &&
        workingHoursSectionSrc.includes('from "@/lib/logger"') &&
        workingHoursSectionSrc.includes("logger.error(") &&
        !workingHoursSectionSrc.includes("console.error("),
      "WorkingHoursForm and WorkingHoursSection must log errors via @/lib/logger instead of console.error"
    );
  });

  test("CalendarTab does not expose working hours editing modal", () => {
    assert.ok(
      !calendarTabSrc.includes("EditWorkingHoursModal") &&
        !calendarTabSrc.includes("onEditWorkingHours"),
      "CalendarTab must keep working hours read-only (editing lives in owner-only SettingsTab)"
    );
  });
});

// Helper to transpile TSX components for runtime SSR verification in Node
const DEFAULT_CLINIC_LOGO = "/images/clinic-default-logo.png";
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

function loadTsxModule(tsSource, extraMocks = {}) {
  const js = ts.transpileModule(tsSource, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier === "lucide-react") {
      return lucideReact;
    }
    if (specifier in extraMocks) {
      const stub = extraMocks[specifier];
      if (stub && typeof stub === "object" && "default" in stub && stub.__esModule !== true) {
        throw new Error(`Stub "${specifier}" provides default export without __esModule: true`);
      }
      return stub;
    }
    if (specifier === "@/lib/api") {
      return { DEFAULT_CLINIC_LOGO };
    }
    return nodeRequire(specifier);
  };

  const fn = new Function("exports", "require", "module", js);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

function loadTsxComponent(tsSource, extraMocks = {}) {
  return loadTsxModule(tsSource, extraMocks).default;
}

const ImageUploader = loadTsxComponent(imageUploaderSrc);
const ClinicViewCard = loadTsxComponent(clinicViewCardSrc);
const ClinicEditForm = loadTsxComponent(clinicEditFormSrc, {
  "@/components/ui/ImageUploader": { __esModule: true, default: ImageUploader },
});

const noop = () => {};

describe("ClinicViewCard Runtime Rendering & Edge-Case Robustness", () => {
  test("Renders full owner clinic profile with sanitized tel/mailto links and edit controls", () => {
    const html = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: false,
        loading: false,
        clinicName: "Apex Polyclinic",
        location: "Indiranagar, Bangalore",
        phone: "+91 98765 43210",
        email: "care@apexpolyclinic.com",
        bio: "Comprehensive outpatient care.",
        clinicLogoUrl: "/uploads/clinic_logos/logo.png",
        onEditClick: noop,
      })
    );
    assert.ok(html.includes("Apex Polyclinic"));
    assert.ok(html.includes("Indiranagar, Bangalore"));
    assert.ok(html.includes('href="tel:+919876543210"'));
    assert.ok(html.includes('href="mailto:care@apexpolyclinic.com"'));
    assert.ok(html.includes("Comprehensive outpatient care."));
    assert.ok(html.includes('src="/uploads/clinic_logos/logo.png"'));
    assert.ok(html.includes("Edit Clinic Profile"));
    assert.ok(html.includes('aria-label="Edit clinic logo"'));
  });

  test("Staff read-only mode omits all owner edit triggers and add-description CTA", () => {
    const html = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: true,
        loading: false,
        clinicName: "Apex Polyclinic",
        location: "",
        phone: "",
        email: "",
        bio: "",
        clinicLogoUrl: null,
        onEditClick: noop,
      })
    );
    assert.ok(!html.includes("Edit Clinic Profile"));
    assert.ok(!html.includes('aria-label="Edit clinic logo"'));
    assert.ok(!html.includes("+ Add Description"));
    assert.ok(html.includes(`src="${DEFAULT_CLINIC_LOGO}"`));
  });

  test("Loading state shows skeletons when empty, disables edit buttons, and preserves cached data", () => {
    const emptyLoadingHtml = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: false,
        loading: true,
        clinicName: "",
        location: "",
        phone: "",
        email: "",
        bio: "",
        clinicLogoUrl: null,
        onEditClick: noop,
      })
    );
    assert.ok(emptyLoadingHtml.includes("Loading..."));
    assert.ok(emptyLoadingHtml.includes("animate-pulse"));
    assert.ok(!emptyLoadingHtml.includes("+ Add Description"));
    assert.ok(!emptyLoadingHtml.includes("Not specified"));

    const cachedLoadingHtml = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: false,
        loading: true,
        clinicName: "Cached Clinic",
        location: "Delhi",
        phone: "+91 11223 34455",
        email: "info@cached.com",
        bio: "Cached bio",
        clinicLogoUrl: null,
        onEditClick: noop,
      })
    );
    assert.ok(cachedLoadingHtml.includes("Cached Clinic"));
    assert.ok(cachedLoadingHtml.includes("Delhi"));
    assert.ok(cachedLoadingHtml.includes("Cached bio"));
  });

  test("Normalizes whitespace-only inputs, guards non-dialable phone, and escapes XSS strings", () => {
    const whitespaceHtml = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: false,
        loading: false,
        clinicName: "   ",
        location: "   ",
        phone: "   ",
        email: "   ",
        bio: "   ",
        clinicLogoUrl: "   ",
        onEditClick: noop,
      })
    );
    assert.ok(whitespaceHtml.includes("Clinic Name"));
    assert.ok(whitespaceHtml.includes("Not specified"));
    assert.ok(!whitespaceHtml.includes('href="tel:'));
    assert.ok(!whitespaceHtml.includes('href="mailto:'));
    assert.ok(whitespaceHtml.includes(`src="${DEFAULT_CLINIC_LOGO}"`));
    assert.ok(whitespaceHtml.includes("+ Add Description"));

    const edgeHtml = renderToStaticMarkup(
      React.createElement(ClinicViewCard, {
        isStaff: false,
        loading: false,
        clinicName: "<script>alert(1)</script>",
        location: "SuperLongUnbrokenLocationToken".repeat(4),
        phone: "---",
        email: "clinic@example.com",
        bio: "https://example.com/" + "a".repeat(120),
        clinicLogoUrl: null,
        onEditClick: noop,
      })
    );
    assert.ok(!edgeHtml.includes("<script>alert(1)</script>"));
    assert.ok(edgeHtml.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!edgeHtml.includes('href="tel:'));
    assert.ok(edgeHtml.includes("w-full sm:w-auto"));
    assert.ok(edgeHtml.includes("break-words"));
  });
});

describe("ClinicEditForm Runtime Rendering & Controls", () => {
  test("Renders ImageUploader with fallback, character counter warning, and saving disabled states", () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(ClinicEditForm, {
        clinicName: "Apex Clinic",
        location: "Bangalore",
        phone: "+91 98765 43210",
        email: "care@apex.com",
        bio: "a".repeat(485),
        displayLogoUrl: null,
        saving: false,
        onClinicNameChange: noop,
        onLocationChange: noop,
        onPhoneChange: noop,
        onEmailChange: noop,
        onBioChange: noop,
        onSelectLogoFile: noop,
        onResetLogo: noop,
        onCancel: noop,
        onSubmit: noop,
        onLogoError: noop,
      })
    );
    assert.ok(idleHtml.includes("Upload Logo"));
    assert.ok(!idleHtml.includes("Use Default Icon"));
    assert.ok(idleHtml.includes(`src="${DEFAULT_CLINIC_LOGO}"`));
    assert.ok(idleHtml.includes("485 / 500 characters"));
    assert.ok(idleHtml.includes("text-amber-600"));

    const savingHtml = renderToStaticMarkup(
      React.createElement(ClinicEditForm, {
        clinicName: "Apex Clinic",
        location: "Bangalore",
        phone: "+91 98765 43210",
        email: "care@apex.com",
        bio: "Bio",
        displayLogoUrl: "/uploads/clinic_logos/custom.png",
        saving: true,
        onClinicNameChange: noop,
        onLocationChange: noop,
        onPhoneChange: noop,
        onEmailChange: noop,
        onBioChange: noop,
        onSelectLogoFile: noop,
        onResetLogo: noop,
        onCancel: noop,
        onSubmit: noop,
        onLogoError: noop,
      })
    );
    assert.ok(savingHtml.includes("Change Logo"));
    assert.ok(savingHtml.includes("Use Default Icon"));
    assert.ok(savingHtml.includes("Saving..."));
  });
});

const emrPreferencesMod = loadTsxModule(emrPreferencesSectionSrc, {
  "@/lib/api": {
    DEFAULT_CLINIC_LOGO,
    updateClinicSettings: async (payload) => ({ services: {}, ...payload }),
  },
  "@/components/ui/Card": {
    __esModule: true,
    Card: ({ children, className, ...rest }) =>
      React.createElement("div", { className, ...rest }, children),
    default: ({ children, className, ...rest }) =>
      React.createElement("div", { className, ...rest }, children),
  },
  "@/components/ui/Badge": {
    __esModule: true,
    default: ({ children, className }) =>
      React.createElement("span", { className }, children),
  },
});

const EmrPreferencesSection = emrPreferencesMod.default;
const {
  EMR_DEFAULTS,
  buildTimezoneOptions,
  resolveEmrPreferences,
  validateAndBuildEmrPayload,
} = emrPreferencesMod;

describe("SettingsTab EMR Preferences Integration & SSOT (AC-3.1, AC-3.2, AC-3.3)", () => {
  test("SettingsTab registers emr-preferences section and mounts EmrPreferencesSection with fallbackTenant", () => {
    assert.match(settingsTabSrc, /SettingsSectionId\s*=[\s\S]*"emr-preferences"/);
    assert.match(settingsTabSrc, /id:\s*"emr-preferences"/);
    assert.ok(settingsTabSrc.includes("<EmrPreferencesSection"));
    assert.ok(settingsTabSrc.includes("fallbackTenant={doctor.tenant}"));
    assert.ok(settingsTabSrc.includes("onClinicSettingsUpdated?.(updated)"));
  });

  test("EmrPreferencesSection stays modular (<350 lines) and free of hardcoded brand/palette tokens", () => {
    const lineCount = emrPreferencesSectionSrc.split("\n").length;
    assert.ok(lineCount < 350, `EmrPreferencesSection.tsx has ${lineCount} lines (must be <350)`);
    assert.equal(
      emrPreferencesSectionSrc.match(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/),
      null,
      "EmrPreferencesSection.tsx must not use off-theme Tailwind palette classes"
    );
    assert.equal(
      emrPreferencesSectionSrc.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/),
      null,
      "EmrPreferencesSection.tsx must not contain raw hex colors"
    );
    assert.equal(
      emrPreferencesSectionSrc.match(/(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i),
      null,
      "EmrPreferencesSection.tsx must not hardcode brand names or domains"
    );
  });

  test("EmrPreferencesSection preserves margin value across letterhead mode toggles and wires updateClinicSettings + onError", () => {
    assert.ok(emrPreferencesSectionSrc.includes('draft.rx_letterhead_mode === "preprinted"'));
    assert.ok(emrPreferencesSectionSrc.includes("updateClinicSettings(payload)"));
    assert.ok(emrPreferencesSectionSrc.includes("onSettingsUpdated(updated)"));
    assert.ok(emrPreferencesSectionSrc.includes("onError(err instanceof Error"));
    assert.ok(
      emrPreferencesSectionSrc.includes("setDraft((p) => ({ ...p, [field.key]: opt.value }))") &&
        !emrPreferencesSectionSrc.includes("marginInput: String(EMR_DEFAULTS")
    );
  });

  test("resolveEmrPreferences returns defaults and falls back to doctor.tenant when clinicSettings is null", () => {
    assert.deepEqual(resolveEmrPreferences(null, null), EMR_DEFAULTS);

    const fromTenant = resolveEmrPreferences(null, {
      id: "t1",
      slug: "clinic",
      timezone: "Europe/London",
      vitals_temp_unit: "C",
      rx_paper_size: "A5",
      rx_letterhead_mode: "preprinted",
      rx_letterhead_top_margin_mm: 48,
    });
    assert.deepEqual(fromTenant, {
      timezone: "Europe/London",
      vitals_temp_unit: "C",
      rx_paper_size: "A5",
      rx_letterhead_mode: "preprinted",
      rx_letterhead_top_margin_mm: 48,
    });

    const partialClinic = resolveEmrPreferences(
      {
        timezone: "America/New_York",
        vitals_temp_unit: "C",
      },
      {
        id: "t1",
        slug: "clinic",
        timezone: "Europe/London",
        vitals_temp_unit: "F",
        rx_paper_size: "A5",
        rx_letterhead_mode: "preprinted",
        rx_letterhead_top_margin_mm: 52,
      }
    );
    assert.deepEqual(partialClinic, {
      timezone: "America/New_York",
      vitals_temp_unit: "C",
      rx_paper_size: "A5",
      rx_letterhead_mode: "preprinted",
      rx_letterhead_top_margin_mm: 52,
    });
  });

  test("buildTimezoneOptions keeps Asia/Kolkata first and preserves custom IANA timezones", () => {
    const presetOptions = buildTimezoneOptions("Asia/Kolkata");
    assert.equal(presetOptions[0].value, "Asia/Kolkata");

    const customOptions = buildTimezoneOptions("Pacific/Auckland");
    assert.equal(customOptions[0].value, "Pacific/Auckland");
    assert.ok(customOptions[0].label.includes("Custom"));
    assert.ok(customOptions.some((opt) => opt.value === "Asia/Kolkata"));
  });

  test("validateAndBuildEmrPayload blocks blank timezone and invalid margins, accepts 0..120 boundaries, and diffs only EMR fields", () => {
    const baseline = { ...EMR_DEFAULTS };

    const blankTz = validateAndBuildEmrPayload(
      { ...baseline, timezone: "   ", marginInput: "35" },
      baseline
    );
    assert.ok(blankTz.error);
    assert.deepEqual(blankTz.payload, {});

    for (const badMargin of ["", "-1", "121", "12.5", "abc"]) {
      const invalid = validateAndBuildEmrPayload(
        { ...baseline, rx_letterhead_mode: "preprinted", marginInput: badMargin },
        baseline
      );
      assert.ok(invalid.error, `Expected validation error for margin "${badMargin}"`);
      assert.deepEqual(invalid.payload, {});
    }

    const zeroMargin = validateAndBuildEmrPayload(
      { ...baseline, rx_letterhead_mode: "preprinted", marginInput: "0" },
      baseline
    );
    assert.equal(zeroMargin.error, null);
    assert.deepEqual(zeroMargin.payload, {
      rx_letterhead_mode: "preprinted",
      rx_letterhead_top_margin_mm: 0,
    });

    const maxMargin = validateAndBuildEmrPayload(
      { ...baseline, timezone: "UTC", vitals_temp_unit: "C", rx_paper_size: "A5", rx_letterhead_mode: "preprinted", marginInput: "120" },
      baseline
    );
    assert.equal(maxMargin.error, null);
    assert.deepEqual(maxMargin.payload, {
      timezone: "UTC",
      vitals_temp_unit: "C",
      rx_paper_size: "A5",
      rx_letterhead_mode: "preprinted",
      rx_letterhead_top_margin_mm: 120,
    });
    for (const forbidden of ["clinic_name", "location", "clinic_phone", "clinic_email", "clinic_bio", "clinic_logo_url"]) {
      assert.equal(forbidden in maxMargin.payload, false);
    }
  });

  test("EmrPreferencesSection SSR renders owner view, preprinted margin, staff read-only guard, and cached tenant fallback", () => {
    const ownerHtml = renderToStaticMarkup(
      React.createElement(EmrPreferencesSection, {
        clinicSettings: {
          services: { appointment: true, video_consultation: false, medicine_inventory: false, lab_reports: false },
          timezone: "Asia/Kolkata",
          vitals_temp_unit: "F",
          rx_paper_size: "A4",
          rx_letterhead_mode: "digital",
          rx_letterhead_top_margin_mm: 35,
        },
        loading: false,
        isStaff: false,
        onSettingsUpdated: noop,
        onSuccess: noop,
        onError: noop,
      })
    );
    assert.ok(ownerHtml.includes("EMR &amp; Print Preferences"));
    assert.ok(ownerHtml.includes("Asia/Kolkata"));
    assert.ok(ownerHtml.includes("°F (Fahrenheit)"));
    assert.ok(ownerHtml.includes("A4"));
    assert.ok(ownerHtml.includes("Digital Header"));
    assert.ok(ownerHtml.includes('aria-label="Edit EMR &amp; Print Preferences"'));

    const preprintedStaffHtml = renderToStaticMarkup(
      React.createElement(EmrPreferencesSection, {
        clinicSettings: null,
        fallbackTenant: {
          id: "t1",
          slug: "clinic",
          timezone: "Pacific/Auckland",
          vitals_temp_unit: "C",
          rx_paper_size: "A5",
          rx_letterhead_mode: "preprinted",
          rx_letterhead_top_margin_mm: 45,
        },
        loading: false,
        isStaff: true,
        onSettingsUpdated: noop,
        onSuccess: noop,
        onError: noop,
      })
    );
    assert.ok(preprintedStaffHtml.includes("Pacific/Auckland"));
    assert.ok(preprintedStaffHtml.includes("°C (Celsius)"));
    assert.ok(preprintedStaffHtml.includes("A5"));
    assert.ok(preprintedStaffHtml.includes("Pre-printed Letterhead (45 mm top margin)"));
    assert.ok(!preprintedStaffHtml.includes("Edit EMR &amp; Print Preferences"));

    const emptyLoadingHtml = renderToStaticMarkup(
      React.createElement(EmrPreferencesSection, {
        clinicSettings: null,
        fallbackTenant: null,
        loading: true,
        isStaff: false,
        onSettingsUpdated: noop,
        onSuccess: noop,
        onError: noop,
      })
    );
    assert.ok(emptyLoadingHtml.includes("animate-pulse"));
    assert.ok(emptyLoadingHtml.includes("disabled"));
  });
});

console.log(`\n============================================================`);
console.log(`🏁 SETTINGS TAB & CLINIC UI SCORECARD`);
console.log(`============================================================`);
console.log(`  Total Tests : ${stats.total}`);
console.log(`  Passed      : ${stats.passed} (${Math.round((stats.passed / stats.total) * 100)}%)`);
console.log(`  Failed      : ${stats.failed}`);
console.log(`============================================================`);

if (stats.failed > 0) {
  process.exit(1);
} else {
  console.log(`\n🎉 ALL ${stats.total} SETTINGS TAB TESTS PASSED!\n`);
}
