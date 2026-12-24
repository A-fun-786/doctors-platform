/**
 * Pure vitals calculation, unit conversion, and abnormal threshold utilities.
 * Thresholds mirror backend `emr_encounters_service.py` (PRD §4.3).
 */

export interface VitalsFlagInput {
  bp_systolic?: number | null;
  bp_diastolic?: number | null;
  pulse_bpm?: number | null;
  temperature_c?: number | null;
  temperature_f?: number | null;
  spo2_pct?: number | null;
}

export interface VitalsAbnormalFlags {
  fever: boolean;
  bp_high: boolean;
  bp_low: boolean;
  low_spo2: boolean;
  pulse_abnormal: boolean;
  has_any: boolean;
}

export const VITALS_BOUNDS = {
  bp_systolic: { min: 40, max: 300 },
  bp_diastolic: { min: 20, max: 200 },
  pulse_bpm: { min: 20, max: 260 },
  temperature_c: { min: 25, max: 45 },
  temperature_f: { min: 77, max: 113 },
  spo2_pct: { min: 0, max: 100 },
  weight_kg: { minExclusive: 0, max: 500 },
  height_cm: { minExclusive: 0, max: 300 },
  respiratory_rate: { min: 4, max: 80 },
} as const;

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Compute BMI = weight_kg / (height_m^2) rounded to 2 decimal places.
 * Returns null if weight or height is missing, non-finite, or <= 0.
 */
export function calculateBmi(
  weightKg?: number | null,
  heightCm?: number | null
): number | null {
  if (
    weightKg === null ||
    weightKg === undefined ||
    heightCm === null ||
    heightCm === undefined ||
    !Number.isFinite(weightKg) ||
    !Number.isFinite(heightCm) ||
    weightKg <= 0 ||
    heightCm <= 0
  ) {
    return null;
  }
  const heightM = heightCm / 100;
  return roundTo(weightKg / (heightM * heightM), 2);
}

/**
 * Convert Fahrenheit to canonical Celsius rounded to 2 decimal places.
 */
export function fahrenheitToCelsius(f?: number | null): number | null {
  if (f === null || f === undefined || !Number.isFinite(f)) {
    return null;
  }
  return roundTo(((f - 32) * 5) / 9, 2);
}

/**
 * Convert Celsius to Fahrenheit rounded to 1 decimal place.
 */
export function celsiusToFahrenheit(c?: number | null): number | null {
  if (c === null || c === undefined || !Number.isFinite(c)) {
    return null;
  }
  return roundTo((c * 9) / 5 + 32, 1);
}

/**
 * Parse a form string or number into a finite number, or null when empty/invalid.
 */
export function parseVitalNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Evaluate adult physiological abnormal thresholds defined in PRD §4.3:
 * - Fever: >= 38.0 °C (100.4 °F)
 * - BP High: systolic >= 140 or diastolic >= 90
 * - BP Low: systolic < 90 or diastolic < 60
 * - Low SpO2: < 95%
 * - Pulse Abnormal: < 50 or > 110 bpm
 */
export function evaluateVitalsAbnormalFlags(
  vitals: VitalsFlagInput
): VitalsAbnormalFlags {
  const tempC =
    vitals.temperature_c !== null && vitals.temperature_c !== undefined
      ? vitals.temperature_c
      : fahrenheitToCelsius(vitals.temperature_f);

  const fever = tempC !== null && Number.isFinite(tempC) && tempC >= 38.0;
  const bp_high =
    (vitals.bp_systolic !== null &&
      vitals.bp_systolic !== undefined &&
      vitals.bp_systolic >= 140) ||
    (vitals.bp_diastolic !== null &&
      vitals.bp_diastolic !== undefined &&
      vitals.bp_diastolic >= 90);
  const bp_low =
    (vitals.bp_systolic !== null &&
      vitals.bp_systolic !== undefined &&
      vitals.bp_systolic < 90) ||
    (vitals.bp_diastolic !== null &&
      vitals.bp_diastolic !== undefined &&
      vitals.bp_diastolic < 60);
  const low_spo2 =
    vitals.spo2_pct !== null &&
    vitals.spo2_pct !== undefined &&
    vitals.spo2_pct < 95;
  const pulse_abnormal =
    vitals.pulse_bpm !== null &&
    vitals.pulse_bpm !== undefined &&
    (vitals.pulse_bpm < 50 || vitals.pulse_bpm > 110);

  const has_any = fever || bp_high || bp_low || low_spo2 || pulse_abnormal;
  return {
    fever,
    bp_high,
    bp_low,
    low_spo2,
    pulse_abnormal,
    has_any,
  };
}
