#!/usr/bin/env node

/**
 * Issue #127 Verification Suite:
 * Ensures mobile/browser Back navigation inside the dashboard does not drop users
 * onto /login or appear to sign them out:
 * 1. Auth forms & onboarding use router.replace(...) for post-auth redirects so /login is not left in history.
 * 2. EmailAuthForm checks existing session tokens and redirects authenticated users away from /login.
 * 3. DashboardPage syncs activeTab with URL ?tab=... searchParams via router.push(..., { scroll: false })
 *    and wraps useSearchParams() in <Suspense>.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

const root = process.cwd();
const dashboardSrc = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");
const emailAuthSrc = fs.readFileSync(path.join(root, "components/auth/EmailAuthForm.tsx"), "utf8");
const resetPwdSrc = fs.readFileSync(path.join(root, "components/auth/ResetPasswordForm.tsx"), "utf8");
const onboardingSrc = fs.readFileSync(path.join(root, "app/onboarding/page.tsx"), "utf8");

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
console.log("Issue #127: Mobile Back Navigation & Auth History Guard");
console.log("============================================================");

check("EmailAuthForm replaces history on post-auth redirects (no router.push to /dashboard or /onboarding)", () => {
  assert.doesNotMatch(emailAuthSrc, /router\.push\(\s*["']\/(dashboard|onboarding)["']\s*\)/);
  assert.match(emailAuthSrc, /router\.replace\(\s*["']\/dashboard["']\s*\)/);
  assert.match(emailAuthSrc, /router\.replace\(\s*["']\/onboarding["']\s*\)/);
});

check("EmailAuthForm checks existing token on mount and only clears token on 401/403", () => {
  assert.match(emailAuthSrc, /getAuthToken\(\)/);
  assert.match(emailAuthSrc, /getCurrentDoctor\(\)/);
  assert.match(emailAuthSrc, /err instanceof ApiError && \(err\.status === 401 \|\| err\.status === 403\)/);
  assert.match(emailAuthSrc, /removeAuthToken\(\)/);
  assert.match(emailAuthSrc, /meData\.onboarding_completed\s*\?\s*["']\/dashboard["']\s*:\s*["']\/onboarding["']/);
});

check("ResetPasswordForm and OnboardingPage use router.replace for post-auth redirects", () => {
  assert.doesNotMatch(resetPwdSrc, /router\.push\(\s*["']\/(dashboard|onboarding)["']\s*\)/);
  assert.match(resetPwdSrc, /router\.replace\(\s*["']\/dashboard["']\s*\)/);
  assert.doesNotMatch(onboardingSrc, /router\.push\(\s*["']\/dashboard["']\s*\)/);
  assert.match(onboardingSrc, /router\.replace\(\s*["']\/dashboard["']\s*\)/);
});

check("DashboardPage syncs activeTab with URL ?tab= searchParams and Suspense", () => {
  assert.match(dashboardSrc, /useSearchParams\(/);
  assert.match(dashboardSrc, /usePathname\(/);
  assert.match(dashboardSrc, /searchParams\.get\(["']tab["']\)/);
  assert.match(dashboardSrc, /router\.push\(targetUrl,\s*\{\s*scroll:\s*false\s*\}\)/);
  assert.match(dashboardSrc, /<Suspense\s+fallback=/);
});

check("DashboardPage restricts staff from accessing settings tab via URL", () => {
  assert.match(dashboardSrc, /case "settings":\s*return isStaff \? "overview" : "settings";/);
});

check("EmailAuthForm handles bfcache pageshow restore and uses replace on auth links", () => {
  assert.match(emailAuthSrc, /addEventListener\(\s*["']pageshow["']/);
  assert.match(emailAuthSrc, /event\.persisted/);
  assert.match(emailAuthSrc, /<Link[^>]*href="\/login"[^>]*\breplace\b|<Link[^>]*\breplace\b[^>]*href="\/login"/);
  assert.match(emailAuthSrc, /<Link[^>]*href="\/register"[^>]*\breplace\b|<Link[^>]*\breplace\b[^>]*href="\/register"/);
});

check("EmailAuthForm Google Sign-In useEffect re-runs when checkingSession finishes", () => {
  assert.match(emailAuthSrc, /if\s*\(\s*!googleClientId\s*\|\|\s*step\s*===\s*["']verify["']\s*\|\|\s*checkingSession\s*\)\s*return;/);
  assert.match(emailAuthSrc, /\[googleClientId,\s*mode,\s*step,\s*googleRetryCount,\s*checkingSession\]/);
});

check("DashboardPage guards Overview root only once on initial !tabParam load and preserves secondary ?tab= history", () => {
  assert.match(dashboardSrc, /dpDashboardGuard/);
  assert.match(dashboardSrc, /rootGuardEvaluatedRef/);
  assert.match(dashboardSrc, /if\s*\(\s*tabParam\s*\)\s*\{\s*return;\s*\}/);
  assert.match(dashboardSrc, /if\s*\(\s*params\.has\(["']tab["']\)\s*\)\s*\{\s*return;\s*\}/);
  assert.match(dashboardSrc, /addEventListener\(\s*["']popstate["']/);
  assert.match(dashboardSrc, /isLoggingOutRef/);
});

check("StaffTab Add Staff Back handler uses closeAddStaffForm to reset form flags", () => {
  const staffSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffTab.tsx"), "utf8");
  assert.match(staffSrc, /useBackHandler\(isAddStaffOpen,\s*closeAddStaffForm\)/);
});

check("useBackHandler hook is wired into DashboardShell, Modal, CalendarDrawer, StaffTab, SettingsTab, and ProfileTab", () => {
  const hookSrc = fs.readFileSync(path.join(root, "hooks/useBackHandler.ts"), "utf8");
  assert.match(hookSrc, /export function useBackHandler/);
  assert.match(hookSrc, /dpOverlayId/);
  assert.match(hookSrc, /addEventListener\(\s*["']popstate["']/);

  const files = [
    "components/dashboard/DashboardShell.tsx",
    "components/ui/Modal.tsx",
    "components/dashboard/calendar/panels/CalendarDrawer.tsx",
    "components/dashboard/StaffTab.tsx",
    "components/dashboard/SettingsTab.tsx",
    "components/dashboard/ProfileTab.tsx",
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.match(src, /useBackHandler\(/, `${rel} should wire useBackHandler`);
  }
});

// ---------------------------------------------------------------------------
// Runtime tests for hooks/useBackHandler.ts
// ---------------------------------------------------------------------------
function createBackHandlerHarness() {
  const hookTs = fs.readFileSync(path.join(root, "hooks/useBackHandler.ts"), "utf8");
  const { outputText } = ts.transpileModule(hookTs, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const historyStack = [{ state: { dpDashboardGuard: true }, url: "http://localhost/dashboard" }];
  let historyIndex = 0;
  let historyBackCalls = 0;
  const listeners = new Map();

  const mockWindow = {
    location: { href: "http://localhost/dashboard" },
    history: {
      get state() {
        return historyStack[historyIndex]?.state ?? null;
      },
      pushState(state, _title, url) {
        historyStack.splice(historyIndex + 1);
        historyStack.push({ state, url: url || "http://localhost/dashboard" });
        historyIndex = historyStack.length - 1;
      },
      replaceState(state, _title, url) {
        historyStack[historyIndex] = { state, url: url || historyStack[historyIndex].url };
      },
      back() {
        historyBackCalls++;
        if (historyIndex > 0) {
          historyIndex--;
          mockWindow.dispatchPopState();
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
    dispatchPopState() {
      const event = { state: historyStack[historyIndex]?.state ?? null };
      for (const fn of Array.from(listeners.get("popstate") || [])) {
        fn(event);
      }
    },
    simulateBrowserBack() {
      if (historyIndex > 0) {
        historyIndex--;
        mockWindow.dispatchPopState();
      }
    },
  };

  const instances = new Map();
  let currentInstance = null;

  const mockReact = {
    useRef(initial) {
      const idx = currentInstance.refIdx++;
      if (!(idx in currentInstance.refs)) {
        currentInstance.refs[idx] = { current: initial };
      }
      return currentInstance.refs[idx];
    },
    useEffect(effect, deps) {
      const idx = currentInstance.effectIdx++;
      const prev = currentInstance.effects[idx];
      const changed =
        !prev || !deps || deps.some((d, i) => !Object.is(d, prev.deps?.[i]));
      if (changed) {
        if (prev?.cleanup) prev.cleanup();
        const cleanup = effect();
        currentInstance.effects[idx] = { deps, cleanup: typeof cleanup === "function" ? cleanup : null };
      }
    },
  };

  const mod = { exports: {} };
  const sandbox = {
    module: mod,
    exports: mod.exports,
    window: mockWindow,
    require: (id) => {
      if (id === "react") return mockReact;
      throw new Error(`Unexpected require: ${id}`);
    },
  };
  vm.runInNewContext(outputText, sandbox);
  const { useBackHandler } = mod.exports;

  function renderOverlay(key, isOpen, onClose) {
    if (!instances.has(key)) {
      instances.set(key, { refs: [], effects: [], refIdx: 0, effectIdx: 0 });
    }
    const inst = instances.get(key);
    inst.refIdx = 0;
    inst.effectIdx = 0;
    currentInstance = inst;
    useBackHandler(isOpen, onClose);
    currentInstance = null;
  }

  return {
    mockWindow,
    renderOverlay,
    getHistoryBackCalls: () => historyBackCalls,
    getHistoryLength: () => historyStack.length,
    getCurrentState: () => historyStack[historyIndex]?.state,
  };
}

check("Runtime: useBackHandler closes single overlay on popstate", () => {
  const h = createBackHandlerHarness();
  let open = true;
  let closeCount = 0;
  h.renderOverlay("modal", open, () => {
    closeCount++;
    open = false;
  });

  assert.ok(h.getCurrentState().dpOverlayId, "overlay id should be pushed to history.state");
  h.mockWindow.simulateBrowserBack();
  assert.equal(closeCount, 1);
  assert.equal(open, false);
});

check("Runtime: useBackHandler closes only top overlay when 3 overlays are stacked", () => {
  const h = createBackHandlerHarness();
  let openA = true;
  let openB = true;
  let openC = true;
  let closedA = 0;
  let closedB = 0;
  let closedC = 0;

  h.renderOverlay("A", openA, () => { closedA++; openA = false; });
  h.renderOverlay("B", openB, () => { closedB++; openB = false; });
  h.renderOverlay("C", openC, () => { closedC++; openC = false; });

  // First Back should close ONLY C, keeping A and B open
  h.mockWindow.simulateBrowserBack();
  assert.equal(closedC, 1, "Top overlay C should close");
  assert.equal(closedB, 0, "Middle overlay B should remain open");
  assert.equal(closedA, 0, "Bottom overlay A should remain open");

  // Re-render C as closed; B should still close on next Back
  h.renderOverlay("C", openC, () => { closedC++; openC = false; });
  h.mockWindow.simulateBrowserBack();
  assert.equal(closedB, 1, "Middle overlay B should close on second Back");
  assert.equal(closedA, 0, "Bottom overlay A should still remain open");
});

check("Runtime: useBackHandler UI close strips dpOverlayId via replaceState without calling history.back()", () => {
  const h = createBackHandlerHarness();
  let open = true;
  h.renderOverlay("drawer", open, () => { open = false; });
  assert.ok(h.getCurrentState().dpOverlayId);

  // Close via UI (not Back button)
  open = false;
  h.renderOverlay("drawer", open, () => { open = false; });

  assert.equal(h.getHistoryBackCalls(), 0, "cleanup must never call history.back()");
  assert.equal(h.getCurrentState().dpOverlayId, undefined, "dpOverlayId should be stripped");
  assert.equal(h.getCurrentState().dpDashboardGuard, true, "underlying guard state should remain");
});

check("Runtime: UI-closing a stacked child overlay still lets a single Back close the parent overlay", () => {
  const h = createBackHandlerHarness();
  let openParent = true;
  let openChild = true;
  let closedParent = 0;
  let closedChild = 0;

  h.renderOverlay("parent", openParent, () => { closedParent++; openParent = false; });
  h.renderOverlay("child", openChild, () => { closedChild++; openChild = false; });

  // Close child via UI (not Back button)
  openChild = false;
  h.renderOverlay("child", openChild, () => { closedChild++; openChild = false; });

  // Single Back press should close parent immediately (no double-Back)
  h.mockWindow.simulateBrowserBack();
  assert.equal(closedChild, 0, "UI-closed child should not receive popstate");
  assert.equal(closedParent, 1, "Parent overlay should close on the first Back press");
  assert.equal(openParent, false);
});

console.log(`\nScorecard: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
