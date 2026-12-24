#!/usr/bin/env node

/**
 * Phase 5 Verification Suite:
 * - AC-5.1: AllergySafetyBanner (RECORDED/NKDA/UNASSESSED), VitalsSection (°F/°C, BMI, abnormal cues, read-only)
 * - AC-5.2: VisitWorkspace role-gated DOM (OWNER, STAFF_DOCTOR LOCKED, TRIAGE, LAB_TECH) & typed cross-track slots
 * - AC-5.3: Autosave resilience ("Save failed — Retry"), 409 conflict recovery, beforeunload guard,
 *           flush-before-lock (Patch P5), and window focus refresh preserving dirty clinical notes
 * - Palette & Brand SSOT guard across all Phase 5 EMR components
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

class FakeApiError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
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

const badgeMod = loadTsModule("components/ui/Badge.tsx", {
  "@/lib/utils": { cn: (...args) => args.filter(Boolean).join(" ") },
});
const cardMod = loadTsModule("components/ui/Card.tsx", {
  "@/lib/utils": { cn: (...args) => args.filter(Boolean).join(" ") },
});
const statusBannerMod = loadTsModule("components/ui/StatusBanner.tsx");
const modalMod = {
  __esModule: true,
  default: ({ isOpen, title, children }) =>
    isOpen
      ? React.createElement(
          "div",
          { role: "dialog", "data-modal-title": String(title || "") },
          title ? React.createElement("h3", null, title) : null,
          children
        )
      : null,
};

const vitalsUtilsMod = loadTsModule("lib/emrVitalsUtils.ts");

function makeBaseEncounter(overrides = {}) {
  return {
    id: "enc-100",
    tenant_id: "ten-1",
    doctor_id: "doc-1",
    patient_id: "pat-1",
    appointment_id: "appt-1",
    attending_staff_id: null,
    attending_doctor_name: "Dr. Meera Nair",
    visit_type: "APPOINTMENT",
    visit_date: "2026-12-24",
    status: "DRAFT",
    version: 1,
    clinic_today: "2026-12-24",
    vitals_temp_unit: "F",
    chief_complaint: "Fever since 2 days",
    clinical_findings: "Throat mild congestion",
    diagnosis: "Viral URI",
    advice: "Rest and hydration",
    follow_up_date: "2026-12-28",
    locked_at: null,
    locked_by_id: null,
    last_amended_at: null,
    last_amended_by_id: null,
    amendment_reason: null,
    voided_at: null,
    voided_by_id: null,
    void_reason: null,
    created_at: "2026-12-24T10:00:00Z",
    updated_at: "2026-12-24T10:00:00Z",
    patient: {
      id: "pat-1",
      patient_code: "PT-0042",
      full_name: "Asha Verma",
      phone: "9876543210",
      gender: "Female",
      date_of_birth: "1994-03-10",
      age_years: 32,
      blood_group: "O+",
      allergies_status: "RECORDED",
      allergies: ["Penicillin", "Sulfa"],
      chronic_conditions: ["Asthma"],
      medical_history_notes: "Prior mild asthma",
    },
    vitals: {
      id: "vit-1",
      encounter_id: "enc-100",
      patient_id: "pat-1",
      bp_systolic: 120,
      bp_diastolic: 80,
      pulse_bpm: 74,
      temperature_c: 37.0,
      temperature_f: 98.6,
      spo2_pct: 98,
      weight_kg: 70,
      height_cm: 175,
      bmi: 22.86,
      respiratory_rate: 16,
      abnormal_flags: {
        fever: false,
        bp_high: false,
        bp_low: false,
        low_spo2: false,
        pulse_abnormal: false,
        has_any: false,
      },
      recorded_by_id: "doc-1",
      recorded_by_role: "OWNER",
      recorded_at: "2026-12-24T10:01:00Z",
      updated_at: "2026-12-24T10:01:00Z",
    },
    vitals_seed_hint: null,
    prescription: {
      id: "rx-1",
      encounter_id: "enc-100",
      patient_id: "pat-1",
      prescribed_by_id: "doc-1",
      prescribed_by_name: "Dr. Meera Nair",
      prescribed_by_qualification: "MBBS, MD",
      prescribed_by_registration_no: "KMC-12345",
      general_instructions: null,
      items: [],
      created_at: "2026-12-24T10:02:00Z",
      updated_at: "2026-12-24T10:02:00Z",
    },
    attachments: [],
    amendments: [],
    can_print_rx: false,
    actor_permissions: {
      role: "OWNER",
      can_edit_vitals: true,
      can_edit_clinical: true,
      can_upload_attachments: true,
      can_lock: true,
      can_amend: false,
      can_void: true,
      can_print_rx: false,
      can_view_past_visits: true,
    },
    ...overrides,
  };
}

function createPermissions(role, status = "DRAFT") {
  const isDraft = status === "DRAFT";
  const isLockedOrAmended = status === "LOCKED" || status === "AMENDED";
  if (role === "OWNER") {
    return {
      role: "OWNER",
      can_edit_vitals: isDraft,
      can_edit_clinical: isDraft,
      can_upload_attachments: status !== "VOIDED",
      can_lock: isDraft,
      can_amend: isLockedOrAmended,
      can_void: status !== "VOIDED",
      can_print_rx: isLockedOrAmended,
      can_view_past_visits: true,
    };
  }
  if (role === "STAFF_DOCTOR") {
    return {
      role: "STAFF_DOCTOR",
      can_edit_vitals: isDraft,
      can_edit_clinical: isDraft,
      can_upload_attachments: isDraft,
      can_lock: isDraft,
      can_amend: false,
      can_void: false,
      can_print_rx: isLockedOrAmended,
      can_view_past_visits: true,
    };
  }
  if (role === "TRIAGE") {
    return {
      role: "TRIAGE",
      can_edit_vitals: isDraft,
      can_edit_clinical: false,
      can_upload_attachments: isDraft,
      can_lock: false,
      can_amend: false,
      can_void: false,
      can_print_rx: isLockedOrAmended,
      can_view_past_visits: false,
    };
  }
  return {
    role: "LAB_TECH",
    can_edit_vitals: false,
    can_edit_clinical: false,
    can_upload_attachments: isDraft,
    can_lock: false,
    can_amend: false,
    can_void: false,
    can_print_rx: false,
    can_view_past_visits: false,
  };
}

function findElements(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props && node.props.children) {
    findElements(node.props.children, predicate, acc);
  }
  return acc;
}

function textContent(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (typeof node === "object" && node.props) return textContent(node.props.children);
  return "";
}

/**
 * Lightweight deterministic React hook + window event harness for VisitWorkspace.
 */
