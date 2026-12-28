#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const root = process.cwd();
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

function loadComponent(relPath, mocks = {}) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id in mocks) return mocks[id];
    if (id === "lucide-react") return lucideReact;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log("============================================================");
console.log("Subdomain Auth, Handoff, Settings Rename & Build Guard Suite");
console.log("============================================================");

check("SubdomainLoginForm renders clinic monogram/logo, dynamic BRAND_CONFIG, brand-* tokens, two role tabs, Staff reset link, no Google on Staff, no signup link", () => {
  const apiMock = {
    ApiError: class ApiError extends Error {},
    buildApexDomainUrl: (p) => `https://testmedclinic.com${p}`,
    getClientTenantBaseDomain: () => "testmedclinic.com",
    loginWithEmail: async () => ({}),
  };
  const nextNavMock = {
    useRouter: () => ({ replace: () => {} }),
    useSearchParams: () => ({ get: () => null }),
  };
  const nextLinkMock = {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
  };
  const redirectHookMock = { useRedirectIfAuthenticated: () => ({ redirecting: false }) };
  const brandConfigMock = {
    BRAND_CONFIG: {
      name: "TestMed Clinic",
      poweredBy: "Powered by TestMed Clinic",
      formatMetaTitle: (t) => (t ? `${t} - TestMed Clinic` : "TestMed Clinic"),
    },
  };
  const loggerMock = { logger: { action: () => {}, warn: () => {}, error: () => {}, info: () => {} } };

  const mod = loadComponent("components/auth/SubdomainLoginForm.tsx", {
    "@/lib/api": apiMock,
    "next/navigation": nextNavMock,
    "next/link": nextLinkMock,
    "@/hooks/useRedirectIfAuthenticated": redirectHookMock,
    "@/config/brand.config": brandConfigMock,
    "@/lib/logger": loggerMock,
  });

  const htmlMonogram = renderToStaticMarkup(
    React.createElement(mod.default, {
      clinicSlug: "apollo-care",
      clinicName: "Apollo Care",
      clinicLogoUrl: null,
    })
  );
  assert.ok(htmlMonogram.includes("Apollo Care"), "Clinic name should render");
  assert.ok(htmlMonogram.includes("AC"), "Initials monogram fallback should render when logo missing");
  assert.ok(htmlMonogram.includes("Powered by TestMed Clinic"), "Dynamic BRAND_CONFIG.poweredBy badge expected");
  assert.ok(!htmlMonogram.includes("GoSmartClinic"), "Must not hardcode GoSmartClinic in rendered HTML");
  assert.ok(htmlMonogram.includes('href="/staff/reset-password"'), "Staff tab must link to reset password");
  assert.ok(!htmlMonogram.includes("Continue with Google"), "Staff default tab must not show Google Sign-In");
  assert.ok(!htmlMonogram.includes('href="/register"'), "Subdomain login must never include signup/register link");
  assert.ok(htmlMonogram.includes("bg-hospital-surface"), "Must use hospital-surface canvas token");
  assert.ok(htmlMonogram.includes("bg-brand-600"), "Must use brand-600 primary CTA token");
  assert.ok(htmlMonogram.includes("var(--hospital-border)"), "Must use --hospital-border CSS token for dot grid");
  assert.ok(!/(emerald-|teal-|cyan-|#e2e8f0)/.test(htmlMonogram), "Rendered SubdomainLoginForm must contain zero emerald/teal/cyan/#e2e8f0 tokens");

  const src = fs.readFileSync(path.join(root, "components/auth/SubdomainLoginForm.tsx"), "utf8");
  assert.ok(src.includes("CLINIC_ADDRESS_CHANGED"), "Must handle old-slug address-changed notice");
  assert.ok(src.includes("google_target"), "Owner tab Google CTA must target apex ?google_target={slug}");
  assert.ok(src.includes("/auth/forgot-password"), "Owner tab must link to apex forgot-password");
  assert.ok(!/(emerald-|teal-|cyan-|#e2e8f0|GoSmartClinic)/.test(src), "SubdomainLoginForm source must have zero hardcoded brand/palette tokens");
});

check("HandoffRedeemView scrubs #code immediately, uses dynamic BRAND_CONFIG in both modes, and falls back to /auth/me once", () => {
  const handoffSrc = fs.readFileSync(path.join(root, "components/auth/HandoffRedeemView.tsx"), "utf8");
  const brandConfigMock = {
    BRAND_CONFIG: {
      name: "TestMed Clinic",
      poweredBy: "Powered by TestMed Clinic",
    },
  };
  const mod = loadComponent("components/auth/HandoffRedeemView.tsx", {
    "next/link": { __esModule: true, default: ({ href, children }) => React.createElement("a", { href }, children) },
    "next/navigation": { useRouter: () => ({ replace: () => {} }) },
    "@/config/brand.config": brandConfigMock,
    "@/lib/api": {
      buildApexDomainUrl: (p) => `https://testmedclinic.com${p}`,
      getOptionalCurrentDoctor: async () => null,
      redeemAuthHandoff: async () => ({}),
    },
  });

  assert.equal(mod.extractHashCode("#code=abc123&other=1"), "abc123");
  assert.equal(mod.extractHashCode(""), null);

  const htmlTenantDefault = renderToStaticMarkup(
    React.createElement(mod.default, { mode: "tenant", clinicName: "", clinicLogoUrl: null })
  );
  assert.ok(htmlTenantDefault.includes("Signing you into your clinic"), "Tenant mode with empty clinicName must fall back to 'your clinic'");
  assert.ok(!htmlTenantDefault.includes("TestMed Clinic"), "Tenant mode must not leak platform brand as clinic name");
  assert.ok(htmlTenantDefault.includes("bg-hospital-surface") && htmlTenantDefault.includes("text-brand-600"));

  const htmlOwnerPortal = renderToStaticMarkup(
    React.createElement(mod.default, { mode: "owner_portal", clinicName: null, clinicLogoUrl: null })
  );
  assert.ok(htmlOwnerPortal.includes("Signing you into TestMed Clinic"), "Owner portal mode must render dynamic BRAND_CONFIG.name");
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(htmlOwnerPortal), "HandoffRedeemView HTML must contain zero emerald/teal/cyan/GoSmartClinic");

  // Render error branch via mocked useState("error") to verify DOM output of BRAND_CONFIG.name, poweredBy, and brand-* tokens
  const errorMod = loadComponent("components/auth/HandoffRedeemView.tsx", {
    react: {
      ...React,
      __esModule: true,
      default: React,
      useState: () => ["error", () => {}],
      useRef: (init) => ({ current: init }),
      useEffect: () => {},
    },
    "next/link": { __esModule: true, default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children) },
    "next/navigation": { useRouter: () => ({ replace: () => {} }) },
    "@/config/brand.config": brandConfigMock,
    "@/lib/api": {
      buildApexDomainUrl: (p) => `https://testmedclinic.com${p}`,
      getOptionalCurrentDoctor: async () => null,
      redeemAuthHandoff: async () => ({}),
    },
  });
  const htmlTenantError = renderToStaticMarkup(
    React.createElement(errorMod.default, { mode: "tenant", clinicName: "Apollo Care", clinicLogoUrl: null })
  );
  assert.ok(htmlTenantError.includes("Return to Portal"), "Tenant error card must link back to Portal");
  assert.ok(htmlTenantError.includes("Log in here"), "Tenant error card must link to clinic login");
  assert.ok(htmlTenantError.includes("Powered by TestMed Clinic"), "Tenant error card must render dynamic BRAND_CONFIG.poweredBy");
  assert.ok(htmlTenantError.includes("bg-brand-600") && htmlTenantError.includes("bg-hospital-surface"));
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(htmlTenantError), "Tenant error HTML must have zero hardcoded brand/palette tokens");

  const htmlOwnerError = renderToStaticMarkup(
    React.createElement(errorMod.default, { mode: "owner_portal", clinicName: null, clinicLogoUrl: null })
  );
  assert.ok(htmlOwnerError.includes("Log in to TestMed Clinic"), "Owner portal error card must render dynamic BRAND_CONFIG.name");
  assert.ok(htmlOwnerError.includes("Powered by TestMed Clinic"), "Owner portal error card must render dynamic BRAND_CONFIG.poweredBy");
  assert.ok(htmlOwnerError.includes("bg-brand-600") && htmlOwnerError.includes("text-brand-600"));
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(htmlOwnerError), "Owner portal error HTML must have zero hardcoded brand/palette tokens");

  const replaceIdx = handoffSrc.indexOf("window.history.replaceState");
  const redeemIdx = handoffSrc.indexOf("redeemAuthHandoff(code)");
  assert.ok(replaceIdx !== -1 && redeemIdx !== -1 && replaceIdx < redeemIdx, "Must strip #code before redeem request");
  assert.ok(handoffSrc.includes("getOptionalCurrentDoctor()"), "Must probe /auth/me once on 401/missing code");
  assert.ok(handoffSrc.includes("Your sign-in link expired or is no longer valid."));
  assert.ok(handoffSrc.includes("Return to Portal"));
  assert.ok(handoffSrc.includes("Log in here"));
  assert.ok(handoffSrc.includes("Log in to {BRAND_CONFIG.name}"));
  assert.ok(handoffSrc.includes("{BRAND_CONFIG.poweredBy}"));
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(handoffSrc), "HandoffRedeemView source must have zero hardcoded brand/palette tokens");
});

