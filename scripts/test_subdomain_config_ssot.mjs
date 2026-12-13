#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();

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
console.log("Phase 1: Brand & Domain Config SSOT Alignment Suite");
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
      assert.equal(apiCustom.buildApexDomainUrl("/insights"), "https://careflowhealth.com/insights");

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

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
