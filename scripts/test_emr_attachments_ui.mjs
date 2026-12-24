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
const utilsTsSource = fs.readFileSync(path.join(root, "lib/utils.ts"), "utf8");
const badgeSource = fs.readFileSync(path.join(root, "components/ui/Badge.tsx"), "utf8");
const cardSource = fs.readFileSync(path.join(root, "components/ui/Card.tsx"), "utf8");
const modalSource = fs.readFileSync(path.join(root, "components/ui/Modal.tsx"), "utf8");
const statusBannerSource = fs.readFileSync(path.join(root, "components/ui/StatusBanner.tsx"), "utf8");
const constantsSource = fs.readFileSync(
  path.join(root, "components/emr/emrAttachmentConstants.ts"),
  "utf8"
);
const lightboxSource = fs.readFileSync(
  path.join(root, "components/emr/EmrAttachmentLightbox.tsx"),
  "utf8"
);
const panelSource = fs.readFileSync(
  path.join(root, "components/emr/EmrAttachmentsPanel.tsx"),
  "utf8"
);
const nextConfigSource = fs.readFileSync(path.join(root, "next.config.mjs"), "utf8");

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

function compileModule(source, resolveImport) {
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", transpileCjs(source));
  fn(mod.exports, resolveImport, mod);
  return mod.exports;
}

function loadApiModule() {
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
  return compileModule(apiTsSource, (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  });
}

const api = loadApiModule();
const utilsMod = compileModule(utilsTsSource, (id) => nodeRequire(id));
const constantsMod = compileModule(constantsSource, (id) => {
  if (id === "@/lib/api") return api;
  return nodeRequire(id);
});
const badgeMod = compileModule(badgeSource, (id) => {
  if (id === "react") return React;
  if (id === "@/lib/utils") return utilsMod;
  return nodeRequire(id);
});
const cardMod = compileModule(cardSource, (id) => {
  if (id === "react") return React;
  if (id === "@/lib/utils") return utilsMod;
  return nodeRequire(id);
});
const modalMod = compileModule(modalSource, (id) => {
  if (id === "react") return React;
  if (id === "lucide-react") return lucideReact;
  if (id === "@/hooks/useOverlayBehavior") return { useOverlayBehavior: () => {} };
  return nodeRequire(id);
});
const statusBannerMod = compileModule(statusBannerSource, (id) => {
  if (id === "react") return React;
  if (id === "lucide-react") return lucideReact;
  return nodeRequire(id);
});
const lightboxMod = compileModule(lightboxSource, (id) => {
  if (id === "react") return React;
  if (id === "lucide-react") return lucideReact;
  if (id === "@/lib/api") return api;
  if (id === "@/components/ui/Badge") return badgeMod;
  if (id === "@/components/ui/Modal") return modalMod;
  if (id === "@/components/ui/StatusBanner") return statusBannerMod;
  if (id === "./emrAttachmentConstants") return constantsMod;
  return nodeRequire(id);
});
const panelMod = compileModule(panelSource, (id) => {
  if (id === "react") return React;
  if (id === "lucide-react") return lucideReact;
  if (id === "@/lib/api") return api;
  if (id === "@/components/ui/Badge") return badgeMod;
  if (id === "@/components/ui/Card") return cardMod;
  if (id === "@/components/ui/StatusBanner") return statusBannerMod;
  if (id === "./EmrAttachmentLightbox") return lightboxMod;
  if (id === "./emrAttachmentConstants") return constantsMod;
  return nodeRequire(id);
});

const EmrAttachmentLightbox = lightboxMod.default;
const EmrAttachmentsPanel = panelMod.default;

const tests = [];
function testCase(name, fn) {
  tests.push({ name, fn });
}

// 1. Constants & client file validation tests
testCase("validateEmrAttachmentClientFile accepts PDF/JPG/PNG/WEBP <= 10 MB", () => {
  const max = 10 * 1024 * 1024;
  assert.equal(constantsMod.EMR_ATTACHMENT_MAX_BYTES, max);
  assert.equal(constantsMod.EMR_ATTACHMENT_MAX_COUNT, 10);
  assert.equal(
    constantsMod.validateEmrAttachmentClientFile({ name: "cbc.pdf", type: "application/pdf", size: max }),
    null
  );
  assert.equal(
    constantsMod.validateEmrAttachmentClientFile({ name: "xray.jpg", type: "image/jpeg", size: 1024 }),
    null
  );
  assert.equal(
    constantsMod.validateEmrAttachmentClientFile({ name: "scan.png", type: "image/png", size: 2048 }),
    null
  );
  assert.equal(
    constantsMod.validateEmrAttachmentClientFile({ name: "photo.webp", type: "image/webp", size: 512 }),
    null
  );
});

