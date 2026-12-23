import type { StaffMember } from "./api";

export const STAFF_ROLE_OPTIONS = [
  "Doctor",
  "Pharmacist",
  "Nurse",
  "Receptionist",
  "Other",
] as const;

export const STAFF_SPECIALITY_OPTIONS = [
  "General Physician",
  "Cardiologist",
  "Dermatologist",
  "Pediatrician",
  "Gynecologist & Obstetrician",
  "Orthopedic Surgeon",
  "Neurologist",
  "ENT Specialist",
  "Psychiatrist",
  "Dentist",
  "Ophthalmologist",
  "Endocrinologist",
  "Pulmonologist",
  "Gastroenterologist",
  "General Surgeon",
  "Oncologist",
  "Radiologist",
  "Pathologist",
  "Nephrologist",
  "Urologist",
  "Emergency Medicine",
  "Other Specialist",
] as const;

export type StaffQuickFilter = "all" | "doctors" | "active" | "off_duty" | "portal";

export interface StaffFilterCounts {
  all: number;
  doctors: number;
  active: number;
  portal: number;
}

const EMPLOYMENT_TYPE_LABELS: Record<string, string> = {
  full_time: "Full Time",
  part_time: "Part Time",
  contract: "Contract",
  shift: "Shift Based",
};

const HONORIFICS = new Set([
  "dr", "dr.", "doctor", "mr", "mr.", "mrs", "mrs.", "ms", "ms.",
  "prof", "prof.", "nurse", "sister", "brother",
]);

/** Derive 1-2 uppercase initials from a staff member's full name, skipping honorifics. */
export function getStaffInitials(fullName?: string | null): string {
  const tokens = (fullName || "").trim().split(/\s+/).filter(Boolean);
  const filtered = tokens.filter((t) => !HONORIFICS.has(t.toLowerCase()));
  const parts = filtered.length > 0 ? filtered : tokens;
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}

/** Map backend employment_type codes to human-readable shift/schedule labels. */
export function formatEmploymentTypeLabel(employmentType?: string | null): string {
  const key = (employmentType || "").trim().toLowerCase();
  if (!key) return "Full Time";
  return EMPLOYMENT_TYPE_LABELS[key] || key.replace(/_/g, " ");
}

const EMAIL_REGEX =
  /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/;

/** Format integer paise as INR currency string, returning "₹0" for non-positive or invalid values. */
export function formatINR(paise: number): string {
  if (!Number.isFinite(paise) || paise <= 0) return "₹0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

/** Safely parse a rupees input string/number into non-negative integer paise. */
export function parseSalaryRupeesToPaise(rupeesInput: string | number | null | undefined): number {
  if (rupeesInput === null || rupeesInput === undefined || rupeesInput === "") return 0;
  const numeric =
    typeof rupeesInput === "number"
      ? rupeesInput
      : parseFloat(String(rupeesInput).replace(/,/g, "").trim());
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  return Math.round(numeric * 100);
}

/** Normalize clinic name or slug into a lowercase alphanumeric domain label. */
export function sanitizeClinicSlug(clinicName?: string | null, tenantSlug?: string | null): string {
  const raw = (clinicName || "").trim() || (tenantSlug || "").trim() || "clinic";
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 30);
  return cleaned || "clinic";
}

function matchesHostDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function getDefaultBrandDomain(): string {
  const raw = (process.env.NEXT_PUBLIC_BRAND_NAME || "").trim() || "GoSmart Clinic";
  const slug = raw.toLowerCase().replace(/[^a-z0-9]/g, "") || "gosmartclinic";
  return `${slug}.com`;
}

