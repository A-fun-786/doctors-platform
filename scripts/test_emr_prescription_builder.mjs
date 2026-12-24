#!/usr/bin/env node

/**
 * Phase 6 Verification Suite:
 * - AC-6.1: PrescriptionBuilder autocomplete (Inventory before Catalogue + race safety),
 *           custom free-text medicines (inventory_item_id: null), Repeat Last Rx without
 *           mutating history, frequency/meal-timing chips, row reorder/delete (including empty save),
 *           and read-only rendering when !canEditClinical.
 * - Patch P5: VisitWorkspace flushes pending Rx saves before Lock Visit and preserves dirty Rx on focus refresh.
 * - AC-6.2: SSOT registration & palette/brand compliance for PrescriptionBuilder & PrescriptionRowCard.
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
  new Function("exports", "require", "module", transpileCjs(source))(mod.exports, sandboxRequire, mod);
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
    id: "enc-rx-1",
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
    chief_complaint: "Fever",
    clinical_findings: null,
    diagnosis: "Viral URI",
    advice: null,
    follow_up_date: null,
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
      allergies_status: "NKDA",
      allergies: [],
      chronic_conditions: [],
      medical_history_notes: null,
    },
    vitals: null,
    vitals_seed_hint: null,
    prescription: null,
    attachments: [],
    amendments: [],
    can_print_rx: false,
    actor_permissions: {
      role: "OWNER",
      can_view_encounter: true,
      can_edit_vitals: true,
      can_edit_clinical: true,
      can_lock: true,
      can_amend: false,
      can_void: false,
      can_upload_attachments: true,
      can_view_past_visits: true,
      can_print_rx: false,
    },
    ...overrides,
  };
}

function findElements(node, predicate, results = []) {
  if (!node || typeof node !== "object") return results;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, results);
    return results;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) results.push(node);
    if (node.props && node.props.children) findElements(node.props.children, predicate, results);
  }
  return results;
}

function textContent(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (typeof node === "object" && node.props) return textContent(node.props.children);
  return "";
}

function expandSubtrees(node, expandComponents) {
  if (!node || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map((n) => expandSubtrees(n, expandComponents));
  if (!React.isValidElement(node)) return node;
  if (typeof node.type === "function" && expandComponents.has(node.type)) {
    return expandSubtrees(node.type(node.props), expandComponents);
  }
  if (node.props && node.props.children) {
    return React.cloneElement(node, {
      ...node.props,
      children: expandSubtrees(node.props.children, expandComponents),
    });
  }
  return node;
}

function createHookHarness(apiMocks) {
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

  const fakeWindow = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, eventObj = {}) {
      for (const fn of listeners.get(type) || []) fn(eventObj);
    },
    confirm: () => true,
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
    globalThis.AbortController = class FakeAbortController {
      constructor() {
        this.signal = { aborted: false };
      }
      abort() {
        this.signal.aborted = true;
      }
    };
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
          hookSlots[idx] = typeof updater === "function" ? updater(hookSlots[idx]) : updater;
        };
      }
      return [hookSlots[idx], stateSetters[idx]];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in hookSlots)) hookSlots[idx] = { current: initial };
      return hookSlots[idx];
    },
    useCallback(fn, deps) {
      const idx = cursor++;
      const prev = hookSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) hookSlots[idx] = { fn, deps };
      return hookSlots[idx].fn;
    },
    useMemo(fn, deps) {
      const idx = cursor++;
      const prev = hookSlots[idx];
      if (!prev || depsChanged(prev.deps, deps)) hookSlots[idx] = { val: fn(), deps };
      return hookSlots[idx].val;
    },
    useEffect(fn, deps) {
      const idx = cursor++;
      const prev = effectRecords[idx];
      if (!prev || depsChanged(prev.deps, deps)) pendingEffects.push({ idx, fn, deps });
    },
  };

  const sharedUi = {
    "@/components/ui/Badge": badgeMod,
    "@/components/ui/Card": cardMod,
    "@/components/ui/StatusBanner": statusBannerMod,
    "@/components/ui/Modal": modalMod,
    "@/lib/api": { ApiError: FakeApiError },
    "@/lib/emrEncountersApi": apiMocks,
    "@/lib/emrVitalsUtils": vitalsUtilsMod,
    "@/lib/logger": { logger: createFakeLogger() },
  };

  function loadWithHookReact(rel, extra = {}) {
    const src = readRel(rel);
    const mod = { exports: {} };
    const sandboxRequire = (id) => {
      if (id === "react") return hookReact;
      if (id === "lucide-react") return lucideReact;
      if (id in extra) return extra[id];
      if (id in sharedUi) return sharedUi[id];
      return nodeRequire(id);
    };
    new Function("exports", "require", "module", transpileCjs(src))(mod.exports, sandboxRequire, mod);
    return mod.exports;
  }

  const autosaveHookMod = loadWithHookReact("components/dashboard/emr/useEncounterNotesAutosave.ts");
  const rxRowMod = loadTsModule("components/dashboard/emr/PrescriptionRowCard.tsx", {
    ...sharedUi,
    react: {
      ...React,
      useRef: (initial) => ({ current: initial }),
      useEffect: () => {},
    },
  });
  const prescriptionMod = loadWithHookReact("components/dashboard/emr/PrescriptionBuilder.tsx", {
    "./PrescriptionRowCard": rxRowMod,
    "./useEncounterNotesAutosave": autosaveHookMod,
  });
  const allergyMod = loadTsModule("components/dashboard/emr/AllergySafetyBanner.tsx", sharedUi);
  const vitalsMod = loadTsModule("components/dashboard/emr/VitalsSection.tsx", sharedUi);
  const notesMod = loadTsModule("components/dashboard/emr/ClinicalNotesSection.tsx", sharedUi);
  const amendMod = loadTsModule("components/dashboard/emr/AmendVoidModals.tsx", sharedUi);
  const chromeMod = loadTsModule("components/dashboard/emr/VisitWorkspaceChrome.tsx", sharedUi);
  const workspaceMod = loadWithHookReact("components/dashboard/emr/VisitWorkspace.tsx", {
    "./AllergySafetyBanner": allergyMod,
    "./VitalsSection": vitalsMod,
    "./ClinicalNotesSection": notesMod,
    "./AmendVoidModals": amendMod,
    "./VisitWorkspaceChrome": chromeMod,
    "./PrescriptionBuilder": prescriptionMod,
    "./useEncounterNotesAutosave": autosaveHookMod,
  });

  const expandSet = new Set([rxRowMod.PrescriptionRowCard, rxRowMod.ReadOnlyPrescriptionView]);

  async function renderTree(Component, props) {
    installGlobals();
    try {
      let passes = 0;
      cursor = 0;
      let rawTree = Component(props);
      while (pendingEffects.length > 0) {
        if (++passes > 50) throw new Error("Exceeded max effect passes (50)");
        const batch = pendingEffects.splice(0, pendingEffects.length);
        for (const eff of batch) {
          if (effectRecords[eff.idx]?.cleanup) effectRecords[eff.idx].cleanup();
          const cleanup = eff.fn();
          effectRecords[eff.idx] = {
            cleanup: typeof cleanup === "function" ? cleanup : undefined,
            deps: eff.deps,
          };
        }
        await Promise.resolve();
        await Promise.resolve();
        cursor = 0;
        rawTree = Component(props);
      }
      const tree = expandSubtrees(rawTree, expandSet);
      const html = renderToStaticMarkup(rawTree);
      pendingEffects.length = 0;
      return {
        rawTree,
        tree,
        html,
      };
    } finally {
      restoreGlobals();
    }
  }

  async function runTimers(Component, props, maxMs = Infinity) {
    installGlobals();
    try {
      const entries = Array.from(timers.entries());
      for (const [id, entry] of entries) {
        if (entry.ms <= maxMs) {
          timers.delete(id);
          entry.fn();
        }
      }
      for (let i = 0; i < 6; i++) await Promise.resolve();
      return await renderTree(Component, props);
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
    PrescriptionBuilder: prescriptionMod.default,
    VisitWorkspace: workspaceMod.default,
    rxRowMod,
    loadWithHookReact,
    renderTree,
    runTimers,
    fakeWindow,
    unmount,
    withGlobals: (fn) => {
      installGlobals();
      try {
        return fn();
      } finally {
        restoreGlobals();
      }
    },
    flushMicrotasks: async () => {
      for (let i = 0; i < 6; i++) await Promise.resolve();
    },
    getTimerCount: () => timers.size,
    getTimerIds: (msFilter) =>
      Array.from(timers.entries())
        .filter(([, entry]) => msFilter === undefined || entry.ms === msFilter)
        .map(([id]) => id),
  };
}

console.log("============================================================");
console.log("🧪 SUITE: Phase 6 — PrescriptionBuilder & SSOT Registration");
console.log("============================================================");

// 1. AC-6.1: Autocomplete prioritizes Clinic Inventory over Catalogue & ignores stale out-of-order responses
await testCase(
  "AC-6.1: Autocomplete prioritizes Clinic Inventory before Master Catalogue and ignores stale out-of-order responses",
  async () => {
    const deferredCalls = new Map();
    const h = createHookHarness({
      autocompleteMedicines: (q) =>
        new Promise((resolve) => {
          deferredCalls.set(q, resolve);
        }),
    });

    const props = { encounter: makeBaseEncounter(), canEditClinical: true };
    let view = await h.renderTree(h.PrescriptionBuilder, props);

    const addBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Add Medicine"))[0];
    assert.ok(addBtn, "Add Medicine button must exist");
    h.withGlobals(() => addBtn.props.onClick());
    view = await h.renderTree(h.PrescriptionBuilder, props);

    // Rapidly type "amox" then "par"
    const medInput1 = findElements(
      view.tree,
      (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
    )[0];
    h.withGlobals(() => medInput1.props.onChange({ target: { value: "amox" } }));
    view = await h.renderTree(h.PrescriptionBuilder, props);
    view = await h.runTimers(h.PrescriptionBuilder, props, 500);

    const medInput2 = findElements(
      view.tree,
      (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
    )[0];
    h.withGlobals(() => medInput2.props.onChange({ target: { value: "par" } }));
    view = await h.renderTree(h.PrescriptionBuilder, props);
    view = await h.runTimers(h.PrescriptionBuilder, props, 500);

    assert.ok(deferredCalls.has("amox") && deferredCalls.has("par"));

    // Newer "par" resolves first (with catalogue returned before inventory to verify sorting too)
    deferredCalls.get("par")({
      q: "par",
      total: 2,
      items: [
        {
          source: "catalogue",
          inventory_item_id: null,
          catalogue_item_id: "cat-1",
          name: "Paracetamol Ref",
          generic_name: "Paracetamol",
          brand: null,
          strength: "650 mg",
          formulation: "Tablet",
          composition: null,
          category: "Analgesic",
          unit: "tab",
        },
        {
          source: "inventory",
          inventory_item_id: "inv-1",
          catalogue_item_id: "cat-1",
          name: "Paracetamol Stock",
          generic_name: "Paracetamol",
          brand: "Dolo",
          strength: "500 mg",
          formulation: "Tablet",
          composition: null,
          category: "Analgesic",
          unit: "tab",
        },
      ],
    });
    for (let i = 0; i < 4; i++) await Promise.resolve();

    // Stale "amox" resolves AFTER "par" — must be ignored!
    deferredCalls.get("amox")({
      q: "amox",
      total: 1,
      items: [
        {
          source: "inventory",
          inventory_item_id: "inv-old",
          catalogue_item_id: null,
          name: "Amoxicillin Stale",
          generic_name: null,
          brand: null,
          strength: "250 mg",
          formulation: "Capsule",
          composition: null,
          category: "Antibiotic",
          unit: "cap",
        },
      ],
    });
    for (let i = 0; i < 4; i++) await Promise.resolve();
    view = await h.renderTree(h.PrescriptionBuilder, props);

    const listbox = findElements(view.tree, (n) => n.props?.role === "listbox")[0];
    assert.ok(listbox, "Suggestion listbox should be visible");
    const listboxHtml = renderToStaticMarkup(listbox);
    assert.ok(!listboxHtml.includes("Amoxicillin Stale"), "Stale autocomplete response must be ignored");
    const invIdx = listboxHtml.indexOf("Clinic Inventory");
    const catIdx = listboxHtml.indexOf("Master Catalogue");
    assert.ok(invIdx !== -1 && catIdx !== -1 && invIdx < catIdx, "Clinic Inventory must appear before Master Catalogue");

    // Select stock suggestion -> populates medicine_name, inventory_item_id, and dosage
    const suggestionButtons = findElements(listbox, (n) => n.type === "button");
    assert.equal(suggestionButtons.length, 2);
    h.withGlobals(() => suggestionButtons[0].props.onMouseDown({ preventDefault: () => {} }));
    view = await h.renderTree(h.PrescriptionBuilder, props);

    assert.ok(view.html.includes("Paracetamol Stock"));
    assert.ok(view.html.includes("500 mg"));
    h.unmount();
  }
);

// 2. AC-6.1: Custom free-text medicine entry (inventory_item_id: null)
await testCase(
  "AC-6.1: Custom free-text medicine entry preserves medicine_name with inventory_item_id: null",
  async () => {
    const savedPayloads = [];
    const h = createHookHarness({
      autocompleteMedicines: async (q) => ({ q, items: [], total: 0 }),
      upsertEncounterPrescription: async (encId, payload) => {
        savedPayloads.push({ encId, payload });
        return {
          id: "rx-1",
          encounter_id: encId,
          patient_id: "pat-1",
          prescribed_by_id: null,
          prescribed_by_name: "Dr. Meera Nair",
          prescribed_by_qualification: null,
          prescribed_by_registration_no: null,
          general_instructions: payload.general_instructions,
          items: payload.items.map((it, i) => ({ ...it, id: `it-${i}` })),
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:01:00Z",
        };
      },
    });

    const props = { encounter: makeBaseEncounter(), canEditClinical: true };
    let view = await h.renderTree(h.PrescriptionBuilder, props);
    const addBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Add Medicine"))[0];
    h.withGlobals(() => addBtn.props.onClick());
    view = await h.renderTree(h.PrescriptionBuilder, props);

    const medInput = findElements(
      view.tree,
      (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
    )[0];
    h.withGlobals(() => {
      medInput.props.onChange({ target: { value: "Herbal Cough Syrup" } });
      medInput.props.onKeyDown({ key: "Enter" });
    });
    view = await h.renderTree(h.PrescriptionBuilder, props);
    assert.ok(view.html.includes("Custom Medicine"));

    const saveBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Save Rx"))[0];
    await h.withGlobals(() => saveBtn.props.onClick());
    await h.flushMicrotasks();
    await h.renderTree(h.PrescriptionBuilder, props);

    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].payload.items.length, 1);
    assert.equal(savedPayloads[0].payload.items[0].medicine_name, "Herbal Cough Syrup");
    assert.equal(savedPayloads[0].payload.items[0].inventory_item_id, null);
    h.unmount();
  }
);

// 3. AC-6.1: Repeat Last Rx copies items without mutating prior Rx and handles empty history
await testCase(
  "AC-6.1: Repeat Last Rx copies prior locked items into draft rows with stripped IDs without mutating history",
  async () => {
    let mutationCallsOnSource = 0;
    const savedPayloads = [];
    const h = createHookHarness({
      getLastPatientPrescription: async () => ({
        has_previous: true,
        source_encounter_id: "enc-old-99",
        visit_date: "2026-12-10",
        general_instructions: "Take after warm meals",
        items: [
          {
            id: "old-rx-item-1",
            inventory_item_id: "inv-2",
            medicine_name: "Cetirizine 10mg",
            dosage: "1 tab",
            frequency: "0-0-1",
            meal_timing: "After Food",
            duration: "5 days",
            notes: "At bedtime",
            sort_order: 0,
          },
        ],
      }),
      upsertEncounterPrescription: async (encId, payload) => {
        if (encId === "enc-old-99") mutationCallsOnSource += 1;
        savedPayloads.push({ encId, payload });
        return {
          id: "rx-new",
          encounter_id: encId,
          patient_id: "pat-1",
          prescribed_by_id: null,
          prescribed_by_name: "Dr. Meera Nair",
          prescribed_by_qualification: null,
          prescribed_by_registration_no: null,
          general_instructions: payload.general_instructions,
          items: payload.items.map((it, i) => ({ ...it, id: `new-item-${i}` })),
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:02:00Z",
        };
      },
    });

    const props = { encounter: makeBaseEncounter(), canEditClinical: true };
    let view = await h.renderTree(h.PrescriptionBuilder, props);
    const repeatBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Repeat Last Rx"))[0];
    await h.withGlobals(() => repeatBtn.props.onClick());
    await h.flushMicrotasks();
    view = await h.renderTree(h.PrescriptionBuilder, props);

    assert.ok(view.html.includes("Cetirizine 10mg"));
    assert.ok(view.html.includes("Take after warm meals"));
    assert.equal(mutationCallsOnSource, 0);

    const saveBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Save Rx"))[0];
    await h.withGlobals(() => saveBtn.props.onClick());
    await h.flushMicrotasks();
    await h.renderTree(h.PrescriptionBuilder, props);

    assert.equal(mutationCallsOnSource, 0);
    assert.equal(savedPayloads.length, 1);
    assert.equal(savedPayloads[0].encId, "enc-rx-1");
    assert.equal("id" in savedPayloads[0].payload.items[0], false, "Draft item must strip source item id");
    assert.equal(savedPayloads[0].payload.items[0].medicine_name, "Cetirizine 10mg");
    assert.equal(savedPayloads[0].payload.items[0].inventory_item_id, "inv-2");
    assert.equal(savedPayloads[0].payload.general_instructions, "Take after warm meals");
    h.unmount();
  }
);

// 4. AC-6.1: Frequency chips, Meal Timing toggles, Row reorder (sort_order), and Row delete (empty save)
await testCase(
  "AC-6.1: Frequency chips, meal timing toggles, row reorder sort_order, and deleting all rows saves empty items[]",
  async () => {
    const savedPayloads = [];
    const h = createHookHarness({
      autocompleteMedicines: async (q) => ({ q, items: [], total: 0 }),
      upsertEncounterPrescription: async (encId, payload) => {
        savedPayloads.push(payload);
        return {
          id: "rx-1",
          encounter_id: encId,
          patient_id: "pat-1",
          prescribed_by_id: null,
          prescribed_by_name: "Dr. Meera Nair",
          prescribed_by_qualification: null,
          prescribed_by_registration_no: null,
          general_instructions: payload.general_instructions,
          items: payload.items.map((it, i) => ({ ...it, id: `it-${i}` })),
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:05:00Z",
        };
      },
    });

    const props = { encounter: makeBaseEncounter(), canEditClinical: true };
    let view = await h.renderTree(h.PrescriptionBuilder, props);

    // Add 2 rows
    for (const name of ["Med Alpha", "Med Beta"]) {
      const addBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Add Medicine"))[0];
      h.withGlobals(() => addBtn.props.onClick());
      view = await h.renderTree(h.PrescriptionBuilder, props);
      const inputs = findElements(
        view.tree,
        (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
      );
      h.withGlobals(() => inputs[inputs.length - 1].props.onChange({ target: { value: name } }));
      view = await h.renderTree(h.PrescriptionBuilder, props);
    }

    // Set chip "1-0-1" and meal timing "After Food" on row 0 ("Med Alpha")
    const freqChip = findElements(view.tree, (n) => n.type === "button" && textContent(n) === "1-0-1")[0];
    const mealChip = findElements(view.tree, (n) => n.type === "button" && textContent(n) === "After Food")[0];
    h.withGlobals(() => {
      freqChip.props.onClick();
      mealChip.props.onClick();
    });
    view = await h.renderTree(h.PrescriptionBuilder, props);

    // Move row 0 down -> "Med Beta" becomes sort_order 0, "Med Alpha" becomes sort_order 1
    const moveDownBtn = findElements(view.tree, (n) => n.type === "button" && n.props["aria-label"] === "Move medicine down")[0];
    h.withGlobals(() => moveDownBtn.props.onClick());
    view = await h.renderTree(h.PrescriptionBuilder, props);

    const saveBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Save Rx"))[0];
    await h.withGlobals(() => saveBtn.props.onClick());
    view = await h.renderTree(h.PrescriptionBuilder, props);

    assert.equal(savedPayloads.length, 1);
    assert.deepEqual(
      savedPayloads[0].items.map((x) => ({ name: x.medicine_name, sort_order: x.sort_order })),
      [
        { name: "Med Beta", sort_order: 0 },
        { name: "Med Alpha", sort_order: 1 },
      ]
    );
    assert.equal(savedPayloads[0].items[1].frequency, "1-0-1");
    assert.equal(savedPayloads[0].items[1].meal_timing, "After Food");

    // Delete all rows and save -> items: []
    for (let i = 0; i < 2; i++) {
      const delBtn = findElements(view.tree, (n) => n.type === "button" && n.props["aria-label"] === "Remove medicine")[0];
      h.withGlobals(() => delBtn.props.onClick());
      view = await h.renderTree(h.PrescriptionBuilder, props);
    }
    const saveEmptyBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Save Rx"))[0];
    await h.withGlobals(() => saveEmptyBtn.props.onClick());
    await h.flushMicrotasks();
    assert.equal(savedPayloads.length, 2);
    assert.deepEqual(savedPayloads[1].items, []);
    h.unmount();
  }
);

// 5. AC-6.1: Read-only mode when !canEditClinical (LOCKED)
await testCase(
  "AC-6.1: Locked / read-only mode renders clean medicine table with zero edit controls",
  async () => {
    const h = createHookHarness({});
    const lockedEnc = makeBaseEncounter({
      status: "LOCKED",
      prescription: {
        id: "rx-locked",
        encounter_id: "enc-rx-1",
        patient_id: "pat-1",
        prescribed_by_id: "doc-1",
        prescribed_by_name: "Dr. Meera Nair",
        prescribed_by_qualification: "MBBS, MD",
        prescribed_by_registration_no: "KMC-12345",
        general_instructions: "Drink plenty of fluids",
        items: [
          {
            id: "item-1",
            inventory_item_id: "inv-1",
            medicine_name: "Paracetamol 500mg",
            dosage: "1 tab",
            frequency: "1-0-1",
            meal_timing: "After Food",
            duration: "3 days",
            notes: "SOS for fever",
            sort_order: 0,
          },
        ],
        created_at: "2026-12-24T10:00:00Z",
        updated_at: "2026-12-24T10:05:00Z",
      },
      actor_permissions: {
        ...makeBaseEncounter().actor_permissions,
        can_edit_clinical: false,
        can_lock: false,
      },
    });

    const view = await h.renderTree(h.PrescriptionBuilder, {
      encounter: lockedEnc,
      canEditClinical: false,
    });
    assert.ok(view.html.includes("Read-only (LOCKED)"));
    assert.ok(view.html.includes("Paracetamol 500mg"));
    assert.ok(view.html.includes("Drink plenty of fluids"));
    assert.ok(!view.html.includes("Repeat Last Rx"));
    assert.ok(!view.html.includes("Add Medicine"));
    assert.ok(!view.html.includes("Save Rx"));
    assert.equal(findElements(view.tree, (n) => n.type === "input").length, 0);
    h.unmount();
  }
);

// 6. Patch P5: VisitWorkspace flushes pending Rx save before Lock Visit & preserves dirty Rx on focus refresh
await testCase(
  "Patch P5: VisitWorkspace flushes pending Rx edits before Lock Visit and preserves dirty Rx on focus refresh",
  async () => {
    const callOrder = [];
    let currentEnc = makeBaseEncounter();
    const sharedMocks = {
      getEncounter: async () => currentEnc,
      upsertEncounterPrescription: async (encId, payload) => {
        callOrder.push("save_rx");
        const saved = {
          id: "rx-flushed",
          encounter_id: encId,
          patient_id: "pat-1",
          prescribed_by_id: null,
          prescribed_by_name: "Dr. Meera Nair",
          prescribed_by_qualification: null,
          prescribed_by_registration_no: null,
          general_instructions: payload.general_instructions,
          items: payload.items.map((it, i) => ({ ...it, id: `flushed-${i}` })),
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:08:00Z",
        };
        currentEnc = { ...currentEnc, prescription: saved };
        return saved;
      },
      lockEncounter: async () => {
        callOrder.push("lock");
        currentEnc = {
          ...currentEnc,
          status: "LOCKED",
          actor_permissions: {
            ...currentEnc.actor_permissions,
            can_edit_clinical: false,
            can_lock: false,
          },
        };
        return currentEnc;
      },
    };
    const wsHarness = createHookHarness(sharedMocks);
    const rxHarness = createHookHarness(sharedMocks);

    const wsProps = {
      encounterId: "enc-rx-1",
      doctor: { id: "doc-1", name: "Dr. Meera Nair", email: "doc@test.com" },
      onBackToCalendar: () => {},
    };
    const wsView = await wsHarness.renderTree(wsHarness.VisitWorkspace, wsProps);

    // Mount PrescriptionBuilder in its own hook harness with VisitWorkspace's exact props (including flushRef)
    const rxEl = findElements(wsView.rawTree, (n) => n.type === wsHarness.PrescriptionBuilder)[0];
    assert.ok(rxEl, "VisitWorkspace must mount PrescriptionBuilder for OWNER");

    let rxView = await rxHarness.renderTree(rxHarness.PrescriptionBuilder, rxEl.props);
    const addBtn = findElements(rxView.tree, (n) => n.type === "button" && textContent(n).includes("Add Medicine"))[0];
    rxHarness.withGlobals(() => addBtn.props.onClick());
    rxView = await rxHarness.renderTree(rxHarness.PrescriptionBuilder, rxEl.props);
    const medInput = findElements(
      rxView.tree,
      (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
    )[0];
    rxHarness.withGlobals(() => medInput.props.onChange({ target: { value: "Azithromycin 500mg" } }));
    rxView = await rxHarness.renderTree(rxHarness.PrescriptionBuilder, rxEl.props);

    // Simulate focus refresh updating prescription timestamp on server while Rx is dirty
    const refreshedEnc = {
      ...currentEnc,
      prescription: {
        id: "rx-server",
        encounter_id: "enc-rx-1",
        patient_id: "pat-1",
        prescribed_by_id: null,
        prescribed_by_name: "Dr. Meera Nair",
        prescribed_by_qualification: null,
        prescribed_by_registration_no: null,
        general_instructions: "Server overwrite attempt",
        items: [],
        created_at: "2026-12-24T10:00:00Z",
        updated_at: "2026-12-24T10:07:00Z",
      },
    };
    rxView = await rxHarness.renderTree(rxHarness.PrescriptionBuilder, { ...rxEl.props, encounter: refreshedEnc });
    assert.ok(rxView.html.includes("Azithromycin 500mg"), "Dirty Rx input must survive focus refresh");

    // Click Lock Visit -> must flush Rx BEFORE calling lockEncounter
    const lockBtn = findElements(wsView.rawTree, (n) => n.type === "button" && textContent(n).includes("Lock Visit"))[0];
    assert.ok(lockBtn, "Lock Visit button must exist");
    await wsHarness.withGlobals(() => lockBtn.props.onClick());
    await wsHarness.flushMicrotasks();
    assert.deepEqual(callOrder, ["save_rx", "lock"]);
    rxHarness.unmount();
    wsHarness.unmount();
  }
);

// 7. AC-6.2: SSOT Registration & Palette/Brand Guard
await testCase("AC-6.2: PrescriptionBuilder & PrescriptionRowCard registered in SSOT guard with zero palette/brand leaks", () => {
  const ssotSrc = readRel("scripts/test_subdomain_config_ssot.mjs");
  const files = [
    "components/dashboard/emr/PrescriptionBuilder.tsx",
    "components/dashboard/emr/PrescriptionRowCard.tsx",
  ];
  for (const rel of files) {
    assert.ok(ssotSrc.includes(`"${rel}"`), `${rel} must be registered in test_subdomain_config_ssot.mjs`);
    const src = readRel(rel);
    assert.equal(src.match(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/), null, `${rel} has forbidden palette class`);
    assert.equal(
      src.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/),
      null,
      `${rel} has raw hex color`
    );
    assert.equal(src.match(/(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i), null, `${rel} has hardcoded brand literal`);
  }
});

// 8. Regression (P6-MED-1, P6-LOW-1): True debounce timer reset on keystrokes, accurate back confirmation copy, and blur timer cleanup
await testCase(
  "Regression (P6-MED-1, P6-LOW-1): PrescriptionBuilder resets debounce timer on subsequent edits, VisitWorkspace prompts prescription copy when only Rx is dirty, and PrescriptionRowCard cleans up blur timer on unmount",
  async () => {
    let savedCount = 0;
    const enc = makeBaseEncounter({ prescription: null });
    const harness = createHookHarness({
      getEncounter: async () => enc,
      upsertEncounterPrescription: async (_id, payload) => {
        savedCount += 1;
        return {
          id: "rx-debounced",
          encounter_id: enc.id,
          patient_id: enc.patient_id,
          prescribed_by_id: null,
          prescribed_by_name: "Dr. Meera Nair",
          prescribed_by_qualification: null,
          prescribed_by_registration_no: null,
          general_instructions: payload.general_instructions,
          items: payload.items.map((it, idx) => ({ ...it, id: `i-${idx}`, sort_order: idx })),
          created_at: "2026-12-24T10:00:00Z",
          updated_at: "2026-12-24T10:05:00Z",
        };
      },
    });

    const props = { encounter: enc, canEditClinical: true };
    let view = await harness.renderTree(harness.PrescriptionBuilder, props);
    const addBtn = findElements(view.tree, (n) => n.type === "button" && textContent(n).includes("Add Medicine"))[0];
    harness.withGlobals(() => addBtn.props.onClick());
    view = await harness.renderTree(harness.PrescriptionBuilder, props);
    const timersAfterFirstEdit = harness.getTimerIds(1800);
    assert.equal(timersAfterFirstEdit.length, 1, "First edit should schedule 1800ms debounce timer");

    // Subsequent edit must cancel previous timer and schedule a new timer ID
    const medInput = findElements(
      view.tree,
      (n) => n.type === "input" && n.props.placeholder?.includes("Search stock")
    )[0];
    harness.withGlobals(() => medInput.props.onChange({ target: { value: "Paracetamol" } }));
    view = await harness.renderTree(harness.PrescriptionBuilder, props);
    const timersAfterSecondEdit = harness.getTimerIds(1800);
    assert.equal(timersAfterSecondEdit.length, 1, "Should still have exactly 1 active 1800ms debounce timer");
    assert.notEqual(
      timersAfterSecondEdit[0],
      timersAfterFirstEdit[0],
      "Subsequent keystroke must reset the 1800ms debounce timer (new timer ID)"
    );
    await harness.runTimers(harness.PrescriptionBuilder, props, 1800);
    assert.equal(savedCount, 1);
    harness.unmount();

    // P6-LOW-1 Part A: VisitWorkspace back confirmation mentions prescription when only rxSyncState.dirty is true
    const confirmMessages = [];
    const wsHarness = createHookHarness({
      getEncounter: async () => makeBaseEncounter({ prescription: null }),
    });
    const wsProps = {
      encounterId: "enc-rx-1",
      doctor: { id: "doc-1", name: "Dr. Meera Nair", email: "doc@test.com" },
      onBackToCalendar: () => {},
    };
    let wsView = await wsHarness.renderTree(wsHarness.VisitWorkspace, wsProps);
    const rxInWs = findElements(wsView.rawTree, (n) => n.type === wsHarness.PrescriptionBuilder)[0];
    wsHarness.withGlobals(() => {
      rxInWs.props.onDirtyStateChange({ dirty: true, saving: false, error: null });
    });
    wsView = await wsHarness.renderTree(wsHarness.VisitWorkspace, wsProps);
    const backBtn = findElements(wsView.rawTree, (n) => n.type === "button" && textContent(n).includes("Back to Calendar"))[0];
    wsHarness.withGlobals(() => {
      wsHarness.fakeWindow.confirm = (msg) => {
        confirmMessages.push(msg);
        return false;
      };
      backBtn.props.onClick();
    });
    assert.equal(confirmMessages.length, 1);
    assert.ok(confirmMessages[0].toLowerCase().includes("prescription"), `Expected prescription copy, got: ${confirmMessages[0]}`);
    assert.ok(!confirmMessages[0].toLowerCase().includes("clinical notes"), `Should not mention clinical notes when only Rx is dirty: ${confirmMessages[0]}`);
    wsHarness.unmount();

    // P6-LOW-1 Part B: PrescriptionRowCard clears blur timeout on unmount
    const rowHarness = createHookHarness({});
    const hookedRowMod = rowHarness.loadWithHookReact("components/dashboard/emr/PrescriptionRowCard.tsx");
    let dismissCount = 0;
    const rowProps = {
      idx: 0,
      row: {
        clientKey: "r1",
        inventory_item_id: null,
        medicine_name: "Amox",
        dosage: "",
        frequency: "",
        meal_timing: null,
        duration: "",
        notes: "",
      },
      totalRows: 1,
      isDropdownOpen: true,
      searching: false,
      suggestions: [],
      onMedicineChange: () => {},
      onSelectSuggestion: () => {},
      onDismissSuggestions: () => { dismissCount += 1; },
      onUpdateRow: () => {},
      onMoveRow: () => {},
      onDeleteRow: () => {},
    };
    const rowView = await rowHarness.renderTree(hookedRowMod.PrescriptionRowCard, rowProps);
    const rowInput = findElements(rowView.rawTree, (n) => n.type === "input" && n.props.placeholder?.includes("Search stock"))[0];
    rowHarness.withGlobals(() => rowInput.props.onBlur());
    assert.equal(rowHarness.getTimerCount(), 1, "onBlur should schedule 150ms dismiss timer");
    rowHarness.unmount();
    assert.equal(rowHarness.getTimerCount(), 0, "Unmounting PrescriptionRowCard must clear pending blur timeout");
    assert.equal(dismissCount, 0);
  }
);

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