testCase("validateEmrAttachmentClientFile rejects >10 MB, 0-byte, and unsupported/spoofed files", () => {
  assert.ok(constantsMod.validateEmrAttachmentClientFile(null));
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "empty.pdf", type: "application/pdf", size: 0 })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({
      name: "huge.pdf",
      type: "application/pdf",
      size: 10 * 1024 * 1024 + 1,
    })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "vector.svg", type: "image/svg+xml", size: 100 })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "anim.gif", type: "image/gif", size: 100 })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "notes.txt", type: "text/plain", size: 100 })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "spoof.txt", type: "application/pdf", size: 100 })
  );
  assert.ok(
    constantsMod.validateEmrAttachmentClientFile({ name: "spoof.pdf", type: "image/svg+xml", size: 100 })
  );
});

testCase("formatAttachmentFileSize and isPdfAttachment format and classify accurately", () => {
  assert.equal(constantsMod.formatAttachmentFileSize(null), "—");
  assert.equal(constantsMod.formatAttachmentFileSize(512), "512 B");
  assert.equal(constantsMod.formatAttachmentFileSize(1536), "1.5 KB");
  assert.equal(constantsMod.formatAttachmentFileSize(2.5 * 1024 * 1024), "2.5 MB");
  assert.equal(constantsMod.isPdfAttachment("application/pdf", "file.bin"), true);
  assert.equal(constantsMod.isPdfAttachment("", "report.PDF"), true);
  assert.equal(constantsMod.isPdfAttachment("image/png", "scan.png"), false);
});

