"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, Loader2, Lock, Pencil, Printer, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import { DoctorMeResponse } from "@/lib/api";
import {
  amendEncounter,
  EncounterAmendPayload,
  EncounterAttachmentSummary,
  EncounterDetailResponse,
  EncounterStatus,
  EncounterVoidPayload,
  getEncounter,
  lockEncounter,
  upsertEncounterVitals,
  VitalsUpsertPayload,
  voidEncounter,
} from "@/lib/emrEncountersApi";
import { logger } from "@/lib/logger";
import AllergySafetyBanner from "./AllergySafetyBanner";
import VitalsSection from "./VitalsSection";
import ClinicalNotesSection from "./ClinicalNotesSection";
import {
  AmendEncounterModal,
  AmendmentHistoryAccordion,
  VoidEncounterModal,
} from "./AmendVoidModals";
import {
  DefaultAttachmentsCard,
  DefaultPastVisitsCard,
  PastVisitsDrawer,
  VisitAutosaveFooter,
  VisitConflictModal,
} from "./VisitWorkspaceChrome";
import PrescriptionBuilder, { PrescriptionSyncState } from "./PrescriptionBuilder";
import { getHttpStatus, useEncounterNotesAutosave } from "./useEncounterNotesAutosave";

export interface PastVisitsSlotContext {
  patientId: string;
  currentEncounterId: string;
  canViewPastVisits: boolean;
}
export interface AttachmentsSlotContext {
  encounterId: string;
  patientId: string;
  encounterStatus: EncounterStatus | string;
  canUploadAttachments: boolean;
  attachments: EncounterAttachmentSummary[];
  onRefreshEncounter: () => Promise<void>;
}
export interface PrintControlsSlotContext {
  encounter: EncounterDetailResponse;
  canPrintRx: boolean;
}
export interface PrescriptionSlotContext {
  encounter: EncounterDetailResponse;
  canEditClinical: boolean;
  onEncounterRefresh: () => Promise<void>;
}

export interface VisitWorkspaceProps {
  encounterId: string;
  doctor: DoctorMeResponse;
  onBackToCalendar: () => void;
  onEncounterUpdated?: () => void;
  showToast?: (msg: string) => void;
  renderPastVisitsSlot?: (ctx: PastVisitsSlotContext) => React.ReactNode;
  renderAttachmentsSlot?: (ctx: AttachmentsSlotContext) => React.ReactNode;
  renderPrintControlsSlot?: (ctx: PrintControlsSlotContext) => React.ReactNode;
  renderPrescriptionSlot?: (ctx: PrescriptionSlotContext) => React.ReactNode;
}

