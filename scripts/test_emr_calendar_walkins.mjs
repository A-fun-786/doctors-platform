#!/usr/bin/env node

/**
 * Phase 4 Verification Suite:
 * - lib/emrVitalsUtils.ts (BMI, °F<->°C, PRD §4.3 abnormal flags)
 * - app/dashboard/page.tsx (parseDashboardTab("calendar") -> "appointment")
 * - lib/emrEncountersApi.ts (5-role EMR action label resolver & apiFetch request builders / GET-only retry)
 * - CalendarTab, WalkInQueueStrip, CalendarHeader, AppointmentDetailsPanel role-aware rendering & URL ?visit= sync
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const nodeRequire = createRequire(import.meta.url);
const React = nodeRequire("react");
const { renderToStaticMarkup } = nodeRequire("react-dom/server");
const lucideReact = await import("lucide-react");

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ [FAIL] ${name}`);
    console.error(`     ${err instanceof Error ? err.stack || err.message : String(err)}`);
  }
}

function readRel(rel) {
  return fs.readFileSync(path.join(root, rel), "utf8");
}

function transpileCjs(source, jsx = true) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: jsx ? ts.JsxEmit.React : ts.JsxEmit.None,
      esModuleInterop: true,
    },
  }).outputText;
}

function loadTsModule(rel, extraMocks = {}) {
  const source = readRel(rel);
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in extraMocks) return extraMocks[id];
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(source));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function createFakeLogger() {
  return {
    api: () => {},
    warn: () => {},
    error: () => {},
    info: () => {},
    debug: () => {},
    action: () => {},
    setUserContext: () => {},
    getSessionId: () => "test-session",
  };
}

function loadApiModuleWithMocks(fetchImpl) {
  const source = readRel("lib/api.ts");
  const mod = { exports: {} };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: createFakeLogger() };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts: ${id}`);
  };
  const prevFetch = globalThis.fetch;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    const fn = new Function("exports", "require", "module", transpileCjs(source, false));
    fn(mod.exports, sandboxRequire, mod);
    return mod.exports;
  } finally {
    globalThis.fetch = prevFetch;
  }
}

console.log("============================================================");
console.log("🧪 SUITE: Phase 4 — EMR Vitals, API Client & Calendar Walk-ins");
console.log("============================================================");

// 1. lib/emrVitalsUtils.ts
const vitalsUtils = loadTsModule("lib/emrVitalsUtils.ts");

await testCase("calculateBmi computes 2dp BMI and handles invalid inputs", () => {
  assert.equal(vitalsUtils.calculateBmi(70, 175), 22.86);
  assert.equal(vitalsUtils.calculateBmi(55, 160), 21.48);
  assert.equal(vitalsUtils.calculateBmi(0, 175), null);
  assert.equal(vitalsUtils.calculateBmi(70, 0), null);
  assert.equal(vitalsUtils.calculateBmi(-5, 170), null);
  assert.equal(vitalsUtils.calculateBmi(null, 170), null);
  assert.equal(vitalsUtils.calculateBmi(70, undefined), null);
});

await testCase("fahrenheitToCelsius and celsiusToFahrenheit match backend precision", () => {
  assert.equal(vitalsUtils.fahrenheitToCelsius(98.6), 37);
  assert.equal(vitalsUtils.fahrenheitToCelsius(100.4), 38);
  assert.equal(vitalsUtils.fahrenheitToCelsius(null), null);
  assert.equal(vitalsUtils.celsiusToFahrenheit(38.0), 100.4);
  assert.equal(vitalsUtils.celsiusToFahrenheit(37.0), 98.6);
  assert.equal(vitalsUtils.celsiusToFahrenheit(undefined), null);
});

await testCase("evaluateVitalsAbnormalFlags enforces PRD §4.3 adult thresholds", () => {
  const normal = vitalsUtils.evaluateVitalsAbnormalFlags({
    bp_systolic: 120,
    bp_diastolic: 80,
    pulse_bpm: 72,
    temperature_c: 37.0,
    spo2_pct: 98,
  });
  assert.deepEqual(normal, {
    fever: false,
    bp_high: false,
    bp_low: false,
    low_spo2: false,
    pulse_abnormal: false,
    has_any: false,
  });

  // Fever via °C and via °F
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ temperature_c: 38.0 }).fever,
    true
  );
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ temperature_f: 100.4 }).fever,
    true
  );
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ temperature_c: 37.9 }).fever,
    false
  );

  // BP High (>=140 or >=90)
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ bp_systolic: 140, bp_diastolic: 80 }).bp_high,
    true
  );
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ bp_systolic: 130, bp_diastolic: 90 }).bp_high,
    true
  );

  // BP Low (<90 or <60)
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ bp_systolic: 89, bp_diastolic: 70 }).bp_low,
    true
  );
  assert.equal(
    vitalsUtils.evaluateVitalsAbnormalFlags({ bp_systolic: 110, bp_diastolic: 59 }).bp_low,
    true
  );

  // Low SpO2 (<95)
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ spo2_pct: 94 }).low_spo2, true);
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ spo2_pct: 95 }).low_spo2, false);

  // Pulse (<50 or >110)
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ pulse_bpm: 49 }).pulse_abnormal, true);
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ pulse_bpm: 111 }).pulse_abnormal, true);
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ pulse_bpm: 50 }).pulse_abnormal, false);
  assert.equal(vitalsUtils.evaluateVitalsAbnormalFlags({ pulse_bpm: 110 }).pulse_abnormal, false);
});

// 2. app/dashboard/page.tsx parseDashboardTab("calendar") -> "appointment"
await testCase("parseDashboardTab normalizes 'calendar' alias to 'appointment'", () => {
  const dashSource = readRel("app/dashboard/page.tsx");
  const start = dashSource.indexOf("const ALLOWED_DASHBOARD_TABS");
  const end = dashSource.indexOf("export default function DashboardPage");
  assert.notEqual(start, -1, "ALLOWED_DASHBOARD_TABS not found");
  assert.notEqual(end, -1, "DashboardPage not found");

  const snippet = dashSource.slice(start, end);
  const mod = { exports: {} };
  const compiled = transpileCjs(
    `const ENABLE_ANDROID_BUILD = false;\n${snippet}\nexport { parseDashboardTab };`,
    false
  );
  new Function("exports", "require", "module", compiled)(mod.exports, () => ({}), mod);

  assert.equal(mod.exports.parseDashboardTab("calendar"), "appointment");
  assert.equal(mod.exports.parseDashboardTab("appointment"), "appointment");
  assert.equal(mod.exports.parseDashboardTab("overview"), "overview");
  assert.equal(mod.exports.parseDashboardTab(null), "overview");
  assert.equal(mod.exports.parseDashboardTab("nonexistent"), "overview");
});

// 3. lib/emrEncountersApi.ts — 5-role action label resolver + request builders + no retry on mutations
const baseApi = loadApiModuleWithMocks();
const emrApi = loadTsModule("lib/emrEncountersApi.ts", { "./api": baseApi });

const ownerActor = { user_type: "doctor", scope: "tenant", role: "Owner" };
const staffDocActor = { user_type: "staff", scope: "tenant", role: "Junior Doctor" };
const triageActor = { user_type: "staff", scope: "tenant", role: "Receptionist" };
const labTechActor = { user_type: "staff", scope: "tenant", role: "Lab Technician" };
const pharmacistActor = { user_type: "staff", scope: "tenant", role: "Pharmacist" };

await testCase("resolveEmrVisitActionLabel enforces 5-role matrix across statuses and dates", () => {
  // Owner & Staff Doctor
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: ownerActor, encounterStatus: null }), "Start Visit");
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: ownerActor, encounterStatus: "DRAFT" }), "Open Visit");
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: staffDocActor, encounterStatus: null }), "Start Visit");
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: staffDocActor, encounterStatus: "LOCKED" }), "Open Visit");
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: ownerActor, encounterStatus: null, appointmentStatus: "CANCELLED" }),
    null
  );

  // Triage (Receptionist / Nurse)
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: triageActor, encounterStatus: null, isToday: true }),
    "Add Vitals / Reports"
  );
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: triageActor, encounterStatus: "DRAFT", isToday: true }),
    "Add Vitals / Reports"
  );
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: triageActor, encounterStatus: "LOCKED", isToday: true }),
    "Open Visit (Print Rx)"
  );
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: triageActor, encounterStatus: "AMENDED", isToday: false }),
    null
  );

  // Lab Tech
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: labTechActor, encounterStatus: "DRAFT", isToday: true }),
    "Upload Lab Report"
  );
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: labTechActor, encounterStatus: "LOCKED", isToday: true }),
    null
  );
  assert.equal(
    emrApi.resolveEmrVisitActionLabel({ actor: labTechActor, encounterStatus: "DRAFT", isToday: false }),
    null
  );

  // Pharmacist / None
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: pharmacistActor, encounterStatus: "DRAFT", isToday: true }), null);
  assert.equal(emrApi.resolveEmrVisitActionLabel({ actor: null, encounterStatus: "DRAFT", isToday: true }), null);
});

await testCase("emrEncountersApi builds expected endpoints and never retries POST/PUT/PATCH", async () => {
  const calls = [];
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: (init.method || "GET").toUpperCase(), body: init.body });
    return {
      ok: true,
      status: 200,
      headers: new Map([["content-type", "application/json"]]),
      text: async () => JSON.stringify({ id: "enc-1", items: [], total: 0 }),
      json: async () => ({ id: "enc-1", items: [], total: 0 }),
    };
  };

  try {
    const apiWithFetch = loadApiModuleWithMocks(globalThis.fetch);
    const client = loadTsModule("lib/emrEncountersApi.ts", { "./api": apiWithFetch });

    await client.listWalkIns("2026-12-24");
    await client.createOrGetEncounter({ visit_type: "WALK_IN", patient_id: "pat-1" });
    await client.getEncounter("enc-1");
    await client.upsertEncounterVitals("enc-1", { bp_systolic: 120, bp_diastolic: 80 });
    await client.updateEncounterNotes("enc-1", { version: 1, chief_complaint: "Fever" });
    await client.lockEncounter("enc-1");
    await client.amendEncounter("enc-1", { version: 2, amendment_reason: "Typo" });
    await client.voidEncounter("enc-1", { void_reason: "Duplicate" });
    await client.upsertEncounterPrescription("enc-1", { items: [] });
    await client.getLastPatientPrescription("pat-1");
    await client.autocompleteMedicines("Paracetamol", { limit: 10 });
    await client.lookupPatientsForWalkIn({ phone: "9876543210" });
    await client.createPatientForWalkIn({ full_name: "Asha", phone: "9876543210" });

    assert.equal(calls.length, 13);
    assert.ok(calls[0].url.endsWith("/api/v1/emr/walk-ins?date=2026-12-24") && calls[0].method === "GET");
    assert.ok(calls[1].url.endsWith("/api/v1/emr/encounters") && calls[1].method === "POST");
    assert.ok(calls[2].url.endsWith("/api/v1/emr/encounters/enc-1") && calls[2].method === "GET");
    assert.ok(calls[3].url.endsWith("/api/v1/emr/encounters/enc-1/vitals") && calls[3].method === "PUT");
    assert.ok(calls[4].url.endsWith("/api/v1/emr/encounters/enc-1/notes") && calls[4].method === "PATCH");
    assert.ok(calls[5].url.endsWith("/api/v1/emr/encounters/enc-1/lock") && calls[5].method === "POST");
    assert.ok(calls[6].url.endsWith("/api/v1/emr/encounters/enc-1/amend") && calls[6].method === "POST");
    assert.ok(calls[7].url.endsWith("/api/v1/emr/encounters/enc-1/void") && calls[7].method === "POST");
    assert.ok(calls[8].url.endsWith("/api/v1/emr/encounters/enc-1/prescription") && calls[8].method === "PUT");
    assert.ok(calls[9].url.endsWith("/api/v1/emr/patients/pat-1/last-prescription") && calls[9].method === "GET");
    assert.ok(calls[10].url.includes("/api/v1/emr/medicines/autocomplete?q=Paracetamol&limit=10") && calls[10].method === "GET");
    assert.ok(calls[11].url.endsWith("/api/v1/patients/lookup?phone=9876543210") && calls[11].method === "GET");
    assert.ok(calls[12].url.endsWith("/api/v1/patients") && calls[12].method === "POST");

    // Verify GET retries on network failure while POST/PUT/PATCH never retry
    let failCount = 0;
    globalThis.fetch = async () => {
      failCount += 1;
      throw new Error("Network failure");
    };
    const failingApi = loadApiModuleWithMocks(globalThis.fetch);
    const failingClient = loadTsModule("lib/emrEncountersApi.ts", { "./api": failingApi });

    failCount = 0;
    await assert.rejects(() => failingClient.updateEncounterNotes("enc-1", { version: 1 }));
    assert.equal(failCount, 1, "PATCH must not retry");

    failCount = 0;
    await assert.rejects(() => failingClient.upsertEncounterVitals("enc-1", { pulse_bpm: 80 }));
    assert.equal(failCount, 1, "PUT must not retry");

    failCount = 0;
    await assert.rejects(() => failingClient.createOrGetEncounter({ visit_type: "WALK_IN", patient_id: "pat-1" }));
    assert.equal(failCount, 1, "POST must not retry");

    failCount = 0;
    await assert.rejects(() => failingClient.listWalkIns("2026-12-24"));
    assert.equal(failCount, 3, "GET should retry up to 2 times (3 attempts total)");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// 4. Component rendering & CalendarTab wiring tests (mocked React environment)
function loadCalendarTabInSandbox({ visitState = null, walkIns = [] } = {}) {
  const calendarTabSrc = readRel("components/dashboard/CalendarTab.tsx");
  const walkInStripMod = loadTsModule("components/dashboard/emr/WalkInQueueStrip.tsx", {
    "@/components/ui/Card": loadTsModule("components/ui/Card.tsx", { "@/lib/utils": { cn: (...a) => a.filter(Boolean).join(" ") } }),
    "@/components/ui/Badge": loadTsModule("components/ui/Badge.tsx", { "@/lib/utils": { cn: (...a) => a.filter(Boolean).join(" ") } }),
    "@/lib/api": baseApi,
    "@/lib/emrEncountersApi": emrApi,
  });
  const headerMod = loadTsModule("components/dashboard/calendar/views/CalendarHeader.tsx", {
    "@/lib/api": baseApi,
    "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
    "@/components/ui/DatePickerPopover": {
      __esModule: true,
      DatePickerPopover: () => null,
    },
  });

  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    if (id === "next/dynamic") {
      return () =>
        function DynamicVisitWorkspace(props) {
          return React.createElement("div", {
            "data-testid": "visit-workspace",
            "data-encounter-id": props.encounterId,
          });
        };
    }
    if (id === "@/components/ui/Toast") return { __esModule: true, default: () => null };
    if (id === "@/components/ui/FloatingActionButton") {
      return { __esModule: true, FloatingActionButton: () => null };
    }
    if (id === "@/hooks/useUrlTabState") {
      return {
        useUrlTabState: ({ parse }) => {
          assert.equal(parse("null"), null, "visit parser must coerce 'null' to null");
          assert.equal(parse(""), null, "visit parser must coerce '' to null");
          assert.equal(parse("enc-99"), "enc-99");
          return [visitState, () => {}, () => {}];
        },
      };
    }
    if (id === "./calendar/hooks/useCalendarData") {
      return {
        useCalendarData: () => ({
          selectedDate: "2026-12-24",
          setSelectedDate: () => {},
          viewMode: "agenda",
          setViewMode: () => {},
          toastMessage: null,
          showToast: () => {},
          miniCalMonth: new Date(2026, 11, 1),
          setMiniCalMonth: () => {},
          currentWeekDays: [],
          weekRangeTitle: "Dec 21 – 27, 2026",
          miniCalDays: [],
          handlePrevWeek: () => {},
          handleNextWeek: () => {},
          handleGoToToday: () => {},
          getEventsForDate: () => [],
          refreshCurrentWeek: () => {},
          practitionerFilter: null,
          setPractitionerFilter: () => {},
        }),
      };
    }
    if (id === "./calendar/hooks/useCalendarModals") {
      return {
        useCalendarModals: () => ({
          showAddAppointmentModal: false,
          setShowAddAppointmentModal: () => {},
          showBlockModal: false,
          setShowBlockModal: () => {},
          showSlotActionModal: false,
          setShowSlotActionModal: () => {},
          slotActionInitialTab: "booking",
          workingHoursConfig: {},
          setWorkingHoursConfig: () => {},
          selectedEvent: null,
          setSelectedEvent: () => {},
          modalDate: "2026-12-24",
          setModalDate: () => {},
          modalStartTime: "10:00",
          setModalStartTime: () => {},
          modalEndTime: "10:30",
          setModalEndTime: () => {},
          modalSubmitting: false,
          newPatientName: "",
          setNewPatientName: () => {},
          newPatientContact: "",
          setNewPatientContact: () => {},
          newApptReason: "",
          setNewApptReason: () => {},
          selectedStaffId: "",
          setSelectedStaffId: () => {},
          blockType: "LEAVE",
          setBlockType: () => {},
          blockReason: "",
          setBlockReason: () => {},
          openAddAppointment: () => {},
          openBlockModal: () => {},
          openSlotActionModal: () => {},
          openEventDetails: () => {},
          handleAddAppointmentSubmit: () => {},
          handleBlockSubmit: () => {},
          handleSlotBookingSubmit: () => {},
          handleSlotLeaveSubmit: () => {},
        }),
      };
    }
    if (id === "./calendar/hooks/useCalendarDrawer") {
      return {
        useCalendarDrawer: () => ({
          drawerState: { isOpen: false, type: null, mode: "view", event: null, date: "" },
          openEventDrawer: () => {},
          closeDrawer: () => {},
        }),
      };
    }
    if (id === "./calendar/views/CalendarHeader") return headerMod;
    if (id === "./emr/WalkInQueueStrip") return walkInStripMod;
    if (id === "./emr/StartWalkInModal") return { __esModule: true, default: () => null };
    if (id === "./calendar/sidebar/CalendarSidebar") {
      return {
        __esModule: true,
        default: () => React.createElement("div", { "data-testid": "calendar-sidebar" }),
      };
    }
    if (
      id.startsWith("./calendar/views/") ||
      id.startsWith("./calendar/sidebar/") ||
      id.startsWith("./calendar/mobile/") ||
      id.startsWith("./calendar/modals/") ||
      id.startsWith("./calendar/panels/")
    ) {
      return { __esModule: true, default: () => null };
    }
    if (id === "./calendar/calendarUtils") {
      return {
        format12Hour: (v) => v,
        saveDoctorWorkingHours: () => {},
        parseYYYYMMDD: () => new Date(2026, 11, 24),
        formatDateToYYYYMMDD: () => "2026-12-24",
        getWorkingHoursTimeRows: () => [],
        getTimeRowRange: () => ({ start: "09:00", end: "09:30" }),
        getShiftsForDay: () => [],
        doesEventOverlapSlot: () => false,
        isBlockingScheduleEvent: () => false,
        isSlotWithinWorkingHours: () => false,
        findDefaultOpenSlot: () => ({ start: "10:00", end: "10:30" }),
      };
    }
    if (id === "@/lib/api") return baseApi;
    if (id === "@/lib/emrEncountersApi") {
      return {
        ...emrApi,
        listWalkIns: async () => ({ date: "2026-12-24", items: walkIns, total: walkIns.length }),
      };
    }
    if (id === "@/lib/logger") return { logger: createFakeLogger() };
    return nodeRequire(id);
  };

  const fn = new Function("exports", "require", "module", transpileCjs(calendarTabSrc));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

await testCase("CalendarTab hides WalkInQueueStrip for Pharmacist, shows Walk-in Visit for Owner/Triage, hides +Walk-in for Staff Doctor, and keeps hidden CalendarSidebar", () => {
  const CalendarTab = loadCalendarTabInSandbox({ visitState: null });

  const ownerHtml = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: ownerActor }));
  assert.ok(ownerHtml.includes("data-testid=\"calendar-sidebar\""), "CalendarSidebar must stay mounted");
  assert.ok(ownerHtml.includes("aria-hidden=\"true\""), "CalendarSidebar wrapper must keep aria-hidden");
  assert.ok(ownerHtml.includes("Today&#x27;s Walk-ins / Queue") || ownerHtml.includes("Today's Walk-ins / Queue"));
  assert.ok(ownerHtml.includes("Walk-in Visit"), "Owner should see Walk-in Visit button");

  const staffDocHtml = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: { ...staffDocActor, staff_id: "st-1" } }));
  assert.ok(staffDocHtml.includes("Walk-ins / Queue"), "Staff Doctor should see WalkInQueueStrip");
  assert.ok(!staffDocHtml.includes("<span>Walk-in Visit</span>"), "Staff Doctor must NOT see + Walk-in Visit button");

  const triageHtml = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: triageActor }));
  assert.ok(triageHtml.includes("Walk-ins / Queue"));
  assert.ok(triageHtml.includes("Walk-in Visit"), "Triage should see Walk-in Visit button");

  const labHtml = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: labTechActor }));
  assert.ok(labHtml.includes("Walk-ins / Queue"), "Lab Tech should see WalkInQueueStrip");
  assert.ok(!labHtml.includes("<span>Walk-in Visit</span>"), "Lab Tech must NOT see + Walk-in Visit button");

  const pharmHtml = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: pharmacistActor }));
  assert.ok(!pharmHtml.includes("Walk-ins / Queue"), "Pharmacist must NOT see WalkInQueueStrip");
  assert.ok(!pharmHtml.includes("<span>Walk-in Visit</span>"), "Pharmacist must NOT see + Walk-in Visit");
});

await testCase("CalendarTab renders VisitWorkspace when ?visit=<id> is active while preserving hidden CalendarSidebar", () => {
  const CalendarTab = loadCalendarTabInSandbox({ visitState: "enc-123" });
  const html = renderToStaticMarkup(React.createElement(CalendarTab, { doctor: ownerActor }));
  assert.ok(html.includes('data-testid="visit-workspace"'), "VisitWorkspace must render for active visit");
  assert.ok(html.includes('data-encounter-id="enc-123"'));
  assert.ok(html.includes('data-testid="calendar-sidebar"'), "CalendarSidebar must remain mounted during VisitWorkspace");
});

await testCase("AppointmentDetailsPanel renders role-aware EMR button, preserves hydration fields, and guards DRAFT completion", () => {
  const panelSource = readRel("components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx");
  assert.ok(panelSource.includes("full.emr_encounter_id !== undefined"), "Patch P4 hydration must preserve emr_encounter_id");
  assert.ok(panelSource.includes("full.emr_encounter_status !== undefined"), "Patch P4 hydration must preserve emr_encounter_status");

  const panelMod = loadTsModule("components/dashboard/calendar/panels/AppointmentDetailsPanel.tsx", {
    "@/lib/api": baseApi,
    "@/lib/emrEncountersApi": emrApi,
    "@/lib/logger": { logger: createFakeLogger() },
    "@/components/ui/Badge": loadTsModule("components/ui/Badge.tsx", { "@/lib/utils": { cn: (...a) => a.filter(Boolean).join(" ") } }),
    "../calendarUtils": {
      format12Hour: (v) => v,
      formatDateToYYYYMMDD: () => "2026-12-24",
    },
    "./AppointmentRescheduleForm": { __esModule: true, default: () => null },
    "@/hooks/useBackOverlay": { useBackOverlay: () => {} },
  });
  const AppointmentDetailsPanel = panelMod.default;

  const baseEvent = {
    type: "APPOINTMENT",
    appointment_id: "appt-1",
    patient_name: "Asha Verma",
    start: "10:00",
    end: "10:30",
    status: "BOOKED",
    emr_encounter_id: "enc-1",
    emr_encounter_status: "DRAFT",
  };

  // Owner (canComplete=false) still sees Open Visit
  const ownerPanelHtml = renderToStaticMarkup(
    React.createElement(AppointmentDetailsPanel, {
      event: baseEvent,
      date: "2026-12-24",
      doctor: ownerActor,
      onClose: () => {},
      onRefreshCalendar: () => {},
      onOpenVisit: () => {},
      canComplete: false,
    })
  );
  assert.ok(ownerPanelHtml.includes("Open Visit"), "Owner should see Open Visit in AppointmentDetailsPanel");
  assert.ok(!ownerPanelHtml.includes("Mark Completed"), "Owner should not see Mark Completed when canComplete=false");

  // Staff Doctor (canComplete=true) sees Open Visit + Mark Completed
  const staffPanelHtml = renderToStaticMarkup(
    React.createElement(AppointmentDetailsPanel, {
      event: baseEvent,
      date: "2026-12-24",
      doctor: staffDocActor,
      onClose: () => {},
      onRefreshCalendar: () => {},
      onOpenVisit: () => {},
      isStaffDoctor: true,
      canComplete: true,
    })
  );
  assert.ok(staffPanelHtml.includes("Open Visit"));
  assert.ok(staffPanelHtml.includes("Mark Completed"));
  assert.ok(panelSource.includes("Open &amp; Lock Visit") || panelSource.includes("Open & Lock Visit"));

  // Pharmacist sees neither EMR button nor Mark Completed
  const pharmPanelHtml = renderToStaticMarkup(
    React.createElement(AppointmentDetailsPanel, {
      event: baseEvent,
      date: "2026-12-24",
      doctor: pharmacistActor,
      onClose: () => {},
      onRefreshCalendar: () => {},
      onOpenVisit: () => {},
      canComplete: false,
    })
  );
  assert.ok(!pharmPanelHtml.includes("Open Visit"));
  assert.ok(!pharmPanelHtml.includes("Start Visit"));
});

await testCase("Phase 4 EMR files obey SSOT palette, zero raw hex, and zero hardcoded brand rules", () => {
  const paletteRe = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const brandRe = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

  const files = [
    "lib/emrVitalsUtils.ts",
    "lib/emrEncountersApi.ts",
    "components/dashboard/emr/WalkInQueueStrip.tsx",
    "components/dashboard/emr/StartWalkInModal.tsx",
    "components/dashboard/emr/VisitWorkspace.tsx",
  ];

  for (const rel of files) {
    const src = readRel(rel);
    assert.equal(src.match(paletteRe), null, `${rel} contains forbidden palette class`);
    assert.equal(src.match(hexRe), null, `${rel} contains raw hex color`);
    assert.equal(src.match(brandRe), null, `${rel} contains hardcoded brand string`);
  }
});

await testCase("Regression (P4-MED-01, P4-LOW-01): switching away from appointment tab clears ?visit= and aborted fetchWalkIns preserves loading", async () => {
  const prevWindow = globalThis.window;
  let currentHref = "https://clinic.example.com/dashboard?tab=appointment&visit=enc-123";
  let currentState = { __dpTab: "appointment", __dpEmrVisit: "enc-123" };
  const urlFromHref = (href) => new URL(href);

  const fakeWindow = {
    location: {
      get href() {
        return currentHref;
      },
      get search() {
        return urlFromHref(currentHref).search;
      },
    },
    history: {
      get state() {
        return currentState;
      },
      replaceState(state, _title, nextUrl) {
        currentState = state;
        currentHref = new URL(nextUrl, "https://clinic.example.com").toString();
      },
      pushState(state, _title, nextUrl) {
        currentState = state;
        currentHref = new URL(nextUrl, "https://clinic.example.com").toString();
      },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  let cursor = 0;
  const slots = [];
  const effects = [];
  const hookReact = {
    ...React,
    useState(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init;
      return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
    },
    useRef(init) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: init };
      return slots[i];
    },
    useCallback(fn) {
      const i = cursor++;
      slots[i] = fn;
      return fn;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!effects[i]) {
        effects[i] = { deps };
        effects[i].cleanup = fn();
      }
    },
  };

  globalThis.window = fakeWindow;
  try {
    const mod = { exports: {} };
    const src = readRel("hooks/useUrlTabState.ts");
    const sandboxRequire = (id) => {
      if (id === "react") return hookReact;
      if (id === "@/lib/historyStack") return { subscribeTabPopstate: () => () => {} };
      return nodeRequire(id);
    };
    new Function("exports", "require", "module", transpileCjs(src))(mod.exports, sandboxRequire, mod);

    let result;
    const renderHook = () => {
      cursor = 0;
      result = mod.exports.useUrlTabState({
        paramName: "tab",
        defaultValue: "overview",
        parse: (raw) => raw || "overview",
        serialize: (v) => (v === "overview" ? null : v),
        stateKey: "__dpTab",
        clearParamsWhen: (tab) =>
          tab !== "appointment" ? [{ paramName: "visit", stateKey: "__dpEmrVisit" }] : [],
      });
    };

    renderHook();
    renderHook();
    assert.equal(result[0], "appointment");
    assert.ok(fakeWindow.location.search.includes("visit=enc-123"));

    // Switch tab away from appointment -> ?visit= and __dpEmrVisit must be cleared
    result[1]("overview");
    renderHook();
    assert.equal(result[0], "overview");
    assert.equal(fakeWindow.location.search, "", "Switching away from appointment tab must clear ?visit=");
    assert.equal(fakeWindow.history.state.__dpEmrVisit, null);
  } finally {
    globalThis.window = prevWindow;
  }

  // Verify app/dashboard/page.tsx wires clearParamsWhen and CalendarTab/VisitWorkspace guard aborted loading clears
  const dashSrc = readRel("app/dashboard/page.tsx");
  assert.ok(dashSrc.includes("clearParamsWhen"), "DashboardPage must configure clearParamsWhen");
  const calSrc = readRel("components/dashboard/CalendarTab.tsx");
  assert.ok(
    calSrc.includes("!signal?.aborted && reqId === walkInReqIdRef.current"),
    "CalendarTab fetchWalkIns finally block must guard against aborted or superseded requests"
  );
  const wsSrc = readRel("components/dashboard/emr/VisitWorkspace.tsx");
  assert.ok(
    wsSrc.includes("!signal?.aborted &&") && wsSrc.includes("reqId === loadReqIdRef.current"),
    "VisitWorkspace loadEncounter finally block must guard against aborted or stale requests"
  );
});

console.log("============================================================");
console.log(`🏁 Phase 4 EMR Calendar & Walk-ins: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
