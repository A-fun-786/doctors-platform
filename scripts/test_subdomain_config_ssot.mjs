#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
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
  const fn = new Function("exports", "require", "module", "React", outputText);
  fn(mod.exports, customRequire, mod, mocks.react || React);
  return mod.exports;
}

function loadTsModule(relPath, customRequire = () => { throw new Error("Unexpected import"); }) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

async function loadZeroImportEsm(relPath) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  return import("data:text/javascript;base64," + Buffer.from(outputText).toString("base64"));
}

function withIsolatedEnv(overrides, fn) {
  const keys = Array.from(
    new Set([
      "NEXT_PUBLIC_BRAND_NAME",
      "NEXT_PUBLIC_SUPPORT_EMAIL",
      "NEXT_PUBLIC_PRIVACY_EMAIL",
      "NEXT_PUBLIC_TENANT_BASE_DOMAIN",
      "TENANT_BASE_DOMAIN",
      "NEXT_PUBLIC_SITE_URL",
      "SITE_URL",
      "BACKEND_INTERNAL_URL",
      "API_URL",
      "NEXT_PUBLIC_API_URL",
      "NODE_ENV",
      "VERCEL_ENV",
      ...Object.keys(overrides),
    ])
  );
  const snapshot = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  try {
    for (const k of keys) {
      delete process.env[k];
    }
    for (const [k, v] of Object.entries(overrides)) {
      if (v !== undefined) process.env[k] = v;
    }
    return fn();
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function loadBrandConfigWithEnv(envOverrides = {}) {
  return withIsolatedEnv(envOverrides, () =>
    loadTsModule("config/brand.config.ts", (id) => {
      if (id === "@/components/brand/StethoscopeHeartPulseIcon") {
        return { StethoscopeHeartPulseIcon: () => null };
      }
      throw new Error(`Unexpected import in brand.config.ts: ${id}`);
    })
  );
}

const fakeLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  getSessionId: () => "test-session",
};

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

console.log("============================================================");
console.log("Subdomain Config-SSOT Regression Gate (Phases 1-4)");
console.log("============================================================");

await testCase("test_brand_config_derives_domain_and_site_url", () => {
  const defaultBrand = loadBrandConfigWithEnv({});
  assert.equal(defaultBrand.PRIMARY_BRAND_NAME, "GoSmart Clinic");
  assert.equal(defaultBrand.BRAND_CONFIG.slug, "gosmartclinic");
  assert.equal(defaultBrand.BRAND_CONFIG.domain, "gosmartclinic.com");
  assert.equal(defaultBrand.BRAND_CONFIG.stagingDomain, "staging.gosmartclinic.com");
  assert.equal(defaultBrand.BRAND_CONFIG.siteUrl, "https://gosmartclinic.com");

  const customBrand = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "Acme Health & Care!" });
  assert.equal(customBrand.PRIMARY_BRAND_NAME, "Acme Health & Care!");
  assert.equal(customBrand.BRAND_CONFIG.slug, "acmehealthcare");
  assert.equal(customBrand.BRAND_CONFIG.domain, "acmehealthcare.com");
  assert.equal(customBrand.BRAND_CONFIG.stagingDomain, "staging.acmehealthcare.com");
  assert.equal(customBrand.BRAND_CONFIG.siteUrl, "https://acmehealthcare.com");

  const punctuationOnly = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "!!!" });
  assert.equal(punctuationOnly.BRAND_CONFIG.slug, "gosmartclinic");
  assert.equal(punctuationOnly.BRAND_CONFIG.domain, "gosmartclinic.com");
  assert.equal(punctuationOnly.BRAND_CONFIG.stagingDomain, "staging.gosmartclinic.com");
  assert.equal(punctuationOnly.BRAND_CONFIG.siteUrl, "https://gosmartclinic.com");

  // P1-QA-003: Whitespace-only NEXT_PUBLIC_BRAND_NAME trims and falls back to GoSmart Clinic
  const whitespaceOnly = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "   " });
  assert.equal(whitespaceOnly.PRIMARY_BRAND_NAME, "GoSmart Clinic");
  assert.equal(whitespaceOnly.BRAND_CONFIG.name, "GoSmart Clinic");
  assert.equal(whitespaceOnly.BRAND_CONFIG.poweredBy, "Powered by GoSmart Clinic");
  assert.equal(whitespaceOnly.BRAND_CONFIG.slug, "gosmartclinic");
  assert.equal(whitespaceOnly.BRAND_CONFIG.domain, "gosmartclinic.com");

  const paddedBrand = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "  Acme Health & Care!  " });
  assert.equal(paddedBrand.PRIMARY_BRAND_NAME, "Acme Health & Care!");
  assert.equal(paddedBrand.BRAND_CONFIG.slug, "acmehealthcare");
  assert.equal(paddedBrand.BRAND_CONFIG.domain, "acmehealthcare.com");
});

await testCase("test_brand_config_derives_contact_emails", () => {
  const defaultBrand = loadBrandConfigWithEnv({});
  assert.equal(defaultBrand.BRAND_CONFIG.contact.supportEmail, "support@gosmartclinic.com");
  assert.equal(defaultBrand.BRAND_CONFIG.contact.privacyEmail, "privacy@gosmartclinic.com");

  const customBrand = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "Acme Health & Care!" });
  assert.equal(customBrand.BRAND_CONFIG.contact.supportEmail, "support@acmehealthcare.com");
  assert.equal(customBrand.BRAND_CONFIG.contact.privacyEmail, "privacy@acmehealthcare.com");

  const explicitContacts = loadBrandConfigWithEnv({
    NEXT_PUBLIC_BRAND_NAME: "Acme Health & Care!",
    NEXT_PUBLIC_SUPPORT_EMAIL: "  care@acme-custom.org  ",
    NEXT_PUBLIC_PRIVACY_EMAIL: "  dpo@acme-custom.org  ",
  });
  assert.equal(explicitContacts.BRAND_CONFIG.contact.supportEmail, "care@acme-custom.org");
  assert.equal(explicitContacts.BRAND_CONFIG.contact.privacyEmail, "dpo@acme-custom.org");

  const whitespaceContacts = loadBrandConfigWithEnv({
    NEXT_PUBLIC_BRAND_NAME: "Acme Health & Care!",
    NEXT_PUBLIC_SUPPORT_EMAIL: "   ",
    NEXT_PUBLIC_PRIVACY_EMAIL: "\t  \n",
  });
  assert.equal(whitespaceContacts.BRAND_CONFIG.contact.supportEmail, "support@acmehealthcare.com");
  assert.equal(whitespaceContacts.BRAND_CONFIG.contact.privacyEmail, "privacy@acmehealthcare.com");
});

