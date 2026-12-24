"use client";

import React from "react";
import {
  Activity,
  ArrowRight,
  Clock,
  FileText,
  Plus,
  RefreshCw,
  Stethoscope,
  UserPlus,
} from "lucide-react";
import { Card } from "@/components/ui/Card";
import Badge from "@/components/ui/Badge";
import { DoctorMeResponse } from "@/lib/api";
import {
  resolveEmrVisitActionLabel,
  WalkInListItem,
} from "@/lib/emrEncountersApi";

export interface WalkInQueueStripProps {
  doctor: DoctorMeResponse;
  selectedDate: string;
  todayDate: string;
  items: WalkInListItem[];
  loading?: boolean;
  error?: string | null;
  onOpenVisit: (encounterId: string) => void;
  onStartWalkIn?: () => void;
  onRefresh?: () => void;
}

function getWalkInStatusVariant(
  status?: string
): "default" | "warning" | "danger" | "purple" | "outline" {
  switch (status?.toUpperCase()) {
    case "LOCKED":
      return "default";
    case "AMENDED":
      return "purple";
    case "VOIDED":
      return "danger";
    case "DRAFT":
    default:
      return "warning";
  }
}

export default function WalkInQueueStrip({
  doctor,
  selectedDate,
  todayDate,
  items,
  loading = false,
  error = null,
  onOpenVisit,
  onStartWalkIn,
  onRefresh,
}: WalkInQueueStripProps) {
  const isToday = selectedDate === todayDate;

  return (
    <Card className="p-3.5 sm:p-4 border-hospital-border bg-hospital-card">
      <div className="flex flex-wrap items-center justify-between gap-2.5 pb-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-brand-50 text-brand-700 border border-brand-200 flex items-center justify-center shrink-0">
            <UserPlus className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xs sm:text-sm font-bold text-hospital-textMain truncate">
                Today&apos;s Walk-ins / Queue
              </h2>
              <Badge variant="default" className="text-[11px] font-bold">
                {items.length}
              </Badge>
            </div>
            <p className="text-[11px] text-hospital-textMuted truncate">
              {isToday
                ? "Active walk-in visits for today"
                : `Walk-in visits on ${selectedDate}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh walk-in queue"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-hospital-textMuted hover:text-hospital-textMain bg-slate-50 hover:bg-slate-100 border border-hospital-border rounded-xl transition-colors disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`}
                aria-hidden="true"
              />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          )}

          {onStartWalkIn && (
            <button
              type="button"
              onClick={onStartWalkIn}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-brand-700 bg-brand-50 hover:bg-brand-100 border border-brand-200 rounded-xl transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Walk-in Visit</span>
            </button>
          )}
        </div>
      </div>

      {error ? (
        <div className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex items-center justify-between gap-2">
          <span>{error}</span>
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="px-2.5 py-1 text-[11px] font-bold bg-white border border-rose-200 rounded-lg hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
            >
              Retry
            </button>
          )}
        </div>
      ) : loading && items.length === 0 ? (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {[0, 1].map((idx) => (
            <div
              key={idx}
              className="h-16 rounded-xl bg-slate-50 border border-slate-100 animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="mt-3 py-3 px-4 rounded-xl bg-hospital-surface border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-hospital-textMuted">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-hospital-textSubtle shrink-0" aria-hidden="true" />
            <span>No walk-in visits queued for {selectedDate}.</span>
          </div>
          {onStartWalkIn && (
            <button
              type="button"
              onClick={onStartWalkIn}
              className="text-brand-700 hover:text-brand-800 font-semibold text-left sm:text-right cursor-pointer"
            >
              + Register a walk-in patient
            </button>
          )}
        </div>
      ) : (
        <div className="mt-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {items.map((item) => {
            const actionLabel = resolveEmrVisitActionLabel({
              actor: doctor,
              encounterStatus: item.status,
              isToday,
            });

            return (
              <div
                key={item.id}
                className="p-3 rounded-xl bg-hospital-surface border border-hospital-border hover:border-brand-300 transition-colors flex items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-hospital-textMain truncate">
                      {item.patient_name}
                    </span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {item.patient_code}
                    </Badge>
                    <Badge
                      variant={getWalkInStatusVariant(item.status)}
                      className="text-[10px] uppercase font-bold"
                    >
                      {item.status}
                    </Badge>
                  </div>

                  <div className="flex items-center gap-2 text-[11px] text-hospital-textMuted flex-wrap">
                    <span className="inline-flex items-center gap-1 truncate">
                      <Stethoscope className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {item.attending_doctor_name || "Clinic Doctor"}
                      </span>
                    </span>
                    {item.has_vitals && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 border border-brand-200">
                        <Activity className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Vitals</span>
                      </span>
                    )}
                    {item.has_prescription && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 border border-brand-200">
                        <FileText className="w-2.5 h-2.5" aria-hidden="true" />
                        <span>Rx</span>
                      </span>
                    )}
                  </div>
                </div>

                {actionLabel && (
                  <button
                    type="button"
                    onClick={() => onOpenVisit(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-xl shadow-2xs transition-colors shrink-0 cursor-pointer"
                  >
                    <span>{actionLabel}</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}
