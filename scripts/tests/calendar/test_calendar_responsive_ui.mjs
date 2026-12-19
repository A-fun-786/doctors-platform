#!/usr/bin/env node

/**
 * Responsive Calendar UI & Edge-Case Verification Suite
 * Tests CalendarHeader, AgendaView, WeekView, DayView,
 * MobileClinicStatusCapsule, MobileHorizonDayStrip, and CalendarTab contracts
 * for best practices, edge cases, scalability, maintainability, and theme SSOT.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

// Ensure React is available globally for classic JSX transforms if needed
globalThis.React = React;

const stats = {
  total: 0,
  passed: 0,
  failed: 0,
  suites: 0,
};

function describe(suiteName, fn) {
  stats.suites++;
  console.log(`\n============================================================`);
  console.log(`🧪 SUITE [${stats.suites}]: ${suiteName}`);
  console.log(`============================================================`);
  fn();
}

function test(name, fn) {
  stats.total++;
  try {
    fn();
    stats.passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    stats.failed++;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     Error: ${err.stack || err.message}`);
  }
}

/**
 * Transpile and load a TypeScript/TSX module in-memory with dependency mocks.
 */
function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.join(projectRoot, relPath);
  const src = fs.readFileSync(fullPath, "utf8");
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
    if (id.startsWith("@/") || id.startsWith(".")) {
      const resolvedBase = id.startsWith("@/")
        ? path.join(projectRoot, id.slice(2))
        : path.resolve(path.dirname(fullPath), id);
      for (const ext of ["", ".ts", ".tsx", ".js", ".mjs"]) {
        const candidate = resolvedBase + ext;
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          const candRel = path.relative(projectRoot, candidate).replace(/\\/g, "/");
          return loadTsModule(candRel, mocks);
        }
      }
    }
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

// Load calendarUtils & components once with clean mocks
const calendarUtils = loadTsModule("components/dashboard/calendar/calendarUtils.ts");

const commonMocks = {
  "@/lib/api": {},
  "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
  "../calendarUtils": calendarUtils,
  "../constants": loadTsModule("components/dashboard/calendar/constants.ts"),
};

const CalendarHeader = loadTsModule(
  "components/dashboard/calendar/views/CalendarHeader.tsx",
  commonMocks
).default;
const AgendaView = loadTsModule(
  "components/dashboard/calendar/views/AgendaView.tsx",
  commonMocks
).default;
const DayView = loadTsModule(
  "components/dashboard/calendar/views/DayView.tsx",
  commonMocks
).default;
const WeekView = loadTsModule(
  "components/dashboard/calendar/views/WeekView.tsx",
  commonMocks
).default;
const MonthView = loadTsModule(
  "components/dashboard/calendar/views/MonthView.tsx",
  commonMocks
).default;
const MobileClinicStatusCapsule = loadTsModule(
  "components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx",
  commonMocks
).default;
const MobileHorizonDayStrip = loadTsModule(
  "components/dashboard/calendar/mobile/MobileHorizonDayStrip.tsx",
  commonMocks
).default;

const { format12Hour, formatCompact12Hour } = calendarUtils;

// ============================================================================
// SUITE 1: Time Formatting Edge Cases & Robustness
// ============================================================================
describe("format12Hour & formatCompact12Hour Edge Cases", () => {
  test("handles seconds suffix, single-digit hours/minutes, noon, and midnight", () => {
    assert.strictEqual(format12Hour("09:30:00"), "9:30 AM");
    assert.strictEqual(format12Hour("9:5"), "9:05 AM");
    assert.strictEqual(format12Hour("00:00"), "12:00 AM");
    assert.strictEqual(format12Hour("12:00"), "12:00 PM");
    assert.strictEqual(formatCompact12Hour("09:00:00"), "9AM");
    assert.strictEqual(formatCompact12Hour("9:5"), "9:05AM");
  });

  test("rejects out-of-range, negative, and non-numeric values cleanly", () => {
    assert.strictEqual(format12Hour(""), "");
    assert.strictEqual(format12Hour("24:00"), "");
    assert.strictEqual(format12Hour("-1:00"), "");
    assert.strictEqual(format12Hour("09:60"), "");
    assert.strictEqual(format12Hour("09:abc"), "");
    assert.strictEqual(formatCompact12Hour("24:00"), "");
    assert.strictEqual(formatCompact12Hour("09:abc"), "");
  });
});