check("SuspendedDashboardView and 7 subdomain App Router pages use BRAND_CONFIG and theme tokens without hardcoded literals", () => {
  const brandConfigMock = {
    BRAND_CONFIG: {
      name: "TestMed Clinic",
      poweredBy: "Powered by TestMed Clinic",
      formatMetaTitle: (t) => (t ? `${t} - TestMed Clinic` : "TestMed Clinic"),
    },
  };
  const suspMod = loadComponent("components/auth/SuspendedDashboardView.tsx", {
    "@/config/brand.config": brandConfigMock,
    "@/lib/api": {
      buildApexDomainUrl: (p) => `https://testmedclinic.com${p}`,
      getOptionalCurrentDoctor: async () => null,
    },
  });
  const htmlChecking = renderToStaticMarkup(
    React.createElement(suspMod.default, { clinicName: "Apollo Care" })
  );
  assert.ok(htmlChecking.includes("bg-hospital-surface"), "SuspendedDashboardView must use bg-hospital-surface");
  assert.ok(htmlChecking.includes("text-brand-600"), "SuspendedDashboardView spinner must use text-brand-600");
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(htmlChecking));

  // Render post-check suspended card branch via mocked useState(false) to verify DOM output of BRAND_CONFIG.name and brand-* tokens
  const suspCardMod = loadComponent("components/auth/SuspendedDashboardView.tsx", {
    react: {
      ...React,
      __esModule: true,
      default: React,
      useState: () => [false, () => {}],
      useEffect: () => {},
    },
    "@/config/brand.config": brandConfigMock,
    "@/lib/api": {
      buildApexDomainUrl: (p) => `https://testmedclinic.com${p}`,
      getOptionalCurrentDoctor: async () => null,
    },
  });
  const htmlSuspendedCard = renderToStaticMarkup(
    React.createElement(suspCardMod.default, { clinicName: "Apollo Care" })
  );
  assert.ok(htmlSuspendedCard.includes("Apollo Care"), "Suspended card must render clinicName");
  assert.ok(htmlSuspendedCard.includes("Service not available"), "Suspended card must render suspended heading");
  assert.ok(htmlSuspendedCard.includes("Clinic Owner? Manage account on TestMed Clinic"), "Suspended card must render dynamic BRAND_CONFIG.name");
  assert.ok(htmlSuspendedCard.includes("bg-hospital-surface") && htmlSuspendedCard.includes("text-brand-700"));
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(htmlSuspendedCard), "Suspended card HTML must have zero hardcoded brand/palette tokens");

  const suspSrc = fs.readFileSync(path.join(root, "components/auth/SuspendedDashboardView.tsx"), "utf8");
  assert.ok(suspSrc.includes("Clinic Owner? Manage account on {BRAND_CONFIG.name}"));
  assert.ok(suspSrc.includes("text-brand-700 hover:text-brand-800"));
  assert.ok(!/(emerald-|teal-|cyan-|GoSmartClinic)/.test(suspSrc));

  const routePages = [
    "app/apex-dashboard-not-found/page.tsx",
    "app/tenant-not-found/page.tsx",
    "app/onboarding/page.tsx",
    "app/tenant-site/[slug]/login/page.tsx",
    "app/tenant-site/[slug]/staff/reset-password/page.tsx",
    "app/tenant-site/[slug]/suspended-staff/page.tsx",
    "app/tenant-site/[slug]/unavailable/page.tsx",
  ];
  for (const rel of routePages) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(!/(GoSmartClinic|GoSmart Clinic)/.test(src), `${rel} must not contain hardcoded GoSmartClinic`);
    assert.ok(!/(emerald-|teal-|cyan-|#e2e8f0)/.test(src), `${rel} must not contain hardcoded emerald/teal/cyan/#e2e8f0`);
    assert.ok(src.includes("bg-hospital-surface"), `${rel} must use bg-hospital-surface`);
  }

  const apexNotFoundSrc = fs.readFileSync(path.join(root, "app/apex-dashboard-not-found/page.tsx"), "utf8");
  const tenantNotFoundSrc = fs.readFileSync(path.join(root, "app/tenant-not-found/page.tsx"), "utf8");
  const suspendedStaffSrc = fs.readFileSync(path.join(root, "app/tenant-site/[slug]/suspended-staff/page.tsx"), "utf8");
  const emailAuthSrc = fs.readFileSync(path.join(root, "components/auth/EmailAuthForm.tsx"), "utf8");
  const staffResetSrc = fs.readFileSync(path.join(root, "components/auth/StaffResetPasswordForm.tsx"), "utf8");
  assert.ok(apexNotFoundSrc.includes('BRAND_CONFIG.formatMetaTitle("Workspace Moved")'));
  assert.ok(tenantNotFoundSrc.includes('BRAND_CONFIG.formatMetaTitle("Clinic Address Not Found")'));
  assert.ok(tenantNotFoundSrc.includes("Visit {BRAND_CONFIG.name}"));
  assert.ok(suspendedStaffSrc.includes("Clinic Owner? Manage account on {BRAND_CONFIG.name}"));
  assert.ok(!/(GoSmartClinic|GoSmart Clinic)/.test(emailAuthSrc), "EmailAuthForm must not hardcode GoSmartClinic");
  assert.ok(staffResetSrc.includes("var(--hospital-border)"), "StaffResetPasswordForm dot grid must use --hospital-border");
  assert.ok(!staffResetSrc.includes("#e2e8f0"), "StaffResetPasswordForm must not hardcode #e2e8f0");
  assert.ok(staffResetSrc.includes("text-brand-700 uppercase tracking-wider"), "StaffResetPasswordForm clinic label must use text-brand-700");
});

