import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();
const codeCardSrc = fs.readFileSync(
  path.join(root, "components/dashboard/StaffResetCodeCard.tsx"),
  "utf8"
);
const staffTabSrc = fs.readFileSync(
  path.join(root, "components/dashboard/StaffTab.tsx"),
  "utf8"
);
const apiSrc = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");

// Extract pure helper functions from StaffResetCodeCard.tsx for runtime unit tests
const formatCountdownMatch = codeCardSrc.match(
  /export function formatCountdown[\s\S]*?\n\}/
);
const formatCodeMatch = codeCardSrc.match(
  /export function formatCodeWithSpace[\s\S]*?\n\}/
);
assert.ok(formatCountdownMatch, "formatCountdown must be exported from StaffResetCodeCard.tsx");
assert.ok(formatCodeMatch, "formatCodeWithSpace must be exported from StaffResetCodeCard.tsx");

const helpersJs = ts.transpileModule(
  `${formatCountdownMatch[0]}\n${formatCodeMatch[0]}`,
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }
).outputText;
const helpers = await import(
  "data:text/javascript;base64," + Buffer.from(helpersJs).toString("base64")
);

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

console.log("Issue #97 Phase 6: StaffResetCodeCard & StaffTab Verification");

check("formatCountdown formats 300s, 65s, 5s, 0s, and negative values cleanly", () => {
  assert.equal(helpers.formatCountdown(300), "5:00");
  assert.equal(helpers.formatCountdown(65), "1:05");
  assert.equal(helpers.formatCountdown(5), "0:05");
  assert.equal(helpers.formatCountdown(0), "0:00");
  assert.equal(helpers.formatCountdown(-12), "0:00");
});

check("formatCodeWithSpace formats 6-digit codes as 123 456 and preserves non-6-digit strings", () => {
  assert.equal(helpers.formatCodeWithSpace("012345"), "012 345");
  assert.equal(helpers.formatCodeWithSpace("987654"), "987 654");
  assert.equal(helpers.formatCodeWithSpace("123"), "123");
});

check("StaffResetCodeCard exposes stable data-testid and status badges", () => {
  assert.match(codeCardSrc, /data-testid="staff-reset-code-card"/);
  assert.match(codeCardSrc, /Password set/);
  assert.match(codeCardSrc, /Not set up yet/);
  assert.match(codeCardSrc, /Show setup \/ reset code/);
  assert.match(codeCardSrc, /Hide code/);
  assert.match(codeCardSrc, /Go to Staff Login → Forgot \/ set up password, enter User ID/);
});

check("StaffResetCodeCard clears ephemeral state and timers on staff.id change, close, and unmount", () => {
  assert.match(codeCardSrc, /setCodeData\(null\)/);
  assert.match(codeCardSrc, /setSecondsLeft\(0\)/);
  assert.match(codeCardSrc, /\}, \[staff\.id, defaultOpen, fetchCode\]\)/);
  assert.match(codeCardSrc, /const intervalId = setInterval\(tick, 1000\)/);
  assert.match(codeCardSrc, /return \(\) => clearInterval\(intervalId\)/);
  assert.match(
    codeCardSrc,
    /activeStaffIdRef\.current !== targetStaffId \|\| !isOpenRef\.current/
  );
  assert.doesNotMatch(codeCardSrc, /localStorage|sessionStorage/);
});

check("StaffResetCodeCard auto-refreshes at 0 only while open and once per expiry", () => {
  assert.match(codeCardSrc, /remaining <= 0 &&[\s\S]*isOpenRef\.current &&/);
  assert.match(codeCardSrc, /lastAutoRefetchedExpiryRef\.current !== codeData\.expires_at/);
  assert.match(codeCardSrc, /fetchCode\(staff\.id\)/);
});

check("StaffResetCodeCard uses AGENTS.md h-10 and rounded-xl ergonomics", () => {
  assert.match(codeCardSrc, /h-10[\s\S]*rounded-xl/);
});

check("StaffTab mounts StaffResetCodeCard keyed by selectedStaff.id for owners only", () => {
  assert.match(staffTabSrc, /doctor\.user_type !== "staff"/);
  assert.match(staffTabSrc, /<StaffResetCodeCard[\s\S]*key=\{selectedStaff\.id\}/);
  assert.match(staffTabSrc, /Set up pending/);
  assert.match(staffTabSrc, /Login enabled/);
  assert.match(staffTabSrc, /Show setup code/);
});

check("StaffTab and lib/api.ts contain zero legacy owner-set password state or helpers", () => {
  for (const forbidden of [
    "recentPasswords",
    "resetPasswordStaff",
    "newPasswordInput",
    "editPasswordInput",
    "resetStaffPassword",
  ]) {
    assert.ok(
      !staffTabSrc.includes(forbidden),
      `StaffTab.tsx must not reference ${forbidden}`
    );
  }
  assert.doesNotMatch(apiSrc, /\bresetStaffPassword\b/, "lib/api.ts must not export resetStaffPassword");
});

console.log(`\nScorecard: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