// ============================================================================
// SUITE 2: CalendarHeader Mobile & Desktop Rendering + Accessibility
// ============================================================================
describe("CalendarHeader Responsive Rendering & Accessibility", () => {
  const baseHeaderProps = {
    weekRangeTitle: "Dec 14 – 20, 2026",
    viewMode: "agenda",
    onViewModeChange: () => {},
    onPrevWeek: () => {},
    onNextWeek: () => {},
    onToday: () => {},
    practitioners: [],
    selectedPractitionerId: "ALL",
  };

  test("renders mobile search input and omits Clear search button when searchQuery is empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        searchQuery: "",
      })
    );
    assert.ok(html.includes('aria-label="Search patient or phone"'));
    assert.strictEqual(html.includes('aria-label="Clear search"'), false);
  });

  test("renders Clear search button when searchQuery is non-empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        searchQuery: "Rohan",
      })
    );
    assert.ok(html.includes('aria-label="Clear search"'));
    assert.ok(html.includes('value="Rohan"'));
  });

  test("renders accurate status filter labels for ALL, BOOKED, COMPLETED and safe defaults", () => {
    const counts = { total: 5, booked: 3, completed: 2 };
    const htmlAll = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        statusFilter: "ALL",
        statusCounts: counts,
      })
    );
    assert.ok(htmlAll.includes("All (5)"));
    assert.ok(htmlAll.includes('aria-haspopup="listbox"'));
    assert.ok(htmlAll.includes('aria-expanded="false"'));

    const htmlBooked = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        statusFilter: "BOOKED",
        statusCounts: counts,
      })
    );
    assert.ok(htmlBooked.includes("Confirmed (3)"));

    const htmlCompleted = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        statusFilter: "COMPLETED",
        statusCounts: counts,
      })
    );
    assert.ok(htmlCompleted.includes("Completed (2)"));

    const htmlDefault = renderToStaticMarkup(
      React.createElement(CalendarHeader, baseHeaderProps)
    );
    assert.ok(htmlDefault.includes("All (0)"));
  });

  test("mobile view switcher renders only Agenda and Day with aria-pressed and hides agenda search bar in Day view", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        viewMode: "day",
        selectedDate: "2026-12-17",
      })
    );
    const groupMatch = html.match(
      /role="group"[^>]*aria-label="Calendar view switcher"[\s\S]*?<\/div>/
    );
    assert.ok(groupMatch, "Mobile view switcher group must be rendered");
    const groupHtml = groupMatch[0];
    assert.ok(groupHtml.includes(">Agenda</button>"));
    assert.ok(groupHtml.includes(">Day</button>"));
    assert.strictEqual(groupHtml.includes("Week"), false);
    assert.strictEqual(groupHtml.includes("Month"), false);
    assert.ok(groupHtml.includes('aria-pressed="true"'));
    assert.ok(groupHtml.includes('aria-pressed="false"'));

    // Agenda search & status filter bar must not render in Day view
    assert.strictEqual(html.includes('aria-label="Search patient or phone"'), false);

    // Mobile practitioner selector & compact date nav must still render in Day view
    assert.ok(html.includes('aria-label="Filter by practitioner"'));
    assert.ok(html.includes('aria-label="Previous day"'));
    assert.ok(html.includes('aria-label="Next day"'));
    assert.ok(html.includes("Dec 17"));
  });

  test("mobile header shows My Bookings badge when isStaffDoctor is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        isStaffDoctor: true,
      })
    );
    assert.strictEqual(html.includes('aria-label="Filter by practitioner"'), false);
    assert.ok(html.includes("My Bookings"));
  });
});

