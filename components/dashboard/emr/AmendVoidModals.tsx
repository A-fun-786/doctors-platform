"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, History, Loader2, Pencil, ShieldAlert, Trash2 } from "lucide-react";
import Modal from "@/components/ui/Modal";
import Badge from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import {
  EncounterAmendPayload,
  EncounterAmendment,
  EncounterDetailResponse,
  EncounterVoidPayload,
} from "@/lib/emrEncountersApi";

export interface AmendEncounterModalProps {
  isOpen: boolean;
  encounter: EncounterDetailResponse;
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (payload: EncounterAmendPayload) => Promise<void>;
}

export function AmendEncounterModal({
  isOpen,
  encounter,
  submitting = false,
  onClose,
  onSubmit,
}: AmendEncounterModalProps) {
  const [reason, setReason] = useState("");
  const [chiefComplaint, setChiefComplaint] = useState(encounter.chief_complaint || "");
  const [clinicalFindings, setClinicalFindings] = useState(encounter.clinical_findings || "");
  const [diagnosis, setDiagnosis] = useState(encounter.diagnosis || "");
  const [advice, setAdvice] = useState(encounter.advice || "");
  const [followUpDate, setFollowUpDate] = useState(encounter.follow_up_date || "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setReason("");
    setChiefComplaint(encounter.chief_complaint || "");
    setClinicalFindings(encounter.clinical_findings || "");
    setDiagnosis(encounter.diagnosis || "");
    setAdvice(encounter.advice || "");
    setFollowUpDate(encounter.follow_up_date || "");
    setError(null);
  }, [isOpen, encounter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = reason.trim();
    if (!cleaned) {
      setError("Amendment reason is required.");
      return;
    }
    setError(null);
    try {
      await onSubmit({
        version: encounter.version,
        amendment_reason: cleaned,
        chief_complaint: chiefComplaint.trim() || null,
        clinical_findings: clinicalFindings.trim() || null,
        diagnosis: diagnosis.trim() || null,
        advice: advice.trim() || null,
        follow_up_date: followUpDate || null,
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Amendment failed.");
    }
  };

  const inputClass =
    "w-full px-3.5 py-2 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500";

  return (
    <Modal isOpen={isOpen} onClose={onClose} maxWidth="lg" title="Amend Locked Encounter" icon={<Pencil className="w-4 h-4 text-amber-600" aria-hidden="true" />}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>Amending a locked visit records an immutable before/after snapshot in the clinic audit log.</span>
        </div>
        {error && <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>}
        <div>
          <label className="block text-xs font-bold text-hospital-textMain mb-1">
            Reason for Amendment <span className="text-rose-600">*</span>
          </label>
          <textarea
            rows={2}
            placeholder="Explain why this locked clinical record is being amended..."
            value={reason}
            onChange={(e) => { setReason(e.target.value); setError(null); }}
            className={inputClass}
            required
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-hospital-textMuted mb-1">Chief Complaint</label>
            <textarea rows={2} value={chiefComplaint} onChange={(e) => setChiefComplaint(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMuted mb-1">Clinical Findings</label>
            <textarea rows={2} value={clinicalFindings} onChange={(e) => setClinicalFindings(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMuted mb-1">Diagnosis</label>
            <input type="text" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} className={`${inputClass} h-10`} />
          </div>
          <div>
            <label className="block text-xs font-semibold text-hospital-textMuted mb-1">Follow-up Date</label>
            <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} className={`${inputClass} h-10`} />
          </div>
        </div>
        <div>
          <label className="block text-xs font-semibold text-hospital-textMuted mb-1">Advice</label>
          <textarea rows={2} value={advice} onChange={(e) => setAdvice(e.target.value)} className={inputClass} />
        </div>
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={submitting} className="px-4 py-2 text-xs font-semibold text-hospital-textMuted bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 rounded-xl disabled:opacity-50 cursor-pointer">
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>{submitting ? "Saving Amendment..." : "Save Amendment"}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}

export interface VoidEncounterModalProps {
  isOpen: boolean;
  submitting?: boolean;
  onClose: () => void;
  onSubmit: (payload: EncounterVoidPayload) => Promise<void>;
}

export function VoidEncounterModal({
  isOpen,
  submitting = false,
  onClose,
  onSubmit,
}: VoidEncounterModalProps) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReason("");
      setError(null);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = reason.trim();
    if (!cleaned) {
      setError("Void reason is required.");
      return;
    }
    setError(null);
    try {
      await onSubmit({ void_reason: cleaned });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Void failed.");
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} maxWidth="md" title="Void Encounter" icon={<Trash2 className="w-4 h-4 text-rose-600" aria-hidden="true" />}>
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
          <span>Voiding marks this encounter as erroneous and excludes it from active clinical timelines. This action is audited and cannot be undone.</span>
        </div>
        {error && <div role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">{error}</div>}
        <div>
          <label className="block text-xs font-bold text-hospital-textMain mb-1">
            Reason for Voiding <span className="text-rose-600">*</span>
          </label>
          <textarea
            rows={3}
            placeholder="e.g., Duplicate walk-in entry or wrong patient selected..."
            value={reason}
            onChange={(e) => { setReason(e.target.value); setError(null); }}
            className="w-full px-3.5 py-2 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-500"
            required
          />
        </div>
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
          <button type="button" onClick={onClose} disabled={submitting} className="px-4 py-2 text-xs font-semibold text-hospital-textMuted bg-slate-100 hover:bg-slate-200 rounded-xl cursor-pointer">
            Cancel
          </button>
          <button type="submit" disabled={submitting} className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-xl disabled:opacity-50 cursor-pointer">
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
            <span>{submitting ? "Voiding..." : "Confirm Void"}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AmendmentHistoryAccordion({ amendments }: { amendments: EncounterAmendment[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!amendments || amendments.length === 0) return null;

  return (
    <Card className="p-4 border-hospital-border bg-hospital-card">
      <button type="button" onClick={() => setExpanded((p) => !p)} aria-expanded={expanded} className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-amber-600" aria-hidden="true" />
          <span className="text-xs sm:text-sm font-bold text-hospital-textMain">Amendment &amp; Void Audit History</span>
          <Badge variant="warning" className="text-[11px] font-bold">{amendments.length}</Badge>
        </div>
        {expanded ? <ChevronUp className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" /> : <ChevronDown className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" />}
      </button>
      {expanded && (
        <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
          {amendments.map((entry) => (
            <div key={entry.id} className="p-3 rounded-xl bg-hospital-surface border border-hospital-border text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant={entry.action === "VOID" ? "danger" : "warning"} className="text-[10px] uppercase font-bold">
                  {entry.action}
                </Badge>
                <span className="text-[11px] text-hospital-textMuted font-mono">{entry.created_at}</span>
              </div>
              <p className="font-semibold text-hospital-textMain">Reason: {entry.reason}</p>
              {entry.after_snapshot && (
                <p className="text-[11px] text-hospital-textMuted">
                  Snapshot keys: {Object.keys(entry.after_snapshot).join(", ")}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