export default function VisitWorkspace({
  encounterId,
  onBackToCalendar,
  onEncounterUpdated,
  showToast,
  renderPastVisitsSlot,
  renderAttachmentsSlot,
  renderPrintControlsSlot,
  renderPrescriptionSlot,
}: VisitWorkspaceProps) {
  const [encounter, setEncounter] = useState<EncounterDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingVitals, setSavingVitals] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [locking, setLocking] = useState(false);
  const [amending, setAmending] = useState(false);
  const [voiding, setVoiding] = useState(false);
  const [showAmendModal, setShowAmendModal] = useState(false);
  const [showVoidModal, setShowVoidModal] = useState(false);
  const [showPastVisitsDrawer, setShowPastVisitsDrawer] = useState(false);
  const [rxSyncState, setRxSyncState] = useState<PrescriptionSyncState>({ dirty: false, saving: false, error: null });
  const rxFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  const encounterIdRef = useRef(encounterId);
  encounterIdRef.current = encounterId;
  const loadReqIdRef = useRef(0);
  const mountedRef = useRef<boolean>(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const perms = encounter?.actor_permissions;
  const role = perms?.role || "NONE";
  const canViewVitals = role === "OWNER" || role === "STAFF_DOCTOR" || role === "TRIAGE";
  const isDoctorOrOwner = role === "OWNER" || role === "STAFF_DOCTOR";
  const canEditClinical = Boolean(perms?.can_edit_clinical);

  const {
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
  } = useEncounterNotesAutosave({
    encounter,
    canEditClinical,
    onEncounterSaved: setEncounter,
    extraUnsaved: rxSyncState.dirty || rxSyncState.saving,
  });

  const handlePrescriptionSaved = useCallback(
    (saved: EncounterDetailResponse["prescription"], targetEncounterId: string) => {
      setEncounter((prev) => (prev && prev.id === targetEncounterId ? { ...prev, prescription: saved } : prev));
      onEncounterUpdated?.();
    },
    [onEncounterUpdated]
  );

  const syncEncounter = useCallback((data: EncounterDetailResponse, forceResetNotes: boolean) => {
    setEncounter(data);
    syncNotesFromServer(data, forceResetNotes);
  }, [syncNotesFromServer]);

  const loadEncounter = useCallback(async (signal?: AbortSignal) => {
    const reqId = ++loadReqIdRef.current;
    const targetEncounterId = encounterId;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getEncounter(targetEncounterId, { signal });
      if (
        !mountedRef.current ||
        signal?.aborted ||
        encounterIdRef.current !== targetEncounterId ||
        reqId !== loadReqIdRef.current
      ) {
        return;
      }
      syncEncounter(data, true);
    } catch (err: unknown) {
      if (
        signal?.aborted ||
        reqId !== loadReqIdRef.current ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }
      logger.warn("VisitWorkspace", "Failed to load encounter", { encounterId: targetEncounterId, status: getHttpStatus(err) });
      if (mountedRef.current && encounterIdRef.current === targetEncounterId) {
        setLoadError(err instanceof Error ? err.message : "Failed to load visit.");
      }
    } finally {
      if (
        mountedRef.current &&
        !signal?.aborted &&
        encounterIdRef.current === targetEncounterId &&
        reqId === loadReqIdRef.current
      ) {
        setLoading(false);
      }
    }
  }, [encounterId, syncEncounter]);

  useEffect(() => {
    const controller = new AbortController();
    resetForEncounterChange();
    void loadEncounter(controller.signal);
    return () => controller.abort();
  }, [loadEncounter, resetForEncounterChange]);

  const refreshVitalsAndFiles = useCallback(async () => {
    const targetEncounterId = encounterIdRef.current;
    if (!targetEncounterId || refreshing) return;
    setRefreshing(true);
    try {
      const fresh = await getEncounter(targetEncounterId);
      if (!mountedRef.current || encounterIdRef.current !== targetEncounterId) return;
      syncEncounter(fresh, false);
    } catch (err: unknown) {
      logger.warn("VisitWorkspace", "Encounter refresh failed", { encounterId: targetEncounterId, status: getHttpStatus(err) });
    } finally {
      if (mountedRef.current && encounterIdRef.current === targetEncounterId) {
        setRefreshing(false);
      }
    }
  }, [refreshing, syncEncounter]);

  useEffect(() => {
    if (!encounter) return;
    const onFocus = () => void refreshVitalsAndFiles();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [encounter, refreshVitalsAndFiles]);

  const handleSaveVitals = async (payload: VitalsUpsertPayload) => {
    if (!encounter) return;
    setSavingVitals(true);
    setActionError(null);
    try {
      const saved = await upsertEncounterVitals(encounter.id, payload);
      if (!mountedRef.current) return;
      setEncounter((prev) => (prev ? { ...prev, vitals: saved } : prev));
      onEncounterUpdated?.();
      showToast?.("Vitals saved.");
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Failed to save vitals.");
      throw err;
    } finally {
      if (mountedRef.current) setSavingVitals(false);
    }
  };

  const handleLockVisit = async () => {
    if (!encounter || locking) return;
    setLocking(true);
    setActionError(null);
    try {
      const notesFlushed = await flushPendingSaves();
      const rxFlushed = rxFlushRef.current ? await rxFlushRef.current() : true;
      if (!notesFlushed || !rxFlushed) {
        setActionError("Please resolve unsaved clinical notes or prescription before locking.");
        return;
      }
      const locked = await lockEncounter(encounter.id);
      if (!mountedRef.current) return;
      syncEncounter(locked, true);
      onEncounterUpdated?.();
      showToast?.("Visit locked and finalized.");
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : "Could not lock visit.");
    } finally {
      if (mountedRef.current) setLocking(false);
    }
  };

  const handleAmendSubmit = async (payload: EncounterAmendPayload) => {
    if (!encounter) return;
    setAmending(true);
    setActionError(null);
    try {
      const updated = await amendEncounter(encounter.id, payload);
      if (!mountedRef.current) return;
      syncEncounter(updated, true);
      setShowAmendModal(false);
      onEncounterUpdated?.();
      showToast?.("Encounter amendment recorded.");
    } finally {
      if (mountedRef.current) setAmending(false);
    }
  };

  const handleVoidSubmit = async (payload: EncounterVoidPayload) => {
    if (!encounter) return;
    setVoiding(true);
    setActionError(null);
    try {
      const updated = await voidEncounter(encounter.id, payload);
      if (!mountedRef.current) return;
      syncEncounter(updated, true);
      setShowVoidModal(false);
      onEncounterUpdated?.();
      showToast?.("Encounter voided.");
    } finally {
      if (mountedRef.current) setVoiding(false);
    }
  };

  const handleBackClick = () => {
    if (hasUnsavedChanges && typeof window !== "undefined") {
      const hasNotesUnsaved =
        saveStatus === "dirty" || saveStatus === "saving" || saveStatus === "error";
      const hasRxUnsaved =
        rxSyncState.dirty || rxSyncState.saving || Boolean(rxSyncState.error);
      let confirmMessage = "You have unsaved changes. Leave without saving?";
      if (hasNotesUnsaved && hasRxUnsaved) {
        confirmMessage =
          "You have unsaved clinical notes and prescription changes. Leave without saving?";
      } else if (hasRxUnsaved) {
        confirmMessage =
          "You have unsaved prescription changes. Leave without saving?";
      } else if (hasNotesUnsaved) {
        confirmMessage = "You have unsaved clinical notes. Leave without saving?";
      }
      if (!window.confirm(confirmMessage)) return;
    }
    onBackToCalendar();
  };

  if (loading && !encounter) {
    return (
      <Card className="p-10 border-hospital-border bg-hospital-card flex items-center justify-center gap-2 text-xs text-hospital-textMuted">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
        <span>Loading clinical visit workspace...</span>
      </Card>
    );
  }

  if (loadError || !encounter) {
    return (
      <div className="space-y-3">
        <button type="button" onClick={onBackToCalendar} className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-hospital-textMain bg-white hover:bg-slate-50 border border-hospital-border rounded-xl cursor-pointer">
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Calendar</span>
        </button>
        <StatusBanner variant="error" message={loadError || "Encounter unavailable."} onDismiss={() => setLoadError(null)} />
      </div>
    );
  }

  const pastVisitsCtx: PastVisitsSlotContext = {
    patientId: encounter.patient_id,
    currentEncounterId: encounter.id,
    canViewPastVisits: Boolean(perms?.can_view_past_visits),
  };
  const attachmentsCtx: AttachmentsSlotContext = {
    encounterId: encounter.id,
    patientId: encounter.patient_id,
    encounterStatus: encounter.status,
    canUploadAttachments: Boolean(perms?.can_upload_attachments),
    attachments: encounter.attachments || [],
    onRefreshEncounter: refreshVitalsAndFiles,
  };
  const printCtx: PrintControlsSlotContext = { encounter, canPrintRx: Boolean(encounter.can_print_rx) };
  const pastVisitsContent = renderPastVisitsSlot ? (
    renderPastVisitsSlot(pastVisitsCtx)
  ) : (
    <DefaultPastVisitsCard medicalHistoryNotes={encounter.patient.medical_history_notes} />
  );

  return (
    <div className="space-y-4 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <button
          type="button"
          onClick={handleBackClick}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-hospital-textMain bg-white hover:bg-slate-50 border border-hospital-border rounded-xl transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Calendar</span>
        </button>
        <div className="flex flex-wrap items-center gap-2">
          {renderPrintControlsSlot ? (
            renderPrintControlsSlot(printCtx)
          ) : encounter.can_print_rx ? (
            <Badge variant="default" className="text-[11px] font-semibold gap-1 py-1 px-2.5">
              <Printer className="w-3 h-3" aria-hidden="true" />
              <span>Rx Ready to Print</span>
            </Badge>
          ) : null}
          {perms?.can_amend && (
            <button type="button" onClick={() => setShowAmendModal(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-xl transition-colors cursor-pointer">
              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Amend Visit</span>
            </button>
          )}
          {perms?.can_void && (
            <button type="button" onClick={() => setShowVoidModal(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-colors cursor-pointer">
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Void Visit</span>
            </button>
          )}
          {perms?.can_lock && (
            <button
              type="button"
              onClick={handleLockVisit}
              disabled={locking || saveStatus === "saving" || saveStatus === "conflict" || rxSyncState.saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
            >
              {locking ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Lock className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{locking ? "Locking..." : "Lock Visit"}</span>
            </button>
          )}
        </div>
      </div>

      {actionError && <StatusBanner variant="error" message={actionError} onDismiss={() => setActionError(null)} />}

      <AllergySafetyBanner
        patient={encounter.patient}
        encounterStatus={encounter.status}
        visitType={encounter.visit_type}
        visitDate={encounter.visit_date}
        attendingDoctorName={encounter.attending_doctor_name}
        canViewPastVisits={Boolean(perms?.can_view_past_visits)}
        onOpenPastVisitsDrawer={() => setShowPastVisitsDrawer(true)}
      />

      <div className="flex flex-col lg:flex-row items-start gap-4">
        {perms?.can_view_past_visits && (
          <aside aria-label="Past visits sidebar" className="hidden lg:block lg:w-80 shrink-0 lg:sticky lg:top-28">
            {pastVisitsContent}
          </aside>
        )}
        <div className="flex-1 min-w-0 w-full space-y-4">
          {canViewVitals && (
            <VitalsSection
              vitals={encounter.vitals}
              seedHint={encounter.vitals_seed_hint}
              defaultTempUnit={encounter.vitals_temp_unit}
              canEditVitals={Boolean(perms?.can_edit_vitals)}
              saving={savingVitals}
              refreshing={refreshing}
              onSaveVitals={handleSaveVitals}
              onRefreshVitalsAndFiles={() => void refreshVitalsAndFiles()}
            />
          )}
          {isDoctorOrOwner && (
            <ClinicalNotesSection
              notes={notes}
              canEditClinical={canEditClinical}
              encounterStatus={encounter.status}
              onChange={handleNoteFieldChange}
            />
          )}
          {isDoctorOrOwner &&
            (renderPrescriptionSlot ? (
              renderPrescriptionSlot({ encounter, canEditClinical, onEncounterRefresh: refreshVitalsAndFiles })
            ) : (
              <PrescriptionBuilder
                encounter={encounter}
                canEditClinical={canEditClinical}
                onPrescriptionSaved={handlePrescriptionSaved}
                onEncounterRefresh={refreshVitalsAndFiles}
                onDirtyStateChange={setRxSyncState}
                flushRef={rxFlushRef}
              />
            ))}
          {renderAttachmentsSlot ? (
            renderAttachmentsSlot(attachmentsCtx)
          ) : (
            <DefaultAttachmentsCard attachments={attachmentsCtx.attachments} refreshing={refreshing} onRefresh={() => void refreshVitalsAndFiles()} />
          )}
          {role === "OWNER" && <AmendmentHistoryAccordion amendments={encounter.amendments || []} />}
        </div>
      </div>

      {isDoctorOrOwner && (canEditClinical || hasUnsavedChanges || saveStatus !== "idle") && (
        <VisitAutosaveFooter
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          onRetry={() => void performNotesSave()}
          onReload={() => { setShowConflictModal(false); void loadEncounter(); }}
        />
      )}

      <PastVisitsDrawer isOpen={showPastVisitsDrawer && Boolean(perms?.can_view_past_visits)} onClose={() => setShowPastVisitsDrawer(false)}>
        {pastVisitsContent}
      </PastVisitsDrawer>

      <VisitConflictModal
        isOpen={showConflictModal}
        onClose={() => setShowConflictModal(false)}
        onReload={() => { setShowConflictModal(false); void loadEncounter(); }}
      />

      {perms?.can_amend && (
        <AmendEncounterModal isOpen={showAmendModal} encounter={encounter} submitting={amending} onClose={() => setShowAmendModal(false)} onSubmit={handleAmendSubmit} />
      )}
      {perms?.can_void && (
        <VoidEncounterModal isOpen={showVoidModal} submitting={voiding} onClose={() => setShowVoidModal(false)} onSubmit={handleVoidSubmit} />
      )}
    </div>
  );
}
