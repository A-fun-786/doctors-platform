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
const dashboardShellSource = fs.readFileSync(
  path.join(root, "components/dashboard/DashboardShell.tsx"),
  "utf8"
);
const dashboardPageSource = fs.readFileSync(
  path.join(root, "app/dashboard/page.tsx"),
  "utf8"
);
const urlTabStateSource = fs.readFileSync(
  path.join(root, "hooks/useUrlTabState.ts"),
  "utf8"
);
const patientUtilsSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/patientUtils.ts"),
  "utf8"
);
const patientsTableSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientsTable.tsx"),
  "utf8"
);
const newPatientModalSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/NewPatientModal.tsx"),
  "utf8"
);
const patientTagChipInputSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientTagChipInput.tsx"),
  "utf8"
);
const patientsTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/patients/PatientsTab.tsx"),
  "utf8"
);
const ssotSource = fs.readFileSync(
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
  const Toast = ({ message, type }) =>
    message ? React.createElement("div", { "data-toast": type }, message) : null;
  return { Card, Badge, Modal, Toast };
}

function loadDashboardShell(apiMod) {
  const mod = { exports: {} };
  const Stub = () => null;
  const sandboxRequire = (id) => {
    if (id === "react") return React;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/components/brand/BrandLogo") return { __esModule: true, default: Stub };
    if (id === "@/components/ui/MobileTopBar") return { __esModule: true, MobileTopBar: Stub };
    if (id === "./DashboardSidebar") {
      return {
        __esModule: true,
        default: ({ navItems = [] }) =>
          React.createElement(
            "aside",
            { "data-testid": "dashboard-sidebar" },
            navItems.map((item) => React.createElement("span", { key: item.id }, item.label))
          ),
      };
    }
    if (id === "./UserAvatar") return { __esModule: true, default: Stub };
    if (id === "@/hooks/useBackOverlay") return { useBackOverlay: () => {} };
    if (id === "./profileIdentity") {
      return {
        resolveProfileIdentity: (doctor) => ({
          clinicLogo: "/emblem.png",
          clinicName: "Test Clinic",
          displayName: doctor?.full_name || "Doctor",
          designation: doctor?.role || "Doctor",
          initials: "DR",
          avatarUrl: null,
          secondaryIdentifier: doctor?.username || "",
        }),
      };
    }
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(dashboardShellSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadPatientsTable(reactInstance, utilsMod) {
  const mod = { exports: {} };
  const { Card, Badge } = loadUiPrimitives();
  const sandboxRequire = (id) => {
    if (id === "react") return reactInstance;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/components/ui/Badge") return { __esModule: true, default: Badge };
    if (id === "@/components/ui/Card") return { __esModule: true, Card, default: Card };
    if (id === "./patientUtils") return utilsMod;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(patientsTableSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function loadPatientTagChipInput(reactInstance) {
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "react") return reactInstance;
    if (id === "lucide-react") return lucideReact;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(patientTagChipInputSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadNewPatientModal(reactInstance, apiMod, utilsMod) {
  const mod = { exports: {} };
  const { Modal } = loadUiPrimitives();
  const tagChipMod = loadPatientTagChipInput(reactInstance);
  const sandboxRequire = (id) => {
    if (id === "react") return reactInstance;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/lib/logger") return { logger: fakeLogger };
    if (id === "@/components/ui/Modal") return { __esModule: true, default: Modal };
    if (id === "./PatientTagChipInput") return { __esModule: true, ...tagChipMod };
    if (id === "./patientUtils") return utilsMod;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(newPatientModalSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function loadPatientsTab(reactInstance, apiMod, utilsMod) {
  const mod = { exports: {} };
  const { Card, Toast } = loadUiPrimitives();
  const PatientsTable = loadPatientsTable(React, utilsMod);
  const NewPatientModal = loadNewPatientModal(React, apiMod, utilsMod);
  const PatientChartViewStub = ({ patientId, onBack }) =>
    React.createElement(
      "div",
      { "data-testid": "patient-chart-slot", "data-patient-id": patientId },
      React.createElement(
        "button",
        { type: "button", onClick: onBack },
        "Back to Patients Directory"
      )
    );
  const sandboxRequire = (id) => {
    if (id === "react") return reactInstance;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/lib/logger") return { logger: fakeLogger };
    if (id === "@/components/ui/Card") return { __esModule: true, Card, default: Card };
    if (id === "@/components/ui/Toast") return { __esModule: true, default: Toast };
    if (id === "./PatientsTable") return { __esModule: true, default: PatientsTable };
    if (id === "./NewPatientModal") return { __esModule: true, default: NewPatientModal };
    if (id === "./PatientChartView") return { __esModule: true, default: PatientChartViewStub };
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(patientsTabSource));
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
      // If a caller returns React.createElement(RootComponent, props), invoke RootComponent
      // directly under statefulReact so its hooks and useEffect cycles actually execute.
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
    if (node.props && node.props.children) {
      findElements(node.props.children, predicate, out);
    }
  }
  return out;
}

const api = loadApiModule();
const patientUtils = loadPatientUtils(api);
const DashboardShellMod = loadDashboardShell(api);
const DashboardShell = DashboardShellMod.default;
const { buildDashboardNavItems } = DashboardShellMod;

await testCase("AC-4.1: buildDashboardNavItems & DashboardShell expose Patients nav item strictly for tenant-scoped owner", () => {
  // Clinic owner without explicit scope (matches test_inventory_phase3.mjs callers)
  const ownerNav = buildDashboardNavItems({
    user_type: "doctor",
    can_manage_staff: true,
    can_manage_inventory: false,
  });
  const patientIdx = ownerNav.desktopNavItems.findIndex((i) => i.id === "patients");
  const apptIdx = ownerNav.desktopNavItems.findIndex((i) => i.id === "appointment");
  assert.ok(patientIdx !== -1, "Owner nav must include patients");
  assert.equal(patientIdx, apptIdx + 1, "Patients must sit right after Appointments");

  // owner_portal scope must exclude patients
  const ownerPortalNav = buildDashboardNavItems({
    user_type: "doctor",
    can_manage_staff: true,
    can_manage_inventory: true,
    scope: "owner_portal",
  });
  assert.equal(ownerPortalNav.desktopNavItems.some((i) => i.id === "patients"), false);

  // All staff roles must exclude patients
  for (const role of ["Staff Doctor", "Receptionist", "Nurse", "Lab Technician", "Pharmacist"]) {
    const staffNav = buildDashboardNavItems({
      user_type: "staff",
      role,
      can_manage_staff: true,
      can_manage_inventory: true,
      scope: "tenant",
    });
    assert.equal(
      staffNav.desktopNavItems.some((i) => i.id === "patients"),
      false,
      `Staff role ${role} must not see Patients nav`
    );
  }

  const ownerHtml = renderToStaticMarkup(
    React.createElement(
      DashboardShell,
      {
        doctor: { id: "d1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor" },
        profile: null,
        activeTab: "patients",
        onTabChange: () => {},
        onLogout: () => {},
        enableAndroidBuild: false,
      },
      React.createElement("div", null, "content")
    )
  );
  assert.ok(ownerHtml.includes(">Patients<"), "Owner DashboardShell must render Patients label");

  const staffHtml = renderToStaticMarkup(
    React.createElement(
      DashboardShell,
      {
        doctor: { id: "s1", full_name: "Receptionist", onboarding_completed: true, auth_provider: "staff", user_type: "staff", role: "Receptionist" },
        profile: null,
        activeTab: "overview",
        onTabChange: () => {},
        onLogout: () => {},
        enableAndroidBuild: false,
      },
      React.createElement("div", null, "content")
    )
  );
  assert.equal(staffHtml.includes(">Patients<"), false, "Staff DashboardShell must omit Patients label");
});

await testCase("AC-4.2: app/dashboard/page.tsx lazy-loads PatientsTab, restores ?tab=patients&patient=<uuid>, safely parses invalid/null params, and redirects non-owners", async () => {
  assert.ok(
    dashboardPageSource.includes('dynamic(() => import("@/components/dashboard/patients/PatientsTab")'),
    "DashboardPage must lazy-load PatientsTab via next/dynamic"
  );
  assert.ok(
    dashboardPageSource.includes('"patients"'),
    "ALLOWED_DASHBOARD_TABS must include patients"
  );

  const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";

  const prevWindowBeforeTest = globalThis.window;
  const prevDocumentBeforeTest = globalThis.document;

  const withDashboardRealUrlState = async ({ initialSearch, doctorPayload }, runAssertions) => {
    const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();

    let currentHref = `https://clinic.test/dashboard${initialSearch}`;
    let historyStack = [{ state: null, url: `/dashboard${initialSearch}` }];
    let historyCursor = 0;
    const popListeners = new Set();

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    globalThis.window = {
      addEventListener: () => {},
      removeEventListener: () => {},
      location: {
        get href() {
          return currentHref;
        },
        get search() {
          return new URL(currentHref).search;
        },
      },
      history: {
        get state() {
          return historyStack[historyCursor]?.state ?? null;
        },
        replaceState(state, _title, url) {
          const nextUrl = String(url);
          currentHref = `https://clinic.test${nextUrl}`;
          historyStack[historyCursor] = { state, url: nextUrl };
        },
        pushState(state, _title, url) {
          const nextUrl = String(url);
          historyStack = historyStack.slice(0, historyCursor + 1);
          historyStack.push({ state, url: nextUrl });
          historyCursor = historyStack.length - 1;
          currentHref = `https://clinic.test${nextUrl}`;
        },
      },
    };
    globalThis.document = {
      addEventListener: () => {},
      removeEventListener: () => {},
      visibilityState: "visible",
    };

    try {
      // Load real useUrlTabState wired to our statefulReact + popstate bus
      const urlMod = { exports: {} };
      const urlRequire = (id) => {
        if (id === "react") return statefulReact;
        if (id === "@/lib/historyStack") {
          return {
            subscribeTabPopstate: (cb) => {
              popListeners.add(cb);
              return () => popListeners.delete(cb);
            },
          };
        }
        return nodeRequire(id);
      };
      new Function("exports", "require", "module", transpileCjs(urlTabStateSource))(
        urlMod.exports,
        urlRequire,
        urlMod
      );

      let patientsMountCount = 0;
      let latestPatientsProps = null;
      const PatientsStub = (props) => {
        patientsMountCount += 1;
        latestPatientsProps = props;
        return React.createElement("div", {
          "data-testid": "mounted-patients-tab",
          "data-patient-id": props.selectedPatientId || "",
        });
      };
      const OverviewStub = () => React.createElement("div", { "data-testid": "mounted-overview-tab" });

      let latestShellProps = null;
      const pageMod = { exports: {} };
      const pageRequire = (id) => {
        if (id === "react") return statefulReact;
        if (id === "lucide-react") return lucideReact;
        if (id === "next/navigation") return { useRouter: () => ({ replace: () => {}, push: () => {} }) };
        if (id === "next/dynamic") {
          return (loader) => (loader.toString().includes("PatientsTab") ? PatientsStub : () => null);
        }
        if (id === "@/lib/api") {
          return {
            ...api,
            ApiError: class ApiError extends Error {},
            buildApexDomainUrl: (p) => p,
            clearLegacyAuthStorage: () => {},
            getCurrentDoctor: async () => doctorPayload,
            getDoctorProfile: async () => null,
            getDoctorAppointments: async () => ({ items: [], total: 0 }),
            logoutSession: async () => {},
            subscribeToAuthSessionChanges: () => () => {},
            subscribeToForbiddenResponses: () => () => {},
          };
        }
        if (id === "@/lib/logger") return { logger: fakeLogger };
        if (id === "@/lib/historyStack") return { resetOverlayStack: () => {} };
        if (id === "@/hooks/useUrlTabState") return urlMod.exports;
        if (id === "@/components/dashboard/DashboardShell") {
          return {
            __esModule: true,
            default: (props) => {
              latestShellProps = props;
              return React.createElement("div", null, props.children);
            },
          };
        }
        if (id === "@/components/dashboard/OverviewTab") return { __esModule: true, default: OverviewStub };
        if (id === "@/components/ui/ErrorBoundary") return { __esModule: true, default: ({ children }) => children };
        if (id === "@/components/ui/Toast") return { __esModule: true, default: () => null };
        return nodeRequire(id);
      };
      new Function("exports", "require", "module", transpileCjs(dashboardPageSource))(
        pageMod.exports,
        pageRequire,
        pageMod
      );
      const DashboardPage = pageMod.exports.default;

      let tree = await renderCycle(() => DashboardPage());
      let html = renderToStaticMarkup(tree);

      const triggerPopstate = async (delta) => {
        historyCursor = Math.max(0, Math.min(historyStack.length - 1, historyCursor + delta));
        const entry = historyStack[historyCursor];
        currentHref = `https://clinic.test${entry.url}`;
        for (const cb of popListeners) {
          cb({ state: entry.state });
        }
        tree = await renderCycle(() => DashboardPage());
        html = renderToStaticMarkup(tree);
      };

      const switchTab = async (tab) => {
        latestShellProps.onTabChange(tab);
        tree = await renderCycle(() => DashboardPage());
        html = renderToStaticMarkup(tree);
      };

      const selectPatient = async (pid) => {
        latestPatientsProps.onSelectPatient(pid);
        tree = await renderCycle(() => DashboardPage());
        html = renderToStaticMarkup(tree);
      };

      return await runAssertions({
        getHtml: () => html,
        getHref: () => currentHref,
        getShellTab: () => latestShellProps?.activeTab,
        getPatientsProps: () => latestPatientsProps,
        getPatientsMountCount: () => patientsMountCount,
        switchTab,
        selectPatient,
        triggerPopstate,
      });
    } finally {
      cleanupEffects();
      globalThis.window = prevWindow;
      globalThis.document = prevDocument;
    }
  };

  // 1. Owner loads ?tab=patients&patient=<uuid> -> restored cleanly & 2/3. switchTab + popstate keep window/document live
  await withDashboardRealUrlState(
    {
      initialSearch: `?tab=patients&patient=${VALID_UUID}`,
      doctorPayload: {
        id: "doc-1",
        full_name: "Dr. Owner",
        onboarding_completed: true,
        auth_provider: "email",
        user_type: "doctor",
      },
    },
    async (ownerHarness) => {
      assert.equal(ownerHarness.getShellTab(), "patients");
      assert.equal(ownerHarness.getPatientsProps()?.selectedPatientId, VALID_UUID);
      assert.ok(ownerHarness.getHref().includes(`tab=patients`));
      assert.ok(ownerHarness.getHref().includes(`patient=${VALID_UUID}`));

      // 2. Navigating away to appointment clears ?patient= via replaceState
      await ownerHarness.switchTab("appointment");
      assert.equal(ownerHarness.getShellTab(), "appointment");
      assert.equal(new URL(ownerHarness.getHref()).searchParams.get("patient"), null);
      assert.equal(new URL(ownerHarness.getHref()).searchParams.get("tab"), "appointment");

      // 3. Browser Back restores ?tab=patients&patient=<uuid>, Forward restores appointment without "null"
      await ownerHarness.triggerPopstate(-1);
      assert.equal(ownerHarness.getShellTab(), "patients");
      assert.equal(ownerHarness.getPatientsProps()?.selectedPatientId, VALID_UUID);

      await ownerHarness.triggerPopstate(1);
      assert.equal(ownerHarness.getShellTab(), "appointment");
      assert.equal(new URL(ownerHarness.getHref()).searchParams.get("patient"), null);
    }
  );

  // 4. Invalid / "null" patient param safely resolves to null
  for (const invalidSearch of ["?tab=patients&patient=not-a-uuid", "?tab=patients&patient=null"]) {
    await withDashboardRealUrlState(
      {
        initialSearch: invalidSearch,
        doctorPayload: {
          id: "doc-1",
          full_name: "Dr. Owner",
          onboarding_completed: true,
          auth_provider: "email",
          user_type: "doctor",
        },
      },
      async (badParamHarness) => {
        assert.equal(badParamHarness.getShellTab(), "patients");
        assert.equal(badParamHarness.getPatientsProps()?.selectedPatientId, null);
        assert.equal(new URL(badParamHarness.getHref()).searchParams.get("patient"), null);
      }
    );
  }

  // 5. Staff user manually navigating to ?tab=patients&patient=<uuid> is redirected to overview & never mounts PatientsTab
  await withDashboardRealUrlState(
    {
      initialSearch: `?tab=patients&patient=${VALID_UUID}`,
      doctorPayload: {
        id: "staff-1",
        full_name: "Receptionist",
        onboarding_completed: true,
        auth_provider: "staff",
        user_type: "staff",
        role: "Receptionist",
      },
    },
    async (staffHarness) => {
      assert.equal(staffHarness.getShellTab(), "overview");
      assert.equal(staffHarness.getPatientsMountCount(), 0);
      assert.equal(new URL(staffHarness.getHref()).searchParams.get("patient"), null);
      assert.ok(staffHarness.getHtml().includes("mounted-overview-tab"));
    }
  );

  assert.equal(globalThis.window, prevWindowBeforeTest);
  assert.equal(globalThis.document, prevDocumentBeforeTest);
});

await testCase("AC-4.3: PatientsTable enforces fixed-width 100% layout, semantic badges, and empty states", () => {
  const PatientsTable = loadPatientsTable(React, patientUtils);

  const populatedHtml = renderToStaticMarkup(
    React.createElement(PatientsTable, {
      patients: [
        {
          id: "p1",
          patient_code: "PT-0001",
          full_name: "Aarav Sharma With Very Long Name That Must Truncate",
          phone: "+919876543210",
          gender: "Male",
          age_years: 34,
          allergies_status: "RECORDED",
          allergies: ["Penicillin", "Dust"],
          chronic_conditions: ["Diabetes"],
          is_active: true,
          last_visit_date: "2026-12-20",
          has_open_draft: true,
          total_visits: 3,
          created_at: "2026-12-01T10:00:00Z",
        },
        {
          id: "p2",
          patient_code: "PT-0002",
          full_name: "Priya Nair",
          phone: "+919999988888",
          gender: "Female",
          age_years: 28,
          allergies_status: "NKDA",
          allergies: [],
          chronic_conditions: [],
          is_active: false,
          last_visit_date: null,
          has_open_draft: false,
          total_visits: 0,
          created_at: "2026-12-02T10:00:00Z",
        },
      ],
      loading: false,
      hasActiveFilters: false,
      onOpenChart: () => {},
      onClearFilters: () => {},
      onOpenNewPatient: () => {},
    })
  );

  assert.ok(populatedHtml.includes("overflow-x-hidden"));
  assert.ok(populatedHtml.includes("table-fixed w-full"));
  for (const w of ["w-[11%]", "w-[28%]", "w-[16%]", "w-[12%]", "w-[15%]", "w-[18%]"]) {
    assert.ok(populatedHtml.includes(w), `PatientsTable missing column width ${w}`);
  }
  assert.ok(populatedHtml.includes("PT-0001"));
  assert.ok(populatedHtml.includes("Open Draft"));
  assert.ok(populatedHtml.includes("Inactive"));
  assert.ok(populatedHtml.includes("NKDA"));
  assert.ok(populatedHtml.includes("Open Chart"));

  const emptyFilterHtml = renderToStaticMarkup(
    React.createElement(PatientsTable, {
      patients: [],
      loading: false,
      hasActiveFilters: true,
      onOpenChart: () => {},
      onClearFilters: () => {},
      onOpenNewPatient: () => {},
    })
  );
  assert.ok(emptyFilterHtml.includes("No matching patients"));
  assert.ok(emptyFilterHtml.includes("Clear Filters"));
});

await testCase("AC-4.3: PatientsTab renders KPI cards, search/filter pills, directory rows, and chart view slot", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  let listCalls = 0;
  const listSignals = [];
  let holdPending = false;
  const pendingResolvers = [];
  const sampleDirectoryResponse = {
    items: [
      {
        id: "550e8400-e29b-41d4-a716-446655440000",
        patient_code: "PT-0007",
        full_name: "Rohan Verma",
        phone: "+919811122233",
        gender: "Male",
        age_years: 41,
        allergies_status: "UNASSESSED",
        allergies: [],
        chronic_conditions: [],
        is_active: true,
        last_visit_date: "2026-12-23",
        has_open_draft: false,
        total_visits: 2,
        created_at: "2026-12-01T10:00:00Z",
      },
    ],
    page: 1,
    page_size: 25,
    total: 1,
    stats: { total_patients: 14, visits_today: 4, open_drafts_count: 2 },
  };
  const mockApi = {
    ...api,
    listPatients: (_params, opts) => {
      listCalls += 1;
      if (opts?.signal) listSignals.push(opts.signal);
      if (holdPending) {
        return new Promise((resolve) => pendingResolvers.push(() => resolve(sampleDirectoryResponse)));
      }
      return Promise.resolve(sampleDirectoryResponse);
    },
    lookupPatients: async () => ({ items: [], has_exact_duplicate: false }),
    createPatient: async () => ({}),
  };

  try {
    const PatientsTab = loadPatientsTab(statefulReact, mockApi, patientUtils);
    const selectedIds = [];
    const renderTab = () =>
      PatientsTab({
        doctor: { id: "d1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor" },
        selectedPatientId: null,
        onSelectPatient: (id) => selectedIds.push(id),
      });
    let tree = await renderCycle(renderTab);
    const html = renderToStaticMarkup(tree);
    assert.ok(listCalls >= 1);
    assert.equal(listSignals.length, 1);
    assert.ok(html.includes("Total Patients"));
    assert.ok(html.includes("Visits Today"));
    assert.ok(html.includes("Active Drafts"));
    assert.ok(html.includes("Open Drafts"));
    assert.ok(html.includes("Inactive"));
    assert.ok(html.includes("PT-0007"));
    assert.ok(html.includes("Rohan Verma"));

    // Changing filter pill aborts in-flight prior fetch controller and starts a fresh request
    holdPending = true;
    const openDraftsBtn = findElements(
      tree,
      (el) => el.type === "button" && renderToStaticMarkup(el).includes("Open Drafts")
    )[0];
    assert.ok(openDraftsBtn);
    openDraftsBtn.props.onClick();
    tree = await renderCycle(renderTab);
    assert.equal(listSignals.length, 2);
    assert.equal(listSignals[1].aborted, false);

    const inactiveBtn = findElements(
      tree,
      (el) => el.type === "button" && renderToStaticMarkup(el).includes("Inactive")
    )[0];
    assert.ok(inactiveBtn);
    inactiveBtn.props.onClick();
    tree = await renderCycle(renderTab);
    assert.equal(listSignals.length, 3);
    assert.equal(listSignals[1].aborted, true, "Superseded in-flight directory fetch must abort");
    assert.equal(listSignals[2].aborted, false);

    // Chart slot when selectedPatientId is set
    const { statefulReact: react2, renderCycle: render2, cleanupEffects: cleanup2 } = createStatefulReactHarness();
    try {
      const PatientsTab2 = loadPatientsTab(react2, mockApi, patientUtils);
      const chartTree = await render2(() =>
        PatientsTab2({
          doctor: { id: "d1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor" },
          selectedPatientId: "550e8400-e29b-41d4-a716-446655440000",
          onSelectPatient: (id) => selectedIds.push(id),
        })
      );
      const chartHtml = renderToStaticMarkup(chartTree);
      assert.ok(chartHtml.includes("patient-chart-slot"));
      assert.ok(chartHtml.includes("Back to Patients Directory"));
    } finally {
      cleanup2();
    }
  } finally {
    cleanupEffects();
  }
  assert.equal(listSignals[2].aborted, true, "Unmounting PatientsTab must abort active directory fetch");
  pendingResolvers.forEach((resolve) => resolve());
});

await testCase("AC-4.3: NewPatientModal validates inputs, enforces allergy invariant, surfaces duplicate warning, and submits", async () => {
  const { statefulReact, renderCycle, cleanupEffects } = createStatefulReactHarness();
  let createdPayloads = [];
  let createdCallbacks = [];
  let lookupCalls = 0;
  const mockApi = {
    ...api,
    lookupPatients: async () => {
      lookupCalls += 1;
      return {
        items: [
          {
            id: "existing-1",
            patient_code: "PT-0001",
            full_name: "Aarav Sharma",
            phone: "+919876543210",
          },
        ],
        has_exact_duplicate: true,
      };
    },
    createPatient: async (payload) => {
      createdPayloads.push(payload);
      return {
        id: "new-patient-1",
        tenant_id: "t1",
        doctor_id: "d1",
        patient_code: "PT-0008",
        ...payload,
        allergies: payload.allergies || [],
        chronic_conditions: payload.chronic_conditions || [],
        is_active: true,
        created_at: "2026-12-24T00:00:00Z",
        updated_at: "2026-12-24T00:00:00Z",
        total_visits: 0,
        has_open_draft: false,
        can_edit_demographics: true,
        can_edit_clinical_background: true,
        can_view_timeline: true,
        can_deactivate: true,
      };
    },
  };

  try {
    const NewPatientModal = loadNewPatientModal(statefulReact, mockApi, patientUtils);
    const renderModal = () =>
      NewPatientModal({
        isOpen: true,
        onClose: () => {},
        onCreated: (patient, opts) => createdCallbacks.push({ patient, opts }),
        onOpenExistingPatient: () => {},
      });

    let tree = await renderCycle(renderModal);
    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes("Register New Patient"));
    assert.ok(html.includes("Allergy Status"));
    assert.ok(html.includes("UNASSESSED"));
    assert.ok(html.includes("NKDA"));
    assert.ok(html.includes("RECORDED"));

    // Fill form inputs and trigger submit
    const inputs = findElements(tree, (el) => el.type === "input");
    const nameInput = inputs.find((el) => el.props.placeholder === "e.g. Aarav Sharma");
    const phoneInput = inputs.find((el) => el.props.placeholder === "+91 98765 43210");
    assert.ok(nameInput && phoneInput);

    nameInput.props.onChange({ target: { value: "Aarav Sharma" } });
    phoneInput.props.onChange({ target: { value: "123" } }); // invalid phone
    tree = await renderCycle(renderModal);

    const formEl = findElements(tree, (el) => el.type === "form")[0];
    await formEl.props.onSubmit({ preventDefault: () => {} });
    tree = await renderCycle(renderModal);
    assert.ok(renderToStaticMarkup(tree).includes("Enter a valid phone number"));
    assert.equal(createdPayloads.length, 0);

    // Valid phone + RECORDED allergy -> switching to NKDA clears allergies
    const phoneInput2 = findElements(tree, (el) => el.type === "input").find(
      (el) => el.props.placeholder === "+91 98765 43210"
    );
    const allergySelect = findElements(tree, (el) => el.type === "select").find(
      (el) => el.props["aria-label"] === "Allergy Status"
    );
    phoneInput2.props.onChange({ target: { value: "+91 98765 43210" } });
    allergySelect.props.onChange({ target: { value: "RECORDED" } });
    tree = await renderCycle(renderModal);

    // Wait for 300ms duplicate lookup debounce timer and verify soft-duplicate banner renders
    await new Promise((r) => setTimeout(r, 350));
    tree = await renderCycle(renderModal);
    assert.ok(lookupCalls >= 1, "Expected debounced lookupPatients to execute");
    const dupHtml = renderToStaticMarkup(tree);
    assert.ok(dupHtml.includes("Possible duplicate patient found"), "Duplicate warning banner must render");
    assert.ok(dupHtml.includes("Open PT-0001"), "Duplicate banner must link existing patient");

    const allergyChipList = findElements(
      tree,
      (el) => typeof el.type === "function" && String(el.props?.placeholder || "").includes("Penicillin")
    )[0];
    assert.ok(allergyChipList);
    allergyChipList.props.onInputChange("Penicillin");
    allergyChipList.props.onAdd();
    tree = await renderCycle(renderModal);
    assert.ok(renderToStaticMarkup(tree).includes("Penicillin"));

    const allergySelect2 = findElements(tree, (el) => el.type === "select").find(
      (el) => el.props["aria-label"] === "Allergy Status"
    );
    allergySelect2.props.onChange({ target: { value: "NKDA" } });
    tree = await renderCycle(renderModal);

    const formEl2 = findElements(tree, (el) => el.type === "form")[0];
    await formEl2.props.onSubmit({ preventDefault: () => {} });
    tree = await renderCycle(renderModal);

    assert.equal(createdPayloads.length, 1);
    assert.equal(createdPayloads[0].allergies_status, "NKDA");
    assert.deepEqual(createdPayloads[0].allergies, []);
    assert.equal(createdCallbacks[0].opts.openChart, true);
  } finally {
    cleanupEffects();
  }
});

await testCase("AC-4.3: Phase 4 patient directory files pass SSOT brand & palette rules", () => {
  const HARDCODED_PALETTE_RE = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const HARDCODED_HEX_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const HARDCODED_BRAND_RE = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

  for (const rel of [
    "components/dashboard/patients/PatientsTab.tsx",
    "components/dashboard/patients/PatientsTable.tsx",
    "components/dashboard/patients/NewPatientModal.tsx",
    "components/dashboard/patients/PatientTagChipInput.tsx",
  ]) {
    assert.ok(ssotSource.includes(`"${rel}"`), `${rel} must be registered in test_subdomain_config_ssot.mjs`);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(src.match(HARDCODED_PALETTE_RE), null, `${rel} uses off-theme palette`);
    assert.equal(src.match(HARDCODED_HEX_RE), null, `${rel} uses raw hex color`);
    assert.equal(src.match(HARDCODED_BRAND_RE), null, `${rel} hardcodes brand literal`);
  }
  for (const modFile of [
    "components/dashboard/patients/PatientsTab.tsx",
    "components/dashboard/patients/NewPatientModal.tsx",
  ]) {
    const lineCount = fs.readFileSync(path.join(root, modFile), "utf8").split(/\r?\n/).length;
    assert.ok(lineCount <= 350, `${modFile} must stay <= 350 lines (got ${lineCount})`);
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
