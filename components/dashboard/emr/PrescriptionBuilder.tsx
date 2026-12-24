"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { History, Loader2, Pill, Plus, Save } from "lucide-react";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  autocompleteMedicines,
  EncounterDetailResponse,
  EncounterPrescription,
  getLastPatientPrescription,
  MedicineAutocompleteItem,
  upsertEncounterPrescription,
} from "@/lib/emrEncountersApi";
import { logger } from "@/lib/logger";
import {
  buildPrescriptionPayload, createEmptyRow, DraftPrescriptionRow, isBlankRow, nextClientKey,
  normalizeMealTiming, PrescriptionRowCard, ReadOnlyPrescriptionView, sortAutocompleteSuggestions, toDraftRows,
} from "./PrescriptionRowCard";
import { getHttpStatus } from "./useEncounterNotesAutosave";

export { buildPrescriptionPayload, sortAutocompleteSuggestions, toDraftRows };
export type { DraftPrescriptionRow };

const RX_AUTOSAVE_DEBOUNCE_MS = 1800;
const AUTOCOMPLETE_DEBOUNCE_MS = 200;

export interface PrescriptionSyncState {
  dirty: boolean;
  saving: boolean;
  error: string | null;
}

export interface PrescriptionBuilderProps {
  encounter: EncounterDetailResponse;
  canEditClinical: boolean;
  onPrescriptionSaved?: (saved: EncounterPrescription, encounterId: string) => void;
  onEncounterRefresh?: () => Promise<void>;
  onDirtyStateChange?: (state: PrescriptionSyncState) => void;
  flushRef?: React.MutableRefObject<(() => Promise<boolean>) | null>;
}

