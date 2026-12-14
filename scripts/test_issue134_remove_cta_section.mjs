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

  // Ensure CTA section content is not rendered (even hidden via CSS breakpoints)
  for (const forbidden of [
    "CTA",
    "Get Started Today",
    "Ready to Make Your Clinic Smarter",
    "Get Started Free",
    "Join hundreds of doctors and clinics",
  ]) {
    assert.equal(
      html.includes(forbidden),
      false,
      `Rendered Home HTML must not contain "${forbidden}"`
    );
  }
}

// ---------------------------------------------------------------------------
// 2. Source hygiene across app/page.tsx and landing components
// ---------------------------------------------------------------------------
{
  const pageSrc = readSource("app/page.tsx");
  assert.equal(
    /CTA/.test(pageSrc),
    false,
    "app/page.tsx must not retain commented-out or active CTA references"
  );

  const landingDir = path.join(ROOT, "components", "landing");
  const landingFiles = fs
    .readdirSync(landingDir)
    .filter((f) => f.endsWith(".tsx") && f !== "CTA.tsx");

  for (const file of landingFiles) {
    const src = readSource(path.join("components", "landing", file));
    assert.equal(
      src.includes("components/landing/CTA"),
      false,
      `components/landing/${file} must not import CTA`
    );
  }
}

console.log("PASS: Issue #134 CTA section removal suite passed.");