await testCase("test_api_client_domain_uses_brand_config_and_handles_partial_mock", () => {
  const customBrand = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "CareFlow Health" });
  const apiCustom = loadTsModule("lib/api.ts", (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return customBrand;
    throw new Error(`Unexpected import: ${id}`);
  });

  const prevWindow = globalThis.window;
  try {
    withIsolatedEnv({ NODE_ENV: "production" }, () => {
      delete globalThis.window;
      assert.equal(apiCustom.getClientTenantBaseDomain(), "careflowhealth.com");
      assert.equal(apiCustom.buildClinicSubdomainUrl("apollo", "/login"), "https://apollo.careflowhealth.com/login");
      assert.equal(apiCustom.buildApexDomainUrl("/portal"), "https://careflowhealth.com/portal");

      process.env.NODE_ENV = "development";
      assert.equal(apiCustom.getClientTenantBaseDomain(), "localhost:3000");

      globalThis.window = { location: { host: "apollo.staging.careflowhealth.com", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "staging.careflowhealth.com");

      globalThis.window = { location: { host: "apollo.careflowhealth.com", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "careflowhealth.com");

      globalThis.window = { location: { host: "localhost:3000", protocol: "http:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "localhost:3000");

      globalThis.window = { location: { host: "apollo.localhost:3000", protocol: "http:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "localhost:3000");

      // P1-QA-001: Dot-boundary enforcement prevents lookalike domain hijacking
      globalThis.window = { location: { host: "evilcareflowhealth.com", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "evilcareflowhealth.com");

      globalThis.window = { location: { host: "localhost:3000.evil.com", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "localhost:3000.evil.com");

      globalThis.window = { location: { host: "evilstaging.careflowhealth.com", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "careflowhealth.com");

      globalThis.window = { location: { host: "APOLLO.CAREFLOWHEALTH.COM.", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "careflowhealth.com");

      globalThis.window = { location: { host: "evilcareflowhealth.com.", protocol: "https:" } };
      assert.equal(apiCustom.getClientTenantBaseDomain(), "evilcareflowhealth.com");

      process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "custom.careflow.io.";
      assert.equal(apiCustom.getClientTenantBaseDomain(), "custom.careflow.io");
    });

    // Partial fakeBrand without domain/stagingDomain (mirrors resilience/sync test mocks)
    const partialBrand = {
      BRAND_CONFIG: {
        storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "docspace_auth_token" },
        assets: { emblem: "/emblem.png", logo: "/logo.png" },
      },
    };
    const apiPartial = loadTsModule("lib/api.ts", (id) => {
      if (id === "./logger") return { logger: fakeLogger };
      if (id === "@/config/brand.config") return partialBrand;
      throw new Error(`Unexpected import: ${id}`);
    });

    withIsolatedEnv({ NODE_ENV: "production" }, () => {
      delete globalThis.window;
      const base = apiPartial.getClientTenantBaseDomain();
      assert.equal(base, "gosmartclinic.com");
      assert.ok(!base.includes("undefined"));
      globalThis.window = { location: { host: "apollo.staging.gosmartclinic.com", protocol: "https:" } };
      assert.equal(apiPartial.getClientTenantBaseDomain(), "staging.gosmartclinic.com");
    });

    // P1-QA-R2-001: Adversarial dot-only/whitespace BRAND_CONFIG.domain and omitted assets
    const dotBrand = { BRAND_CONFIG: { domain: "  ...  ", stagingDomain: "  ...  " } };
    const apiDotMock = loadTsModule("lib/api.ts", (id) => {
      if (id === "./logger") return { logger: fakeLogger };
      if (id === "@/config/brand.config") return dotBrand;
      throw new Error(`Unexpected import: ${id}`);
    });
    const seoDotMock = loadTsModule("lib/seo.ts", (id) => {
      if (id === "@/config/brand.config") return dotBrand;
      throw new Error(`Unexpected import: ${id}`);
    });
    withIsolatedEnv({ NODE_ENV: "production" }, () => {
      globalThis.window = { location: { host: "clinic.staging", protocol: "https:" } };
      assert.equal(apiDotMock.getClientTenantBaseDomain(), "clinic.staging");
      delete globalThis.window;
      assert.equal(apiDotMock.getClientTenantBaseDomain(), "gosmartclinic.com");
      assert.equal(seoDotMock.getTenantBaseDomain(), "gosmartclinic.com");
      assert.equal(seoDotMock.getSiteUrl(), "https://gosmartclinic.com");
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

await testCase("test_seo_and_edge_domain_precedence_isolated_env", () => {
  const edgeMod = loadTsModule("lib/tenant-edge.ts");

  withIsolatedEnv({ NEXT_PUBLIC_BRAND_NAME: "Acme Health", NODE_ENV: "production" }, () => {
    const brandMod = loadBrandConfigWithEnv({ NEXT_PUBLIC_BRAND_NAME: "Acme Health" });
    const seoMod = loadTsModule("lib/seo.ts", (id) => {
      if (id === "@/config/brand.config") return brandMod;
      throw new Error(`Unexpected import in seo.ts: ${id}`);
    });

    // 1. Production with NEXT_PUBLIC_BRAND_NAME slug only
    assert.equal(seoMod.getTenantBaseDomain(), "acmehealth.com");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "acmehealth.com");
    assert.equal(seoMod.getSiteUrl(), "https://acmehealth.com");
    assert.equal(seoMod.getTenantPublicUrl("apollo"), "https://apollo.acmehealth.com");

    // 2. NEXT_PUBLIC_TENANT_BASE_DOMAIN overrides brand slug
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "staging.acmehealth.com.";
    assert.equal(seoMod.getTenantBaseDomain(), "staging.acmehealth.com");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "staging.acmehealth.com");
    assert.equal(seoMod.isStagingDomain(), true);

    // 3. TENANT_BASE_DOMAIN overrides NEXT_PUBLIC_TENANT_BASE_DOMAIN
    process.env.TENANT_BASE_DOMAIN = "clinic.acmehealth.com";
    assert.equal(seoMod.getTenantBaseDomain(), "clinic.acmehealth.com");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "clinic.acmehealth.com");

    // 4. Empty-string env values fall back cleanly to dev localhost:3000 or prod brand slug
    process.env.TENANT_BASE_DOMAIN = "   ";
    process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "";
    assert.equal(seoMod.getTenantBaseDomain(), "acmehealth.com");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "acmehealth.com");

    process.env.NODE_ENV = "development";
    assert.equal(seoMod.getTenantBaseDomain(), "localhost:3000");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "localhost:3000");
    assert.equal(seoMod.getSiteUrl(), "http://localhost:3000");
    assert.equal(seoMod.getTenantPublicUrl("apollo"), "http://apollo.localhost:3000");

    // P1-QA-002: NODE_ENV="test" symmetry across seo, edge, api, and staffUtils
    process.env.NODE_ENV = "test";
    assert.equal(seoMod.getTenantBaseDomain(), "localhost:3000");
    assert.equal(edgeMod.getConfiguredBaseDomain(), "localhost:3000");
    const apiForTestEnv = loadTsModule("lib/api.ts", (id) => {
      if (id === "./logger") return { logger: fakeLogger };
      if (id === "@/config/brand.config") return brandMod;
      throw new Error(`Unexpected import: ${id}`);
    });
    assert.equal(apiForTestEnv.getClientTenantBaseDomain(), "localhost:3000");
    const staffUtilsForTestEnv = loadTsModule("lib/staffUtils.ts");
    assert.equal(staffUtilsForTestEnv.getStaffBaseDomain(), "localhost:3000");

    // 5. cde6a8c getServerApiUrl empty-string trimming preserved
    process.env.BACKEND_INTERNAL_URL = "  ";
    process.env.API_URL = "";
    process.env.NEXT_PUBLIC_API_URL = "";
    assert.equal(seoMod.getServerApiUrl(), "http://127.0.0.1:8000");
    process.env.BACKEND_INTERNAL_URL = "http://127.0.0.1:9001/";
    assert.equal(seoMod.getServerApiUrl(), "http://127.0.0.1:9001");
  });
});

await testCase("test_staff_utils_and_reset_domain_fallback_zero_import", async () => {
  // Confirm both modules load with zero external imports (both CommonJS throwing require and ESM data-URI)
  const staffUtilsCjs = loadTsModule("lib/staffUtils.ts");
  const staffResetCjs = loadTsModule("lib/staffReset.ts");
  const staffUtilsEsm = await loadZeroImportEsm("lib/staffUtils.ts");
  const staffResetEsm = await loadZeroImportEsm("lib/staffReset.ts");

  assert.equal(typeof staffUtilsCjs.getStaffBaseDomain, "function");
  assert.equal(typeof staffResetCjs.validateStaffResetInput, "function");

  const prevWindow = globalThis.window;
  try {
    withIsolatedEnv({ NEXT_PUBLIC_BRAND_NAME: "CareFlow Clinic", NODE_ENV: "production" }, () => {
      delete globalThis.window;
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "careflowclinic.com");
      assert.equal(
        staffUtilsEsm.derivePreviewUsername("Dr. Priya Nair", "Apollo Care"),
        "priya.nair@apollocare.careflowclinic.com"
      );
      assert.equal(staffUtilsEsm.getStaffBaseDomain("override.clinic.org."), "override.clinic.org");

      globalThis.window = { location: { host: "apollo.staging.careflowclinic.com" } };
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "staging.careflowclinic.com");

      globalThis.window = { location: { host: "localhost:3000" } };
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "localhost:3000");

      globalThis.window = { location: { host: "apollo.localhost:3000" } };
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "localhost:3000");

      // P1-QA-001: Lookalike hosts must not match dot-bounded localhost:3000 or staging/default domains
      globalThis.window = { location: { host: "localhost:3000.evil.com" } };
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "careflowclinic.com");

      globalThis.window = { location: { host: "evilstaging.careflowclinic.com" } };
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "careflowclinic.com");

      delete globalThis.window;
      process.env.NODE_ENV = "development";
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "localhost:3000");

      // P1-QA-002: NODE_ENV === "test" parity across api, seo, edge, and staffUtils
      process.env.NODE_ENV = "test";
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "localhost:3000");

      process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN = "portal.careflowclinic.com";
      assert.equal(staffUtilsEsm.getStaffBaseDomain(), "portal.careflowclinic.com");

      const resetMsgCustomEnv = staffResetEsm.validateStaffResetInput({
        username: "riya@clinic",
        code: "123456",
        newPassword: "StrongPassword1!",
        confirmPassword: "StrongPassword1!",
        isStrong: true,
      });
      assert.ok(resetMsgCustomEnv.includes("name@clinic.portal.careflowclinic.com"));

      delete process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN;
      const resetMsgBrandSlug = staffResetEsm.validateStaffResetInput({
        username: "ab",
        code: "123456",
        newPassword: "StrongPassword1!",
        confirmPassword: "StrongPassword1!",
        isStrong: true,
      });
      assert.ok(resetMsgBrandSlug.includes("name@clinic.careflowclinic.com"));
    });
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

const SUBDOMAIN_BRAND_SCOPED_FILES = [
  "app/apex-dashboard-not-found/page.tsx",
  "app/tenant-not-found/page.tsx",
  "app/service-unavailable/page.tsx",
  "app/onboarding/page.tsx",
  "app/portal/page.tsx",
  "app/auth/handoff/page.tsx",
  "app/tenant-site/[slug]/layout.tsx",
  "app/tenant-site/[slug]/page.tsx",
  "app/tenant-site/[slug]/login/page.tsx",
  "app/tenant-site/[slug]/staff/reset-password/page.tsx",
  "app/tenant-site/[slug]/suspended-staff/page.tsx",
  "app/tenant-site/[slug]/suspended-dashboard/page.tsx",
  "app/tenant-site/[slug]/unavailable/page.tsx",
  "app/tenant-site/[slug]/auth/handoff/page.tsx",
  "app/tenant-site/[slug]/dashboard/layout.tsx",
  "app/tenant-site/[slug]/dashboard/page.tsx",
  "components/auth/SubdomainLoginForm.tsx",
  "components/auth/HandoffRedeemView.tsx",
  "components/auth/SuspendedDashboardView.tsx",
  "components/auth/EmailAuthForm.tsx",
  "components/auth/AuthSplitShell.tsx",
  "components/auth/AuthInput.tsx",
  "components/auth/PasswordStrengthChecklist.tsx",
  "components/auth/StaffResetPasswordForm.tsx",
  "components/portal/OwnerPortal.tsx",
  "components/portal/PortalHeader.tsx",
  "components/portal/PortalSidebar.tsx",
  "components/portal/PortalSetupTab.tsx",
  "components/portal/PortalOverviewTab.tsx",
  "components/portal/PortalAnalyticsRow.tsx",
  "components/portal/PortalAccountTab.tsx",
  "components/portal/portalConfig.ts",
  "components/dashboard/DashboardShell.tsx",
  "components/dashboard/DashboardSidebar.tsx",
  "components/dashboard/OverviewTab.tsx",
  "components/dashboard/overview/overviewTypes.ts",
  "components/dashboard/overview/OverviewKpiGrid.tsx",
  "components/dashboard/overview/OverviewAnalyticsRow.tsx",
  "components/dashboard/overview/OverviewOperationsRow.tsx",
  "components/dashboard/overview/OverviewTodayAppointments.tsx",
  "components/dashboard/PortalLoginAccessCard.tsx",
  "components/dashboard/calendar/views/AppointmentsSummaryStrip.tsx",
  "components/dashboard/StaffTab.tsx",
  "components/dashboard/StaffDirectory.tsx",
  "components/dashboard/StaffSummarySection.tsx",
  "components/dashboard/StaffDirectoryViews.tsx",
  "components/dashboard/StaffDirectoryPrimitives.tsx",
  "components/dashboard/StaffCalendarPopover.tsx",
  "components/dashboard/StaffMemberForm.tsx",
  "components/dashboard/EditStaffModal.tsx",
  "components/dashboard/StaffProfileContactCard.tsx",
  "components/dashboard/StaffResetCodeCard.tsx",
  "components/dashboard/settings/ClinicViewCard.tsx",
  "components/dashboard/settings/ClinicEditForm.tsx",
  "components/dashboard/settings/WorkingHoursSection.tsx",
  "components/dashboard/settings/ClinicSubdomainSection.tsx",
  "components/dashboard/settings/EmrPreferencesSection.tsx",
  "components/ui/EmptyState.tsx",
  "components/ui/PaginationBar.tsx",
  "components/ui/QuantityStepper.tsx",
  "components/ui/SearchFilterPopover.tsx",
  "components/ui/SegmentedTabs.tsx",
  "components/ui/SelectionDot.tsx",
  "components/ui/SummarySection.tsx",
  "components/dashboard/inventory/inventoryConstants.ts",
  "components/dashboard/inventory/inventoryDispatchUtils.ts",
  "components/dashboard/inventory/InventoryPaginationBar.tsx",
  "components/dashboard/inventory/InventoryFilterPopover.tsx",
  "components/dashboard/inventory/DispatchMobileCards.tsx",
  "components/dashboard/inventory/DispatchItemsTable.tsx",
  "components/dashboard/inventory/DispatchSelectionBar.tsx",
  "components/dashboard/inventory/DispatchDetailsSubview.tsx",
  "components/dashboard/inventory/DispatchConfirmModal.tsx",
  "components/dashboard/inventory/StockIntakeItemSearch.tsx",
  "components/dashboard/inventory/StockIntakeTab.tsx",
  "components/dashboard/inventory/EditBatchModal.tsx",
  "components/dashboard/inventory/InventoryHistoryTab.tsx",
  "components/dashboard/inventory/InventoryMobileFab.tsx",
  "components/dashboard/inventory/ReverseDeductionModal.tsx",
  "components/dashboard/inventory/InventorySummaryBar.tsx",
  "components/dashboard/inventory/AddItemModal.tsx",
  "components/dashboard/inventory/AddItemStepCatalogue.tsx",
  "components/dashboard/inventory/AddItemStepReview.tsx",
  "components/dashboard/inventory/AddStockModal.tsx",
  "components/dashboard/inventory/AddStockMoreDetails.tsx",
  "components/dashboard/inventory/InventoryItemDrawer.tsx",
  "components/dashboard/inventory/DrawerBatchesTab.tsx",
  "components/dashboard/inventory/DrawerTransactionsTab.tsx",
  "components/dashboard/inventory/DrawerOverviewTab.tsx",
  "components/dashboard/inventory/StockAdjustmentModal.tsx",
  "components/dashboard/inventory/InventoryTab.tsx",
  "components/dashboard/patients/patientUtils.ts",
  "components/dashboard/patients/PatientLookupField.tsx",
  "components/dashboard/patients/PatientQuickCreateForm.tsx",
  "components/dashboard/patients/PatientsTab.tsx",
  "components/dashboard/patients/PatientsTable.tsx",
  "components/dashboard/patients/NewPatientModal.tsx",
  "components/dashboard/patients/PatientTagChipInput.tsx",
  "components/dashboard/patients/PatientChartView.tsx",
  "components/dashboard/patients/PatientTimelineSubTab.tsx",
  "components/dashboard/patients/PatientVitalsSubTab.tsx",
  "components/dashboard/patients/PatientPrescriptionsSubTab.tsx",
  "components/dashboard/patients/PatientAttachmentsSubTab.tsx",
  "components/dashboard/patients/PatientProfileSubTab.tsx",
  "components/dashboard/patients/PatientPastVisitsDrawer.tsx",
  "components/dashboard/emr/AllergySafetyBanner.tsx",
  "components/dashboard/emr/AmendVoidModals.tsx",
  "components/dashboard/emr/ClinicalNotesSection.tsx",
  "components/dashboard/emr/PrescriptionBuilder.tsx",
  "components/dashboard/emr/PrescriptionPrintControls.tsx",
  "components/dashboard/emr/PrescriptionRowCard.tsx",
  "components/dashboard/emr/StartWalkInModal.tsx",
  "components/dashboard/emr/VisitWorkspace.tsx",
  "components/dashboard/emr/VisitWorkspaceChrome.tsx",
  "components/dashboard/emr/VitalsSection.tsx",
  "components/dashboard/emr/WalkInQueueStrip.tsx",
  "components/dashboard/emr/pdfPrintUtils.ts",
  "components/dashboard/emr/useEncounterNotesAutosave.ts",
  "components/landing/ApexOwnerAutoRedirect.tsx",
  "components/landing/landingConfig.ts",
  "components/landing/Navbar.tsx",
  "components/landing/Hero.tsx",
  "components/landing/Features.tsx",
  "components/landing/HowItWorks.tsx",
  "components/landing/Testimonials.tsx",
  "components/landing/FAQ.tsx",
  "components/landing/Footer.tsx",
  "components/ui/DatePickerPopover.tsx",
  "components/ui/MobileCarousel.tsx",
  "components/ui/MobileTopBar.tsx",
  "components/ui/PageHeader.tsx",
  "components/ui/MobileSearchFilterBar.tsx",
  "components/ui/MobileSummaryCard.tsx",
  "components/ui/FloatingActionButton.tsx",
  "app/privacy/page.tsx",
  "app/terms/page.tsx",
  "components/legal/LegalDocumentLayout.tsx",
  "components/legal/privacyContent.ts",
  "components/legal/termsContent.ts",
  "components/emr/emrAttachmentConstants.ts",
  "components/emr/EmrAttachmentLightbox.tsx",
  "components/emr/EmrAttachmentsPanel.tsx",
];

const SUBDOMAIN_PALETTE_STRICT_FILES = [
  "app/apex-dashboard-not-found/page.tsx",
  "app/tenant-not-found/page.tsx",
  "app/service-unavailable/page.tsx",
  "app/portal/page.tsx",
  "app/auth/handoff/page.tsx",
  "app/tenant-site/[slug]/layout.tsx",
  "app/tenant-site/[slug]/page.tsx",
  "app/tenant-site/[slug]/login/page.tsx",
  "app/tenant-site/[slug]/staff/reset-password/page.tsx",
  "app/tenant-site/[slug]/suspended-staff/page.tsx",
  "app/tenant-site/[slug]/suspended-dashboard/page.tsx",
  "app/tenant-site/[slug]/unavailable/page.tsx",
  "app/tenant-site/[slug]/auth/handoff/page.tsx",
  "app/tenant-site/[slug]/dashboard/layout.tsx",
  "app/tenant-site/[slug]/dashboard/page.tsx",
  "components/auth/SubdomainLoginForm.tsx",
  "components/auth/HandoffRedeemView.tsx",
  "components/auth/SuspendedDashboardView.tsx",
  "components/auth/AuthSplitShell.tsx",
  "components/auth/AuthInput.tsx",
  "components/auth/PasswordStrengthChecklist.tsx",
  "components/portal/OwnerPortal.tsx",
  "components/portal/PortalHeader.tsx",
  "components/portal/PortalSidebar.tsx",
  "components/portal/PortalSetupTab.tsx",
  "components/portal/PortalOverviewTab.tsx",
  "components/portal/PortalAnalyticsRow.tsx",
  "components/portal/PortalAccountTab.tsx",
  "components/portal/portalConfig.ts",
  "components/dashboard/settings/ClinicViewCard.tsx",
  "components/dashboard/settings/ClinicEditForm.tsx",
  "components/dashboard/settings/WorkingHoursSection.tsx",
  "components/dashboard/settings/ClinicSubdomainSection.tsx",
  "components/dashboard/settings/EmrPreferencesSection.tsx",
  "components/dashboard/overview/overviewTypes.ts",
  "components/dashboard/overview/OverviewKpiGrid.tsx",
  "components/dashboard/overview/OverviewAnalyticsRow.tsx",
  "components/dashboard/overview/OverviewOperationsRow.tsx",
  "components/dashboard/overview/OverviewTodayAppointments.tsx",
  "components/dashboard/calendar/views/AppointmentsSummaryStrip.tsx",
  "components/dashboard/StaffDirectory.tsx",
  "components/dashboard/StaffSummarySection.tsx",
  "components/dashboard/StaffDirectoryViews.tsx",
  "components/dashboard/StaffDirectoryPrimitives.tsx",
  "components/dashboard/StaffCalendarPopover.tsx",
  "components/dashboard/StaffMemberForm.tsx",
  "components/dashboard/EditStaffModal.tsx",
  "components/dashboard/StaffProfileContactCard.tsx",
  "components/dashboard/PortalLoginAccessCard.tsx",
  "components/ui/EmptyState.tsx",
  "components/ui/PaginationBar.tsx",
  "components/ui/QuantityStepper.tsx",
  "components/ui/SearchFilterPopover.tsx",
  "components/ui/SegmentedTabs.tsx",
  "components/ui/SelectionDot.tsx",
  "components/ui/SummarySection.tsx",
  "components/dashboard/inventory/inventoryConstants.ts",
  "components/dashboard/inventory/inventoryDispatchUtils.ts",
  "components/dashboard/inventory/InventoryPaginationBar.tsx",
  "components/dashboard/inventory/InventoryFilterPopover.tsx",
  "components/dashboard/inventory/DispatchMobileCards.tsx",
  "components/dashboard/inventory/DispatchItemsTable.tsx",
  "components/dashboard/inventory/DispatchSelectionBar.tsx",
  "components/dashboard/inventory/DispatchDetailsSubview.tsx",
  "components/dashboard/inventory/DispatchConfirmModal.tsx",
  "components/dashboard/inventory/StockIntakeItemSearch.tsx",
  "components/dashboard/inventory/StockIntakeTab.tsx",
  "components/dashboard/inventory/EditBatchModal.tsx",
  "components/dashboard/inventory/InventoryHistoryTab.tsx",
  "components/dashboard/inventory/InventoryMobileFab.tsx",
  "components/dashboard/inventory/ReverseDeductionModal.tsx",
  "components/dashboard/inventory/InventorySummaryBar.tsx",
  "components/dashboard/inventory/AddItemModal.tsx",
  "components/dashboard/inventory/AddItemStepCatalogue.tsx",
  "components/dashboard/inventory/AddItemStepReview.tsx",
  "components/dashboard/inventory/AddStockModal.tsx",
  "components/dashboard/inventory/AddStockMoreDetails.tsx",
  "components/dashboard/inventory/InventoryItemDrawer.tsx",
  "components/dashboard/inventory/DrawerBatchesTab.tsx",
  "components/dashboard/inventory/DrawerTransactionsTab.tsx",
  "components/dashboard/inventory/DrawerOverviewTab.tsx",
  "components/dashboard/inventory/StockAdjustmentModal.tsx",
  "components/dashboard/inventory/InventoryTab.tsx",
  "components/dashboard/patients/patientUtils.ts",
  "components/dashboard/patients/PatientLookupField.tsx",
  "components/dashboard/patients/PatientQuickCreateForm.tsx",
  "components/dashboard/patients/PatientsTab.tsx",
  "components/dashboard/patients/PatientsTable.tsx",
  "components/dashboard/patients/NewPatientModal.tsx",
  "components/dashboard/patients/PatientTagChipInput.tsx",
  "components/dashboard/patients/PatientChartView.tsx",
  "components/dashboard/patients/PatientTimelineSubTab.tsx",
  "components/dashboard/patients/PatientVitalsSubTab.tsx",
  "components/dashboard/patients/PatientPrescriptionsSubTab.tsx",
  "components/dashboard/patients/PatientAttachmentsSubTab.tsx",
  "components/dashboard/patients/PatientProfileSubTab.tsx",
  "components/dashboard/patients/PatientPastVisitsDrawer.tsx",
  "components/dashboard/emr/AllergySafetyBanner.tsx",
  "components/dashboard/emr/AmendVoidModals.tsx",
  "components/dashboard/emr/ClinicalNotesSection.tsx",
  "components/dashboard/emr/PrescriptionBuilder.tsx",
  "components/dashboard/emr/PrescriptionPrintControls.tsx",
  "components/dashboard/emr/PrescriptionRowCard.tsx",
  "components/dashboard/emr/StartWalkInModal.tsx",
  "components/dashboard/emr/VisitWorkspace.tsx",
  "components/dashboard/emr/VisitWorkspaceChrome.tsx",
  "components/dashboard/emr/VitalsSection.tsx",
  "components/dashboard/emr/WalkInQueueStrip.tsx",
  "components/dashboard/emr/pdfPrintUtils.ts",
  "components/dashboard/emr/useEncounterNotesAutosave.ts",
  "components/landing/ApexOwnerAutoRedirect.tsx",
  "components/landing/landingConfig.ts",
  "components/landing/Navbar.tsx",
  "components/landing/Hero.tsx",
  "components/landing/Features.tsx",
  "components/landing/HowItWorks.tsx",
  "components/landing/Testimonials.tsx",
  "components/landing/FAQ.tsx",
  "components/landing/Footer.tsx",
  "components/ui/DatePickerPopover.tsx",
  "components/ui/MobileCarousel.tsx",
  "components/ui/MobileTopBar.tsx",
  "components/ui/PageHeader.tsx",
  "components/ui/MobileSearchFilterBar.tsx",
  "components/ui/MobileSummaryCard.tsx",
  "components/ui/FloatingActionButton.tsx",
  "app/privacy/page.tsx",
  "app/terms/page.tsx",
  "components/legal/LegalDocumentLayout.tsx",
  "components/legal/privacyContent.ts",
  "components/legal/termsContent.ts",
  "components/emr/emrAttachmentConstants.ts",
  "components/emr/EmrAttachmentLightbox.tsx",
  "components/emr/EmrAttachmentsPanel.tsx",
];

const HARDCODED_PALETTE_RE = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
const HARDCODED_HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const HARDCODED_BRAND_RE = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

function extractBlock(src, startMarker, endMarker, label) {
  const normalized = src.replace(/\r\n/g, "\n");
  const start = normalized.indexOf(startMarker);
  assert.notEqual(start, -1, `Missing start marker for ${label}: ${startMarker}`);
  const end = normalized.indexOf(endMarker, start);
  assert.notEqual(end, -1, `Missing end marker for ${label}: ${endMarker}`);
  return normalized.slice(start, end + endMarker.length);
}

await testCase("test_zero_hardcoded_brand_literals_across_subdomain_files", () => {
  for (const rel of SUBDOMAIN_BRAND_SCOPED_FILES) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const match = src.match(HARDCODED_BRAND_RE);
    assert.equal(match, null, `${rel} contains hardcoded brand/domain literal: ${match?.[0]}`);
  }
});

await testCase("test_dashboard_subdomain_components_use_brand_tokens", () => {
  // 1. All standalone subdomain routes and components
  for (const rel of SUBDOMAIN_PALETTE_STRICT_FILES) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const paletteMatch = src.match(HARDCODED_PALETTE_RE);
    assert.equal(paletteMatch, null, `${rel} contains hardcoded palette class: ${paletteMatch?.[0]}`);
    const hexMatch = src.match(HARDCODED_HEX_RE);
    assert.equal(hexMatch, null, `${rel} contains raw hex color: ${hexMatch?.[0]}`);
  }

  // 2. Targeted blocks in DashboardShell.tsx (3 Owner Portal entry points)
  const shellSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");
  const shellBlocks = [
    extractBlock(shellSrc, "{!isStaff && onOpenPortal && (", "      )}", "DashboardShell dropdown Owner Portal"),
    extractBlock(shellSrc, "{!isStaff && (", "                </button>\n              )}", "DashboardShell mobile drawer Owner Portal"),
    extractBlock(
      fs.readFileSync(path.join(root, "components/dashboard/DashboardSidebar.tsx"), "utf8"),
      "{showOwnerPortal && (",
      "          </button>\n        )}",
      "DashboardSidebar desktop sidebar Owner Portal"
    ),
  ];
  for (const block of shellBlocks) {
    assert.ok(!HARDCODED_PALETTE_RE.test(block), `DashboardShell Portal block has hardcoded palette class:\n${block}`);
    assert.ok(!HARDCODED_HEX_RE.test(block), `DashboardShell Portal block has raw hex color:\n${block}`);
    assert.ok(block.includes("brand-"), `DashboardShell Portal block must use brand-* tokens:\n${block}`);
    assert.ok(block.includes("focus-visible:ring-brand-500"), "DashboardShell Portal block must use focus-visible:ring-brand-500");
  }

  // 3. OverviewTab.tsx (welcome/booking banner removed in desktop redesign) stays on-palette
  const overviewSrc = fs.readFileSync(path.join(root, "components/dashboard/OverviewTab.tsx"), "utf8");
  assert.ok(!HARDCODED_PALETTE_RE.test(overviewSrc), "OverviewTab has hardcoded palette class");
  assert.ok(!HARDCODED_HEX_RE.test(overviewSrc), "OverviewTab has raw hex color");
  const sidebarSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");
  assert.ok(
    sidebarSrc.includes("buildClinicSubdomainUrl(clinicSlug"),
    "DashboardShell must derive the sidebar clinic host via buildClinicSubdomainUrl"
  );

  // 4. StaffResetPasswordForm.tsx subdomain additions
  const staffResetSrc = fs.readFileSync(path.join(root, "components/auth/StaffResetPasswordForm.tsx"), "utf8");
  assert.ok(!staffResetSrc.includes("#e2e8f0"), "StaffResetPasswordForm must not hardcode #e2e8f0");
  assert.ok(staffResetSrc.includes("var(--hospital-border)"), "StaffResetPasswordForm must use --hospital-border");
  assert.ok(staffResetSrc.includes("text-brand-700 uppercase tracking-wider"), "StaffResetPasswordForm clinic label must use text-brand-700");

  // 5. ClinicSubdomainSection.tsx brand tokens
  const renameSrc = fs.readFileSync(path.join(root, "components/dashboard/settings/ClinicSubdomainSection.tsx"), "utf8");
  assert.ok(renameSrc.includes("bg-brand-50") && renameSrc.includes("text-brand-800") && renameSrc.includes("bg-brand-700"));
});

