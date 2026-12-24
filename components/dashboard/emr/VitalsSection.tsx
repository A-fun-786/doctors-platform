"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Activity, AlertTriangle, Check, Loader2, RefreshCw } from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import {
  EncounterVitalsSeedHint,
  TemperatureUnit,
  VitalsResponse,
  VitalsUpsertPayload,
} from "@/lib/emrEncountersApi";
import {
  calculateBmi,
  celsiusToFahrenheit,
  evaluateVitalsAbnormalFlags,
  fahrenheitToCelsius,
  parseVitalNumber,
  VITALS_BOUNDS,
} from "@/lib/emrVitalsUtils";

export interface VitalsSectionProps {
  vitals: VitalsResponse | null;
  seedHint?: EncounterVitalsSeedHint | null;
  defaultTempUnit?: TemperatureUnit | string;
  canEditVitals: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onSaveVitals: (payload: VitalsUpsertPayload) => Promise<void>;
  onRefreshVitalsAndFiles?: () => void;
}

interface VitalsFormState {
  bp_systolic: string;
  bp_diastolic: string;
  pulse_bpm: string;
  temperature: string;
  spo2_pct: string;
  weight_kg: string;
  height_cm: string;
  respiratory_rate: string;
}

const toStr = (v: number | string | null | undefined) =>
  v === null || v === undefined || v === "" ? "" : String(v);

function buildInitialForm(
  vitals: VitalsResponse | null,
  seedHint: EncounterVitalsSeedHint | null | undefined,
  unit: TemperatureUnit
): VitalsFormState {
  if (!vitals) {
    return {
      bp_systolic: "", bp_diastolic: "", pulse_bpm: "", temperature: "", spo2_pct: "",
      weight_kg: toStr(seedHint?.weight_kg), height_cm: toStr(seedHint?.height_cm), respiratory_rate: "",
    };
  }
  const tempVal =
    unit === "F"
      ? vitals.temperature_f ?? celsiusToFahrenheit(parseVitalNumber(vitals.temperature_c))
      : vitals.temperature_c ?? fahrenheitToCelsius(parseVitalNumber(vitals.temperature_f));
  return {
    bp_systolic: toStr(vitals.bp_systolic), bp_diastolic: toStr(vitals.bp_diastolic),
    pulse_bpm: toStr(vitals.pulse_bpm), temperature: toStr(tempVal),
    spo2_pct: toStr(vitals.spo2_pct), weight_kg: toStr(vitals.weight_kg),
    height_cm: toStr(vitals.height_cm), respiratory_rate: toStr(vitals.respiratory_rate),
  };
}