// ============================================================================
// SUITE 3: AgendaView Filtering, Controlled Props, Sorting & Scalability
// ============================================================================
describe("AgendaView Filtering, Controlled Mode, Sorting & Edge Cases", () => {
  const sampleEvents = [
    {
      id: "ev-2",
      type: "APPOINTMENT",
      status: "COMPLETED",
      start: "14:00",
      end: "14:30",
      start_time: "14:00",
      end_time: "14:30",
      patient_name: "Priya Nair",
      patient_contact: "9876543210",
      staff_id: "doc-2",
    },
    {
      id: "ev-1",
      type: "APPOINTMENT",
      status: "BOOKED",
      start: "09:30",
      end: "10:00",
      start_time: "09:30",
      end_time: "10:00",
      patient_name: "Aarav Sharma",
      patient_contact: "9123456789",
      staff_id: "doc-1",
    },
    {
      id: "ev-leave",
      type: "LEAVE",
      status: "BOOKED",
      start_time: "11:00",
      end_time: "12:00",
      title: "Lunch Break",
      staff_id: "doc-1",
    },
  ];

  test("excludes LEAVE/HOLIDAY/BLOCKED and sorts appointments chronologically", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => sampleEvents,
        onEventClick: () => {},
      })
    );
    assert.ok(html.includes("2 results"));
    assert.strictEqual(html.includes("Lunch Break"), false);
    const aaravIdx = html.indexOf("Aarav Sharma");
    const priyaIdx = html.indexOf("Priya Nair");
    assert.ok(aaravIdx !== -1 && priyaIdx !== -1 && aaravIdx < priyaIdx);
  });

  test("respects controlled statusFilter and searchQuery including singular result label", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => sampleEvents,
        onEventClick: () => {},
        statusFilter: "BOOKED",
        searchQuery: "aarav",
      })
    );
    assert.ok(html.includes("1 result"));
    assert.strictEqual(html.includes("1 results"), false);
    assert.ok(html.includes("Aarav Sharma"));
    assert.strictEqual(html.includes("Priya Nair"), false);
  });

  test("scopes appointments by selectedPractitionerId", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => sampleEvents,
        onEventClick: () => {},
        selectedPractitionerId: "doc-2",
      })
    );
    assert.ok(html.includes("1 result"));
    assert.ok(html.includes("Priya Nair"));
    assert.strictEqual(html.includes("Aarav Sharma"), false);
  });

  test("handles malformed selectedDate without rendering 'Invalid Date' and renders empty CTA", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "not-a-date",
        getEventsForDate: () => [],
        onEventClick: () => {},
        onBookAppointment: () => {},
      })
    );
    assert.strictEqual(html.includes("Invalid Date"), false);
    assert.ok(html.includes("not-a-date"));
    assert.ok(html.includes("Book appointment"));
    assert.ok(html.includes("Book Appointment"));
  });

  test("scales cleanly to 120 appointments on a single day", () => {
    const manyEvents = Array.from({ length: 120 }, (_, i) => {
      const hour = String(8 + (i % 12)).padStart(2, "0");
      const min = String((i % 2) * 30).padStart(2, "0");
      return {
        id: `bulk-${i}`,
        type: "APPOINTMENT",
        status: i % 3 === 0 ? "COMPLETED" : "BOOKED",
        start_time: `${hour}:${min}`,
        end_time: `${hour}:30`,
        patient_name: `Patient ${i}`,
        staff_id: "doc-1",
      };
    });
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => manyEvents,
        onEventClick: () => {},
      })
    );
    assert.ok(html.includes("120 results"));
    assert.ok(html.includes("Patient 119"));
  });
});