export default function PrescriptionBuilder({
  encounter,
  canEditClinical,
  onPrescriptionSaved,
  onDirtyStateChange,
  flushRef,
}: PrescriptionBuilderProps) {
  const [rows, setRows] = useState<DraftPrescriptionRow[]>(() => toDraftRows(encounter.prescription));
  const [generalInstructions, setGeneralInstructions] = useState<string>(
    () => encounter.prescription?.general_instructions || ""
  );
  const [dirty, setDirty] = useState(false);
  const [editCounter, setEditCounter] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [repeating, setRepeating] = useState(false);
  const [activeRowIdx, setActiveRowIdx] = useState<number | null>(null);
  const [suggestions, setSuggestions] = useState<MedicineAutocompleteItem[]>([]);
  const [searching, setSearching] = useState(false);

  const rowsRef = useRef(rows);
  const instructionsRef = useRef(generalInstructions);
  const dirtyRef = useRef(false);
  const generationRef = useRef(0);
  const encounterIdRef = useRef(encounter.id);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const autocompleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autocompleteSeqRef = useRef(0);
  const autocompleteAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const lastSyncedRef = useRef<{ id: string; status: string; updatedAt: string | null }>({
    id: encounter.id,
    status: String(encounter.status),
    updatedAt: encounter.prescription?.updated_at ?? null,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
      autocompleteAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    encounterIdRef.current = encounter.id;
    const prev = lastSyncedRef.current;
    const nextStatus = String(encounter.status);
    const nextUpdatedAt = encounter.prescription?.updated_at ?? null;
    const encounterChanged = prev.id !== encounter.id;
    const statusChanged = prev.status !== nextStatus;
    const serverUpdated = prev.updatedAt !== nextUpdatedAt;

    const resetFromServer = () => {
      const nextRows = toDraftRows(encounter.prescription);
      const nextInst = encounter.prescription?.general_instructions || "";
      rowsRef.current = nextRows;
      instructionsRef.current = nextInst;
      dirtyRef.current = false;
      setRows(nextRows);
      setGeneralInstructions(nextInst);
      setDirty(false);
    };
    if (encounterChanged) {
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
      if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
      autocompleteAbortRef.current?.abort();
      resetFromServer();
      setSaveError(null);
      setStatusMessage(null);
      setActiveRowIdx(null);
      setSuggestions([]);
      lastSyncedRef.current = { id: encounter.id, status: nextStatus, updatedAt: nextUpdatedAt };
    } else if (statusChanged || (!dirtyRef.current && serverUpdated)) {
      if (!dirtyRef.current || !canEditClinical) resetFromServer();
      lastSyncedRef.current = { id: encounter.id, status: nextStatus, updatedAt: nextUpdatedAt };
    }
  }, [encounter, canEditClinical]);

  useEffect(() => {
    onDirtyStateChange?.({ dirty, saving, error: saveError });
  }, [dirty, saving, saveError, onDirtyStateChange]);

  const markDirty = useCallback((nextRows: DraftPrescriptionRow[], nextInst: string) => {
    rowsRef.current = nextRows;
    instructionsRef.current = nextInst;
    dirtyRef.current = true;
    generationRef.current += 1;
    setRows(nextRows);
    setGeneralInstructions(nextInst);
    setDirty(true);
    setEditCounter((c) => c + 1);
    setSaveError(null);
  }, []);

  const savePrescription = useCallback(async (): Promise<boolean> => {
    if (!canEditClinical) return true;
    if (inFlightSaveRef.current) return inFlightSaveRef.current;
    if (!dirtyRef.current) return true;

    const { payload, validationError } = buildPrescriptionPayload(rowsRef.current, instructionsRef.current);
    if (validationError) {
      setSaveError(validationError);
      return false;
    }

    const encIdAtStart = encounterIdRef.current;
    const genAtStart = generationRef.current;
    setSaving(true);
    setSaveError(null);

    const run = (async () => {
      try {
        const saved = await upsertEncounterPrescription(encIdAtStart, payload);
        if (!mountedRef.current || encounterIdRef.current !== encIdAtStart) return true;
        lastSyncedRef.current = {
          id: encIdAtStart,
          status: String(encounter.status),
          updatedAt: saved.updated_at,
        };
        onPrescriptionSaved?.(saved, encIdAtStart);
        if (generationRef.current === genAtStart) {
          dirtyRef.current = false;
          setDirty(false);
          setStatusMessage("Prescription saved.");
        }
        return true;
      } catch (err: unknown) {
        if (!mountedRef.current || encounterIdRef.current !== encIdAtStart) return false;
        logger.warn("PrescriptionBuilder", "Failed to save prescription", { encounterId: encIdAtStart, status: getHttpStatus(err) });
        setSaveError(err instanceof Error ? err.message : "Failed to save prescription.");
        return false;
      } finally {
        inFlightSaveRef.current = null;
        if (mountedRef.current) setSaving(false);
      }
    })();

    inFlightSaveRef.current = run;
    return run;
  }, [canEditClinical, encounter.status, onPrescriptionSaved]);

  const flushPendingPrescription = useCallback(async (): Promise<boolean> => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    if (inFlightSaveRef.current) {
      const ok = await inFlightSaveRef.current;
      if (!ok) return false;
    }
    if (dirtyRef.current) {
      return savePrescription();
    }
    return true;
  }, [savePrescription]);

  useEffect(() => {
    if (!flushRef) return;
    flushRef.current = flushPendingPrescription;
    return () => {
      if (flushRef.current === flushPendingPrescription) flushRef.current = null;
    };
  }, [flushRef, flushPendingPrescription]);

  useEffect(() => {
    if (!dirty || !canEditClinical || saving || saveError) return;
    autosaveTimerRef.current = setTimeout(() => {
      void savePrescription();
    }, RX_AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [dirty, editCounter, canEditClinical, saving, saveError, savePrescription]);

  const runAutocomplete = useCallback((rowIdx: number, query: string) => {
    if (autocompleteTimerRef.current) clearTimeout(autocompleteTimerRef.current);
    autocompleteAbortRef.current?.abort();
    const trimmed = query.trim();
    if (!trimmed) {
      autocompleteSeqRef.current += 1;
      setSuggestions([]);
      setSearching(false);
      return;
    }
    const seq = ++autocompleteSeqRef.current;
    autocompleteTimerRef.current = setTimeout(async () => {
      const controller = new AbortController();
      autocompleteAbortRef.current = controller;
      setSearching(true);
      try {
        const res = await autocompleteMedicines(trimmed, { limit: 12, signal: controller.signal });
        if (!mountedRef.current || seq !== autocompleteSeqRef.current) return;
        setSuggestions(sortAutocompleteSuggestions(res.items || []));
        setActiveRowIdx(rowIdx);
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!mountedRef.current || seq !== autocompleteSeqRef.current) return;
        logger.warn("PrescriptionBuilder", "Medicine autocomplete failed", {
          encounterId: encounterIdRef.current,
          status: getHttpStatus(err),
        });
        setSuggestions([]);
      } finally {
        if (mountedRef.current && seq === autocompleteSeqRef.current) setSearching(false);
      }
    }, AUTOCOMPLETE_DEBOUNCE_MS);
  }, []);

  const updateRow = (idx: number, patch: Partial<DraftPrescriptionRow>) => {
    const next = rowsRef.current.map((row, i) => (i === idx ? { ...row, ...patch } : row));
    markDirty(next, instructionsRef.current);
  };

  const handleMedicineChange = (idx: number, value: string) => {
    updateRow(idx, { medicine_name: value, inventory_item_id: null });
    setActiveRowIdx(idx);
    runAutocomplete(idx, value);
  };

  const handleSelectSuggestion = (idx: number, item: MedicineAutocompleteItem) => {
    const current = rowsRef.current[idx];
    if (!current) return;
    updateRow(idx, {
      medicine_name: item.name,
      inventory_item_id: item.source === "inventory" ? item.inventory_item_id : null,
      dosage: current.dosage.trim() ? current.dosage : item.strength || "",
    });
    setActiveRowIdx(null);
    setSuggestions([]);
  };

  const handleMoveRow = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= rowsRef.current.length) return;
    const next = [...rowsRef.current];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    setActiveRowIdx(null);
    markDirty(next, instructionsRef.current);
  };

  const handleDeleteRow = (idx: number) => {
    const next = rowsRef.current.filter((_, i) => i !== idx);
    setActiveRowIdx(null);
    setSuggestions([]);
    markDirty(next, instructionsRef.current);
  };

  const handleRepeatLastRx = async () => {
    if (!canEditClinical || repeating) return;
    setRepeating(true);
    setSaveError(null);
    setStatusMessage(null);
    const encIdAtStart = encounterIdRef.current;
    try {
      const res = await getLastPatientPrescription(encounter.patient_id);
      if (!mountedRef.current || encounterIdRef.current !== encIdAtStart) return;
      if (!res.has_previous || !res.items?.length) {
        setStatusMessage("No previous locked prescription found for this patient.");
        return;
      }
      const copiedRows: DraftPrescriptionRow[] = [...res.items]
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
      const nonBlankExisting = rowsRef.current.filter((row) => !isBlankRow(row));
      const mergedRows = nonBlankExisting.length > 0 ? [...nonBlankExisting, ...copiedRows] : copiedRows;
      const nextInst = instructionsRef.current.trim()
        ? instructionsRef.current
        : res.general_instructions || "";
      markDirty(mergedRows, nextInst);
      setStatusMessage(`Loaded ${copiedRows.length} medicine${copiedRows.length === 1 ? "" : "s"} from prior visit${res.visit_date ? ` (${res.visit_date})` : ""}.`);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      logger.warn("PrescriptionBuilder", "Repeat Last Rx failed", { encounterId: encIdAtStart, status: getHttpStatus(err) });
      setSaveError(err instanceof Error ? err.message : "Could not load previous prescription.");
    } finally {
      if (mountedRef.current) setRepeating(false);
    }
  };

  const prescriberName = encounter.prescription?.prescribed_by_name || encounter.attending_doctor_name;
  const rxRegNo = encounter.prescription?.prescribed_by_registration_no;

  const renderStatusBadge = () => {
    if (!canEditClinical) return <Badge variant="outline">Read-only ({encounter.status})</Badge>;
    if (saving) return <Badge variant="default">Saving...</Badge>;
    if (dirty) return <Badge variant="warning">Unsaved Rx</Badge>;
    return <Badge variant="outline">{rows.length} item{rows.length === 1 ? "" : "s"}</Badge>;
  };

  return (
    <Card className="p-4 sm:p-5 border-hospital-border bg-hospital-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 flex items-center justify-center shrink-0">
            <Pill className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-hospital-textMain">Prescription (eRx)</h2>
              {renderStatusBadge()}
            </div>
            {prescriberName && (
              <p className="text-[11px] text-hospital-textMuted">
                Prescriber: {prescriberName}{rxRegNo ? ` · Reg: ${rxRegNo}` : ""}
              </p>
            )}
          </div>
        </div>
        {canEditClinical && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void handleRepeatLastRx()} disabled={repeating} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-hospital-textMain bg-white hover:bg-slate-50 border border-hospital-border rounded-xl transition-colors disabled:opacity-50 cursor-pointer">
              {repeating ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <History className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />}
              <span>Repeat Last Rx</span>
            </button>
            <button type="button" onClick={() => { setActiveRowIdx(rows.length); markDirty([...rows, createEmptyRow()], instructionsRef.current); }} className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-xl transition-colors cursor-pointer">
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add Medicine</span>
            </button>
            <button type="button" onClick={() => void savePrescription()} disabled={saving} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-colors disabled:opacity-50 cursor-pointer">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{saving ? "Saving..." : "Save Rx"}</span>
            </button>
          </div>
        )}
      </div>

      {saveError && <StatusBanner variant="error" message={saveError} onDismiss={() => setSaveError(null)} />}
      {statusMessage && !saveError && (
        <StatusBanner variant="success" message={statusMessage} onDismiss={() => setStatusMessage(null)} />
      )}

      {!canEditClinical ? (
        <ReadOnlyPrescriptionView rows={rows} generalInstructions={generalInstructions} />
      ) : (
        <div className="space-y-3">
          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-hospital-border bg-hospital-surface/60 p-5 text-center space-y-2">
              <p className="text-xs text-hospital-textMuted">
                No medicines added yet. Add a medicine or repeat the patient&apos;s last prescription.
              </p>
            </div>
          ) : (
            rows.map((row, idx) => (
              <PrescriptionRowCard
                key={row.clientKey}
                row={row}
                idx={idx}
                totalRows={rows.length}
                isDropdownOpen={activeRowIdx === idx}
                searching={searching}
                suggestions={suggestions}
                onMedicineChange={handleMedicineChange}
                onSelectSuggestion={handleSelectSuggestion}
                onDismissSuggestions={(rowIdx) => setActiveRowIdx((cur) => (cur === rowIdx ? null : cur))}
                onUpdateRow={updateRow}
                onMoveRow={handleMoveRow}
                onDeleteRow={handleDeleteRow}
              />
            ))
          )}
          <div>
            <label htmlFor="rx-general-instructions" className="block text-[11px] font-semibold text-hospital-textMuted mb-1">
              General Prescription Instructions
            </label>
            <textarea
              id="rx-general-instructions"
              rows={2}
              value={generalInstructions}
              onChange={(e) => markDirty(rowsRef.current, e.target.value)}
              placeholder="General dietary precautions, hydration, or follow-up Rx advice..."
              maxLength={5000}
              className="w-full px-3 py-2 text-xs text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500"
            />
          </div>
        </div>
      )}
    </Card>
  );
}
