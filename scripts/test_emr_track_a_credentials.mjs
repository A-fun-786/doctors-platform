#!/usr/bin/env node

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const root = process.cwd();
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

const readRel = (relPath) => fs.readFileSync(path.join(root, relPath), "utf8");

const apiTsSource = readRel("lib/api.ts");
const dashboardPageSource = readRel("app/dashboard/page.tsx");
const profileTabSource = readRel("components/dashboard/ProfileTab.tsx");
const profileTypesSource = readRel("components/dashboard/profile/types.ts");
const profileViewCardSource = readRel("components/dashboard/profile/ProfileViewCard.tsx");
const profileEditFormSource = readRel("components/dashboard/profile/ProfileEditForm.tsx");

function transpileCjs(source, jsx = false) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      ...(jsx ? { jsx: ts.JsxEmit.React } : {}),
      esModuleInterop: true,
    },
  }).outputText;
}

function loadApiModule() {
  const mod = { exports: {} };
  const fakeLogger = {
    api: () => {},
    warn: () => {},
    error: () => {},
    info: () => {},
    debug: () => {},
    getSessionId: () => "test-session",
  };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(apiTsSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadProfileModules() {
  const apiMod = loadApiModule();

  const loadWithStubs = (source, stubs) => {
    const mod = { exports: {} };
    const customRequire = (id) => {
      if (id in stubs) {
        const stub = stubs[id];
        if (stub && typeof stub === "object" && "default" in stub && stub.__esModule !== true) {
          throw new Error(`Stub "${id}" provides default export without __esModule: true`);
        }
        return stub;
      }
      if (id === "lucide-react") return lucideReact;
      if (id === "@/lib/api") return apiMod;
      return nodeRequire(id);
    };
    const fn = new Function("exports", "require", "module", transpileCjs(source, true));
    fn(mod.exports, customRequire, mod);
    return mod.exports;
  };

  const typesMod = loadWithStubs(profileTypesSource, {});
  const fakeCard = {
    __esModule: true,
    Card: ({ children, className }) => React.createElement("div", { className }, children),
    CardHeader: ({ children, className }) => React.createElement("div", { className }, children),
    CardTitle: ({ children, className }) => React.createElement("h2", { className }, children),
    CardDescription: ({ children, className }) => React.createElement("p", { className }, children),
  };
  const fakeUserAvatar = {
    __esModule: true,
    default: ({ alt, initials }) => React.createElement("div", { "data-avatar-alt": alt }, initials),
  };
  const fakeIdentity = {
    __esModule: true,
    getInitials: (name) => (name || "DR").slice(0, 2).toUpperCase(),
    resolveCustomAvatarUrl: (url) => url || null,
    sanitizePersonalEmail: (email) => email || "",
  };
  const fakeAvatarUploader = {
    __esModule: true,
    default: () => React.createElement("div", { "data-testid": "avatar-uploader" }),
  };
  const fakeStatusBanner = {
    __esModule: true,
    default: ({ message }) => React.createElement("div", { role: "status" }, message),
  };
  const fakeBufferedUpload = {
    __esModule: true,
    useBufferedImageUpload: () => ({
      pendingFile: null,
      previewUrl: null,
      selectFile: () => {},
      clearPending: () => {},
    }),
  };

  const ProfileViewCard = loadWithStubs(profileViewCardSource, {
    "../UserAvatar": fakeUserAvatar,
    "../profileIdentity": fakeIdentity,
    "./types": typesMod,
    "@/components/ui/Card": fakeCard,
  }).default;

  const ProfileEditForm = loadWithStubs(profileEditFormSource, {
    "./types": typesMod,
    "./AvatarUploader": fakeAvatarUploader,
  }).default;

  const ProfileTab = loadWithStubs(profileTabSource, {
    "@/hooks/useBufferedImageUpload": fakeBufferedUpload,
    "@/components/ui/StatusBanner": fakeStatusBanner,
    "./profile/ProfileViewCard": { __esModule: true, default: ProfileViewCard },
    "./profile/ProfileEditForm": { __esModule: true, default: ProfileEditForm },
  }).default;

  return { ProfileViewCard, ProfileEditForm, ProfileTab };
}

function getInterfaceMembers(sourceFile, interfaceName) {
  for (const stmt of sourceFile.statements) {
    if (ts.isInterfaceDeclaration(stmt) && stmt.name.text === interfaceName) {
      return new Set(
        stmt.members
          .filter((m) => ts.isPropertySignature(m) && m.name)
          .map((m) => m.name.text)
      );
    }
  }
  return null;
}

function getExportedTypeNames(sourceFile) {
  const names = new Set();
  for (const stmt of sourceFile.statements) {
    if (
      ts.isTypeAliasDeclaration(stmt) &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    ) {
      names.add(stmt.name.text);
    }
  }
  return names;
}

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

console.log("EMR Track A Phase 2: Contracts, Dashboard State & Profile Credentials");

check("AC-2.1: lib/api.ts exports EMR literal types and includes EMR + credential fields on all contracts", () => {
  const sf = ts.createSourceFile("lib/api.ts", apiTsSource, ts.ScriptTarget.ES2022, true);
  const exportedTypes = getExportedTypeNames(sf);
  for (const typeName of ["VitalsTempUnit", "RxPaperSize", "RxLetterheadMode"]) {
    assert(exportedTypes.has(typeName), `Missing exported type ${typeName}`);
  }

  const emrFields = [
    "timezone",
    "vitals_temp_unit",
    "rx_paper_size",
    "rx_letterhead_mode",
    "rx_letterhead_top_margin_mm",
  ];
  for (const iface of ["Tenant", "ClinicSettingsResponse", "ClinicSettingsUpdateRequest"]) {
    const members = getInterfaceMembers(sf, iface);
    assert(members, `Missing interface ${iface}`);
    for (const f of emrFields) {
      assert(members.has(f), `${iface} missing EMR field ${f}`);
    }
  }

  const credFields = ["qualification", "registration_number"];
  for (const iface of [
    "Doctor",
    "DoctorMeResponse",
    "DoctorProfileResponse",
    "DoctorProfileUpdateRequest",
    "StaffMember",
    "StaffMemberCreatePayload",
    "StaffMemberUpdatePayload",
  ]) {
    const members = getInterfaceMembers(sf, iface);
    assert(members, `Missing interface ${iface}`);
    for (const f of credFields) {
      assert(members.has(f), `${iface} missing credential field ${f}`);
    }
  }
});

check("AC-2.1: app/dashboard/page.tsx syncs credentials in handleProfileUpdated and EMR fields in handleClinicSettingsUpdated", () => {
  assert.match(
    dashboardPageSource,
    /handleClinicSettingsUpdated[\s\S]*?timezone:\s*updated\.timezone[\s\S]*?vitals_temp_unit:\s*updated\.vitals_temp_unit[\s\S]*?rx_paper_size:\s*updated\.rx_paper_size[\s\S]*?rx_letterhead_mode:\s*updated\.rx_letterhead_mode[\s\S]*?rx_letterhead_top_margin_mm:\s*updated\.rx_letterhead_top_margin_mm/,
    "handleClinicSettingsUpdated must sync all 5 EMR fields onto doctor.tenant"
  );
  assert.match(
    dashboardPageSource,
    /handleProfileUpdated[\s\S]*?qualification:\s*updated\.qualification[\s\S]*?registration_number:\s*updated\.registration_number/,
    "handleProfileUpdated must sync qualification and registration_number onto doctor"
  );
});

const { ProfileViewCard, ProfileEditForm, ProfileTab } = loadProfileModules();

check("AC-2.2: ProfileViewCard renders credentials for owners and read-only staff doctors, hides empty creds for non-doctor staff", () => {
  const ownerDoctor = {
    id: "doc-1",
    full_name: "Dr. Meera Iyer",
    email: "meera@clinic.com",
    onboarding_completed: true,
    auth_provider: "email",
    user_type: "doctor",
  };
  const ownerHtml = renderToStaticMarkup(
    React.createElement(ProfileViewCard, {
      doctor: ownerDoctor,
      fullName: "Dr. Meera Iyer",
      clinicName: "Care Clinic",
      location: "Bengaluru",
      speciality: "Cardiologist",
      qualification: "MBBS, DM (Cardiology)",
      registrationNumber: "KMC-44210",
      bio: "",
      phone: "+91 9876543210",
      avatarUrl: "/avatar.png",
      services: { appointment: true, video_consultation: false, medicine_inventory: false, lab_reports: false },
      onEditClick: () => {},
    })
  );
  assert(ownerHtml.includes("Qualification"));
  assert(ownerHtml.includes("MBBS, DM (Cardiology)"));
  assert(ownerHtml.includes("Registration Number"));
  assert(ownerHtml.includes("KMC-44210"));
  assert(ownerHtml.includes("Edit Profile"));

  const staffDoctorHtml = renderToStaticMarkup(
    React.createElement(ProfileTab, {
      doctor: {
        id: "staff-1",
        full_name: "Dr. Arjun Rao",
        email: null,
        username: "arjun.rao@care.example.com",
        role: "Doctor",
        user_type: "staff",
        speciality: "Pediatrician",
        qualification: "MBBS, MD (Pediatrics)",
        registration_number: "NMC-887766",
        onboarding_completed: true,
        auth_provider: "staff",
      },
      initialProfile: null,
      onProfileUpdated: () => {},
    })
  );
  assert(staffDoctorHtml.includes("data-avatar-alt"), "UserAvatar default-export stub must render under esModuleInterop");
  assert(staffDoctorHtml.includes("MBBS, MD (Pediatrics)"));
  assert(staffDoctorHtml.includes("NMC-887766"));
  assert(!staffDoctorHtml.includes("Edit Profile"), "Staff doctor ProfileTab view must stay read-only");

  const receptionistHtml = renderToStaticMarkup(
    React.createElement(ProfileTab, {
      doctor: {
        id: "staff-2",
        full_name: "Priya Nair",
        username: "priya@care.example.com",
        role: "Receptionist",
        user_type: "staff",
        qualification: null,
        registration_number: null,
        onboarding_completed: true,
        auth_provider: "staff",
      },
      initialProfile: null,
      onProfileUpdated: () => {},
    })
  );
  assert(!receptionistHtml.includes("Qualification"));
  assert(!receptionistHtml.includes("Registration Number"));
});

check("AC-2.2: ProfileEditForm renders Qualification (maxLength=120) and Registration Number (maxLength=80) with standard ergonomics", () => {
  const noop = () => {};
  const html = renderToStaticMarkup(
    React.createElement(ProfileEditForm, {
      fullName: "Dr. Meera Iyer",
      clinicName: "Care Clinic",
      location: "Bengaluru",
      speciality: "Cardiologist",
      qualification: "MBBS, MD",
      registrationNumber: "NMC-123456",
      bio: "",
      phone: "+91 9876543210",
      displayAvatar: "/avatar.png",
      services: { appointment: true, video_consultation: false, medicine_inventory: false, lab_reports: false },
      saving: false,
      onFullNameChange: noop,
      onClinicNameChange: noop,
      onLocationChange: noop,
      onSpecialityChange: noop,
      onQualificationChange: noop,
      onRegistrationNumberChange: noop,
      onBioChange: noop,
      onPhoneChange: noop,
      onToggleService: noop,
      onSelectAvatarFile: noop,
      onResetAvatar: noop,
      onCancel: noop,
      onSubmit: noop,
      onAvatarError: noop,
    })
  );

  assert(html.includes('data-testid="avatar-uploader"'), "AvatarUploader default-export stub must render under esModuleInterop");
  assert(html.includes("Qualification"));
  assert(html.includes("Registration Number"));
  assert(html.includes('maxLength="120"') || html.includes('maxlength="120"'));
  assert(html.includes('maxLength="80"') || html.includes('maxlength="80"'));
  assert(html.includes("e.g. MBBS, MD"));
  assert(html.includes("e.g. NMC-123456"));
  assert(html.includes("h-11 pl-11 pr-3.5"));
  assert(!html.includes("Speciality / Medical Qualifications"), "Speciality label should be clarified to Speciality");
});

check("AC-2.2: ProfileTab syncs, cancels/reverts, and submits trimmed qualification and registration_number", () => {
  assert.match(
    profileTabSource,
    /initialProfile\?\.qualification\s*\?\?\s*doctor\.qualification\s*\?\?\s*""/,
    "ProfileTab must resolve qualification with doctor fallback (Patch P3)"
  );
  assert.match(
    profileTabSource,
    /initialProfile\?\.registration_number\s*\?\?\s*doctor\.registration_number\s*\?\?\s*""/,
    "ProfileTab must resolve registrationNumber with doctor fallback (Patch P3)"
  );
  assert.match(
    profileTabSource,
    /handleCancelEdit[\s\S]*?setQualification\(initialProfile\?\.qualification\s*\?\?\s*doctor\.qualification\s*\?\?\s*""\)[\s\S]*?setRegistrationNumber\(\s*initialProfile\?\.registration_number\s*\?\?\s*doctor\.registration_number\s*\?\?\s*""\s*\)/,
    "handleCancelEdit must revert qualification and registrationNumber"
  );
  assert.match(
    profileTabSource,
    /updateDoctorProfile\(\{[\s\S]*?qualification:\s*qualification\.trim\(\),[\s\S]*?registration_number:\s*registrationNumber\.trim\(\),/,
    "handleSaveProfile must send trimmed qualification and registration_number (allowing '' to clear)"
  );
});

console.log(`Scorecard: ${passed}/${total} checks passed`);
