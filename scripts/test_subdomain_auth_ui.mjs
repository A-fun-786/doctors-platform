#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const root = process.cwd();
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

function loadComponent(relPath, mocks = {}) {
  const src = fs.readFileSync(path.join(root, relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const customRequire = (id) => {
    if (id in mocks) return mocks[id];
    if (id === "lucide-react") return lucideReact;
    return nodeRequire(id);
  };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
    failed++;
  }
}

console.log("============================================================");
console.log("Subdomain Auth, Handoff, Settings Rename & Build Guard Suite");
console.log("============================================================");

check("SubdomainLoginForm renders clinic monogram/logo, two role tabs, Staff reset link, no Google on Staff, no signup link", () => {
  const apiMock = {
    ApiError: class ApiError extends Error {},
    buildApexDomainUrl: (p) => `https://gosmartclinic.com${p}`,
    getClientTenantBaseDomain: () => "gosmartclinic.com",
    loginWithEmail: async () => ({}),
  };
  const nextNavMock = {
    useRouter: () => ({ replace: () => {} }),
    useSearchParams: () => ({ get: () => null }),
  };
  const nextLinkMock = {
    __esModule: true,
    default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
  };
  const redirectHookMock = { useRedirectIfAuthenticated: () => ({ redirecting: false }) };
  const loggerMock = { logger: { action: () => {}, warn: () => {}, error: () => {}, info: () => {} } };

  const mod = loadComponent("components/auth/SubdomainLoginForm.tsx", {
    "@/lib/api": apiMock,
    "next/navigation": nextNavMock,
    "next/link": nextLinkMock,
    "@/hooks/useRedirectIfAuthenticated": redirectHookMock,
    "@/lib/logger": loggerMock,
  });

  const htmlMonogram = renderToStaticMarkup(
    React.createElement(mod.default, {
      clinicSlug: "apollo-care",
      clinicName: "Apollo Care",
      clinicLogoUrl: null,
    })
  );
  assert.ok(htmlMonogram.includes("Apollo Care"), "Clinic name should render");
  assert.ok(htmlMonogram.includes("AC"), "Initials monogram fallback should render when logo missing");
  assert.ok(htmlMonogram.includes("Powered by GoSmartClinic"), "Small GoSmartClinic badge expected");
  assert.ok(htmlMonogram.includes('href="/staff/reset-password"'), "Staff tab must link to reset password");
  assert.ok(!htmlMonogram.includes("Continue with Google"), "Staff default tab must not show Google Sign-In");
  assert.ok(!htmlMonogram.includes('href="/register"'), "Subdomain login must never include signup/register link");

  const src = fs.readFileSync(path.join(root, "components/auth/SubdomainLoginForm.tsx"), "utf8");
  assert.ok(src.includes("CLINIC_ADDRESS_CHANGED"), "Must handle old-slug address-changed notice");
  assert.ok(src.includes("google_target"), "Owner tab Google CTA must target apex ?google_target={slug}");
  assert.ok(src.includes("/auth/forgot-password"), "Owner tab must link to apex forgot-password");
});

check("HandoffRedeemView scrubs #code immediately, prevents code leak, and falls back to /auth/me once", () => {
  const handoffSrc = fs.readFileSync(path.join(root, "components/auth/HandoffRedeemView.tsx"), "utf8");
  const mod = loadComponent("components/auth/HandoffRedeemView.tsx", {
    "next/link": { __esModule: true, default: ({ href, children }) => React.createElement("a", { href }, children) },
    "next/navigation": { useRouter: () => ({ replace: () => {} }) },
    "@/lib/api": {
      buildApexDomainUrl: (p) => `https://gosmartclinic.com${p}`,
      getOptionalCurrentDoctor: async () => null,
      redeemAuthHandoff: async () => ({}),
    },
  });

  assert.equal(mod.extractHashCode("#code=abc123&other=1"), "abc123");
  assert.equal(mod.extractHashCode(""), null);

  const replaceIdx = handoffSrc.indexOf("window.history.replaceState");
  const redeemIdx = handoffSrc.indexOf("redeemAuthHandoff(code)");
  assert.ok(replaceIdx !== -1 && redeemIdx !== -1 && replaceIdx < redeemIdx, "Must strip #code before redeem request");
  assert.ok(handoffSrc.includes("getOptionalCurrentDoctor()"), "Must probe /auth/me once on 401/missing code");
  assert.ok(handoffSrc.includes("Your sign-in link expired or is no longer valid."));
  assert.ok(handoffSrc.includes("Return to Insights"));
  assert.ok(handoffSrc.includes("Log in here"));
  assert.ok(handoffSrc.includes("Log in to GoSmartClinic"));
});

check("SettingsTab ClinicSubdomainSection & SecurityAuditLogSection include rename modal & audit filters", () => {
  const renameSrc = fs.readFileSync(path.join(root, "components/dashboard/settings/ClinicSubdomainSection.tsx"), "utf8");
  const auditSrc = fs.readFileSync(path.join(root, "components/dashboard/settings/SecurityAuditLogSection.tsx"), "utf8");
  assert.ok(renameSrc.includes("checkTenantSlugAvailability"));
  assert.ok(renameSrc.includes("renameTenantSlug"));
  assert.ok(renameSrc.includes("This will change the User IDs of"));
  assert.ok(renameSrc.includes("availability.has_android_build"));
  assert.ok(auditSrc.includes("getTenantAuditEvents"));
  assert.ok(auditSrc.includes("Filter by actor type"));
  assert.ok(auditSrc.includes("Filter by audit action"));
  assert.ok(auditSrc.includes('value="doctor"'), "Audit actor filter must use backend actor_type='doctor'");
  assert.ok(auditSrc.includes('"login_succeeded"') && auditSrc.includes('"staff_reset_code_issued"'), "Audit action filter must match backend action names");
});

check("OwnerInsightsPortal, handoff callers & STAFF_USERNAME_REGEX align with backend contracts", () => {
  const insightsSrc = fs.readFileSync(path.join(root, "components/insights/OwnerInsightsPortal.tsx"), "utf8");
  const shellSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");
  const emailAuthSrc = fs.readFileSync(path.join(root, "components/auth/EmailAuthForm.tsx"), "utf8");
  const redirectHookSrc = fs.readFileSync(path.join(root, "hooks/useRedirectIfAuthenticated.ts"), "utf8");

  assert.ok(insightsSrc.includes("insights.clinic.slug"));
  assert.ok(insightsSrc.includes("insights.kpis.appointments_today"));
  assert.ok(insightsSrc.includes("insights.services[item.key]"));
  assert.ok(insightsSrc.includes('includes("#code=")'), "OwnerInsightsPortal must not double-append #code=");
  assert.ok(shellSrc.includes('includes("#code=")'), "DashboardShell must not double-append #code=");
  assert.ok(emailAuthSrc.includes('includes("#code=")'), "EmailAuthForm must not double-append #code=");
  assert.ok(
    emailAuthSrc.includes('skipIfQueryParam: "google_target"'),
    "EmailAuthForm must skip auto-redirect when ?google_target= is present"
  );
  assert.ok(
    !emailAuthSrc.includes("or assigned Staff User ID"),
    "Apex EmailAuthForm must not advertise Staff User ID sign-in"
  );
  assert.ok(redirectHookSrc.includes("skipIfQueryParam"));

  const staffResetMod = loadComponent("lib/staffReset.ts", {});
  assert.ok(staffResetMod.STAFF_USERNAME_REGEX.test("priya@apollo.gosmartclinic.com"));
  assert.ok(staffResetMod.STAFF_USERNAME_REGEX.test("priya@apollo.localhost:3000"));
  assert.ok(!staffResetMod.STAFF_USERNAME_REGEX.test("@apollo.gosmartclinic.com"));
});

check("Dashboard URLs use buildClinicSubdomainUrl, DashboardShell includes owner Insights link & Log out everywhere", () => {
  const overviewSrc = fs.readFileSync(path.join(root, "components/dashboard/OverviewTab.tsx"), "utf8");
  const staffTabSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffTab.tsx"), "utf8");
  const resetCardSrc = fs.readFileSync(path.join(root, "components/dashboard/StaffResetCodeCard.tsx"), "utf8");
  const shellSrc = fs.readFileSync(path.join(root, "components/dashboard/DashboardShell.tsx"), "utf8");

  assert.ok(overviewSrc.includes("buildClinicSubdomainUrl(clinicSlug"));
  assert.ok(staffTabSrc.includes("buildClinicSubdomainUrl(doctor.tenant.slug"));
  assert.ok(resetCardSrc.includes("buildClinicSubdomainUrl(clinicSlug"));
  assert.ok(shellSrc.includes('createAuthHandoff("owner_portal")'));
  assert.ok(shellSrc.includes("Log out everywhere"));
});

check("next.config.mjs rejects non-empty NEXT_PUBLIC_API_URL in production builds", () => {
  const res = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", 'import "./next.config.mjs"'],
    {
      cwd: root,
      env: { ...process.env, NODE_ENV: "production", NEXT_PUBLIC_API_URL: "https://api.evil.com" },
      encoding: "utf8",
    }
  );
  assert.notEqual(res.status, 0, "Production import with non-empty NEXT_PUBLIC_API_URL must fail");
  assert.ok(
    (res.stderr || "").includes("NEXT_PUBLIC_API_URL must be empty"),
    `Expected guard error in stderr, got: ${res.stderr}`
  );
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
