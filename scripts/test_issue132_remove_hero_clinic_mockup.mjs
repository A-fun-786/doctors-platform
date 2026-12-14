import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const root = process.cwd();

function loadTsxModule(relPath, mocks = {}) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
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

function readSource(relPath) {
  return fs.readFileSync(path.join(root, relPath), "utf8");
}

// ---------------------------------------------------------------------------
// 1. Rendered DOM verification of Hero.tsx (desktop, tablet, mobile)
// ---------------------------------------------------------------------------
{
  const HeroModule = loadTsxModule("components/landing/Hero.tsx", {
    "next/link": ({ href, children, ...props }) =>
      React.createElement("a", { href, ...props }, children),
    "lucide-react": {
      ArrowRight: (props) =>
        React.createElement("svg", { "data-icon": "ArrowRight", ...props }),
    },
  });

  const Hero = HeroModule.default;
  assert.equal(typeof Hero, "function", "Hero default export must be a React component");

  const html = renderToStaticMarkup(React.createElement(Hero));

  // Removed clinic browser mockup content must be completely absent from rendered HTML
  const forbiddenFragments = [
    "carewellpolyclinic",
    "CareWell Polyclinic",
    "14 On-Duty Doctors",
    "Open Daily 8 AM - 9 PM",
    "Dr. Sarah Johnson",
    "Cardiology",
    "Dr. Alex Rivera",
    "Pediatrics",
    "Patient Queue",
    "Lab Tests",
    "Pharmacy",
    "Verified",
    "lg:col-span-5",
  ];

  for (const fragment of forbiddenFragments) {
    assert.equal(
      html.includes(fragment),
      false,
      `Rendered Hero HTML must not contain removed mockup fragment "${fragment}"`
    );
  }

  // Remaining Hero content and layout must remain intact
  const requiredFragments = [
    "Empower Your Clinic with a Branded",
    "Digital Operating System.",
    "Manage doctor schedules, book patient appointments, handle bills, and share lab reports",
    'href="/register"',
    "Get Started",
    'href="#features"',
    "Explore Features",
    "grid-cols-1 lg:grid-cols-12",
    "lg:col-span-7",
  ];

  for (const fragment of requiredFragments) {
    assert.equal(
      html.includes(fragment),
      true,
      `Rendered Hero HTML must preserve "${fragment}"`
    );
  }
}

// ---------------------------------------------------------------------------
// 2. Source hygiene & responsive edge cases in Hero.tsx
// ---------------------------------------------------------------------------
{
  const heroSrc = readSource("components/landing/Hero.tsx");

  // Ensure unused imports from the removed mockup were cleaned up
  for (const unusedImport of ["Globe", "Building2", "BRAND_CONFIG"]) {
    assert.equal(
      heroSrc.includes(unusedImport),
      false,
      `Hero.tsx must not retain unused import/reference "${unusedImport}"`
    );
  }

  // Ensure the mockup was not merely CSS-hidden for specific breakpoints
  assert.equal(
    /Clinic Browser|Website Mockup Card|Multi-Doctor Roster Snippet|Clinic Services Badges/.test(
      heroSrc
    ),
    false,
    "Hero.tsx must not retain hidden or commented-out mockup markup"
  );
}

// ---------------------------------------------------------------------------
// 3. Landing page composition & sibling section isolation
// ---------------------------------------------------------------------------
{
  const pageSrc = readSource("app/page.tsx");
  const expectedSections = [
    "<Navbar />",
    "<Hero />",
    "<Features />",
    "<PreviewSection />",
    "<HowItWorks />",
    "<Testimonials />",
    "<FAQ />",
    "<CTA />",
    "<Footer />",
  ];

  let prevIdx = -1;
  for (const section of expectedSections) {
    const idx = pageSrc.indexOf(section);
    assert.notEqual(idx, -1, `app/page.tsx must still render ${section}`);
    assert.ok(
      idx > prevIdx,
      `app/page.tsx section ${section} must preserve its original order`
    );
    prevIdx = idx;
  }

  // Separate dark-themed PreviewSection must remain intact
  const previewSrc = readSource("components/landing/PreviewSection.tsx");
  assert.equal(
    previewSrc.includes('id="preview"'),
    true,
    "PreviewSection.tsx must remain intact and unaffected"
  );
}

console.log("PASS: Issue #132 Hero clinic browser mockup removal suite passed.");
