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
  "@/lib/api": {
    canUseEmrTriage: () => false,
    lookupPatients: async () => ({ items: [] }),
    createPatient: async () => ({}),
  },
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
const AppointmentsSummaryStrip = loadTsModule(
  "components/dashboard/calendar/views/AppointmentsSummaryStrip.tsx",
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
// SUITE 2: CalendarHeader Stitch Controls & Accessibility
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

  test("renders Stitch search input and omits Clear search button when searchQuery is empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        searchQuery: "",
      })
    );
    assert.ok(html.includes('aria-label="Search patient, reason, or doctor"'));
    assert.strictEqual(html.includes('aria-label="Clear search"'), false);
    assert.ok(html.includes('aria-label="Choose date"'));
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

  test("renders filter button with active dot when statusFilter is non-ALL and menu aria attributes", () => {
    const counts = { total: 5, booked: 3, completed: 2 };
    const htmlAll = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        statusFilter: "ALL",
        statusCounts: counts,
      })
    );
    assert.ok(htmlAll.includes('aria-haspopup="menu"'));
    assert.ok(htmlAll.includes('aria-expanded="false"'));
    assert.strictEqual(htmlAll.includes("bg-brand-600"), false);

    const htmlBooked = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        statusFilter: "BOOKED",
        statusCounts: counts,
      })
    );
    assert.ok(htmlBooked.includes("bg-brand-600"));
  });

  test("renders compact selected date pill and New Appointment button on sm+", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        selectedDate: "2026-12-17",
        onBookAppointment: () => {},
      })
    );
    assert.ok(html.includes("Dec 17"));
    assert.ok(html.includes("New Appointment"));
    assert.ok(html.includes("hidden sm:inline-flex"));
  });

  test("header shows My Bookings badge and status-only filter when isStaffDoctor is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        ...baseHeaderProps,
        isStaffDoctor: true,
      })
    );
    assert.strictEqual(html.includes('aria-label="Filter by doctor or status"'), false);
    assert.ok(html.includes('aria-label="Filter by status"'));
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
    assert.strictEqual(html.includes("Lunch Break"), false);
    const aaravIdx = html.indexOf("Aarav Sharma");
    const priyaIdx = html.indexOf("Priya Nair");
    assert.ok(aaravIdx !== -1 && priyaIdx !== -1 && aaravIdx < priyaIdx);
  });

  test("respects controlled statusFilter and searchQuery", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => sampleEvents,
        onEventClick: () => {},
        statusFilter: "BOOKED",
        searchQuery: "aarav",
      })
    );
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

    const staffDocEmptyHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
      })
    );
    assert.strictEqual(
      staffDocEmptyHtml.includes("Tap +"),
      false,
      "Empty state without onBookAppointment must not mention '+' FAB"
    );
  });

  test("backend AVAILABLE schedule events do not suppress AgendaView open-slot rows or trigger conflict blocks", () => {
    const whConfig = {
      closed_days: [],
      shifts: [{ id: "m1", label: "Morning", start: "09:00", end: "10:00", enabled: true }],
    };
    const availableEvent = {
      id: "avail-1",
      type: "AVAILABLE",
      start: "09:00",
      end: "10:00",
      start_time: "09:00",
      end_time: "10:00",
    };

    assert.strictEqual(calendarUtils.isBlockingScheduleEvent(availableEvent), false);
    assert.strictEqual(
      calendarUtils.isBlockingScheduleEvent({ ...availableEvent, type: "LEAVE" }),
      true
    );
    assert.deepStrictEqual(
      calendarUtils.findConflictingEvents("09:00", "09:30", [availableEvent]),
      []
    );
    assert.strictEqual(calendarUtils.resolveCellEvents([availableEvent]).hasEvents, false);

    const htmlWithOpenSlots = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2099-12-17",
        getEventsForDate: () => [availableEvent],
        onEventClick: () => {},
        onEmptySlotClick: () => {},
        showOpenSlots: true,
        workingHoursConfig: whConfig,
      })
    );
    assert.ok(
      htmlWithOpenSlots.includes("Open slot") && htmlWithOpenSlots.includes("+ Book"),
      "AgendaView must render Open slot (+ Book) rows even when backend emits type: AVAILABLE events"
    );
  });

  test("isValidYYYYMMDD and SlotActionModal reject empty or invalid calendar dates", () => {
    assert.strictEqual(calendarUtils.isValidYYYYMMDD(""), false);
    assert.strictEqual(calendarUtils.isValidYYYYMMDD("not-a-date"), false);
    assert.strictEqual(calendarUtils.isValidYYYYMMDD("2026-02-31"), false);
    assert.strictEqual(calendarUtils.isValidYYYYMMDD("2026-12-23"), true);

    const SlotActionModal = loadTsModule(
      "components/dashboard/calendar/modals/SlotActionModal.tsx",
      {
        ...commonMocks,
        "@/lib/api": {
          ...commonMocks["@/lib/api"],
          getClinicPractitioners: async () => [],
          getDoctorCalendar: async () => ({ dates: [] }),
        },
      }
    ).default;

    const invalidDateModalHtml = renderToStaticMarkup(
      React.createElement(SlotActionModal, {
        isOpen: true,
        onClose: () => {},
        date: "",
        startTime: "10:00",
        endTime: "10:30",
        onBookPatient: () => {},
        onMarkLeave: () => {},
        practitioners: [{ id: "doc-1", full_name: "Dr. Rao", role: "Doctor" }],
        selectedStaffId: "doc-1",
      })
    );
    assert.ok(
      invalidDateModalHtml.includes("Invalid Date"),
      "SlotActionModal must display Invalid Date badge when slotDate is empty"
    );
    assert.ok(invalidDateModalHtml.includes("Select a valid date"));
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
    assert.ok(html.includes("Patient 0"));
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
      "components/dashboard/calendar/views/AppointmentsSummaryStrip.tsx",
      "components/dashboard/calendar/views/AgendaView.tsx",
      "components/dashboard/calendar/views/CalendarHeader.tsx",
      "components/dashboard/calendar/panels/CalendarDrawer.tsx",
      "components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx",
      "components/dashboard/calendar/modals/SlotActionModal.tsx",
      "components/dashboard/calendar/modals/AddAppointmentModal.tsx",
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
// SUITE 7: Stitch Appointments Summary & State Panels Verification
// ============================================================================
describe("AppointmentsSummaryStrip & AgendaView Stitch States", () => {
  test("AppointmentsSummaryStrip renders collapsible 4 metrics and mobile carousel indicators", () => {
    const html = renderToStaticMarkup(
      React.createElement(AppointmentsSummaryStrip, {
        total: 4,
        completed: 1,
        upcoming: 3,
        openSlots: 10,
        activeFilter: "ALL",
        isAgendaView: true,
        onSelectFilter: () => {},
      })
    );
    assert.ok(html.includes("Appointments Summary"));
    assert.ok(html.includes('aria-expanded="true"'));
    assert.ok(html.includes("Booked"));
    assert.ok(html.includes("Completed"));
    assert.ok(html.includes("Upcoming"));
    assert.ok(html.includes("Open Slots"));
    assert.ok(html.includes("Summary card indicators"));
  });

  test("AgendaView renders loading skeleton, error retry, closed day, and filtered-empty states", () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        loading: true,
      })
    );
    assert.ok(loadingHtml.includes('aria-busy="true"'));
    assert.ok(loadingHtml.includes('aria-label="Loading schedule"'));

    const errorHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        error: "Network error",
        onRetry: () => {},
      })
    );
    assert.ok(errorHtml.includes("Unable to load schedule"));
    assert.ok(errorHtml.includes("Retry"));

    const closedHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-20", // Sunday (dayIndex 0)
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: {
          closed_days: [0],
          shifts: [{ id: "m", label: "Morning", start: "10:00", end: "13:00", enabled: true }],
        },
        onJumpToNextOpenDay: () => {},
      })
    );
    assert.ok(closedHtml.includes("Clinic Closed on Sundays"));
    assert.ok(closedHtml.includes("Jump to Next Open Day"));

    const filteredHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        searchQuery: "nonexistent",
        onClearFilters: () => {},
      })
    );
    assert.ok(filteredHtml.includes("No matching appointments"));
    assert.ok(filteredHtml.includes("Clear filters"));
  });

  test("AgendaView renders keyboard-accessible rows and 44x44px chevron targets", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [
          {
            id: "a1",
            type: "APPOINTMENT",
            status: "BOOKED",
            start: "10:00",
            end: "10:30",
            patient_name: "Ananya Sharma",
            doctor_name: "Dr. Priya Nair",
            reason: "Cardiology Follow-up",
          },
        ],
        onEventClick: () => {},
      })
    );
    assert.ok(html.includes('tabIndex="0"') || html.includes('tabindex="0"'));
    assert.ok(html.includes("w-11 h-11"));
    assert.ok(html.includes("Dr. Priya Nair"));
    assert.ok(html.includes("Confirmed"));
  });

  test("5-screen Stitch alignment: CalendarTab 3-band layout, FAB scoping, unified filter & balanced table widths", () => {
    const calTabSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/CalendarTab.tsx"),
      "utf8"
    );
    assert.strictEqual(calTabSrc.includes("<MobileClinicStatusCapsule"), false);
    assert.strictEqual(calTabSrc.includes("<MobileHorizonDayStrip"), false);
    assert.ok(calTabSrc.includes('className="sm:hidden"'));
    assert.ok(calTabSrc.includes("<CalendarSidebar"));

    const headerHtml = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        weekRangeTitle: "Dec 14 – 20, 2026",
        viewMode: "agenda",
        onViewModeChange: () => {},
        onPrevWeek: () => {},
        onNextWeek: () => {},
        onToday: () => {},
        selectedDate: "2026-12-17",
        statusFilter: "BOOKED",
        statusCounts: { total: 4, booked: 3, completed: 1 },
        onBookAppointment: () => {},
      })
    );
    assert.ok(headerHtml.includes('aria-label="Filter by doctor or status"'));
    assert.ok(headerHtml.includes('aria-label="Choose date"'));
    assert.ok(headerHtml.includes("New Appointment"));
    assert.strictEqual(headerHtml.includes('aria-label="Calendar view switcher"'), false);

    const agendaSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/views/AgendaView.tsx"),
      "utf8"
    );
    assert.ok(agendaSrc.includes("overflow-x-hidden"));
    assert.ok(agendaSrc.includes("table-fixed"));
    assert.ok(agendaSrc.includes("sm:w-[88px] md:w-[96px] xl:w-[168px]"));

    const modalSrc = fs.readFileSync(
      path.join(projectRoot, "components/ui/Modal.tsx"),
      "utf8"
    );
    assert.ok(modalSrc.includes("items-end sm:items-center"));
    assert.ok(modalSrc.includes("rounded-t-2xl sm:rounded-3xl"));

    const detailsSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx"),
      "utf8"
    );
    assert.ok(detailsSrc.includes("grid-cols-2"));
    assert.ok(detailsSrc.includes("Cancel Visit"));

    // All New Appointment triggers (Header sm+, Agenda empty-state, Mobile FAB) open SlotActionModal
    const newApptCount = (calTabSrc.match(/handleNewAppointmentClick/g) || []).length;
    assert.ok(newApptCount >= 4, "CalendarHeader, AgendaView, and Mobile FAB must all use handleNewAppointmentClick");
    assert.strictEqual(calTabSrc.includes("openAddAppointment(selectedDate"), false);

    const SlotActionModal = loadTsModule(
      "components/dashboard/calendar/modals/SlotActionModal.tsx",
      {
        ...commonMocks,
        "@/components/ui/Modal": loadTsModule("components/ui/Modal.tsx", {
          "@/hooks/useOverlayBehavior": { useOverlayBehavior: () => {} },
        }),
      }
    ).default;
    const slotModalHtml = renderToStaticMarkup(
      React.createElement(SlotActionModal, {
        isOpen: true,
        onClose: () => {},
        date: "2099-12-20",
        startTime: "10:00",
        endTime: "10:30",
        onBookPatient: () => {},
        onMarkLeave: () => {},
        practitioners: [
          { id: "doc-1", name: "Dr. Meera", role: "Doctor", speciality: "Cardiologist" },
          { id: "doc-2", name: "Dr. Arjun", role: "Doctor", speciality: "General Physician" },
        ],
        selectedStaffId: "",
      })
    );
    assert.ok(slotModalHtml.includes("Slot Action"));
    assert.ok(slotModalHtml.includes('id="slot-action-date"'));
    assert.ok(slotModalHtml.includes('id="slot-action-start-time"'));
    assert.ok(slotModalHtml.includes("Select Doctor"));
    assert.ok(slotModalHtml.includes("Dr. Meera"));
    assert.ok(slotModalHtml.includes("Dr. Arjun"));
    assert.ok(
      slotModalHtml.indexOf("Patient Details") < slotModalHtml.indexOf('id="slot-attending-doctor"'),
      "Doctor selection must appear inside the Patient Details section"
    );
  });
});