check("SettingsTab ClinicSubdomainSection includes rename modal and omits SecurityAuditLogSection UI", () => {
  const renameSrc = fs.readFileSync(path.join(root, "components/dashboard/settings/ClinicSubdomainSection.tsx"), "utf8");
  const settingsSrc = fs.readFileSync(path.join(root, "components/dashboard/SettingsTab.tsx"), "utf8");
  assert.ok(renameSrc.includes("checkTenantSlugAvailability"));
  assert.ok(renameSrc.includes("renameTenantSlug"));
  assert.ok(renameSrc.includes("This will change the User IDs of"));
  assert.ok(renameSrc.includes("availability.has_android_build"));
  assert.ok(!settingsSrc.includes("SecurityAuditLogSection"), "SettingsTab must not render SecurityAuditLogSection UI");
  assert.ok(!fs.existsSync(path.join(root, "components/dashboard/settings/SecurityAuditLogSection.tsx")), "SecurityAuditLogSection.tsx must be removed");
});

check("OwnerPortal, handoff callers & STAFF_USERNAME_REGEX align with backend contracts", () => {
  const portalSrc = fs.readFileSync(path.join(root, "components/portal/OwnerPortal.tsx"), "utf8");
  const portalModuleSrc = [
    "components/portal/OwnerPortal.tsx",
    "components/portal/PortalHeader.tsx",
    "components/portal/PortalSidebar.tsx",
    "components/portal/PortalSetupTab.tsx",
    "components/portal/PortalSetupPreviewCard.tsx",
    "components/portal/PortalOverviewTab.tsx",
    "components/portal/PortalAnalyticsRow.tsx",
    "components/portal/PortalAccountTab.tsx",
    "components/portal/portalConfig.ts",
  ]
    .map((rel) => fs.readFileSync(path.join(root, rel), "utf8"))
    .join("\n");
  const shellSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");
  const emailAuthSrc = fs.readFileSync(path.join(root, "components/auth/EmailAuthForm.tsx"), "utf8");
  const redirectHookSrc = fs.readFileSync(path.join(root, "hooks/useRedirectIfAuthenticated.ts"), "utf8");

  assert.ok(portalModuleSrc.includes("portal.clinic.slug"));
  assert.ok(portalModuleSrc.includes("portal.kpis.appointments_today"));
  assert.ok(portalModuleSrc.includes("portal.services[item.key]"));
  assert.ok(portalSrc.includes('includes("#code=")'), "OwnerPortal must not double-append #code=");
  assert.ok(shellSrc.includes('includes("#code=")'), "DashboardShell must not double-append #code=");
  assert.ok(emailAuthSrc.includes('includes("#code=")'), "EmailAuthForm must not double-append #code=");
  assert.ok(
    emailAuthSrc.includes('skipIfQueryParam: "google_target"'),
    "EmailAuthForm must skip auto-redirect when ?google_target= is present"
  );
  assert.ok(
    !emailAuthSrc.includes("or assigned Staff User ID"),
    "Apex EmailAuthForm must not advertise Staff User ID sign-in"
  );
  assert.ok(redirectHookSrc.includes("skipIfQueryParam"));

  const staffResetMod = loadComponent("lib/staffReset.ts", {});
  assert.ok(staffResetMod.STAFF_USERNAME_REGEX.test("priya@apollo.gosmartclinic.com"));
  assert.ok(staffResetMod.STAFF_USERNAME_REGEX.test("priya@apollo.localhost:3000"));
  assert.ok(!staffResetMod.STAFF_USERNAME_REGEX.test("@apollo.gosmartclinic.com"));
});

