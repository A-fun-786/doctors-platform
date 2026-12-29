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

const apiTsSource = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");
const patientUtilsSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/patientUtils.ts"),
  "utf8"
);
const lookupFieldSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientLookupField.tsx"),
  "utf8"
);
const quickCreateFormSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientQuickCreateForm.tsx"),
  "utf8"
);
const slotModalSource = fs.readFileSync(
  path.join(root, "components/dashboard/calendar/modals/SlotActionModal.tsx"),
  "utf8"
);
const addModalSource = fs.readFileSync(
  path.join(root, "components/dashboard/calendar/modals/AddAppointmentModal.tsx"),
  "utf8"
);
const modalsHookSource = fs.readFileSync(
  path.join(root, "components/dashboard/calendar/hooks/useCalendarModals.ts"),
  "utf8"
);
const calendarTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/CalendarTab.tsx"),
  "utf8"
);
const ssotTestSource = fs.readFileSync(
  path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
  "utf8"
);

let passed = 0;
let failed = 0;

async function testCase(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  FAIL: ${name}`);
    console.error(`    ${err?.stack || err}`);
    failed += 1;
  }
}

function transpileCjs(source) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}

function loadApiModule() {
  const mod = { exports: {} };
  const fakeLogger = {
    api: () => {},
    warn: () => {},
    error: () => {},
    info: () => {},
    debug: () => {},
    getSessionId: () => "test-session",
  };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(apiTsSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadPatientUtils(apiMod) {
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "@/lib/api") return apiMod;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(patientUtilsSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadQuickCreateForm(apiMod, utilsMod, fakeLogger) {
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/lib/logger") return { logger: fakeLogger };
    if (id === "./patientUtils") return utilsMod;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(quickCreateFormSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function loadLookupField(apiMod, utilsMod, loggerCalls = []) {
  const mod = { exports: {} };
  const fakeLogger = {
    api: () => {},
    warn: (...args) => loggerCalls.push(args),
    error: (...args) => loggerCalls.push(args),
    info: (...args) => loggerCalls.push(args),
    debug: () => {},
    getSessionId: () => "test-session",
  };
  const QuickCreateForm = loadQuickCreateForm(apiMod, utilsMod, fakeLogger);
  const sandboxRequire = (id) => {
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/lib/logger") return { logger: fakeLogger };
    if (id === "./patientUtils") return utilsMod;
    if (id === "./PatientQuickCreateForm") return { __esModule: true, default: QuickCreateForm };
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(lookupFieldSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function loadCalendarModal(source, apiMod, LookupComp, utilsMod) {
  const mod = { exports: {} };
  const ModalStub = ({ isOpen, children }) =>
    isOpen ? React.createElement("div", { "data-modal": "open" }, children) : null;
  const fakeCalendarUtils = {
    format12Hour: (t) => t,
    addMinutesToTime: (t) => t,
    findConflictingEvents: () => [],
    formatDateToYYYYMMDD: () => "2026-12-24",
    isSlotInPast: () => ({ isPastDate: false, isElapsedSlot: false, isPast: false }),
    isValidYYYYMMDD: () => true,
    timeToMinutes: (t) => {
      const [h, m] = String(t || "00:00").split(":").map(Number);
      return (h || 0) * 60 + (m || 0);
    },
  };
  const sandboxRequire = (id) => {
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/components/ui/Modal") return { __esModule: true, default: ModalStub };
    if (id === "@/lib/api") return apiMod;
    if (id === "@/components/dashboard/patients/PatientLookupField") {
      return { __esModule: true, default: LookupComp };
    }
    if (id === "@/components/dashboard/patients/patientUtils") return utilsMod;
    if (id === "../calendarUtils") return fakeCalendarUtils;
    if (id === "../constants") {
      return {
        TIME_OPTIONS_30M: [{ value: "10:00", label: "10:00 AM" }],
      };
    }
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(source));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

const api = loadApiModule();
const patientUtils = loadPatientUtils(api);
const LookupField = loadLookupField(api, patientUtils);

await testCase("patientUtils converts Celsius <-> Fahrenheit, computes BMI, age, and allergy tones", () => {
  assert.equal(patientUtils.celsiusToFahrenheit(37), 98.6);
  assert.equal(patientUtils.celsiusToFahrenheit(38), 100.4);
  assert.equal(patientUtils.fahrenheitToCelsius(98.6), 37);
  assert.equal(patientUtils.formatTemperature(37, "F"), "98.6 °F");
  assert.equal(patientUtils.formatTemperature(37, "C"), "37 °C");
  assert.equal(patientUtils.formatTemperature(null, "F"), "—");

  assert.equal(patientUtils.computeBmi(70, 175), 22.9);
  assert.equal(patientUtils.computeBmi(0, 175), null);
  assert.equal(patientUtils.computeBmi(70, null), null);

  assert.equal(patientUtils.computePatientAge({ age_years: 34 }), 34);
  assert.equal(
    patientUtils.computePatientAge({ date_of_birth: "1995-06-15" }, new Date(2026, 5, 14)),
    30
  );
  assert.equal(
    patientUtils.computePatientAge({ date_of_birth: "1995-06-15" }, new Date(2026, 5, 15)),
    31
  );
  assert.equal(patientUtils.computePatientAge({ date_of_birth: "invalid" }), null);

  const unassessed = patientUtils.getAllergyBannerTone("UNASSESSED", []);
  const nkda = patientUtils.getAllergyBannerTone("NKDA", []);
  const singleRecorded = patientUtils.getAllergyBannerTone("RECORDED", ["Penicillin"]);
  const recorded = patientUtils.getAllergyBannerTone("RECORDED", ["Penicillin", "Sulfa"]);
  assert.equal(unassessed.tone, "warning");
  assert.ok(unassessed.badgeClass.includes("amber-"));
  assert.equal(nkda.tone, "success");
  assert.ok(nkda.badgeClass.includes("brand-"));
  assert.equal(singleRecorded.shortLabel, "1 Allergy");
  assert.equal(recorded.shortLabel, "2 Allergies");
  assert.equal(recorded.tone, "danger");
  assert.ok(recorded.badgeClass.includes("rose-"));
  assert.ok(recorded.label.includes("Penicillin, Sulfa"));
});

await testCase("patientUtils.evaluateVitalsAlerts detects clinical abnormal bounds & handles partial vitals", () => {
  assert.deepEqual(patientUtils.evaluateVitalsAlerts(null), {
    bp: "normal",
    temp: "normal",
    spo2: "normal",
    pulse: "normal",
  });
  assert.deepEqual(
    patientUtils.evaluateVitalsAlerts({
      bp_systolic: 120,
      bp_diastolic: 80,
      temperature_c: 36.8,
      spo2_pct: 98,
      pulse_bpm: 72,
    }),
    { bp: "normal", temp: "normal", spo2: "normal", pulse: "normal" }
  );

  const warnVitals = patientUtils.evaluateVitalsAlerts({
    bp_systolic: 145,
    bp_diastolic: 92,
    temperature_c: 38.2,
    spo2_pct: 93,
    pulse_bpm: 115,
  });
  assert.deepEqual(warnVitals, {
    bp: "warning",
    temp: "warning",
    spo2: "warning",
    pulse: "warning",
  });

  const lowBpAndPulse = patientUtils.evaluateVitalsAlerts({
    bp_systolic: 85,
    bp_diastolic: 55,
    temperature_c: 39.4,
    spo2_pct: 88,
    pulse_bpm: 45,
  });
  assert.equal(lowBpAndPulse.bp, "danger");
  assert.equal(lowBpAndPulse.temp, "danger");
  assert.equal(lowBpAndPulse.spo2, "danger");
  assert.equal(lowBpAndPulse.pulse, "warning");
});

await testCase("lib/api.ts patient functions construct expected URLs, encode IDs, and never retry mutations", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url, method: (init.method || "GET").toUpperCase(), body: init.body });
    if (url.includes("/fail-503")) {
      return new Response(JSON.stringify({ detail: "Unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ ok: true, items: [], has_exact_duplicate: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    await api.listPatients({
      q: "Riya",
      has_open_draft: true,
      include_inactive: false,
      chronic_condition: "Asthma",
      page: 2,
      page_size: 25,
    });
    assert.ok(
      calls.at(-1).url.endsWith(
        "/api/v1/patients?q=Riya&has_open_draft=true&include_inactive=false&chronic_condition=Asthma&page=2&page_size=25"
      )
    );

    const controller = new AbortController();
    await api.lookupPatients({ phone: "9876543210", name: "Riya", limit: 8 }, { signal: controller.signal });
    assert.ok(calls.at(-1).url.endsWith("/api/v1/patients/lookup?phone=9876543210&name=Riya&limit=8"));
    assert.equal(calls.at(-1).method, "GET");

    await api.getPatient("pat/1 2");
    assert.ok(calls.at(-1).url.endsWith("/api/v1/patients/pat%2F1%202"));

    await api.getPatientTimeline("pat/1 2", { include_voided: true, page: 1, page_size: 10 });
    assert.ok(
      calls.at(-1).url.endsWith(
        "/api/v1/patients/pat%2F1%202/timeline?include_voided=true&page=1&page_size=10"
      )
    );

    await api.createPatient({ full_name: "Riya Sen", phone: "9876543210" });
    assert.equal(calls.at(-1).method, "POST");
    assert.ok(calls.at(-1).url.endsWith("/api/v1/patients"));

    await api.updatePatient("pat/1 2", { address: "Sector 1" });
    assert.equal(calls.at(-1).method, "PATCH");
    assert.ok(calls.at(-1).url.endsWith("/api/v1/patients/pat%2F1%202"));

    await api.deactivatePatient("pat/1 2");
    assert.equal(calls.at(-1).method, "PATCH");
    assert.ok(calls.at(-1).url.endsWith("/api/v1/patients/pat%2F1%202/deactivate"));

    await api.createAppointment({
      staff_id: "primary",
      patient_id: "11111111-1111-1111-1111-111111111111",
      patient_name: "Riya Sen",
      date: "2026-12-25",
      start_time: "10:00",
      end_time: "10:30",
    });
    assert.equal(calls.at(-1).method, "POST");
    assert.equal(
      JSON.parse(calls.at(-1).body).patient_id,
      "11111111-1111-1111-1111-111111111111"
    );

    // Mutations must NOT retry on 503
    calls.length = 0;
    await assert.rejects(() => api.updatePatient("fail-503", { full_name: "Test" }));
    assert.equal(calls.length, 1, "PATCH mutation must not auto-retry on 503");

    calls.length = 0;
    await assert.rejects(() => api.deactivatePatient("fail-503"));
    assert.equal(calls.length, 1, "PATCH deactivate mutation must not auto-retry on 503");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await testCase("PatientLookupField gates rendering by canUseEmrTriage, displays unlink chip, and avoids nested forms", () => {
  const owner = { user_type: "doctor", scope: "tenant", role: "Owner" };
  const nurse = { user_type: "staff", scope: "tenant", role: "Nurse" };
  const labTech = { user_type: "staff", scope: "tenant", role: "Lab Technician" };
  const ownerPortal = { user_type: "doctor", scope: "owner_portal", role: "Owner" };

  const ownerHtml = renderToStaticMarkup(
    React.createElement(LookupField, {
      doctor: owner,
      selectedPatient: null,
      onSelectPatient: () => {},
      onClearPatient: () => {},
    })
  );
  assert.ok(ownerHtml.includes("Search registered patient"));
  assert.ok(ownerHtml.includes("+ New Patient"));

  const nurseHtml = renderToStaticMarkup(
    React.createElement(LookupField, {
      doctor: nurse,
      selectedPatient: null,
      onSelectPatient: () => {},
      onClearPatient: () => {},
    })
  );
  assert.ok(nurseHtml.includes("Search registered patient"));

  for (const deniedActor of [labTech, ownerPortal, null, undefined]) {
    const deniedHtml = renderToStaticMarkup(
      React.createElement(LookupField, {
        doctor: deniedActor,
        selectedPatient: null,
        onSelectPatient: () => {},
        onClearPatient: () => {},
      })
    );
    assert.equal(deniedHtml, "");
  }

  const selectedHtml = renderToStaticMarkup(
    React.createElement(LookupField, {
      doctor: owner,
      selectedPatient: {
        id: "p-1",
        patient_code: "PT-0042",
        full_name: "Riya Sen",
        phone: "9876543210",
        age_years: 29,
        gender: "Female",
        blood_group: "O+",
      },
      onSelectPatient: () => {},
      onClearPatient: () => {},
    })
  );
  assert.ok(selectedHtml.includes("PT-0042"));
  assert.ok(selectedHtml.includes("Riya Sen"));
  assert.ok(selectedHtml.includes("Unlink"));
  assert.ok(selectedHtml.includes("Clear linked patient"));

  assert.ok(lookupFieldSource.includes("requestSeqRef"), "Must cancel/ignore stale lookup responses");
  assert.ok(lookupFieldSource.includes("AbortController"), "Must abort superseded lookup requests");
  assert.ok(lookupFieldSource.includes("hasExactDuplicate"), "Must render soft-duplicate amber banner");
  assert.ok(lookupFieldSource.includes("duplicateWarning"), "Must surface duplicate_warning from quick-create");
  assert.equal(/<form[\s>]/i.test(lookupFieldSource), false, "Must never nest <form> inside modal forms");
  assert.equal(/<form[\s>]/i.test(quickCreateFormSource), false, "PatientQuickCreateForm must never nest <form>");
  assert.equal(/logger\.\w+\([^)]*(full_name|phoneValue|nameValue|query\b)/i.test(lookupFieldSource), false);
  assert.ok(
    lookupFieldSource.split(/\r?\n/).length <= 320,
    `PatientLookupField.tsx should stay <= 320 lines (got ${lookupFieldSource.split(/\r?\n/).length})`
  );
});

await testCase("SlotActionModal & AddAppointmentModal render PatientLookupField for authorized users and wire prefill/patient_id", () => {
  const SlotModal = loadCalendarModal(slotModalSource, api, LookupField, patientUtils);
  const AddModal = loadCalendarModal(addModalSource, api, LookupField, patientUtils);
  const owner = { user_type: "doctor", scope: "tenant", role: "Owner" };
  const labTech = { user_type: "staff", scope: "tenant", role: "Lab Technician" };
  const practitioners = [{ id: "primary", name: "Dr. Owner", role: "Owner", is_active: true }];

  const slotOwnerHtml = renderToStaticMarkup(
    React.createElement(SlotModal, {
      isOpen: true,
      onClose: () => {},
      date: "2026-12-25",
      startTime: "10:00",
      endTime: "10:30",
      doctor: owner,
      practitioners,
      selectedStaffId: "primary",
      onBookPatient: () => {},
      onMarkLeave: () => {},
    })
  );
  assert.ok(slotOwnerHtml.includes("Search registered patient"));

  const slotLabHtml = renderToStaticMarkup(
    React.createElement(SlotModal, {
      isOpen: true,
      onClose: () => {},
      date: "2026-12-25",
      startTime: "10:00",
      endTime: "10:30",
      doctor: labTech,
      practitioners,
      selectedStaffId: "primary",
      onBookPatient: () => {},
      onMarkLeave: () => {},
    })
  );
  assert.equal(slotLabHtml.includes("Search registered patient"), false);

  const addOwnerHtml = renderToStaticMarkup(
    React.createElement(AddModal, {
      isOpen: true,
      onClose: () => {},
      patientName: "",
      setPatientName: () => {},
      patientContact: "",
      setPatientContact: () => {},
      date: "2026-12-25",
      setDate: () => {},
      startTime: "10:00",
      setStartTime: () => {},
      endTime: "10:30",
      setEndTime: () => {},
      reason: "",
      setReason: () => {},
      submitting: false,
      onSubmit: () => {},
      doctor: owner,
      practitioners,
      selectedStaffId: "primary",
    })
  );
  assert.ok(addOwnerHtml.includes("Search registered patient"));

  // Contract checks across modals, hook, and CalendarTab
  assert.ok(slotModalSource.includes("patientId?: string | null;"));
  assert.ok(slotModalSource.includes("setSelectedPatient(null);"));
  assert.ok(slotModalSource.includes("computePatientAge(patient)"));
  assert.ok(addModalSource.includes("setSelectedPatientId?.(patient.id)"));
  assert.ok(addModalSource.includes("setSelectedPatientId?.(null)"));
  assert.ok(modalsHookSource.includes("const [newPatientId, setNewPatientId] = useState<string | null>(null);"));
  assert.ok(modalsHookSource.includes("patient_id: newPatientId || undefined"));
  assert.ok(modalsHookSource.includes("patient_id: data.patientId || undefined"));
  assert.ok(
    modalsHookSource.includes('const trimmedAge = String(data.patientAge ?? "").trim();') &&
      modalsHookSource.includes('patient_age: trimmedAge !== "" ? Number(trimmedAge) : undefined'),
    "useCalendarModals must guard blank patientAge against 0/NaN"
  );
  assert.ok(calendarTabSource.includes("selectedPatientId={newPatientId}"));
  assert.ok(calendarTabSource.includes("doctor={doctor}"));

  // Switching from populated patient to patient with null optional fields must clear prior optional values
  const stateValues = [];
  let hookIdx = 0;
  let capturedLookupProps = null;
  let capturedBookingPayload = null;
  const statefulReact = {
    ...React,
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in stateValues)) {
        stateValues[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (val) => {
        stateValues[idx] = typeof val === "function" ? val(stateValues[idx]) : val;
      };
      return [stateValues[idx], setState];
    },
    useEffect() {},
    useCallback(fn) {
      return fn;
    },
    useMemo(fn) {
      return fn();
    },
    useRef(init) {
      return { current: init };
    },
  };
  const CaptureLookup = (props) => {
    capturedLookupProps = props;
    return null;
  };
  const statefulModalMod = { exports: {} };
  const statefulModalSandbox = (id) => {
    if (id === "react") return statefulReact;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/components/ui/Modal") {
      return {
        __esModule: true,
        default: ({ isOpen, children }) =>
          isOpen ? React.createElement("div", null, children) : null,
      };
    }
    if (id === "@/lib/api") return api;
    if (id === "@/components/dashboard/patients/PatientLookupField") {
      return { __esModule: true, default: CaptureLookup };
    }
    if (id === "@/components/dashboard/patients/patientUtils") return patientUtils;
    if (id === "../calendarUtils") {
      return {
        format12Hour: (t) => t,
        addMinutesToTime: (t) => t,
        findConflictingEvents: () => [],
        formatDateToYYYYMMDD: () => "2026-12-24",
        isSlotInPast: () => ({ isPastDate: false, isElapsedSlot: false, isPast: false }),
        isValidYYYYMMDD: () => true,
        timeToMinutes: (t) => {
          const [h, m] = String(t || "00:00").split(":").map(Number);
          return (h || 0) * 60 + (m || 0);
        },
      };
    }
    if (id === "../constants") {
      return { TIME_OPTIONS_30M: [{ value: "10:00", label: "10:00 AM" }] };
    }
    return nodeRequire(id);
  };
  new Function("exports", "require", "module", transpileCjs(slotModalSource))(
    statefulModalMod.exports,
    statefulModalSandbox,
    statefulModalMod
  );
  const StatefulSlotModal = statefulModalMod.exports.default;
  const renderStatefulSlot = () => {
    hookIdx = 0;
    const tree = StatefulSlotModal({
      isOpen: true,
      onClose: () => {},
      date: "2026-12-25",
      startTime: "10:00",
      endTime: "10:30",
      doctor: owner,
      practitioners,
      selectedStaffId: "primary",
      onBookPatient: (payload) => {
        capturedBookingPayload = payload;
      },
      onMarkLeave: () => {},
    });
    const visit = (node) => {
      if (!node || typeof node !== "object") return;
      if (typeof node.type === "function") {
        visit(node.type(node.props));
        return;
      }
      if (node.props?.children) {
        const kids = Array.isArray(node.props.children)
          ? node.props.children
          : [node.props.children];
        kids.forEach(visit);
      }
    };
    visit(tree);
    return tree;
  };
  renderStatefulSlot();
  capturedLookupProps.onSelectPatient({
    id: "pat-full",
    patient_code: "PT-0001",
    full_name: "Riya Full",
    phone: "9876543210",
    gender: "Female",
    age_years: 34,
    blood_group: "B+",
    address: "221B Baker Street",
  });
  renderStatefulSlot();
  const findById = (tree, id) => {
    let found = null;
    const walk = (node) => {
      if (!node || typeof node !== "object" || found) return;
      if (node.props?.id === id) {
        found = node;
        return;
      }
      if (node.props?.children) {
        const kids = Array.isArray(node.props.children)
          ? node.props.children
          : [node.props.children];
        kids.forEach(walk);
      }
    };
    walk(tree);
    return found;
  };
  const treePopulated = renderStatefulSlot();
  assert.equal(findById(treePopulated, "slot-patient-gender")?.props?.value, "Female");
  assert.equal(findById(treePopulated, "slot-patient-age")?.props?.value, "34");
  assert.equal(findById(treePopulated, "slot-blood-group")?.props?.value, "B+");
  assert.equal(findById(treePopulated, "slot-address")?.props?.value, "221B Baker Street");

  capturedLookupProps.onSelectPatient({
    id: "pat-minimal",
    patient_code: "PT-0002",
    full_name: "Aman Minimal",
    phone: "9876543211",
    gender: null,
    age_years: null,
    date_of_birth: null,
    blood_group: null,
    address: null,
  });
  const treeAfterSwitch = renderStatefulSlot();
  assert.equal(findById(treeAfterSwitch, "slot-patient-gender")?.props?.value, "");
  assert.equal(findById(treeAfterSwitch, "slot-patient-age")?.props?.value, "");
  assert.equal(findById(treeAfterSwitch, "slot-blood-group")?.props?.value, "");
  assert.equal(findById(treeAfterSwitch, "slot-address")?.props?.value, "");
  assert.equal(capturedBookingPayload, null);
});

await testCase("Phase 3 patient files pass SSOT brand & palette registration checks", () => {
  const newFiles = [
    "components/dashboard/patients/patientUtils.ts",
    "components/dashboard/patients/PatientLookupField.tsx",
    "components/dashboard/patients/PatientQuickCreateForm.tsx",
  ];
  const paletteRe = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const brandRe = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

  for (const rel of newFiles) {
    assert.ok(ssotTestSource.includes(`"${rel}"`), `${rel} must be registered in test_subdomain_config_ssot.mjs`);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(paletteRe), null, `${rel} matched off-theme palette`);
    assert.equal(src.match(hexRe), null, `${rel} matched raw hex color`);
    assert.equal(src.match(brandRe), null, `${rel} matched hardcoded brand`);
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
