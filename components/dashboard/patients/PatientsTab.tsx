"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  FileEdit,
  Plus,
  RefreshCw,
  Search,
  Users,
  X,
} from "lucide-react";
import {
  DoctorMeResponse,
  PatientDetail,
  PatientDirectoryStats,
  PatientSummary,
  listPatients,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { Card } from "@/components/ui/Card";
import Toast from "@/components/ui/Toast";
import PatientsTable from "./PatientsTable";
import NewPatientModal from "./NewPatientModal";

export interface PatientsTabProps {
  doctor: DoctorMeResponse;
  selectedPatientId?: string | null;
  onSelectPatient: (patientId: string | null) => void;
}

type DirectoryFilter = "all" | "open_drafts" | "inactive";
const DEFAULT_PAGE_SIZE = 25;
const FILTER_PILLS: { id: DirectoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open_drafts", label: "Open Drafts" },
  { id: "inactive", label: "Inactive" },
];

export default function PatientsTab({
  doctor,
  selectedPatientId = null,
  onSelectPatient,
}: PatientsTabProps) {
  const [patients, setPatients] = useState<PatientSummary[]>([]);
  const [stats, setStats] = useState<PatientDirectoryStats>({
    total_patients: 0,
    visits_today: 0,
    open_drafts_count: 0,
  });
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [activeFilter, setActiveFilter] = useState<DirectoryFilter>("all");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error" | "info";
  } | null>(null);

  const reqSeqRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (message: string, type: "success" | "error" | "info" = "success") => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ message, type });
      toastTimerRef.current = setTimeout(() => setToast(null), 4000);
    },
    []
  );

  useEffect(() => () => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
  }, []);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const loadPatients = useCallback(async () => {
    if (selectedPatientId) return;
    const seq = ++reqSeqRef.current;
    const controller = new AbortController();
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await listPatients(
        {
          q: debouncedSearch || undefined,
          has_open_draft: activeFilter === "open_drafts" ? true : undefined,
          include_inactive: activeFilter === "inactive",
          page,
          page_size: DEFAULT_PAGE_SIZE,
        },
        { signal: controller.signal }
      );
      if (seq !== reqSeqRef.current || controller.signal.aborted) return;
      setPatients(res.items || []);
      setTotal(res.total || 0);
      setStats(
        res.stats || {
          total_patients: res.total || 0,
          visits_today: 0,
          open_drafts_count: 0,
        }
      );
    } catch (err: unknown) {
      if (controller.signal.aborted || seq !== reqSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Failed to load patient directory.";
      logger.warn("PatientsTab", "Directory load failed", { doctorId: doctor.id, error: msg });
      setErrorMsg(msg);
    } finally {
      if (seq === reqSeqRef.current && !controller.signal.aborted) setLoading(false);
    }
  }, [selectedPatientId, debouncedSearch, activeFilter, page, doctor.id]);

  useEffect(() => {
    void loadPatients();
  }, [loadPatients]);

  if (selectedPatientId) {
    return (
      <div className="space-y-4" data-testid="patient-chart-slot">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onSelectPatient(null)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-hospital-border bg-hospital-card text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back to Patients Directory</span>
          </button>
          <span className="text-xs font-mono text-hospital-textSubtle truncate">
            Patient ID: {selectedPatientId}
          </span>
        </div>
        <Card className="p-6 bg-hospital-card border-hospital-border">
          <h2 className="text-base font-bold text-hospital-textMain">Patient Chart View</h2>
          <p className="text-xs text-hospital-textSubtle mt-1">
            Chart details and visit timeline for patient {selectedPatientId}.
          </p>
        </Card>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
  const hasActiveFilters = Boolean(debouncedSearch) || activeFilter !== "all";
  const rangeStart = total === 0 ? 0 : (page - 1) * DEFAULT_PAGE_SIZE + 1;
  const rangeEnd = Math.min(total, page * DEFAULT_PAGE_SIZE);

  const handleCreated = (created: PatientDetail, options: { openChart: boolean }) => {
    setIsNewModalOpen(false);
    showToast(
      created.duplicate_warning || `Registered ${created.full_name} (${created.patient_code}).`,
      created.duplicate_warning ? "info" : "success"
    );
    if (options.openChart) {
      onSelectPatient(created.id);
    } else {
      void loadPatients();
    }
  };

  const kpiCards = [
    {
      label: "Total Patients",
      value: stats.total_patients,
      subtitle: "Registered active charts",
      icon: Users,
      toneClass: "bg-brand-50 text-brand-700 border-brand-100",
    },
    {
      label: "Visits Today",
      value: stats.visits_today,
      subtitle: "Clinic encounters today",
      icon: CalendarCheck,
      toneClass: "bg-brand-50 text-brand-700 border-brand-100",
    },
    {
      label: "Active Drafts",
      value: stats.open_drafts_count,
      subtitle: "Open clinical notes",
      icon: FileEdit,
      toneClass:
        stats.open_drafts_count > 0
          ? "bg-amber-50 text-amber-700 border-amber-200"
          : "bg-slate-100 text-hospital-textMuted border-hospital-border",
    },
  ];

  return (
    <div className="space-y-5">
      <Toast message={toast?.message || null} type={toast?.type || "info"} />

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-hospital-textMain tracking-tight">
            Patients Directory
          </h1>
          <p className="text-xs sm:text-sm text-hospital-textSubtle mt-0.5">
            Search clinic patient records, review alerts, and open full clinical charts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsNewModalOpen(true)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          <span>New Patient</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <Card key={kpi.label} className="p-4 bg-hospital-card border-hospital-border">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-hospital-textSubtle">{kpi.label}</p>
                  <p className="mt-1 text-2xl font-bold text-hospital-textMain tabular-nums">
                    {loading && patients.length === 0 ? "—" : kpi.value}
                  </p>
                  <p className="mt-1 text-[11px] text-hospital-textMuted">{kpi.subtitle}</p>
                </div>
                <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${kpi.toneClass}`}>
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="p-3.5 bg-hospital-card border-hospital-border">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by PT-XXXX, patient name, or phone..."
              aria-label="Search patients"
              className="w-full h-10 pl-11 pr-9 text-xs sm:text-sm bg-hospital-surface border border-hospital-border rounded-xl focus:outline-hidden focus:ring-4 focus:ring-brand-500/10 focus:border-brand-600 transition-all"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-hospital-textSubtle hover:text-hospital-textMain cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {FILTER_PILLS.map((pill) => {
              const isSelected = activeFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (pill.id === activeFilter) return;
                    setActiveFilter(pill.id);
                    setPage(1);
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-brand-600 text-white border-brand-600 shadow-2xs"
                      : "bg-hospital-surface text-hospital-textMuted border-hospital-border hover:text-hospital-textMain hover:bg-slate-100"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {errorMsg && (
        <div role="alert" className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span className="truncate font-medium">{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPatients()}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-hospital-card border border-rose-200 text-rose-800 hover:bg-rose-100 text-xs font-semibold shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      <PatientsTable
        patients={patients}
        loading={loading}
        hasActiveFilters={hasActiveFilters}
        onOpenChart={(id) => onSelectPatient(id)}
        onClearFilters={() => {
          setSearchInput("");
          setDebouncedSearch("");
          setActiveFilter("all");
          setPage(1);
        }}
        onOpenNewPatient={() => setIsNewModalOpen(true)}
      />

      {total > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-hospital-textSubtle px-1">
          <span>
            Showing {rangeStart}–{rangeEnd} of {total} {total === 1 ? "patient" : "patients"}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-hospital-border bg-hospital-card text-hospital-textMain font-semibold hover:bg-hospital-surface disabled:opacity-50 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <span className="font-medium text-hospital-textMuted tabular-nums">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-hospital-border bg-hospital-card text-hospital-textMain font-semibold hover:bg-hospital-surface disabled:opacity-50 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      <NewPatientModal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        onCreated={handleCreated}
        onOpenExistingPatient={(existingId) => {
          setIsNewModalOpen(false);
          onSelectPatient(existingId);
        }}
      />
    </div>
  );
}
