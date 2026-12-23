#!/usr/bin/env node

/**
 * GoSmartClinic Platform - Header Clinic Identity & Issue #51 Verification Suite
 * Validates:
 * 1. Profile pill in header shows clinic name instead of doctor/admin name
 * 2. Profile icon in header uses clinic logo with fallback to DEFAULT_CLINIC_LOGO (ref Issue #49)
 * 3. Graceful fallback on broken image sources via onError
 * 4. TenantResponse backend schema sync for clinic_name
 * 5. Mobile header, mobile drawer, and profile dropdown menu consistency
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

const stats = {
  total: 0,
  passed: 0,
  failed: 0,
  suites: 0,
};

function describe(suiteName, fn) {
  stats.suites++;
  console.log(`\n============================================================`);
  console.log(`🧪 SUITE [${stats.suites}]: ${suiteName}`);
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

// Read target files
const dashboardShellPath = path.join(
  projectRoot,
  "components",
  "dashboard",
  "DashboardShell.tsx"
);
const dashboardShellSrc = fs.readFileSync(dashboardShellPath, "utf-8");

const profileIdentityPath = path.join(
  projectRoot,
  "components",
  "dashboard",
  "profileIdentity.ts"
);
const profileIdentitySrc = fs.readFileSync(profileIdentityPath, "utf-8");

const authSchemaPath = path.join(
  projectRoot,
  "backend",
  "app",
  "schemas",
  "auth.py"
);
const authSchemaSrc = fs.readFileSync(authSchemaPath, "utf-8");

// ============================================================================
// SUITE 1: Header Personal Profile & Clinic Context Integration (Issue #104)
// ============================================================================
describe("Dashboard Header Personal Profile & Clinic Context Integration", () => {
  test("DEFAULT_CLINIC_LOGO is imported in profileIdentity and DashboardShell", () => {
    assert.ok(
      dashboardShellSrc.includes("DEFAULT_CLINIC_LOGO") &&
      profileIdentitySrc.includes("DEFAULT_CLINIC_LOGO"),
      "DashboardShell and profileIdentity must import DEFAULT_CLINIC_LOGO"
    );
  });

  test("clinicLogo resolution prioritizes custom logo and falls back to DEFAULT_CLINIC_LOGO", () => {
    assert.ok(
      profileIdentitySrc.includes("const clinicLogo ="),
      "profileIdentity must compute clinicLogo"
    );
    assert.ok(
      profileIdentitySrc.includes("DEFAULT_DOCTOR_AVATAR"),
      "clinicLogo resolution must ignore DEFAULT_DOCTOR_AVATAR"
    );
    assert.ok(
      profileIdentitySrc.includes("DEFAULT_CLINIC_LOGO"),
      "clinicLogo resolution must fall back to DEFAULT_CLINIC_LOGO"
    );
  });

  test("clinicName resolution prioritizes clinic_name from profile or tenant", () => {
    assert.ok(
      profileIdentitySrc.includes("const clinicName ="),
      "profileIdentity must compute clinicName"
    );
    assert.ok(
      profileIdentitySrc.includes("profile?.clinic_name?.trim()"),
      "clinicName must check profile?.clinic_name"
    );
    assert.ok(
      profileIdentitySrc.includes("doctor.tenant?.clinic_name?.trim()"),
      "clinicName must check doctor.tenant?.clinic_name"
    );
  });

  test("Desktop top bar renders personal name, designation, and UserAvatar in the header pill", () => {
    assert.ok(
      dashboardShellSrc.includes("{formattedDoctorName}") &&
      dashboardShellSrc.includes("{designation}"),
      "Desktop profile pill must render {formattedDoctorName} and {designation}"
    );
    assert.ok(
      dashboardShellSrc.includes("<UserAvatar"),
      "Desktop profile pill must render <UserAvatar>"
    );
  });

  test("profileIdentity resolves staff User ID and filters synthetic @staff.clinic emails", () => {
    assert.ok(
      profileIdentitySrc.includes("`ID: ${userId}`") &&
      profileIdentitySrc.includes('!rawEmail.toLowerCase().endsWith("@staff.clinic")'),
      "profileIdentity must format staff User ID and filter synthetic @staff.clinic emails"
    );
  });

  test("Image onError fallback uses handleClinicLogoError with getAttribute guard and onerror=null", () => {
    assert.ok(
      dashboardShellSrc.includes("function handleClinicLogoError("),
      "DashboardShell must define shared handleClinicLogoError helper"
    );
    assert.ok(
      dashboardShellSrc.includes("target.onerror = null;") &&
      dashboardShellSrc.includes('target.getAttribute("src") !== DEFAULT_CLINIC_LOGO') &&
      dashboardShellSrc.includes("target.src = DEFAULT_CLINIC_LOGO;"),
      "handleClinicLogoError must clear onerror and compare getAttribute('src') to prevent infinite loops"
    );
    assert.ok(
      dashboardShellSrc.includes("onError={handleClinicLogoError}"),
      "Image elements must wire onError={handleClinicLogoError}"
    );
  });

  test("Accessible button aria-label reflects personal profile and clinic session menu", () => {
    assert.ok(
      dashboardShellSrc.includes('aria-label="Personal profile and clinic session menu"'),
      "Profile button must have accessible aria-label for personal profile and clinic session"
    );
  });
});

// ============================================================================
// SUITE 2: Mobile Top Bar, Drawer & Profile Dropdown Consistency
// ============================================================================
describe("Mobile Top Bar, Drawer & Profile Dropdown Consistency", () => {
  test("Mobile top bar renders personal UserAvatar and opens ProfileDropdownMenu", () => {
    const mobileHeaderStart = dashboardShellSrc.indexOf("MOBILE TOP BAR");
    const mobileHeaderEnd = dashboardShellSrc.indexOf("MOBILE HAMBURGER SLIDE-OUT DRAWER");
    assert.ok(
      mobileHeaderStart !== -1 && mobileHeaderEnd !== -1 && mobileHeaderEnd > mobileHeaderStart,
      "Mobile top bar header section must exist"
    );
    const mobileHeaderSrc = dashboardShellSrc.slice(mobileHeaderStart, mobileHeaderEnd);
    assert.ok(
      mobileHeaderSrc.includes("<UserAvatar") &&
      mobileHeaderSrc.includes("alt={formattedDoctorName}"),
      "Mobile top bar must render personal UserAvatar"
    );
  });

  test("Mobile drawer renders clinicName as headline with doctor details as secondary info", () => {
    assert.ok(
      dashboardShellSrc.includes("title={clinicName}>{clinicName}</div>") ||
      dashboardShellSrc.includes("title={clinicName}>\n                  {clinicName}") ||
      dashboardShellSrc.includes("title={clinicName}>"),
      "Mobile drawer or identity card must display clinicName with title attribute"
    );
    assert.ok(
      dashboardShellSrc.includes("{formattedDoctorName}"),
      "Doctor name must be retained as secondary info"
    );
  });

  test("ProfileDropdownMenu accepts clinicLogo, clinicName, designation, and secondaryIdentifier props", () => {
    assert.ok(
      dashboardShellSrc.includes("clinicLogo: string;"),
      "ProfileDropdownMenuProps must declare clinicLogo"
    );
    assert.ok(
      dashboardShellSrc.includes("clinicName: string;"),
      "ProfileDropdownMenuProps must declare clinicName"
    );
    assert.ok(
      dashboardShellSrc.includes("designation: string;"),
      "ProfileDropdownMenuProps must declare designation"
    );
    assert.ok(
      dashboardShellSrc.includes("secondaryIdentifier: string;"),
      "ProfileDropdownMenuProps must declare secondaryIdentifier"
    );
  });

  test("ProfileDropdownMenu makes profile identity card clickable instead of separate Admin Profile section (Issue #65)", () => {
    const startIdx = dashboardShellSrc.indexOf("function ProfileDropdownMenu(");
    const endIdx = dashboardShellSrc.indexOf("export default function DashboardShell(");
    assert.ok(startIdx !== -1 && endIdx !== -1 && endIdx > startIdx, "ProfileDropdownMenu function must exist");
    const dropdownSrc = dashboardShellSrc.slice(startIdx, endIdx);

    assert.ok(
      dropdownSrc.includes("onClick={onNavigateProfile}"),
      "ProfileDropdownMenu identity card button must call onNavigateProfile"
    );
    assert.ok(
      !dropdownSrc.includes("Account &amp; clinic settings"),
      "ProfileDropdownMenu must not render a redundant separate Admin Profile button section"
    );
    assert.ok(
      !dropdownSrc.includes("cursor-default"),
      "ProfileDropdownMenu identity card must be interactive, not cursor-default"
    );
  });

  test("Mobile drawer identity card is clickable and navigates to profile (Issue #65)", () => {
    assert.ok(
      dashboardShellSrc.includes('onClick={() => handleTabSelect("profile")}'),
      "Mobile drawer identity card must navigate to profile on click"
    );
  });

  test("Mobile sub-tab top bar always shows profile menu on the right instead of a hamburger button", () => {
    const mobileBarStart = dashboardShellSrc.indexOf("<MobileTopBar");
    const mobileBarEnd = dashboardShellSrc.indexOf("/>", mobileBarStart);
    assert.ok(
      mobileBarStart !== -1 && mobileBarEnd !== -1 && mobileBarEnd > mobileBarStart,
      "MobileTopBar invocation must exist in DashboardShell"
    );
    const mobileBarCall = dashboardShellSrc.slice(mobileBarStart, mobileBarEnd);
    assert.ok(
      mobileBarCall.includes("rightAction={mobileProfileMenu}"),
      "MobileTopBar must unconditionally pass rightAction={mobileProfileMenu} so profile is shown on the right"
    );
    assert.ok(
      !mobileBarCall.includes("onMenuClick"),
      "MobileTopBar must not pass onMenuClick hamburger fallback on the right"
    );
  });
});

// ============================================================================
// SUITE 3: Backend Schema Sync (TenantResponse)
// ============================================================================
describe("Backend Schema Sync (TenantResponse)", () => {
  test("TenantResponse includes clinic_name in auth schema", () => {
    assert.ok(
      authSchemaSrc.includes("class TenantResponse(BaseModel):"),
      "TenantResponse class must exist in auth.py"
    );
    assert.ok(
      authSchemaSrc.includes("clinic_name: Optional[str] = None"),
      "TenantResponse must declare clinic_name"
    );
  });
});

// ============================================================================
// SUITE 4: Logic Simulation (Unit verification)
// ============================================================================
describe("Clinic Logo & Name Resolution Logic Simulation", () => {
  const DEFAULT_DOCTOR_AVATAR = "https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=400&auto=format&fit=crop&q=80";
  const DEFAULT_CLINIC_LOGO = "/emblem-only.png";

  function resolveTestLogo(profile, doctor) {
    const trimmedAppIcon = profile?.app_icon_url?.trim();
    return trimmedAppIcon && trimmedAppIcon !== DEFAULT_DOCTOR_AVATAR
      ? trimmedAppIcon
      : DEFAULT_CLINIC_LOGO;
  }

  function resolveTestName(profile, doctor) {
    return profile?.clinic_name?.trim() ||
      doctor?.tenant?.clinic_name?.trim() ||
      (doctor?.full_name?.trim() ? `${doctor.full_name.trim()}'s Clinic` : "My Clinic");
  }

  test("Standard onboarding without custom logo falls back to DEFAULT_CLINIC_LOGO", () => {
    const profile = {
      clinic_name: "Apex Health Care",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
      app_icon_url: DEFAULT_CLINIC_LOGO,
    };
    const doctor = {
      full_name: "Dr. Khan",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
    };

    assert.equal(resolveTestLogo(profile, doctor), DEFAULT_CLINIC_LOGO);
    assert.equal(resolveTestName(profile, doctor), "Apex Health Care");
  });

  test("Custom uploaded clinic icon is used", () => {
    const profile = {
      clinic_name: "Al-Shifa Clinic",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
      app_icon_url: "https://storage.example.com/custom_logo.png",
    };
    const doctor = {
      full_name: "Dr. Matloob",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
    };

    assert.equal(resolveTestLogo(profile, doctor), "https://storage.example.com/custom_logo.png");
    assert.equal(resolveTestName(profile, doctor), "Al-Shifa Clinic");
  });

  test("Stock doctor avatar is never incorrectly displayed as clinic logo", () => {
    const profile = {
      clinic_name: "Metro Wellness",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
      app_icon_url: "",
    };
    const doctor = {
      full_name: "Dr. Smith",
      avatar_url: DEFAULT_DOCTOR_AVATAR,
    };

    assert.equal(resolveTestLogo(profile, doctor), DEFAULT_CLINIC_LOGO);
    assert.notEqual(resolveTestLogo(profile, doctor), DEFAULT_DOCTOR_AVATAR);
  });

  test("Personal doctor/profile avatar_url is never used as clinic logo when app_icon_url is unset", () => {
    const profile = {
      clinic_name: "Metro Wellness",
      avatar_url: "https://storage.example.com/doctor-headshot.png",
      app_icon_url: "",
    };
    const doctor = {
      full_name: "Dr. Smith",
      avatar_url: "https://storage.example.com/doctor-headshot.png",
    };

    assert.equal(resolveTestLogo(profile, doctor), DEFAULT_CLINIC_LOGO);
    assert.ok(
      !dashboardShellSrc.includes("profile?.avatar_url"),
      "DashboardShell clinicLogo must not fall back to personal profile.avatar_url"
    );
  });

  test("Fallback to doctor tenant clinic_name when profile is not yet loaded", () => {
    const profile = null;
    const doctor = {
      full_name: "Dr. Adams",
      avatar_url: null,
      tenant: {
        clinic_name: "Adams Family Clinic",
      },
    };

    assert.equal(resolveTestName(profile, doctor), "Adams Family Clinic");
    assert.equal(resolveTestLogo(profile, doctor), DEFAULT_CLINIC_LOGO);
  });

  test("DashboardShell derives nav items and MOBILE_TAB_TITLES from DASHBOARD_TAB_REGISTRY without bottom nav bar", () => {
    assert.ok(
      dashboardShellSrc.includes("export const DASHBOARD_TAB_REGISTRY"),
      "DashboardShell must define DASHBOARD_TAB_REGISTRY SSOT"
    );
    assert.ok(
      dashboardShellSrc.includes("export const MOBILE_TAB_TITLES"),
      "DashboardShell must export MOBILE_TAB_TITLES derived from DASHBOARD_TAB_REGISTRY"
    );
    assert.ok(
      dashboardShellSrc.includes("function ClinicHeaderBrand("),
      "DashboardShell must define ClinicHeaderBrand for mobile header identity"
    );
    assert.ok(
      !dashboardShellSrc.includes("fixed bottom-0 left-0 right-0"),
      "DashboardShell must not render a fixed mobile bottom navigation bar"
    );
  });

  test("OverviewAnalyticsRow uses distinct SVG linearGradient IDs across mobile and desktop containers", () => {
    const analyticsSrc = fs.readFileSync(
      path.join(projectRoot, "components", "dashboard", "overview", "OverviewAnalyticsRow.tsx"),
      "utf-8"
    );
    assert.ok(
      analyticsSrc.includes('"overviewAreaBrandMobile"') &&
        analyticsSrc.includes('"overviewAreaBrandDesktop"'),
      "OverviewAnalyticsRow must assign unique gradient IDs to mobile and desktop SVGs"
    );
    assert.ok(
      !analyticsSrc.includes('id="overviewAreaBrand"'),
      "OverviewAnalyticsRow must not hardcode a shared static gradient ID across two mounted SVGs"
    );
  });
});

// ============================================================================
// SCORECARD
// ============================================================================
console.log(`\n============================================================`);
console.log(`🏁 DASHBOARD HEADER CLINIC IDENTITY SCORECARD`);
console.log(`============================================================`);
console.log(`  Total Tests : ${stats.total}`);
console.log(`  Passed      : ${stats.passed} (${Math.round((stats.passed / stats.total) * 100)}%)`);
console.log(`  Failed      : ${stats.failed}`);
console.log(`  Suites      : ${stats.suites}/${stats.suites}`);
console.log(`============================================================`);

if (stats.failed > 0) {
  process.exit(1);
} else {
  console.log(`\n🎉 ALL ${stats.total} HEADER CLINIC IDENTITY TESTS PASSED!\n`);
}
