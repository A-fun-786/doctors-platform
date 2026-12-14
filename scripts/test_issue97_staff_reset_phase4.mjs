import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();
const staffResetSrc = fs.readFileSync(path.join(root, "lib/staffReset.ts"), "utf8");
const apiSrc = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");
const emailAuthSrc = fs.readFileSync(path.join(root, "components/auth/EmailAuthForm.tsx"), "utf8");
const resetFormSrc = fs.readFileSync(
  path.join(root, "components/auth/StaffResetPasswordForm.tsx"),
  "utf8"
);
const checklistSrc = fs.readFileSync(
  path.join(root, "components/auth/PasswordStrengthChecklist.tsx"),
  "utf8"
);
const mandatoryModalSrc = fs.readFileSync(
  path.join(root, "components/auth/MandatoryChangePasswordModal.tsx"),
  "utf8"
);
const resetPageSrc = fs.readFileSync(
  path.join(root, "app/staff/reset-password/page.tsx"),
  "utf8"
);
const dashboardPageSrc = fs.readFileSync(path.join(root, "app/dashboard/page.tsx"), "utf8");

// Dynamically transpile lib/staffReset.ts for runtime unit tests
const jsCode = ts.transpileModule(staffResetSrc, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const staffReset = await import(
  "data:text/javascript;base64," + Buffer.from(jsCode).toString("base64")
);

const {
  RATE_LIMIT_MESSAGE,
  evaluatePasswordStrength,
  applyOtpPaste,
  applyOtpChange,
  applyOtpBackspace,
  validateStaffResetInput,
  formatResetPasswordError,
} = staffReset;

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

console.log("Issue #97 Phase 4: Staff Reset Password Robustness Verification");

// 1. Runtime OTP Tests
check("Sequential digit entry 0..5 clamps focus at index 5", () => {
  let digits = ["", "", "", "", "", ""];
  const expectedFocus = [1, 2, 3, 4, 5, 5];
  for (let i = 0; i < 6; i++) {
    const res = applyOtpChange(digits, i, String(i + 1));
    digits = res.digits;
    assert.equal(res.nextFocus, expectedFocus[i]);
  }
  assert.deepEqual(digits, ["1", "2", "3", "4", "5", "6"]);
});

check("Overwriting filled box without selection does not clobber next digit", () => {
  const initial = ["1", "2", "3", "4", "5", "6"];

  // Cursor after existing digit ("39" typed into box 2)
  const afterRes = applyOtpChange(initial, 2, "39");
  assert.deepEqual(afterRes.digits, ["1", "2", "9", "4", "5", "6"]);
  assert.equal(afterRes.nextFocus, 3);

  // Cursor before existing digit ("93" typed into box 2)
  const beforeRes = applyOtpChange(initial, 2, "93");
  assert.deepEqual(beforeRes.digits, ["1", "2", "9", "4", "5", "6"]);
  assert.equal(beforeRes.nextFocus, 3);

  // Typing same digit ("33" into box 2)
  const sameRes = applyOtpChange(initial, 2, "33");
  assert.deepEqual(sameRes.digits, ["1", "2", "3", "4", "5", "6"]);
  assert.equal(sameRes.nextFocus, 3);
});

check("Pasting 2 unrelated digits into filled box fills index and index + 1", () => {
  const initial = ["1", "2", "3", "4", "5", "6"];
  const res = applyOtpChange(initial, 1, "89");
  assert.deepEqual(res.digits, ["1", "8", "9", "4", "5", "6"]);
  assert.equal(res.nextFocus, 3);
});

check("Pasting 6 digits from box 0 or box 3 fills from index 0 and focuses 5", () => {
  const empty = ["", "", "", "", "", ""];
  const from0 = applyOtpPaste(empty, 0, "123456");
  assert.deepEqual(from0.digits, ["1", "2", "3", "4", "5", "6"]);
  assert.equal(from0.nextFocus, 5);

  const from3 = applyOtpPaste(["9", "", "", "", "", ""], 3, "654321");
  assert.deepEqual(from3.digits, ["6", "5", "4", "3", "2", "1"]);
  assert.equal(from3.nextFocus, 5);
});

check("Pasting formatted codes and >6 digits extracts first 6 digits cleanly", () => {
  const empty = ["", "", "", "", "", ""];
  assert.deepEqual(applyOtpPaste(empty, 0, "123-456").digits, ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(applyOtpPaste(empty, 0, " 123 456 ").digits, ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(applyOtpPaste(empty, 2, "Code: 987654!").digits, [
    "9",
    "8",
    "7",
    "6",
    "5",
    "4",
  ]);
  assert.deepEqual(applyOtpPaste(empty, 0, "123456789").digits, ["1", "2", "3", "4", "5", "6"]);
});

check("Pasting partial digits preserves untouched boxes and advances focus", () => {
  const res = applyOtpPaste(["1", "2", "", "", "5", "6"], 2, "45");
  assert.deepEqual(res.digits, ["1", "2", "4", "5", "5", "6"]);
  assert.equal(res.nextFocus, 4);
});

check("Non-numeric paste and typing non-digit in empty box are safe no-ops", () => {
  const state = ["1", "", "", "", "", ""];
  const pasteNoop = applyOtpPaste(state, 1, "abcdef");
  assert.deepEqual(pasteNoop.digits, state);
  assert.equal(pasteNoop.nextFocus, 1);

  const typeNonDigit = applyOtpChange(state, 1, "a");
  assert.deepEqual(typeNonDigit.digits, state);
  assert.equal(typeNonDigit.nextFocus, 1);
});

check("Backspace clears current filled box, or moves back from empty box", () => {
  const filled = applyOtpBackspace(["1", "2", "3", "", "", ""], 2);
  assert.deepEqual(filled.digits, ["1", "2", "", "", "", ""]);
  assert.equal(filled.nextFocus, 2);

  const emptyMove = applyOtpBackspace(["1", "2", "", "", "", ""], 2);
  assert.deepEqual(emptyMove.digits, ["1", "", "", "", "", ""]);
  assert.equal(emptyMove.nextFocus, 1);

  const atZero = applyOtpBackspace(["", "2", "", "", "", ""], 0);
  assert.deepEqual(atZero.digits, ["", "2", "", "", "", ""]);
  assert.equal(atZero.nextFocus, 0);
});

// 2. Runtime Validation & Error Tests
check("validateStaffResetInput enforces username, leading @ rejection, code, strength, and match", () => {
  const base = {
    username: "  riya.desk_1-a  ",
    code: "123456",
    newPassword: "StrongPassword1!",
    confirmPassword: "StrongPassword1!",
    isStrong: true,
  };

  assert.equal(validateStaffResetInput(base), null);
  assert.match(validateStaffResetInput({ ...base, username: "   " }) ?? "", /enter your Staff User ID/i);
  assert.match(validateStaffResetInput({ ...base, username: "@riya" }) ?? "", /cannot start with '@'/i);
  assert.equal(
    validateStaffResetInput({ ...base, username: "riya@clinic.gosmartclinic.com" }),
    null
  );
  assert.match(validateStaffResetInput({ ...base, username: "riya@" }) ?? "", /valid Staff User ID/i);
  assert.match(validateStaffResetInput({ ...base, username: "riya@clinic" }) ?? "", /valid Staff User ID/i);
  assert.match(validateStaffResetInput({ ...base, username: "ab" }) ?? "", /valid Staff User ID/i);
  assert.match(validateStaffResetInput({ ...base, username: "riya desk" }) ?? "", /valid Staff User ID/i);
  assert.match(validateStaffResetInput({ ...base, username: "riya/1" }) ?? "", /valid Staff User ID/i);

  assert.match(validateStaffResetInput({ ...base, code: "" }) ?? "", /full 6-digit code/i);
  assert.match(validateStaffResetInput({ ...base, code: "12345" }) ?? "", /full 6-digit code/i);
  assert.match(validateStaffResetInput({ ...base, code: "12345a" }) ?? "", /full 6-digit code/i);

  assert.match(validateStaffResetInput({ ...base, isStrong: false }) ?? "", /stronger password/i);
  assert.match(
    validateStaffResetInput({ ...base, confirmPassword: "DifferentPassword1!" }) ?? "",
    /do not match/i
  );
});

check("formatResetPasswordError maps 429, preserves 400 detail, and handles non-Error values", () => {
  const err429 = Object.assign(new Error("Too many requests"), { status: 429 });
  assert.deepEqual(formatResetPasswordError(err429), {
    message: RATE_LIMIT_MESSAGE,
    isRateLimited: true,
  });

  const err400 = Object.assign(new Error("Invalid User ID or code"), { status: 400 });
  assert.deepEqual(formatResetPasswordError(err400), {
    message: "Invalid User ID or code",
    isRateLimited: false,
  });

  assert.deepEqual(formatResetPasswordError("unexpected"), {
    message: "Failed to reset password.",
    isRateLimited: false,
  });
});

// 3. Runtime Password Strength Tests
check("evaluatePasswordStrength validates all 5 criteria and edge special characters", () => {
  assert.equal(evaluatePasswordStrength("Short1!").isStrong, false);
  assert.equal(evaluatePasswordStrength("noupper1!").hasUpper, false);
  assert.equal(evaluatePasswordStrength("NOLOWER1!").hasLower, false);
  assert.equal(evaluatePasswordStrength("NoNumber!").hasNumber, false);
  assert.equal(evaluatePasswordStrength("NoSpecial1").hasSpecial, false);

  for (const ch of ["~", "`", "[", "]", "\\"]) {
    const res = evaluatePasswordStrength(`ValidPass1${ch}`);
    assert.equal(res.isStrong, true, `Expected '${ch}' to satisfy special char requirement`);
  }
});

// 4. Source Contract Assertions
check("lib/api.ts exports ApiError, reset endpoints, and StaffMember.has_password", () => {
  assert.ok(apiSrc.includes("export class ApiError extends Error"));
  assert.ok(apiSrc.includes("has_password?: boolean"));
  assert.ok(apiSrc.includes("export async function getStaffResetCode("));
  assert.ok(apiSrc.includes("/reset-code"));
  assert.ok(apiSrc.includes("export async function resetStaffPasswordWithCode("));
  assert.ok(apiSrc.includes("/api/v1/auth/staff/reset-password"));

  const resetFnBlock = apiSrc.slice(
    apiSrc.indexOf("export async function resetStaffPasswordWithCode("),
    apiSrc.indexOf("export async function getDoctorProfile(")
  );
  assert.equal(resetFnBlock.includes("requireAuth: true"), false);
});

check("SubdomainLoginForm.tsx links to staff reset page cleanly and EmailAuthForm clears resetSuccess on submit", () => {
  const subdomainLoginSrc = fs.readFileSync(
    path.join(root, "components/auth/SubdomainLoginForm.tsx"),
    "utf8"
  );
  assert.ok(subdomainLoginSrc.includes('href="/staff/reset-password"'));
  assert.ok(subdomainLoginSrc.includes("Set up or reset password"));
  assert.ok(emailAuthSrc.includes("<ResetQueryObserver"));
  assert.ok(emailAuthSrc.includes("setResetSuccess(false);"));
  assert.ok(emailAuthSrc.includes("{resetSuccess && !error && ("));
  assert.equal(emailAuthSrc.includes("authRole"), false);
});

check("StaffResetPasswordForm.tsx meets OTP, ergonomics, logging, and redirect contracts", () => {
  assert.ok(resetFormSrc.includes('autoComplete={idx === 0 ? "one-time-code" : "off"}'));
  assert.ok(resetFormSrc.includes("h-11 pl-11"));
  assert.ok(resetFormSrc.includes('router.replace("/login?reset=1")'));
  assert.ok(resetFormSrc.includes("applyOtpChange"));
  assert.ok(resetFormSrc.includes("applyOtpPaste"));
  assert.ok(resetFormSrc.includes("applyOtpBackspace"));
  assert.ok(resetFormSrc.includes("validateStaffResetInput"));
  assert.ok(resetFormSrc.includes("formatResetPasswordError"));
  assert.ok(resetFormSrc.includes("disabled={submitting}"));
  assert.equal(/logger\.\w+\([^)]*(fullCode|newPassword|confirmPassword)/.test(resetFormSrc), false);
});

check("Reset page is Suspense-wrapped and isolated from dashboard bundle", () => {
  assert.ok(resetPageSrc.includes("<Suspense"));
  assert.ok(resetPageSrc.includes("<StaffResetPasswordForm />"));
  assert.equal(dashboardPageSrc.includes("StaffResetPasswordForm"), false);
  assert.equal(dashboardPageSrc.includes("staff/reset-password"), false);
});

check("PasswordStrengthChecklist is shared across reset form and MandatoryChangePasswordModal", () => {
  assert.ok(checklistSrc.includes('from "@/lib/staffReset"'));
  assert.ok(mandatoryModalSrc.includes("<PasswordStrengthChecklist"));
  assert.ok(resetFormSrc.includes("<PasswordStrengthChecklist"));
});

console.log(`\nScorecard: ${passed}/${total} checks passed`);