// ============================================================================
// SUITE 4: DayView & WeekView Compact Shift Legend & Scalability
// ============================================================================
describe("DayView & WeekView Shift Legend Formatting", () => {
  const customWorkingHours = {
    closed_days: [],
    shifts: [
      { id: "s1", label: "Morning", start: "09:00", end: "13:00", enabled: true },
      { id: "s2", label: "Evening", start: "17:00", end: "20:30", enabled: true },
      { id: "s3", label: "Disabled", start: "21:00", end: "22:00", enabled: false },
    ],
  };

  const weekDays = [
    { dateStr: "2026-12-14", dayName: "MON", dayNum: 14, isSelected: false },
    { dateStr: "2026-12-15", dayName: "TUE", dayNum: 15, isSelected: false },
    { dateStr: "2026-12-16", dayName: "WED", dayNum: 16, isSelected: false },
    { dateStr: "2026-12-17", dayName: "THU", dayNum: 17, isSelected: true },
    { dateStr: "2026-12-18", dayName: "FRI", dayNum: 18, isSelected: false },
    { dateStr: "2026-12-19", dayName: "SAT", dayNum: 19, isSelected: false },
    { dateStr: "2026-12-20", dayName: "SUN", dayNum: 20, isSelected: false },
  ];

  test("DayView renders compact mobile and full desktop shift labels with horizontal scroll container", () => {
    const html = renderToStaticMarkup(
      React.createElement(DayView, {
        selectedDate: "2026-12-17",
        events: [],
        onEventClick: () => {},
        workingHoursConfig: customWorkingHours,
      })
    );
    assert.ok(html.includes("Morning (9AM–1PM)"));
    assert.ok(html.includes("Morning (9:00 AM – 1:00 PM)"));
    assert.ok(html.includes("Evening (5PM–8:30PM)"));
    assert.ok(html.includes("overflow-x-auto no-scrollbar"));
    assert.strictEqual(html.includes("Disabled"), false);
  });

  test("WeekView renders compact mobile and full desktop shift labels and handles 0 shifts", () => {
    const html = renderToStaticMarkup(
      React.createElement(WeekView, {
        currentWeekDays: weekDays,
        onSelectDate: () => {},
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: customWorkingHours,
      })
    );
    assert.ok(html.includes("Morning (9AM–1PM)"));
    assert.ok(html.includes("Evening (5PM–8:30PM)"));

    const emptyHtml = renderToStaticMarkup(
      React.createElement(WeekView, {
        currentWeekDays: weekDays,
        onSelectDate: () => {},
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: { closed_days: [0], shifts: [] },
      })
    );
    assert.ok(emptyHtml.includes("No active working hours or scheduled events for this week."));
  });

  test("WeekView pre-indexes events per day (O(1) lookup), sets keyboard a11y on events, and fixes Blocked title", () => {
    let fetchCalls = 0;
    const html = renderToStaticMarkup(
      React.createElement(WeekView, {
        currentWeekDays: weekDays,
        onSelectDate: () => {},
        getEventsForDate: (dateStr) => {
          fetchCalls++;
          if (dateStr === "2026-12-17") {
            return [
              {
                id: "appt-1",
                type: "APPOINTMENT",
                status: "BOOKED",
                start: "09:00",
                end: "09:30",
                patient_name: "Rohan Das",
              },
              {
                id: "blk-1",
                type: "BLOCKED",
                status: "BOOKED",
                start: "10:00",
                end: "10:30",
                reason: "Admin Sync",
              },
            ];
          }
          return [];
        },
        onEventClick: () => {},
        workingHoursConfig: customWorkingHours,
      })
    );
    assert.strictEqual(fetchCalls, weekDays.length, `Expected 7 getEventsForDate calls, got ${fetchCalls}`);
    assert.ok(html.includes("Rohan Das"));
    assert.ok(html.includes("Admin Sync"));
    assert.ok(html.includes('tabindex="0"') || html.includes('tabIndex="0"'));
    assert.strictEqual(html.includes("10:30 AM) (Admin Sync)"), false);
    assert.ok(html.includes("Blocked: 10:00 AM - 10:30 AM (Admin Sync)"));
  });

  test("MonthView renders 42-day grid, appointment/leave badges, keyboard a11y, and handles empty grid", () => {
    const miniCalDays = Array.from({ length: 42 }, (_, i) => ({
      dateStr: `2026-12-${String((i % 31) + 1).padStart(2, "0")}-${i}`,
      dayNum: (i % 31) + 1,
      isCurrentMonth: i >= 2 && i < 33,
      isToday: i === 16,
      isSelected: i === 16,
    }));
    const html = renderToStaticMarkup(
      React.createElement(MonthView, {
        miniCalDays,
        onSelectDate: () => {},
        getEventsForDate: (d) =>
          d === miniCalDays[16].dateStr
            ? [
                { id: "m-1", type: "APPOINTMENT", status: "BOOKED", start: "09:00", end: "09:30" },
                { id: "m-2", type: "LEAVE", status: "BOOKED", start: "11:00", end: "12:00" },
              ]
            : [],
      })
    );
    assert.ok(html.includes('aria-current="date"'));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes("1 appointments"));
    assert.ok(html.includes("1 leaves"));
    assert.ok(html.includes("Booked (30m)"));
    assert.ok(html.includes("Leave/Block"));

    const emptyHtml = renderToStaticMarkup(
      React.createElement(MonthView, {
        miniCalDays: [],
        onSelectDate: () => {},
        getEventsForDate: () => [],
      })
    );
    assert.ok(emptyHtml.includes("Mon") && emptyHtml.includes("Sun"));
  });
});

