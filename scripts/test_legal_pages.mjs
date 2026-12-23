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

const HARDCODED_PALETTE_RE = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
const HARDCODED_HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const HARDCODED_BRAND_RE = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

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

async function withIsolatedEnv(overrides, fn) {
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
      "NEXT_PUBLIC_GOOGLE_CLIENT_ID",
      "PROXY_SHARED_SECRET",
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
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(snapshot)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function loadBrandConfigWithEnv(envOverrides = {}) {
  return withIsolatedEnv(envOverrides, () =>
    loadTsModule("config/brand.config.ts", (id) => {
      if (id === "@/components/brand/StethoscopeHeartPulseIcon") {
        return { StethoscopeHeartPulseIcon: () => null };
      }
      throw new Error(`Unexpected import in brand.config.ts: ${id}`);
    })
  );
}

const nextLinkMock = {
  __esModule: true,
  default: ({ href, children, ...rest }) =>
    React.createElement("a", { href, ...rest }, children),
};

const fakeLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  getSessionId: () => "test-legal-session",
};

function createLegalHarness(brandConfig) {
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
  return {
    footerMod,
    privacyPageMod,
    termsPageMod,
    privacyContentMod,
    termsContentMod,
  };
}

function assertTocAnchorParity(html, sections) {
  const seen = new Set();
  for (const section of sections) {
    assert.match(section.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(!seen.has(section.id), `Duplicate section id: ${section.id}`);
    seen.add(section.id);
    assert.ok(html.includes(`href="#${section.id}"`), `Missing TOC link #${section.id}`);
    assert.ok(html.includes(`id="${section.id}"`), `Missing section element id="${section.id}"`);
  }
  assert.ok(html.includes("scroll-mt-24"), "Legal sections must include scroll-mt-24");
}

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

console.log("\n=== P0-4 Legal Pages, Links & Verification Suite ===");

await testCase("test_privacy_page_metadata_and_ssr_content", async () => {
  const defaultBrand = await loadBrandConfigWithEnv({});
  const { privacyPageMod, privacyContentMod } = createLegalHarness(defaultBrand.BRAND_CONFIG);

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
  assertTocAnchorParity(html, doc.sections);
});

await testCase("test_terms_page_metadata_and_ssr_content", async () => {
  const defaultBrand = await loadBrandConfigWithEnv({});
  const { termsPageMod, termsContentMod } = createLegalHarness(defaultBrand.BRAND_CONFIG);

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
  assertTocAnchorParity(html, doc.sections);
});

await testCase("test_legal_pages_dynamic_rebrand_ssr_propagation", async () => {
  const customBrand = await loadBrandConfigWithEnv({
    NEXT_PUBLIC_BRAND_NAME: "RebrandMed Health",
    NEXT_PUBLIC_SUPPORT_EMAIL: "help@rebrandmedhealth.com",
    NEXT_PUBLIC_PRIVACY_EMAIL: "dpo@rebrandmedhealth.com",
  });
  const { privacyPageMod, termsPageMod } = createLegalHarness(customBrand.BRAND_CONFIG);

  assert.equal(privacyPageMod.metadata.title, "Privacy Policy - RebrandMed Health");
  assert.equal(termsPageMod.metadata.title, "Terms of Service - RebrandMed Health");

  for (const Page of [privacyPageMod.default, termsPageMod.default]) {
    const html = renderToStaticMarkup(React.createElement(Page));
    assert.ok(html.includes("RebrandMed Health"));
    assert.ok(html.includes("rebrandmedhealth.com"));
    assert.ok(html.includes("mailto:dpo@rebrandmedhealth.com"));
    assert.ok(html.includes("mailto:help@rebrandmedhealth.com"));
    assert.ok(!HARDCODED_BRAND_RE.test(html), "Rebranded legal page leaked GoSmart literal");
    assert.ok(!HARDCODED_PALETTE_RE.test(html), "Legal page leaked off-theme palette class");
    assert.ok(!html.includes("undefined"), "Legal page rendered undefined string");
  }
});

await testCase("test_footer_renders_privacy_terms_and_support_mailto", async () => {
  const defaultBrand = await loadBrandConfigWithEnv({});
  const defaultHarness = createLegalHarness(defaultBrand.BRAND_CONFIG);
  const defaultHtml = renderToStaticMarkup(React.createElement(defaultHarness.footerMod.default));

  assert.ok(defaultHtml.includes("md:grid-cols-12"), "Footer grid should use md:grid-cols-12");
  assert.ok(defaultHtml.includes("Quick Links"), "Footer should include Quick Links heading");
  assert.ok(defaultHtml.includes("Clinic Portals"), "Footer should include Clinic Portals heading");
  assert.ok(defaultHtml.includes('href="/privacy"'), "Footer must link to /privacy");
  assert.ok(defaultHtml.includes('href="/terms"'), "Footer must link to /terms");
  assert.ok(
    defaultHtml.includes('href="mailto:support@gosmartclinic.com"'),
    "Footer must include mailto:support@gosmartclinic.com"
  );
  assert.ok(defaultHtml.includes('aria-label="Footer legal links"'), "Bottom bar must include legal nav");
  assert.ok(!HARDCODED_PALETTE_RE.test(defaultHtml), "Footer leaked off-theme palette class");

  // Rebranded footer
  const customBrand = await loadBrandConfigWithEnv({
    NEXT_PUBLIC_BRAND_NAME: "CareFlow Clinic",
    NEXT_PUBLIC_SUPPORT_EMAIL: "care@careflowclinic.com",
  });
  const customHarness = createLegalHarness(customBrand.BRAND_CONFIG);
  const customHtml = renderToStaticMarkup(React.createElement(customHarness.footerMod.default));
  assert.ok(customHtml.includes('href="mailto:care@careflowclinic.com"'));
  assert.ok(customHtml.includes('href="/privacy"'));
  assert.ok(customHtml.includes('href="/terms"'));
  assert.ok(!HARDCODED_BRAND_RE.test(customHtml), "Rebranded footer leaked GoSmart literal");
  assert.ok(!customHtml.includes("undefined"));

  // Partial BRAND_CONFIG mock omitting `contact`
  const partialHarness = createLegalHarness({
    name: "PartialCare",
    domain: "partialcare.io",
    description: "PartialCare platform.",
    copyright: () => "© 2026 PartialCare.",
  });
  const partialHtml = renderToStaticMarkup(React.createElement(partialHarness.footerMod.default));
  assert.ok(partialHtml.includes('href="mailto:support@partialcare.io"'));
  assert.ok(!partialHtml.includes("undefined"));
  assert.ok(!HARDCODED_BRAND_RE.test(partialHtml));
});

await testCase("test_public_clinic_portal_footer_links_to_apex_legal_pages", async () => {
  const renderPortalForEnv = async (envOverrides) =>
    withIsolatedEnv(envOverrides, async () => {
      const brandMod = loadTsModule("config/brand.config.ts", (id) => {
        if (id === "@/components/brand/StethoscopeHeartPulseIcon") {
          return { StethoscopeHeartPulseIcon: () => null };
        }
        throw new Error(`Unexpected import: ${id}`);
      });
      const apiMod = loadTsModule("lib/api.ts", (id) => {
        if (id === "./logger" || id === "@/lib/logger") return { logger: fakeLogger };
        if (id === "@/config/brand.config") return brandMod;
        throw new Error(`Unexpected import in lib/api.ts: ${id}`);
      });
      const portalMod = loadComponent("components/public-booking/PublicClinicPortal.tsx", {
        "next/link": nextLinkMock,
        "@/components/brand/BrandLogo": {
          __esModule: true,
          default: () => React.createElement("span", null, brandMod.BRAND_CONFIG.name),
        },
        "@/config/brand.config": brandMod,
        "@/lib/api": apiMod,
        "@/components/public-booking/AppointmentBookingForm": {
          __esModule: true,
          default: () => null,
        },
        "@/hooks/useUrlTabState": {
          useUrlTabState: () => ["home", () => {}, () => {}],
        },
      });
      return renderToStaticMarkup(
        React.createElement(portalMod.default, {
          slug: "apollo",
          initialDoctor: {
            full_name: "Dr. Asha Verma",
            clinic_name: "Apollo Clinic",
            slug: "apollo",
            speciality: "General Medicine",
            location: "MG Road",
            bio: "Experienced physician.",
            services: {
              appointment: true,
              video_consultation: true,
              medicine_inventory: false,
              lab_reports: false,
            },
          },
          initialPractitioners: [],
        })
      );
    });

  const prodHtml = await renderPortalForEnv({ NODE_ENV: "production" });
  assert.ok(
    prodHtml.includes('href="https://gosmartclinic.com/privacy"'),
    "Production portal footer must link to apex /privacy"
  );
  assert.ok(
    prodHtml.includes('href="https://gosmartclinic.com/terms"'),
    "Production portal footer must link to apex /terms"
  );
  assert.ok(
    prodHtml.includes("For medical emergencies, please dial your local emergency services"),
    "Portal footer must preserve emergency disclaimer"
  );

  const devHtml = await renderPortalForEnv({ NODE_ENV: "development" });
  assert.ok(
    devHtml.includes('href="http://localhost:3000/privacy"'),
    "Development portal footer must link to localhost /privacy"
  );
  assert.ok(
    devHtml.includes('href="http://localhost:3000/terms"'),
    "Development portal footer must link to localhost /terms"
  );

  const rebrandProdHtml = await renderPortalForEnv({
    NODE_ENV: "production",
    NEXT_PUBLIC_BRAND_NAME: "RebrandMed Health",
    NEXT_PUBLIC_TENANT_BASE_DOMAIN: "rebrandmedhealth.com",
  });
  assert.ok(rebrandProdHtml.includes('href="https://rebrandmedhealth.com/privacy"'));
  assert.ok(rebrandProdHtml.includes('href="https://rebrandmedhealth.com/terms"'));
  assert.ok(rebrandProdHtml.includes("Powered by RebrandMed Health"));
  assert.ok(!HARDCODED_BRAND_RE.test(rebrandProdHtml), "Rebranded portal footer leaked GoSmart literal");
});

await testCase("test_email_auth_form_links_to_terms_and_privacy", async () => {
  await withIsolatedEnv({ NEXT_PUBLIC_BRAND_NAME: "CareFlow Clinic" }, async () => {
    const brandMod = loadTsModule("config/brand.config.ts", (id) => {
      if (id === "@/components/brand/StethoscopeHeartPulseIcon") {
        return { StethoscopeHeartPulseIcon: () => null };
      }
      throw new Error(`Unexpected import: ${id}`);
    });
    const brandLogoMock = {
      __esModule: true,
      default: () => React.createElement("span", null, brandMod.BRAND_CONFIG.name),
    };
    const cardMod = loadComponent("components/ui/Card.tsx", {
      "@/lib/utils": { cn: (...args) => args.filter(Boolean).join(" ") },
    });
    const statusBannerMod = loadComponent("components/ui/StatusBanner.tsx", {});
    const staffResetMod = loadComponent("lib/staffReset.ts", {});
    const pwdChecklistMod = loadComponent("components/auth/PasswordStrengthChecklist.tsx", {
      "@/lib/staffReset": staffResetMod,
    });
    const authSplitShellMod = loadComponent("components/auth/AuthSplitShell.tsx", {
      "next/link": nextLinkMock,
      "@/components/brand/BrandLogo": brandLogoMock,
      "@/components/ui/Card": cardMod,
      "@/config/brand.config": brandMod,
    });
    const authInputMod = loadComponent("components/auth/AuthInput.tsx", {});
    const authMod = loadComponent("components/auth/EmailAuthForm.tsx", {
      "next/navigation": {
        useRouter: () => ({ replace: () => {}, push: () => {} }),
        useSearchParams: () => new URLSearchParams(),
      },
      "@/hooks/useRedirectIfAuthenticated": {
        useRedirectIfAuthenticated: () => {},
      },
      "next/link": nextLinkMock,
      "@/lib/api": {
        loginWithEmail: async () => ({}),
        registerWithEmail: async () => ({}),
        authenticateWithGoogle: async () => ({}),
        verifyEmail: async () => ({}),
        resendVerificationEmail: async () => ({}),
      },
      "@/lib/logger": { logger: fakeLogger },
      "@/components/brand/BrandLogo": brandLogoMock,
      "@/config/brand.config": brandMod,
      "@/components/auth/AuthSplitShell": authSplitShellMod,
      "@/components/auth/AuthInput": authInputMod,
      "@/components/ui/StatusBanner": statusBannerMod,
      "@/components/auth/PasswordStrengthChecklist": pwdChecklistMod,
    });

    for (const mode of ["login", "register"]) {
      const html = renderToStaticMarkup(React.createElement(authMod.default, { mode }));
      assert.ok(
        html.includes("By continuing, you agree to our"),
        `EmailAuthForm (${mode}) must render legal consent notice`
      );
      assert.ok(html.includes('href="/terms"'), `EmailAuthForm (${mode}) must link to /terms`);
      assert.ok(html.includes('href="/privacy"'), `EmailAuthForm (${mode}) must link to /privacy`);
      assert.ok(html.includes("Terms of Service"));
      assert.ok(html.includes("Privacy Policy"));
      assert.ok(!HARDCODED_BRAND_RE.test(html), `EmailAuthForm (${mode}) leaked GoSmart literal`);
    }
  });
});

await testCase("test_sitemap_includes_privacy_and_terms_on_apex_only", async () => {
  const edgeMod = await loadZeroImportEsm("lib/tenant-edge.ts");
  let currentHost = "gosmartclinic.com";

  await withIsolatedEnv(
    {
      TENANT_BASE_DOMAIN: "gosmartclinic.com",
      NEXT_PUBLIC_TENANT_BASE_DOMAIN: "gosmartclinic.com",
      NODE_ENV: "production",
    },
    async () => {
      const sitemapMod = loadTsModule("app/sitemap.ts", (id) => {
        if (id === "next/headers") {
          return {
            headers: async () => ({
              get: (k) => (k.toLowerCase() === "host" ? currentHost : null),
            }),
          };
        }
        if (id === "@/lib/seo") {
          return {
            getSiteUrl: () => "https://gosmartclinic.com",
            getTenantPublicUrl: (slug) => `https://${slug}.gosmartclinic.com`,
          };
        }
        if (id === "@/lib/tenant-edge") {
          return {
            ...edgeMod,
            resolveEdgeTenant: async (host) =>
              host === "apollo.gosmartclinic.com"
                ? { found: true, status: "active", host_type: "primary", slug: "apollo" }
                : { found: false },
          };
        }
        throw new Error(`Unexpected import in app/sitemap.ts: ${id}`);
      });

      currentHost = "gosmartclinic.com";
      const apexEntries = await sitemapMod.default();
      const apexUrls = apexEntries.map((e) => e.url);
      assert.ok(apexUrls.includes("https://gosmartclinic.com/privacy"));
      assert.ok(apexUrls.includes("https://gosmartclinic.com/terms"));

      currentHost = "apollo.gosmartclinic.com";
      const subEntries = await sitemapMod.default();
      assert.deepEqual(
        subEntries.map((e) => e.url),
        ["https://apollo.gosmartclinic.com/"]
      );

      process.env.TENANT_BASE_DOMAIN = "staging.gosmartclinic.com";
      currentHost = "staging.gosmartclinic.com";
      const stagingEntries = await sitemapMod.default();
      assert.deepEqual(stagingEntries, []);
    }
  );
});

await testCase("test_legal_and_footer_ssot_gates", () => {
  const ssotSrc = fs.readFileSync(
    path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
    "utf8"
  );
  const files = [
    "app/privacy/page.tsx",
    "app/terms/page.tsx",
    "components/legal/LegalDocumentLayout.tsx",
    "components/legal/privacyContent.ts",
    "components/legal/termsContent.ts",
    "components/landing/Footer.tsx",
  ];
  for (const rel of files) {
    assert.ok(ssotSrc.includes(`"${rel}"`), `${rel} must be registered in test_subdomain_config_ssot.mjs`);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(HARDCODED_BRAND_RE), null, `${rel} matched HARDCODED_BRAND_RE`);
    assert.equal(src.match(HARDCODED_PALETTE_RE), null, `${rel} matched HARDCODED_PALETTE_RE`);
    assert.equal(src.match(HARDCODED_HEX_RE), null, `${rel} matched HARDCODED_HEX_RE`);
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
