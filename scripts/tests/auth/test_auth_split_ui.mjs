#!/usr/bin/env node

/**
 * Auth Split-Shell, AuthInput, PasswordStrength & EmailAuthForm Verification Suite
 * Verifies SSR layout ordering, keyboard focusable password toggles & focus rings,
 * password strength parity (including `;` and `'`), and Login/Register/Verify modes.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..", "..", "..");
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ [PASS] ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ❌ [FAIL] ${name}: ${err.stack || err.message}`);
    failed++;
  }
}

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
  const fn = new Function("exports", "require", "module", "React", outputText);
  fn(mod.exports, customRequire, mod, mocks.react || React);
  return mod.exports;
}

const nextLinkMock = {
  __esModule: true,
  default: ({ href, children, ...rest }) => React.createElement("a", { href, ...rest }, children),
};
const nextNavMock = {
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  useSearchParams: () => ({ get: () => null }),
};
const redirectHookMock = {
  useRedirectIfAuthenticated: () => ({ redirecting: false }),
};
const rebrandMock = {
  BRAND_CONFIG: {
    name: "CarePulse Health",
    backToHome: "Back to CarePulse Home",
    copyright: () => "© 2026 CarePulse Health.",
    contact: { supportEmail: "support@carepulse.io" },
  },
};
const brandLogoMock = {
  __esModule: true,
  default: () => React.createElement("span", null, "CarePulse Health"),
};

const staffResetMod = loadComponent("lib/staffReset.ts");
const authInputMod = loadComponent("components/auth/AuthInput.tsx");
const authSplitShellMod = loadComponent("components/auth/AuthSplitShell.tsx", {
  "next/link": nextLinkMock,
  "@/components/brand/BrandLogo": brandLogoMock,
  "@/config/brand.config": rebrandMock,
});
const pwdChecklistMod = loadComponent("components/auth/PasswordStrengthChecklist.tsx", {
  "@/lib/staffReset": staffResetMod,
});
const statusBannerMod = loadComponent("components/ui/StatusBanner.tsx");

const emailAuthFormMod = loadComponent("components/auth/EmailAuthForm.tsx", {
  "next/navigation": nextNavMock,
  "next/link": nextLinkMock,
  "@/hooks/useRedirectIfAuthenticated": redirectHookMock,
  "@/lib/api": {
    loginWithEmail: async () => ({}),
    registerWithEmail: async () => ({}),
    authenticateWithGoogle: async () => ({}),
    verifyEmail: async () => ({}),
    resendVerificationEmail: async () => ({}),
  },
  "@/lib/logger": { logger: { info: () => {}, warn: () => {}, error: () => {} } },
  "@/components/auth/AuthSplitShell": authSplitShellMod,
  "@/components/auth/AuthInput": authInputMod,
  "@/components/ui/StatusBanner": statusBannerMod,
  "@/components/auth/PasswordStrengthChecklist": pwdChecklistMod,
});

console.log("============================================================");
console.log("Auth Split-Shell, AuthInput & Password Strength Suite");
console.log("============================================================");

check("AuthSplitShell supports left/right panel ordering, switchHref vs onSwitch, and showBackToHome", () => {
  const AuthSplitShell = authSplitShellMod.default;
  const leftHtml = renderToStaticMarkup(
    React.createElement(
      AuthSplitShell,
      {
        panelSide: "left",
        panelHeading: "Hello, Doctor",
        panelSubtext: "Sign in to your clinic workspace.",
        switchLabel: "Register Clinic",
        switchHref: "/register",
        showBackToHome: false,
      },
      React.createElement("p", null, "Child Form")
    )
  );
  assert.ok(leftHtml.includes("md:order-1") && leftHtml.includes("md:rounded-r-full"));
  assert.ok(leftHtml.includes('href="/register"'));
  assert.ok(!leftHtml.includes("Back to CarePulse Home"));
  assert.ok(leftHtml.includes("© 2026 CarePulse Health."));

  const rightHtml = renderToStaticMarkup(
    React.createElement(
      AuthSplitShell,
      {
        panelSide: "right",
        panelHeading: "Join CarePulse",
        panelSubtext: "Create your clinic portal.",
        switchLabel: "Sign In",
        onSwitch: () => {},
        showBackToHome: true,
      },
      React.createElement("p", null, "Register Form")
    )
  );
  assert.ok(rightHtml.includes("md:order-2") && rightHtml.includes("md:rounded-l-full"));
  assert.ok(rightHtml.includes("<button") && rightHtml.includes(">Sign In<"));
  assert.ok(rightHtml.includes("Back to CarePulse Home"));
});

check("AuthInput associates label htmlFor/id, renders keyboard-focusable password toggle with focus-visible ring, and renders non-password icon", () => {
  const AuthInput = authInputMod.default;
  const pwdHtml = renderToStaticMarkup(
    React.createElement(AuthInput, {
      id: "login-pwd",
      label: "Password",
      type: "password",
      placeholder: "Enter password",
    })
  );
  assert.ok(pwdHtml.includes('for="login-pwd"') && pwdHtml.includes('id="login-pwd"'));
  assert.ok(pwdHtml.includes('aria-label="Show password"'));
  assert.ok(!pwdHtml.includes('tabindex="-1"'), "Password toggle must remain keyboard reachable via Tab");
  assert.ok(
    pwdHtml.includes("focus-visible:ring-2") && pwdHtml.includes("focus-visible:ring-brand-500"),
    "Password toggle must include a visible keyboard focus ring"
  );

  const emailHtml = renderToStaticMarkup(
    React.createElement(AuthInput, {
      id: "login-email",
      label: "Email",
      type: "email",
      icon: React.createElement("span", { "data-testid": "mail-icon" }),
    })
  );
  assert.ok(emailHtml.includes('data-testid="mail-icon"'));
  assert.ok(!emailHtml.includes('aria-label="Show password"'));
});

check("PasswordStrengthMeter, PasswordStrengthChecklist, and validatePassword share exact special-char parity (including ; and ')", () => {
  const { PasswordStrengthMeter, PasswordStrengthChecklist, evaluatePasswordStrength } = pwdChecklistMod;
  const { validatePassword } = emailAuthFormMod;

  assert.equal(
    renderToStaticMarkup(React.createElement(PasswordStrengthMeter, { password: "" })),
    "",
    "Empty password must hide PasswordStrengthMeter"
  );

  const partialHtml = renderToStaticMarkup(
    React.createElement(PasswordStrengthMeter, { password: "abc" })
  );
  assert.ok(partialHtml.includes('aria-label="Password strength: 0 of 4 requirements met"'));

  for (const candidate of ["DoctorPass1;", "DoctorPass1'", "Clinic@2026", "Weak1234"]) {
    const strength = evaluatePasswordStrength(candidate);
    const allMet =
      strength.hasMinLength &&
      strength.hasUpper &&
      strength.hasLower &&
      strength.hasNumber &&
      strength.hasSpecial;
    const validated = validatePassword(candidate);
    assert.equal(
      validated.isValid,
      allMet,
      `Mismatch between evaluatePasswordStrength and validatePassword for "${candidate}"`
    );
  }

  const fullHtml = renderToStaticMarkup(
    React.createElement(PasswordStrengthMeter, { password: "DoctorPass1;" })
  );
  assert.ok(fullHtml.includes('aria-label="Password strength: 4 of 4 requirements met"'));

  const checklistHtml = renderToStaticMarkup(
    React.createElement(PasswordStrengthChecklist, { password: "DoctorPass1'" })
  );
  assert.ok(checklistHtml.includes("text-brand-700 font-semibold"));
});

check("EmailAuthForm renders isolated controls for login, register, and verify modes", () => {
  const EmailAuthForm = emailAuthFormMod.default;

  const loginHtml = renderToStaticMarkup(
    React.createElement(EmailAuthForm, { mode: "login", initialEmail: "owner@clinic.com" })
  );
  assert.ok(loginHtml.includes(">Login</h1>"));
  assert.ok(loginHtml.includes("Clinic staff? Sign in directly on your clinic"));
  assert.ok(!loginHtml.includes('id="full-name"'));
  assert.ok(!loginHtml.includes('id="confirm-password"'));
  assert.ok(!loginHtml.includes("Password strength:"), "Login mode must never render PasswordStrengthMeter");

  const registerHtml = renderToStaticMarkup(
    React.createElement(EmailAuthForm, { mode: "register" })
  );
  assert.ok(registerHtml.includes(">Registration</h1>"));
  assert.ok(registerHtml.includes('id="full-name"'));
  assert.ok(registerHtml.includes('id="confirm-password"'));

  const verifyHtml = renderToStaticMarkup(
    React.createElement(EmailAuthForm, {
      mode: "verify",
      initialEmail: "owner@clinic.com",
      initialToken: "654321",
    })
  );
  assert.ok(verifyHtml.includes('id="verification-code"'));
  assert.ok(verifyHtml.includes("Resend code"));
  assert.ok(verifyHtml.includes("Verify &amp; Activate Practice"));
});

check("EmailAuthForm renders Google Sign-In section on login and register when NEXT_PUBLIC_GOOGLE_CLIENT_ID is set", () => {
  const EmailAuthForm = emailAuthFormMod.default;
  const prevClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  try {
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com";

    const loginHtml = renderToStaticMarkup(
      React.createElement(EmailAuthForm, { mode: "login" })
    );
    assert.ok(
      loginHtml.includes("Continue with Google") && loginHtml.includes("or login with social platforms"),
      "Login mode must render Continue with Google UI when NEXT_PUBLIC_GOOGLE_CLIENT_ID is configured"
    );

    const registerHtml = renderToStaticMarkup(
      React.createElement(EmailAuthForm, { mode: "register" })
    );
    assert.ok(
      registerHtml.includes("Continue with Google") && registerHtml.includes("or register with social platforms"),
      "Register mode must render Continue with Google UI when NEXT_PUBLIC_GOOGLE_CLIENT_ID is configured"
    );

    const verifyHtml = renderToStaticMarkup(
      React.createElement(EmailAuthForm, { mode: "verify", initialEmail: "owner@clinic.com" })
    );
    assert.ok(
      !verifyHtml.includes("Continue with Google"),
      "Verify mode must not render Google Sign-In section"
    );
  } finally {
    if (prevClientId === undefined) {
      delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    } else {
      process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = prevClientId;
    }
  }
});

console.log(`\nScorecard: ${passed}/${passed + failed} checks passed`);
if (failed > 0) process.exit(1);