check("OwnerPortal uses theme SSOT tokens and shared UI primitives (Badge, Card, StatusBanner, BrandLogo)", () => {
  const portalFiles = [
    "components/portal/OwnerPortal.tsx",
    "components/portal/PortalHeader.tsx",
    "components/portal/PortalSidebar.tsx",
    "components/portal/PortalSetupTab.tsx",
    "components/portal/PortalSetupPreviewCard.tsx",
    "components/portal/PortalOverviewTab.tsx",
    "components/portal/PortalAnalyticsRow.tsx",
    "components/portal/PortalAccountTab.tsx",
    "components/portal/portalConfig.ts",
    "components/ui/CopyButton.tsx",
  ];
  const portalSrc = fs.readFileSync(path.join(root, "components/portal/OwnerPortal.tsx"), "utf8");
  const portalAllSrc = portalFiles
    .map((rel) => fs.readFileSync(path.join(root, rel), "utf8"))
    .join("\n");

  // test_owner_portal_zero_hardcoded_palette_tokens
  for (const rel of portalFiles) {
    const fileSrc = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(
      !/(emerald-|teal-|cyan-|sky-|blue-|indigo-|GoSmartClinic|GoSmart Clinic)/.test(fileSrc),
      `${rel} must contain zero emerald-/teal-/cyan-/sky-/blue-/indigo- or GoSmartClinic literals`
    );
    assert.ok(
      !/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(fileSrc),
      `${rel} must contain zero raw #hex color literals`
    );
  }

  // test_owner_portal_reuses_shared_ui_primitives_and_brand_tokens
  assert.ok(portalAllSrc.includes('import BrandLogo from "@/components/brand/BrandLogo"'));
  assert.ok(portalAllSrc.includes('import Badge from "@/components/ui/Badge"'));
  assert.ok(portalAllSrc.includes('from "@/components/ui/Card"'));
  assert.ok(portalAllSrc.includes('import StatusBanner from "@/components/ui/StatusBanner"'));
  assert.ok(portalAllSrc.includes("bg-hospital-surface"));
  assert.ok(portalAllSrc.includes("bg-brand-600"));
  assert.ok(portalAllSrc.includes("focus:border-brand-600"));
  assert.ok(portalAllSrc.includes("accent-brand-600"));
  assert.ok(portalSrc.includes("onDismiss={() => setError(null)}"));
  assert.ok(portalSrc.includes("onDismiss={() => setBannerSuccess(null)}"));

  // test_owner_portal_ssr_render_smoke (loading view + loaded active/pending/suspended/billing views)
  const cnMock = { cn: (...parts) => parts.filter(Boolean).join(" ") };
  const badgeMod = loadComponent("components/ui/Badge.tsx", {
    "@/lib/utils": cnMock,
  });
  const cardMod = loadComponent("components/ui/Card.tsx", {
    "@/lib/utils": cnMock,
  });
  const statusBannerMod = loadComponent("components/ui/StatusBanner.tsx", {});
  const slugUtilsMod = loadComponent("lib/slugUtils.ts", {});
  const apiMock = {
    buildClinicSubdomainUrl: (slug, p = "/") => `https://${slug}.testmedclinic.com${p === "/" ? "" : p}`,
    checkTenantSlugAvailability: async () => ({ available: true, normalized_slug: "apollo-care", suggestions: [] }),
    createAuthHandoff: async () => ({ redirect_url: "https://apollo-care.testmedclinic.com/auth/handoff", code: "abc" }),
    getClientTenantBaseDomain: () => "testmedclinic.com",
    getCurrentDoctor: async () => null,
    getOwnerPortal: async () => null,
    logoutSession: async () => {},
    submitOwnerOnboarding: async () => ({}),
    updateClinicSettings: async () => ({}),
    updateOwnerClinicStatus: async () => ({}),
    updateOwnerServices: async () => ({}),
    uploadClinicLogo: async () => ({ message: "ok", clinic_logo_url: "/uploads/logo.png" }),
    uploadOwnerClinicLogo: async () => ({ message: "ok", clinic_logo_url: "/uploads/logo.png", storage_path: "clinic_logos/clinic_logo_1_abc.png" }),
  };
  const brandLogoMock = {
    __esModule: true,
    default: () => React.createElement("span", { "data-testid": "brand-logo" }, "TestMed Clinic"),
  };
  const mobileCarouselMock = {
    __esModule: true,
    default: ({ children, ariaLabel }) =>
      React.createElement("div", { role: "region", "aria-label": ariaLabel }, children),
  };
  const userAvatarMod = loadComponent("components/dashboard/UserAvatar.tsx", {});
  const dismissableMock = {
    useDismissable: () => {},
    default: () => {},
  };
  const filterDropdownMod = loadComponent("components/ui/FilterDropdown.tsx", {
    "@/lib/utils": cnMock,
    "@/hooks/useDismissable": dismissableMock,
  });
  const segmentedTabsMod = loadComponent("components/ui/SegmentedTabs.tsx", {
    "@/lib/utils": cnMock,
  });
  const summarySectionMod = loadComponent("components/ui/SummarySection.tsx", {
    "@/lib/utils": cnMock,
    "@/components/ui/MobileCarousel": mobileCarouselMock,
  });
  const portalConfigMod = loadComponent("components/portal/portalConfig.ts", {
    "@/lib/api": apiMock,
  });
  const portalSidebarMod = loadComponent("components/portal/PortalSidebar.tsx", {
    "@/components/brand/BrandLogo": brandLogoMock,
    "./portalConfig": portalConfigMod,
  });
  const portalHeaderMod = loadComponent("components/portal/PortalHeader.tsx", {
    "@/components/brand/BrandLogo": brandLogoMock,
    "@/components/dashboard/UserAvatar": userAvatarMod,
    "@/components/ui/Badge": badgeMod,
    "./PortalSidebar": portalSidebarMod,
    "./portalConfig": portalConfigMod,
  });
  const imageUploaderMod = loadComponent("components/ui/ImageUploader.tsx", {});
  const countryPhoneInputMock = {
    CountryPhoneInput: ({ id, value, onChange, ariaLabel }) =>
      React.createElement("input", {
        id,
        "aria-label": ariaLabel,
        value,
        onChange: (e) => onChange(e.target.value),
      }),
  };
  const bufferedUploadMock = {
    useBufferedImageUpload: () => ({
      pendingFile: null,
      previewUrl: null,
      selectFile: () => {},
      clearPending: () => {},
    }),
  };
  const phoneMock = {
    validateStaffPhoneValue: (val) =>
      String(val || "").replace(/\D/g, "").length >= 10 ? null : "Enter valid phone",
  };
  const modalMock = {
    __esModule: true,
    default: ({ isOpen, children }) =>
      isOpen ? React.createElement("div", { role: "dialog" }, children) : null,
  };
  const portalLogoUploadFieldMod = loadComponent("components/portal/PortalLogoUploadField.tsx", {
    "@/components/ui/ImageUploader": imageUploaderMod,
  });
  const portalSetupPreviewMod = loadComponent("components/portal/PortalSetupPreviewCard.tsx", {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
  });
  const portalSetupMod = loadComponent("components/portal/PortalSetupTab.tsx", {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/CountryPhoneInput": countryPhoneInputMock,
    "@/components/ui/ImageUploader": imageUploaderMod,
    "@/components/ui/Modal": modalMock,
    "@/hooks/useBufferedImageUpload": bufferedUploadMock,
    "@/lib/api": apiMock,
    "@/lib/phone": phoneMock,
    "@/lib/slugUtils": slugUtilsMod,
    "./PortalLogoUploadField": portalLogoUploadFieldMod,
    "./PortalSetupPreviewCard": portalSetupPreviewMod,
  });
  const portalAnalyticsMod = loadComponent("components/portal/PortalAnalyticsRow.tsx", {
    "@/components/ui/MobileCarousel": mobileCarouselMock,
    "@/components/ui/Card": cardMod,
    "./portalConfig": portalConfigMod,
  });
  const copyButtonMod = loadComponent("components/ui/CopyButton.tsx", {});
  const portalOverviewMod = loadComponent("components/portal/PortalOverviewTab.tsx", {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/CopyButton": copyButtonMod,
    "@/components/ui/FilterDropdown": filterDropdownMod,
    "@/components/ui/SegmentedTabs": segmentedTabsMod,
    "@/components/ui/SummarySection": summarySectionMod,
    "./PortalAnalyticsRow": portalAnalyticsMod,
    "./portalConfig": portalConfigMod,
  });
  const portalAccountMod = loadComponent("components/portal/PortalAccountTab.tsx", {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/lib/api": apiMock,
    "./portalConfig": portalConfigMod,
  });

  const sharedMocks = {
    "next/navigation": { useRouter: () => ({ replace: () => {} }) },
    "@/components/brand/BrandLogo": brandLogoMock,
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/StatusBanner": statusBannerMod,
    "@/lib/logger": { logger: { action: () => {}, warn: () => {}, error: () => {}, info: () => {} } },
    "@/lib/slugUtils": slugUtilsMod,
    "@/lib/api": apiMock,
    "./portalConfig": portalConfigMod,
    "./PortalHeader": portalHeaderMod,
    "./PortalSetupTab": portalSetupMod,
    "./PortalOverviewTab": portalOverviewMod,
    "./PortalAccountTab": portalAccountMod,
  };

  // 1. Initial loading state
  const loadingMod = loadComponent("components/portal/OwnerPortal.tsx", sharedMocks);
  const loadingHtml = renderToStaticMarkup(React.createElement(loadingMod.default));
  assert.ok(loadingHtml.includes("bg-hospital-surface"), "Loading view must use bg-hospital-surface");
  assert.ok(loadingHtml.includes("text-brand-600"), "Loading spinner must use text-brand-600");
  assert.ok(loadingHtml.includes("Loading Owner Portal"), "Loading view must render status copy");
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(loadingHtml), "Loading HTML must have zero hardcoded palette tokens");

  // 2. Loaded active overview + Badge(default) + StatusBanner(error & success)
  const samplePortal = {
    status: "active",
    clinic: {
      clinic_name: "Apollo Care",
      slug: "apollo-care",
      clinic_url: "https://apollo-care.testmedclinic.com",
      location: "Bengaluru",
      clinic_phone: "+91 9876543210",
    },
    suggested_slugs: ["apollo-care"],
    kpis: {
      appointments_today: 4,
      appointments_7d: 21,
      appointments_30d: 85,
      completion_rate_30d: 92.5,
      booked_30d: 90,
      completed_30d: 85,
      cancelled_30d: 5,
      active_staff_count: 6,
      active_doctors_count: 3,
      staff_utilisation_30d: 78,
    },
    services: {
      service_appointment: true,
      service_video_consultation: false,
      service_medicine_inventory: false,
      service_lab_reports: true,
    },
  };

  const stateNames = [...portalSrc.matchAll(/const\s+\[(\w+),\s*set\w+\]\s*=\s*useState/g)].map((m) => m[1]);
  assert.ok(stateNames.includes("loading") && stateNames.includes("portal"), "Must extract useState variable names from OwnerPortal.tsx");

  const setupSrc = fs.readFileSync(path.join(root, "components/portal/PortalSetupTab.tsx"), "utf8");
  const setupStateNames = [...setupSrc.matchAll(/const\s+\[(\w+),\s*set\w+\]\s*=\s*useState/g)].map((m) => m[1]);
  assert.ok(setupStateNames.includes("slug") && setupStateNames.includes("slugCheck"), "Must extract useState variable names from PortalSetupTab.tsx");

  const createPortalHarness = (initialOverrides = {}) => {
    const slots = [];
    const capturedBanners = [];
    let cursor = 0;

    const StatusBannerSpy = (props) => {
      capturedBanners.push(props);
      return React.createElement(statusBannerMod.default, props);
    };

    const mod = loadComponent("components/portal/OwnerPortal.tsx", {
      ...sharedMocks,
      "@/components/ui/StatusBanner": {
        __esModule: true,
        default: StatusBannerSpy,
      },
      react: {
        ...React,
        __esModule: true,
        default: React,
        useState: (init) => {
          const slotIdx = cursor++;
          const key = stateNames[slotIdx];
          if (!key) {
            throw new Error(`Unexpected useState hook at index ${slotIdx} (expected ${stateNames.length})`);
          }
          if (!(slotIdx in slots)) {
            slots[slotIdx] = Object.prototype.hasOwnProperty.call(initialOverrides, key)
              ? initialOverrides[key]
              : init;
          }
          const setter = (next) => {
            slots[slotIdx] = typeof next === "function" ? next(slots[slotIdx]) : next;
          };
          return [slots[slotIdx], setter];
        },
        useCallback: (fn) => fn,
        useEffect: () => {},
      },
    });

    const render = () => {
      cursor = 0;
      capturedBanners.length = 0;
      const html = renderToStaticMarkup(React.createElement(mod.default));
      assert.equal(cursor, stateNames.length, "All declared useState hooks must execute on render");
      return html;
    };

    const getState = (name) => slots[stateNames.indexOf(name)];

    return { render, capturedBanners, getState };
  };

  const activeHarness = createPortalHarness({
    loading: false,
    portal: samplePortal,
    activeTab: "overview",
  });
  const activeHtml = activeHarness.render();
  assert.ok(activeHtml.includes("bg-hospital-surface"));
  assert.ok(activeHtml.includes("bg-brand-50 text-brand-700 border-brand-200"), "Active status Badge must use default brand-* styling");
  assert.ok(activeHtml.includes("bg-brand-50 border border-brand-100"), "Workspace emblem box must use brand-50/brand-100");
  assert.ok(activeHtml.includes("Portal Summary"), "Overview must render collapsible Portal Summary section");
  assert.ok(
    activeHtml.includes("Weekly Visit Volume") &&
      activeHtml.includes("30-Day Visit Mix") &&
      activeHtml.includes("Workspace Health"),
    "Overview must render Dashboard-matched analytics row (Area Line Chart + 2 Donut Charts)"
  );
  assert.ok(
    activeHtml.includes("Team &amp; Practitioner Utilisation") &&
      activeHtml.includes("Service Benefits (2/4)"),
    "Overview must render 2-column Team Utilisation & Service Benefits cards"
  );
  assert.ok(
    activeHtml.includes("EMR Service") && !activeHtml.includes("Video Consultation"),
    "Overview Service Benefits must display EMR Service instead of Video Consultation"
  );
  assert.ok(
    activeHtml.includes("Collapse sidebar") &&
      activeHtml.includes("Open navigation menu"),
    "Portal shell must render responsive desktop sidebar collapse toggle and mobile drawer trigger"
  );
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(activeHtml), "Active overview HTML must have zero emerald/teal/cyan/sky/blue tokens");

  // Interactive StatusBanner onDismiss verification + sibling state preservation
  const bannerHarness = createPortalHarness({
    loading: false,
    portal: { ...samplePortal, status: "pending" },
    activeTab: "setup",
    error: "Sample error",
    bannerSuccess: "Sample success",
  });
  const bannersHtml = bannerHarness.render();
  assert.ok(bannersHtml.includes('role="alert"') && bannersHtml.includes("Sample error"), "Error must render via StatusBanner");
  assert.ok(bannersHtml.includes('role="status"') && bannersHtml.includes("Sample success"), "Success must render via StatusBanner");
  assert.ok(bannersHtml.includes('aria-label="Dismiss notification"'), "StatusBanner dismiss controls must render");
  assert.ok(bannersHtml.includes("Set Up Your Private Clinic Workspace"), "Pending setup tab must render via PortalSetupTab");

  const errorBanner = bannerHarness.capturedBanners.find((b) => b.variant === "error");
  const successBanner = bannerHarness.capturedBanners.find((b) => b.variant === "success");
  assert.ok(errorBanner && typeof errorBanner.onDismiss === "function", "Error StatusBanner must receive onDismiss");
  assert.ok(successBanner && typeof successBanner.onDismiss === "function", "Success StatusBanner must receive onDismiss");

  errorBanner.onDismiss();
  assert.equal(bannerHarness.getState("error"), null, "Error onDismiss must clear error state");
  const afterErrorDismissHtml = bannerHarness.render();
  assert.ok(!afterErrorDismissHtml.includes("Sample error"), "Dismissed error banner must disappear on re-render");
  assert.ok(afterErrorDismissHtml.includes("Sample success"), "Dismissing error must preserve bannerSuccess");
  assert.ok(afterErrorDismissHtml.includes("Set Up Your Private Clinic Workspace"), "Dismissing error must preserve setup view");

  bannerHarness.capturedBanners.find((b) => b.variant === "success").onDismiss();
  assert.equal(bannerHarness.getState("bannerSuccess"), null, "Success onDismiss must clear bannerSuccess state");
  const afterSuccessDismissHtml = bannerHarness.render();
  assert.ok(!afterSuccessDismissHtml.includes("Sample success"), "Dismissed success banner must disappear on re-render");
  assert.ok(afterSuccessDismissHtml.includes("Set Up Your Private Clinic Workspace"), "Dismissing success must preserve setup view");

  // !portal error-fallback SSR branch (explicit error + default message)
  const fallbackWithErrorHtml = createPortalHarness({
    loading: false,
    portal: null,
    error: "Backend unreachable",
  }).render();
  assert.ok(fallbackWithErrorHtml.includes("bg-hospital-surface"), "!portal fallback must use bg-hospital-surface");
  assert.ok(fallbackWithErrorHtml.includes("Backend unreachable"), "!portal fallback must render error message");
  assert.ok(fallbackWithErrorHtml.includes("bg-brand-600 hover:bg-brand-700"), "!portal Retry CTA must use brand-600");
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(fallbackWithErrorHtml), "!portal fallback HTML must have zero hardcoded palette tokens");

  const fallbackDefaultHtml = createPortalHarness({
    loading: false,
    portal: null,
    error: null,
  }).render();
  assert.ok(fallbackDefaultHtml.includes("Unable to load owner portal."), "!portal default fallback copy must render");

  const billingHtml = createPortalHarness({
    loading: false,
    portal: samplePortal,
    activeTab: "billing",
  }).render();
  assert.ok(
    billingHtml.includes("Clinic Services &amp; Modules") &&
      billingHtml.includes("2 of 4 enabled") &&
      billingHtml.includes("bg-brand-50 text-brand-700 border-brand-200"),
    "Services pill must use Badge default variant"
  );
  assert.ok(
    billingHtml.includes("EMR Service") && !billingHtml.includes("Video Consultation"),
    "Plan & Services tab must display EMR Service instead of Video Consultation"
  );
  assert.ok(billingHtml.includes("accent-brand-600"), "Service checkboxes must use accent-brand-600");
  assert.ok(
    billingHtml.includes("overflow-x-hidden") &&
      billingHtml.includes("grid grid-cols-1 sm:grid-cols-2") &&
      billingHtml.includes("min-w-0 overflow-hidden") &&
      billingHtml.includes("line-clamp-2 sm:line-clamp-1"),
    "Plan & Services mobile layout must constrain grid tracks, prevent horizontal overflow, and wrap benefit copy cleanly"
  );
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(billingHtml), "Billing tab HTML must have zero emerald/teal/cyan/sky/blue tokens");

  const suspendedHtml = createPortalHarness({
    loading: false,
    portal: { ...samplePortal, status: "suspended" },
    activeTab: "billing",
  }).render();
  assert.ok(suspendedHtml.includes("bg-amber-50 text-amber-700 border-amber-200"), "Suspended status Badge must use warning variant");
  assert.ok(suspendedHtml.includes("disabled=\"\""), "Open clinic dashboard CTA must stay disabled when suspended");
  assert.ok(suspendedHtml.includes("bg-brand-600 hover:bg-brand-700"), "Reactivate Clinic button must use brand-600");

  // Setup tab + slugCheck available / checking / unavailable + suggestion chips SSR branches
  const renderSetupWithState = (initialOverrides = {}) => {
    const slots = [];
    let cursor = 0;
    const mod = loadComponent("components/portal/PortalSetupTab.tsx", {
      "@/components/ui/Badge": badgeMod,
      "@/components/ui/Card": cardMod,
      "@/components/ui/CountryPhoneInput": countryPhoneInputMock,
      "@/components/ui/ImageUploader": imageUploaderMod,
      "@/components/ui/Modal": modalMock,
      "@/hooks/useBufferedImageUpload": bufferedUploadMock,
      "@/lib/api": apiMock,
      "@/lib/phone": phoneMock,
      "@/lib/slugUtils": slugUtilsMod,
      "./PortalLogoUploadField": portalLogoUploadFieldMod,
      "./PortalSetupPreviewCard": portalSetupPreviewMod,
      react: {
        ...React,
        __esModule: true,
        default: React,
        useState: (init) => {
          const slotIdx = cursor++;
          const key = setupStateNames[slotIdx];
          if (!key) {
            throw new Error(`Unexpected setup useState hook at index ${slotIdx} (expected ${setupStateNames.length})`);
          }
          if (!(slotIdx in slots)) {
            slots[slotIdx] = Object.prototype.hasOwnProperty.call(initialOverrides, key)
              ? initialOverrides[key]
              : init;
          }
          const setter = (next) => {
            slots[slotIdx] = typeof next === "function" ? next(slots[slotIdx]) : next;
          };
          return [slots[slotIdx], setter];
        },
        useEffect: () => {},
      },
    });
    const html = renderToStaticMarkup(
      React.createElement(mod.default, {
        initialClinicName: "Apollo Care",
        initialLocation: "Bengaluru",
        initialClinicPhone: "+91 9876543210",
        initialSlug: "apollo-care",
        baseDomain: "testmedclinic.com",
        onSetupComplete: () => {},
        onError: () => {},
      })
    );
    assert.equal(cursor, setupStateNames.length, "All declared setup useState hooks must execute on render");
    return html;
  };

  const pendingPortalHtml = createPortalHarness({
    loading: false,
    portal: { ...samplePortal, status: "pending" },
    activeTab: "setup",
  }).render();
  assert.ok(pendingPortalHtml.includes("Setup Pending"), "Pending status pill must render Setup Pending");
  assert.ok(pendingPortalHtml.includes("bg-amber-50 text-amber-700 border-amber-200"), "Pending status pill must use Badge warning variant");

  const setupAvailableHtml = renderSetupWithState({
    slug: "apollo-care",
    slugCheck: { available: true, normalized_slug: "apollo-care", suggestions: [] },
  });
  assert.ok(setupAvailableHtml.includes("from-brand-600 to-brand-700"), "Setup submit CTA must use brand-* gradient");
  assert.ok(setupAvailableHtml.includes("text-brand-700 font-semibold"), "Available slug indicator must use text-brand-700");
  assert.ok(setupAvailableHtml.includes("apollo-care.testmedclinic.com is available"));
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(setupAvailableHtml), "Setup available HTML must have zero emerald/teal/cyan/sky/blue tokens");

  const setupUnavailableHtml = renderSetupWithState({
    slug: "apollo-care",
    slugCheck: {
      available: false,
      normalized_slug: "apollo-care",
      reason: "Already taken",
      suggestions: ["apollo-care-1", "apollo-care-bl"],
    },
  });
  assert.ok(setupUnavailableHtml.includes("Already taken") && setupUnavailableHtml.includes("text-rose-600"));
  assert.ok(setupUnavailableHtml.includes("bg-brand-50 hover:bg-brand-100 text-brand-800") && setupUnavailableHtml.includes("apollo-care-1"));
  assert.ok(setupUnavailableHtml.includes("disabled=\"\""), "Setup submit CTA must disable when slugCheck.available is false");
  assert.ok(!/(emerald-|teal-|cyan-|sky-|blue-)/.test(setupUnavailableHtml), "Setup unavailable HTML must have zero emerald/teal/cyan/sky/blue tokens");

  const setupCheckingHtml = renderSetupWithState({
    slug: "apollo-care",
    checkingSlug: true,
  });
  assert.ok(setupCheckingHtml.includes("Checking availability"), "Checking slug indicator must render");
});