// ============================================================================
// SUITE 5: MobileClinicStatusCapsule & MobileHorizonDayStrip
// ============================================================================
describe("MobileClinicStatusCapsule & MobileHorizonDayStrip Robustness & SSOT", () => {
  test("MobileClinicStatusCapsule renders closed day cleanly without off-theme emerald/blue classes", () => {
    const todayDow = new Date().getDay();
    const html = renderToStaticMarkup(
      React.createElement(MobileClinicStatusCapsule, {
        config: {
          closed_days: [todayDow],
          shifts: [{ id: "morning", label: "Morning", start: "09:00", end: "13:00", enabled: true }],
        },
        onOpenHoursSheet: () => {},
      })
    );
    assert.ok(html.includes("Clinic Closed"));
    assert.strictEqual(/\b(emerald|teal|cyan|sky|blue|indigo)-[0-9]{2,3}\b/.test(html), false);
  });

  test("MobileHorizonDayStrip omits empty dot wrapper on quiet days and renders rose dots for leave", () => {
    const days = [
      { dateStr: "2026-12-14", dayName: "MON", dayNum: 14, isSelected: true },
      { dateStr: "2026-12-15", dayName: "TUE", dayNum: 15, isSelected: false },
    ];
    const html = renderToStaticMarkup(
      React.createElement(MobileHorizonDayStrip, {
        currentWeekDays: days,
        selectedDate: "2026-12-14",
        onSelectDate: () => {},
        getEventsForDate: (d) =>
          d === "2026-12-15"
            ? [{ id: "l1", type: "LEAVE", status: "BOOKED", start_time: "09:00", end_time: "10:00", title: "Leave" }]
            : [],
        onOpenFullMonth: () => {},
      })
    );
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(html.includes("bg-rose-500"));
    assert.strictEqual(html.includes("bg-red-500"), false);

    // Empty currentWeekDays should render safely without crashing
    const emptyHtml = renderToStaticMarkup(
      React.createElement(MobileHorizonDayStrip, {
        currentWeekDays: [],
        selectedDate: "2026-12-14",
        onSelectDate: () => {},
        getEventsForDate: () => [],
        onOpenFullMonth: () => {},
      })
    );
    assert.ok(html.includes("Quick Week Jump") && emptyHtml.includes("Quick Week Jump"));
  });
});

// ============================================================================
// SUITE 6: CalendarTab Contracts & Theme SSOT Across Modified Files
// ============================================================================
describe("CalendarTab Mobile Contracts & Theme SSOT Gate", () => {
  const calendarTabSrc = fs.readFileSync(
    path.join(projectRoot, "components/dashboard/CalendarTab.tsx"),
    "utf8"
  );

  test("CalendarTab enforces agenda on mobile (< 768px) when viewMode is week or month", () => {
    assert.ok(calendarTabSrc.includes('window.matchMedia("(max-width: 767px)")'));
    assert.ok(calendarTabSrc.includes('viewMode === "week" || viewMode === "month"'));
    assert.ok(calendarTabSrc.includes('setViewMode("agenda")'));
  });

  test("CalendarTab hides mobile FloatingActionButton for staff doctors", () => {
    assert.ok(calendarTabSrc.includes("{!isStaffDoctor && ("));
    assert.ok(calendarTabSrc.includes("<FloatingActionButton"));
  });

  test("All modified calendar UI files pass off-theme palette SSOT check", () => {
    const filesToCheck = [
      "components/dashboard/CalendarTab.tsx",
      "components/dashboard/calendar/mobile/MobileClinicStatusCapsule.tsx",
      "components/dashboard/calendar/mobile/MobileHorizonDayStrip.tsx",
    ];
    for (const rel of filesToCheck) {
      const src = fs.readFileSync(path.join(projectRoot, rel), "utf8");
      const matches = src.match(/\b(emerald|teal|cyan|sky|blue|indigo)-[0-9]{2,3}\b/g) || [];
      assert.strictEqual(
        matches.length,
        0,
        `${rel} contains off-theme color tokens: ${matches.join(", ")}`
      );
    }
  });
});

// ============================================================================
// SCORECARD & EXIT
// ============================================================================
console.log(`\n============================================================`);
console.log(`🏁 RESPONSIVE CALENDAR UI TEST SCORECARD`);
console.log(`============================================================`);
console.log(`  Total Tests : ${stats.total}`);
console.log(`  Passed      : ${stats.passed} (${stats.total ? Math.round((stats.passed / stats.total) * 100) : 0}%)`);
console.log(`  Failed      : ${stats.failed}`);
console.log(`  Suites      : ${stats.suites}`);
console.log(`============================================================`);

if (stats.failed > 0) {
  process.exit(1);
}
