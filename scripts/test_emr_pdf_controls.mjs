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
const controlsPath = path.join(root, "components/dashboard/emr/PrescriptionPrintControls.tsx");
const controlsSource = fs.readFileSync(controlsPath, "utf8");
const pdfUtilsSource = fs.readFileSync(path.join(root, "components/dashboard/emr/pdfPrintUtils.ts"), "utf8");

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

function loadApiModule(mockLogger, mockGlobals = {}) {
  const mod = { exports: {} };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: mockLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  };

  const prevWindow = globalThis.window;
  const prevCustomEvent = globalThis.CustomEvent;
  Object.assign(globalThis, mockGlobals);
  try {
    const fn = new Function("exports", "require", "module", transpileCjs(apiTsSource));
    fn(mod.exports, sandboxRequire, mod);
    return mod.exports;
  } finally {
    globalThis.window = prevWindow;
    globalThis.CustomEvent = prevCustomEvent;
  }
}

function loadControlsWithReact(reactImpl, apiMod, mockLogger) {
  const utilsMod = { exports: {} };
  const utilsRequire = (id) => {
    if (id === "@/lib/api") return apiMod;
    return nodeRequire(id);
  };
  new Function("exports", "require", "module", transpileCjs(pdfUtilsSource))(utilsMod.exports, utilsRequire, utilsMod);

  const mod = { exports: {} };
  const sandboxRequire = (id) => {
    if (id === "react") return reactImpl;
    if (id === "lucide-react") return lucideReact;
    if (id === "@/lib/api") return apiMod;
    if (id === "@/lib/logger") return { logger: mockLogger };
    if (id === "./pdfPrintUtils") return utilsMod.exports;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", "React", transpileCjs(controlsSource));
  fn(mod.exports, sandboxRequire, mod, reactImpl);
  return mod.exports;
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, out);
  return out;
}

function createStatefulHarness(Component, initialProps, apiMod, mockLogger) {
  const states = [];
  const refs = [];
  const cleanups = [];
  let hookIdx = 0;
  let refIdx = 0;
  let currentProps = initialProps;
  let latestTree = null;

  const reactImpl = {
    ...React,
    default: React,
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in states)) {
        states[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (val) => {
        states[idx] = typeof val === "function" ? val(states[idx]) : val;
      };
      return [states[idx], setState];
    },
    useRef(init) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn) {
      const res = fn();
      if (typeof res === "function") cleanups.push(res);
    },
  };

  const loaded = loadControlsWithReact(reactImpl, apiMod, mockLogger);
  const Comp = loaded.default;

  function render(nextProps = currentProps) {
    currentProps = nextProps;
    hookIdx = 0;
    refIdx = 0;
    latestTree = Comp(currentProps);
    return latestTree;
  }

  return {
    render,
    getTree: () => latestTree,
    unmount: () => {
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        fn();
      }
    },
  };
}

function createLoggerSpy() {
  const calls = [];
  const record = (level) => (moduleName, message, dataOrErr, extra) => {
    calls.push({ level, moduleName, message, dataOrErr, extra });
  };
  return {
    calls,
    logger: {
      api: record("API"),
      warn: record("WARN"),
      error: record("ERROR"),
      info: record("INFO"),
      debug: record("DEBUG"),
      getSessionId: () => "test-session",
    },
  };
}

let passed = 0;
let total = 0;

