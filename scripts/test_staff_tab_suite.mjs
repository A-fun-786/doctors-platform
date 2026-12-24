import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const root = process.cwd();
const staffUtilsSrc = fs.readFileSync(path.join(root, "lib/staffUtils.ts"), "utf8");
const staffTabSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffTab.tsx"), "utf8");
const portalCardSrc = fs.readFileSync(path.join(root, "components/dashboard/PortalLoginAccessCard.tsx"), "utf8");

// Transpile lib/staffUtils.ts for runtime unit & scalability tests
const jsCode = ts.transpileModule(staffUtilsSrc, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;

const staffUtils = await import(
  "data:text/javascript;base64," + Buffer.from(jsCode).toString("base64")
);

const {
  STAFF_ROLE_OPTIONS,
  STAFF_SPECIALITY_OPTIONS,
  formatINR,
  parseSalaryRupeesToPaise,
  derivePreviewUsername,
  getEmailWarning,
  validatePhoneAndEmail,
  computeStaffFilterCounts,
  filterStaffMembers,
  isStaffMemberDirty,
} = staffUtils;

// Mirror canonical isDoctorRole from lib/api.ts for isolated unit testing
const isDoctorRole = (role) => {
  const normalized = (role || "").trim().toLowerCase();
  if (!normalized) return false;
  if (normalized === "doctor") return true;
  if (normalized.startsWith("dr.") || normalized.startsWith("dr ")) return true;
  return /\bdoctor\b/.test(normalized) || normalized.includes("specialist") || normalized.includes("surgeon") || normalized.includes("physician");
};

let passed = 0;
let total = 0;
function check(name, fn) {
  total++;
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log("StaffTab & staffUtils: Best Practices, Scalability, Maintainability & Edge Cases");

check("Maintainability: StaffTab.tsx delegates pure logic to @/lib/staffUtils and uses canonical isDoctorRole", () => {
  assert(staffTabSrc.includes('from "@/lib/staffUtils"'));
  assert(staffTabSrc.includes("computeStaffFilterCounts(staffList, isDoctorRole)"));
  assert(staffTabSrc.includes("filterStaffMembers(staffList, searchQuery, quickFilter, isDoctorRole)"));
  assert(staffTabSrc.includes("parseSalaryRupeesToPaise(staffForm.base_salary_rupees)"));
  assert(!staffTabSrc.includes("staffList.filter((s)"), "Expected no redundant inline staffList.filter() calls in StaffTab.tsx");
});

check("Best Practices: StaffTab.tsx uses accessible alerts, safe clipboard handling, and User ID format guard", () => {
  assert(staffTabSrc.includes('role="alert"'));
  assert(staffTabSrc.includes('role="status"'));
  assert(staffTabSrc.includes('aria-live="polite"'));
  assert(staffTabSrc.includes("navigator.clipboard?.writeText"));
  assert(staffTabSrc.includes("suggestStaffUsername"));
  assert(STAFF_ROLE_OPTIONS.includes("Doctor"));
  assert(STAFF_SPECIALITY_OPTIONS.includes("General Physician"));
});

check("PortalLoginAccessCard: shared between Add/Edit Staff with preview, accordion, ergonomics & '@' guard", () => {
  assert(staffTabSrc.includes('from "./PortalLoginAccessCard"'));
  assert(staffTabSrc.includes('<PortalLoginAccessCard'));
  assert(portalCardSrc.includes('data-testid="portal-login-access-card"'));
  assert(portalCardSrc.includes("Configured"));
  assert(portalCardSrc.includes("Grant Portal Login Access"));
  assert(portalCardSrc.includes("Allow staff member to sign in at /login with their Staff User ID"));
  assert(!portalCardSrc.includes("sign in and log in"));
  assert(portalCardSrc.includes("Preview Username"));
  assert(portalCardSrc.includes("One-Time Code Setup"));
  assert(portalCardSrc.includes("aria-expanded={isCodeSetupExpanded}"));
  assert(portalCardSrc.includes("h-10 pl-11 pr-3.5"));
  assert(portalCardSrc.includes('username.trim().startsWith("@")'));
  assert.match(
    staffTabSrc,
    /onToggleCanLogin=\{\(next\)\s*=>\s*setStaffForm\(\(prev\)\s*=>/
  );
  assert.match(
    staffTabSrc,
    /onUsernameChange=\{\(value\)\s*=>\s*\{[\s\S]*?setAddUsernameManual[\s\S]*?setStaffForm\(\(prev\)\s*=>/
  );
  assert.match(
    staffTabSrc,
    /onToggleCanLogin=\{\(next\)\s*=>\s*setEditingStaff\(\(prev\)\s*=>/
  );
  assert.match(
    staffTabSrc,
    /onUsernameChange=\{\(value\)\s*=>\s*setEditingStaff\(\(prev\)\s*=>/
  );
});

const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

function loadPortalLoginAccessCard() {
  const js = ts.transpileModule(portalCardSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const fakeApi = {
    getClientTenantBaseDomain: () => "gosmartclinic.com",
    buildClinicSubdomainUrl: (slug, p = "/") => `https://${slug}.gosmartclinic.com${p}`,
  };
  const customRequire = (specifier) => {
    if (specifier === "@/lib/staffUtils") return staffUtils;
    if (specifier === "@/lib/api") return fakeApi;
    if (specifier === "lucide-react") return lucideReact;
    return nodeRequire(specifier);
  };

  const fn = new Function("exports", "require", "module", js);
  fn(mod.exports, customRequire, mod);
  return mod.exports.default;
}

const PortalLoginAccessCard = loadPortalLoginAccessCard();

check("PortalLoginAccessCard Runtime: renders add/edit states, clean copy, auto-generated preview, and '@' alert", () => {
  const noop = () => {};

  const disabledHtml = renderToStaticMarkup(
    React.createElement(PortalLoginAccessCard, {
      mode: "add",
      canLogin: false,
      onToggleCanLogin: noop,
      username: "",
      onUsernameChange: noop,
      fullName: "Dr. Rajesh Sharma",
    })
  );
  assert(disabledHtml.includes("Allow staff member to sign in at /login with their Staff User ID"));
  assert(disabledHtml.includes('aria-checked="false"'));
  assert(!disabledHtml.includes("One-Time Code Setup"));

  const addEnabledHtml = renderToStaticMarkup(
    React.createElement(PortalLoginAccessCard, {
      mode: "add",
      canLogin: true,
      onToggleCanLogin: noop,
      username: "",
      onUsernameChange: noop,
      fullName: "Dr. Rajesh Sharma",
    })
  );
  assert(addEnabledHtml.includes('aria-checked="true"'));
  assert(addEnabledHtml.includes("Configured"));
  assert(addEnabledHtml.includes("e.g. rajesh.sharma"));
  assert(addEnabledHtml.includes("(Optional)"));
  assert(addEnabledHtml.includes("One-Time Code Setup"));

  const editInvalidHtml = renderToStaticMarkup(
    React.createElement(PortalLoginAccessCard, {
      mode: "edit",
      canLogin: true,
      onToggleCanLogin: noop,
      username: "@rajesh",
      onUsernameChange: noop,
      fullName: "Dr. Rajesh Sharma",
    })
  );
  assert(editInvalidHtml.includes('aria-invalid="true"'));
  assert(editInvalidHtml.includes('role="alert"'));
  assert(editInvalidHtml.includes("cannot start with &#x27;@&#x27;"));
});

check("Edge Cases: formatINR handles positive, zero, negative, NaN, and Infinity", () => {
  assert.equal(formatINR(5000000), "₹50,000");
  assert.equal(formatINR(0), "₹0");
  assert.equal(formatINR(-1000), "₹0");
  assert.equal(formatINR(Number.NaN), "₹0");
  assert.equal(formatINR(Number.POSITIVE_INFINITY), "₹0");
});

check("Edge Cases: parseSalaryRupeesToPaise safely parses and clamps invalid/negative inputs", () => {
  assert.equal(parseSalaryRupeesToPaise("50000"), 5000000);
  assert.equal(parseSalaryRupeesToPaise(" 1234.56 "), 123456);
  assert.equal(parseSalaryRupeesToPaise(""), 0);
  assert.equal(parseSalaryRupeesToPaise(null), 0);
  assert.equal(parseSalaryRupeesToPaise(undefined), 0);
  assert.equal(parseSalaryRupeesToPaise("not-a-number"), 0);
  assert.equal(parseSalaryRupeesToPaise("-500"), 0);
  assert.equal(parseSalaryRupeesToPaise(Number.POSITIVE_INFINITY), 0);
});

function withProdDomainEnv(fn) {
  const keys = ["NODE_ENV", "NEXT_PUBLIC_TENANT_BASE_DOMAIN", "NEXT_PUBLIC_BRAND_NAME"];
  const snapshot = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
    delete process.env.NEXT_PUBLIC_BRAND_NAME;
    process.env.NODE_ENV = "production";
    return fn();
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

check("Edge Cases: derivePreviewUsername strips honorifics and handles single/multi/empty names", () => {
  withProdDomainEnv(() => {
    assert.equal(derivePreviewUsername("Dr. Rajesh Sharma", "City Care Clinic"), "rajesh.sharma@citycareclinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername("Nurse Priya", "City Care"), "priya@citycare.gosmartclinic.com");
    assert.equal(derivePreviewUsername("John Robert Doe"), "john.doe@clinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername("Ananya"), "ananya@clinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername(""), "username@clinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername("   "), "username@clinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername("---"), "staff@clinic.gosmartclinic.com");
    assert.equal(derivePreviewUsername("Dr."), "dr@clinic.gosmartclinic.com");
  });
});

check("Edge Cases: getEmailWarning & validatePhoneAndEmail treat email as optional and validate formats", () => {
  assert.equal(getEmailWarning(""), null);
  assert.equal(getEmailWarning("   "), null);
  assert.equal(getEmailWarning(null), null);
  assert.equal(getEmailWarning("clinic.staff@example.com"), null);
  assert.notEqual(getEmailWarning("invalid-email"), null);

  const mockPhoneValidator = (phone) => (phone === "bad" ? "Invalid phone" : null);
  assert.equal(validatePhoneAndEmail("bad", "invalid-email", mockPhoneValidator), "Invalid phone");
  assert.notEqual(validatePhoneAndEmail("+91 9876543210", "bad-email", mockPhoneValidator), null);
  assert.equal(validatePhoneAndEmail("+91 9876543210", "", mockPhoneValidator), null);
});

check("Unit: computeStaffFilterCounts & filterStaffMembers handle null fields and combined filters", () => {
  const sample = [
    { id: "1", full_name: "Dr. A Sharma", username: "a.sharma", role: "Doctor", phone: "+91 9876543210", email: null, status: "active", can_login: true },
    { id: "2", full_name: "Priya Nair", username: null, role: "Receptionist", phone: null, email: "priya@clinic.in", status: "active", can_login: false },
    { id: "3", full_name: "Dr. B Verma", username: "b.verma", role: "Senior Surgeon", phone: "+91 9876500000", email: "b@clinic.in", status: "on_leave", can_login: true },
  ];

  const counts = computeStaffFilterCounts(sample, isDoctorRole);
  assert.deepStrictEqual(counts, { all: 3, doctors: 2, active: 2, portal: 2 });

  assert.equal(filterStaffMembers(sample, "priya@clinic.in", "all", isDoctorRole).length, 1);
  assert.equal(filterStaffMembers(sample, "verma", "doctors", isDoctorRole).length, 1);
  assert.equal(filterStaffMembers(sample, "verma", "active", isDoctorRole).length, 0);
  assert.equal(filterStaffMembers(sample, "", "portal", isDoctorRole).length, 2);
  assert.equal(filterStaffMembers([], "anything", "all", isDoctorRole).length, 0);
});

check("Unit: isStaffMemberDirty detects real edits and ignores whitespace-only/no-op edits", () => {
  const original = {
    id: "1",
    full_name: "Dr. A Sharma",
    role: "Doctor",
    speciality: "Cardiologist",
    phone: "+91 9876543210",
    email: "a@clinic.in",
    status: "active",
    employment_type: "full_time",
    base_salary_paise: 5000000,
    emergency_contact: "",
    notes: "",
    can_login: true,
    username: "a.sharma",
  };

  assert.equal(isStaffMemberDirty(null, original, "", ""), false);
  assert.equal(isStaffMemberDirty(original, undefined, "", ""), false);
  assert.equal(isStaffMemberDirty({ ...original, full_name: "  Dr. A Sharma  " }, original, "", ""), false);
  assert.equal(isStaffMemberDirty({ ...original, qualification: "  MBBS  ", registration_number: "  NMC-12  " }, { ...original, qualification: "MBBS", registration_number: "NMC-12" }, "", ""), false);
  assert.equal(isStaffMemberDirty({ ...original, qualification: "MBBS, MD" }, { ...original, qualification: "MBBS" }, "", ""), true);
  assert.equal(isStaffMemberDirty({ ...original, qualification: "" }, { ...original, qualification: "MBBS" }, "", ""), true);
  assert.equal(isStaffMemberDirty({ ...original, registration_number: "NMC-999" }, { ...original, registration_number: null }, "", ""), true);
  assert.equal(isStaffMemberDirty({ ...original }, original, "", "NewPass123!"), true);
  assert.equal(isStaffMemberDirty({ ...original, role: "Other" }, original, "Physiotherapist", ""), true);
  assert.equal(isStaffMemberDirty({ ...original, base_salary_paise: 6000000 }, original, "", ""), true);
});

check("Scalability: computeStaffFilterCounts and filterStaffMembers process 5,000 staff records in < 100ms", () => {
  const largeRoster = Array.from({ length: 5000 }, (_, i) => ({
    id: `staff-${i}`,
    full_name: i % 3 === 0 ? `Dr. Member ${i}` : `Staff Member ${i}`,
    username: `member.${i}`,
    role: i % 3 === 0 ? "Doctor" : "Receptionist",
    phone: `+91 98765${String(i).padStart(5, "0")}`,
    email: `member${i}@clinic.test`,
    status: i % 5 === 0 ? "on_leave" : "active",
    can_login: i % 2 === 0,
  }));

  const t0 = performance.now();
  const counts = computeStaffFilterCounts(largeRoster, isDoctorRole);
  const filtered = filterStaffMembers(largeRoster, "member.499", "portal", isDoctorRole);
  const elapsedMs = performance.now() - t0;

  assert.equal(counts.all, 5000);
  assert(filtered.length >= 1);
  assert(elapsedMs < 100, `Expected < 100ms for 5,000 records, took ${elapsedMs.toFixed(2)}ms`);
});

check("Issue #108: derivePreviewUsername handles honorifics, truncation, and length bounds", () => {
  withProdDomainEnv(() => {
    assert.strictEqual(derivePreviewUsername("Dr. John Doe", "Apollo Heart Clinic"), "john.doe@apolloheartclinic.gosmartclinic.com");
    assert.strictEqual(derivePreviewUsername("A B", "LifeCare"), "a.b@lifecare.gosmartclinic.com");
    assert.strictEqual(derivePreviewUsername("..."), "staff@clinic.gosmartclinic.com");
    const longPreview = derivePreviewUsername("VeryLongFirstNameExceedingThirtyChars VeryLongLastNameExceedingThirtyChars", "VeryLongClinicNameExceedingThirtyChars");
    assert(longPreview.length >= 3 && longPreview.length <= 150, `Expected 3..150 chars, got ${longPreview.length}`);
    assert(longPreview.endsWith(".gosmartclinic.com"));
  });
});

check("AC-2.3: StaffTab conditionally renders, clears on role switch, submits, and displays doctor credentials", () => {
  assert(staffTabSrc.includes("DoctorCredentialFields"));
  assert(staffTabSrc.includes("maxLength={120}"));
  assert(staffTabSrc.includes("maxLength={80}"));
  assert(staffTabSrc.includes("h-10 pl-11 pr-3.5"));
  // Verify create role select and custom_role input clear credentials when switching to non-doctor
  const createClearMatches = staffTabSrc.match(
    /qualification:\s*isDoc\s*\?\s*staffForm\.qualification\s*:\s*"",\s*registration_number:\s*isDoc\s*\?\s*staffForm\.registration_number\s*:\s*"",/g
  );
  assert(
    createClearMatches && createClearMatches.length === 2,
    "Create modal role select and custom_role input must both clear qualification and registration_number on non-doctor role switch"
  );
  // Verify edit role select and editCustomRole input clear credentials when switching to non-doctor
  const editClearMatches = staffTabSrc.match(
    /qualification:\s*isDoc\s*\?\s*\(editingStaff\.qualification\s*\|\|\s*""\)\s*:\s*"",\s*registration_number:\s*isDoc\s*\?\s*\(editingStaff\.registration_number\s*\|\|\s*""\)\s*:\s*"",/g
  );
  assert(
    editClearMatches && editClearMatches.length === 2,
    "Edit modal role select and editCustomRole input must both clear qualification and registration_number on non-doctor role switch"
  );
  assert.match(
    staffTabSrc,
    /createStaffMember\(\{[\s\S]*?qualification:\s*isDoc\s*\?\s*\(staffForm\.qualification\.trim\(\)\s*\|\|\s*null\)\s*:\s*null,[\s\S]*?registration_number:\s*isDoc\s*\?\s*\(staffForm\.registration_number\.trim\(\)\s*\|\|\s*null\)\s*:\s*null,/,
    "createStaffMember must send trimmed credentials or null for non-doctors"
  );
  assert.match(
    staffTabSrc,
    /updateStaffMember\(editingStaff\.id,\s*\{[\s\S]*?qualification:\s*isDoc\s*\?\s*\(editingStaff\.qualification\?\.trim\(\)\s*\|\|\s*null\)\s*:\s*null,[\s\S]*?registration_number:\s*isDoc\s*\?\s*\(editingStaff\.registration_number\?\.trim\(\)\s*\|\|\s*null\)\s*:\s*null,/,
    "updateStaffMember must send trimmed credentials or null for non-doctors"
  );
  assert.match(
    staffTabSrc,
    /isDoctorRole\(selectedStaff\.role\)[\s\S]*?selectedStaff\.qualification[\s\S]*?selectedStaff\.registration_number/,
    "Staff detail drawer must display qualification and registration_number for doctor roles"
  );
});

console.log(`Scorecard: ${passed}/${total} checks passed`);
