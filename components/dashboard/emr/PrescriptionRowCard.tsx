"use client";

import React, { useEffect, useRef } from "react";
import { ArrowDown, ArrowUp, Loader2, Search, Trash2 } from "lucide-react";
import Badge from "@/components/ui/Badge";
import {
  EncounterPrescription,
  MealTiming,
  MedicineAutocompleteItem,
  PrescriptionUpsertPayload,
} from "@/lib/emrEncountersApi";

export const FREQUENCY_PRESETS = ["1-0-1", "1-1-1", "0-0-1", "SOS"] as const;
export const MEAL_TIMING_OPTIONS: MealTiming[] = ["Before Food", "After Food", "Anytime"];

export interface DraftPrescriptionRow {
  clientKey: string;
  inventory_item_id: string | null;
  medicine_name: string;
  dosage: string;
  frequency: string;
  meal_timing: MealTiming | null;
  duration: string;
  notes: string;
}

let rowKeyCounter = 0;
export function nextClientKey(): string {
  rowKeyCounter += 1;
  return `rx-row-${rowKeyCounter}`;
}

export function normalizeMealTiming(val: string | null | undefined): MealTiming | null {
  if (val === "Before Food" || val === "After Food" || val === "Anytime") return val;
  return null;
}

export function createEmptyRow(): DraftPrescriptionRow {
  return {
    clientKey: nextClientKey(),
    inventory_item_id: null,
    medicine_name: "",
    dosage: "",
    frequency: "",
    meal_timing: null,
    duration: "",
    notes: "",
  };
}

export function toDraftRows(prescription: EncounterPrescription | null): DraftPrescriptionRow[] {
  if (!prescription?.items?.length) return [];
  return [...prescription.items]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((item) => ({
      clientKey: nextClientKey(),
      inventory_item_id: item.inventory_item_id ?? null,
      medicine_name: item.medicine_name || "",
      dosage: item.dosage || "",
      frequency: item.frequency || "",
      meal_timing: normalizeMealTiming(item.meal_timing),
      duration: item.duration || "",
      notes: item.notes || "",
    }));
}

export function sortAutocompleteSuggestions(
  items: MedicineAutocompleteItem[]
): MedicineAutocompleteItem[] {
  const inventory: MedicineAutocompleteItem[] = [];
  const catalogue: MedicineAutocompleteItem[] = [];
  for (const item of items) {
    if (item.source === "inventory") inventory.push(item);
    else catalogue.push(item);
  }
  return [...inventory, ...catalogue];
}

export function isBlankRow(row: DraftPrescriptionRow): boolean {
  return (
    !row.medicine_name.trim() &&
    !row.dosage.trim() &&
    !row.frequency.trim() &&
    !row.meal_timing &&
    !row.duration.trim() &&
    !row.notes.trim()
  );
}

export function buildPrescriptionPayload(
  rows: DraftPrescriptionRow[],
  generalInstructions: string
): { payload: PrescriptionUpsertPayload; validationError: string | null } {
  const activeRows = rows.filter((row) => !isBlankRow(row));
  for (const row of activeRows) {
    if (!row.medicine_name.trim()) {
      return {
        payload: { general_instructions: null, items: [] },
        validationError: "Medicine name is required for every prescription row.",
      };
    }
  }
  return {
    validationError: null,
    payload: {
      general_instructions: generalInstructions.trim() || null,
      items: activeRows.map((row, idx) => ({
        inventory_item_id: row.inventory_item_id || null,
        medicine_name: row.medicine_name.trim(),
        dosage: row.dosage.trim() || null,
        frequency: row.frequency.trim() || null,
        meal_timing: row.meal_timing || null,
        duration: row.duration.trim() || null,
        notes: row.notes.trim() || null,
        sort_order: idx,
      })),
    },
  };
}