// ============================================================================
// SUITE 8: Frontend Calendar & Global UI Edge Cases
// ============================================================================
describe("Frontend Calendar Edge Cases, RBAC Parity & Global Theme SSOT", () => {
  const twoSlotWorkingHours = {
    closed_days: [],
    shifts: [{ id: "m", label: "Morning", start: "10:00", end: "11:00", enabled: true }],
  };

  test("AgendaView omits '+ Book' and interactive open-slot buttons on mobile & desktop when onEmptySlotClick is undefined (Staff Doctor RBAC)", () => {
    const staffDocHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        onEmptySlotClick: undefined,
      })
    );
    assert.ok(staffDocHtml.includes("Open slot"));
    assert.strictEqual(staffDocHtml.includes("+ Book"), false, "Staff doctor must never see '+ Book'");
    assert.strictEqual(
      staffDocHtml.includes('aria-label="Book open slot'),
      false,
      "Staff doctor must not get clickable open-slot book buttons"
    );

    const ownerHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        onEmptySlotClick: () => {},
      })
    );
    assert.ok(ownerHtml.includes("+ Book"));
    assert.ok(ownerHtml.includes('aria-label="Book open slot 10:00 AM"'));
  });

  test("AgendaView suppresses open slots on HOLIDAY even when an appointment exists, and treats all-disabled shifts as closed", () => {
    const holidayWithApptHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [
          { id: "h1", type: "HOLIDAY", start: "09:00", end: "10:00", reason: "Public Holiday" },
          {
            id: "a1",
            appointment_id: "a1",
            type: "APPOINTMENT",
            status: "BOOKED",
            start: "10:00",
            end: "10:30",
            patient_name: "Emergency Walk-in",
          },
        ],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        onEmptySlotClick: () => {},
      })
    );
    assert.ok(holidayWithApptHtml.includes("Emergency Walk-in"));
    assert.strictEqual(
      holidayWithApptHtml.includes("Open slot"),
      false,
      "Holiday must not emit open booking slots even when a pre-existing appointment is shown"
    );

    const allDisabledHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: {
          closed_days: [],
          shifts: [{ id: "m", label: "Morning", start: "10:00", end: "11:00", enabled: false }],
        },
      })
    );
    assert.ok(allDisabledHtml.includes("Clinic Closed on Thursdays"));
    assert.strictEqual(allDisabledHtml.includes("Open slot"), false);
  });

  test("AgendaView ignores CANCELLED appointments when computing open slots", () => {
    const html = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [
          {
            id: "c1",
            appointment_id: "c1",
            type: "APPOINTMENT",
            status: "CANCELLED",
            start: "10:00",
            end: "10:30",
            patient_name: "Cancelled Patient",
          },
        ],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        onEmptySlotClick: () => {},
      })
    );
    assert.ok(
      html.includes('aria-label="Book open slot 10:00 AM"'),
      "Cancelled appointment must not block 10:00 AM open slot"
    );
  });

  test("CalendarHeader rejects impossible calendar dates (e.g. Feb 30) and prevents Staff Doctor Clear/Badge overlap", () => {
    const feb30Html = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        weekRangeTitle: "Feb 2026",
        viewMode: "agenda",
        onViewModeChange: () => {},
        onPrevWeek: () => {},
        onNextWeek: () => {},
        selectedDate: "2026-02-30",
      })
    );
    assert.strictEqual(feb30Html.includes("Mar 2"), false, "2026-02-30 must not silently roll over to Mar 2");
    assert.strictEqual(feb30Html.includes("Invalid Date"), false);
    assert.ok(feb30Html.includes("2026-02-30"));

    const staffSearchHtml = renderToStaticMarkup(
      React.createElement(CalendarHeader, {
        weekRangeTitle: "Dec 14 – 20, 2026",
        viewMode: "agenda",
        onViewModeChange: () => {},
        onPrevWeek: () => {},
        onNextWeek: () => {},
        isStaffDoctor: true,
        searchQuery: "Ananya",
      })
    );
    assert.ok(staffSearchHtml.includes("sm:pr-44"), "Staff doctor search input must reserve space for Clear + My Bookings + Filter");
    assert.ok(staffSearchHtml.includes('aria-label="Clear search"'));
    assert.ok(staffSearchHtml.includes("My Bookings"));
    assert.strictEqual(staffSearchHtml.includes("right-10"), false, "Clear button must be inside unified flex group, not fixed at right-10");
  });

  test("AppointmentsSummaryStrip handles zero/large counts, non-agenda state, and non-interactive Open Slots card", () => {
    const html = renderToStaticMarkup(
      React.createElement(AppointmentsSummaryStrip, {
        total: 1250,
        completed: 0,
        upcoming: 1250,
        openSlots: 0,
        activeFilter: "BOOKED",
        isAgendaView: false,
        onSelectFilter: () => {},
      })
    );
    assert.ok(html.includes("1250"));
    assert.strictEqual(
      html.includes("border-amber-400"),
      false,
      "When isAgendaView=false, no filter card should apply active ring styling"
    );
    const pressedTrueCount = (html.match(/aria-pressed="true"/g) || []).length;
    assert.strictEqual(
      pressedTrueCount,
      1,
      `Only the active mobile carousel dot should have aria-pressed="true" when isAgendaView=false (got ${pressedTrueCount})`
    );
    assert.ok(html.includes("tabular-nums"));
    // Exactly 3 filter cards are buttons + 1 header toggle + 4 carousel dots = 8 buttons (Open Slots is a div)
    const pressedButtons = html.match(/aria-pressed="/g) || [];
    // 3 desktop filter buttons + 3 mobile filter buttons + 4 carousel dot buttons = 10
    assert.strictEqual(pressedButtons.length, 10, `Expected 10 aria-pressed buttons (excluding Open Slots div), got ${pressedButtons.length}`);
  });

  test("AppointmentDetailsPanel enforces RBAC action visibility and syncs props on change", () => {
    const AppointmentDetailsPanel = loadTsModule(
      "components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx",
      {
        ...commonMocks,
        "@/lib/logger": { logger: { warn: () => {}, info: () => {}, error: () => {} } },
        "@/components/ui/Badge": loadTsModule("components/ui/Badge.tsx", {}),
        "./AppointmentRescheduleForm": { default: () => null },
      }
    ).default;

    const sampleBookedEvent = {
      appointment_id: "appt-123",
      type: "APPOINTMENT",
      status: "BOOKED",
      start: "10:00",
      end: "10:30",
      patient_name: "Riya Verma",
      patient_contact: "+919876543210",
      doctor_name: "Dr. Meera",
    };

    // Staff doctor: can complete, CANNOT edit/reschedule or cancel
    const staffDocHtml = renderToStaticMarkup(
      React.createElement(AppointmentDetailsPanel, {
        event: sampleBookedEvent,
        date: "2026-12-20",
        onClose: () => {},
        onRefreshCalendar: () => {},
        isStaffDoctor: true,
        canComplete: true,
      })
    );
    assert.ok(staffDocHtml.includes("Mark Complete"));
    assert.strictEqual(staffDocHtml.includes("Edit / Reschedule"), false);
    assert.strictEqual(staffDocHtml.includes("Cancel Visit"), false);

    // Owner/Receptionist: can edit/reschedule & cancel, CANNOT mark complete (canComplete=false)
    const ownerHtml = renderToStaticMarkup(
      React.createElement(AppointmentDetailsPanel, {
        event: sampleBookedEvent,
        date: "2026-12-20",
        onClose: () => {},
        onRefreshCalendar: () => {},
        isStaffDoctor: false,
        canComplete: false,
      })
    );
    assert.strictEqual(ownerHtml.includes("Mark Complete"), false);
    assert.ok(ownerHtml.includes("Edit / Reschedule"));
    assert.ok(ownerHtml.includes("Cancel Visit"));

    // Completed appointment hides all mutation actions
    const completedHtml = renderToStaticMarkup(
      React.createElement(AppointmentDetailsPanel, {
        event: { ...sampleBookedEvent, status: "COMPLETED" },
        date: "2026-12-20",
        onClose: () => {},
        onRefreshCalendar: () => {},
        isStaffDoctor: false,
        canComplete: true,
      })
    );
    assert.strictEqual(completedHtml.includes("Mark Complete"), false);
    assert.strictEqual(completedHtml.includes("Edit / Reschedule"), false);
    assert.strictEqual(completedHtml.includes("Cancel Visit"), false);

    const detailsSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx"),
      "utf8"
    );
    assert.ok(
      detailsSrc.includes("[initialEvent, initialDate]"),
      "AppointmentDetailsPanel must sync local state when initialEvent/initialDate changes"
    );
  });

  test("All refactored UI primitives, auth forms, and public booking components pass theme palette SSOT check", () => {
    const globalFiles = [
      "app/error.tsx",
      "components/auth/ForgotPasswordForm.tsx",
      "components/auth/MandatoryChangePasswordModal.tsx",
      "components/auth/ResetPasswordForm.tsx",
      "components/auth/StaffResetPasswordForm.tsx",
      "components/dashboard/AndroidAppTab.tsx",
      "components/dashboard/PortalLoginAccessCard.tsx",
      "components/dashboard/StaffResetCodeCard.tsx",
      "components/layout/AdaptiveDataView.tsx",
      "components/layout/AdaptiveModal.tsx",
      "components/public-booking/BookingConfirmationCard.tsx",
      "components/public-booking/PublicClinicPortal.tsx",
      "components/ui/Badge.tsx",
      "components/ui/Card.tsx",
      "components/ui/CountryPhoneInput.tsx",
      "components/ui/ErrorBoundary.tsx",
      "components/ui/FloatingActionButton.tsx",
      "components/ui/ImageUploader.tsx",
      "components/ui/MobileSummaryCard.tsx",
      "components/ui/Modal.tsx",
      "components/ui/PhoneInput.tsx",
      "components/ui/StatusBanner.tsx",
      "components/ui/Toast.tsx",
    ];
    for (const rel of globalFiles) {
      const src = fs.readFileSync(path.join(projectRoot, rel), "utf8");
      const matches = src.match(/\b(emerald|teal|cyan|sky|blue|indigo)-[0-9]{2,3}\b/g) || [];
      assert.strictEqual(
        matches.length,
        0,
        `${rel} contains off-theme color tokens: ${matches.join(", ")}`
      );
    }
  });

  test("AgendaView shows Closed/Holiday state for Staff Doctor (locked practitionerFilter) and preserves chronological order & duplicate-slot events", () => {
    const sundayClosedConfig = {
      closed_days: [0],
      shifts: [{ id: "m", label: "Morning", start: "10:00", end: "11:00", enabled: true }],
    };

    // Staff doctor viewing a closed Sunday must see Clinic Closed (NOT 'No matching appointments' / 'Clear filters')
    const staffClosedHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-20", // Sunday
        getEventsForDate: () => [],
        onEventClick: () => {},
        workingHoursConfig: sundayClosedConfig,
        selectedPractitionerId: "staff-doc-1",
        isStaffDoctor: true,
        onJumpToNextOpenDay: () => {},
        onClearFilters: () => {},
      })
    );
    assert.ok(
      staffClosedHtml.includes("Clinic Closed on Sundays"),
      "Staff doctor on a closed Sunday must see Clinic Closed state"
    );
    assert.ok(staffClosedHtml.includes("Jump to Next Open Day"));
    assert.strictEqual(
      staffClosedHtml.includes("No matching appointments"),
      false,
      "Staff doctor on a closed Sunday must not be trapped in No matching appointments"
    );

    // Owner filtering by a doctor on a Clinic Holiday with 0 events still sees Clinic Holiday
    const ownerHolidayHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-25",
        getEventsForDate: () => [
          { id: "h-xmas", type: "HOLIDAY", start: "00:00", end: "23:59", reason: "Christmas" },
        ],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        selectedPractitionerId: "doc-1",
        isStaffDoctor: false,
      })
    );
    assert.ok(ownerHolidayHtml.includes("Clinic Holiday: Christmas"));
    assert.strictEqual(ownerHolidayHtml.includes("No matching appointments"), false);

    // Concurrent same-slot appointments without appointment_id must NOT be dropped by seenEventIds
    const concurrentHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [
          {
            type: "APPOINTMENT",
            status: "BOOKED",
            start: "10:00",
            end: "10:30",
            patient_name: "Same Name",
            staff_id: "doc-1",
            doctor_name: "Dr. One",
          },
          {
            type: "APPOINTMENT",
            status: "BOOKED",
            start: "10:00",
            end: "10:30",
            patient_name: "Same Name",
            staff_id: "doc-2",
            doctor_name: "Dr. Two",
          },
        ],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
      })
    );
    assert.ok(concurrentHtml.includes("Dr. One") && concurrentHtml.includes("Dr. Two"));

    // Cancelled appointment at 10:00 must stay chronologically ordered before 10:30 open slot (not dumped at end)
    const cancelledOrderHtml = renderToStaticMarkup(
      React.createElement(AgendaView, {
        selectedDate: "2026-12-17",
        getEventsForDate: () => [
          {
            id: "cancel-10",
            type: "APPOINTMENT",
            status: "CANCELLED",
            start: "10:00",
            end: "10:30",
            patient_name: "Cancelled Early",
          },
        ],
        onEventClick: () => {},
        workingHoursConfig: twoSlotWorkingHours,
        onEmptySlotClick: () => {},
      })
    );
    const cancelledIdx = cancelledOrderHtml.indexOf("Cancelled Early");
    const open1030Idx = cancelledOrderHtml.indexOf('aria-label="Book open slot 10:30 AM"');
    assert.ok(
      cancelledIdx !== -1 && open1030Idx !== -1 && cancelledIdx < open1030Idx,
      "Cancelled 10:00 appointment must not be dumped after 10:30 open slot"
    );

    // AgendaView delegates blocking check to canonical isBlockingScheduleEvent
    const agendaSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/views/AgendaView.tsx"),
      "utf8"
    );
    assert.ok(agendaSrc.includes("isBlockingScheduleEvent(ev)"));
  });

  test("calendarUtils, DayView & MonthView handle case-insensitive AVAILABLE/CANCELLED events and impossible rollover dates", () => {
    // Case-insensitive event types/statuses & rollover date rejection
    assert.strictEqual(calendarUtils.isBlockingScheduleEvent({ type: "available", start: "10:00", end: "10:30" }), false);
    assert.strictEqual(calendarUtils.isBlockingScheduleEvent({ type: "leave", status: "cancelled", start: "10:00", end: "10:30" }), false);
    assert.strictEqual(calendarUtils.isBlockingScheduleEvent({ type: "leave", status: "active", start: "10:00", end: "10:30" }), true);
    assert.deepStrictEqual(
      calendarUtils.isSlotInPast("2026-02-31", "10:00", new Date(2026, 11, 23, 12, 0)),
      { isPastDate: false, isElapsedSlot: false, isPast: false },
      "Impossible rollover date 2026-02-31 must not be falsely flagged as isPastDate"
    );

    const cancelledAppt = {
      id: "c-1",
      type: "APPOINTMENT",
      status: "cancelled",
      start: "10:00",
      end: "10:30",
      patient_name: "Ghost Patient",
    };
    const availSlot = {
      id: "av-1",
      type: "AVAILABLE",
      start: "10:00",
      end: "11:00",
    };
    assert.strictEqual(calendarUtils.resolveCellEvents([cancelledAppt, availSlot]).hasEvents, false);

    // DayView must not count CANCELLED appointments or treat AVAILABLE as occupied when computing empty slots
    const dayHtml = renderToStaticMarkup(
      React.createElement(DayView, {
        selectedDate: "2026-12-17",
        events: [cancelledAppt, availSlot],
        workingHoursConfig: twoSlotWorkingHours,
        onEventClick: () => {},
        onEmptySlotClick: () => {},
      })
    );
    assert.strictEqual(dayHtml.includes("Ghost Patient"), false);
    assert.ok(
      dayHtml.includes(">2</p><p class=\"text-[9px] sm:text-[11px] font-semibold text-slate-500 uppercase tracking-wide leading-tight line-clamp-2\">Empty Slots"),
      "DayView must report 2 Empty Slots when only CANCELLED + AVAILABLE events exist"
    );

    // MonthView must exclude CANCELLED events from appointment/leave badge tallies
    const monthHtml = renderToStaticMarkup(
      React.createElement(MonthView, {
        miniCalDays: [
          {
            dateStr: "2026-12-17",
            dayNum: 17,
            isCurrentMonth: true,
            isToday: false,
            isSelected: true,
          },
        ],
        getEventsForDate: () => [
          cancelledAppt,
          { id: "cl-1", type: "LEAVE", status: "CANCELLED", start: "10:00", end: "11:00" },
        ],
        onSelectDate: () => {},
      })
    );
    assert.strictEqual(monthHtml.includes("Booked (30m)"), false);
    assert.strictEqual(monthHtml.includes("Leave/Block"), false);
  });

  test("SlotActionModal, AddAppointmentModal, BlockTimeModal & useCalendarModals enforce date/time/loop/cache hardening", () => {
    const slotModalSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/modals/SlotActionModal.tsx"),
      "utf8"
    );
    assert.ok(
      slotModalSrc.includes("fetchedKeysRef") &&
        slotModalSrc.includes("calendarPractitionerFilter") &&
        slotModalSrc.includes("needsClinicWideFetch"),
      "SlotActionModal must prevent failed-fetch infinite loops via fetchedKeysRef and support clinic-wide conflict checks"
    );
    const fetchEffectMatch = slotModalSrc.match(
      /const fetchedKeys = fetchedKeysRef\.current;[\s\S]*?},\s*\[([^\]]*)\]\);/
    );
    assert.ok(fetchEffectMatch, "Expected SlotActionModal fetch useEffect using fetchedKeysRef");
    assert.strictEqual(
      fetchEffectMatch[1].includes("adHocDateEvents"),
      false,
      "SlotActionModal fetch useEffect must not depend on adHocDateEvents (prevents retry storm on failure)"
    );

    const modalsHookSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/hooks/useCalendarModals.ts"),
      "utf8"
    );
    const validDateGuards = (modalsHookSrc.match(/isValidYYYYMMDD\(/g) || []).length;
    assert.ok(validDateGuards >= 4, `Expected >= 4 isValidYYYYMMDD guards across modal submit handlers, got ${validDateGuards}`);

    const AddAppointmentModal = loadTsModule(
      "components/dashboard/calendar/modals/AddAppointmentModal.tsx",
      {
        ...commonMocks,
        "@/lib/api": {
          ...commonMocks["@/lib/api"],
          getClinicPractitioners: async () => [],
        },
        "@/components/ui/Modal": loadTsModule("components/ui/Modal.tsx", {
          "@/hooks/useOverlayBehavior": { useOverlayBehavior: () => {} },
        }),
      }
    ).default;
    const invalidAddHtml = renderToStaticMarkup(
      React.createElement(AddAppointmentModal, {
        isOpen: true,
        onClose: () => {},
        patientName: "Test",
        setPatientName: () => {},
        patientContact: "",
        setPatientContact: () => {},
        date: "2026-02-31",
        setDate: () => {},
        startTime: "10:00",
        setStartTime: () => {},
        endTime: "10:30",
        setEndTime: () => {},
        reason: "",
        setReason: () => {},
        submitting: false,
        onSubmit: () => {},
        practitioners: [{ id: "d1", name: "Dr. A", role: "Doctor" }],
        selectedStaffId: "d1",
      })
    );
    assert.strictEqual(
      invalidAddHtml.includes("Slot available for booking"),
      false,
      "AddAppointmentModal must not claim slot available when date is impossible (2026-02-31)"
    );

    const BlockTimeModal = loadTsModule(
      "components/dashboard/calendar/modals/BlockTimeModal.tsx",
      {
        ...commonMocks,
        "@/components/ui/Modal": loadTsModule("components/ui/Modal.tsx", {
          "@/hooks/useOverlayBehavior": { useOverlayBehavior: () => {} },
        }),
      }
    ).default;
    const cancelledBlockHtml = renderToStaticMarkup(
      React.createElement(BlockTimeModal, {
        isOpen: true,
        onClose: () => {},
        blockType: "LEAVE",
        setBlockType: () => {},
        date: "2099-12-20",
        setDate: () => {},
        startTime: "10:00",
        setStartTime: () => {},
        endTime: "11:00",
        setEndTime: () => {},
        reason: "Off",
        setReason: () => {},
        submitting: false,
        onSubmit: () => {},
        existingEvents: [
          {
            id: "c-appt",
            type: "APPOINTMENT",
            status: "cancelled",
            start: "10:00",
            end: "10:30",
            patient_name: "Old Patient",
          },
        ],
      })
    );
    assert.strictEqual(
      cancelledBlockHtml.includes("Booked Appointment(s) in this Window"),
      false,
      "BlockTimeModal must ignore cancelled appointments (case-insensitive)"
    );

    const headerSrc = fs.readFileSync(
      path.join(projectRoot, "components/dashboard/calendar/views/CalendarHeader.tsx"),
      "utf8"
    );
    assert.ok(
      headerSrc.includes('document.addEventListener("touchstart"'),
      "CalendarHeader filter popover must dismiss on outside touchstart as well as mousedown"
    );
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
