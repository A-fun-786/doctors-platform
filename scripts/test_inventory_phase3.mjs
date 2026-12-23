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
const staffUtilsSource = fs.readFileSync(path.join(root, "lib/staffUtils.ts"), "utf8");
const dashboardShellSource = fs.readFileSync(
  path.join(root, "components/dashboard/DashboardShell.tsx"),
  "utf8"
);
const dashboardSidebarSource = fs.readFileSync(
  path.join(root, "components/dashboard/DashboardSidebar.tsx"),
  "utf8"
);
const dashboardPageSource = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");
const portalCardSource = fs.readFileSync(
  path.join(root, "components/dashboard/PortalLoginAccessCard.tsx"),
  "utf8"
);
const staffTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/StaffTab.tsx"),
  "utf8"
);
const inventoryTabSource = fs.readFileSync(
  path.join(root, "components/dashboard/inventory/InventoryTab.tsx"),
  "utf8"
);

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

function loadStaffUtils(apiMod) {
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "./api" || id === "@/lib/api") return apiMod;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(staffUtilsSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function loadPortalLoginAccessCard(apiMod, staffUtilsMod) {
  const mod = { exports: {} };
  const fakeApi = {
    ...apiMod,
    getClientTenantBaseDomain: () => "clinic.test",
    buildClinicSubdomainUrl: (slug, p = "/") => `https://${slug}.clinic.test${p}`,
  };
  const sandboxRequire = (id) => {
    if (id === "@/lib/staffUtils") return staffUtilsMod;
    if (id === "@/lib/api") return fakeApi;
    if (id === "lucide-react") return lucideReact;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(portalCardSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports.default;
}

function loadDashboardShell(apiMod) {
  const mod = { exports: {} };
  const StubComp = () => null;
  const sandboxRequire = (id) => {
    if (id === "@/lib/api") return apiMod;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/components/brand/BrandLogo") return { __esModule: true, default: StubComp };
    if (id === "@/components/ui/MobileTopBar") return { MobileTopBar: StubComp };
    if (id === "./UserAvatar") return { __esModule: true, default: StubComp };
    if (id === "@/hooks/useBackOverlay") return { useBackOverlay: () => {} };
    if (id === "./DashboardSidebar") {
      const sidebarMod = { exports: {} };
      const sidebarFn = new Function("exports", "require", "module", transpileCjs(dashboardSidebarSource));
      sidebarFn(sidebarMod.exports, sandboxRequire, sidebarMod);
      return sidebarMod.exports;
    }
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

const api = loadApiModule();
const staffUtils = loadStaffUtils(api);
const PortalLoginAccessCard = loadPortalLoginAccessCard(api, staffUtils);
const DashboardShellMod = loadDashboardShell(api);
const DashboardShell = DashboardShellMod.default;
const { buildDashboardNavItems } = DashboardShellMod;

let passed = 0;
let total = 0;

async function check(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

await check("hasInventoryAccess handles owner, permitted staff, unpermitted staff, and owner_portal scope", () => {
  assert.equal(api.hasInventoryAccess(null), false);
  assert.equal(api.hasInventoryAccess(undefined), false);
  assert.equal(api.hasInventoryAccess({ user_type: "doctor" }), true);
  assert.equal(api.hasInventoryAccess({ user_type: "doctor", scope: "tenant" }), true);
  assert.equal(api.hasInventoryAccess({ user_type: "doctor", scope: "owner_portal" }), false);
  assert.equal(api.hasInventoryAccess({ user_type: "staff", can_manage_inventory: true }), true);
  assert.equal(api.hasInventoryAccess({ user_type: "staff", can_manage_inventory: false }), false);
  assert.equal(api.hasInventoryAccess({ user_type: "staff" }), false);
});

await check("DashboardShell nav visibility & rendered markup match inventory permissions", () => {
  const ownerNav = buildDashboardNavItems({
    user_type: "doctor",
    can_manage_staff: true,
    can_manage_inventory: false,
  });
  assert.ok(ownerNav.desktopNavItems.some((item) => item.id === "inventory"));

  const permittedStaffNav = buildDashboardNavItems({
    user_type: "staff",
    can_manage_staff: false,
    can_manage_inventory: true,
  });
  assert.ok(permittedStaffNav.desktopNavItems.some((item) => item.id === "inventory"));

  const unpermittedStaffNav = buildDashboardNavItems({
    user_type: "staff",
    can_manage_staff: true,
    can_manage_inventory: false,
  });
  assert.equal(unpermittedStaffNav.desktopNavItems.some((item) => item.id === "inventory"), false);

  const permittedHtml = renderToStaticMarkup(
    React.createElement(
      DashboardShell,
      {
        doctor: {
          id: "s1",
          full_name: "Staff Inventory",
          onboarding_completed: true,
          auth_provider: "staff",
          user_type: "staff",
          can_manage_inventory: true,
        },
        profile: null,
        activeTab: "inventory",
        onTabChange: () => {},
        onLogout: () => {},
        enableAndroidBuild: false,
      },
      React.createElement("div", null, "content")
    )
  );
  assert.ok(permittedHtml.includes("Inventory"));

  const unpermittedHtml = renderToStaticMarkup(
    React.createElement(
      DashboardShell,
      {
        doctor: {
          id: "s2",
          full_name: "Staff Regular",
          onboarding_completed: true,
          auth_provider: "staff",
          user_type: "staff",
          can_manage_inventory: false,
        },
        profile: null,
        activeTab: "overview",
        onTabChange: () => {},
        onLogout: () => {},
        enableAndroidBuild: false,
      },
      React.createElement("div", null, "content")
    )
  );
  assert.equal(unpermittedHtml.includes(">Inventory<"), false);
});

await check("app/dashboard/page.tsx dynamically imports InventoryTab and redirects unauthorized ?tab=inventory", async () => {
  assert.ok(
    dashboardPageSource.includes('import("@/components/dashboard/inventory/InventoryTab")'),
    "DashboardPage must dynamically import InventoryTab"
  );

  const runDashboardHarness = async (doctorPayload, initialTab = "inventory") => {
    const hooks = [];
    let hookIdx = 0;
    let pendingEffects = [];
    let stateChanged = false;
    let activeTabState = initialTab;
    const setTabCalls = [];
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

    const mod = { exports: {} };
    const InventoryStub = () => React.createElement("div", { "data-testid": "mounted-inventory-tab" });
    const OverviewStub = () => React.createElement("div", { "data-testid": "mounted-overview-tab" });
    const sandboxRequire = (id) => {
      if (id === "react") return statefulReact;
      if (id === "lucide-react") return lucideReact;
      if (id === "next/navigation") return { useRouter: () => ({ replace: () => {}, push: () => {} }) };
      if (id === "next/dynamic") {
        return (loader) => (loader.toString().includes("InventoryTab") ? InventoryStub : () => null);
      }
      if (id === "@/lib/api") {
        return {
          ...api,
          ApiError: class ApiError extends Error {
            constructor(msg, status) {
              super(msg);
              this.status = status;
            }
          },
          buildApexDomainUrl: (p) => p,
          clearLegacyAuthStorage: () => {},
          getCurrentDoctor: async () => doctorPayload,
          getDoctorProfile: async () => null,
          logoutSession: async () => {},
          subscribeToAuthSessionChanges: () => () => {},
          subscribeToForbiddenResponses: () => () => {},
        };
      }
      if (id === "@/lib/logger") {
        return {
          logger: { setUserContext: () => {}, info: () => {}, warn: () => {}, debug: () => {}, action: () => {}, error: () => {} },
        };
      }
      if (id === "@/lib/historyStack") return { resetOverlayStack: () => {} };
      if (id === "@/hooks/useUrlTabState") {
        return {
          useUrlTabState: () => [
            activeTabState,
            (next) => { activeTabState = next; },
            (next) => {
              if (activeTabState !== next) {
                activeTabState = next;
                setTabCalls.push(next);
                stateChanged = true;
              }
            },
          ],
        };
      }
      if (id === "@/components/dashboard/DashboardShell") {
        return {
          __esModule: true,
          default: ({ children }) => React.createElement("div", { "data-testid": "mounted-shell" }, children),
        };
      }
      if (id === "@/components/dashboard/OverviewTab") return { __esModule: true, default: OverviewStub };
      if (id === "@/components/ui/ErrorBoundary") return { __esModule: true, default: ({ children }) => children };
      if (id === "@/components/ui/Toast") return { __esModule: true, default: () => null };
      return nodeRequire(id);
    };

    const prevDocument = globalThis.document;
    globalThis.document = {
      addEventListener: () => {},
      removeEventListener: () => {},
      visibilityState: "visible",
    };
    try {
      const fn = new Function("exports", "require", "module", transpileCjs(dashboardPageSource));
      fn(mod.exports, sandboxRequire, mod);
      const DashboardPage = mod.exports.default;

      let tree;
      const runPass = async () => {
        for (let pass = 0; pass < 6; pass++) {
          hookIdx = 0;
          pendingEffects = [];
          stateChanged = false;
          tree = DashboardPage();
          for (const item of pendingEffects) {
            if (typeof item.cleanup === "function") item.cleanup();
            const cleanup = item.effect();
            hooks[item.idx] = { deps: item.deps, cleanup };
          }
          await Promise.resolve();
          await Promise.resolve();
          if (!stateChanged) break;
        }
      };

      await runPass();
      await runPass();
      const html = renderToStaticMarkup(tree);
      return { html, activeTab: activeTabState, setTabCalls };
    } finally {
      globalThis.document = prevDocument;
    }
  };

  // Unpermitted staff visiting ?tab=inventory must redirect to overview and never render InventoryTab
  const denied = await runDashboardHarness({
    id: "s-denied",
    full_name: "Staff Denied",
    onboarding_completed: true,
    auth_provider: "staff",
    user_type: "staff",
    can_manage_inventory: false,
  });
  assert.equal(denied.activeTab, "overview");
  assert.ok(denied.setTabCalls.includes("overview"));
  assert.equal(denied.html.includes("mounted-inventory-tab"), false);
  assert.equal(denied.html.includes("mounted-overview-tab"), true);

  // Permitted staff visiting ?tab=inventory stays on inventory and renders InventoryTab
  const allowed = await runDashboardHarness({
    id: "s-allowed",
    full_name: "Staff Allowed",
    onboarding_completed: true,
    auth_provider: "staff",
    user_type: "staff",
    can_manage_inventory: true,
  });
  assert.equal(allowed.activeTab, "inventory");
  assert.equal(allowed.setTabCalls.length, 0);
  assert.equal(allowed.html.includes("mounted-inventory-tab"), true);
});

await check("Inventory API client helpers call expected endpoints, forward Idempotency-Key, and never retry mutations", async () => {
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || "GET", headers: init.headers || {} });
    const status = String(url).includes("/stock/receive") && calls.filter((c) => c.url.includes("/stock/receive")).length === 2 ? 500 : 200;
    return new Response(JSON.stringify({ items: [], total: 0, page: 1, page_size: 20 }), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await api.getInventoryCatalogue({ q: "para", category: "Medicines", page: 2, page_size: 10 });
    await api.getInventorySummary();
    await api.getInventoryItems({ search: "tab", stock_status: "LOW_STOCK", include_inactive: true });
    await api.createInventoryItem({ name: "Paracetamol", category: "Medicines", unit: "Strip" });
    await api.getInventoryItem("item-1");
    await api.updateInventoryItem("item-1", { is_active: false });
    await api.deleteInventoryItem("item-1");
    await api.receiveInventoryStock({ item_id: "item-1", quantity: 10 }, "idem-receive-1");
    await api.adjustInventoryStock(
      { item_id: "item-1", transaction_type: "DAMAGED_STOCK", quantity_delta: -2, reason: "Damaged" },
      "idem-adjust-1"
    );
    await api.getInventoryItemBatches("item-1", { include_empty: true });
    await api.getInventoryItemTransactions("item-1", { transaction_type: "STOCK_RECEIVED", page: 2, page_size: 25 });
    await api.getInventoryTransactions({ item_id: "item-1", transaction_type: "STOCK_RECEIVED" });

    assert.equal(calls[0].method, "GET");
    assert.ok(calls[0].url.includes("/api/v1/inventory/catalogue?"));
    assert.ok(calls[1].url.endsWith("/api/v1/inventory/summary"));
    assert.ok(calls[2].url.includes("include_inactive=true"));
    assert.equal(calls[3].method, "POST");
    assert.equal(calls[5].method, "PATCH");
    assert.equal(calls[6].method, "DELETE");
    assert.equal(calls[7].headers["Idempotency-Key"], "idem-receive-1");
    assert.equal(calls[8].headers["Idempotency-Key"], "idem-adjust-1");
    assert.ok(calls[9].url.includes("/api/v1/inventory/items/item-1/batches?include_empty=true"));
    assert.ok(calls[10].url.includes("/api/v1/inventory/items/item-1/transactions?"));
    assert.ok(calls[10].url.includes("page=2"));
    assert.ok(calls[11].url.includes("/api/v1/inventory/transactions?"));

    // Confirm mutation never auto-retries on 500
    let receive500Calls = 0;
    await assert.rejects(async () => {
      receive500Calls = calls.length;
      await api.receiveInventoryStock({ item_id: "item-1", quantity: 5 }, "idem-receive-500");
    });
    assert.equal(calls.length - receive500Calls, 1, "POST mutation must not auto-retry");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

await check("PortalLoginAccessCard renders Inventory Management Access switch and disabled-login guidance", () => {
  const noop = () => {};
  const offHtml = renderToStaticMarkup(
    React.createElement(PortalLoginAccessCard, {
      mode: "add",
      canLogin: false,
      onToggleCanLogin: noop,
      canManageInventory: false,
      onToggleCanManageInventory: noop,
      username: "",
      onUsernameChange: noop,
      fullName: "Priya Nair",
    })
  );
  assert.ok(offHtml.includes("Inventory Management Access"));
  assert.ok(offHtml.includes('aria-label="Inventory Management Access"'));
  assert.ok(offHtml.includes("inventory-login-required-note"));
  assert.ok(offHtml.includes("Requires Portal Login Access above"));

  const warnHtml = renderToStaticMarkup(
    React.createElement(PortalLoginAccessCard, {
      mode: "edit",
      canLogin: false,
      onToggleCanLogin: noop,
      canManageInventory: true,
      onToggleCanManageInventory: noop,
      username: "",
      onUsernameChange: noop,
      fullName: "Priya Nair",
    })
  );
  assert.ok(warnHtml.includes("Portal Login Access is currently disabled."));
  assert.ok(warnHtml.includes("bg-amber-50"));
});

await check("StaffTab wires can_manage_inventory, renders Inventory Access badge, and staffUtils detects dirty edits", () => {
  assert.ok(staffTabSource.includes("can_manage_inventory: staffForm.can_manage_inventory"));
  assert.ok(staffTabSource.includes("can_manage_inventory: Boolean(editingStaff.can_manage_inventory)"));
  assert.ok(staffTabSource.includes("Inventory Access"));
  assert.ok(staffTabSource.includes('data-testid="staff-inventory-access-badge"'));

  const original = {
    id: "1",
    full_name: "Priya",
    role: "Pharmacist",
    speciality: "",
    phone: "",
    email: "",
    status: "active",
    employment_type: "full_time",
    base_salary_paise: 0,
    emergency_contact: "",
    notes: "",
    can_login: true,
    can_manage_inventory: false,
    username: "priya",
  };
  assert.equal(staffUtils.isStaffMemberDirty(original, original, "", ""), false);
  assert.equal(
    staffUtils.isStaffMemberDirty({ ...original, can_manage_inventory: true }, original, "", ""),
    true
  );

  // New InventoryTab placeholder complies with palette/brand SSOT
  assert.equal(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/.test(inventoryTabSource), false);
  assert.equal(
    /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/.test(inventoryTabSource),
    false
  );
});

await check("TC-2.8: STAFF_ROLE_OPTIONS includes Pharmacist and inventory RBAC helpers match Phase 2 boundaries", () => {
  assert.deepEqual([...staffUtils.STAFF_ROLE_OPTIONS], [
    "Doctor",
    "Pharmacist",
    "Nurse",
    "Receptionist",
    "Other",
  ]);
  assert.equal(api.isDoctorRole("Pharmacist"), false);
  assert.equal(api.isDoctorRole("Senior Pharmacist"), false);

  assert.equal(api.isPharmacistRole("Pharmacist"), true);
  assert.equal(api.isPharmacistRole("Senior Pharmacist"), true);
  assert.equal(api.isPharmacistRole("  pharmacist  "), true);
  assert.equal(api.isPharmacistRole("Receptionist"), false);
  assert.equal(api.isPharmacistRole("Nurse"), false);
  assert.equal(api.isPharmacistRole("Doctor"), false);
  assert.equal(api.isPharmacistRole(""), false);
  assert.equal(api.isPharmacistRole(null), false);
  assert.equal(api.isPharmacistRole(undefined), false);

  assert.equal(api.isInventoryOwner(null), false);
  assert.equal(api.isInventoryOwner(undefined), false);
  assert.equal(api.isInventoryOwner({ user_type: "doctor" }), true);
  assert.equal(api.isInventoryOwner({ user_type: "doctor", scope: "tenant" }), true);
  assert.equal(api.isInventoryOwner({ user_type: "doctor", scope: "owner_portal" }), false);
  assert.equal(
    api.isInventoryOwner({ user_type: "staff", role: "Pharmacist", can_manage_inventory: true }),
    false
  );

  assert.equal(api.canDispatchInventory(null), false);
  assert.equal(api.canDispatchInventory(undefined), false);
  assert.equal(api.canDispatchInventory({ user_type: "doctor" }), true);
  assert.equal(api.canDispatchInventory({ user_type: "doctor", scope: "tenant" }), true);
  assert.equal(api.canDispatchInventory({ user_type: "doctor", scope: "owner_portal" }), false);

  assert.equal(
    api.canDispatchInventory({
      user_type: "staff",
      role: "Pharmacist",
      can_manage_inventory: true,
      scope: "tenant",
    }),
    true
  );
  assert.equal(
    api.canDispatchInventory({
      user_type: "staff",
      role: "  Senior Pharmacist ",
      can_manage_inventory: true,
    }),
    true
  );
  assert.equal(
    api.canDispatchInventory({
      user_type: "staff",
      role: "Pharmacist",
      can_manage_inventory: false,
      scope: "tenant",
    }),
    false
  );
  assert.equal(
    api.canDispatchInventory({
      user_type: "staff",
      role: "Pharmacist",
      can_manage_inventory: true,
      scope: "owner_portal",
    }),
    false
  );
  for (const nonPharmRole of ["Receptionist", "Nurse", "Doctor", "", null, undefined]) {
    assert.equal(
      api.canDispatchInventory({
        user_type: "staff",
        role: nonPharmRole,
        can_manage_inventory: true,
        scope: "tenant",
      }),
      false
    );
    assert.equal(
      api.canDispatchInventory({
        user_type: "staff",
        role: nonPharmRole,
        can_manage_inventory: false,
        scope: "tenant",
      }),
      false
    );
  }
});

console.log(`Phase 3 Scorecard: ${passed}/${total} checks passed`);
