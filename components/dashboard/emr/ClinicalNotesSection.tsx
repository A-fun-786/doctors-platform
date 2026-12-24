"use client";

import React from "react";
import { CalendarDays, FileText, Lock } from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";

export interface ClinicalNotesFormValues {
  chief_complaint: string;
  clinical_findings: string;
  diagnosis: string;
  advice: string;
  follow_up_date: string;
}

export interface ClinicalNotesSectionProps {
  notes: ClinicalNotesFormValues;
  canEditClinical: boolean;
  encounterStatus?: string;
  onChange: (field: keyof ClinicalNotesFormValues, value: string) => void;
}

export default function ClinicalNotesSection({
  notes,
  canEditClinical,
  encounterStatus,
  onChange,
}: ClinicalNotesSectionProps) {
  const textareaClass =
    "w-full px-3.5 py-2.5 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-hospital-textMuted resize-y";
  const inputClass =
    "w-full h-10 px-3.5 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-hospital-textMuted";

  return (
    <Card className="p-4 sm:p-5 border-hospital-border bg-hospital-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-brand-600" aria-hidden="true" />
          <h2 className="text-sm font-bold text-hospital-textMain">
            Clinical Notes
          </h2>
        </div>

        {!canEditClinical && (
          <Badge variant="outline" className="text-[11px] font-semibold gap-1">
            <Lock className="w-3 h-3" aria-hidden="true" />
            <span>
              Read-only ({encounterStatus || "Locked"})
            </span>
          </Badge>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="emr-chief-complaint"
            className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
          >
            Chief Complaint
          </label>
          <textarea
            id="emr-chief-complaint"
            rows={3}
            placeholder="Primary symptoms, onset, duration..."
            value={notes.chief_complaint}
            onChange={(e) => onChange("chief_complaint", e.target.value)}
            disabled={!canEditClinical}
            className={textareaClass}
          />
        </div>

        <div>
          <label
            htmlFor="emr-clinical-findings"
            className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
          >
            Clinical Findings / Examination
          </label>
          <textarea
            id="emr-clinical-findings"
            rows={3}
            placeholder="Physical exam findings, systemic observations..."
            value={notes.clinical_findings}
            onChange={(e) => onChange("clinical_findings", e.target.value)}
            disabled={!canEditClinical}
            className={textareaClass}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2">
          <label
            htmlFor="emr-diagnosis"
            className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
          >
            Diagnosis / Assessment
          </label>
          <input
            id="emr-diagnosis"
            type="text"
            placeholder="Provisional or confirmed diagnosis..."
            value={notes.diagnosis}
            onChange={(e) => onChange("diagnosis", e.target.value)}
            disabled={!canEditClinical}
            className={inputClass}
          />
        </div>

        <div>
          <label
            htmlFor="emr-follow-up-date"
            className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
          >
            Follow-up Date
          </label>
          <div className="relative">
            <CalendarDays
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="emr-follow-up-date"
              type="date"
              value={notes.follow_up_date}
              onChange={(e) => onChange("follow_up_date", e.target.value)}
              disabled={!canEditClinical}
              className="w-full h-10 pl-11 pr-3.5 text-sm text-hospital-textMain bg-white border border-hospital-border rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-500/30 focus:border-brand-500 disabled:bg-slate-50 disabled:text-hospital-textMuted"
            />
          </div>
        </div>
      </div>

      <div>
        <label
          htmlFor="emr-advice"
          className="block text-xs font-semibold text-hospital-textMuted mb-1.5"
        >
          Advice &amp; Patient Instructions
        </label>
        <textarea
          id="emr-advice"
          rows={3}
          placeholder="Diet, rest, warning signs, tests advised..."
          value={notes.advice}
          onChange={(e) => onChange("advice", e.target.value)}
          disabled={!canEditClinical}
          className={textareaClass}
        />
      </div>
    </Card>
  );
}
