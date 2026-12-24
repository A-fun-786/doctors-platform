import { PatientAllergyStatus, TimelineVitals } from "@/lib/api";

export const BLOOD_GROUP_OPTIONS = [
  "A+",
  "A-",
  "B+",
  "B-",
  "O+",
  "O-",
  "AB+",
  "AB-",
] as const;

export const PATIENT_GENDER_OPTIONS = ["Male", "Female", "Other"] as const;

export type VitalsSeverity = "normal" | "warning" | "danger";

export interface VitalsAlertResult {
  bp: VitalsSeverity;
  temp: VitalsSeverity;
  spo2: VitalsSeverity;
  pulse: VitalsSeverity;
}

export interface AllergyBannerMetadata {
  status: PatientAllergyStatus;
  tone: "warning" | "success" | "danger";
  shortLabel: string;
  label: string;
  badgeClass: string;
  bannerClass: string;
}

/** Convert Celsius to Fahrenheit rounded to 1 decimal place. */
export function celsiusToFahrenheit(tempC: number): number {
  return Math.round(((tempC * 9) / 5 + 32) * 10) / 10;
}

/** Convert Fahrenheit to Celsius rounded to 1 decimal place. */
export function fahrenheitToCelsius(tempF: number): number {
  return Math.round((((tempF - 32) * 5) / 9) * 10) / 10;
}

/** Format temperature stored in Celsius into the requested display unit. */
export function formatTemperature(
  tempC: number | null | undefined,
  unit: "F" | "C" = "F"
): string {
  if (tempC === null || tempC === undefined || Number.isNaN(tempC)) {
    return "—";
  }
  if (unit === "C") {
    return `${Math.round(tempC * 10) / 10} °C`;
  }
  return `${celsiusToFahrenheit(tempC)} °F`;
}

/** Compute BMI (kg/m^2) rounded to 1 decimal place when weight and height are valid. */
export function computeBmi(
  weightKg: number | null | undefined,
  heightCm: number | null | undefined
): number | null {
  if (
    weightKg === null ||
    weightKg === undefined ||
    heightCm === null ||
    heightCm === undefined ||
    Number.isNaN(weightKg) ||
    Number.isNaN(heightCm) ||
    weightKg <= 0 ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  return Math.round((weightKg / (heightM * heightM)) * 10) / 10;
}

/** Evaluate clinical threshold alerts for a partial or complete vitals snapshot. */
export function evaluateVitalsAlerts(
  vitals: Partial<
    Pick<
      TimelineVitals,
      "bp_systolic" | "bp_diastolic" | "temperature_c" | "spo2_pct" | "pulse_bpm"
    >
  > | null | undefined
): VitalsAlertResult {
  if (!vitals) {
    return { bp: "normal", temp: "normal", spo2: "normal", pulse: "normal" };
  }

  let bp: VitalsSeverity = "normal";
  const sys = vitals.bp_systolic;
  const dia = vitals.bp_diastolic;
  if (
    (sys !== null && sys !== undefined && (sys >= 160 || sys < 90)) ||
    (dia !== null && dia !== undefined && (dia >= 100 || dia < 60))
  ) {
    bp = "danger";
  } else if (
    (sys !== null && sys !== undefined && sys >= 140) ||
    (dia !== null && dia !== undefined && dia >= 90)
  ) {
    bp = "warning";
  }

  let temp: VitalsSeverity = "normal";
  const t = vitals.temperature_c;
  if (t !== null && t !== undefined && !Number.isNaN(t)) {
    if (t >= 39.0 || t <= 35.0) {
      temp = "danger";
    } else if (t >= 38.0 || t < 36.0) {
      temp = "warning";
    }
  }

  let spo2: VitalsSeverity = "normal";
  const s = vitals.spo2_pct;
  if (s !== null && s !== undefined && !Number.isNaN(s)) {
    if (s < 90) {
      spo2 = "danger";
    } else if (s < 95) {
      spo2 = "warning";
    }
  }

  let pulse: VitalsSeverity = "normal";
  const p = vitals.pulse_bpm;
  if (p !== null && p !== undefined && !Number.isNaN(p)) {
    if (p < 40 || p > 130) {
      pulse = "danger";
    } else if (p < 50 || p > 110) {
      pulse = "warning";
    }
  }

  return { bp, temp, spo2, pulse };
}

/** Derive whole-year age from explicit age_years or YYYY-MM-DD date_of_birth. */
export function computePatientAge(
  patient: {
    age_years?: number | null;
    date_of_birth?: string | null;
  } | null | undefined,
  referenceDate: Date = new Date()
): number | null {
  if (!patient) return null;
  if (
    patient.age_years !== null &&
    patient.age_years !== undefined &&
    !Number.isNaN(patient.age_years) &&
    patient.age_years >= 0
  ) {
    return Math.floor(patient.age_years);
  }
  if (!patient.date_of_birth) return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(patient.date_of_birth.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  let age = referenceDate.getFullYear() - year;
  const currentMonth = referenceDate.getMonth() + 1;
  const currentDay = referenceDate.getDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }
  if (age < 0 || age > 130) return null;
  return age;
}

/** Return semantic brand/amber/rose styling and labels for allergy status. */
export function getAllergyBannerTone(
  status: PatientAllergyStatus | null | undefined,
  allergies?: string[] | null
): AllergyBannerMetadata {
  if (status === "RECORDED") {
    const cleanList = (allergies || []).filter((item) => item && item.trim());
    return {
      status: "RECORDED",
      tone: "danger",
      shortLabel:
        cleanList.length > 0
          ? `${cleanList.length} ${cleanList.length === 1 ? "Allergy" : "Allergies"}`
          : "Allergies",
      label:
        cleanList.length > 0
          ? `Allergies: ${cleanList.join(", ")}`
          : "Allergies Recorded",
      badgeClass: "bg-rose-50 text-rose-800 border-rose-200",
      bannerClass: "bg-rose-50 border-rose-200 text-rose-900",
    };
  }

  if (status === "NKDA") {
    return {
      status: "NKDA",
      tone: "success",
      shortLabel: "NKDA",
      label: "NKDA (No Known Drug Allergies)",
      badgeClass: "bg-brand-50 text-brand-800 border-brand-200",
      bannerClass: "bg-brand-50 border-brand-200 text-brand-900",
    };
  }

  return {
    status: "UNASSESSED",
    tone: "warning",
    shortLabel: "Unassessed",
    label: "Allergies Unassessed",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
    bannerClass: "bg-amber-50 border-amber-200 text-amber-900",
  };
}