// 2. API client helper tests (with mocked fetch & window events)
testCase("listEmrAttachments, uploadEmrAttachment, deleteEmrAttachment enforce method, credentials, FormData & no-retry", async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/attachments") && init.method === "GET") {
        return new Response(JSON.stringify({ items: [], total: 0, max_attachments: 10 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/attachments") && init.method === "POST") {
        return new Response(JSON.stringify({ id: "att-1", encounter_id: "enc-1", category: "LAB_REPORT" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/attachments/att-1") && init.method === "DELETE") {
        return new Response(
          JSON.stringify({ id: "att-1", encounter_id: "enc-1", deleted_at: "2026-12-24T10:00:00Z" }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      throw new Error(`Unexpected fetch: ${init.method} ${url}`);
    };

    const listRes = await api.listEmrAttachments("enc-1");
    assert.equal(listRes.max_attachments, 10);
    assert.equal(calls[0].init.credentials, "include");
    assert.ok(calls[0].init.headers["X-Request-ID"]);
    assert.ok(calls[0].init.headers["X-Session-ID"]);

    const fakeFile = new File([new Uint8Array([1, 2, 3])], "cbc.pdf", { type: "application/pdf" });
    const upRes = await api.uploadEmrAttachment("enc-1", {
      file: fakeFile,
      category: "LAB_REPORT",
      title: "  CBC Report  ",
    });
    assert.equal(upRes.id, "att-1");
    assert.equal(calls[1].init.method, "POST");
    assert.equal(calls[1].init.credentials, "include");
    assert.ok(calls[1].init.body instanceof FormData);
    assert.equal(calls[1].init.body.get("category"), "LAB_REPORT");
    assert.equal(calls[1].init.body.get("title"), "CBC Report");

    await api.deleteEmrAttachment("att-1");
    assert.equal(calls[2].init.method, "DELETE");
    assert.equal(calls[2].init.body, undefined);

    await api.deleteEmrAttachment("att-1", "Duplicate scan");
    assert.equal(calls[3].init.body, JSON.stringify({ delete_reason: "Duplicate scan" }));

    // Ensure POST and DELETE do NOT retry on 503
    let postCalls = 0;
    let delCalls = 0;
    globalThis.fetch = async (_url, init) => {
      if (init.method === "POST") postCalls++;
      if (init.method === "DELETE") delCalls++;
      return new Response(JSON.stringify({ detail: "Unavailable" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    };
    await assert.rejects(
      () => api.uploadEmrAttachment("enc-1", { file: fakeFile, category: "OTHER" }),
      (err) => err instanceof api.ApiError && err.status === 503
    );
    await assert.rejects(
      () => api.deleteEmrAttachment("att-1"),
      (err) => err instanceof api.ApiError && err.status === 503
    );
    assert.equal(postCalls, 1);
    assert.equal(delCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

testCase("fetchEmrAttachmentBlob parses Content-Disposition, handles 401 refresh & 403/401 events", async () => {
  const originalFetch = globalThis.fetch;
  const prevWindow = globalThis.window;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevBroadcastChannel = globalThis.BroadcastChannel;
  const dispatched = [];
  const createdBroadcastChannels = [];

  globalThis.CustomEvent = class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };
  globalThis.BroadcastChannel = class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      this.closed = false;
      createdBroadcastChannels.push(this);
    }
    postMessage() {}
    close() {
      this.closed = true;
    }
  };
  globalThis.window = {
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: (ev) => dispatched.push(ev),
  };

  try {
    // 401 -> refresh -> retry 200 with RFC5987 Content-Disposition
    let attempt = 0;
    globalThis.fetch = async (url, init) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      attempt++;
      assert.equal(init.credentials, "include");
      assert.ok(init.headers["X-Request-ID"]);
      assert.ok(init.headers["X-Session-ID"]);
      if (attempt === 1) {
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }
      return new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf; charset=utf-8",
          "Content-Disposition": "inline; filename*=UTF-8''lab%20report.pdf",
        },
      });
    };

    const res = await api.fetchEmrAttachmentBlob("att-9", { disposition: "inline" });
    assert.equal(attempt, 2);
    assert.equal(res.contentType, "application/pdf");
    assert.equal(res.filename, "lab report.pdf");
    assert.equal(res.blob.size, 4);

    // 403 dispatches AUTH_FORBIDDEN_EVENT and throws ApiError
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ detail: "Access denied to private attachment" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });

    await assert.rejects(
      () => api.fetchEmrAttachmentBlob("att-9"),
      (err) => err instanceof api.ApiError && err.status === 403 && err.message.includes("Access denied")
    );
    assert.ok(dispatched.some((e) => e.type === api.AUTH_FORBIDDEN_EVENT));

    // 401 with failed refresh dispatches AUTH_SESSION_EXPIRED_EVENT
    dispatched.length = 0;
    globalThis.fetch = async (url) => {
      if (url.endsWith("/api/v1/auth/refresh")) {
        return new Response(JSON.stringify({ detail: "Invalid refresh" }), { status: 401 });
      }
      return new Response(JSON.stringify({ detail: "Unauthorized" }), { status: 401 });
    };
    await assert.rejects(
      () => api.fetchEmrAttachmentBlob("att-9"),
      (err) => err.message === "Session expired. Please log in again."
    );
    assert.ok(dispatched.some((e) => e.type === api.AUTH_SESSION_EXPIRED_EVENT));
    assert.ok(
      createdBroadcastChannels.some((ch) => ch.name === "clinic_auth_session"),
      "ensureCrossTabRefreshListener must use the stubbed BroadcastChannel instead of a live Node handle"
    );
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.window = prevWindow;
    globalThis.CustomEvent = prevCustomEvent;
    globalThis.BroadcastChannel = prevBroadcastChannel;
  }
});

// 3. SSR UI render assertions
const sampleItems = [
  {
    id: "att-1",
    encounter_id: "enc-1",
    patient_id: "pat-1",
    category: "LAB_REPORT",
    title: "CBC Report",
    original_filename: "cbc.pdf",
    mime_type: "application/pdf",
    file_size_bytes: 2048,
    uploaded_by_role: "Doctor",
    created_at: "2026-12-24T09:00:00Z",
    can_download: true,
    can_delete: true,
  },
  {
    id: "att-2",
    encounter_id: "enc-1",
    patient_id: "pat-1",
    category: "SCAN_IMAGING",
    title: "Chest X-Ray",
    original_filename: "xray.png",
    mime_type: "image/png",
    file_size_bytes: 1024 * 1024,
    uploaded_by_role: "Nurse",
    created_at: "2026-12-24T09:30:00Z",
    can_download: false,
    can_delete: false,
  },
];

testCase("EmrAttachmentsPanel SSR: Draft + canUpload=true renders upload controls, counter, and gated buttons", () => {
  const html = renderToStaticMarkup(
    React.createElement(EmrAttachmentsPanel, {
      encounterId: "enc-1",
      encounterStatus: "DRAFT",
      attachments: sampleItems,
      canUpload: true,
    })
  );
  assert.ok(html.includes("2 / 10"));
  assert.ok(html.includes("Upload Attachment"));
  assert.ok(html.includes("<select"));
  assert.ok(html.includes("CBC Report"));
  assert.ok(html.includes("Lab Report"));
  assert.ok(html.includes("Preview"));
  assert.ok(html.includes("Remove"));
  assert.equal((html.match(/Preview<\/button>/g) || []).length, 1);
  assert.equal((html.match(/Remove<\/button>/g) || []).length, 1);
});

testCase("EmrAttachmentsPanel SSR: Draft at 10/10 limit disables upload controls and shows limit notice", () => {
  const tenItems = Array.from({ length: 10 }, (_, idx) => ({
    ...sampleItems[0],
    id: `att-${idx}`,
    title: `Report ${idx + 1}`,
  }));
  const html = renderToStaticMarkup(
    React.createElement(EmrAttachmentsPanel, {
      encounterId: "enc-1",
      encounterStatus: "DRAFT",
      attachments: tenItems,
      canUpload: true,
    })
  );
  assert.ok(html.includes("10 / 10"));
  assert.ok(html.includes("Attachment limit reached (10 / 10)"));
  assert.ok(html.includes("<input type=\"file\""));
  assert.ok(html.includes("disabled=\"\""));
});

testCase("EmrAttachmentsPanel SSR: Locked encounter + canUpload=false hides upload form while preserving item actions", () => {
  const html = renderToStaticMarkup(
    React.createElement(EmrAttachmentsPanel, {
      encounterId: "enc-1",
      encounterStatus: "SIGNED",
      attachments: sampleItems,
      canUpload: false,
      isAdmin: true,
    })
  );
  assert.ok(html.includes("Encounter is locked (SIGNED)"));
  assert.equal(html.includes("Upload Attachment"), false);
  assert.ok(html.includes("Preview"));
  assert.ok(html.includes("Remove"));
});

testCase("EmrAttachmentLightbox SSR: renders null when closed and accessible dialog + metadata when open", () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(EmrAttachmentLightbox, {
      isOpen: false,
      attachment: sampleItems[0],
      onClose: () => {},
    })
  );
  assert.equal(closedHtml, "");

  const pdfHtml = renderToStaticMarkup(
    React.createElement(EmrAttachmentLightbox, {
      isOpen: true,
      attachment: sampleItems[0],
      onClose: () => {},
    })
  );
  assert.ok(pdfHtml.includes('role="dialog"'));
  assert.ok(pdfHtml.includes('aria-modal="true"'));
  assert.ok(pdfHtml.includes("CBC Report"));
  assert.ok(pdfHtml.includes("cbc.pdf"));
  assert.ok(pdfHtml.includes("PDF Document"));
  assert.ok(pdfHtml.includes("2.0 KB"));

  const imgHtml = renderToStaticMarkup(
    React.createElement(EmrAttachmentLightbox, {
      isOpen: true,
      attachment: sampleItems[1],
      onClose: () => {},
    })
  );
  assert.ok(imgHtml.includes('role="dialog"'));
  assert.ok(imgHtml.includes("Chest X-Ray"));
  assert.ok(imgHtml.includes("Image"));
  assert.ok(imgHtml.includes("1.0 MB"));
});

testCase("CSP, lifecycle cleanup guards, and <350 line limits hold across Phase 3 files", () => {
  assert.ok(
    nextConfigSource.includes("frame-src 'self' blob: https://accounts.google.com"),
    "next.config.mjs must allow blob: in frame-src"
  );
  assert.ok(lightboxSource.includes("URL.revokeObjectURL"));
  assert.ok(lightboxSource.includes("new AbortController()"));
  assert.ok(panelSource.includes("deleteReason.trim()"));
  // QA-P3-002: handleDownload defers blob URL revocation via setTimeout instead of revoking synchronously in finally
  assert.match(
    lightboxSource,
    /finally\s*\{[\s\S]*setTimeout\(\s*\(\)\s*=>\s*\{\s*URL\.revokeObjectURL\(downloadUrl\)/
  );
  // QA-P3-003: EmrAttachmentsPanel resets encounter-scoped local state when encounterId changes
  assert.match(panelSource, /useEffect\([\s\S]*prevEncounterIdRef\.current === encounterId[\s\S]*setSelectedFile\(null\)[\s\S]*setTitle\(""\)[\s\S]*setBanner\(null\)[\s\S]*setConfirmDeleteId\(null\)[\s\S]*setDeleteReason\(""\)[\s\S]*setPreviewItem\(null\)[\s\S]*\[encounterId\]/);

  for (const [name, src] of [
    ["emrAttachmentConstants.ts", constantsSource],
    ["EmrAttachmentLightbox.tsx", lightboxSource],
    ["EmrAttachmentsPanel.tsx", panelSource],
  ]) {
    const lineCount = src.split("\n").length;
    assert.ok(lineCount <= 350, `${name} exceeds 350 lines (${lineCount})`);
  }
});

let passed = 0;
for (const { name, fn } of tests) {
  await fn();
  passed++;
  console.log(`  [PASS] ${name}`);
}
console.log(`test_emr_attachments_ui: ${passed} passed`);