export interface PrescriptionRowCardProps {
  row: DraftPrescriptionRow;
  idx: number;
  totalRows: number;
  isDropdownOpen: boolean;
  searching: boolean;
  suggestions: MedicineAutocompleteItem[];
  onMedicineChange: (idx: number, value: string) => void;
  onSelectSuggestion: (idx: number, item: MedicineAutocompleteItem) => void;
  onDismissSuggestions: (idx: number) => void;
  onUpdateRow: (idx: number, patch: Partial<DraftPrescriptionRow>) => void;
  onMoveRow: (idx: number, delta: -1 | 1) => void;
  onDeleteRow: (idx: number) => void;
}

export function PrescriptionRowCard({
  row,
  idx,
  totalRows,
  isDropdownOpen,
  searching,
  suggestions,
  onMedicineChange,
  onSelectSuggestion,
  onDismissSuggestions,
  onUpdateRow,
  onMoveRow,
  onDeleteRow,
}: PrescriptionRowCardProps) {
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (blurTimerRef.current) {
        clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };
  }, []);

  return (
    <div className="rounded-xl border border-hospital-border bg-white p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold text-hospital-textMuted">#{idx + 1}</span>
          {row.inventory_item_id ? (
            <Badge variant="default">Clinic Inventory</Badge>
          ) : row.medicine_name.trim() ? (
            <Badge variant="outline">Custom Medicine</Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onMoveRow(idx, -1)}
            disabled={idx === 0}
            aria-label="Move medicine up"
            className="p-1.5 text-hospital-textMuted hover:text-hospital-textMain disabled:opacity-30 rounded-lg border border-hospital-border cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onMoveRow(idx, 1)}
            disabled={idx === totalRows - 1}
            aria-label="Move medicine down"
            className="p-1.5 text-hospital-textMuted hover:text-hospital-textMain disabled:opacity-30 rounded-lg border border-hospital-border cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onDeleteRow(idx)}
            aria-label="Remove medicine"
            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg border border-rose-200 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
        <div className="md:col-span-5 relative">
          <label className="block text-[11px] font-semibold text-hospital-textMuted mb-1">
            Medicine Name
          </label>
          <div className="relative">
            <Search
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={row.medicine_name}
              onChange={(e) => onMedicineChange(idx, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === "Escape") onDismissSuggestions(idx);
              }}
              onBlur={() => {
                if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
                blurTimerRef.current = setTimeout(() => {
                  blurTimerRef.current = null;
                  onDismissSuggestions(idx);
                }, 150);
              }}
              placeholder="Search stock or type custom medicine..."
              maxLength={200}
              className="w-full h-10 pl-11 pr-3.5 text-xs text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            />
          </div>
          {isDropdownOpen && (searching || suggestions.length > 0) && (
            <div
              role="listbox"
              aria-label="Medicine suggestions"
              className="absolute z-20 mt-1 w-full max-h-60 overflow-y-auto rounded-xl border border-hospital-border bg-white shadow-lg divide-y divide-slate-100"
            >
              {searching && suggestions.length === 0 ? (
                <div className="px-3 py-2.5 text-xs text-hospital-textMuted flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" aria-hidden="true" />
                  <span>Searching medicines...</span>
                </div>
              ) : (
                suggestions.map((item, sIdx) => (
                  <button
                    key={`${item.source}-${item.inventory_item_id || item.catalogue_item_id || sIdx}`}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onSelectSuggestion(idx, item);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-brand-50/50 transition-colors flex items-start justify-between gap-2 cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-hospital-textMain truncate">{item.name}</p>
                      <p className="text-[11px] text-hospital-textMuted truncate">
                        {[item.generic_name, item.strength, item.formulation].filter(Boolean).join(" · ") || item.category}
                      </p>
                    </div>
                    <Badge variant={item.source === "inventory" ? "default" : "outline"} className="shrink-0">
                      {item.source === "inventory" ? "Clinic Inventory" : "Master Catalogue"}
                    </Badge>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <div className="md:col-span-3">
          <label className="block text-[11px] font-semibold text-hospital-textMuted mb-1">Dosage / Strength</label>
          <input
            type="text"
            value={row.dosage}
            onChange={(e) => onUpdateRow(idx, { dosage: e.target.value })}
            placeholder="e.g. 500 mg / 1 tab"
            maxLength={100}
            className="w-full h-10 px-3 text-xs text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-hospital-textMuted mb-1">Duration</label>
          <input
            type="text"
            value={row.duration}
            onChange={(e) => onUpdateRow(idx, { duration: e.target.value })}
            placeholder="e.g. 5 days"
            maxLength={60}
            className="w-full h-10 px-3 text-xs text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-semibold text-hospital-textMuted mb-1">Frequency</label>
          <input
            type="text"
            value={row.frequency}
            onChange={(e) => onUpdateRow(idx, { frequency: e.target.value })}
            placeholder="e.g. 1-0-1"
            maxLength={50}
            className="w-full h-10 px-3 text-xs text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-hospital-textMuted mr-1">Freq:</span>
          {FREQUENCY_PRESETS.map((preset) => {
            const active = row.frequency === preset;
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateRow(idx, { frequency: active ? "" : preset })}
                className={`px-2 py-1 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? "bg-brand-600 text-white border-brand-600"
                    : "bg-hospital-surface text-hospital-textMain border-hospital-border hover:bg-slate-100"
                }`}
              >
                {preset}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold text-hospital-textMuted mr-1">Meal:</span>
          {MEAL_TIMING_OPTIONS.map((timing) => {
            const active = row.meal_timing === timing;
            return (
              <button
                key={timing}
                type="button"
                aria-pressed={active}
                onClick={() => onUpdateRow(idx, { meal_timing: active ? null : timing })}
                className={`px-2 py-1 text-[11px] font-semibold rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? "bg-brand-600 text-white border-brand-600"
                    : "bg-hospital-surface text-hospital-textMain border-hospital-border hover:bg-slate-100"
                }`}
              >
                {timing}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <input
          type="text"
          value={row.notes}
          onChange={(e) => onUpdateRow(idx, { notes: e.target.value })}
          placeholder="Row instructions (optional, e.g. take with warm water)"
          maxLength={2000}
          className="w-full h-10 px-3 text-xs text-hospital-textMain bg-hospital-surface/40 border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
        />
      </div>
    </div>
  );
}

export function ReadOnlyPrescriptionView({
  rows,
  generalInstructions,
}: {
  rows: DraftPrescriptionRow[];
  generalInstructions: string;
}) {
  if (rows.length === 0 && !generalInstructions.trim()) {
    return <p className="text-xs text-hospital-textMuted">No medicines prescribed.</p>;
  }
  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-hospital-border">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-hospital-surface text-hospital-textMuted border-b border-hospital-border">
              <tr>
                <th className="py-2 px-3 font-semibold">#</th>
                <th className="py-2 px-3 font-semibold">Medicine</th>
                <th className="py-2 px-3 font-semibold">Dosage</th>
                <th className="py-2 px-3 font-semibold">Frequency</th>
                <th className="py-2 px-3 font-semibold">Meal Timing</th>
                <th className="py-2 px-3 font-semibold">Duration</th>
                <th className="py-2 px-3 font-semibold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, idx) => (
                <tr key={row.clientKey}>
                  <td className="py-2 px-3 text-hospital-textMuted">{idx + 1}</td>
                  <td className="py-2 px-3 font-semibold text-hospital-textMain">{row.medicine_name}</td>
                  <td className="py-2 px-3 text-hospital-textMain">{row.dosage || "—"}</td>
                  <td className="py-2 px-3 text-hospital-textMain">{row.frequency || "—"}</td>
                  <td className="py-2 px-3 text-hospital-textMain">{row.meal_timing || "—"}</td>
                  <td className="py-2 px-3 text-hospital-textMain">{row.duration || "—"}</td>
                  <td className="py-2 px-3 text-hospital-textMuted">{row.notes || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {generalInstructions.trim() && (
        <div className="rounded-xl border border-hospital-border bg-hospital-surface/60 p-3 text-xs text-hospital-textMain">
          <span className="font-semibold text-hospital-textMuted">General Instructions: </span>
          <span>{generalInstructions}</span>
        </div>
      )}
    </div>
  );
}