function createVisitWorkspaceHarness(apiMocks) {
  const hookSlots = [];
  const stateSetters = [];
  let cursor = 0;
  const pendingEffects = [];
  const effectRecords = [];
  const listeners = new Map();
  const timers = new Map();
  let nextTimerId = 1;

  const prevWindow = globalThis.window;
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const prevAbortController = globalThis.AbortController;

  let confirmResult = true;
  const fakeWindow = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, eventObj = {}) {
      for (const fn of listeners.get(type) || []) {
        fn(eventObj);
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size || 0;
    },
    confirm() {
      return confirmResult;
    },
  };

  function installGlobals() {
    globalThis.window = fakeWindow;
    globalThis.setTimeout = (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    };
    globalThis.clearTimeout = (id) => {
      timers.delete(id);
    };
    if (!globalThis.AbortController) {
      globalThis.AbortController = class {
        constructor() {
          this.signal = { aborted: false };
        }
        abort() {
          this.signal.aborted = true;
        }
      };
    }
  }

  function restoreGlobals() {
    globalThis.window = prevWindow;
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    globalThis.AbortController = prevAbortController;
  }

  function depsChanged(prevDeps, nextDeps) {
    if (!prevDeps || !nextDeps) return true;
    if (prevDeps.length !== nextDeps.length) return true;
    for (let i = 0; i < nextDeps.length; i++) {
      if (!Object.is(prevDeps[i], nextDeps[i])) return true;
    }
    return false;
  }

  const hookReact = {
    ...React,
    useState(initial) {
      const idx = cursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof initial === "function" ? initial() : initial;
      }
      if (!stateSetters[idx]) {
        stateSetters[idx] = (updater) => {
          hookSlots[idx] =
            typeof updater === "function" ? updater(hookSlots[idx]) : updater;
        };
      }
      return [hookSlots[idx], stateSetters[idx]];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in hookSlots)) {
        hookSlots[idx] = { current: initial };
      }
      return hookSlots[idx];
    },
    useCallback(fn, deps) {
      const idx = cursor++;
      const prev = hookSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        hookSlots[idx] = { fn, deps };
      }
      return hookSlots[idx].fn;
    },
    useMemo(fn, deps) {
      const idx = cursor++;
      const prev = hookSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        hookSlots[idx] = { val: fn(), deps };
      }
      return hookSlots[idx].val;
    },
    useEffect(fn, deps) {
      const idx = cursor++;
      const prev = effectRecords[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, fn, deps });
      }
    },
  };

  const sharedUi = {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/StatusBanner": statusBannerMod,
    "@/components/ui/Modal": modalMod,
    "@/lib/api": { ApiError: FakeApiError },
    "@/lib/emrEncountersApi": {
      upsertEncounterPrescription: async (_id, payload) => ({
        id: "rx-mock",
        encounter_id: "enc-100",
        patient_id: "pat-1",
        prescribed_by_id: null,
        prescribed_by_name: "Dr. Meera Nair",
        prescribed_by_qualification: null,
        prescribed_by_registration_no: null,
        general_instructions: payload.general_instructions || null,
        items: (payload.items || []).map((item, idx) => ({ ...item, id: `rx-item-${idx}`, sort_order: idx })),
        created_at: "2026-12-24T10:00:00Z",
        updated_at: "2026-12-24T10:01:00Z",
      }),
      getLastPatientPrescription: async () => ({
        has_previous: false,
        source_encounter_id: null,
        visit_date: null,
        general_instructions: null,
        items: [],
      }),
      autocompleteMedicines: async (q) => ({ q, items: [], total: 0 }),
      ...apiMocks,
    },
    "@/lib/emrVitalsUtils": vitalsUtilsMod,
    "@/lib/logger": { logger: createFakeLogger() },
  };

  const allergyMod = loadTsModule("components/dashboard/emr/AllergySafetyBanner.tsx", sharedUi);
  const vitalsMod = loadTsModule("components/dashboard/emr/VitalsSection.tsx", sharedUi);
  const notesMod = loadTsModule("components/dashboard/emr/ClinicalNotesSection.tsx", sharedUi);
  const amendMod = loadTsModule("components/dashboard/emr/AmendVoidModals.tsx", sharedUi);
  const chromeMod = loadTsModule("components/dashboard/emr/VisitWorkspaceChrome.tsx", sharedUi);
  const rxRowMod = loadTsModule("components/dashboard/emr/PrescriptionRowCard.tsx", sharedUi);

  function loadWithHookReact(rel, extra) {
    const src = readRel(rel);
    const mod = { exports: {} };
    const sandboxRequire = (id) => {
      if (id === "react") return hookReact;
      if (id === "lucide-react") return lucideReact;
      if (id in extra) return extra[id];
      if (id in sharedUi) return sharedUi[id];
      return nodeRequire(id);
    };
    new Function("exports", "require", "module", transpileCjs(src))(
      mod.exports,
      sandboxRequire,
      mod
    );
    return mod.exports;
  }

  const autosaveHookMod = loadWithHookReact(
    "components/dashboard/emr/useEncounterNotesAutosave.ts",
    {}
  );
  const prescriptionMod = loadTsModule("components/dashboard/emr/PrescriptionBuilder.tsx", {
    ...sharedUi,
    "./PrescriptionRowCard": rxRowMod,
    "./useEncounterNotesAutosave": autosaveHookMod,
  });
  const workspaceMod = loadWithHookReact(
    "components/dashboard/emr/VisitWorkspace.tsx",
    {
      "./AllergySafetyBanner": allergyMod,
      "./VitalsSection": vitalsMod,
      "./ClinicalNotesSection": notesMod,
      "./AmendVoidModals": amendMod,
      "./VisitWorkspaceChrome": chromeMod,
      "./PrescriptionBuilder": prescriptionMod,
      "./useEncounterNotesAutosave": autosaveHookMod,
    }
  );

  const VisitWorkspace = workspaceMod.default;
  let lastTree = null;
  let lastEffectPasses = 0;

  async function render(props) {
    installGlobals();
    try {
      lastEffectPasses = 0;
      cursor = 0;
      lastTree = VisitWorkspace(props);
      while (pendingEffects.length > 0) {
        if (++lastEffectPasses > 50) {
          throw new Error("Exceeded max effect passes (50) in VisitWorkspace harness");
        }
        const batch = pendingEffects.splice(0, pendingEffects.length);
        for (const eff of batch) {
          if (effectRecords[eff.idx]?.cleanup) {
            effectRecords[eff.idx].cleanup();
          }
          const cleanup = eff.fn();
          effectRecords[eff.idx] = {
            cleanup: typeof cleanup === "function" ? cleanup : undefined,
            deps: eff.deps,
          };
        }
        await Promise.resolve();
        await Promise.resolve();
        cursor = 0;
        lastTree = VisitWorkspace(props);
      }
      return lastTree;
    } finally {
      restoreGlobals();
    }
  }

  async function flushMicrotasksAndRender(props) {
    installGlobals();
    try {
      for (let i = 0; i < 6; i++) {
        await Promise.resolve();
      }
      return await render(props);
    } finally {
      restoreGlobals();
    }
  }

  async function runPendingTimersAndRender(props) {
    installGlobals();
    try {
      const entries = Array.from(timers.entries());
      timers.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
      return await flushMicrotasksAndRender(props);
    } finally {
      restoreGlobals();
    }
  }

  function unmount() {
    installGlobals();
    try {
      for (const rec of effectRecords) {
        if (rec?.cleanup) rec.cleanup();
      }
    } finally {
      restoreGlobals();
    }
  }

  return {
    render,
    flushMicrotasksAndRender,
    runPendingTimersAndRender,
    fakeWindow,
    setConfirmResult: (v) => {
      confirmResult = v;
    },
    unmount,
    toHtml: () => renderToStaticMarkup(lastTree),
    getTree: () => lastTree,
    getLastEffectPasses: () => lastEffectPasses,
    modules: { allergyMod, vitalsMod, notesMod, amendMod, chromeMod },
  };
}

