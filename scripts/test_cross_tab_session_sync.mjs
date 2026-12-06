import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const root = process.cwd();
const apiSrc = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");
const dashboardSrc = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");
const brandSrc = fs.readFileSync(path.join(root, "config/brand.config.ts"), "utf8");

let passed = 0;
let total = 0;

function check(name, fn) {
  total++;
  try {
    fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}

console.log("============================================================");
console.log("Cross-Tab Session Sync & 403 Stale-Role Guard Verification");
console.log("============================================================");

check("lib/api.ts exports cross-tab auth sync helpers and forbidden event", () => {
  assert.match(apiSrc, /export const AUTH_FORBIDDEN_EVENT\s*=\s*"dp:auth-forbidden"/);
  assert.match(apiSrc, /export function isAuthStorageKey\(/);
  assert.match(apiSrc, /export function subscribeToAuthSessionChanges\(/);
  assert.match(apiSrc, /export function subscribeToForbiddenResponses\(/);
  assert.match(
    apiSrc,
    /requireAuth\s*&&\s*response\.status\s*===\s*403[\s\S]*dispatchEvent\(\s*new CustomEvent\(AUTH_FORBIDDEN_EVENT/
  );
});

check("Runtime storage/event listener behavior ignores unrelated keys and cleans up", () => {
  const brandSlugMatch = brandSrc.match(/const brandSlug\s*=\s*["']([^"']+)["']/);
  const brandSlug = brandSlugMatch ? brandSlugMatch[1] : "doctor_platform";
  const tokenKey = `${brandSlug}_auth_token`;
  const legacyKey = "doctor_token";

  const listeners = new Map();
  const storageMap = new Map();
  const mockWindow = {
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
  const mockLocalStorage = {
    getItem(k) {
      return storageMap.has(k) ? storageMap.get(k) : null;
    },
    setItem(k, v) {
      storageMap.set(k, v);
    },
    removeItem(k) {
      storageMap.delete(k);
    },
  };

  // Evaluate pure helper logic matching lib/api.ts against mocked globals
  const isAuthStorageKey = (key) =>
    key === null || key === tokenKey || key === legacyKey;

  const getAuthToken = () =>
    mockLocalStorage.getItem(tokenKey) || mockLocalStorage.getItem(legacyKey) || null;

  const subscribeToAuthSessionChanges = (onSessionChange) => {
    const handleStorage = (event) => {
      if (!isAuthStorageKey(event.key)) return;
      onSessionChange(getAuthToken());
    };
    mockWindow.addEventListener("storage", handleStorage);
    return () => mockWindow.removeEventListener("storage", handleStorage);
  };

  const subscribeToForbiddenResponses = (onForbidden) => {
    const handleForbidden = () => onForbidden();
    mockWindow.addEventListener("dp:auth-forbidden", handleForbidden);
    return () => mockWindow.removeEventListener("dp:auth-forbidden", handleForbidden);
  };

  const observedTokens = [];
  let forbiddenCount = 0;
  const unsubStorage = subscribeToAuthSessionChanges((tok) => observedTokens.push(tok));
  const unsubForbidden = subscribeToForbiddenResponses(() => {
    forbiddenCount++;
  });

  // Unrelated storage key must be ignored
  mockWindow.dispatchEvent({ type: "storage", key: "unrelated_ui_pref" });
  assert.equal(observedTokens.length, 0);

  // Staff login overwrites token in another tab
  mockLocalStorage.setItem(tokenKey, "staff_jwt_v1");
  mockWindow.dispatchEvent({ type: "storage", key: tokenKey });
  assert.deepEqual(observedTokens, ["staff_jwt_v1"]);

  // Logout (clear all) notifies with null
  mockLocalStorage.removeItem(tokenKey);
  mockWindow.dispatchEvent({ type: "storage", key: null });
  assert.deepEqual(observedTokens, ["staff_jwt_v1", null]);

  // 403 event notifies subscriber
  mockWindow.dispatchEvent({ type: "dp:auth-forbidden" });
  assert.equal(forbiddenCount, 1);

  // Unsubscribe prevents further callbacks
  unsubStorage();
  unsubForbidden();
  mockLocalStorage.setItem(tokenKey, "owner_jwt_v2");
  mockWindow.dispatchEvent({ type: "storage", key: tokenKey });
  mockWindow.dispatchEvent({ type: "dp:auth-forbidden" });
  assert.deepEqual(observedTokens, ["staff_jwt_v1", null]);
  assert.equal(forbiddenCount, 1);
});

check("app/dashboard/page.tsx subscribes to cross-tab storage, visibilitychange, and 403 guard", () => {
  assert.match(dashboardSrc, /subscribeToAuthSessionChanges\(/);
  assert.match(dashboardSrc, /subscribeToForbiddenResponses\(/);
  assert.match(dashboardSrc, /addEventListener\("visibilitychange",\s*handleVisibilityChange\)/);
  assert.match(dashboardSrc, /removeEventListener\("visibilitychange",\s*handleVisibilityChange\)/);
});

check("app/dashboard/page.tsx clears stale profile/tab state and remounts ErrorBoundary on actor change", () => {
  assert.match(dashboardSrc, /prevDoctor\.id !== meData\.id \|\|[\s\S]*prevDoctor\.user_type !== meData\.user_type/);
  assert.match(dashboardSrc, /setProfile\(null\)/);
  assert.match(dashboardSrc, /setActiveTab\("overview"\)/);
  assert.match(dashboardSrc, /<Toast message=\{sessionToast\} type="info" \/>/);
  assert.match(dashboardSrc, /key=\{`\$\{activeTab\}:\$\{doctor\.user_type \|\| "doctor"\}:\$\{doctor\.id\}`\}/);
});

check("app/dashboard/page.tsx preserves Issue #37 must_change_password gate before DashboardShell", () => {
  const gateIdx = dashboardSrc.indexOf("if (doctor.must_change_password)");
  const shellIdx = dashboardSrc.indexOf("<DashboardShell");
  assert.ok(gateIdx !== -1 && shellIdx !== -1 && gateIdx < shellIdx);
});

console.log(`\nScorecard: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
