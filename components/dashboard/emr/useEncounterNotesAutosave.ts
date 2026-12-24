"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api";
import {
  EncounterDetailResponse,
  updateEncounterNotes,
} from "@/lib/emrEncountersApi";
import { logger } from "@/lib/logger";
import type { ClinicalNotesFormValues } from "./ClinicalNotesSection";
import type { WorkspaceSaveStatus } from "./VisitWorkspaceChrome";

const AUTOSAVE_DEBOUNCE_MS = 1800;

export const EMPTY_CLINICAL_NOTES: ClinicalNotesFormValues = {
  chief_complaint: "",
  clinical_findings: "",
  diagnosis: "",
  advice: "",
  follow_up_date: "",
};

export function extractClinicalNotes(
  enc: EncounterDetailResponse
): ClinicalNotesFormValues {
  return {
    chief_complaint: enc.chief_complaint || "",
    clinical_findings: enc.clinical_findings || "",
    diagnosis: enc.diagnosis || "",
    advice: enc.advice || "",
    follow_up_date: enc.follow_up_date || "",
  };
}

export function getHttpStatus(err: unknown): number | undefined {
  if (err instanceof ApiError) return err.status;
  if (err && typeof err === "object" && "status" in err) {
    const raw = (err as { status?: unknown }).status;
    return typeof raw === "number" ? raw : undefined;
  }
  return undefined;
}

export function useEncounterNotesAutosave({
  encounter,
  canEditClinical,
  onEncounterSaved,
  extraUnsaved = false,
}: {
  encounter: EncounterDetailResponse | null;
  canEditClinical: boolean;
  onEncounterSaved: (updated: EncounterDetailResponse) => void;
  extraUnsaved?: boolean;
}) {
  const [notes, setNotes] = useState<ClinicalNotesFormValues>(EMPTY_CLINICAL_NOTES);
  const [notesDirty, setNotesDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<WorkspaceSaveStatus>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [showConflictModal, setShowConflictModal] = useState(false);

  const versionRef = useRef<number>(1);
  const notesRef = useRef<ClinicalNotesFormValues>(EMPTY_CLINICAL_NOTES);
  const notesDirtyRef = useRef<boolean>(false);
  const notesGenerationRef = useRef<number>(0);
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
    };
  }, []);

  const syncNotesFromServer = useCallback(
    (data: EncounterDetailResponse, forceReset: boolean) => {
      if (!forceReset && notesDirtyRef.current) return false;
      const nextNotes = extractClinicalNotes(data);
      versionRef.current = data.version;
      notesRef.current = nextNotes;
      notesDirtyRef.current = false;
      setNotes(nextNotes);
      setNotesDirty(false);
      setSaveStatus("idle");
      return true;
    },
    []
  );

  const resetForEncounterChange = useCallback(() => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    notesDirtyRef.current = false;
    setNotesDirty(false);
    setSaveStatus("idle");
    setShowConflictModal(false);
  }, []);

  const performNotesSave = useCallback(async (): Promise<boolean> => {
    if (!encounter || !canEditClinical) return true;
    if (inFlightSaveRef.current) return inFlightSaveRef.current;
    if (!notesDirtyRef.current) return true;

    const run = (async () => {
      const generationAtStart = notesGenerationRef.current;
      const snapshot = notesRef.current;
      const baseVersion = versionRef.current;
      setSaveStatus("saving");

      try {
        const updated = await updateEncounterNotes(encounter.id, {
          version: baseVersion,
          chief_complaint: snapshot.chief_complaint || null,
          clinical_findings: snapshot.clinical_findings || null,
          diagnosis: snapshot.diagnosis || null,
          advice: snapshot.advice || null,
          follow_up_date: snapshot.follow_up_date || null,
        });
        if (!mountedRef.current) return true;
        versionRef.current = updated.version;
        onEncounterSaved(updated);
        if (notesGenerationRef.current === generationAtStart) {
          notesDirtyRef.current = false;
          setNotesDirty(false);
          setSaveStatus("saved");
          setLastSavedAt(Date.now());
        } else {
          setSaveStatus("dirty");
        }
        return true;
      } catch (err: unknown) {
        if (!mountedRef.current) return false;
        const status = getHttpStatus(err);
        logger.warn("VisitWorkspace", "Clinical notes autosave failed", {
          encounterId: encounter.id,
          status,
        });
        if (status === 409) {
          if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current);
          setSaveStatus("conflict");
          setShowConflictModal(true);
        } else {
          setSaveStatus("error");
        }
        return false;
      } finally {
        inFlightSaveRef.current = null;
      }
    })();

    inFlightSaveRef.current = run;
    return run;
  }, [canEditClinical, encounter, onEncounterSaved]);

  const flushPendingSaves = useCallback(async (): Promise<boolean> => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
    while (mountedRef.current && (inFlightSaveRef.current || (notesDirtyRef.current && canEditClinical))) {
      if (inFlightSaveRef.current) {
        const ok = await inFlightSaveRef.current;
        if (!ok) return false;
      }
      if (mountedRef.current && notesDirtyRef.current && canEditClinical) {
        const ok = await performNotesSave();
        if (!ok) return false;
      }
    }
    return true;
  }, [canEditClinical, performNotesSave]);

  useEffect(() => {
    if (
      !notesDirty ||
      !canEditClinical ||
      saveStatus === "conflict" ||
      saveStatus === "error" ||
      saveStatus === "saving"
    ) {
      return;
    }
    autosaveTimerRef.current = setTimeout(() => {
      void performNotesSave();
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => {
      if (autosaveTimerRef.current) {
        clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [notesDirty, canEditClinical, saveStatus, performNotesSave]);

  const hasUnsavedChanges =
    notesDirty || saveStatus === "saving" || saveStatus === "error" || extraUnsaved;

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [hasUnsavedChanges]);

  const handleNoteFieldChange = useCallback(
    (field: keyof ClinicalNotesFormValues, value: string) => {
      const next = { ...notesRef.current, [field]: value };
      notesRef.current = next;
      notesDirtyRef.current = true;
      notesGenerationRef.current += 1;
      setNotes(next);
      setNotesDirty(true);
      setSaveStatus((prev) => (prev === "conflict" ? prev : "dirty"));
    },
    []
  );

  return {
    notes,
    saveStatus,
    lastSavedAt,
    hasUnsavedChanges,
    showConflictModal,
    setShowConflictModal,
    syncNotesFromServer,
    resetForEncounterChange,
    handleNoteFieldChange,
    performNotesSave,
    flushPendingSaves,
  };
}