console.log("============================================================");
console.log("🧪 SUITE: Phase 5 — VisitWorkspace, Vitals, Notes & Slots");
console.log("============================================================");

// 1. AC-5.1: AllergySafetyBanner states
await testCase("AC-5.1: AllergySafetyBanner renders distinct RECORDED, NKDA, and UNASSESSED states", () => {
  const allergyMod = loadTsModule("components/dashboard/emr/AllergySafetyBanner.tsx", {
    "@/components/ui/Badge": badgeMod,
  });
  const AllergySafetyBanner = allergyMod.default;
  const basePatient = makeBaseEncounter().patient;

  const recordedHtml = renderToStaticMarkup(
    React.createElement(AllergySafetyBanner, {
      patient: { ...basePatient, allergies_status: "RECORDED", allergies: ["Penicillin", "Sulfa"] },
      encounterStatus: "DRAFT",
      visitType: "APPOINTMENT",
      visitDate: "2026-12-24",
    })
  );
  assert.ok(recordedHtml.includes('data-allergy-state="RECORDED"'));
  assert.ok(recordedHtml.includes("rose-"));
  assert.ok(recordedHtml.includes("Penicillin"));
  assert.ok(recordedHtml.includes("Sulfa"));

  const nkdaHtml = renderToStaticMarkup(
    React.createElement(AllergySafetyBanner, {
      patient: { ...basePatient, allergies_status: "NKDA", allergies: [] },
      encounterStatus: "DRAFT",
      visitType: "APPOINTMENT",
      visitDate: "2026-12-24",
    })
  );
  assert.ok(nkdaHtml.includes('data-allergy-state="NKDA"'));
  assert.ok(nkdaHtml.includes("No Known Drug Allergies (NKDA)"));

  const unassessedHtml = renderToStaticMarkup(
    React.createElement(AllergySafetyBanner, {
      patient: { ...basePatient, allergies_status: "UNASSESSED", allergies: [] },
      encounterStatus: "DRAFT",
      visitType: "WALK_IN",
      visitDate: "2026-12-24",
    })
  );
  assert.ok(unassessedHtml.includes('data-allergy-state="UNASSESSED"'));
  assert.ok(unassessedHtml.includes("amber-"));
  assert.ok(unassessedHtml.includes("Allergies Not Assessed"));
});