export default function VitalsSection({
  vitals,
  seedHint,
  defaultTempUnit = "F",
  canEditVitals,
  saving = false,
  refreshing = false,
  onSaveVitals,
  onRefreshVitalsAndFiles,
}: VitalsSectionProps) {
  const initialUnit: TemperatureUnit = defaultTempUnit?.toUpperCase() === "C" ? "C" : "F";
  const [tempUnit, setTempUnit] = useState<TemperatureUnit>(initialUnit);
  const [form, setForm] = useState<VitalsFormState>(() =>
    buildInitialForm(vitals, seedHint, initialUnit)
  );
  const [dirty, setDirty] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (!dirty) setForm(buildInitialForm(vitals, seedHint, tempUnit));
  }, [vitals, seedHint, tempUnit, dirty]);

  const liveBmi = useMemo(
    () => calculateBmi(parseVitalNumber(form.weight_kg), parseVitalNumber(form.height_cm)),
    [form.weight_kg, form.height_cm]
  );

  const liveFlags = useMemo(() => {
    const rawTemp = parseVitalNumber(form.temperature);
    return evaluateVitalsAbnormalFlags({
      bp_systolic: parseVitalNumber(form.bp_systolic),
      bp_diastolic: parseVitalNumber(form.bp_diastolic),
      pulse_bpm: parseVitalNumber(form.pulse_bpm),
      temperature_c: tempUnit === "C" ? rawTemp : null,
      temperature_f: tempUnit === "F" ? rawTemp : null,
      spo2_pct: parseVitalNumber(form.spo2_pct),
    });
  }, [form, tempUnit]);

  const handleFieldChange = (field: keyof VitalsFormState, value: string) => {
    setDirty(true);
    setSavedFeedback(false);
    setValidationError(null);
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleUnitToggle = (nextUnit: TemperatureUnit) => {
    if (nextUnit === tempUnit) return;
    const current = parseVitalNumber(form.temperature);
    const converted =
      current === null
        ? null
        : nextUnit === "C"
        ? fahrenheitToCelsius(current)
        : celsiusToFahrenheit(current);
    setTempUnit(nextUnit);
    setValidationError(null);
    if (converted !== null) {
      setForm((prev) => ({ ...prev, temperature: String(converted) }));
    }
  };

  const validateAndBuildPayload = (): VitalsUpsertPayload | null => {
    const bpSys = parseVitalNumber(form.bp_systolic);
    const bpDia = parseVitalNumber(form.bp_diastolic);
    const pulse = parseVitalNumber(form.pulse_bpm);
    const temp = parseVitalNumber(form.temperature);
    const spo2 = parseVitalNumber(form.spo2_pct);
    const weight = parseVitalNumber(form.weight_kg);
    const height = parseVitalNumber(form.height_cm);
    const resp = parseVitalNumber(form.respiratory_rate);
    const tempB = tempUnit === "F" ? VITALS_BOUNDS.temperature_f : VITALS_BOUNDS.temperature_c;
    const checks: Array<[boolean, string]> = [
      [bpSys !== null && (bpSys < VITALS_BOUNDS.bp_systolic.min || bpSys > VITALS_BOUNDS.bp_systolic.max), `Systolic BP must be ${VITALS_BOUNDS.bp_systolic.min}–${VITALS_BOUNDS.bp_systolic.max} mmHg.`],
      [bpDia !== null && (bpDia < VITALS_BOUNDS.bp_diastolic.min || bpDia > VITALS_BOUNDS.bp_diastolic.max), `Diastolic BP must be ${VITALS_BOUNDS.bp_diastolic.min}–${VITALS_BOUNDS.bp_diastolic.max} mmHg.`],
      [bpSys !== null && bpDia !== null && bpSys <= bpDia, "Systolic BP must be greater than Diastolic BP."],
      [pulse !== null && (pulse < VITALS_BOUNDS.pulse_bpm.min || pulse > VITALS_BOUNDS.pulse_bpm.max), `Pulse must be ${VITALS_BOUNDS.pulse_bpm.min}–${VITALS_BOUNDS.pulse_bpm.max} bpm.`],
      [temp !== null && (temp < tempB.min || temp > tempB.max), `Temperature must be ${tempB.min}–${tempB.max} °${tempUnit}.`],
      [spo2 !== null && (spo2 < 0 || spo2 > 100), "SpO2 must be 0–100%."],
      [weight !== null && (weight <= 0 || weight > VITALS_BOUNDS.weight_kg.max), `Weight must be > 0 and <= ${VITALS_BOUNDS.weight_kg.max} kg.`],
      [height !== null && (height <= 0 || height > VITALS_BOUNDS.height_cm.max), `Height must be > 0 and <= ${VITALS_BOUNDS.height_cm.max} cm.`],
      [resp !== null && (resp < VITALS_BOUNDS.respiratory_rate.min || resp > VITALS_BOUNDS.respiratory_rate.max), `Respiratory rate must be ${VITALS_BOUNDS.respiratory_rate.min}–${VITALS_BOUNDS.respiratory_rate.max} /min.`],
    ];
    const failedCheck = checks.find(([bad]) => bad);
    if (failedCheck) {
      setValidationError(failedCheck[1]);
      return null;
    }
    return {
      bp_systolic: bpSys !== null ? Math.round(bpSys) : null,
      bp_diastolic: bpDia !== null ? Math.round(bpDia) : null,
      pulse_bpm: pulse !== null ? Math.round(pulse) : null,
      temperature: temp,
      temperature_unit: temp !== null ? tempUnit : null,
      spo2_pct: spo2 !== null ? Math.round(spo2) : null,
      weight_kg: weight,
      height_cm: height,
      respiratory_rate: resp !== null ? Math.round(resp) : null,
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditVitals || saving) return;
    const payload = validateAndBuildPayload();
    if (!payload) return;
    setValidationError(null);
    try {
      await onSaveVitals(payload);
      setDirty(false);
      setSavedFeedback(true);
    } catch (err: unknown) {
      setValidationError(err instanceof Error ? err.message : "Failed to save vitals.");
    }
  };

  const fields: Array<{ key: keyof VitalsFormState; label: string; placeholder: string; step?: string }> = [
    { key: "bp_systolic", label: "BP Systolic (mmHg)", placeholder: "120" },
    { key: "bp_diastolic", label: "BP Diastolic (mmHg)", placeholder: "80" },
    { key: "pulse_bpm", label: "Pulse (bpm)", placeholder: "72" },
    { key: "temperature", label: `Temp (°${tempUnit})`, placeholder: tempUnit === "F" ? "98.6" : "37.0", step: "0.1" },
    { key: "spo2_pct", label: "SpO2 (%)", placeholder: "98" },
    { key: "weight_kg", label: "Weight (kg)", placeholder: "70", step: "0.1" },
    { key: "height_cm", label: "Height (cm)", placeholder: "170", step: "0.1" },
    { key: "respiratory_rate", label: "Resp. Rate (/min)", placeholder: "16" },
  ];

  const flagBadges: Array<{ active: boolean; label: string; variant: "danger" | "warning" }> = [
    { active: liveFlags.fever, label: "Fever", variant: "danger" },
    { active: liveFlags.bp_high, label: "High BP", variant: "danger" },
    { active: liveFlags.bp_low, label: "Low BP", variant: "warning" },
    { active: liveFlags.low_spo2, label: "Low SpO2", variant: "danger" },
    { active: liveFlags.pulse_abnormal, label: "Pulse Abnormal", variant: "warning" },
  ];

  const showSeedHint = !vitals && (seedHint?.weight_kg != null || seedHint?.height_cm != null);

  return (
    <Card className="p-4 sm:p-5 border-hospital-border bg-hospital-card">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <Activity className="w-4 h-4 text-brand-600" aria-hidden="true" />
            <h2 className="text-sm font-bold text-hospital-textMain">Vitals &amp; Measurements</h2>
            {liveBmi !== null && <Badge variant="default" className="text-[11px] font-bold">BMI {liveBmi}</Badge>}
            {flagBadges.filter((b) => b.active).map((b) => (
              <Badge key={b.label} variant={b.variant} className="text-[11px] font-semibold">{b.label}</Badge>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div role="group" aria-label="Temperature unit" className="inline-flex rounded-xl border border-hospital-border bg-hospital-surface p-0.5">
              {(["F", "C"] as const).map((unit) => (
                <button
                  key={unit}
                  type="button"
                  onClick={() => handleUnitToggle(unit)}
                  className={`px-2.5 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                    tempUnit === unit ? "bg-brand-600 text-white" : "text-hospital-textMuted hover:text-hospital-textMain"
                  }`}
                >
                  °{unit}
                </button>
              ))}
            </div>
            {onRefreshVitalsAndFiles && (
              <button
                type="button"
                onClick={onRefreshVitalsAndFiles}
                disabled={refreshing}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain bg-slate-50 hover:bg-slate-100 border border-hospital-border rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
                <span>Refresh Vitals &amp; Files</span>
              </button>
            )}
          </div>
        </div>

        {showSeedHint && (
          <p className="text-[11px] text-hospital-textMuted">
            Weight / height pre-filled from patient&apos;s prior baseline.
          </p>
        )}

        {validationError && (
          <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{validationError}</span>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {fields.map((f) => (
            <div key={f.key}>
              <label className="block text-[11px] font-semibold text-hospital-textMuted mb-1">{f.label}</label>
              <input
                type="number"
                step={f.step}
                inputMode={f.step ? "decimal" : "numeric"}
                placeholder={f.placeholder}
                value={form[f.key]}
                onChange={(e) => handleFieldChange(f.key, e.target.value)}
                disabled={!canEditVitals}
                className="w-full h-10 px-3 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-hospital-textMuted"
              />
            </div>
          ))}
        </div>

        {canEditVitals && (
          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-[11px] text-hospital-textMuted">
              {savedFeedback ? (
                <span className="inline-flex items-center gap-1 text-brand-700 font-semibold">
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Vitals saved</span>
                </span>
              ) : dirty ? "Unsaved vitals changes" : ""}
            </span>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-colors disabled:opacity-50 cursor-pointer">
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>{saving ? "Saving Vitals..." : "Save Vitals"}</span>
            </button>
          </div>
        )}
      </form>
    </Card>
  );
}
