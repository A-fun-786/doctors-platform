import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();
const apiSrc = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");
const dashboardSrc = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");

function loadApiModuleWithMocks(mockGlobals) {
  const { outputText } = ts.transpileModule(apiSrc, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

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
    throw new Error(`Unexpected import: ${id}`);
  };

  const prevWindow = globalThis.window;
  const prevBroadcast = globalThis.BroadcastChannel;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevFetch = globalThis.fetch;

  Object.assign(globalThis, mockGlobals);
  try {
    const fn = new Function("exports", "require", "module", outputText);
    fn(mod.exports, sandboxRequire, mod);
    return {
      api: mod.exports,
      restore: () => {
        globalThis.window = prevWindow;
        globalThis.BroadcastChannel = prevBroadcast;
        globalThis.CustomEvent = prevCustomEvent;
        globalThis.fetch = prevFetch;
      },
    };
  } catch (err) {
    globalThis.window = prevWindow;
    globalThis.BroadcastChannel = prevBroadcast;
    globalThis.CustomEvent = prevCustomEvent;
    globalThis.fetch = prevFetch;
    throw err;
  }
}

let passed = 0;
let total = 0;

async function check(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log("============================================================");
console.log("Cross-Tab BroadcastChannel Sync & Cookie Auth Verification");
console.log("============================================================");

await check("lib/api.ts removes localStorage JWT persistence and exports BroadcastChannel sync helpers", () => {
  assert.doesNotMatch(apiSrc, /export function getAuthToken\b/);
  assert.doesNotMatch(apiSrc, /export function setAuthToken\b/);
  assert.doesNotMatch(apiSrc, /localStorage\.setItem/);
  assert.doesNotMatch(apiSrc, /localStorage\.getItem/);
  assert.match(apiSrc, /export const AUTH_BROADCAST_CHANNEL\s*=\s*"clinic_auth_session"/);
  assert.match(apiSrc, /export const AUTH_FORBIDDEN_EVENT\s*=\s*"dp:auth-forbidden"/);
  assert.match(apiSrc, /export const AUTH_SESSION_EXPIRED_EVENT\s*=\s*"dp:auth-session-expired"/);
  assert.match(apiSrc, /export function subscribeToAuthSessionChanges\(/);
  assert.match(apiSrc, /export function subscribeToForbiddenResponses\(/);
  assert.match(apiSrc, /export async function refreshSession\(/);
  assert.match(apiSrc, /export async function logoutSession\(/);
  assert.match(apiSrc, /credentials:\s*customInit\.credentials\s*\?\?\s*"include"/);
  assert.match(
    apiSrc,
    /requireAuth\s*&&\s*response\.status\s*===\s*403[\s\S]*dispatchEvent\(\s*new CustomEvent\(AUTH_FORBIDDEN_EVENT/
  );
});

await check("BroadcastChannel cross-tab sync, logoutSession, and same-tab expiry behavior", async () => {
  const listeners = new Map();
  const storageMap = new Map([
    ["test_auth_token", "stale_legacy_jwt"],
    ["doctor_token", "stale_older_jwt"],
  ]);
  const channelInstances = new Set();

  class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      channelInstances.add(this);
    }
    postMessage(data) {
      for (const peer of channelInstances) {
        if (peer !== this && !peer.closed && peer.name === this.name && typeof peer.onmessage === "function") {
          peer.onmessage({ data });
        }
      }
    }
    close() {
      this.closed = true;
      channelInstances.delete(this);
    }
  }

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const mockWindow = {
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, v),
      removeItem: (k) => storageMap.delete(k),
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) || []) {
        fn(event);
      }
      return true;
    },
  };

  let logoutFetchCalled = false;
  const mockFetch = async (url, init) => {
    if (String(url).endsWith("/api/v1/auth/logout")) {
      logoutFetchCalled = true;
      assert.equal(init.method, "POST");
      assert.equal(init.credentials, "include");
      assert.equal(init.headers["X-Requested-With"], "XMLHttpRequest");
      return new Response(JSON.stringify({ message: "Logged out successfully." }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };

  const { api, restore } = loadApiModuleWithMocks({
    window: mockWindow,
    BroadcastChannel: MockBroadcastChannel,
    CustomEvent: MockCustomEvent,
    fetch: mockFetch,
  });

  try {
    const observedEvents = [];
    let forbiddenCount = 0;
    const unsubSession = api.subscribeToAuthSessionChanges((ev) => observedEvents.push(ev));
    const unsubForbidden = api.subscribeToForbiddenResponses(() => {
      forbiddenCount++;
    });

    // Cross-tab login broadcast arrives without any token in localStorage
    api.broadcastAuthSessionEvent("login", { actorId: "doc-1", userType: "doctor" });
    assert.equal(observedEvents.length, 1);
    assert.equal(observedEvents[0].type, "login");
    assert.equal(observedEvents[0].actorId, "doc-1");
    assert.equal("token" in observedEvents[0], false);

    // logoutSession revokes backend cookie session, clears legacy keys, and broadcasts logout
    await api.logoutSession();
    assert.equal(logoutFetchCalled, true);
    assert.equal(storageMap.has("test_auth_token"), false);
    assert.equal(storageMap.has("doctor_token"), false);
    assert.equal(observedEvents.length, 2);
    assert.equal(observedEvents[1].type, "logout");

    // Same-tab session expiry event notifies subscriber with logout
    mockWindow.dispatchEvent(new MockCustomEvent(api.AUTH_SESSION_EXPIRED_EVENT));
    assert.equal(observedEvents.length, 3);
    assert.equal(observedEvents[2].type, "logout");

    // 403 event notifies subscriber
    mockWindow.dispatchEvent(new MockCustomEvent(api.AUTH_FORBIDDEN_EVENT));
    assert.equal(forbiddenCount, 1);

    // Unsubscribe closes channel and stops notifications
    unsubSession();
    unsubForbidden();
    api.broadcastAuthSessionEvent("session_changed", { actorId: "staff-2", userType: "staff" });
    mockWindow.dispatchEvent(new MockCustomEvent(api.AUTH_FORBIDDEN_EVENT));
    assert.equal(observedEvents.length, 3);
    assert.equal(forbiddenCount, 1);
  } finally {
    restore();
  }
});

await check("app/dashboard/page.tsx subscribes to BroadcastChannel sync, visibilitychange, and 403 guard without getAuthToken", () => {
  assert.doesNotMatch(dashboardSrc, /\bgetAuthToken\b/);
  assert.doesNotMatch(dashboardSrc, /\bremoveAuthToken\b/);
  assert.match(dashboardSrc, /logoutSession\(/);
  assert.match(dashboardSrc, /event\.type === "session_refreshed"/);
  assert.match(dashboardSrc, /subscribeToAuthSessionChanges\(/);
  assert.match(dashboardSrc, /subscribeToForbiddenResponses\(/);
  assert.match(dashboardSrc, /addEventListener\("visibilitychange",\s*handleVisibilityChange\)/);
  assert.match(dashboardSrc, /removeEventListener\("visibilitychange",\s*handleVisibilityChange\)/);
});

await check("app/dashboard/page.tsx clears stale profile/tab state and remounts ErrorBoundary on actor change", () => {
  assert.match(dashboardSrc, /prevDoctor\.id !== meData\.id \|\|[\s\S]*prevDoctor\.user_type !== meData\.user_type/);
  assert.match(dashboardSrc, /setProfile\(null\)/);
  assert.match(dashboardSrc, /setActiveTab\("overview"\)/);
  assert.match(dashboardSrc, /<Toast message=\{sessionToast\} type="info" \/>/);
  assert.match(dashboardSrc, /key=\{`\$\{activeTab\}:\$\{doctor\.user_type \|\| "doctor"\}:\$\{doctor\.id\}`\}/);
});

await check("app/dashboard/page.tsx preserves Issue #37 must_change_password gate before DashboardShell", () => {
  const gateIdx = dashboardSrc.indexOf("if (doctor.must_change_password)");
  const shellIdx = dashboardSrc.indexOf("<DashboardShell");
  assert.ok(gateIdx !== -1 && shellIdx !== -1 && gateIdx < shellIdx);
});

console.log(`\nScorecard: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
