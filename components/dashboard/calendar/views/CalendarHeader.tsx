"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Plus,
  Search,
  Check,
  X,
  Stethoscope,
  SlidersHorizontal,
} from "lucide-react";
import { CalendarViewMode } from "../types";
import { Practitioner } from "@/lib/api";
import { useBackOverlay } from "@/hooks/useBackOverlay";
import { DatePickerPopover } from "@/components/ui/DatePickerPopover";

export type AgendaStatusFilter = "ALL" | "BOOKED" | "COMPLETED";

interface CalendarHeaderProps {
  weekRangeTitle: string;
  viewMode: CalendarViewMode;
  onViewModeChange: (mode: CalendarViewMode) => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onToday?: () => void;
  onBookAppointment?: () => void;
  onStartWalkIn?: () => void;
  practitioners?: Practitioner[];
  selectedPractitionerId?: string | null;
  onPractitionerChange?: (staffId: string | null) => void;
  selectedDate?: string;
  onSelectDate?: (dateStr: string) => void;
  isStaffDoctor?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  statusFilter?: AgendaStatusFilter;
  onStatusFilterChange?: (filter: AgendaStatusFilter) => void;
  statusCounts?: { total: number; booked: number; completed: number };
}

export default function CalendarHeader({
  weekRangeTitle,
  viewMode: _viewMode,
  onViewModeChange: _onViewModeChange,
  onPrevWeek: _onPrevWeek,
  onNextWeek: _onNextWeek,
  onToday,
  onBookAppointment,
  onStartWalkIn,
  practitioners = [],
  selectedPractitionerId = null,
  onPractitionerChange,
  selectedDate = "",
  onSelectDate,
  isStaffDoctor = false,
  searchQuery = "",
  onSearchQueryChange,
  statusFilter = "ALL",
  onStatusFilterChange,
  statusCounts = { total: 0, booked: 0, completed: 0 },
}: CalendarHeaderProps) {
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);

  useBackOverlay(isFilterOpen, () => setIsFilterOpen(false));

  useEffect(() => {
    function handlePointerOutside(event: MouseEvent | TouchEvent) {
      const target = event.target as Node;
      if (filterRef.current && !filterRef.current.contains(target)) {
        setIsFilterOpen(false);
      }
    }
    document.addEventListener("mousedown", handlePointerOutside);
    document.addEventListener("touchstart", handlePointerOutside);
    return () => {
      document.removeEventListener("mousedown", handlePointerOutside);
      document.removeEventListener("touchstart", handlePointerOutside);
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsFilterOpen(false);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const currentSelectionLabel = useMemo(() => {
    if (!selectedPractitionerId || selectedPractitionerId === "ALL") {
      return practitioners.length > 0
        ? `All Doctors (${practitioners.length})`
        : "All Doctors";
    }
    const staffDoc = practitioners.find((p) => p.id === selectedPractitionerId);
    return staffDoc ? staffDoc.name : "Selected Doctor";
  }, [selectedPractitionerId, practitioners]);

  const hasActiveFilter =
    Boolean(selectedPractitionerId && selectedPractitionerId !== "ALL") ||
    statusFilter !== "ALL";

  const showDoctorFilterSection =
    !isStaffDoctor && practitioners.length > 0 && Boolean(onPractitionerChange);

  const statusOptions: { id: AgendaStatusFilter; label: string; count: number }[] = [
    { id: "ALL", label: "All Statuses", count: statusCounts.total },
    { id: "BOOKED", label: "Confirmed", count: statusCounts.booked },
    { id: "COMPLETED", label: "Completed", count: statusCounts.completed },
  ];

  return (
    <section
      aria-label="Schedule Controls"
      className="flex items-center gap-2 select-none"
    >
      {/* Search Input with embedded Doctor & Status Filter Popover */}
      <div className="relative flex-1 min-w-0" ref={filterRef}>
        <Search
          className="w-4 h-4 text-hospital-textSubtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <input
          type="search"
          value={searchQuery}
          onChange={(e) => onSearchQueryChange?.(e.target.value)}
          placeholder="Search patient, doctor..."
          aria-label="Search patient, reason, or doctor"
          className={`w-full h-11 lg:h-10 pl-9 rounded-xl bg-hospital-card border border-hospital-border shadow-xs text-xs sm:text-sm font-medium text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 ${
            isStaffDoctor
              ? searchQuery
                ? "pr-20 sm:pr-44"
                : "pr-12 sm:pr-36"
              : searchQuery
                ? "pr-20"
                : "pr-12"
          }`}
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange?.("")}
              aria-label="Clear search"
              className="w-6 h-6 rounded-md inline-flex items-center justify-center text-hospital-textSubtle hover:text-hospital-textMain cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}

          {isStaffDoctor ? (
            <>
              <span className="hidden sm:inline-flex items-center gap-1 bg-brand-50 border border-brand-200/80 rounded-lg px-2 py-1 text-[11px] font-bold text-brand-800">
                <Stethoscope className="w-3 h-3 text-brand-600 shrink-0" aria-hidden="true" />
                <span>My Bookings</span>
              </span>
              <button
                type="button"
                onClick={() => setIsFilterOpen((prev) => !prev)}
                aria-expanded={isFilterOpen}
                aria-haspopup="menu"
                aria-label="Filter by status"
                className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer relative ${
                  isFilterOpen || statusFilter !== "ALL"
                    ? "bg-brand-50 text-brand-700"
                    : "text-hospital-textMuted hover:bg-hospital-surface hover:text-brand-700"
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
                {statusFilter !== "ALL" && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-brand-600" />
                )}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setIsFilterOpen((prev) => !prev)}
              aria-expanded={isFilterOpen}
              aria-haspopup="menu"
              aria-label="Filter by doctor or status"
              title={currentSelectionLabel}
              className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer relative ${
                isFilterOpen || hasActiveFilter
                  ? "bg-brand-50 text-brand-700"
                  : "text-hospital-textMuted hover:bg-hospital-surface hover:text-brand-700"
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              {hasActiveFilter && (
                <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-brand-600" />
              )}
            </button>
          )}
        </div>

        {/* Unified Doctor + Status Filter Popover matching Stitch Screens */}
        {isFilterOpen && (
          <div
            role="menu"
            aria-label="Filter by doctor or status"
            className="absolute right-0 top-full mt-1.5 w-60 rounded-xl bg-hospital-card border border-hospital-border shadow-xl p-1.5 z-50 flex flex-col gap-0.5 animate-in fade-in-50 zoom-in-95 duration-100"
          >
            {showDoctorFilterSection && (
              <>
                <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-hospital-textSubtle">
                  Doctor
                </span>
                <div className="max-h-48 overflow-y-auto custom-scrollbar flex flex-col gap-0.5">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={!selectedPractitionerId || selectedPractitionerId === "ALL"}
                    onClick={() => {
                      onPractitionerChange?.(null);
                      setIsFilterOpen(false);
                    }}
                    className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      !selectedPractitionerId || selectedPractitionerId === "ALL"
                        ? "bg-brand-50 text-brand-700 font-semibold"
                        : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                    }`}
                  >
                    <span>All Doctors</span>
                    {(!selectedPractitionerId || selectedPractitionerId === "ALL") && (
                      <Check className="w-4 h-4 text-brand-600 shrink-0" />
                    )}
                  </button>

                  {practitioners.map((p) => {
                    const isSelected = selectedPractitionerId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        onClick={() => {
                          onPractitionerChange?.(p.id);
                          setIsFilterOpen(false);
                        }}
                        className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-brand-50 text-brand-700 font-semibold"
                            : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                        }`}
                      >
                        <span className="truncate">{p.name}</span>
                        {isSelected && <Check className="w-4 h-4 text-brand-600 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                <div className="my-1 border-t border-hospital-border" />
              </>
            )}

            <span className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-hospital-textSubtle">
              Status
            </span>
            {statusOptions.map((opt) => {
              const active = statusFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    onStatusFilterChange?.(opt.id);
                    setIsFilterOpen(false);
                  }}
                  className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    active
                      ? "bg-brand-50 text-brand-700 font-semibold"
                      : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                  }`}
                >
                  <span>
                    {opt.label}
                    {opt.count > 0 && (
                      <span className="ml-1 text-[11px] opacity-75 tabular-nums">
                        ({opt.count})
                      </span>
                    )}
                  </span>
                  {active && <Check className="w-4 h-4 text-brand-600 shrink-0" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Shared Date Picker Pill & Calendar Popover */}
      <DatePickerPopover
        selectedDate={selectedDate}
        onSelectDate={onSelectDate}
        onToday={onToday}
        fallbackLabel={weekRangeTitle}
        buttonAriaLabel="Choose date"
        dialogAriaLabel="Choose appointment date"
        onOpenChange={(open) => {
          if (open) setIsFilterOpen(false);
        }}
      />

      {/* Walk-in Visit Action (Owner & Triage) */}
      {onStartWalkIn && (
        <button
          type="button"
          onClick={onStartWalkIn}
          className="inline-flex items-center justify-center gap-1.5 h-11 lg:h-10 px-3 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 text-xs font-bold shadow-2xs shrink-0 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Walk-in Visit</span>
        </button>
      )}

      {/* Primary Action: + New Appointment (sm+ inline; Mobile Portrait < sm uses FAB) */}
      {onBookAppointment && (
        <button
          type="button"
          onClick={onBookAppointment}
          className="hidden sm:inline-flex items-center justify-center gap-1.5 h-11 lg:h-10 px-3.5 lg:px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs shrink-0 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>New Appointment</span>
        </button>
      )}
    </section>
  );
}
