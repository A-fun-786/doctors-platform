import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const ROOT = process.cwd();

function readSource(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function loadTsxModule(relPath, mocks = {}) {
  const src = readSource(relPath);
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in mocks) return mocks[id];
    if (id === "react" || id === "react/jsx-runtime") {
      return id === "react"
        ? React
        : {
            jsx: (type, props, key) => {
              const { children, ...rest } = props || {};
              const nextProps = key !== undefined ? { ...rest, key } : rest;
              return React.createElement(type, nextProps, children);
            },
            jsxs: (type, props, key) => {
              const { children, ...rest } = props || {};
              const nextProps = key !== undefined ? { ...rest, key } : rest;
              return React.createElement(
                type,
                nextProps,
                ...(Array.isArray(children) ? children : [children])
              );
            },
            Fragment: React.Fragment,
          };
    }
    throw new Error(`Unexpected import "${id}" in ${relPath}`);
  };

  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

// ---------------------------------------------------------------------------
// 1. Rendered DOM verification of app/page.tsx (desktop, tablet, mobile)
// ---------------------------------------------------------------------------
{
  const sectionNames = [
    "Navbar",
    "Hero",
    "Features",
    "HowItWorks",
    "Testimonials",
    "FAQ",
    "CTA",
    "Footer",
  ];

  const sectionMocks = {};
  for (const name of sectionNames) {
    sectionMocks[`@/components/landing/${name}`] = {
      __esModule: true,
      default: () => React.createElement("div", { "data-landing-section": name }),
    };
  }

  const HomeModule = loadTsxModule("app/page.tsx", sectionMocks);
  const Home = HomeModule.default;
  assert.equal(typeof Home, "function", "app/page.tsx default export must be a React component");

  const html = renderToStaticMarkup(React.createElement(Home));

  // Verify exact order of all remaining sections in rendered DOM
  let prevIdx = -1;
  for (const name of sectionNames) {
    const marker = `data-landing-section="${name}"`;
    const idx = html.indexOf(marker);
    assert.notEqual(idx, -1, `Rendered Home HTML must include ${name}`);
    assert.ok(idx > prevIdx, `Rendered Home HTML must keep ${name} in exact order`);
    prevIdx = idx;
  }

  // Ensure PreviewSection content is not rendered (even hidden via CSS breakpoints)
  for (const forbidden of [
    "PreviewSection",
    'id="preview"',
    "Live Preview",
    "Your Clinic&#x27;s Own Website",
    "Your Clinic's Own Website",
    "Clinic Website Preview",
    "CareWell Polyclinic",
  ]) {
    assert.equal(
      html.includes(forbidden),
      false,
      `Rendered Home HTML must not contain "${forbidden}"`
    );
  }
}

// ---------------------------------------------------------------------------
// 2. Rendered DOM verification of components/landing/Footer.tsx
// ---------------------------------------------------------------------------
{
  const FooterModule = loadTsxModule("components/landing/Footer.tsx", {
    "next/link": ({ href, children, ...props }) =>
      React.createElement("a", { href, ...props }, children),
    "@/components/brand/BrandLogo": () =>
      React.createElement("div", { "data-testid": "brand-logo" }),
    "@/config/brand.config": {
      BRAND_CONFIG: {
        name: "DocSpace",
        description: "Digital operating system for clinics.",
        copyright: () => "© 2026 DocSpace",
      },
    },
  });

  const Footer = FooterModule.default;
  assert.equal(typeof Footer, "function", "Footer default export must be a React component");

  const footerHtml = renderToStaticMarkup(React.createElement(Footer));

  assert.equal(
    footerHtml.includes("#preview"),
    false,
    "Rendered Footer HTML must not contain dead /#preview anchor link"
  );
  assert.equal(
    footerHtml.includes("Live Preview"),
    false,
    "Rendered Footer HTML must not contain Live Preview label"
  );

  for (const expectedLink of [
    'href="/#features"',
    'href="/#how-it-works"',
    'href="/#testimonials"',
    'href="/#faq"',
    'href="/register"',
  ]) {
    assert.equal(
      footerHtml.includes(expectedLink),
      true,
      `Rendered Footer HTML must preserve "${expectedLink}"`
    );
  }
}

// ---------------------------------------------------------------------------
// 3. Source hygiene & scalable anchor-integrity check across all landing files
// ---------------------------------------------------------------------------
{
  const pageSrc = readSource("app/page.tsx");
  assert.equal(
    /PreviewSection/.test(pageSrc),
    false,
    "app/page.tsx must not retain commented-out or active PreviewSection references"
  );

  const landingDir = path.join(ROOT, "components", "landing");
  const landingFiles = fs
    .readdirSync(landingDir)
    .filter((f) => f.endsWith(".tsx") && f !== "PreviewSection.tsx");

  for (const file of landingFiles) {
    const src = readSource(path.join("components", "landing", file));
    assert.equal(
      src.includes("#preview"),
      false,
      `components/landing/${file} must not contain a dead #preview anchor link`
    );
    assert.equal(
      src.includes("PreviewSection"),
      false,
      `components/landing/${file} must not reference PreviewSection`
    );
  }
}

console.log("PASS: Issue #133 Live Preview section removal suite passed.");