// 2. AC-5.1: VitalsSection BMI, abnormal cues, temp unit, read-only disabling
await testCase("AC-5.1: VitalsSection computes live BMI, abnormal badges, °F/°C toggle, and read-only disabling", () => {
  const vitalsMod = loadTsModule("components/dashboard/emr/VitalsSection.tsx", {
    "@/components/ui/Card": cardMod,
    "@/components/ui/Badge": badgeMod,
    "@/lib/emrVitalsUtils": vitalsUtilsMod,
  });
  const VitalsSection = vitalsMod.default;

  const editableHtml = renderToStaticMarkup(
    React.createElement(VitalsSection, {
      vitals: {
        ...makeBaseEncounter().vitals,
        bp_systolic: 150,
        bp_diastolic: 95,
        pulse_bpm: 118,
        temperature_c: 38.5,
        temperature_f: 101.3,
        spo2_pct: 92,
        weight_kg: 70,
        height_cm: 175,
      },
      defaultTempUnit: "F",
      canEditVitals: true,
      onSaveVitals: async () => {},
      onRefreshVitalsAndFiles: () => {},
    })
  );
  assert.ok(editableHtml.includes("BMI 22.86"), "Expected live BMI badge");
  assert.ok(editableHtml.includes("Fever"), "Expected Fever badge");
  assert.ok(editableHtml.includes("High BP"), "Expected High BP badge");
  assert.ok(editableHtml.includes("Low SpO2"), "Expected Low SpO2 badge");
  assert.ok(editableHtml.includes("Pulse Abnormal"), "Expected Pulse Abnormal badge");
  assert.ok(editableHtml.includes("Save Vitals"));
  assert.ok(editableHtml.includes("Refresh Vitals &amp; Files"));

  const readOnlyHtml = renderToStaticMarkup(
    React.createElement(VitalsSection, {
      vitals: makeBaseEncounter().vitals,
      defaultTempUnit: "C",
      canEditVitals: false,
      onSaveVitals: async () => {},
    })
  );
  assert.ok(!readOnlyHtml.includes("Save Vitals"), "Read-only vitals must hide Save button");
  assert.ok(readOnlyHtml.includes("disabled"), "Inputs must be disabled when !canEditVitals");
});

// 3. AC-5.2: Role-gated DOM across OWNER, STAFF_DOCTOR (LOCKED), TRIAGE, LAB_TECH & mount slots
await testCase("AC-5.2: VisitWorkspace enforces 4-role DOM gating and passes typed props to cross-track slots", async () => {
  const slotCalls = { past: null, attach: null, print: null };

  const makeProps = (encId) => ({
    encounterId: encId,
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
    renderPastVisitsSlot: (ctx) => {
      slotCalls.past = ctx;
      return React.createElement("div", { "data-slot": "past-visits" }, "CustomPastVisits");
    },
    renderAttachmentsSlot: (ctx) => {
      slotCalls.attach = ctx;
      return React.createElement("div", { "data-slot": "attachments" }, "CustomAttachments");
    },
    renderPrintControlsSlot: (ctx) => {
      slotCalls.print = ctx;
      return React.createElement("div", { "data-slot": "print-controls" }, "CustomPrint");
    },
  });

  // Case A: TRIAGE on DRAFT — sees Vitals + Attachments + Print slot, NEVER ClinicalNotes or Prescription
  let currentEnc = makeBaseEncounter({
    actor_permissions: createPermissions("TRIAGE", "DRAFT"),
    chief_complaint: null,
    diagnosis: null,
    prescription: null,
    can_print_rx: true,
  });
  const triageHarness = createVisitWorkspaceHarness({
    getEncounter: async () => currentEnc,
  });
  await triageHarness.render(makeProps("enc-100"));
  await triageHarness.flushMicrotasksAndRender(makeProps("enc-100"));
  const triageHtml = triageHarness.toHtml();
  assert.ok(triageHtml.includes("Vitals &amp; Measurements"), "TRIAGE should see Vitals");
  assert.ok(!triageHtml.includes("Clinical Notes"), "TRIAGE must NOT mount ClinicalNotesSection");
  assert.ok(!triageHtml.includes("Prescription (eRx)"), "TRIAGE must NOT mount PrescriptionSection");
  assert.ok(triageHtml.includes("CustomAttachments"));
  assert.ok(triageHtml.includes("CustomPrint"));
  assert.equal(slotCalls.attach.canUploadAttachments, true);
  assert.equal(slotCalls.print.canPrintRx, true);
  triageHarness.unmount();

  // Case B: LAB_TECH on DRAFT — ONLY header + Attachments slot (NEVER Vitals, ClinicalNotes, Prescription)
  currentEnc = makeBaseEncounter({
    actor_permissions: createPermissions("LAB_TECH", "DRAFT"),
    vitals: null,
    chief_complaint: null,
    prescription: null,
  });
  const labHarness = createVisitWorkspaceHarness({
    getEncounter: async () => currentEnc,
  });
  await labHarness.render(makeProps("enc-100"));
  await labHarness.flushMicrotasksAndRender(makeProps("enc-100"));
  const labHtml = labHarness.toHtml();
  assert.ok(labHtml.includes("Asha Verma"));
  assert.ok(labHtml.includes("CustomAttachments"));
  assert.ok(!labHtml.includes("Vitals &amp; Measurements"), "LAB_TECH must NOT mount VitalsSection");
  assert.ok(!labHtml.includes("Clinical Notes"), "LAB_TECH must NOT mount ClinicalNotesSection");
  assert.ok(!labHtml.includes("Prescription (eRx)"), "LAB_TECH must NOT mount Prescription");
  labHarness.unmount();

  // Case C: STAFF_DOCTOR on LOCKED — read-only, no Lock/Amend/Void
  currentEnc = makeBaseEncounter({
    status: "LOCKED",
    actor_permissions: createPermissions("STAFF_DOCTOR", "LOCKED"),
    can_print_rx: true,
  });
  const staffHarness = createVisitWorkspaceHarness({
    getEncounter: async () => currentEnc,
  });
  await staffHarness.render(makeProps("enc-100"));
  await staffHarness.flushMicrotasksAndRender(makeProps("enc-100"));
  const staffHtml = staffHarness.toHtml();
  assert.ok(staffHtml.includes("Read-only (LOCKED)"));
  assert.ok(!staffHtml.includes("Lock Visit"));
  assert.ok(!staffHtml.includes("Amend Visit"));
  assert.ok(!staffHtml.includes("Void Visit"));
  assert.ok(staffHtml.includes("CustomPastVisits"));
  assert.deepEqual(slotCalls.past, {
    patientId: "pat-1",
    currentEncounterId: "enc-100",
    canViewPastVisits: true,
  });
  staffHarness.unmount();

  // Case D: OWNER on AMENDED — sees Amend Visit, Void Visit, and AmendmentHistoryAccordion
  currentEnc = makeBaseEncounter({
    status: "AMENDED",
    actor_permissions: createPermissions("OWNER", "AMENDED"),
    amendments: [
      {
        id: "am-1",
        action: "AMEND",
        actor_id: "doc-1",
        reason: "Corrected dosage note",
        before_snapshot: { diagnosis: "Viral URI" },
        after_snapshot: { diagnosis: "Acute Pharyngitis" },
        created_at: "2026-12-24T11:00:00Z",
      },
    ],
  });
  const ownerHarness = createVisitWorkspaceHarness({
    getEncounter: async () => currentEnc,
  });
  await ownerHarness.render(makeProps("enc-100"));
  await ownerHarness.flushMicrotasksAndRender(makeProps("enc-100"));
  const ownerHtml = ownerHarness.toHtml();
  assert.ok(ownerHtml.includes("Amend Visit"));
  assert.ok(ownerHtml.includes("Void Visit"));
  assert.ok(ownerHtml.includes("Amendment &amp; Void Audit History"));
  ownerHarness.unmount();
});