async function testCase(name, fn) {
  total++;
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err?.stack || err}`);
    process.exitCode = 1;
  }
}

const originalFetch = globalThis.fetch;

try {
  await testCase("fetchEncounterPrescriptionPdf builds URL + query params and parses Content-Disposition", async () => {
    const { logger } = createLoggerSpy();
    const api = loadApiModule(logger);
    const seen = [];

    globalThis.fetch = async (url, init) => {
      seen.push({ url, init });
      return new Response(new Blob(["%PDF-1.4\n%%EOF"], { type: "application/pdf" }), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="rx-PAT001-2026-12-24.pdf"',
        },
      });
    };

    const res = await api.fetchEncounterPrescriptionPdf("enc/123", {
      paper: "A5",
      letterhead: "preprinted",
      includeVitals: false,
    });
    assert.equal(seen.length, 1);
    assert.ok(
      seen[0].url.endsWith(
        "/api/v1/emr/encounters/enc%2F123/prescription/pdf?paper=A5&letterhead=true&include_vitals=false"
      ),
      `Unexpected URL: ${seen[0].url}`
    );
    assert.equal(seen[0].init.method, "GET");
    assert.equal(seen[0].init.credentials, "include");
    assert.equal(res.filename, "rx-PAT001-2026-12-24.pdf");
    assert.equal(res.contentType, "application/pdf");
    assert.equal(await res.blob.text(), "%PDF-1.4\n%%EOF");

    // Digital letterhead + fallback filename when Content-Disposition absent
    globalThis.fetch = async (url, init) => {
      seen.push({ url, init });
      return new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
        status: 200,
        headers: { "Content-Type": "application/pdf" },
      });
    };
    const fallbackRes = await api.fetchEncounterPrescriptionPdf("enc-9", {
      paper: "A4",
      letterhead: "digital",
    });
    assert.ok(
      seen[1].url.endsWith("/api/v1/emr/encounters/enc-9/prescription/pdf?paper=A4&letterhead=false")
    );
    assert.equal(fallbackRes.filename, "prescription.pdf");

    // RFC 5987 filename* + path traversal sanitization
    globalThis.fetch = async () =>
      new Response(new Blob(["%PDF-1.4"], { type: "application/pdf" }), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": "attachment; filename*=UTF-8''..%2F..%2Frx-PAT%2099.pdf",
        },
      });
    const rfcRes = await api.fetchEncounterPrescriptionPdf("enc-10");
    assert.equal(rfcRes.filename, ".._.._rx-PAT 99.pdf");
  });

  await testCase("fetchPatientChartExportPdf hits chart export endpoint with credentials include", async () => {
    const { logger } = createLoggerSpy();
    const api = loadApiModule(logger);
    const seen = [];

    globalThis.fetch = async (url, init) => {
      seen.push({ url, init });
      return new Response(new Blob(["%PDF-1.4\nchart"], { type: "application/pdf" }), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="chart-PAT007.pdf"',
        },
      });
    };

    const res = await api.fetchPatientChartExportPdf("pat/42");
    assert.ok(seen[0].url.endsWith("/api/v1/patients/pat%2F42/export/pdf"));
    assert.equal(seen[0].init.credentials, "include");
    assert.equal(res.filename, "chart-PAT007.pdf");
    assert.equal(await res.blob.text(), "%PDF-1.4\nchart");
  });

  await testCase("apiFetchBlob throws ApiError on 403/400 JSON errors and dispatches AUTH_FORBIDDEN_EVENT", async () => {
    const { logger } = createLoggerSpy();
    const dispatched = [];
    class MockCustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    }
    const prevWindow = globalThis.window;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevBroadcastChannel = globalThis.BroadcastChannel;
    globalThis.window = {
      location: { host: "clinic.localhost:3000", protocol: "http:" },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: (ev) => dispatched.push(ev),
    };
    globalThis.CustomEvent = MockCustomEvent;
    globalThis.BroadcastChannel = undefined;

    try {
      const api = loadApiModule(logger);

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ detail: "Only clinic owners can export charts." }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        });

      await assert.rejects(
        () => api.fetchPatientChartExportPdf("pat-1"),
        (err) =>
          err instanceof api.ApiError &&
          err.status === 403 &&
          err.message === "Only clinic owners can export charts."
      );
      assert.equal(dispatched.length, 1);
      assert.equal(dispatched[0].type, api.AUTH_FORBIDDEN_EVENT);
      assert.deepEqual(dispatched[0].detail, {
        endpoint: "/api/v1/patients/pat-1/export/pdf",
        status: 403,
        message: "Only clinic owners can export charts.",
      });

      globalThis.fetch = async () =>
        new Response(JSON.stringify({ detail: "Cannot print DRAFT encounter." }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });

      await assert.rejects(
        () => api.fetchEncounterPrescriptionPdf("enc-draft"),
        (err) =>
          err instanceof api.ApiError &&
          err.status === 400 &&
          err.message === "Cannot print DRAFT encounter."
      );
    } finally {
      globalThis.window = prevWindow;
      globalThis.CustomEvent = prevCustomEvent;
      globalThis.BroadcastChannel = prevBroadcastChannel;
    }
  });

  await testCase("apiFetchBlob retries once after silent 401 refreshSession", async () => {
    const { logger } = createLoggerSpy();
    const api = loadApiModule(logger);
    const calls = [];

    globalThis.fetch = async (url, init) => {
      calls.push({ url, method: init.method || "GET" });
      if (calls.length === 1) {
        return new Response(JSON.stringify({ detail: "Expired" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (calls.length === 2) {
        assert.ok(url.endsWith("/api/v1/auth/refresh"));
        assert.equal(init.method, "POST");
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(new Blob(["%PDF-1.4\nrefreshed"], { type: "application/pdf" }), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="rx-PAT001.pdf"',
        },
      });
    };

    const res = await api.fetchEncounterPrescriptionPdf("enc-1");
    assert.equal(calls.length, 3);
    assert.equal(res.filename, "rx-PAT001.pdf");
    assert.equal(await res.blob.text(), "%PDF-1.4\nrefreshed");
  });

  await testCase("PrescriptionPrintControls SSR renders expanded, compact, and disabled states", () => {
    const { logger } = createLoggerSpy();
    const api = loadApiModule(logger);
    const controlsMod = loadControlsWithReact(React, api, logger);
    const Controls = controlsMod.default;

    const fullHtml = renderToStaticMarkup(
      React.createElement(Controls, {
        encounterId: "enc-1",
        defaultPaperSize: "A5",
        defaultLetterheadMode: "preprinted",
        defaultIncludeVitals: false,
      })
    );
    assert.ok(fullHtml.includes("Print Rx"), "Missing Print Rx button");
    assert.ok(fullHtml.includes("Download PDF"), "Missing Download PDF button");
    assert.ok(fullHtml.includes('data-compact="false"'));
    assert.ok(fullHtml.includes('data-default-paper="A5"'));
    assert.ok(fullHtml.includes('data-default-letterhead="preprinted"'));
    assert.ok(fullHtml.includes("Pre-printed Letterhead"));
    assert.ok(fullHtml.includes("Include Vitals"));
    assert.ok(fullHtml.includes("Options"));

    const compactHtml = renderToStaticMarkup(
      React.createElement(Controls, {
        encounterId: "enc-1",
        compact: true,
      })
    );
    assert.ok(compactHtml.includes('data-compact="true"'));
    assert.ok(compactHtml.includes("Print Rx"));
    assert.ok(compactHtml.includes("Download PDF"));
    assert.ok(!compactHtml.includes('role="group"'), "Compact mode should collapse options initially");

    const disabledHtml = renderToStaticMarkup(
      React.createElement(Controls, {
        encounterId: "enc-2",
        disabled: true,
        disabledReason: "Lock or amend encounter before printing",
      })
    );
    assert.ok(disabledHtml.includes('disabled=""'));
    assert.ok(disabledHtml.includes("Lock or amend encounter before printing"));
    assert.ok(disabledHtml.includes('role="note"'));
  });

  await testCase("PrescriptionPrintControls download, print, concurrency lock, cleanup, and PHI-free logging", async () => {
    const { logger, calls: logCalls } = createLoggerSpy();
    const api = loadApiModule(logger);

    const prevDoc = globalThis.document;
    const prevUrl = globalThis.URL;
    const prevWin = globalThis.window;

    const createdNodes = [];
    const removedNodes = [];
    const revokedUrls = [];
    const openedTabs = [];
    let clickedAnchor = null;
    let printInvoked = 0;

    globalThis.URL = {
      createObjectURL: () => "blob:rx-test-1",
      revokeObjectURL: (u) => revokedUrls.push(u),
    };
    globalThis.window = {
      open: (...args) => openedTabs.push(args),
    };
    globalThis.document = {
      body: {
        appendChild: (node) => {
          createdNodes.push(node);
          node.parentNode = globalThis.document.body;
        },
        removeChild: (node) => {
          removedNodes.push(node);
          node.parentNode = null;
        },
      },
      createElement: (tag) => {
        if (tag === "a") {
          const anchor = {
            tagName: "A",
            style: {},
            click: () => {
              clickedAnchor = anchor;
            },
          };
          return anchor;
        }
        if (tag === "iframe") {
          const listeners = {};
          return {
            tagName: "IFRAME",
            style: {},
            attrs: {},
            setAttribute(k, v) {
              this.attrs[k] = v;
            },
            contentWindow: {
              focus: () => {},
              print: () => {
                printInvoked++;
              },
              addEventListener: (ev, fn) => {
                listeners[ev] = fn;
              },
              removeEventListener: (ev, fn) => {
                if (listeners[ev] === fn) delete listeners[ev];
              },
              dispatchAfterPrint: () => {
                const fn = listeners.afterprint;
                if (fn) {
                  delete listeners.afterprint;
                  fn();
                }
              },
            },
          };
        }
        throw new Error(`Unexpected element: ${tag}`);
      },
    };

    try {
      let resolvePending;
      const pendingCalls = [];
      const mockFetchPdf = (encounterId, options) => {
        pendingCalls.push({ encounterId, options });
        return new Promise((resolve) => {
          resolvePending = resolve;
        });
      };

      const successes = [];
      const harness = createStatefulHarness(
        null,
        {
          encounterId: "enc-uuid-123",
          defaultPaperSize: "A4",
          defaultLetterheadMode: "digital",
          defaultIncludeVitals: true,
          fetchPdf: mockFetchPdf,
          onSuccess: (action, res) => successes.push({ action, res }),
        },
        api,
        logger
      );

      let tree = harness.render();
      // Update paper size and letterhead via option selects
      const paperSelect = findElements(tree, (el) => el.type === "select" && el.props?.["aria-label"] === "Paper size")[0];
      const headerSelect = findElements(tree, (el) => el.type === "select" && el.props?.["aria-label"] === "Letterhead mode")[0];
      paperSelect.props.onChange({ target: { value: "A5" } });
      headerSelect.props.onChange({ target: { value: "preprinted" } });
      tree = harness.render();

      const downloadBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Download PDF")[0];
      const downloadPromise = downloadBtn.props.onClick();

      // Re-render while in-flight: must lock buttons via disabled + aria-busy
      tree = harness.render();
      const lockedPrintBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Print Rx")[0];
      const lockedDownloadBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Download PDF")[0];
      assert.equal(lockedPrintBtn.props.disabled, true);
      assert.equal(lockedDownloadBtn.props.disabled, true);
      assert.equal(lockedDownloadBtn.props["aria-busy"], true);

      // Concurrent click must NOT fire a second fetch
      lockedPrintBtn.props.onClick();
      assert.equal(pendingCalls.length, 1);

      resolvePending({
        blob: new Blob(["%PDF-1.4\n%ok"], { type: "application/pdf" }),
        filename: "rx-PAT001.pdf",
        contentType: "application/pdf",
      });
      await downloadPromise;

      assert.equal(pendingCalls[0].encounterId, "enc-uuid-123");
      assert.deepEqual(pendingCalls[0].options, {
        paper: "A5",
        letterhead: "preprinted",
        includeVitals: true,
      });
      assert.equal(clickedAnchor?.download, "rx-PAT001.pdf");
      assert.equal(successes.length, 1);
      assert.equal(successes[0].action, "download");

      // Test Print Rx iframe + window.open fallback when contentWindow.print throws
      tree = harness.render({
        encounterId: "enc-uuid-123",
        fetchPdf: async () => ({
          blob: new Blob(["%PDF-1.4\n%print"], { type: "application/pdf" }),
          filename: "rx-PAT001.pdf",
          contentType: "application/pdf",
        }),
      });
      const printBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Print Rx")[0];
      const revokedBeforePrint = revokedUrls.length;
      await printBtn.props.onClick();
      const iframe = createdNodes.find((n) => n.tagName === "IFRAME");
      assert.ok(iframe, "Expected hidden iframe to be appended");
      assert.equal(iframe.attrs["aria-hidden"], "true");
      iframe.onload();
      assert.equal(printInvoked, 1);
      assert.equal(revokedUrls.length, revokedBeforePrint, "Must not immediately revoke print blob URL before afterprint");
      iframe.contentWindow.dispatchAfterPrint();
      assert.equal(revokedUrls.length, revokedBeforePrint + 1, "Expected afterprint event to revoke print blob URL and clean iframe");

      // Fallback when iframe.contentWindow.print throws
      await printBtn.props.onClick();
      const secondIframe = createdNodes.filter((n) => n.tagName === "IFRAME")[1];
      secondIframe.contentWindow.print = () => {
        throw new Error("Blocked");
      };
      secondIframe.onload();
      assert.equal(openedTabs.length, 1);
      assert.equal(openedTabs[0][0], "blob:rx-test-1");
      assert.equal(secondIframe.parentNode, null, "Fallback should detach hidden iframe immediately");

      // Unmount triggers cleanup of pending object URLs and DOM nodes
      harness.unmount();
      assert.ok(revokedUrls.length >= 3, "Expected URL.revokeObjectURL cleanup on unmount");
      assert.ok(removedNodes.length >= 2, "Expected DOM node cleanup on unmount");

      // Unmount guard: in-flight fetch resolving/rejecting after unmount must be ignored
      const createdBeforeUnmount = createdNodes.length;
      const unmountOutcomes = [];
      let resolveInFlight;
      const inflightHarness = createStatefulHarness(
        null,
        {
          encounterId: "enc-uuid-unmount",
          fetchPdf: () => new Promise((r) => { resolveInFlight = r; }),
          onSuccess: () => unmountOutcomes.push("success"),
          onError: () => unmountOutcomes.push("error"),
        },
        api,
        logger
      );
      tree = inflightHarness.render();
      const inflightBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Download PDF")[0];
      const inflightPromise = inflightBtn.props.onClick();
      inflightHarness.unmount();
      resolveInFlight({
        blob: new Blob(["%PDF-1.4\n%late"], { type: "application/pdf" }),
        filename: "rx-late.pdf",
        contentType: "application/pdf",
      });
      await inflightPromise;

      let rejectInFlight;
      const rejectHarness = createStatefulHarness(
        null,
        {
          encounterId: "enc-uuid-unmount-err",
          fetchPdf: () => new Promise((_, rej) => { rejectInFlight = rej; }),
          onSuccess: () => unmountOutcomes.push("success"),
          onError: () => unmountOutcomes.push("error"),
        },
        api,
        logger
      );
      tree = rejectHarness.render();
      const rejectBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Print Rx")[0];
      const rejectPromise = rejectBtn.props.onClick();
      rejectHarness.unmount();
      rejectInFlight(new Error("late failure"));
      await rejectPromise;

      assert.equal(createdNodes.length, createdBeforeUnmount, "Must not create DOM/blob nodes after unmount");
      assert.deepEqual(unmountOutcomes, [], "Must not fire onSuccess/onError after unmount");

      // Error rendering + zero PHI in logger
      const errors = [];
      const errHarness = createStatefulHarness(
        null,
        {
          encounterId: "enc-uuid-err",
          fetchPdf: async () => {
            throw new api.ApiError("Permission denied", 403);
          },
          onError: (e) => errors.push(e),
        },
        api,
        logger
      );
      tree = errHarness.render();
      const errBtn = findElements(tree, (el) => el.type === "button" && el.props?.["aria-label"] === "Download PDF")[0];
      await errBtn.props.onClick();
      tree = errHarness.render();
      const alertEls = findElements(tree, (el) => el.props?.role === "alert");
      assert.equal(alertEls.length, 1);
      assert.equal(errors.length, 1);
      assert.equal(errors[0].message, "Permission denied");
      errHarness.unmount();

      const serializedLogs = JSON.stringify(logCalls);
      assert.ok(!serializedLogs.includes("patient_name"), "Logger metadata must not contain PHI keys");
      assert.ok(!serializedLogs.includes("phone"), "Logger metadata must not contain PHI keys");
      assert.ok(!serializedLogs.includes("diagnosis"), "Logger metadata must not contain PHI keys");
    } finally {
      globalThis.document = prevDoc;
      globalThis.URL = prevUrl;
      globalThis.window = prevWin;
    }
  });

  await testCase("PrescriptionPrintControls.tsx complies with Brand/Theme SSOT and logger hygiene", () => {
    const forbiddenPalette = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
    const forbiddenHex = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
    const forbiddenBrand = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

    assert.equal(controlsSource.match(forbiddenPalette), null, "Off-theme Tailwind palette found");
    assert.equal(controlsSource.match(forbiddenHex), null, "Raw hex color found");
    assert.equal(controlsSource.match(forbiddenBrand), null, "Hardcoded brand literal found");
    assert.ok(!/\bconsole\.(log|warn|error|info|debug)\b/.test(controlsSource), "Must use logger instead of console.*");
    assert.ok(controlsSource.includes("brand-"), "Expected semantic brand-* tokens");
    assert.ok(controlsSource.includes("hospital-"), "Expected semantic hospital-* tokens");
    assert.ok(controlsSource.includes("rose-"), "Expected semantic rose-* error tokens");
  });
} finally {
  globalThis.fetch = originalFetch;
}

console.log(`\nSummary: ${passed}/${total} passed`);
if (passed !== total) process.exit(1);
