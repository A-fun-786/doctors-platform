#!/usr/bin/env node

/**
 * Landing Page Redesign, Config SSOT, Accessibility & Dynamic Rebranding Suite
 * Verifies SSR rendering, dynamic BRAND_CONFIG propagation, theme token SSOT,
 * @layer utilities animation definitions, and ARIA semantics across:
 *   landingConfig, Navbar, Hero, Features, HowItWorks, Testimonials, FAQ, Footer, MobileCarousel
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..", "..", "..");
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

const HARDCODED_PALETTE_RE = /\b(?:emerald|teal|cyan|sky|blue|indigo)-\d+/;
const HARDCODED_HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
const HARDCODED_BRAND_RE = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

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

const nextLinkMock = {
  __esModule: true,
  default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
};
const nextImageMock = {
  __esModule: true,
  default: ({ src, alt, priority: _priority, ...rest }) =>
    React.createElement("img", { src, alt, ...rest }),
};

function createLandingHarness(brandConfig, reactOverride = React) {
  const brandMod = { BRAND_CONFIG: brandConfig };
  const brandLogoMock = {
    __esModule: true,
    default: () => React.createElement("span", { "data-testid": "brand-logo" }, brandConfig.name),
  };
  const mobileCarouselMod = loadComponent("components/ui/MobileCarousel.tsx", {
    react: reactOverride,
  });
  const landingConfigMod = loadComponent("components/landing/landingConfig.ts", {
    "@/config/brand.config": brandMod,
  });
  const sharedMocks = {
    react: reactOverride,
    "next/link": nextLinkMock,
    "next/image": nextImageMock,
    "@/config/brand.config": brandMod,
    "@/components/brand/BrandLogo": brandLogoMock,
    "@/components/ui/MobileCarousel": mobileCarouselMod,
    "@/components/landing/landingConfig": landingConfigMod,
  };

  return {
    landingConfigMod,
    mobileCarouselMod,
    Navbar: loadComponent("components/landing/Navbar.tsx", sharedMocks).default,
    Hero: loadComponent("components/landing/Hero.tsx", sharedMocks).default,
    Features: loadComponent("components/landing/Features.tsx", sharedMocks).default,
    HowItWorks: loadComponent("components/landing/HowItWorks.tsx", sharedMocks).default,
    Testimonials: loadComponent("components/landing/Testimonials.tsx", sharedMocks).default,
    FAQ: loadComponent("components/landing/FAQ.tsx", sharedMocks).default,
    Footer: loadComponent("components/landing/Footer.tsx", sharedMocks).default,
  };
}

console.log("============================================================");
console.log("Landing Redesign, Config SSOT & Accessibility Verification");
console.log("============================================================");

const defaultBrand = {
  name: "GoSmart Clinic",
  domain: "gosmartclinic.com",
  tagline: "Smart Clinic Management & Online Booking",
  description: "Digital operating system for modern healthcare clinics.",
  copyright: () => "© 2026 GoSmart Clinic. All rights reserved.",
  contact: { supportEmail: "support@gosmartclinic.com" },
};

check("All landing components and landingConfig pass brand, palette, and hex SSOT checks", () => {
  const files = [
    "components/landing/landingConfig.ts",
    "components/landing/Navbar.tsx",
    "components/landing/Hero.tsx",
    "components/landing/Features.tsx",
    "components/landing/HowItWorks.tsx",
    "components/landing/Testimonials.tsx",
    "components/landing/FAQ.tsx",
    "components/landing/Footer.tsx",
    "components/ui/MobileCarousel.tsx",
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(HARDCODED_BRAND_RE), null, `${rel} contains hardcoded brand literal`);
    assert.equal(src.match(HARDCODED_PALETTE_RE), null, `${rel} contains off-theme palette token`);
    assert.equal(src.match(HARDCODED_HEX_RE), null, `${rel} contains raw hex literal`);
    assert.ok(!src.includes("#preview"), `${rel} contains dead #preview anchor`);
    assert.ok(!src.includes("PreviewSection"), `${rel} references deleted PreviewSection`);
  }
  assert.equal(
    fs.existsSync(path.join(root, "components/landing/MobileCarousel.tsx")),
    false,
    "Legacy components/landing/MobileCarousel.tsx must be moved to components/ui/MobileCarousel.tsx"
  );
});

check("app/globals.css defines .animate-stat-lr inside @layer utilities for responsive lg: modifier support", () => {
  const css = fs.readFileSync(path.join(root, "app/globals.css"), "utf8");
  const layerIdx = css.indexOf("@layer utilities");
  const statLrIdx = css.indexOf(".animate-stat-lr");
  assert.ok(layerIdx !== -1 && statLrIdx > layerIdx, ".animate-stat-lr must reside inside @layer utilities");
});

check("SSR renders visible <h1> in Hero, section anchors, ARIA attributes, and zero dead links", () => {
  const h = createLandingHarness(defaultBrand);
  const fullHtml = [
    renderToStaticMarkup(React.createElement(h.Navbar)),
    renderToStaticMarkup(React.createElement(h.Hero)),
    renderToStaticMarkup(React.createElement(h.Features)),
    renderToStaticMarkup(React.createElement(h.HowItWorks)),
    renderToStaticMarkup(React.createElement(h.Testimonials)),
    renderToStaticMarkup(React.createElement(h.FAQ)),
    renderToStaticMarkup(React.createElement(h.Footer)),
  ].join("\n");

  const h1Matches = [...fullHtml.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)];
  assert.equal(h1Matches.length, 1, "Landing page must render exactly one <h1>");
  assert.ok(!h1Matches[0][0].includes("sr-only"), "Landing page <h1> must be visibly rendered across viewports");
  assert.ok(h1Matches[0][1].includes("GoSmart Clinic"));

  // Section IDs match Navbar & Footer links
  for (const sectionId of ["features", "how-it-works", "testimonials", "faq"]) {
    assert.ok(fullHtml.includes(`id="${sectionId}"`), `Missing section id="${sectionId}"`);
    assert.ok(fullHtml.includes(`href="/#${sectionId}"`), `Missing nav link href="/#${sectionId}"`);
  }

  // Navbar mobile menu button ARIA
  assert.ok(fullHtml.includes('aria-label="Toggle navigation menu"'));
  assert.ok(fullHtml.includes('aria-expanded="false"'));

  // MobileCarousel positioned track + region & dot indicators
  assert.ok(fullHtml.includes('role="region"'));
  assert.ok(fullHtml.includes('role="group"'));
  assert.ok(fullHtml.includes('aria-current="true"'));

  // FAQ closed & open ARIA states
  assert.ok(fullHtml.includes('id="faq-trigger-1"'));
  assert.ok(fullHtml.includes('aria-controls="faq-answer-1"'));

  const openFaqReact = {
    ...React,
    __esModule: true,
    default: React,
    useState: () => [0, () => {}],
  };
  const openFaqHarness = createLandingHarness(defaultBrand, openFaqReact);
  const openFaqHtml = renderToStaticMarkup(React.createElement(openFaqHarness.FAQ));
  assert.ok(openFaqHtml.includes('id="faq-answer-1"'));
  assert.ok(openFaqHtml.includes('role="region"'));
  assert.ok(openFaqHtml.includes('aria-labelledby="faq-trigger-1"'));
});

check("Dynamic BRAND_CONFIG rebranding propagates across Hero, HowItWorks, Testimonials, and Footer with zero GoSmart leak", () => {
  const rebrand = {
    name: "NovaCare OS",
    domain: "novacareos.io",
    tagline: "Modern Multi-Doctor Clinic Platform",
    description: "Unified clinic software for outpatient centers.",
    copyright: () => "© 2026 NovaCare OS Inc.",
    contact: { supportEmail: "hello@novacareos.io" },
  };
  const h = createLandingHarness(rebrand);
  const html = [
    renderToStaticMarkup(React.createElement(h.Navbar)),
    renderToStaticMarkup(React.createElement(h.Hero)),
    renderToStaticMarkup(React.createElement(h.Features)),
    renderToStaticMarkup(React.createElement(h.HowItWorks)),
    renderToStaticMarkup(React.createElement(h.Testimonials)),
    renderToStaticMarkup(React.createElement(h.FAQ)),
    renderToStaticMarkup(React.createElement(h.Footer)),
  ].join("\n");

  assert.ok(html.includes("NovaCare OS — Modern Multi-Doctor Clinic Platform"));
  assert.ok(html.includes("carewell.novacareos.io"));
  assert.ok(html.includes("app.novacareos.io/schedules"));
  assert.ok(html.includes("How NovaCare OS Works"));
  assert.ok(html.includes("NovaCare OS gave our clinic its own branded website."));
  assert.ok(html.includes("© 2026 NovaCare OS Inc."));
  assert.ok(html.includes('href="mailto:hello@novacareos.io"'));
  assert.ok(!HARDCODED_BRAND_RE.test(html), "Rebranded landing HTML must contain zero GoSmart literals");
  assert.ok(!HARDCODED_PALETTE_RE.test(html), "Rebranded landing HTML must contain zero off-theme palette classes");
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
