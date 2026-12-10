#!/usr/bin/env node

/**
 * GoSmartClinic Platform - DashboardShell, profileIdentity & OverviewTab Test Suite
 *
 * Covers:
 * 1. profileIdentity.ts pure unit tests & edge cases (initials, email sanitization,
 *    avatar resolution, owner/staff-doctor/receptionist identity & clinic fallbacks)
 * 2. UserAvatar runtime SSR rendering & fallback-to-initials edge cases
 * 3. DashboardShell runtime SSR rendering (RBAC navigation, active tab aria-current,
 *    null profile/tenant fallbacks, accessibility attributes, mobile/desktop parity)
 * 4. OverviewTab runtime SSR rendering (owner, staff-doctor, receptionist copy & badges)
 * 5. Maintainability, scalability & AGENTS.md contract checks (O(1) page_size=1 KPI
 *    queries, local date derivation, Promise.allSettled resilience, cleanup guards)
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
const projectRoot = path.resolve(__dirname, "..", "..", "..");
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

// ============================================================================
// Minimal Test Runner (consistent with repo's Node test suites)
// ============================================================================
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

// ============================================================================
// Transpilation & Module Loader for TypeScript / TSX Components
// ============================================================================
const DEFAULT_CLINIC_LOGO = "/images/clinic-default-logo.png";
const DEFAULT_DOCTOR_AVATAR =
  "https://images.unsplash.com/photo-1622253692010-333f2da6031d?w=400&auto=format&fit=crop&q=80";

function isDoctorRoleMock(role) {
  if (!role) return false;
  const r = role.trim().toLowerCase();
  const nonDoctor = ["nurse", "receptionist", "assistant", "technician", "pharmacist", "manager", "admin", "coordinator", "billing", "clerk", "attendant"];
  if (nonDoctor.some((kw) => r.includes(kw))) return false;
  return ["doctor", "physician", "surgeon", "consultant", "specialist", "dentist", "cardiologist", "pediatrician", "dermatologist", "gynecologist", "orthopedist", "psychiatrist", "md", "mbbs"].some((kw) => r.includes(kw));
}

function formatDateToYYYYMMDDLocal(d) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function loadTsModule(relPath, extraMocks = {}) {
  const source = readRel(relPath);
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const customRequire = (specifier) => {
    if (specifier in extraMocks) {
      return extraMocks[specifier];
    }
    if (specifier === "lucide-react") {
      return lucideReact;
    }
    if (specifier === "@/lib/api") {
      return {
        DEFAULT_CLINIC_LOGO,
        DEFAULT_DOCTOR_AVATAR,
        isDoctorRole: isDoctorRoleMock,
        getDoctorAppointments: async () => ({ items: [], total: 0 }),
      };
    }
    return nodeRequire(specifier);
  };

  const fn = new Function("exports", "require", "module", js);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

// Stub UI primitives used by DashboardShell & OverviewTab
const StubBrandLogo = ({ size }) =>
  React.createElement("span", { "data-testid": "brand-logo", "data-size": size }, "GoSmartClinic");

const StubCard = ({ children, className = "" }) =>
  React.createElement("div", { "data-testid": "card", className }, children);

const StubStatusBadge = ({ status, children }) =>
  React.createElement("span", { "data-testid": "status-badge", "data-status": status }, children);

const StubResponsiveGrid = ({ children }) =>
  React.createElement("div", { "data-testid": "responsive-grid" }, children);

const StubAdaptiveStack = ({ children }) =>
  React.createElement("div", { "data-testid": "adaptive-stack" }, children);

const StubAdaptiveDataView = ({ data = [], renderDesktopTable, renderMobileCard }) =>
  React.createElement(
    "div",
    { "data-testid": "adaptive-data-view" },
    renderDesktopTable ? renderDesktopTable() : null,
    data.map((item, i) =>
      React.createElement("div", { key: item.id || i }, renderMobileCard(item))
    )
  );

// Load real modules
const profileIdentityMod = loadTsModule("components/dashboard/profileIdentity.ts");
const {
  getInitials,
  sanitizePersonalEmail,
  resolveCustomAvatarUrl,
  resolveProfileIdentity,
} = profileIdentityMod;

const UserAvatar = loadTsModule("components/dashboard/UserAvatar.tsx").default;

const DashboardShell = loadTsModule("components/dashboard/DashboardShell.tsx", {
  "@/components/brand/BrandLogo": { __esModule: true, default: StubBrandLogo },
  "./UserAvatar": { __esModule: true, default: UserAvatar },
  "./profileIdentity": profileIdentityMod,
  "@/hooks/useBackHandler": { useBackHandler: () => {} },
}).default;

const OverviewTab = loadTsModule("components/dashboard/OverviewTab.tsx", {
  "./calendar/calendarUtils": { formatDateToYYYYMMDD: formatDateToYYYYMMDDLocal },
  "@/components/layout": {
    ResponsiveGrid: StubResponsiveGrid,
    AdaptiveStack: StubAdaptiveStack,
    AdaptiveDataView: StubAdaptiveDataView,
  },
  "@/components/ui/Card": { Card: StubCard },
  "@/components/ui/StatusBadge": { __esModule: true, default: StubStatusBadge },
}).default;

// ============================================================================
// Reusable Test Data Factories (Maintainable & Scalable)
// ============================================================================
const noop = () => {};

function makeOwnerDoctor(overrides = {}) {
  return {
    id: "doc-1",
    full_name: "Arjun Mehta",
    email: "arjun@apexclinic.com",
    speciality: "Cardiologist",
    user_type: "doctor",
    can_manage_staff: true,
    tenant: {
      id: "tenant-1",
      slug: "apex-clinic",
      clinic_name: "Apex Heart Clinic",
      clinic_logo_url: "https://cdn.example.com/apex-logo.png",
    },
    ...overrides,
  };
}

function makeStaffDoctor(overrides = {}) {
  return {
    id: "staff-doc-1",
    full_name: "Priya Sharma",
    username: "priya@apex.gosmartclinic.com",
    email: "priya.sharma@staff.clinic",
    role: "Staff Doctor",
    speciality: "Dermatologist",
    user_type: "staff",
    can_manage_staff: false,
    tenant: {
      id: "tenant-1",
      slug: "apex-clinic",
      clinic_name: "Apex Heart Clinic",
      clinic_logo_url: null,
    },
    ...overrides,
  };
}

function makeReceptionist(overrides = {}) {
  return {
    id: "staff-rec-1",
    full_name: "Neha Kapoor",
    username: "neha@apex.gosmartclinic.com",
    email: "neha@staff.clinic",
    role: "Receptionist",
    speciality: null,
    user_type: "staff",
    can_manage_staff: true,
    tenant: {
      id: "tenant-1",
      slug: "apex-clinic",
      clinic_name: "Apex Heart Clinic",
      clinic_logo_url: null,
    },
    ...overrides,
  };
}

function makeProfile(overrides = {}) {
  return {
    clinic_name: "Apex Heart Clinic",
    speciality: "Interventional Cardiology",
    avatar_url: "https://cdn.example.com/arjun.jpg",
    app_icon_url: "https://cdn.example.com/app-icon.png",
    ...overrides,
  };
}

function renderShell(props = {}) {
  return renderToStaticMarkup(
    React.createElement(
      DashboardShell,
      {
        doctor: makeOwnerDoctor(),
        profile: makeProfile(),
        activeTab: "overview",
        onTabChange: noop,
        onLogout: noop,
        enableAndroidBuild: false,
        ...props,
      },
      React.createElement("div", { "data-testid": "child-content" }, "Tab Body")
    )
  );
}

function renderOverview(props = {}) {
  return renderToStaticMarkup(
    React.createElement(OverviewTab, {
      doctor: makeOwnerDoctor(),
      profile: makeProfile(),
      onNavigateTab: noop,
      ...props,
    })
  );
}

// ============================================================================
// SUITE 1: profileIdentity.ts Unit Tests & Edge Cases
// ============================================================================
describe("profileIdentity.ts — Pure Identity & Edge-Case Resolution", () => {
  test("getInitials strips 'Dr.' honorific and handles single, multi-word, and empty names", () => {
    assert.equal(getInitials("Dr. Priya Sharma"), "PS");
    assert.equal(getInitials("dr.   Alice"), "AL");
    assert.equal(getInitials("Dr. A. P. J. Abdul Kalam"), "AK");
    assert.equal(getInitials("Neha"), "NE");
    assert.equal(getInitials("X"), "X");
    assert.equal(getInitials(""), "U");
    assert.equal(getInitials("   "), "U");
    assert.equal(getInitials(null), "U");
    assert.equal(getInitials(undefined), "U");
  });

  test("sanitizePersonalEmail filters synthetic @staff.clinic emails case-insensitively", () => {
    assert.equal(sanitizePersonalEmail("neha@staff.clinic"), null);
    assert.equal(sanitizePersonalEmail("  NEHA@STAFF.CLINIC  "), null);
    assert.equal(sanitizePersonalEmail(""), null);
    assert.equal(sanitizePersonalEmail(null), null);
    assert.equal(sanitizePersonalEmail("  dr.mehta@clinic.com "), "dr.mehta@clinic.com");
  });

  test("resolveCustomAvatarUrl rejects empty, DEFAULT_DOCTOR_AVATAR, and DEFAULT_CLINIC_LOGO", () => {
    assert.equal(resolveCustomAvatarUrl(null), null);
    assert.equal(resolveCustomAvatarUrl("   "), null);
    assert.equal(resolveCustomAvatarUrl(DEFAULT_DOCTOR_AVATAR), null);
    assert.equal(resolveCustomAvatarUrl(DEFAULT_CLINIC_LOGO), null);
    assert.equal(
      resolveCustomAvatarUrl("  https://cdn.example.com/avatar.png "),
      "https://cdn.example.com/avatar.png"
    );
  });

  test("resolveProfileIdentity resolves clinic owner with profile overrides", () => {
    const res = resolveProfileIdentity(makeOwnerDoctor(), makeProfile());
    assert.equal(res.isStaff, false);
    assert.equal(res.isStaffDoctor, false);
    assert.equal(res.displayName, "Arjun Mehta");
    assert.equal(res.initials, "AM");
    assert.equal(res.designation, "Clinic Admin • Interventional Cardiology");
    assert.equal(res.secondaryIdentifier, "arjun@apexclinic.com");
    assert.equal(res.avatarUrl, "https://cdn.example.com/arjun.jpg");
    assert.equal(res.clinicName, "Apex Heart Clinic");
    assert.equal(res.clinicLogo, "https://cdn.example.com/apex-logo.png");
  });

  test("resolveProfileIdentity avoids double 'Dr.' prefix for staff doctors", () => {
    const alreadyPrefixed = resolveProfileIdentity(
      makeStaffDoctor({ full_name: "Dr. Priya Sharma" }),
      null
    );
    assert.equal(alreadyPrefixed.displayName, "Dr. Priya Sharma");
    assert.equal(alreadyPrefixed.initials, "PS");

    const unprefixed = resolveProfileIdentity(
      makeStaffDoctor({ full_name: "Priya Sharma" }),
      null
    );
    assert.equal(unprefixed.displayName, "Dr. Priya Sharma");
    assert.equal(unprefixed.designation, "Staff Doctor • Dermatologist");
    assert.equal(unprefixed.secondaryIdentifier, "ID: priya@apex.gosmartclinic.com");
  });

  test("resolveProfileIdentity handles non-doctor staff & missing profile/tenant gracefully", () => {
    const rec = resolveProfileIdentity(
      makeReceptionist({
        full_name: "  ",
        username: null,
        email: "neha@staff.clinic",
        tenant: null,
      }),
      null
    );
    assert.equal(rec.isStaff, true);
    assert.equal(rec.isStaffDoctor, false);
    assert.equal(rec.displayName, "User");
    assert.equal(rec.secondaryIdentifier, "");
    assert.equal(rec.clinicName, "My Clinic");
    assert.equal(rec.clinicLogo, DEFAULT_CLINIC_LOGO);
  });

  test("resolveProfileIdentity falls back to owner's clinic name when tenant and profile are absent", () => {
    const ownerNoTenant = resolveProfileIdentity(
      makeOwnerDoctor({ tenant: null, email: null, speciality: null }),
      null
    );
    assert.equal(ownerNoTenant.clinicName, "Arjun Mehta's Clinic");
    assert.equal(ownerNoTenant.designation, "Clinic Admin");
    assert.equal(ownerNoTenant.clinicLogo, DEFAULT_CLINIC_LOGO);
  });
});

// ============================================================================
// SUITE 2: UserAvatar Runtime SSR Tests
// ============================================================================
describe("UserAvatar — Runtime SSR Rendering & Fallback", () => {
  test("renders <img> when src is provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(UserAvatar, {
        src: "https://cdn.example.com/doc.jpg",
        alt: "Dr. Priya",
        initials: "PS",
      })
    );
    assert.ok(html.includes("<img"));
    assert.ok(html.includes('src="https://cdn.example.com/doc.jpg"'));
    assert.ok(html.includes('alt="Dr. Priya"'));
  });

  test("renders initials fallback badge when src is null or empty", () => {
    for (const src of [null, undefined, ""]) {
      const html = renderToStaticMarkup(
        React.createElement(UserAvatar, {
          src,
          alt: "Neha Kapoor",
          initials: "NK",
        })
      );
      assert.ok(!html.includes("<img"), "Should not render <img> without src");
      assert.ok(html.includes('role="img"'));
      assert.ok(html.includes('aria-label="Neha Kapoor"'));
      assert.ok(html.includes(">NK<"));
    }
  });
});

// ============================================================================
// SUITE 3: DashboardShell Runtime SSR & RBAC Navigation Tests
// ============================================================================
describe("DashboardShell — RBAC Navigation, Accessibility & Edge Cases", () => {
  test("Clinic owner sees Overview, Appointments, Manage Staff, and Settings", () => {
    const html = renderShell({ doctor: makeOwnerDoctor(), activeTab: "overview" });
    assert.ok(html.includes("Overview"));
    assert.ok(html.includes("Appointments"));
    assert.ok(html.includes("Manage Staff"));
    assert.ok(html.includes("Settings"));
    assert.ok(html.includes("Tab Body"));
  });

  test("Staff with can_manage_staff=true sees Manage Staff but NOT Settings", () => {
    const html = renderShell({
      doctor: makeReceptionist({ can_manage_staff: true }),
      profile: null,
    });
    assert.ok(html.includes("Overview"));
    assert.ok(html.includes("Appointments"));
    assert.ok(html.includes("Manage Staff"));
    assert.ok(!html.includes(">Settings<"), "Staff must not see owner-only Settings tab");
  });

  test("Staff Doctor with can_manage_staff=false sees only Overview and Appointments", () => {
    const html = renderShell({
      doctor: makeStaffDoctor({ can_manage_staff: false }),
      profile: null,
    });
    assert.ok(html.includes("Overview"));
    assert.ok(html.includes("Appointments"));
    assert.ok(!html.includes("Manage Staff"), "Staff without permission must not see Manage Staff");
    assert.ok(!html.includes(">Settings<"), "Staff must not see Settings");
  });

  test("Active tab sets aria-current='page' while inactive tabs omit it", () => {
    const html = renderShell({ activeTab: "appointment" });
    const matches = html.match(/aria-current="page"/g) || [];
    // Rendered once in desktop sidebar and once in mobile bottom nav
    assert.equal(matches.length, 2, "Active tab should have aria-current='page' in desktop and mobile navs");
  });

  test("Header profile trigger exposes accessible menu attributes", () => {
    const html = renderShell();
    assert.ok(html.includes('aria-haspopup="true"'));
    assert.ok(html.includes('aria-expanded="false"'));
    assert.ok(html.includes('aria-label="Personal profile and clinic session menu"'));
  });

  test("Handles null profile and missing tenant without crashing", () => {
    const html = renderShell({
      doctor: makeOwnerDoctor({ tenant: null, full_name: "" }),
      profile: null,
    });
    assert.ok(html.includes("Admin"));
    assert.ok(html.includes("Clinic Admin"));
  });
});

// ============================================================================
// SUITE 4: OverviewTab Runtime SSR & Role-Boundary Copy Tests
// ============================================================================
describe("OverviewTab — Role-Specific Copy, KPI Cards & Empty/Loading States", () => {
  test("Clinic owner sees Practice Active badge, Admin Profile, and Operational Calendar", () => {
    const html = renderOverview({ doctor: makeOwnerDoctor(), profile: makeProfile() });
    assert.ok(html.includes("Practice Active"));
    assert.ok(html.includes("Welcome back, Arjun Mehta"));
    assert.ok(html.includes("Admin Profile"));
    assert.ok(html.includes("Operational Calendar"));
    assert.ok(html.includes("Today&#x27;s Appointments") || html.includes("Today's Appointments"));
    assert.ok(html.includes("Upcoming Booked"));
    assert.ok(html.includes("Completed"));
  });

  test("Staff Doctor sees 'Dr.' prefix, Assigned to You badge, and My Today's Appointments", () => {
    const html = renderOverview({ doctor: makeStaffDoctor(), profile: null });
    assert.ok(html.includes("Staff Doctor • Dermatologist"));
    assert.ok(html.includes("Welcome back, Dr. Priya Sharma"));
    assert.ok(html.includes("Assigned to You"));
    assert.ok(html.includes("My Today&#x27;s Appointments") || html.includes("My Today's Appointments"));
    assert.ok(html.includes("My Profile"));
    assert.ok(!html.includes("Admin Profile"));
  });

  test("Non-doctor staff (Receptionist) sees All Practitioners badge and Manage Appointments", () => {
    const html = renderOverview({ doctor: makeReceptionist(), profile: null });
    assert.ok(html.includes("Receptionist • Apex Heart Clinic"));
    assert.ok(html.includes("Welcome back, Neha Kapoor"));
    assert.ok(!html.includes("Dr. Neha Kapoor"), "Receptionist must not receive Dr. prefix");
    assert.ok(html.includes("All Practitioners"));
    assert.ok(html.includes("Manage Appointments"));
    assert.ok(html.includes("My Profile"));
  });

  test("Displays local YYYY-MM-DD date badge in Today's Appointments header", () => {
    const expectedDate = formatDateToYYYYMMDDLocal(new Date());
    const html = renderOverview();
    assert.ok(html.includes(expectedDate), `Expected local date ${expectedDate} in OverviewTab`);
  });
});

// ============================================================================
// SUITE 5: Maintainability, Scalability & AGENTS.md Contract Checks
// ============================================================================
describe("Maintainability, Scalability & AGENTS.md Contract Checks", () => {
  const shellSrc = readRel("components/dashboard/DashboardShell.tsx");
  const overviewSrc = readRel("components/dashboard/OverviewTab.tsx");

  test("OverviewTab uses O(1) page_size: 1 for BOOKED and COMPLETED KPI counts", () => {
    assert.ok(
      overviewSrc.includes('getDoctorAppointments({ status: "BOOKED", page_size: 1 })'),
      "BOOKED KPI must use page_size: 1 for O(1) payload"
    );
    assert.ok(
      overviewSrc.includes('getDoctorAppointments({ status: "COMPLETED", page_size: 1 })'),
      "COMPLETED KPI must use page_size: 1 for O(1) payload"
    );
  });

  test("OverviewTab uses Promise.allSettled for resilient partial KPI loading", () => {
    assert.ok(
      overviewSrc.includes("Promise.allSettled(["),
      "OverviewTab must use Promise.allSettled so one failed query does not block others"
    );
  });

  test("OverviewTab guards async state updates with isMounted cleanup", () => {
    assert.ok(
      overviewSrc.includes("let isMounted = true;") &&
        overviewSrc.includes("if (!isMounted) return;") &&
        overviewSrc.includes("isMounted = false;"),
      "OverviewTab useEffect must guard against unmount race conditions"
    );
  });

  test("OverviewTab uses canonical isDoctorRole() instead of fragile substring checks", () => {
    assert.ok(
      overviewSrc.includes("isDoctorRole(doctor.role)"),
      "OverviewTab must classify practitioners via canonical isDoctorRole()"
    );
    assert.ok(
      !overviewSrc.includes('.includes("doctor")'),
      "OverviewTab must not use fragile role.includes('doctor') checks"
    );
  });

  test("DashboardShell cleans up event listeners, scroll timeout, and body overflow on unmount", () => {
    assert.ok(
      shellSrc.includes('document.removeEventListener("mousedown", handleClickOutside)') &&
        shellSrc.includes('window.removeEventListener("keydown", handleKeyDown)'),
      "DashboardShell must remove click-outside and keydown listeners on cleanup"
    );
    assert.ok(
      shellSrc.includes("clearTimeout(scrollTimeoutRef.current)"),
      "DashboardShell must clear pending scroll timeout on unmount"
    );
    assert.ok(
      shellSrc.includes('document.body.style.overflow = ""'),
      "DashboardShell must restore body overflow on unmount/close"
    );
  });

  test("DashboardShell wires useBackHandler for mobile drawer and profile dropdown (Issue #127)", () => {
    assert.ok(
      shellSrc.includes("useBackHandler(isMobileMenuOpen") &&
        shellSrc.includes("useBackHandler(isProfileMenuOpen"),
      "DashboardShell must register back-button handlers for mobile overlays"
    );
  });
});

// ============================================================================
// SUMMARY
// ============================================================================
console.log(`\n============================================================`);
console.log(`🏁 DASHBOARD SHELL & OVERVIEW TEST SCORECARD`);
console.log(`============================================================`);
console.log(`  Total Tests : ${stats.total}`);
console.log(`  Passed      : ${stats.passed} (${stats.total ? Math.round((stats.passed / stats.total) * 100) : 0}%)`);
console.log(`  Failed      : ${stats.failed}`);
console.log(`  Suites      : ${stats.suites}`);
console.log(`============================================================\n`);

if (stats.failed > 0) {
  process.exit(1);
}
