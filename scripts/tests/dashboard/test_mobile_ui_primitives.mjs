#!/usr/bin/env node

/**
 * Shared Mobile & Dashboard UI Primitives Verification Suite
 * Verifies SSR behavior, single-<h1> heading hierarchy, XSS escaping,
 * filter/search controls, and overflow-aware carousel dot rendering across:
 *   MobileTopBar, PageHeader, FloatingActionButton, MobileSummaryCard,
 *   MobileSearchFilterBar, and MobileCarousel.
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

const utilsMock = {
  cn: (...inputs) => inputs.flat().filter(Boolean).join(" "),
};

const { MobileTopBar } = loadComponent("components/ui/MobileTopBar.tsx");
const { PageHeader } = loadComponent("components/ui/PageHeader.tsx", {
  "@/lib/utils": utilsMock,
});
const { FloatingActionButton } = loadComponent("components/ui/FloatingActionButton.tsx");
const { MobileSummaryCard, SummaryCard } = loadComponent("components/ui/MobileSummaryCard.tsx");
const { MobileSearchFilterBar } = loadComponent("components/ui/MobileSearchFilterBar.tsx");
const MobileCarousel = loadComponent("components/ui/MobileCarousel.tsx").default;
const { DatePickerPopover } = loadComponent("components/ui/DatePickerPopover.tsx", {
  "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
});
const StaffCalendarPopover = loadComponent("components/dashboard/StaffCalendarPopover.tsx", {
  "@/components/ui/DatePickerPopover": loadComponent("components/ui/DatePickerPopover.tsx", {
    "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
  }),
}).default;

const noop = () => {};

console.log("============================================================");
console.log("Mobile & Shared UI Primitives Verification Suite");
console.log("============================================================");

check("MobileTopBar + PageHeader maintain a single <h1> hierarchy per view and escape XSS text", () => {
  const combinedHtml = [
    renderToStaticMarkup(
      React.createElement(MobileTopBar, {
        title: "Manage Staff <img src=x onerror=alert(1)>",
        onBack: noop,
        backAriaLabel: "Back to Overview",
        rightAction: React.createElement("button", { type: "button" }, "Avatar"),
      })
    ),
    renderToStaticMarkup(
      React.createElement(PageHeader, {
        title: "Manage Staff",
        description: "Manage clinical and front-desk roster.",
        action: React.createElement("button", { type: "button" }, "Add Staff"),
      })
    ),
  ].join("\n");

  const h1Count = (combinedHtml.match(/<h1\b/g) || []).length;
  assert.equal(h1Count, 1, "Combined MobileTopBar + PageHeader view must emit exactly one <h1>");
  assert.ok(!combinedHtml.includes("<img src=x"), "MobileTopBar must escape unsafe title strings");
  assert.ok(combinedHtml.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

check("FloatingActionButton renders accessible aria-label, title fallback, and brand CTA tokens", () => {
  const html = renderToStaticMarkup(
    React.createElement(FloatingActionButton, {
      onClick: noop,
      ariaLabel: "New Appointment",
    })
  );
  assert.ok(html.includes('aria-label="New Appointment"'));
  assert.ok(html.includes('title="New Appointment"'));
  assert.ok(html.includes("bg-brand-600"));
});

check("MobileSummaryCard renders clickable <button> vs static <div> items and supports collapsed default", () => {
  assert.equal(SummaryCard, MobileSummaryCard);
  const expandedHtml = renderToStaticMarkup(
    React.createElement(MobileSummaryCard, {
      title: "Roster Overview",
      items: [
        {
          id: "clickable",
          label: "Doctors",
          value: 4,
          subtitle: "On shift",
          icon: React.createElement("span", null, "D"),
          isActive: true,
          onClick: noop,
        },
        {
          id: "static",
          label: "Total",
          value: 10,
          icon: React.createElement("span", null, "T"),
        },
      ],
    })
  );
  assert.ok(expandedHtml.includes('aria-expanded="true"'));
  assert.ok(expandedHtml.includes("Doctors") && expandedHtml.includes("On shift"));
  // Header toggle button + 1 clickable tile button = 2 buttons total
  assert.equal((expandedHtml.match(/<button\b/g) || []).length, 2);

  const collapsedHtml = renderToStaticMarkup(
    React.createElement(MobileSummaryCard, {
      title: "Collapsed KPI",
      defaultExpanded: false,
      items: [{ id: "x", label: "Hidden", value: 1, icon: null }],
    })
  );
  assert.ok(collapsedHtml.includes('aria-expanded="false"'));
  assert.ok(!collapsedHtml.includes("Hidden"));
});

check("MobileSearchFilterBar toggles Clear search button, renders filter counts, and guards empty filterOptions", () => {
  const emptySearchHtml = renderToStaticMarkup(
    React.createElement(MobileSearchFilterBar, {
      searchQuery: "",
      onSearchChange: noop,
      filterOptions: [
        { id: "all", label: "All", count: 12 },
        { id: "doctors", label: "Doctors", count: 4 },
      ],
      activeFilter: "doctors",
      onFilterChange: noop,
    })
  );
  assert.ok(!emptySearchHtml.includes('aria-label="Clear search"'));
  assert.ok(emptySearchHtml.includes("Doctors (4)"));
  assert.ok(emptySearchHtml.includes('aria-haspopup="listbox"'));

  const populatedNoFiltersHtml = renderToStaticMarkup(
    React.createElement(MobileSearchFilterBar, {
      searchQuery: "Priya",
      onSearchChange: noop,
      filterOptions: [],
      activeFilter: "",
      onFilterChange: noop,
    })
  );
  assert.ok(populatedNoFiltersHtml.includes('aria-label="Clear search"'));
  assert.ok(!populatedNoFiltersHtml.includes('aria-haspopup="listbox"'));
});

check("MobileCarousel enforces relative positioning on track and hides dots when itemCount <= 1 or overflow is false", () => {
  const multiHtml = renderToStaticMarkup(
    React.createElement(
      MobileCarousel,
      {
        itemCount: 3,
        ariaLabel: "Overview KPIs",
        dotsAriaLabel: "KPI indicators",
        itemLabelPrefix: "Card",
        snapAlign: "start",
      },
      React.createElement("div", { key: 1 }, "A"),
      React.createElement("div", { key: 2 }, "B"),
      React.createElement("div", { key: 3 }, "C")
    )
  );
  assert.ok(
    multiHtml.includes('class="relative flex overflow-x-auto'),
    "MobileCarousel track must include relative class so offsetLeft measures relative to track"
  );
  assert.ok(multiHtml.includes('role="group"') && multiHtml.includes('aria-label="Card 1"'));

  const singleHtml = renderToStaticMarkup(
    React.createElement(
      MobileCarousel,
      {
        itemCount: 1,
        ariaLabel: "Single KPI",
        dotsAriaLabel: "KPI indicators",
        itemLabelPrefix: "Card",
        snapAlign: "start",
      },
      React.createElement("div", { key: 1 }, "Only Card")
    )
  );
  assert.ok(
    !singleHtml.includes('role="group"'),
    "MobileCarousel must omit dot indicators when itemCount <= 1"
  );

  // Simulate post-mount client state where hasOverflow resolves to false (all cards fit in viewport)
  let hookIdx = 0;
  const noOverflowReact = {
    ...React,
    __esModule: true,
    default: React,
    useState: (init) => {
      const idx = hookIdx++;
      // idx 0 = activeIndex (0), idx 1 = hasOverflow (false)
      return [idx === 1 ? false : init, noop];
    },
  };
  const NoOverflowCarousel = loadComponent("components/ui/MobileCarousel.tsx", {
    react: noOverflowReact,
  }).default;
  const fitHtml = renderToStaticMarkup(
    React.createElement(
      NoOverflowCarousel,
      {
        itemCount: 3,
        ariaLabel: "Fitting KPIs",
        dotsAriaLabel: "KPI indicators",
        itemLabelPrefix: "Card",
        snapAlign: "start",
      },
      React.createElement("div", { key: 1 }, "A"),
      React.createElement("div", { key: 2 }, "B"),
      React.createElement("div", { key: 3 }, "C")
    )
  );
  assert.ok(
    !fitHtml.includes('role="group"'),
    "MobileCarousel must auto-hide dot indicators when hasOverflow is false (maxScroll <= 0)"
  );
});

check("DatePickerPopover & StaffCalendarPopover share the brand-50 icon pill design and handle invalid dates safely", () => {
  const pillHtml = renderToStaticMarkup(
    React.createElement(DatePickerPopover, {
      selectedDate: "2026-12-23",
      onSelectDate: noop,
      buttonAriaLabel: "Choose date",
    })
  );
  assert.ok(pillHtml.includes("Dec 23"));
  assert.ok(pillHtml.includes("bg-brand-50 text-brand-700"));
  assert.ok(pillHtml.includes('aria-label="Choose date"'));
  assert.ok(pillHtml.includes('aria-haspopup="dialog"'));

  const invalidHtml = renderToStaticMarkup(
    React.createElement(DatePickerPopover, {
      selectedDate: "2026-02-30",
      onSelectDate: noop,
    })
  );
  assert.ok(!invalidHtml.includes("Mar 2") && !invalidHtml.includes("Invalid Date"));
  assert.ok(invalidHtml.includes("2026-02-30"));

  const staffPillHtml = renderToStaticMarkup(
    React.createElement(StaffCalendarPopover, {
      selectedDate: new Date(2026, 11, 23),
      onSelectDate: noop,
    })
  );
  assert.ok(staffPillHtml.includes("Dec 23"));
  assert.ok(staffPillHtml.includes("bg-brand-50 text-brand-700"));
  assert.ok(staffPillHtml.includes('aria-label="Schedule date Dec 23, 2026"'));

  const invalidStaffDateHtml = renderToStaticMarkup(
    React.createElement(StaffCalendarPopover, {
      selectedDate: new Date(NaN),
      onSelectDate: noop,
    })
  );
  assert.ok(!invalidStaffDateHtml.includes("Invalid Date"));
  assert.ok(!invalidStaffDateHtml.includes("NaN"));
  assert.ok(invalidStaffDateHtml.includes('aria-label="Select schedule date"'));

  // Open DatePickerPopover renders accessible day labels, aria-pressed, and mobile viewport max-width guard
  let dpHookIdx = 0;
  const openDatePickerReact = {
    ...React,
    __esModule: true,
    default: React,
    useState: (init) => {
      const idx = dpHookIdx++;
      if (idx === 0) return [true, noop]; // isOpen = true
      return [typeof init === "function" ? init() : init, noop];
    },
  };
  const OpenDatePickerPopover = loadComponent("components/ui/DatePickerPopover.tsx", {
    react: openDatePickerReact,
    "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
  }).DatePickerPopover;
  const openDialogHtml = renderToStaticMarkup(
    React.createElement(OpenDatePickerPopover, {
      selectedDate: "2026-12-23",
      onSelectDate: noop,
    })
  );
  assert.ok(openDialogHtml.includes('role="dialog"'));
  assert.ok(openDialogHtml.includes('aria-label="Wednesday, December 23, 2026"'));
  assert.ok(openDialogHtml.includes('aria-pressed="true"'));
  assert.ok(openDialogHtml.includes("max-w-[calc(100vw-2rem)]"));

  const datePickerSrc = fs.readFileSync(
    path.join(root, "components/ui/DatePickerPopover.tsx"),
    "utf8"
  );
  assert.ok(
    !datePickerSrc.includes("useMemo(() => formatDateToYYYYMMDD(new Date()), [])"),
    "DatePickerPopover must not freeze todayStr in an empty-dep useMemo across midnight"
  );
});

check("MobileCarousel safely handles zero/negative itemCount and normalizes padded start-aligned scroll stops", () => {
  for (const count of [0, -2]) {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(MobileCarousel, {
        itemCount: count,
        ariaLabel: "Empty carousel",
        dotsAriaLabel: "Empty indicators",
        itemLabelPrefix: "Slide",
      })
    );
    assert.ok(!emptyHtml.includes('role="group"'), `itemCount=${count} must not render dot controls`);
  }

  const carouselSrc = fs.readFileSync(
    path.join(root, "components/ui/MobileCarousel.tsx"),
    "utf8"
  );
  assert.ok(
    carouselSrc.includes("const baseOffset = cards[0].offsetLeft"),
    "MobileCarousel must normalize start-aligned snap stops relative to cards[0].offsetLeft"
  );
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
