import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import ts from "typescript";

const require = createRequire(import.meta.url);

const root = process.cwd();
const phoneLib = fs.readFileSync(path.join(root, "lib/phone.ts"), "utf8");
const phoneInput = fs.readFileSync(path.join(root, "components/ui/CountryPhoneInput.tsx"), "utf8");
const countryFlag = fs.readFileSync(path.join(root, "components/ui/CountryFlag.tsx"), "utf8");
const staffTab = fs.readFileSync(path.join(root, "components/dashboard/StaffTab.tsx"), "utf8");
const staffSchema = fs.readFileSync(path.join(root, "backend/app/schemas/staff.py"), "utf8");

// Dynamically transpile lib/phone.ts for runtime unit tests
const jsCode = ts.transpileModule(phoneLib, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const phoneModule = await import(
  "data:text/javascript;base64," + Buffer.from(jsCode).toString("base64")
);

const {
  COUNTRY_DIAL_CODES,
  DEFAULT_COUNTRY_ISO,
  getCountryByIso,
  parsePhoneWithCountry,
  formatPhoneWithCountry,
  getLocalPhoneWarning,
  validateStaffPhoneValue,
} = phoneModule;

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

console.log("Issue #75: Staff 10-Digit Mobile & Country Code Verification");

check("lib/phone.ts defaults to India (+91) and enforces /^[6-9]\\d{9}$/", () => {
  assert.equal(DEFAULT_COUNTRY_ISO, "IN");
  const india = getCountryByIso("IN");
  assert.equal(india.dialCode, "+91");
  assert.equal(india.minDigits, 10);
  assert.equal(india.maxDigits, 10);
  assert(india.mobilePattern.test("9876543210"));
  assert(!india.mobilePattern.test("5876543210"));
});

check("lib/phone.ts COUNTRY_DIAL_CODES has all countries sorted alphabetically A-Z", () => {
  const names = COUNTRY_DIAL_CODES.map((c) => c.name);
  assert(names.length >= 190, `Expected at least 190 countries, got ${names.length}`);
  const sorted = [...names].sort((a, b) => a.localeCompare(b));
  assert.deepStrictEqual(names, sorted, "Country list must be sorted A-Z");
});

check("CountryPhoneInput provides SVG flag (flag-icons), syncs external state, and resets touched state", () => {
  assert(phoneInput.includes('aria-haspopup="listbox"'));
  assert(phoneInput.includes("<CountryFlag"));
  assert(phoneInput.includes("maxLength={selectedCountry.maxDigits}"));
  assert(phoneInput.includes("lastEmittedValueRef"));
  assert(phoneInput.includes("preserveCountryPrefix: true"));
  assert(countryFlag.includes("flag-icons/css/flag-icons.min.css"));
  assert(countryFlag.includes("fi fi-${code}"));
  assert(staffTab.includes("setStaffFormTouched({})"));
  const flagIconsDir = path.dirname(require.resolve("flag-icons/package.json"));
  for (const country of COUNTRY_DIAL_CODES) {
    const svgPath = path.join(flagIconsDir, "flags/4x3", `${country.iso.toLowerCase()}.svg`);
    assert(fs.existsSync(svgPath), `Missing flag-icons SVG for ${country.iso}`);
  }
});

check("StaffProfileContactCard.tsx (shared by StaffMemberForm and EditStaffModal) uses CountryPhoneInput and StaffTab uses validateStaffPhoneValue", () => {
  const staffMemberForm = fs.readFileSync(
    path.join(root, "components/dashboard/StaffMemberForm.tsx"),
    "utf8"
  );
  const editStaffModal = fs.readFileSync(
    path.join(root, "components/dashboard/EditStaffModal.tsx"),
    "utf8"
  );
  const profileContactCard = fs.readFileSync(
    path.join(root, "components/dashboard/StaffProfileContactCard.tsx"),
    "utf8"
  );
  assert(profileContactCard.includes('from "@/components/ui/CountryPhoneInput"'));
  assert(staffMemberForm.includes('from "@/components/dashboard/StaffProfileContactCard"'));
  assert(editStaffModal.includes('from "@/components/dashboard/StaffProfileContactCard"'));
  assert(staffTab.includes('from "@/lib/phone"'));
  assert.strictEqual(
    (profileContactCard.match(/<CountryPhoneInput/g) || []).length,
    1,
    "Expected shared CountryPhoneInput inside StaffProfileContactCard"
  );
});

check("backend/app/schemas/staff.py enforces strict +91 prefix and international repeated-digit checks", () => {
  assert(staffSchema.includes('INDIAN_MOBILE_REGEX = re.compile(r"^[6-9]\\d{9}$")'));
  assert(staffSchema.includes('digits.startswith("91")'));
  assert(staffSchema.includes("has_repeated_local"));
});

check("parsePhoneWithCountry preserves explicit +1 country on shared NANP area codes (809/242/876)", () => {
  for (const areaCode of ["809", "242", "876"]) {
    const resUs = parsePhoneWithCountry(`+1 ${areaCode}`, "US", { preserveCountryPrefix: true });
    assert.equal(resUs.country.iso, "US");
    assert.equal(resUs.localDigits, areaCode);

    const resCa = parsePhoneWithCountry(`+1 ${areaCode}5551234`, "CA", { preserveCountryPrefix: true });
    assert.equal(resCa.country.iso, "CA");
    assert.equal(resCa.localDigits, `${areaCode}5551234`);
  }

  // Space-delimited external load: "+1 8092345678" vs "+1809 2345678"
  const spacedUs = parsePhoneWithCountry("+1 8092345678", "IN");
  assert.equal(spacedUs.country.iso, "US");
  assert.equal(spacedUs.localDigits, "8092345678");

  const spacedDo = parsePhoneWithCountry("+1809 2345678", "IN");
  assert.equal(spacedDo.country.iso, "DO");
  assert.equal(spacedDo.localDigits, "2345678");

  // Unprefixed fallback resets to India when DEFAULT_COUNTRY_ISO is passed
  const unprefixed = parsePhoneWithCountry("9876543210", DEFAULT_COUNTRY_ISO);
  assert.equal(unprefixed.country.iso, "IN");
  assert.equal(unprefixed.localDigits, "9876543210");
});

check("formatPhoneWithCountry formats digits cleanly and returns empty string for empty digits", () => {
  const us = getCountryByIso("US");
  assert.equal(formatPhoneWithCountry(us, ""), "");
  assert.equal(formatPhoneWithCountry(us, "415-555-1234"), "+1 4155551234");
});

check("getLocalPhoneWarning & validateStaffPhoneValue enforce Indian and international rules", () => {
  const india = getCountryByIso("IN");
  const uk = getCountryByIso("GB");

  assert.equal(getLocalPhoneWarning("", india, false), null);
  assert.equal(getLocalPhoneWarning("", india, true), "Mobile number is required.");
  assert.equal(getLocalPhoneWarning("9876543210", india, true), null);
  assert.notEqual(getLocalPhoneWarning("5876543210", india, true), null);
  assert.notEqual(getLocalPhoneWarning("9999999999", india, true), null);
  assert.notEqual(getLocalPhoneWarning("987654321", india, true), null);

  assert.equal(getLocalPhoneWarning("7911123456", uk, true), null);
  assert.notEqual(getLocalPhoneWarning("9999999999", uk, true), null);

  assert.equal(validateStaffPhoneValue("+91 9876543210", true), null);
  assert.equal(validateStaffPhoneValue("+44 7911123456", true), null);
  assert.equal(validateStaffPhoneValue("+1 4155551234", true), null);
  assert.notEqual(validateStaffPhoneValue("+91 5876543210", true), null);
  assert.notEqual(validateStaffPhoneValue("+44 9999999999", true), null);
  assert.notEqual(validateStaffPhoneValue("+1 5555555555", true), null);
});

console.log(`Scorecard: ${passed}/${total} checks passed`);