export function getStaffBaseDomain(baseDomainOverride?: string): string {
  const override = (baseDomainOverride || "").trim().toLowerCase().replace(/\.+$/, "");
  if (override) return override;
  const envBase = (process.env.NEXT_PUBLIC_TENANT_BASE_DOMAIN || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (envBase) return envBase;
  const defaultDomain = getDefaultBrandDomain();
  const stagingDomain = `staging.${defaultDomain}`;
  if (typeof window !== "undefined") {
    const host = window.location.host.toLowerCase().replace(/\.+$/, "");
    if (matchesHostDomain(host, "localhost:3000")) return "localhost:3000";
    if (matchesHostDomain(host, stagingDomain)) return stagingDomain;
    if (matchesHostDomain(host, defaultDomain)) return defaultDomain;
  }
  return process.env.NODE_ENV === "production" ? defaultDomain : "localhost:3000";
}

/** Derive a preview staff User ID in `name@{slug}.{base_domain}` format. */
export function derivePreviewUsername(
  fullName: string,
  clinicName?: string | null,
  tenantSlug?: string | null,
  baseDomainOverride?: string
): string {
  const raw = (fullName || "").toLowerCase().trim();
  const baseDomain = getStaffBaseDomain(baseDomainOverride);
  const cleanTenantSlug = (tenantSlug || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "");
  const clinicDomainLabel = cleanTenantSlug || sanitizeClinicSlug(clinicName, tenantSlug);
  const domain = `${clinicDomainLabel}.${baseDomain}`;
  if (!raw) return `username@${domain}`;
  const tokens = raw.match(/[a-z0-9]+/g) || [];
  const filtered = tokens.filter((t) => !HONORIFICS.has(t));
  const parts = filtered.length > 0 ? filtered : tokens;
  if (parts.length === 0) return `staff@${domain}`;
  const localBase =
    parts.length === 1
      ? parts[0].slice(0, 30)
      : `${parts[0].slice(0, 14)}.${parts[parts.length - 1].slice(0, 14)}`;
  return `${localBase}@${domain}`;
}

/** Validate optional email format and return a user-friendly warning or null. */
export function getEmailWarning(email?: string | null): string | null {
  if (!email || !email.trim()) return null;
  if (!EMAIL_REGEX.test(email.trim())) {
    return "Please enter a valid email format (e.g. name@example.com).";
  }
  return null;
}

/** Validate both phone (via canonical phone validator) and optional email. */
export function validatePhoneAndEmail(
  phone: string,
  email: string | null | undefined,
  validatePhone: (value: string, required?: boolean) => string | null
): string | null {
  const phoneWarn = validatePhone(phone, false);
  if (phoneWarn) return phoneWarn;
  return getEmailWarning(email);
}

/** Compute all quick-filter counts in a single O(N) pass for scalable roster rendering. */
export function computeStaffFilterCounts(
  staffList: StaffMember[],
  isDoctorFn: (role?: string | null) => boolean
): StaffFilterCounts {
  let doctors = 0;
  let active = 0;
  let portal = 0;

  for (let i = 0; i < staffList.length; i++) {
    const s = staffList[i];
    if (isDoctorFn(s.role)) doctors++;
    if (s.status === "active") active++;
    if (s.can_login) portal++;
  }

  return {
    all: staffList.length,
    doctors,
    active,
    portal,
  };
}

/** Filter staff members by search query and quick filter with null-safe field checks. */
export function filterStaffMembers(
  staffList: StaffMember[],
  searchQuery: string,
  quickFilter: StaffQuickFilter,
  isDoctorFn: (role?: string | null) => boolean
): StaffMember[] {
  const query = (searchQuery || "").trim().toLowerCase();

  return staffList.filter((s) => {
    const matchesSearch =
      query === "" ||
      (s.full_name && s.full_name.toLowerCase().includes(query)) ||
      (s.username && s.username.toLowerCase().includes(query)) ||
      (s.role && s.role.toLowerCase().includes(query)) ||
      (s.speciality && s.speciality.toLowerCase().includes(query)) ||
      (s.phone && s.phone.toLowerCase().includes(query)) ||
      (s.email && s.email.toLowerCase().includes(query));

    if (!matchesSearch) return false;

    switch (quickFilter) {
      case "doctors":
        return isDoctorFn(s.role);
      case "active":
        return s.status === "active";
      case "off_duty":
        return s.status !== "active";
      case "portal":
        return Boolean(s.can_login);
      case "all":
      default:
        return true;
    }
  });
}

/** Determine whether the edit form has unsaved modifications relative to the original staff record. */
export function isStaffMemberDirty(
  editing: StaffMember | null,
  original: StaffMember | undefined,
  editCustomRole: string,
  editPasswordInput: string
): boolean {
  if (!editing || !original) return false;

  const effectiveRole = editing.role === "Other" ? editCustomRole.trim() : editing.role;

  if (editPasswordInput.trim().length > 0) return true;
  if ((editing.full_name || "").trim() !== (original.full_name || "").trim()) return true;
  if (effectiveRole !== original.role) return true;
  if ((editing.speciality || "").trim() !== (original.speciality || "").trim()) return true;
  if ((editing.qualification || "").trim() !== (original.qualification || "").trim()) return true;
  if ((editing.registration_number || "").trim() !== (original.registration_number || "").trim()) return true;
  if ((editing.phone || "").trim() !== (original.phone || "").trim()) return true;
  if ((editing.email || "").trim() !== (original.email || "").trim()) return true;
  if (editing.status !== original.status) return true;
  if (editing.employment_type !== original.employment_type) return true;
  if (editing.base_salary_paise !== original.base_salary_paise) return true;
  if ((editing.emergency_contact || "").trim() !== (original.emergency_contact || "").trim()) return true;
  if ((editing.notes || "").trim() !== (original.notes || "").trim()) return true;
  if (Boolean(editing.can_login) !== Boolean(original.can_login)) return true;
  if (Boolean(editing.can_manage_inventory) !== Boolean(original.can_manage_inventory)) return true;
  if ((editing.username || "").trim() !== (original.username || "").trim()) return true;

  return false;
}
