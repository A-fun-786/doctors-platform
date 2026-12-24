"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Edit3, Globe, Loader2, Printer, Save, SlidersHorizontal, Thermometer } from "lucide-react";
import {
  ClinicSettingsResponse,
  ClinicSettingsUpdateRequest,
  RxLetterheadMode,
  RxPaperSize,
  Tenant,
  VitalsTempUnit,
  updateClinicSettings,
} from "@/lib/api";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";

export interface ResolvedEmrPreferences {
  timezone: string;
  vitals_temp_unit: VitalsTempUnit;
  rx_paper_size: RxPaperSize;
  rx_letterhead_mode: RxLetterheadMode;
  rx_letterhead_top_margin_mm: number;
}

export interface EmrDraftValues extends ResolvedEmrPreferences {
  marginInput: string;
}

export const EMR_DEFAULTS: ResolvedEmrPreferences = {
  timezone: "Asia/Kolkata",
  vitals_temp_unit: "F",
  rx_paper_size: "A4",
  rx_letterhead_mode: "digital",
  rx_letterhead_top_margin_mm: 35,
};

export const CURATED_IANA_TIMEZONES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata (IST, UTC+05:30)" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST, UTC+04:00)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT, UTC+08:00)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (JST, UTC+09:00)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "Europe/Berlin", label: "Europe/Berlin (CET/CEST)" },
  { value: "America/New_York", label: "America/New_York (ET)" },
  { value: "America/Chicago", label: "America/Chicago (CT)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
  { value: "Australia/Sydney", label: "Australia/Sydney (AET)" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
];

const SEGMENTED_FIELDS = [
  {
    key: "vitals_temp_unit" as const,
    label: "Vitals Temperature Unit",
    options: [
      { value: "F", label: "°F (Fahrenheit)" },
      { value: "C", label: "°C (Celsius)" },
    ],
  },
  {
    key: "rx_paper_size" as const,
    label: "Prescription Paper Size",
    options: [
      { value: "A4", label: "A4" },
      { value: "A5", label: "A5" },
    ],
  },
  {
    key: "rx_letterhead_mode" as const,
    label: "Rx Letterhead Mode",
    options: [
      { value: "digital", label: "Digital Header" },
      { value: "preprinted", label: "Pre-printed Letterhead" },
    ],
  },
] as const;

export function buildTimezoneOptions(
  currentTimezone: string
): ReadonlyArray<{ value: string; label: string }> {
  const trimmed = currentTimezone.trim();
  if (!trimmed || CURATED_IANA_TIMEZONES.some((opt) => opt.value === trimmed)) {
    return CURATED_IANA_TIMEZONES;
  }
  return [{ value: trimmed, label: `${trimmed} (Custom)` }, ...CURATED_IANA_TIMEZONES];
}

export function resolveEmrPreferences(
  clinicSettings: ClinicSettingsResponse | null,
  fallbackTenant?: Tenant | null
): ResolvedEmrPreferences {
  const rawTz = (clinicSettings?.timezone ?? fallbackTenant?.timezone ?? EMR_DEFAULTS.timezone).trim();
  const rawTemp = clinicSettings?.vitals_temp_unit ?? fallbackTenant?.vitals_temp_unit;
  const rawPaper = clinicSettings?.rx_paper_size ?? fallbackTenant?.rx_paper_size;
  const rawMode = clinicSettings?.rx_letterhead_mode ?? fallbackTenant?.rx_letterhead_mode;
  const rawMargin =
    clinicSettings?.rx_letterhead_top_margin_mm ?? fallbackTenant?.rx_letterhead_top_margin_mm;

  return {
    timezone: rawTz || EMR_DEFAULTS.timezone,
    vitals_temp_unit: rawTemp === "C" ? "C" : "F",
    rx_paper_size: rawPaper === "A5" ? "A5" : "A4",
    rx_letterhead_mode: rawMode === "preprinted" ? "preprinted" : "digital",
    rx_letterhead_top_margin_mm:
      typeof rawMargin === "number" && Number.isInteger(rawMargin) && rawMargin >= 0 && rawMargin <= 120
        ? rawMargin
        : EMR_DEFAULTS.rx_letterhead_top_margin_mm,
  };
}

export function validateAndBuildEmrPayload(
  draft: EmrDraftValues,
  baseline: ResolvedEmrPreferences
): { payload: ClinicSettingsUpdateRequest; error: string | null } {
  const trimmedTimezone = draft.timezone.trim();
  if (!trimmedTimezone) return { payload: {}, error: "Clinic timezone cannot be empty." };

  let parsedMargin = baseline.rx_letterhead_top_margin_mm;
  if (draft.rx_letterhead_mode === "preprinted") {
    const trimmedMargin = draft.marginInput.trim();
    if (!/^\d+$/.test(trimmedMargin)) {
      return { payload: {}, error: "Top margin must be a whole number between 0 and 120 mm." };
    }
    parsedMargin = Number(trimmedMargin);
    if (!Number.isSafeInteger(parsedMargin) || parsedMargin < 0 || parsedMargin > 120) {
      return { payload: {}, error: "Top margin must be between 0 and 120 mm." };
    }
  }

  const payload: ClinicSettingsUpdateRequest = {};
  if (trimmedTimezone !== baseline.timezone) payload.timezone = trimmedTimezone;
  if (draft.vitals_temp_unit !== baseline.vitals_temp_unit) payload.vitals_temp_unit = draft.vitals_temp_unit;
  if (draft.rx_paper_size !== baseline.rx_paper_size) payload.rx_paper_size = draft.rx_paper_size;
  if (draft.rx_letterhead_mode !== baseline.rx_letterhead_mode) payload.rx_letterhead_mode = draft.rx_letterhead_mode;
  if (draft.rx_letterhead_mode === "preprinted" && parsedMargin !== baseline.rx_letterhead_top_margin_mm) {
    payload.rx_letterhead_top_margin_mm = parsedMargin;
  }
  return { payload, error: null };
}

export interface EmrPreferencesSectionProps {
  clinicSettings: ClinicSettingsResponse | null;
  fallbackTenant?: Tenant | null;
  loading: boolean;
  isStaff: boolean;
  onSettingsUpdated: (updated: ClinicSettingsResponse) => void;
  onSuccess: (message: string) => void;
  onError: (message: string | null) => void;
}

const toDraft = (prefs: ResolvedEmrPreferences): EmrDraftValues => ({
  ...prefs,
  marginInput: String(prefs.rx_letterhead_top_margin_mm),
});

/**
 * Clinic-wide EMR & prescription print preferences section for SettingsTab.
 * Supports owner view/edit/cancel/save across 5 EMR settings and read-only view for staff.
 */
export default function EmrPreferencesSection({
  clinicSettings,
  fallbackTenant = null,
  loading,
  isStaff,
  onSettingsUpdated,
  onSuccess,
  onError,
}: EmrPreferencesSectionProps) {
  const timezoneId = useId();
  const marginId = useId();
  const resolved = useMemo(
    () => resolveEmrPreferences(clinicSettings, fallbackTenant),
    [clinicSettings, fallbackTenant]
  );
  const hasCachedData = Boolean(clinicSettings || fallbackTenant);
  const [isEditing, setIsEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<EmrDraftValues>(() => toDraft(resolved));
  const baselineRef = useRef<ResolvedEmrPreferences | null>(null);

  useEffect(() => {
    if (!isEditing) setDraft(toDraft(resolved));
  }, [isEditing, resolved]);

  const timezoneOptions = useMemo(() => buildTimezoneOptions(draft.timezone), [draft.timezone]);

  const handleEnterEdit = () => {
    if (loading || isStaff) return;
    baselineRef.current = resolved;
    setDraft(toDraft(resolved));
    onError(null);
    setIsEditing(true);
  };

  const handleCancel = () => {
    setDraft(toDraft(baselineRef.current ?? resolved));
    baselineRef.current = null;
    onError(null);
    setIsEditing(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isStaff) return;
    const { payload, error } = validateAndBuildEmrPayload(draft, baselineRef.current ?? resolved);
    if (error) {
      onError(error);
      return;
    }
    if (Object.keys(payload).length === 0) {
      baselineRef.current = null;
      onError(null);
      setIsEditing(false);
      return;
    }
    try {
      setSaving(true);
      onError(null);
      const updated = await updateClinicSettings(payload);
      baselineRef.current = null;
      onSettingsUpdated(updated);
      onSuccess("EMR & print preferences updated successfully!");
      setIsEditing(false);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : "Failed to update EMR & print preferences.");
    } finally {
      setSaving(false);
    }
  };

  if (isEditing && !isStaff) {
    return (
      <Card className="overflow-hidden border-slate-200/90">
        <form onSubmit={handleSave} className="p-5 sm:p-6 md:p-7 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                <SlidersHorizontal className="w-4.5 h-4.5 text-brand-600" />
                <span>Edit EMR &amp; Print Preferences</span>
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">Configure clinic timezone, vitals units, and prescription print layout.</p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={handleCancel} disabled={saving} className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors min-h-[38px] disabled:opacity-50 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold rounded-xl shadow-xs transition-colors disabled:opacity-50 min-h-[38px] cursor-pointer">
                {saving ? <><Loader2 className="w-4 h-4 animate-spin" /><span>Saving...</span></> : <><Save className="w-4 h-4" /><span>Save Preferences</span></>}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label htmlFor={timezoneId} className="block text-xs font-semibold text-slate-700 mb-1.5">Clinic Timezone</label>
              <div className="relative">
                <Globe className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select id={timezoneId} value={draft.timezone} disabled={saving} onChange={(e) => setDraft((p) => ({ ...p, timezone: e.target.value }))} className="w-full h-10 pl-11 pr-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500">
                  {timezoneOptions.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                </select>
              </div>
            </div>

            {SEGMENTED_FIELDS.map((field) => (
              <div key={field.key}>
                <span className="block text-xs font-semibold text-slate-700 mb-1.5">{field.label}</span>
                <div role="group" aria-label={field.label} className="grid grid-cols-2 gap-2">
                  {field.options.map((opt) => {
                    const selected = opt.value === draft[field.key];
                    return (
                      <button key={opt.value} type="button" disabled={saving} aria-pressed={selected} onClick={() => setDraft((p) => ({ ...p, [field.key]: opt.value }))} className={`h-10 px-3 rounded-xl border text-xs sm:text-sm font-semibold transition-colors cursor-pointer disabled:opacity-50 ${selected ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {draft.rx_letterhead_mode === "preprinted" && (
              <div className="md:col-span-2 max-w-sm">
                <label htmlFor={marginId} className="block text-xs font-semibold text-slate-700 mb-1.5">Pre-printed Letterhead Top Margin (mm)</label>
                <div className="relative">
                  <Printer className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input id={marginId} type="number" min={0} max={120} step={1} disabled={saving} value={draft.marginInput} onChange={(e) => setDraft((p) => ({ ...p, marginInput: e.target.value }))} placeholder="35" className="w-full h-10 pl-11 pr-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500" />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">Enter a whole number between 0 and 120 mm to leave room for physical letterhead.</p>
              </div>
            )}
          </div>
        </form>
      </Card>
    );
  }

  const summaryItems = [
    { icon: Globe, label: "Clinic Timezone", value: resolved.timezone },
    { icon: Thermometer, label: "Vitals Temperature Unit", value: resolved.vitals_temp_unit === "C" ? "°C (Celsius)" : "°F (Fahrenheit)" },
    { icon: Printer, label: "Prescription Paper Size", value: resolved.rx_paper_size },
    { icon: SlidersHorizontal, label: "Rx Letterhead Mode", value: resolved.rx_letterhead_mode === "preprinted" ? `Pre-printed Letterhead (${resolved.rx_letterhead_top_margin_mm} mm top margin)` : "Digital Header" },
  ];

  return (
    <Card className="overflow-hidden border-slate-200/90" data-testid="emr-preferences-section">
      <div className="px-5 py-4 sm:px-7 sm:py-5 bg-gradient-to-r from-brand-50/80 via-slate-50/70 to-white border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-white border border-brand-100 shadow-2xs flex items-center justify-center text-brand-600 shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">EMR &amp; Print Preferences</h2>
              <Badge variant="default">Clinic Defaults</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">Timezone, vitals temperature units, and prescription print layout.</p>
          </div>
        </div>
        {!isStaff && (
          <button type="button" disabled={loading} onClick={handleEnterEdit} aria-label={loading ? "Loading EMR preferences" : "Edit EMR & Print Preferences"} title={loading ? "Loading..." : "Edit EMR & Print Preferences"} className="inline-flex items-center justify-center w-9 h-9 bg-brand-600 hover:bg-brand-700 text-white rounded-xl shadow-xs hover:shadow transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 self-start sm:self-auto">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Edit3 className="w-4 h-4" />}
          </button>
        )}
      </div>
      <div className="p-5 sm:p-6">
        {loading && !hasCachedData ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 animate-pulse">
            {summaryItems.map((item) => <div key={item.label} className="h-16 rounded-xl bg-slate-100 border border-slate-200/70" />)}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {summaryItems.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="flex items-start gap-3 p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80">
                  <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-brand-600 shrink-0"><Icon className="w-4 h-4" /></div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{item.label}</p>
                    <p className="text-sm font-semibold text-slate-900 mt-0.5 break-words">{item.value}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}
