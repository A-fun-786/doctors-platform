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
const timelineSubTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientTimelineSubTab.tsx"),
  "utf8"
);
const vitalsSubTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientVitalsSubTab.tsx"),
  "utf8"
);
const rxSubTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientPrescriptionsSubTab.tsx"),
  "utf8"
);
const attachSubTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientAttachmentsSubTab.tsx"),
  "utf8"
);
const profileSubTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientProfileSubTab.tsx"),
  "utf8"
);
const chartViewSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientChartView.tsx"),
  "utf8"
);
const drawerSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientPastVisitsDrawer.tsx"),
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

const fakeLogger = {
  api: () => {},
  warn: () => {},
  error: () => {},
  info: () => {},
  debug: () => {},
  action: () => {},
  setUserContext: () => {},
  getSessionId: () => "test-session",
};

function loadApiModule() {
  const mod = { exports: {} };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts: ${id}`);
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

function loadUiPrimitives() {
  const Card = ({ className = "", children }) =>
    React.createElement("div", { className }, children);
  const Badge = ({ variant = "default", className = "", children }) =>
    React.createElement("span", { "data-badge-variant": variant, className }, children);
  const Modal = ({ isOpen, title, children }) =>
    isOpen
      ? React.createElement(
          "div",
          { role: "dialog", "data-modal-title": String(title || "") },
          children
        )
      : null;
  const StatusBanner = ({ variant, message, onDismiss }) =>
    React.createElement(
      "div",
      { role: variant === "success" ? "status" : "alert", "data-banner-variant": variant },
      React.createElement("span", null, message),
      React.createElement("button", { type: "button", onClick: onDismiss }, "Dismiss")
    );
  return { Card, Badge, Modal, StatusBanner };
}

function compileComponent(source, depsMap) {
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in depsMap) return depsMap[id];
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(source));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function createStatefulReactHarness() {
  const hooks = [];
  let hookIdx = 0;
  let pendingEffects = [];
  let stateChanged = false;
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));

  const statefulReact = {
    ...React,
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in hooks)) {
        hooks[idx] = { value: typeof init === "function" ? init() : init };
      }
      const setter = (next) => {
        const cur = hooks[idx].value;
        const resolved = typeof next === "function" ? next(cur) : next;
        if (!Object.is(cur, resolved)) {
          hooks[idx].value = resolved;
          stateChanged = true;
        }
      };
      return [hooks[idx].value, setter];
    },
    useRef(init) {
      const idx = hookIdx++;
      if (!(idx in hooks)) hooks[idx] = { current: init };
      return hooks[idx];
    },
    useCallback(fn, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { value: fn, deps };
      }
      return hooks[idx].value;
    },
    useMemo(factory, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { value: factory(), deps };
      }
      return hooks[idx].value;
    },
    useEffect(effect, deps) {
      const idx = hookIdx++;
      const prev = hooks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, effect, deps, cleanup: prev?.cleanup });
      }
    },
  };

  async function renderCycle(renderFn) {
    let tree;
    for (let pass = 0; pass < 8; pass += 1) {
      hookIdx = 0;
      pendingEffects = [];
      stateChanged = false;
      const rawTree = renderFn();
      tree =
        React.isValidElement(rawTree) && typeof rawTree.type === "function"
          ? rawTree.type(rawTree.props)
          : rawTree;
      for (const item of pendingEffects) {
        if (typeof item.cleanup === "function") item.cleanup();
        const cleanup = item.effect();
        hooks[item.idx] = { deps: item.deps, cleanup };
      }
      await Promise.resolve();
      await Promise.resolve();
      if (!stateChanged) break;
    }
    return tree;
  }

  function cleanupEffects() {
    for (const h of hooks) {
      if (h && typeof h.cleanup === "function") {
        h.cleanup();
        h.cleanup = undefined;
      }
    }
  }

  return { statefulReact, renderCycle, cleanupEffects };
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) out.push(node);
    if (node.props && node.props.children !== undefined) {
      findElements(node.props.children, predicate, out);
    }
  }
  return out;
}

function collectText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (React.isValidElement(node) && node.props) return collectText(node.props.children);
  return "";
}

const api = loadApiModule();
const patientUtils = loadPatientUtils(api);
const ui = loadUiPrimitives();

function makeBasePatient(overrides = {}) {
  return {
    id: "550e8400-e29b-41d4-a716-446655440000",
    tenant_id: "t-1",
    doctor_id: "d-1",
    patient_code: "PT-0042",
    full_name: "Aarav Sharma",
    phone: "9876543210",
    gender: "Male",
    date_of_birth: null,
    age_years: 34,
    blood_group: "O+",
    address: "MG Road",
    emergency_contact: "9999988888",
    allergies_status: "RECORDED",
    allergies: ["Penicillin", "Sulfa"],
    chronic_conditions: ["Hypertension"],
    medical_history_notes: "Appendectomy in 2018.",
    is_active: true,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-20T10:00:00Z",
    total_visits: 2,
    last_visit_date: "2026-12-20",
    has_open_draft: false,
    can_edit_demographics: true,
    can_edit_clinical_background: true,
    can_view_timeline: true,
    can_deactivate: true,
    ...overrides,
  };
}

function makeBaseEncounters() {
  return [
    {
      id: "enc-1",
      tenant_id: "t-1",
      doctor_id: "d-1",
      patient_id: "550e8400-e29b-41d4-a716-446655440000",
      attending_doctor_name: "Dr. Meera Rao",
      attending_doctor_speciality: "General Physician",
      visit_type: "APPOINTMENT",
      visit_date: "2026-12-20",
      status: "LOCKED",
      chief_complaint: "Fever and cough",
      clinical_findings: "Throat congestion",
      diagnosis: "Viral URI",
      advice: "Hydration and rest",
      version: 2,
      created_at: "2026-12-20T09:00:00Z",
      updated_at: "2026-12-20T10:00:00Z",
      vitals: {
        id: "vit-1",
        bp_systolic: 165,
        bp_diastolic: 102,
        pulse_bpm: 112,
        temperature_c: 39.2,
        spo2_pct: 94,
        weight_kg: 70,
        height_cm: 175,
        bmi: null,
        respiratory_rate: 18,
        recorded_at: "2026-12-20T09:05:00Z",
        updated_at: "2026-12-20T09:05:00Z",
      },
      prescription: {
        id: "rx-1",
        prescribed_by_name: "Dr. Meera Rao",
        prescribed_by_qualification: "MBBS, MD",
        prescribed_by_registration_no: "KMC-4421",
        general_instructions: "Take after meals",
        created_at: "2026-12-20T09:30:00Z",
        updated_at: "2026-12-20T09:30:00Z",
        items: [
          {
            id: "rxi-2",
            medicine_name: "Cetirizine 10mg",
            dosage: "1 tab",
            frequency: "OD",
            meal_timing: "After dinner",
            duration: "5 days",
            notes: "If sneezing persists",
            sort_order: 2,
          },
          {
            id: "rxi-1",
            medicine_name: "Paracetamol 650mg",
            dosage: "1 tab",
            frequency: "SOS",
            meal_timing: "After food",
            duration: "3 days",
            notes: "For fever > 100 F",
            sort_order: 1,
          },
        ],
      },
      attachments: [
        {
          id: "att-1",
          category: "LAB_REPORT",
          title: "CBC Blood Report",
          original_filename: "cbc_dec20.pdf",
          mime_type: "application/pdf",
          file_size_bytes: 204800,
          uploaded_by_role: "OWNER",
          created_at: "2026-12-20T10:15:00Z",
        },
      ],
      amendments: [
        {
          id: "am-1",
          action: "AMENDED_DIAGNOSIS",
          actor_id: "d-1",
          reason: "Updated based on CBC",
          created_at: "2026-12-20T11:00:00Z",
        },
      ],
    },
  ];
}

function loadSubTabs(reactInstance, apiMod) {
  const commonDeps = {
    react: reactInstance,
    "lucide-react": lucideReact,
    "@/lib/api": apiMod,
    "@/lib/logger": { logger: fakeLogger },
    "@/components/ui/Badge": { __esModule: true, default: ui.Badge },
    "@/components/ui/Card": { __esModule: true, Card: ui.Card, default: ui.Card },
    "@/components/ui/Modal": { __esModule: true, default: ui.Modal },
    "@/components/ui/StatusBanner": { __esModule: true, default: ui.StatusBanner },
    "./patientUtils": patientUtils,
  };
  return {
    PatientTimelineSubTab: compileComponent(timelineSubTabSource, commonDeps),
    PatientVitalsSubTab: compileComponent(vitalsSubTabSource, commonDeps),
    PatientPrescriptionsSubTab: compileComponent(rxSubTabSource, commonDeps),
    PatientAttachmentsSubTab: compileComponent(attachSubTabSource, commonDeps),
    PatientProfileSubTab: compileComponent(profileSubTabSource, commonDeps),
  };
}

function loadChartView(reactInstance, apiMod) {
  const subTabs = loadSubTabs(React, apiMod);
  return compileComponent(chartViewSource, {
    react: reactInstance,
    "lucide-react": lucideReact,
    "@/lib/api": apiMod,
    "@/lib/logger": { logger: fakeLogger },
    "@/components/ui/Badge": { __esModule: true, default: ui.Badge },
    "@/components/ui/Card": { __esModule: true, Card: ui.Card, default: ui.Card },
    "@/components/ui/Modal": { __esModule: true, default: ui.Modal },
    "@/components/ui/StatusBanner": { __esModule: true, default: ui.StatusBanner },
    "./patientUtils": patientUtils,
    "./PatientTimelineSubTab": { __esModule: true, default: subTabs.PatientTimelineSubTab },
    "./PatientVitalsSubTab": { __esModule: true, default: subTabs.PatientVitalsSubTab },
    "./PatientPrescriptionsSubTab": { __esModule: true, default: subTabs.PatientPrescriptionsSubTab },
    "./PatientAttachmentsSubTab": { __esModule: true, default: subTabs.PatientAttachmentsSubTab },
    "./PatientProfileSubTab": { __esModule: true, default: subTabs.PatientProfileSubTab },
  });
}

function loadDrawer(reactInstance, apiMod) {
  return compileComponent(drawerSource, {
    react: reactInstance,
    "lucide-react": lucideReact,
    "@/lib/api": apiMod,
    "@/lib/logger": { logger: fakeLogger },
    "@/components/ui/Badge": { __esModule: true, default: ui.Badge },
    "./patientUtils": patientUtils,
  });
}

const ownerDoctor = {
  id: "d-1",
  full_name: "Dr. Owner",
  onboarding_completed: true,
  auth_provider: "email",
  user_type: "doctor",
};

await testCase("AC-5.1: PatientChartView renders sticky header, all 3 allergy banner states, 5 sub-tabs, and deactivation error/success flow", async () => {
  for (const [status, allergies, expectedText, expectedToken] of [
    ["RECORDED", ["Penicillin"], "Penicillin", "bg-rose-50"],
    ["UNASSESSED", [], "Allergies Unassessed", "bg-amber-50"],
    ["NKDA", [], "NKDA", "bg-brand-50"],
  ]) {
    const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
    let deactivateAttempt = 0;
    let getPatientCount = 0;
    const mockApi = {
      ...api,
      getPatient: async () => {
        getPatientCount += 1;
        return makeBasePatient({ allergies_status: status, allergies });
      },
      getPatientTimeline: async () => ({
        items: makeBaseEncounters(),
        page: 1,
        page_size: 100,
        total: 1,
        vitals_temp_unit: "F",
      }),
      deactivatePatient: async () => {
        deactivateAttempt += 1;
        if (deactivateAttempt === 1) {
          throw new Error("Patient has active booked appointments.");
        }
        return makeBasePatient({ allergies_status: status, allergies, is_active: false });
      },
    };

    try {
      const ChartView = loadChartView(statefulReact, mockApi);
      const renderArgs = () =>
        ChartView({
          patientId: "550e8400-e29b-41d4-a716-446655440000",
          doctor: ownerDoctor,
          onBack: () => {},
        });
      let tree = await renderCycle(renderArgs);
      let html = renderToStaticMarkup(tree);
      assert.ok(html.includes("PT-0042"));
      assert.ok(html.includes("Hypertension"));
      assert.ok(html.includes(expectedText));
      assert.ok(html.includes(expectedToken));

      const tabs = findElements(tree, (el) => el.type === "button" && el.props.role === "tab");
      assert.equal(tabs.length, 5);

      if (status === "RECORDED") {
        // Switch through all 5 sub-tabs without re-fetching patient
        const beforeCalls = getPatientCount;
        for (const tabBtn of tabs.slice(1)) {
          tabBtn.props.onClick();
          tree = await renderCycle(renderArgs);
        }
        assert.equal(getPatientCount, beforeCalls);

        // Open Deactivate Modal and surface backend 400 error cleanly
        const deactBtn = findElements(
          tree,
          (el) => el.type === "button" && collectText(el).includes("Deactivate Patient")
        )[0];
        assert.ok(deactBtn);
        deactBtn.props.onClick();
        tree = await renderCycle(renderArgs);

        const confirmBtn = findElements(
          tree,
          (el) => el.type === "button" && collectText(el).includes("Confirm Deactivate")
        )[0];
        assert.ok(confirmBtn);
        await confirmBtn.props.onClick();
        tree = await renderCycle(renderArgs);
        html = renderToStaticMarkup(tree);
        assert.ok(html.includes("Patient has active booked appointments."));

        // Second attempt succeeds and marks patient Inactive
        const confirmBtn2 = findElements(
          tree,
          (el) => el.type === "button" && collectText(el).includes("Confirm Deactivate")
        )[0];
        await confirmBtn2.props.onClick();
        tree = await renderCycle(renderArgs);
        html = renderToStaticMarkup(tree);
        assert.ok(html.includes("Inactive"));
        assert.ok(html.includes("has been deactivated."));
      }
    } finally {
      cleanupEffects();
    }
  }
});

await testCase("AC-5.2a: PatientTimelineSubTab displays amendment accordion and Admin Show voided toggle", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  const voidedToggles = [];
  const { PatientTimelineSubTab } = loadSubTabs(statefulReact, api);

  try {
    const renderArgs = () =>
      PatientTimelineSubTab({
        encounters: makeBaseEncounters(),
        vitalsTempUnit: "F",
        isOwner: true,
        includeVoided: false,
        onToggleIncludeVoided: (next) => voidedToggles.push(next),
      });
    let tree = await renderCycle(renderArgs);
    let html = renderToStaticMarkup(tree);
    assert.ok(html.includes("Viral URI"));
    assert.ok(html.includes("Amended (1)"));
    assert.ok(!html.includes("Updated based on CBC"));

    const amendBtn = findElements(
      tree,
      (el) => el.type === "button" && collectText(el).includes("Amended (1)")
    )[0];
    amendBtn.props.onClick();
    tree = await renderCycle(renderArgs);
    html = renderToStaticMarkup(tree);
    assert.ok(html.includes("Updated based on CBC"));
    assert.ok(html.includes("AMENDED_DIAGNOSIS"));

    const showVoidedBtn = findElements(
      tree,
      (el) => el.type === "button" && collectText(el).includes("Show voided")
    )[0];
    assert.ok(showVoidedBtn);
    showVoidedBtn.props.onClick();
    assert.deepEqual(voidedToggles, [true]);
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-5.2b: PatientVitalsSubTab handles partial vitals, F/C toggle, BMI, abnormal highlights, and >=2 sparkline threshold", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  const { PatientVitalsSubTab } = loadSubTabs(statefulReact, api);

  try {
    // 1 data point -> no SVG sparkline rendered
    const singleEnc = makeBaseEncounters();
    let tree = await renderCycle(() =>
      PatientVitalsSubTab({ encounters: singleEnc, defaultTempUnit: "F" })
    );
    let html = renderToStaticMarkup(tree);
    assert.ok(!html.includes("<svg"));
    assert.ok(html.includes("102.6 °F"));
    assert.ok(html.includes("BMI 22.9"));
    assert.ok(html.includes("text-rose-700 bg-rose-50"));

    // Toggle °C
    const cBtn = findElements(
      tree,
      (el) => el.type === "button" && collectText(el).trim() === "°C"
    )[0];
    cBtn.props.onClick();
    tree = await renderCycle(() =>
      PatientVitalsSubTab({ encounters: singleEnc, defaultTempUnit: "F" })
    );
    html = renderToStaticMarkup(tree);
    assert.ok(html.includes("39.2 °C"));

    // 2 data points -> sparklines render (with partial second row)
    const twoEncs = [
      ...singleEnc,
      {
        ...singleEnc[0],
        id: "enc-2",
        visit_date: "2026-12-10",
        vitals: {
          ...singleEnc[0].vitals,
          id: "vit-2",
          bp_systolic: 128,
          bp_diastolic: 82,
          temperature_c: 37.0,
          weight_kg: 69,
          spo2_pct: null,
        },
      },
    ];
    tree = await renderCycle(() =>
      PatientVitalsSubTab({ encounters: twoEncs, defaultTempUnit: "F" })
    );
    html = renderToStaticMarkup(tree);
    assert.ok(html.includes("<svg"));
    assert.ok(html.includes("BP Systolic trend sparkline"));
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-5.2c: PatientPrescriptionsSubTab & PatientAttachmentsSubTab render medicines and wire onPreviewAttachment", async () => {
  const { PatientPrescriptionsSubTab, PatientAttachmentsSubTab } = loadSubTabs(React, api);
  const encounters = makeBaseEncounters();

  const rxHtml = renderToStaticMarkup(PatientPrescriptionsSubTab({ encounters }));
  assert.ok(rxHtml.includes("MBBS, MD"));
  assert.ok(rxHtml.includes("KMC-4421"));
  assert.ok(rxHtml.includes("Take after meals"));
  assert.ok(rxHtml.indexOf("Paracetamol 650mg") < rxHtml.indexOf("Cetirizine 10mg"));

  const previewed = [];
  const attTree = PatientAttachmentsSubTab({
    encounters,
    onPreviewAttachment: (att) => previewed.push(att.id),
  });
  const attHtml = renderToStaticMarkup(attTree);
  assert.ok(attHtml.includes("CBC Blood Report"));
  assert.ok(attHtml.includes("200 KB"));
  const previewBtn = findElements(
    attTree,
    (el) => el.type === "button" && collectText(el).includes("Preview")
  )[0];
  assert.ok(previewBtn);
  previewBtn.props.onClick();
  assert.deepEqual(previewed, ["att-1"]);
});

await testCase("AC-5.2d: PatientProfileSubTab clears allergies when switched to NKDA/UNASSESSED before PATCH", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  const patchCalls = [];
  const updatedList = [];
  const mockApi = {
    ...api,
    updatePatient: async (id, payload) => {
      patchCalls.push({ id, payload });
      return makeBasePatient({
        allergies_status: payload.allergies_status,
        allergies: payload.allergies || [],
      });
    },
  };
  const { PatientProfileSubTab } = loadSubTabs(statefulReact, mockApi);
  const initialPatient = makeBasePatient({
    allergies_status: "RECORDED",
    allergies: ["Penicillin"],
  });

  try {
    const renderArgs = () =>
      PatientProfileSubTab({
        patient: initialPatient,
        onPatientUpdated: (u) => updatedList.push(u),
      });
    let tree = await renderCycle(renderArgs);
    const select = findElements(
      tree,
      (el) => el.type === "select" && el.props.id === "chart-allergy-status"
    )[0];
    assert.ok(select);
    select.props.onChange({ target: { value: "NKDA" } });
    tree = await renderCycle(renderArgs);

    const form = findElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: () => {} });
    tree = await renderCycle(renderArgs);

    assert.equal(patchCalls.length, 1);
    assert.equal(patchCalls[0].payload.allergies_status, "NKDA");
    assert.deepEqual(patchCalls[0].payload.allergies, []);
    assert.equal(updatedList.length, 1);
    assert.ok(renderToStaticMarkup(tree).includes("Patient profile saved."));
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-5.2e: PatientProfileSubTab skips demographic/allergy validation when can_edit_demographics is false (Staff Doctor)", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  const patchCalls = [];
  const updatedList = [];
  const mockApi = {
    ...api,
    updatePatient: async (id, payload) => {
      patchCalls.push({ id, payload });
      return makeBasePatient({
        can_edit_demographics: false,
        can_edit_clinical_background: true,
        chronic_conditions: payload.chronic_conditions || [],
        medical_history_notes: payload.medical_history_notes || null,
      });
    },
  };
  const { PatientProfileSubTab } = loadSubTabs(statefulReact, mockApi);
  // Intentionally invalid/empty demographics + RECORDED with empty allergies — must not block clinical-only edit
  const staffDocPatient = makeBasePatient({
    full_name: "",
    phone: "123",
    allergies_status: "RECORDED",
    allergies: [],
    chronic_conditions: ["Hypertension"],
    medical_history_notes: "Initial note",
    can_edit_demographics: false,
    can_edit_clinical_background: true,
  });

  try {
    const renderArgs = () =>
      PatientProfileSubTab({
        patient: staffDocPatient,
        onPatientUpdated: (u) => updatedList.push(u),
      });
    let tree = await renderCycle(renderArgs);
    const form = findElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: () => {} });
    tree = await renderCycle(renderArgs);

    assert.equal(patchCalls.length, 1);
    assert.deepEqual(patchCalls[0].payload, {
      chronic_conditions: ["Hypertension"],
      medical_history_notes: "Initial note",
    });
    assert.equal(updatedList.length, 1);
    assert.ok(renderToStaticMarkup(tree).includes("Patient profile saved."));
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-5.1b: PatientChartView clears prior patient on switch, surfaces timeline error/retry, and aborts superseded requests", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  let currentPatientId = "patient-1";
  let failTimeline = false;
  let holdSecondPatient = false;
  const patientSignals = [];
  const timelineSignals = [];
  const mockApi = {
    ...api,
    getPatient: (id, opts) => {
      if (opts?.signal) patientSignals.push({ id, signal: opts.signal });
      if (id === "patient-1") {
        return Promise.resolve(makeBasePatient({ id: "patient-1", patient_code: "PT-0001", full_name: "First Patient" }));
      }
      if (id === "patient-fail") {
        return Promise.reject(new Error("New patient not found"));
      }
      if (holdSecondPatient) {
        return new Promise(() => {});
      }
      return Promise.resolve(makeBasePatient({ id, patient_code: "PT-0002", full_name: "Second Patient" }));
    },
    getPatientTimeline: (id, _params, opts) => {
      if (opts?.signal) timelineSignals.push({ id, signal: opts.signal });
      if (failTimeline) {
        return Promise.reject(new Error("Timeline service unavailable"));
      }
      return Promise.resolve({
        items: makeBaseEncounters(),
        page: 1,
        page_size: 100,
        total: 1,
        vitals_temp_unit: "F",
      });
    },
  };

  try {
    const ChartView = loadChartView(statefulReact, mockApi);
    const renderArgs = () =>
      ChartView({
        patientId: currentPatientId,
        doctor: ownerDoctor,
        onBack: () => {},
      });

    let tree = await renderCycle(renderArgs);
    let html = renderToStaticMarkup(tree);
    assert.ok(html.includes("First Patient"));

    // Switching to failing patient must clear First Patient and show error alert
    currentPatientId = "patient-fail";
    tree = await renderCycle(renderArgs);
    html = renderToStaticMarkup(tree);
    assert.equal(html.includes("First Patient"), false, "Prior patient must not remain visible after switch failure");
    assert.ok(html.includes("New patient not found"));

    // Switching to valid patient with failing timeline must surface timeline error + working Retry
    currentPatientId = "patient-2";
    failTimeline = true;
    tree = await renderCycle(renderArgs);
    html = renderToStaticMarkup(tree);
    assert.ok(html.includes("Second Patient"));
    assert.ok(html.includes("Timeline service unavailable"));

    failTimeline = false;
    const retryBtn = findElements(
      tree,
      (el) => el.type === "button" && collectText(el).includes("Retry")
    )[0];
    assert.ok(retryBtn);
    await retryBtn.props.onClick();
    tree = await renderCycle(renderArgs);
    html = renderToStaticMarkup(tree);
    assert.equal(html.includes("Timeline service unavailable"), false);
    assert.ok(html.includes("Viral URI"));

    // Superseded in-flight requests and unmount abort signals
    holdSecondPatient = true;
    currentPatientId = "patient-3";
    await renderCycle(renderArgs);
    const p3Signal = patientSignals[patientSignals.length - 1].signal;
    assert.equal(p3Signal.aborted, false);
    currentPatientId = "patient-4";
    await renderCycle(renderArgs);
    assert.equal(p3Signal.aborted, true, "Switching patientId must abort in-flight getPatient request");
    const p4Signal = patientSignals[patientSignals.length - 1].signal;
    cleanupEffects();
    assert.equal(p4Signal.aborted, true, "Unmounting PatientChartView must abort active getPatient request");
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-5.3: PatientPastVisitsDrawer supports sidebar/drawer modes, guards stale patientId races, and is strictly read-only", async () => {
  let resolveOldPatient;
  let resolveOldTimeline;
  const drawerSignals = [];
  const mockApi = {
    ...api,
    getPatient: (id, opts) => {
      if (opts?.signal) drawerSignals.push({ id, signal: opts.signal });
      if (id === "patient-old") {
        return new Promise((resolve) => {
          resolveOldPatient = resolve;
        });
      }
      return Promise.resolve(makeBasePatient({ id, full_name: "New Current Patient", patient_code: "PT-0099" }));
    },
    getPatientTimeline: (id, _params, opts) => {
      if (opts?.signal) drawerSignals.push({ id, signal: opts.signal });
      if (id === "patient-old") {
        return new Promise((resolve) => {
          resolveOldTimeline = resolve;
        });
      }
      return Promise.resolve({
        items: makeBaseEncounters(),
        page: 1,
        page_size: 50,
        total: 1,
        vitals_temp_unit: "F",
      });
    },
  };

  // Closed drawer makes zero calls and returns null
  const { statefulReact: r0, renderCycle: rc0, cleanupEffects: c0 } = createStatefulReactHarness();
  try {
    const Drawer0 = loadDrawer(r0, mockApi);
    const closedTree = await rc0(() =>
      Drawer0({ patientId: "patient-new", isOpen: false, mode: "drawer" })
    );
    assert.equal(closedTree, null);
  } finally {
    c0();
  }

  // Stale patientId race + sidebar/drawer modes + zero mutation controls
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  let activeId = "patient-old";
  let activeMode = "drawer";
  const clickedAttachments = [];

  try {
    const Drawer = loadDrawer(statefulReact, mockApi);
    const renderArgs = () =>
      Drawer({
        patientId: activeId,
        isOpen: true,
        mode: activeMode,
        onClose: () => {},
        onSelectAttachment: (att) => clickedAttachments.push(att.id),
      });

    // Kick off slow old request
    await renderCycle(renderArgs);
    const oldSignals = drawerSignals.filter((s) => s.id === "patient-old").map((s) => s.signal);
    assert.ok(oldSignals.length >= 2);
    assert.equal(oldSignals.some((s) => s.aborted), false);
    // Switch to new patientId before old resolves — must abort old AbortController
    activeId = "patient-new";
    let tree = await renderCycle(renderArgs);
    assert.ok(oldSignals.every((s) => s.aborted === true), "Switching patientId must abort superseded drawer requests");

    // Resolve stale old request late
    resolveOldPatient(makeBasePatient({ id: "patient-old", full_name: "Old Stale Patient" }));
    resolveOldTimeline({ items: [], page: 1, page_size: 50, total: 0, vitals_temp_unit: "F" });
    await Promise.resolve();
    await Promise.resolve();

    tree = await renderCycle(renderArgs);
    let html = renderToStaticMarkup(tree);
    assert.ok(html.includes("New Current Patient"));
    assert.ok(!html.includes("Old Stale Patient"));
    assert.ok(html.includes('role="dialog"'));
    assert.ok(html.includes("Penicillin"));
    assert.ok(html.includes("Appendectomy in 2018."));

    // Zero mutation controls
    const buttonsText = findElements(tree, (el) => el.type === "button").map((b) =>
      collectText(b).toLowerCase()
    );
    for (const forbidden of ["deactivate", "save profile", "show voided", "amend", "void"]) {
      assert.ok(!buttonsText.some((txt) => txt.includes(forbidden)), `Unexpected mutation button: ${forbidden}`);
    }

    // Attachment callback works
    const attBtn = findElements(
      tree,
      (el) => el.type === "button" && collectText(el).includes("CBC Blood Report")
    )[0];
    assert.ok(attBtn);
    attBtn.props.onClick();
    assert.deepEqual(clickedAttachments, ["att-1"]);

    // Sidebar mode renders <aside>
    activeMode = "sidebar";
    tree = await renderCycle(renderArgs);
    html = renderToStaticMarkup(tree);
    assert.ok(html.includes("<aside"));
    assert.ok(html.includes('data-mode="sidebar"'));
  } finally {
    cleanupEffects();
  }
});

await testCase("Phase 5 files meet <= 350 lines modularity target", () => {
  const phase5Files = [
    "components/dashboard/patients/PatientChartView.tsx",
    "components/dashboard/patients/PatientTimelineSubTab.tsx",
    "components/dashboard/patients/PatientVitalsSubTab.tsx",
    "components/dashboard/patients/PatientPrescriptionsSubTab.tsx",
    "components/dashboard/patients/PatientAttachmentsSubTab.tsx",
    "components/dashboard/patients/PatientProfileSubTab.tsx",
    "components/dashboard/patients/PatientPastVisitsDrawer.tsx",
  ];
  for (const rel of phase5Files) {
    const lines = fs.readFileSync(path.join(root, rel), "utf8").split("\n").length;
    assert.ok(lines <= 350, `${rel} has ${lines} lines (expected <= 350)`);
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
