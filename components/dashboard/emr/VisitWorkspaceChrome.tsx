"use client";

import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  History,
  Loader2,
  Paperclip,
  Pill,
  RefreshCw,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import Modal from "@/components/ui/Modal";
import { EncounterAttachmentSummary, EncounterDetailResponse } from "@/lib/emrEncountersApi";

export type WorkspaceSaveStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";

export function DefaultPastVisitsCard({ medicalHistoryNotes }: { medicalHistoryNotes?: string | null }) {
  return (
    <Card className="p-4 border-hospital-border bg-hospital-card space-y-2">
      <div className="flex items-center gap-2">
        <History className="w-4 h-4 text-brand-600" aria-hidden="true" />
        <h3 className="text-xs font-bold text-hospital-textMain">Past Visits</h3>
      </div>
      <p className="text-xs text-hospital-textMuted">
        {medicalHistoryNotes || "No prior visit summary available in standalone mode."}
      </p>
    </Card>
  );
}

export function DefaultPrescriptionPlaceholder({ encounter }: { encounter: EncounterDetailResponse }) {
  return (
    <Card className="p-4 sm:p-5 border-hospital-border bg-hospital-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Pill className="w-4 h-4 text-brand-600" aria-hidden="true" />
          <h2 className="text-sm font-bold text-hospital-textMain">Prescription (eRx)</h2>
        </div>
        <Badge variant="outline" className="text-[11px]">
          {encounter.prescription?.items?.length || 0} items
        </Badge>
      </div>
      <p className="mt-2 text-xs text-hospital-textMuted">
        Structured prescription builder attaches here.
      </p>
    </Card>
  );
}

export function DefaultAttachmentsCard({
  attachments,
  refreshing,
  onRefresh,
}: {
  attachments: EncounterAttachmentSummary[];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  return (
    <Card className="p-4 sm:p-5 border-hospital-border bg-hospital-card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Paperclip className="w-4 h-4 text-brand-600" aria-hidden="true" />
          <h2 className="text-sm font-bold text-hospital-textMain">Reports &amp; Attachments</h2>
          <Badge variant="outline" className="text-[11px]">{attachments.length}</Badge>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing}
          className="inline-flex items-center gap-1 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>
      {attachments.length === 0 ? (
        <p className="text-xs text-hospital-textMuted">
          No reports or files uploaded for this encounter yet.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {attachments.map((att) => (
            <li
              key={att.id}
              className="px-3 py-2 rounded-xl bg-hospital-surface border border-hospital-border flex items-center justify-between gap-2 text-xs"
            >
              <span className="inline-flex items-center gap-1.5 font-medium text-hospital-textMain truncate">
                <FileText className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
                <span className="truncate">{att.title || att.original_filename || "Attachment"}</span>
              </span>
              <Badge variant="outline" className="text-[10px]">{att.category}</Badge>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function VisitAutosaveFooter({
  saveStatus,
  lastSavedAt,
  onRetry,
  onReload,
}: {
  saveStatus: WorkspaceSaveStatus;
  lastSavedAt: number | null;
  onRetry: () => void;
  onReload: () => void;
}) {
  const label =
    saveStatus === "saving"
      ? "Saving..."
      : saveStatus === "error"
      ? "Save failed — Retry"
      : saveStatus === "conflict"
      ? "Version conflict — Reload required"
      : saveStatus === "dirty"
      ? "Unsaved changes"
      : saveStatus === "saved" && lastSavedAt
      ? "Saved just now"
      : "All changes saved";

  return (
    <div className="sticky bottom-3 z-20 px-4 py-2.5 rounded-2xl border border-hospital-border bg-white/95 backdrop-blur-md shadow-md flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-xs">
        {saveStatus === "error" ? (
          <span className="inline-flex items-center gap-1.5 font-bold text-rose-700">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </span>
        ) : saveStatus === "conflict" ? (
          <span className="inline-flex items-center gap-1.5 font-bold text-amber-800">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{label}</span>
          </span>
        ) : saveStatus === "saving" ? (
          <span className="inline-flex items-center gap-1.5 font-semibold text-hospital-textMuted">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-brand-600" aria-hidden="true" />
            <span>{label}</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 font-medium text-hospital-textMuted">
            <CheckCircle2 className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
            <span>{label}</span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {saveStatus === "error" && (
          <button
            type="button"
            onClick={onRetry}
            className="px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors cursor-pointer"
          >
            Retry
          </button>
        )}
        {saveStatus === "conflict" && (
          <button
            type="button"
            onClick={onReload}
            className="px-3 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl transition-colors cursor-pointer"
          >
            Reload Latest Visit
          </button>
        )}
      </div>
    </div>
  );
}

export function PastVisitsDrawer({
  isOpen,
  onClose,
  children,
}: {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-40 lg:hidden bg-slate-900/40 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Past visits drawer"
    >
      <div className="w-full max-w-sm bg-white h-full p-4 overflow-y-auto shadow-2xl space-y-3">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <span className="text-sm font-bold text-hospital-textMain">Past Visits</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close past visits drawer"
            className="p-1.5 text-hospital-textMuted hover:text-hospital-textMain rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function VisitConflictModal({
  isOpen,
  onClose,
  onReload,
}: {
  isOpen: boolean;
  onClose: () => void;
  onReload: () => void;
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="md"
      title="Visit Updated Elsewhere"
      icon={<AlertTriangle className="w-4 h-4 text-amber-600" aria-hidden="true" />}
    >
      <div className="space-y-4 text-xs text-hospital-textMain">
        <p>
          This visit was updated in another session or by another user while you were
          editing. Autosave has been paused to prevent overwriting newer changes.
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 font-semibold text-hospital-textMuted bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer"
          >
            Keep Reviewing
          </button>
          <button
            type="button"
            onClick={onReload}
            className="px-3.5 py-2 font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl cursor-pointer"
          >
            Reload Latest Visit
          </button>
        </div>
      </div>
    </Modal>
  );
}
