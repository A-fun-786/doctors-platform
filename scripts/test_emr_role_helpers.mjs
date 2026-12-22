import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import ts from "typescript";

const root = process.cwd();
const apiTsSource = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");

function transpileCjs(source) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
}

function loadApiModule() {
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
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  };
  const fn = new Function("exports", "require", "module", transpileCjs(apiTsSource));
  fn(mod.exports, sandboxRequire, mod);
  return mod.exports;
}

const api = loadApiModule();

const roleCases = [
  ["Doctor", [true, false, false, false]],
  ["Junior Doctor", [true, false, false, false]],
  ["Senior Nurse", [false, false, false, true]],
  ["Receptionist", [false, false, false, true]],
  ["Medical Assistant", [false, false, false, true]],
  ["Front Desk Coordinator", [false, false, false, true]],
  ["Lab Technician", [false, false, true, false]],
  ["Pathologist Assistant", [false, false, true, false]],
  ["Pharmacist", [false, true, false, false]],
  ["Clinical Pharmacist", [false, true, false, false]],
  ["Billing Executive", [false, false, false, false]],
  ["Lab Tech Triage Assistant", [false, false, true, false]],
];

for (const [role, expected] of roleCases) {
  const got = [
    api.isDoctorRole(role),
    api.isPharmacistRole(role),
    api.isLabTechRole(role),
    api.isEmrTriageRole(role),
  ];
  assert.deepEqual(got, expected, `Role classification mismatch for "${role}"`);
}

// Actor capability matrix
const owner = { user_type: "doctor", scope: "tenant", role: "Owner" };
const ownerPortal = { user_type: "doctor", scope: "owner_portal", role: "Owner" };
const staffDoc = { user_type: "staff", scope: "tenant", role: "Junior Doctor" };
const nurse = { user_type: "staff", scope: "tenant", role: "Nurse" };
const labTech = { user_type: "staff", scope: "tenant", role: "Lab Technician" };
const pharmacist = { user_type: "staff", scope: "tenant", role: "Pharmacist" };
const billing = { user_type: "staff", scope: "tenant", role: "Billing Executive" };

assert.equal(api.canAccessPatientsDirectory(owner), true);
assert.equal(api.canAccessPatientsDirectory(ownerPortal), false);
assert.equal(api.canAccessPatientsDirectory(staffDoc), false);
assert.equal(api.canAccessPatientsDirectory(nurse), false);

assert.equal(api.canWriteEmrClinical(owner), true);
assert.equal(api.canWriteEmrClinical(ownerPortal), false);
assert.equal(api.canWriteEmrClinical(staffDoc), true);
assert.equal(api.canWriteEmrClinical(nurse), false);
assert.equal(api.canWriteEmrClinical(labTech), false);
assert.equal(api.canWriteEmrClinical(pharmacist), false);

assert.equal(api.canUseEmrTriage(owner), true);
assert.equal(api.canUseEmrTriage(ownerPortal), false);
assert.equal(api.canUseEmrTriage(staffDoc), true);
assert.equal(api.canUseEmrTriage(nurse), true);
assert.equal(api.canUseEmrTriage(labTech), false);
assert.equal(api.canUseEmrTriage(pharmacist), false);

assert.equal(api.canUploadEmrAttachments(owner), true);
assert.equal(api.canUploadEmrAttachments(ownerPortal), false);
assert.equal(api.canUploadEmrAttachments(staffDoc), true);
assert.equal(api.canUploadEmrAttachments(nurse), true);
assert.equal(api.canUploadEmrAttachments(labTech), true);
assert.equal(api.canUploadEmrAttachments(pharmacist), false);
assert.equal(api.canUploadEmrAttachments(billing), false);

console.log("test_emr_role_helpers: PASS");