await testCase("test_dynamic_rebrand_ssr_propagation", () => {
  const rebrandConfig = {
    BRAND_CONFIG: {
      name: "RebrandMed Health",
      poweredBy: "Powered by RebrandMed Health",
      formatMetaTitle: (t) => (t ? `${t} - RebrandMed Health` : "RebrandMed Health"),
    },
  };
  const nextLinkMock = {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
  };
  const nextNavMock = {
    useRouter: () => ({ replace: () => {} }),
    useSearchParams: () => ({ get: () => null }),
  };
  const apiMock = {
    ApiError: class ApiError extends Error {},
    buildApexDomainUrl: (p) => `https://rebrandmedhealth.com${p}`,
    getClientTenantBaseDomain: () => "rebrandmedhealth.com",
    loginWithEmail: async () => ({}),
    getOptionalCurrentDoctor: async () => null,
    redeemAuthHandoff: async () => ({}),
  };
  const loggerMock = { logger: { action: () => {}, warn: () => {}, error: () => {}, info: () => {} } };

  const loginMod = loadComponent("components/auth/SubdomainLoginForm.tsx", {
    "@/lib/api": apiMock,
    "next/navigation": nextNavMock,
    "next/link": nextLinkMock,
    "@/hooks/useRedirectIfAuthenticated": { useRedirectIfAuthenticated: () => ({ redirecting: false }) },
    "@/config/brand.config": rebrandConfig,
    "@/lib/logger": loggerMock,
  });
  const loginHtml = renderToStaticMarkup(
    React.createElement(loginMod.default, { clinicSlug: "lotus", clinicName: "Lotus Care", clinicLogoUrl: null })
  );
  assert.ok(loginHtml.includes("Powered by RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(loginHtml));
  assert.ok(!HARDCODED_PALETTE_RE.test(loginHtml));

  const handoffErrorMod = loadComponent("components/auth/HandoffRedeemView.tsx", {
    react: { ...React, __esModule: true, default: React, useState: () => ["error", () => {}], useRef: (v) => ({ current: v }), useEffect: () => {} },
    "next/link": nextLinkMock,
    "next/navigation": nextNavMock,
    "@/config/brand.config": rebrandConfig,
    "@/lib/api": apiMock,
  });
  const handoffTenantHtml = renderToStaticMarkup(
    React.createElement(handoffErrorMod.default, { mode: "tenant", clinicName: "Lotus Care", clinicLogoUrl: null })
  );
  assert.ok(handoffTenantHtml.includes("Powered by RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(handoffTenantHtml));
  assert.ok(!HARDCODED_PALETTE_RE.test(handoffTenantHtml));

  const handoffOwnerHtml = renderToStaticMarkup(
    React.createElement(handoffErrorMod.default, { mode: "owner_portal", clinicName: null, clinicLogoUrl: null })
  );
  assert.ok(handoffOwnerHtml.includes("Log in to RebrandMed Health"));
  assert.ok(handoffOwnerHtml.includes("Powered by RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(handoffOwnerHtml));

  const suspMod = loadComponent("components/auth/SuspendedDashboardView.tsx", {
    react: { ...React, __esModule: true, default: React, useState: () => [false, () => {}], useEffect: () => {} },
    "@/config/brand.config": rebrandConfig,
    "@/lib/api": apiMock,
  });
  const suspHtml = renderToStaticMarkup(
    React.createElement(suspMod.default, { clinicName: "Lotus Care" })
  );
  assert.ok(suspHtml.includes("Clinic Owner? Manage account on RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(suspHtml));
  assert.ok(!HARDCODED_PALETTE_RE.test(suspHtml));
});

await testCase("test_clinic_subdomain_ssr_render_smoke", () => {
  const apiMock = {
    buildClinicSubdomainUrl: (slug, p = "/") => `https://${slug}.testmedclinic.com${p}`,
    checkTenantSlugAvailability: async () => ({ available: true, normalized_slug: "apollo-care", affected_staff_count: 2, has_android_build: true, suggestions: [] }),
    getClientTenantBaseDomain: () => "testmedclinic.com",
    renameTenantSlug: async () => ({}),
  };

  const slugUtilsMod = loadComponent("lib/slugUtils.ts", {});

  function createHookHarness(relPath, initialOverrides = {}) {
    const src = fs.readFileSync(path.join(root, relPath), "utf8");
    const stateNames = [...src.matchAll(/const\s+\[(\w+),\s*set\w+\]\s*=\s*useState/g)].map((m) => m[1]);
    const slots = [];
    let cursor = 0;

    const mod = loadComponent(relPath, {
      "@/lib/api": apiMock,
      "@/lib/slugUtils": slugUtilsMod,
      react: {
        ...React,
        __esModule: true,
        default: React,
        useState: (init) => {
          const idx = cursor++;
          const key = stateNames[idx];
          if (!key) throw new Error(`Unexpected useState hook at index ${idx} in ${relPath}`);
          if (!(idx in slots)) {
            slots[idx] = Object.prototype.hasOwnProperty.call(initialOverrides, key) ? initialOverrides[key] : init;
          }
          return [slots[idx], (next) => { slots[idx] = typeof next === "function" ? next(slots[idx]) : next; }];
        },
        useCallback: (fn) => fn,
        useEffect: () => {},
      },
    });

    return (props) => {
      cursor = 0;
      const html = renderToStaticMarkup(React.createElement(mod.default, props));
      assert.equal(cursor, stateNames.length, `All ${stateNames.length} useState hooks must run in ${relPath}`);
      return html;
    };
  }

  // ClinicSubdomainSection: initial + available + suggestions + confirm modal + post-rename summary
  const renderSubdomainAvailable = createHookHarness("components/dashboard/settings/ClinicSubdomainSection.tsx", {
    activeSlug: "apollo",
    candidateSlug: "apollo-care",
    availability: {
      available: true,
      normalized_slug: "apollo-care",
      affected_staff_count: 2,
      has_android_build: true,
      suggestions: [],
    },
    confirmOpen: true,
    renameResult: {
      old_slug: "apollo",
      new_slug: "apollo-care",
      new_url: "https://apollo-care.testmedclinic.com",
      staff_instructions: "Share updated User IDs with your team.",
      staff_rewrites: [{ staff_id: "s1", full_name: "Dr. Priya Nair", new_username: "priya@apollo-care.testmedclinic.com" }],
    },
  });
  const subAvailHtml = renderSubdomainAvailable({ currentSlug: "apollo", isStaff: false });
  assert.ok(subAvailHtml.includes('data-testid="clinic-subdomain-section"'));
  assert.ok(subAvailHtml.includes('data-testid="slug-rename-summary"'));
  assert.ok(subAvailHtml.includes("apollo-care.testmedclinic.com is available"));
  assert.ok(subAvailHtml.includes("This will change the User IDs of 2 staff members."));
  assert.ok(subAvailHtml.includes("bg-brand-50") && subAvailHtml.includes("bg-brand-700") && subAvailHtml.includes("text-brand-950"));
  assert.ok(!HARDCODED_PALETTE_RE.test(subAvailHtml), "ClinicSubdomainSection rendered HTML must have zero hardcoded palette classes");

  const renderSubdomainUnavailable = createHookHarness("components/dashboard/settings/ClinicSubdomainSection.tsx", {
    activeSlug: "apollo",
    candidateSlug: "taken-slug",
    availability: {
      available: false,
      normalized_slug: "taken-slug",
      reason: "Already taken",
      affected_staff_count: 0,
      has_android_build: false,
      suggestions: ["taken-slug-1", "taken-slug-2"],
    },
  });
  const subUnavailHtml = renderSubdomainUnavailable({ currentSlug: "apollo", isStaff: false });
  assert.ok(subUnavailHtml.includes("Already taken") && subUnavailHtml.includes("text-rose-600"));
  assert.ok(subUnavailHtml.includes("taken-slug-1") && subUnavailHtml.includes("bg-brand-50"));
  assert.ok(!HARDCODED_PALETTE_RE.test(subUnavailHtml), "ClinicSubdomainSection unavailable HTML must have zero hardcoded palette classes");

  // Staff cannot render ClinicSubdomainSection
  const subStaffHtml = renderSubdomainAvailable({ currentSlug: "apollo", isStaff: true });
  assert.equal(subStaffHtml, "");
});

await testCase("test_service_unavailable_page_ssot_and_internal_block", async () => {
  const src = fs.readFileSync(path.join(root, "app/service-unavailable/page.tsx"), "utf8");
  assert.ok(!/\bfetch\s*\(|resolveEdgeTenant/.test(src), "service-unavailable page must make zero backend fetches");
  assert.ok(src.includes("bg-hospital-surface") && src.includes("bg-brand-600"));

  const rebrandConfig = {
    BRAND_CONFIG: {
      name: "RebrandMed Health",
      formatMetaTitle: (t) => (t ? `${t} - RebrandMed Health` : "RebrandMed Health"),
    },
  };
  const mod = loadComponent("app/service-unavailable/page.tsx", {
    "next/link": {
      __esModule: true,
      default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
    },
    "@/config/brand.config": rebrandConfig,
    "@/components/brand/BrandLogo": {
      __esModule: true,
      default: () => React.createElement("div", { "data-testid": "brand-logo" }, "RebrandMed Health"),
    },
  });
  assert.equal(mod.metadata.title, "Service Temporarily Unavailable - RebrandMed Health");
  assert.deepEqual(mod.metadata.robots, { index: false, follow: false });

  const html = renderToStaticMarkup(React.createElement(mod.default));
  assert.ok(html.includes("RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(html));
  assert.ok(!HARDCODED_PALETTE_RE.test(html));

  const edgeMod = loadTsModule("lib/tenant-edge.ts");
  assert.ok(edgeMod.INTERNAL_ONLY_PATH_PREFIXES.includes("/service-unavailable"));
  const directHit = await edgeMod.evaluateEdgeRequest({
    rawHost: "gosmartclinic.com",
    pathname: "/service-unavailable",
    protocol: "https",
  });
  assert.equal(directHit.action, "rewrite");
  assert.equal(directHit.status, 404);
  assert.equal(directHit.target, "/tenant-not-found");
});

function createLegalPageHarness(brandConfig) {
  const nextLinkMock = {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
  };
  const brandLogoMock = {
    __esModule: true,
    default: () => React.createElement("span", null, brandConfig.name),
  };
  const utilsMock = {
    cn: (...inputs) => inputs.flat().filter(Boolean).join(" "),
  };
  const badgeMod = loadComponent("components/ui/Badge.tsx", {
    "@/lib/utils": utilsMock,
  });
  const cardMod = loadComponent("components/ui/Card.tsx", {
    "@/lib/utils": utilsMock,
  });
  const navbarMock = {
    __esModule: true,
    default: () => React.createElement("header", { "data-testid": "legal-navbar" }),
  };
  const landingConfigMod = loadComponent("components/landing/landingConfig.ts", {
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
  });
  const footerMod = loadComponent("components/landing/Footer.tsx", {
    "next/link": nextLinkMock,
    "@/components/brand/BrandLogo": brandLogoMock,
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
    "@/components/landing/landingConfig": landingConfigMod,
  });
  const layoutMod = loadComponent("components/legal/LegalDocumentLayout.tsx", {
    "next/link": nextLinkMock,
    "@/components/landing/Navbar": navbarMock,
    "@/components/landing/Footer": footerMod,
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
  });
  const privacyContentMod = loadComponent("components/legal/privacyContent.ts", {
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
  });
  const termsContentMod = loadComponent("components/legal/termsContent.ts", {
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
    "./privacyContent": privacyContentMod,
  });
  const privacyPageMod = loadComponent("app/privacy/page.tsx", {
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
    "@/components/legal/LegalDocumentLayout": layoutMod,
    "@/components/legal/privacyContent": privacyContentMod,
  });
  const termsPageMod = loadComponent("app/terms/page.tsx", {
    "@/config/brand.config": { BRAND_CONFIG: brandConfig },
    "@/components/legal/LegalDocumentLayout": layoutMod,
    "@/components/legal/termsContent": termsContentMod,
  });
  return { privacyPageMod, termsPageMod, privacyContentMod, termsContentMod };
}

function assertLegalTocAnchorParity(html, sections) {
  const seenIds = new Set();
  for (const section of sections) {
    assert.match(section.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Invalid kebab-case section id: ${section.id}`);
    assert.ok(!seenIds.has(section.id), `Duplicate section id: ${section.id}`);
    seenIds.add(section.id);
    assert.ok(html.includes(`href="#${section.id}"`), `Missing TOC link href="#${section.id}"`);
    assert.ok(html.includes(`id="${section.id}"`), `Missing section element id="${section.id}"`);
  }
  assert.ok(html.includes("scroll-mt-24"), "Legal sections must include scroll-mt-24 to clear sticky Navbar");
}

await testCase("test_privacy_page_metadata_and_ssr_content", () => {
  const defaultBrand = loadBrandConfigWithEnv({});
  const { privacyPageMod, privacyContentMod } = createLegalPageHarness(defaultBrand.BRAND_CONFIG);

  assert.equal(privacyPageMod.metadata.title, "Privacy Policy - GoSmart Clinic");
  assert.equal(privacyPageMod.metadata.alternates.canonical, "/privacy");
  assert.deepEqual(privacyPageMod.metadata.robots, { index: true, follow: true });

  const doc = privacyContentMod.getPrivacyDocumentData(defaultBrand.BRAND_CONFIG);
  const html = renderToStaticMarkup(React.createElement(privacyPageMod.default));

  assert.ok(html.includes("Privacy Policy"));
  assert.ok(html.includes("Google API Services User Data Policy"));
  assert.ok(html.includes("Limited Use"));
  assert.ok(html.includes("Digital Personal Data Protection Act, 2023"));
  assert.ok(html.includes("Patient Booking Information"));
  assert.ok(html.includes("mailto:privacy@gosmartclinic.com"));
  assert.ok(html.includes("mailto:support@gosmartclinic.com"));
  assert.ok(html.includes('href="/terms"'));
  assertLegalTocAnchorParity(html, doc.sections);
});

await testCase("test_terms_page_metadata_and_ssr_content", () => {
  const defaultBrand = loadBrandConfigWithEnv({});
  const { termsPageMod, termsContentMod } = createLegalPageHarness(defaultBrand.BRAND_CONFIG);

  assert.equal(termsPageMod.metadata.title, "Terms of Service - GoSmart Clinic");
  assert.equal(termsPageMod.metadata.alternates.canonical, "/terms");
  assert.deepEqual(termsPageMod.metadata.robots, { index: true, follow: true });

  const doc = termsContentMod.getTermsDocumentData(defaultBrand.BRAND_CONFIG);
  const html = renderToStaticMarkup(React.createElement(termsPageMod.default));

  assert.ok(html.includes("Terms of Service"));
  assert.ok(html.includes("Not Medical Advice"));
  assert.ok(html.includes("112"));
  assert.ok(html.includes("911"));
  assert.ok(html.includes("Clinic Accounts, Subdomains"));
  assert.ok(html.includes("Acceptable Use Policy"));
  assert.ok(html.includes("mailto:support@gosmartclinic.com"));
  assert.ok(html.includes("mailto:privacy@gosmartclinic.com"));
  assert.ok(html.includes('href="/privacy"'));
  assertLegalTocAnchorParity(html, doc.sections);
});

await testCase("test_legal_pages_dynamic_rebrand_ssr_propagation", () => {
  const fullRebrand = {
    name: "RebrandMed Health",
    domain: "rebrandmedhealth.com",
    siteUrl: "https://rebrandmedhealth.com",
    description: "RebrandMed Health clinic platform.",
    backToHome: "Back to RebrandMed Health Home",
    copyright: () => "© 2026 RebrandMed Health Platform. All rights reserved.",
    contact: {
      privacyEmail: "dpo@rebrandmedhealth.com",
      supportEmail: "help@rebrandmedhealth.com",
    },
    formatMetaTitle: (t) => (t ? `${t} - RebrandMed Health` : "RebrandMed Health"),
  };
  const { privacyPageMod, termsPageMod } = createLegalPageHarness(fullRebrand);
  const privacyHtml = renderToStaticMarkup(React.createElement(privacyPageMod.default));
  const termsHtml = renderToStaticMarkup(React.createElement(termsPageMod.default));

  assert.equal(privacyPageMod.metadata.title, "Privacy Policy - RebrandMed Health");
  assert.equal(termsPageMod.metadata.title, "Terms of Service - RebrandMed Health");
  for (const html of [privacyHtml, termsHtml]) {
    assert.ok(html.includes("RebrandMed Health"));
    assert.ok(html.includes("rebrandmedhealth.com"));
    assert.ok(html.includes("mailto:dpo@rebrandmedhealth.com"));
    assert.ok(html.includes("mailto:help@rebrandmedhealth.com"));
    assert.ok(!HARDCODED_BRAND_RE.test(html), "Rebranded legal HTML leaked GoSmart brand literal");
    assert.ok(!HARDCODED_PALETTE_RE.test(html), "Legal HTML leaked off-theme palette class");
    assert.ok(!html.includes("undefined"), "Legal HTML rendered undefined fallback");
  }

  // Partial BRAND_CONFIG mock without `contact` must safely fall back without `undefined`
  const partialRebrand = {
    name: "PartialCare",
    domain: "partialcare.io",
    description: "PartialCare platform.",
    copyright: () => "© 2026 PartialCare.",
    formatMetaTitle: (t) => (t ? `${t} - PartialCare` : "PartialCare"),
  };
  const partialHarness = createLegalPageHarness(partialRebrand);
  const partialPrivacyHtml = renderToStaticMarkup(React.createElement(partialHarness.privacyPageMod.default));
  const partialTermsHtml = renderToStaticMarkup(React.createElement(partialHarness.termsPageMod.default));
  for (const html of [partialPrivacyHtml, partialTermsHtml]) {
    assert.ok(html.includes("mailto:privacy@partialcare.io"));
    assert.ok(html.includes("mailto:support@partialcare.io"));
    assert.ok(!html.includes("undefined"));
    assert.ok(!HARDCODED_BRAND_RE.test(html));
  }

  // Whitespace-only direct inputs must trim before || fallback (P2-QA-001)
  const whitespaceContact = partialHarness.privacyContentMod.buildLegalContact({
    name: "   ",
    domain: "\t ",
    siteUrl: "  ",
    backToHome: "   ",
    contact: { privacyEmail: " ", supportEmail: "\n " },
  });
  assert.deepEqual(whitespaceContact, {
    brandName: "Clinic Platform",
    brandDomain: "example.com",
    brandSiteUrl: "https://example.com",
    backToHome: "Back to Clinic Platform Home",
    privacyEmail: "privacy@example.com",
    supportEmail: "support@example.com",
  });
});

await testCase("test_legal_files_pass_brand_and_palette_ssot_gates", () => {
  const legalFiles = [
    "app/privacy/page.tsx",
    "app/terms/page.tsx",
    "components/legal/LegalDocumentLayout.tsx",
    "components/legal/privacyContent.ts",
    "components/legal/termsContent.ts",
  ];
  for (const rel of legalFiles) {
    assert.ok(SUBDOMAIN_BRAND_SCOPED_FILES.includes(rel), `${rel} missing from SUBDOMAIN_BRAND_SCOPED_FILES`);
    assert.ok(SUBDOMAIN_PALETTE_STRICT_FILES.includes(rel), `${rel} missing from SUBDOMAIN_PALETTE_STRICT_FILES`);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(HARDCODED_BRAND_RE), null, `${rel} matched HARDCODED_BRAND_RE`);
    assert.equal(src.match(HARDCODED_PALETTE_RE), null, `${rel} matched HARDCODED_PALETTE_RE`);
    assert.equal(src.match(HARDCODED_HEX_RE), null, `${rel} matched HARDCODED_HEX_RE`);
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
