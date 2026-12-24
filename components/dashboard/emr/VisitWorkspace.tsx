"use client";

import React, { useEffect, useState } from "react";
import { ArrowLeft, Loader2, Stethoscope } from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import { DoctorMeResponse } from "@/lib/api";
import {
  EncounterDetailResponse,
  getEncounter,
} from "@/lib/emrEncountersApi";

export interface VisitWorkspaceProps {
  encounterId: string;
  doctor: DoctorMeResponse;
  onBackToCalendar: () => void;
  onEncounterUpdated?: () => void;
  showToast?: (msg: string) => void;
}

/**
 * Phase 4 URL-routed VisitWorkspace mount stub.
 * Full clinical workspace, vitals, notes autosave, and cross-track slots arrive in Phase 5.
 */
export default function VisitWorkspace({
  encounterId,
  onBackToCalendar,
}: VisitWorkspaceProps) {
  const [encounter, setEncounter] = useState<EncounterDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    getEncounter(encounterId, { signal: controller.signal })
      .then((data) => {
        setEncounter(data);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Failed to load visit.");
      })
      .finally(() => {
        setLoading(false);
      });
    return () => controller.abort();
  }, [encounterId]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToCalendar}
          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-hospital-textMain bg-white hover:bg-slate-50 border border-hospital-border rounded-xl transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Calendar</span>
        </button>

        {encounter && (
          <Badge variant="default" className="text-[11px] uppercase font-bold">
            {encounter.status}
          </Badge>
        )}
      </div>

      {error && (
        <StatusBanner
          variant="error"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      <Card className="p-5 border-hospital-border bg-hospital-card">
        {loading ? (
          <div className="flex items-center justify-center py-12 text-xs text-hospital-textMuted gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
            <span>Loading encounter workspace...</span>
          </div>
        ) : encounter ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Stethoscope className="w-4 h-4 text-brand-600" aria-hidden="true" />
              <h2 className="text-sm font-bold text-hospital-textMain">
                {encounter.patient.full_name}
              </h2>
              <Badge variant="outline" className="font-mono text-[11px]">
                {encounter.patient.patient_code}
              </Badge>
            </div>
            <p className="text-xs text-hospital-textMuted">
              Visit Date: {encounter.visit_date} · Type: {encounter.visit_type}
            </p>
          </div>
        ) : (
          <p className="text-xs text-hospital-textMuted">
            Encounter unavailable.
          </p>
        )}
      </Card>
    </div>
  );
}