check("OwnerPortal & portalConfig edge cases: zero KPIs, clamping, period series, EMR Service & delete slug guard", () => {
  const cnMock = { cn: (...parts) => parts.filter(Boolean).join(" ") };
  const badgeMod = loadComponent("components/ui/Badge.tsx", { "@/lib/utils": cnMock });
  const cardMod = loadComponent("components/ui/Card.tsx", { "@/lib/utils": cnMock });
  const mobileCarouselMock = {
    __esModule: true,
    default: ({ children, ariaLabel }) =>
      React.createElement("div", { role: "region", "aria-label": ariaLabel }, children),
  };
  const filterDropdownMod = loadComponent("components/ui/FilterDropdown.tsx", {
    "@/lib/utils": cnMock,
    "@/hooks/useDismissable": { useDismissable: () => {}, default: () => {} },
  });
  const segmentedTabsMod = loadComponent("components/ui/SegmentedTabs.tsx", { "@/lib/utils": cnMock });
  const summarySectionMod = loadComponent("components/ui/SummarySection.tsx", {
    "@/lib/utils": cnMock,
    "@/components/ui/MobileCarousel": mobileCarouselMock,
  });
  const apiMock = {
    buildClinicSubdomainUrl: (slug, p = "/") => `https://${slug}.testmedclinic.com${p === "/" ? "" : p}`,
    getOwnerPortal: async () => ({}),
    updateOwnerClinicStatus: async () => ({}),
    updateOwnerServices: async () => ({}),
  };
  const portalConfigMod = loadComponent("components/portal/portalConfig.ts", {
    "@/lib/api": apiMock,
  });
  const portalAnalyticsMod = loadComponent("components/portal/PortalAnalyticsRow.tsx", {
    "@/components/ui/MobileCarousel": mobileCarouselMock,
    "@/components/ui/Card": cardMod,
    "./portalConfig": portalConfigMod,
  });
  const copyButtonMod = loadComponent("components/ui/CopyButton.tsx", {});
  const portalOverviewMod = loadComponent("components/portal/PortalOverviewTab.tsx", {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/CopyButton": copyButtonMod,
    "@/components/ui/FilterDropdown": filterDropdownMod,
    "@/components/ui/SegmentedTabs": segmentedTabsMod,
    "@/components/ui/SummarySection": summarySectionMod,
    "./PortalAnalyticsRow": portalAnalyticsMod,
    "./portalConfig": portalConfigMod,
  });

  // 1. getOwnerInitials edge cases
  assert.equal(portalConfigMod.getOwnerInitials(null), "CA");
  assert.equal(portalConfigMod.getOwnerInitials("   "), "CA");
  assert.equal(portalConfigMod.getOwnerInitials("Dr. Priya Nair"), "PN");
  assert.equal(portalConfigMod.getOwnerInitials("Dr.   Single"), "SI");
  assert.equal(portalConfigMod.getOwnerInitials("A"), "A");

  // 2. computePortalMetrics: zero KPIs & out-of-bounds clamping
  const zeroPortal = {
    status: "pending",
    clinic: { clinic_name: "", slug: "", clinic_url: "", location: null, clinic_phone: null, clinic_logo_url: null },
    suggested_slugs: [],
    kpis: {
      appointments_today: 0,
      appointments_7d: 0,
      appointments_30d: 0,
      completion_rate_30d: 0,
      booked_30d: 0,
      completed_30d: 0,
      cancelled_30d: 0,
      active_staff_count: 0,
      active_doctors_count: 0,
      staff_utilisation_30d: 0,
    },
    services: {
      service_appointment: false,
      service_video_consultation: false,
      service_medicine_inventory: false,
      service_lab_reports: false,
    },
  };
  const zeroMetrics = portalConfigMod.computePortalMetrics(zeroPortal, "testmedclinic.com");
  assert.equal(zeroMetrics.workspaceDomain, null);
  assert.equal(zeroMetrics.staffLoginUrl, null);
  assert.equal(zeroMetrics.total30dBreakdown, 0);
  assert.equal(zeroMetrics.bookedPct, 0);
  assert.equal(zeroMetrics.completedPct, 0);
  assert.equal(zeroMetrics.cancelledPct, 0);
  assert.equal(zeroMetrics.doctorSharePct, 0);
  assert.equal(zeroMetrics.enabledModulesCount, 0);

  const clampedMetrics = portalConfigMod.computePortalMetrics(
    {
      ...zeroPortal,
      status: "active",
      clinic: { ...zeroPortal.clinic, slug: "apollo" },
      kpis: {
        ...zeroPortal.kpis,
        active_staff_count: 3,
        active_doctors_count: 5,
        completion_rate_30d: -12,
        staff_utilisation_30d: 145,
      },
    },
    "testmedclinic.com"
  );
  assert.equal(clampedMetrics.workspaceDomain, "apollo.testmedclinic.com");
  assert.equal(clampedMetrics.staffLoginUrl, "https://apollo.testmedclinic.com/login");
  assert.equal(clampedMetrics.doctorSharePct, 100);
  assert.equal(clampedMetrics.clampedCompletion, 0);
  assert.equal(clampedMetrics.clampedUtilisation, 100);

  // 3. getPortalPeriodVisits across day/week/month (zero, nullish, & non-zero totals)
  assert.equal(portalConfigMod.getPortalPeriodVisits(zeroPortal.kpis, "day"), 0);
  assert.equal(portalConfigMod.getPortalPeriodVisits(zeroPortal.kpis, "week"), 0);
  assert.equal(portalConfigMod.getPortalPeriodVisits(zeroPortal.kpis, "month"), 0);
  assert.equal(
    portalConfigMod.getPortalPeriodVisits(
      { ...zeroPortal.kpis, appointments_today: undefined, appointments_7d: null },
      "day"
    ),
    0
  );
  assert.equal(
    portalConfigMod.getPortalPeriodVisits(
      { ...zeroPortal.kpis, appointments_today: 7, appointments_7d: 25, appointments_30d: 103 },
      "day"
    ),
    7
  );
  assert.equal(
    portalConfigMod.getPortalPeriodVisits(
      { ...zeroPortal.kpis, appointments_today: 7, appointments_7d: 25, appointments_30d: 103 },
      "week"
    ),
    25
  );
  assert.equal(
    portalConfigMod.getPortalPeriodVisits(
      { ...zeroPortal.kpis, appointments_today: 7, appointments_7d: 25, appointments_30d: 103 },
      "month"
    ),
    103
  );

  // 4. PortalOverviewTab & PortalAnalyticsRow SSR with zero KPIs, 0/4 modules, and day/month periods
  const zeroOverviewHtml = renderToStaticMarkup(
    React.createElement(portalOverviewMod.default, {
      portal: zeroPortal,
      metrics: zeroMetrics,
      copiedUrl: false,
      launchingDashboard: false,
      onCopyUrl: () => {},
      onOpenClinicDashboard: () => {},
      onNavigateSetup: () => {},
      onNavigateAccount: () => {},
    })
  );
  assert.ok(zeroOverviewHtml.includes("Your Clinic Workspace"));
  assert.ok(zeroOverviewHtml.includes("Service Benefits (0/4)"));
  assert.ok(zeroOverviewHtml.includes("Activate setup to unlock staff login"));
  assert.ok(zeroOverviewHtml.includes('aria-haspopup="listbox"'), "Mobile timeframe filter dropdown trigger must render");
  assert.ok(zeroOverviewHtml.includes("Period:"), "Mobile timeframe filter dropdown must display Period prefix");
  assert.ok(zeroOverviewHtml.includes("hidden sm:inline-flex"), "Desktop SegmentedTabs must remain visible on sm+ viewports");
  assert.ok(zeroOverviewHtml.includes("line-clamp-2"), "Mobile summary card labels must wrap cleanly without mid-word truncation");
  assert.ok(!zeroOverviewHtml.includes("(88%)") && !zeroOverviewHtml.includes("(78%)"));
  assert.ok(!zeroOverviewHtml.includes("Records synced") && !zeroOverviewHtml.includes("Batch tracked"));
  assert.ok(!zeroOverviewHtml.includes("NaN") && !zeroOverviewHtml.includes("undefined"));

  // 4b. FilterDropdown open listbox rendering & option selection callback
  let dropdownOpen = true;
  let selectedPeriod = "week";
  const openFilterDropdownMod = loadComponent("components/ui/FilterDropdown.tsx", {
    "@/lib/utils": cnMock,
    "@/hooks/useDismissable": { useDismissable: () => {}, default: () => {} },
    react: {
      ...React,
      __esModule: true,
      default: React,
      useState: (init) => {
        const val = typeof init === "boolean" ? dropdownOpen : init;
        return [val, (next) => { dropdownOpen = typeof next === "function" ? next(dropdownOpen) : next; }];
      },
      useCallback: (fn) => fn,
      useRef: (init) => ({ current: init }),
    },
  });
  const openDropdownTree = openFilterDropdownMod.default({
    options: portalConfigMod.PORTAL_PERIOD_OPTIONS,
    value: selectedPeriod,
    onChange: (nextVal) => { selectedPeriod = nextVal; },
    ariaLabel: "Portal timeframe filter",
    prefixLabel: "Period",
  });
  const openDropdownHtml = renderToStaticMarkup(openDropdownTree);
  assert.ok(openDropdownHtml.includes('role="listbox"'), "Open FilterDropdown must render listbox menu");
  assert.ok(openDropdownHtml.includes('aria-selected="true"'), "Open FilterDropdown must mark active option");
  const findNodes = (node, pred, acc = []) => {
    if (!node || typeof node !== "object") return acc;
    if (Array.isArray(node)) {
      node.forEach((child) => findNodes(child, pred, acc));
      return acc;
    }
    if (pred(node)) acc.push(node);
    if (node.props?.children) findNodes(node.props.children, pred, acc);
    return acc;
  };
  const optionButtons = findNodes(openDropdownTree, (n) => n.type === "button" && n.props?.role === "option");
  assert.equal(optionButtons.length, 3, "FilterDropdown must render all 3 period options");
  optionButtons[2].props.onClick();
  assert.equal(selectedPeriod, "month", "Selecting Month option must invoke onChange('month')");
  assert.equal(dropdownOpen, false, "Selecting an option must close the dropdown");

  const dayAnalyticsHtml = renderToStaticMarkup(
    React.createElement(portalAnalyticsMod.default, {
      portal: zeroPortal,
      metrics: zeroMetrics,
      period: "day",
    })
  );
  assert.ok(dayAnalyticsHtml.includes("Today Visit Volume"));
  assert.ok(dayAnalyticsHtml.includes("0 today"));

  const monthAnalyticsHtml = renderToStaticMarkup(
    React.createElement(portalAnalyticsMod.default, {
      portal: zeroPortal,
      metrics: zeroMetrics,
      period: "month",
    })
  );
  assert.ok(monthAnalyticsHtml.includes("Monthly Visit Volume"));
  assert.ok(monthAnalyticsHtml.includes("0 (30d)"));

  // 6. PortalAccountTab delete confirmation slug guard (case-insensitive trimmed match vs mismatch)
  const accountSrc = fs.readFileSync(path.join(root, "components/portal/PortalAccountTab.tsx"), "utf8");
  const accountStateNames = [...accountSrc.matchAll(/const\s+\[(\w+),\s*set\w+\]\s*=\s*useState/g)].map((m) => m[1]);
  const renderAccountWithState = (initialOverrides = {}) => {
    const slots = [];
    let cursor = 0;
    const mod = loadComponent("components/portal/PortalAccountTab.tsx", {
      "@/components/ui/Badge": badgeMod,
      "@/components/ui/Card": cardMod,
      "@/lib/api": apiMock,
      "./portalConfig": portalConfigMod,
      react: {
        ...React,
        __esModule: true,
        default: React,
        useState: (init) => {
          const idx = cursor++;
          const key = accountStateNames[idx];
          if (!key) throw new Error(`Unexpected useState hook at index ${idx} in PortalAccountTab`);
          if (!(idx in slots)) {
            slots[idx] = Object.prototype.hasOwnProperty.call(initialOverrides, key) ? initialOverrides[key] : init;
          }
          return [slots[idx], (next) => { slots[idx] = typeof next === "function" ? next(slots[idx]) : next; }];
        },
      },
    });
    const html = renderToStaticMarkup(
      React.createElement(mod.default, {
        portal: {
          ...zeroPortal,
          status: "active",
          clinic: { ...zeroPortal.clinic, clinic_name: "Apollo Care", slug: "apollo-care" },
        },
        baseDomain: "testmedclinic.com",
        workspaceDomain: "apollo-care.testmedclinic.com",
        enabledModulesCount: 0,
        onPortalUpdated: () => {},
        onAccountDeleted: async () => {},
        onError: () => {},
      })
    );
    assert.equal(cursor, accountStateNames.length, "All PortalAccountTab useState hooks must execute");
    return html;
  };

  const deleteMismatchHtml = renderAccountWithState({ showDeleteConfirm: true, deleteConfirmSlug: "wrong-slug" });
  assert.ok(deleteMismatchHtml.includes('disabled=""') && deleteMismatchHtml.includes("Permanently Delete Clinic"));

  const deleteMatchHtml = renderAccountWithState({ showDeleteConfirm: true, deleteConfirmSlug: "  APOLLO-CARE " });
  assert.ok(
    deleteMatchHtml.includes("Permanently Delete Clinic") &&
      !/disabled=""[^>]*>Permanently Delete Clinic/.test(deleteMatchHtml),
    "Permanently Delete Clinic button must enable on case-insensitive trimmed slug match"
  );
});

