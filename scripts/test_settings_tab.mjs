#!/usr/bin/env node

/**
 * GoSmartClinic Platform - Settings Tab, ClinicViewCard, ClinicEditForm & RBAC Verification Suite
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
const editWorkingHoursSrc = readRel("components/dashboard/calendar/modals/EditWorkingHoursModal.tsx");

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

describe("Calendar Working Hours Staff Gating & Structured Logging", () => {
  test("EditWorkingHoursModal uses structured logger instead of console.error", () => {
    assert.ok(
      editWorkingHoursSrc.includes('from "@/lib/logger"') &&
        editWorkingHoursSrc.includes("logger.error(") &&
        !editWorkingHoursSrc.includes("console.error("),
      "EditWorkingHoursModal must log errors via @/lib/logger instead of console.error"
    );
  });

  test("CalendarTab disables working hours editing UI for staff users", () => {
    assert.ok(
      calendarTabSrc.includes("onEditWorkingHours={isStaff ? undefined : openEditWorkingHours}"),
      "CalendarSidebar must not receive onEditWorkingHours for staff users"
    );
    assert.match(
      calendarTabSrc,
      /\{!isStaff\s*&&\s*\(\s*<EditWorkingHoursModal/,
      "EditWorkingHoursModal must only mount for clinic owners"
    );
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
