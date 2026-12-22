import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();

function loadTsModule(relPath, mocks = {}) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected import "${id}" in ${relPath}`);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

function createFakeWindow() {
  const listeners = new Map();
  const historyEntries = [{ state: { __NA: true }, url: "/dashboard" }];
  let cursor = 0;

  const fakeWindow = {
    history: {
      get state() {
        return historyEntries[cursor].state;
      },
      pushState(state, _title, url = "") {
        historyEntries.splice(cursor + 1);
        historyEntries.push({ state, url });
        cursor = historyEntries.length - 1;
      },
      replaceState(state, _title, url = "") {
        historyEntries[cursor] = { state, url };
      },
      back() {
        if (cursor > 0) {
          cursor -= 1;
          fakeWindow.dispatchEvent({ type: "popstate", state: historyEntries[cursor].state });
        }
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event);
      }
      return true;
    },
    _getCursor() {
      return cursor;
    },
    _getLength() {
      return historyEntries.length;
    },
  };

  return fakeWindow;
}

// ---------------------------------------------------------------------------
// 1. lib/historyStack.ts LIFO & state-verified unwind tests
// ---------------------------------------------------------------------------
{
  const prevWindow = globalThis.window;
  const fakeWindow = createFakeWindow();
  globalThis.window = fakeWindow;

  try {
    const hs = loadTsModule("lib/historyStack.ts");
    const events = [];
    const unsubTab = hs.subscribeTabPopstate(() => events.push("tab-popstate"));

    hs.pushOverlay("drawer", () => events.push("close-drawer"));
    assert.equal(fakeWindow.history.state.__NA, true, "Preserves Next.js history.state");
    assert.equal(fakeWindow.history.state[hs.OVERLAY_STATE_KEY], "drawer");

    hs.pushOverlay("modal", () => events.push("close-modal"));
    assert.equal(hs._getOverlayStackSize(), 2);
    assert.equal(fakeWindow._getLength(), 3);

    // Hardware Back 1: closes modal only, does NOT fire tab popstate
    fakeWindow.history.back();
    assert.deepEqual(events, ["close-modal"]);
    assert.equal(hs._getOverlayStackSize(), 1);

    // UI-initiated close of drawer: state matches "drawer", unwinds via history.back()
    hs.popOverlay("drawer");
    assert.equal(hs._getOverlayStackSize(), 0);
    assert.equal(fakeWindow._getCursor(), 0);
    assert.deepEqual(events, ["close-modal"]);

    // Tab popstate fires only when overlay stack is empty
    fakeWindow.dispatchEvent({ type: "popstate", state: { __NA: true } });
    assert.deepEqual(events, ["close-modal", "tab-popstate"]);

    // State-mismatch guard: if another entry replaced top state, popOverlay does NOT overshoot
    hs.pushOverlay("overlay-a", () => events.push("close-a"));
    fakeWindow.history.replaceState({ __NA: true, [hs.OVERLAY_STATE_KEY]: "other" }, "");
    const cursorBefore = fakeWindow._getCursor();
    hs.popOverlay("overlay-a");
    assert.equal(fakeWindow._getCursor(), cursorBefore, "Must not call history.back() on state mismatch");
    assert.equal(hs._getOverlayStackSize(), 0);

    // resetOverlayStack prevents history.back() on logout/unmount
    hs.pushOverlay("menu", () => events.push("close-menu"));
    const cursorBeforeReset = fakeWindow._getCursor();
    hs.resetOverlayStack();
    hs.popOverlay("menu");
    assert.equal(fakeWindow._getCursor(), cursorBeforeReset);

    unsubTab();
  } finally {
    globalThis.window = prevWindow;
  }
}

// ---------------------------------------------------------------------------
// 2. lib/api.ts getOptionalCurrentDoctor() (silentAuth: true)
// ---------------------------------------------------------------------------
{
  const prevWindow = globalThis.window;
  const prevBroadcast = globalThis.BroadcastChannel;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevFetch = globalThis.fetch;

  const dispatchedEvents = [];
  const broadcastMessages = [];

  globalThis.window = {
    location: { origin: "http://localhost:3000" },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (ev) => {
      dispatchedEvents.push(ev.type);
      return true;
    },
  };
  globalThis.CustomEvent = class {
    constructor(type) {
      this.type = type;
    }
  };
  globalThis.BroadcastChannel = class {
    postMessage(msg) {
      broadcastMessages.push(msg);
    }
    close() {}
  };

  const loggedErrors = [];
  const loggedWarnings = [];
  const fakeLogger = {
    api: () => {},
    warn: (...args) => {
      loggedWarnings.push(args);
    },
    error: (...args) => {
      loggedErrors.push(args);
    },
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

  try {
    // 2a. 401 + failed refresh => returns null without logout broadcast
    globalThis.fetch = async (url) => {
      if (String(url).includes("/auth/me")) {
        return new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 });
      }
      if (String(url).includes("/auth/refresh")) {
        return new Response(JSON.stringify({ detail: "No refresh" }), { status: 401 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const api = loadTsModule("lib/api.ts", {
      "./logger": { logger: fakeLogger },
      "@/config/brand.config": fakeBrand,
    });

    const unauthResult = await api.getOptionalCurrentDoctor();
    assert.equal(unauthResult, null);
    assert.deepEqual(dispatchedEvents, []);
    assert.deepEqual(broadcastMessages, []);
    assert.deepEqual(loggedErrors, []);
    assert.deepEqual(loggedWarnings, []);

    // 2b. 401 -> refresh 200 -> retry /auth/me 200
    let meCalls = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/auth/me")) {
        meCalls += 1;
        if (meCalls === 1) {
          return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
        }
        return new Response(JSON.stringify({ id: "doc-1", onboarding_completed: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("/auth/refresh")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    };

    const refreshedResult = await api.getOptionalCurrentDoctor();
    assert.equal(refreshedResult?.id, "doc-1");
    assert.equal(meCalls, 2);
  } finally {
    globalThis.window = prevWindow;
    globalThis.BroadcastChannel = prevBroadcast;
    globalThis.CustomEvent = prevCustomEvent;
    globalThis.fetch = prevFetch;
  }
}

// ---------------------------------------------------------------------------
// 3. Static integration & regression assertions
// ---------------------------------------------------------------------------
{
  const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

  const emailAuth = read("components/auth/EmailAuthForm.tsx");
  assert.ok(!emailAuth.includes('router.push("/dashboard")'));
  assert.ok(!emailAuth.includes('router.push("/onboarding")'));
  assert.ok(emailAuth.includes("useRedirectIfAuthenticated"));

  const resetPwd = read("components/auth/ResetPasswordForm.tsx");
  assert.ok(!resetPwd.includes('router.push("/dashboard")'));
  assert.ok(!resetPwd.includes('router.push("/onboarding")'));
  assert.ok(resetPwd.includes("useRedirectIfAuthenticated"));

  const staffReset = read("components/auth/StaffResetPasswordForm.tsx");
  assert.ok(staffReset.includes('router.replace("/login?reset=1")'));
  assert.ok(staffReset.includes("useRedirectIfAuthenticated"));

  const redirectHook = read("hooks/useRedirectIfAuthenticated.ts");
  assert.ok(redirectHook.includes("pageshow"));
  assert.ok(redirectHook.includes("event.persisted"));
  assert.ok(redirectHook.includes("getOptionalCurrentDoctor"));

  const dashboard = read("app/dashboard/page.tsx");
  assert.ok(dashboard.includes("AbortError"));
  assert.ok(dashboard.includes("resetOverlayStack()"));
  assert.ok(dashboard.includes("useUrlTabState"));

  const onboarding = read("app/onboarding/page.tsx");
  assert.ok(onboarding.includes('router.replace("/portal")'));

  const ownerPortal = read("components/portal/OwnerPortal.tsx");
  const portalSetupTab = read("components/portal/PortalSetupTab.tsx");
  assert.ok(ownerPortal.includes("PortalSetupTab"));
  assert.ok(portalSetupTab.includes("submitOwnerOnboarding"));

  const portal = read("components/public-booking/PublicClinicPortal.tsx");
  assert.ok(portal.includes("useUrlTabState"));

  for (const overlayFile of [
    "components/ui/Modal.tsx",
    "components/layout/AdaptiveModal.tsx",
  ]) {
    assert.ok(read(overlayFile).includes("useOverlayBehavior"), `${overlayFile} must use useOverlayBehavior`);
  }

  assert.ok(
    read("components/dashboard/appointments-v2/AppointmentDrawer.tsx").includes("useBackOverlay"),
    "AppointmentDrawer.tsx must use useBackOverlay"
  );

  const staffTab = read("components/dashboard/StaffTab.tsx");
  assert.ok(staffTab.includes("Boolean(selectedStaff || editingStaff)"));
}

console.log("PASS: Issue #127 mobile back navigation regression suite passed.");