// 4. AC-5.3: Autosave failure ("Save failed — Retry"), 409 Conflict reload, beforeunload, flush-before-lock, focus refresh
await testCase("AC-5.3: Autosave retry preserves draft, 409 triggers conflict reload, beforeunload guards dirty exit, Lock flushes pending saves, focus refresh preserves dirty notes", async () => {
  const callOrder = [];
  let serverEncounter = makeBaseEncounter({ version: 1 });
  let notesBehavior = "fail_500"; // -> "succeed" -> "conflict_409"

  const harness = createVisitWorkspaceHarness({
    getEncounter: async () => {
      callOrder.push("getEncounter");
      return serverEncounter;
    },
    updateEncounterNotes: async (_id, payload) => {
      callOrder.push(`updateNotes:v${payload.version}:${payload.chief_complaint}`);
      if (notesBehavior === "fail_500") {
        throw new FakeApiError("Temporary server error", 500);
      }
      if (notesBehavior === "conflict_409") {
        throw new FakeApiError("Encounter modified elsewhere", 409);
      }
      serverEncounter = {
        ...serverEncounter,
        version: payload.version + 1,
        chief_complaint: payload.chief_complaint,
        clinical_findings: payload.clinical_findings,
        diagnosis: payload.diagnosis,
        advice: payload.advice,
        follow_up_date: payload.follow_up_date,
      };
      return serverEncounter;
    },
    lockEncounter: async () => {
      callOrder.push("lockEncounter");
      serverEncounter = {
        ...serverEncounter,
        status: "LOCKED",
        actor_permissions: createPermissions("OWNER", "LOCKED"),
      };
      return serverEncounter;
    },
  });

  const props = {
    encounterId: "enc-100",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  };

  await harness.render(props);
  await harness.flushMicrotasksAndRender(props);

  // Edit clinical note -> sets dirty + registers beforeunload
  const [notesSection] = findElements(
    harness.getTree(),
    (n) => n.type === harness.modules.notesMod.default
  );
  assert.ok(notesSection, "ClinicalNotesSection should be mounted for Owner");
  notesSection.props.onChange("chief_complaint", "High fever and cough");
  await harness.render(props);

  assert.ok(harness.fakeWindow.listenerCount("beforeunload") > 0, "beforeunload guard must be active when dirty");
  let prevented = false;
  harness.fakeWindow.dispatch("beforeunload", { preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true, "beforeunload handler must call preventDefault()");

  // Trigger debounced autosave -> fails with 500 -> shows "Save failed — Retry" without losing text
  await harness.runPendingTimersAndRender(props);
  const failedHtml = harness.toHtml();
  assert.ok(failedHtml.includes("Save failed — Retry"), "Expected Retry banner on autosave failure");
  assert.ok(failedHtml.includes("High fever and cough"), "Unsaved clinical text must be preserved");

  // Focus refresh while dirty -> merges fresh vitals & attachments WITHOUT overwriting dirty notes!
  serverEncounter = {
    ...serverEncounter,
    vitals: { ...serverEncounter.vitals, bp_systolic: 142, bp_diastolic: 92 },
    attachments: [
      {
        id: "att-9",
        category: "LAB_REPORT",
        title: "CBC Panel",
        original_filename: "cbc.pdf",
        mime_type: "application/pdf",
        file_size_bytes: 1024,
        uploaded_by_id: "lab-1",
        uploaded_by_role: "LAB_TECH",
        created_at: "2026-12-24T10:15:00Z",
        can_download: true,
        can_delete: false,
      },
    ],
  };
  harness.fakeWindow.dispatch("focus");
  await harness.flushMicrotasksAndRender(props);
  const afterFocusHtml = harness.toHtml();
  assert.ok(afterFocusHtml.includes("CBC Panel"), "Focus refresh should merge new attachments");
  assert.ok(afterFocusHtml.includes("High BP"), "Focus refresh should merge fresh vitals flags");
  assert.ok(afterFocusHtml.includes("High fever and cough"), "Focus refresh must NOT overwrite dirty clinical notes");

  // Retry succeeds -> clears error and saves note
  notesBehavior = "succeed";
  const [autosaveFooter] = findElements(
    harness.getTree(),
    (n) => n.type === harness.modules.chromeMod.VisitAutosaveFooter
  );
  assert.ok(autosaveFooter, "VisitAutosaveFooter should be rendered");
  const footerTree = harness.modules.chromeMod.VisitAutosaveFooter(autosaveFooter.props);
  const [retryBtn] = findElements(
    footerTree,
    (n) => n.type === "button" && textContent(n) === "Retry"
  );
  assert.ok(retryBtn, "Retry button should exist");
  await retryBtn.props.onClick();
  await harness.flushMicrotasksAndRender(props);
  assert.equal(harness.fakeWindow.listenerCount("beforeunload"), 0, "beforeunload guard clears after save");

  // Edit again and click Lock Visit -> must flush updateEncounterNotes BEFORE calling lockEncounter (Patch P5)
  const [notesSection2] = findElements(
    harness.getTree(),
    (n) => n.type === harness.modules.notesMod.default
  );
  notesSection2.props.onChange("chief_complaint", "Final complaint before lock");
  await harness.render(props);

  const [lockBtn] = findElements(
    harness.getTree(),
    (n) => n.type === "button" && textContent(n).includes("Lock Visit")
  );
  assert.ok(lockBtn, "Lock Visit button should exist");
  await lockBtn.props.onClick();
  await harness.flushMicrotasksAndRender(props);

  const flushIdx = callOrder.indexOf("updateNotes:v2:Final complaint before lock");
  const lockIdx = callOrder.indexOf("lockEncounter");
  assert.notEqual(flushIdx, -1, "Lock must flush pending note save");
  assert.ok(flushIdx < lockIdx, "Pending save must complete before lockEncounter");

  // Test 409 Conflict flow on a fresh DRAFT harness
  const conflictHarness = createVisitWorkspaceHarness({
    getEncounter: async () => makeBaseEncounter({ version: 1, chief_complaint: "Server v2 note" }),
    updateEncounterNotes: async () => {
      throw new FakeApiError("Version conflict", 409);
    },
  });
  await conflictHarness.render(props);
  await conflictHarness.flushMicrotasksAndRender(props);
  const [conflictNotes] = findElements(
    conflictHarness.getTree(),
    (n) => n.type === conflictHarness.modules.notesMod.default
  );
  conflictNotes.props.onChange("chief_complaint", "Stale local edit");
  await conflictHarness.render(props);
  await conflictHarness.runPendingTimersAndRender(props);
  const conflictHtml = conflictHarness.toHtml();
  assert.ok(conflictHtml.includes("Visit Updated Elsewhere"), "409 must open conflict recovery modal");
  assert.ok(conflictHtml.includes("Reload Latest Visit"), "409 modal must offer Reload Latest Visit");
  conflictHarness.unmount();
  harness.unmount();
});

// 5. AmendEncounterModal & VoidEncounterModal validation
await testCase("AmendEncounterModal and VoidEncounterModal enforce non-blank reasons and semantic styling", () => {
  const amendMod = loadTsModule("components/dashboard/emr/AmendVoidModals.tsx", {
    "@/components/ui/Modal": modalMod,
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
  });

  const amendHtml = renderToStaticMarkup(
    React.createElement(amendMod.AmendEncounterModal, {
      isOpen: true,
      encounter: makeBaseEncounter({ status: "LOCKED" }),
      onClose: () => {},
      onSubmit: async () => {},
    })
  );
  assert.ok(amendHtml.includes("Amend Locked Encounter"));
  assert.ok(amendHtml.includes("amber-"));
  assert.ok(amendHtml.includes("required"));

  const voidHtml = renderToStaticMarkup(
    React.createElement(amendMod.VoidEncounterModal, {
      isOpen: true,
      onClose: () => {},
      onSubmit: async () => {},
    })
  );
  assert.ok(voidHtml.includes("Void Encounter"));
  assert.ok(voidHtml.includes("rose-"));
  assert.ok(voidHtml.includes("required"));
});

// 6. SSOT Palette & Brand Check
await testCase("Phase 5 EMR files obey SSOT palette, zero raw hex, and zero hardcoded brand rules", () => {
  const paletteRe = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const brandRe = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

  const files = [
    "components/dashboard/emr/AllergySafetyBanner.tsx",
    "components/dashboard/emr/VitalsSection.tsx",
    "components/dashboard/emr/ClinicalNotesSection.tsx",
    "components/dashboard/emr/AmendVoidModals.tsx",
    "components/dashboard/emr/VisitWorkspaceChrome.tsx",
    "components/dashboard/emr/useEncounterNotesAutosave.ts",
    "components/dashboard/emr/VisitWorkspace.tsx",
  ];

  for (const rel of files) {
    const src = readRel(rel);
    assert.equal(src.match(paletteRe), null, `${rel} contains forbidden palette class`);
    assert.equal(src.match(hexRe), null, `${rel} contains raw hex color`);
    assert.equal(src.match(brandRe), null, `${rel} contains hardcoded brand string`);
  }
});

// 7. Regression (P5-QA-1): Stable useState setter identity & bounded effect passes
await testCase("Regression (P5-QA-1): hookReact.useState preserves setter identity so VisitWorkspace effects settle cleanly", async () => {
  const harness = createVisitWorkspaceHarness({
    getEncounter: async () => makeBaseEncounter({ version: 1 }),
  });
  const props = {
    encounterId: "enc-100",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  };

  await harness.render(props);
  assert.ok(harness.getLastEffectPasses() <= 5, `Expected bounded initial effect passes, got ${harness.getLastEffectPasses()}`);
  await harness.flushMicrotasksAndRender(props);
  assert.equal(harness.getLastEffectPasses(), 0, "Expected zero re-triggered effects after load settles");

  // Verify hookReact.useState returns identical setter function reference across renders
  const [notesBefore] = findElements(
    harness.getTree(),
    (n) => n.type === harness.modules.notesMod.default
  );
  notesBefore.props.onChange("chief_complaint", "Updated symptom");
  await harness.render(props);
  assert.ok(harness.getLastEffectPasses() <= 2, `Expected bounded effect passes on note edit, got ${harness.getLastEffectPasses()}`);
  await harness.render(props);
  assert.equal(harness.getLastEffectPasses(), 0, "Expected stable setter identity to prevent effect re-runs on re-render");
  harness.unmount();
});

// 8. Regression (P5-QA-2): flushPendingSaves re-saves keystrokes typed while autosave is in flight before Lock
await testCase("Regression (P5-QA-2): flushPendingSaves flushes keystrokes typed during in-flight autosave before Lock", async () => {
  const savedPayloads = [];
  let lockCalled = false;
  let resolveFirstSave;
  let saveCallCount = 0;

  const harness = createVisitWorkspaceHarness({
    getEncounter: async () => makeBaseEncounter({ version: 1, chief_complaint: "" }),
    updateEncounterNotes: async (_id, payload) => {
      saveCallCount += 1;
      savedPayloads.push(payload);
      if (saveCallCount === 1) {
        return await new Promise((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      return makeBaseEncounter({
        version: payload.version + 1,
        chief_complaint: payload.chief_complaint,
      });
    },
    lockEncounter: async () => {
      lockCalled = true;
      return makeBaseEncounter({ status: "LOCKED", version: 3 });
    },
  });

  const props = {
    encounterId: "enc-100",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  };

  await harness.render(props);

  // Type first draft and trigger autosave timer (now in-flight)
  let [notesEl] = findElements(harness.getTree(), (n) => n.type === harness.modules.notesMod.default);
  notesEl.props.onChange("chief_complaint", "First note");
  await harness.render(props);

  // Fire autosave timer without awaiting completion of first save
  const firstTimerPromise = harness.runPendingTimersAndRender(props);
  await Promise.resolve();
  assert.equal(savedPayloads.length, 1);
  assert.equal(savedPayloads[0].chief_complaint, "First note");

  // While first save is in flight, type newer text and click Lock Visit
  [notesEl] = findElements(harness.getTree(), (n) => n.type === harness.modules.notesMod.default);
  notesEl.props.onChange("chief_complaint", "First note + newer edit");
  await harness.render(props);

  const lockBtn = findElements(harness.getTree(), (n) => n.type === "button" && textContent(n).includes("Lock Visit"))[0];
  assert.ok(lockBtn);
  const lockPromise = lockBtn.props.onClick();

  // Resolve first in-flight save -> flushPendingSaves must immediately save newer edit BEFORE lockEncounter
  resolveFirstSave(makeBaseEncounter({ version: 2, chief_complaint: "First note" }));
  await firstTimerPromise;
  await lockPromise;
  await harness.flushMicrotasksAndRender(props);

  assert.equal(savedPayloads.length, 2, "Expected second save for keystrokes typed during in-flight save");
  assert.equal(savedPayloads[1].chief_complaint, "First note + newer edit");
  assert.equal(savedPayloads[1].version, 2);
  assert.equal(lockCalled, true);
  harness.unmount();
});

// 9. Regression (P5-QA-3): VitalsSection catches submit errors and Amend/Void modals render errors inside modal
await testCase("Regression (P5-QA-3): VitalsSection catches save failures and Amend/Void modals render errors internally", async () => {
  const modalMock = ({ isOpen, children, title }) =>
    isOpen ? React.createElement("div", { "data-modal": title }, children) : null;
  const sharedUi = {
    "@/components/ui/Card": { Card: ({ children, ...p }) => React.createElement("div", p, children) },
    "@/components/ui/Badge": { __esModule: true, default: ({ children, ...p }) => React.createElement("span", p, children) },
    "@/components/ui/StatusBanner": { __esModule: true, default: ({ message }) => (message ? React.createElement("div", null, message) : null) },
    "@/components/ui/Modal": { __esModule: true, default: modalMock },
    "@/lib/emrVitalsUtils": loadTsModule("lib/emrVitalsUtils.ts"),
  };

  // Use a lightweight hook React so VitalsSection / AmendModal / VoidModal state updates can be invoked directly
  const makeHookRunner = (rel) => {
    let cursor = 0;
    const slots = [];
    let lastTree = null;
    const hReact = {
      ...React,
      useState(init) {
        const i = cursor++;
        if (!(i in slots)) slots[i] = typeof init === "function" ? init() : init;
        return [slots[i], (v) => { slots[i] = typeof v === "function" ? v(slots[i]) : v; }];
      },
      useMemo(fn) {
        const i = cursor++;
        slots[i] = fn();
        return slots[i];
      },
      useEffect() {},
    };
    const mod = loadTsModule(rel, { ...sharedUi, react: hReact });
    return {
      mod,
      render(Comp, props) {
        cursor = 0;
        lastTree = Comp(props);
        return lastTree;
      },
    };
  };

  const vitalsRunner = makeHookRunner("components/dashboard/emr/VitalsSection.tsx");
  const vitalsProps = {
    vitals: null,
    seedHint: null,
    defaultTempUnit: "F",
    canEditVitals: true,
    saving: false,
    refreshing: false,
    onSaveVitals: async () => { throw new Error("Vitals save 500"); },
    onRefreshVitalsAndFiles: () => {},
  };
  let tree = vitalsRunner.render(vitalsRunner.mod.default, vitalsProps);
  const form = findElements(tree, (n) => n.type === "form")[0];
  await form.props.onSubmit({ preventDefault: () => {} });
  tree = vitalsRunner.render(vitalsRunner.mod.default, vitalsProps);
  assert.ok(renderToStaticMarkup(tree).includes("Vitals save 500"), "VitalsSection must display caught save error");

  const amendRunner = makeHookRunner("components/dashboard/emr/AmendVoidModals.tsx");
  const amendProps = {
    isOpen: true,
    encounter: makeBaseEncounter({ status: "LOCKED" }),
    onClose: () => {},
    onSubmit: async () => { throw new Error("Amend version conflict"); },
  };
  let amendTree = amendRunner.render(amendRunner.mod.AmendEncounterModal, amendProps);
  const reasonArea = findElements(amendTree, (n) => n.type === "textarea" && n.props.required)[0];
  reasonArea.props.onChange({ target: { value: "Fix typo" } });
  amendTree = amendRunner.render(amendRunner.mod.AmendEncounterModal, amendProps);
  const amendForm = findElements(amendTree, (n) => n.type === "form")[0];
  await amendForm.props.onSubmit({ preventDefault: () => {} });
  amendTree = amendRunner.render(amendRunner.mod.AmendEncounterModal, amendProps);
  assert.ok(renderToStaticMarkup(amendTree).includes("Amend version conflict"), "AmendEncounterModal must render submission error inside modal");

  const voidProps = {
    isOpen: true,
    onClose: () => {},
    onSubmit: async () => { throw new Error("Void server error"); },
  };
  let voidTree = amendRunner.render(amendRunner.mod.VoidEncounterModal, voidProps);
  const voidArea = findElements(voidTree, (n) => n.type === "textarea" && n.props.required)[0];
  voidArea.props.onChange({ target: { value: "Duplicate entry" } });
  voidTree = amendRunner.render(amendRunner.mod.VoidEncounterModal, voidProps);
  const voidForm = findElements(voidTree, (n) => n.type === "form")[0];
  await voidForm.props.onSubmit({ preventDefault: () => {} });
  voidTree = amendRunner.render(amendRunner.mod.VoidEncounterModal, voidProps);
  assert.ok(renderToStaticMarkup(voidTree).includes("Void server error"), "VoidEncounterModal must render submission error inside modal");
});

// 10. Regression (P5-QA-4): VitalsSection allow-list gating & refreshVitalsAndFiles encounterId staleness check
await testCase("Regression (P5-QA-4): VitalsSection uses role allow-list and refreshVitalsAndFiles ignores stale encounterId responses", async () => {
  // Part A: NONE role must not mount VitalsSection
  const noneHarness = createVisitWorkspaceHarness({
    getEncounter: async () => makeBaseEncounter({
      actor_permissions: {
        role: "NONE",
        can_edit_vitals: false,
        can_edit_clinical: false,
        can_upload_attachments: false,
        can_lock: false,
        can_amend: false,
        can_void: false,
        can_print_rx: false,
        can_view_past_visits: false,
      },
    }),
  });
  const noneTree = await noneHarness.render({
    encounterId: "enc-none",
    doctor: { user_type: "staff", scope: "tenant", role: "Pharmacist" },
    onBackToCalendar: () => {},
  });
  assert.ok(!renderToStaticMarkup(noneTree).includes("Vitals &amp; Measurements"), "NONE role must NOT mount VitalsSection");
  noneHarness.unmount();

  // Part B: refreshVitalsAndFiles discards stale response when encounterId changes mid-request
  let resolveStaleRefresh;
  let fetchCount = 0;
  const staleHarness = createVisitWorkspaceHarness({
    getEncounter: async (id) => {
      fetchCount += 1;
      if (fetchCount === 1) return makeBaseEncounter({ id: "enc-100", diagnosis: "Initial 100" });
      if (fetchCount === 2) {
        return await new Promise((resolve) => {
          resolveStaleRefresh = resolve;
        });
      }
      return makeBaseEncounter({ id, diagnosis: "Fresh 200" });
    },
  });

  await staleHarness.render({
    encounterId: "enc-100",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  });

  // Trigger refreshVitalsAndFiles for enc-100
  const [vitalsEl] = findElements(staleHarness.getTree(), (n) => n.type === staleHarness.modules.vitalsMod.default);
  const refreshPromise = vitalsEl.props.onRefreshVitalsAndFiles();

  // Switch encounterId to enc-200 mid-request
  await staleHarness.render({
    encounterId: "enc-200",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  });

  // Now stale enc-100 refresh resolves -> must NOT clobber enc-200
  resolveStaleRefresh(makeBaseEncounter({ id: "enc-100", diagnosis: "Stale 100 Overwrite" }));
  await refreshPromise;
  const finalTree = await staleHarness.flushMicrotasksAndRender({
    encounterId: "enc-200",
    doctor: { user_type: "doctor", scope: "tenant", role: "Owner" },
    onBackToCalendar: () => {},
  });
  const finalHtml = renderToStaticMarkup(finalTree);
  assert.ok(finalHtml.includes("Fresh 200"), "Expected enc-200 diagnosis to remain active");
  assert.ok(!finalHtml.includes("Stale 100 Overwrite"), "Stale enc-100 refresh must not overwrite enc-200");
  staleHarness.unmount();
});

console.log("============================================================");
console.log(`🏁 Phase 5 VisitWorkspace & Vitals: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