check("Dashboard URLs use buildClinicSubdomainUrl, DashboardShell includes Owner Portal link & Log out everywhere", () => {
  const overviewSrc = fs.readFileSync(path.join(root, "components/dashboard/OverviewTab.tsx"), "utf8");
  const staffTabSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffTab.tsx"), "utf8");
  const resetCardSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffResetCodeCard.tsx"), "utf8");
  const shellSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");

  assert.ok(shellSrc.includes("buildClinicSubdomainUrl(clinicSlug"));
  assert.ok(!overviewSrc.includes("https://"), "OverviewTab must not hardcode absolute URLs");
  assert.ok(staffTabSrc.includes("buildClinicSubdomainUrl(doctor.tenant.slug"));
  assert.ok(resetCardSrc.includes("buildClinicSubdomainUrl(clinicSlug"));
  assert.ok(shellSrc.includes('createAuthHandoff("owner_portal")'));
  assert.ok(shellSrc.includes("Log out everywhere"));
});

check("AuthSplitShell dynamically propagates BRAND_CONFIG without hardcoded brand literals", () => {
  const brandConfigMock = {
    BRAND_CONFIG: {
      name: "TestMed Clinic",
      backToHome: "Back to TestMed Clinic Home",
      copyright: () => "© 2026 TestMed Clinic. All rights reserved.",
      contact: { supportEmail: "help@testmedclinic.com" },
    },
  };
  const nextLinkMock = {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
  };
  const brandLogoMock = {
    __esModule: true,
    default: () => React.createElement("span", null, "TestMed Clinic"),
  };

  const shellMod = loadComponent("components/auth/AuthSplitShell.tsx", {
    "next/link": nextLinkMock,
    "@/components/brand/BrandLogo": brandLogoMock,
    "@/config/brand.config": brandConfigMock,
  });

  const html = renderToStaticMarkup(
    React.createElement(
      shellMod.default,
      {
        panelSide: "left",
        panelHeading: "Welcome Back",
        panelSubtext: "Sign in to manage your clinic.",
        switchLabel: "Create Account",
        switchHref: "/register",
        showBackToHome: true,
      },
      React.createElement("div", null, "Form Content")
    )
  );

  assert.ok(html.includes("Back to TestMed Clinic Home"));
  assert.ok(html.includes("© 2026 TestMed Clinic. All rights reserved."));
  assert.ok(html.includes('href="mailto:help@testmedclinic.com"'));
  assert.ok(!/(GoSmart|gosmartclinic)/i.test(html), "AuthSplitShell must not leak GoSmart literals");
});

check("next.config.mjs rejects non-empty NEXT_PUBLIC_API_URL in production builds", () => {
  const res = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'import "./next.config.mjs"'],
    {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production", NEXT_PUBLIC_API_URL: "https://api.evil.com" },
      encoding: "utf8",
    }
  );
  assert.notEqual(res.status, 0, "Production import with non-empty NEXT_PUBLIC_API_URL must fail");
  assert.ok(
    (res.stderr || "").includes("NEXT_PUBLIC_API_URL must be empty"),
    `Expected guard error in stderr, got: ${res.stderr}`
  );
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
