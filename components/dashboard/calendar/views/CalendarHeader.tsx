"use client";

import React, { useState, useRef, useEffect, useMemo } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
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

export type AgendaStatusFilter = "ALL" | "BOOKED" | "COMPLETED";

interface CalendarHeaderProps {
  weekRangeTitle: string;
  viewMode: CalendarViewMode;
  onViewModeChange: (mode: CalendarViewMode) => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onToday?: () => void;
  onBookAppointment?: () => void;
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

function formatDateToYYYYMMDD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function parseYYYYMMDD(dateStr: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return new Date(NaN);
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const y = parseInt(yearStr, 10);
  const m = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  const parsed = new Date(y, m - 1, day);
  if (
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== day
  ) {
    return new Date(NaN);
  }
  return parsed;
}

const DAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

interface PickerDayItem {
  dateStr: string;
  dayNum: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
}

export default function CalendarHeader({
  weekRangeTitle,
  viewMode: _viewMode,
  onViewModeChange: _onViewModeChange,
  onPrevWeek: _onPrevWeek,
  onNextWeek: _onNextWeek,
  onToday,
  onBookAppointment,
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

  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const datePickerRef = useRef<HTMLDivElement>(null);

  useBackOverlay(isDatePickerOpen, () => setIsDatePickerOpen(false));
  useBackOverlay(isFilterOpen, () => setIsFilterOpen(false));

  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  const [pickerMonth, setPickerMonth] = useState<Date>(() => {
    if (selectedDate) {
      try {
        const parsed = parseYYYYMMDD(selectedDate);
        if (!Number.isNaN(parsed.getTime())) return parsed;
      } catch {
        // fallback below
      }
    }
    return new Date();
  });

  useEffect(() => {
    if (selectedDate) {
      try {
        const d = parseYYYYMMDD(selectedDate);
        if (!Number.isNaN(d.getTime())) {
          setPickerMonth(new Date(d.getFullYear(), d.getMonth(), 1));
        }
      } catch {
        // ignore
      }
    }
  }, [selectedDate]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (filterRef.current && !filterRef.current.contains(target)) {
        setIsFilterOpen(false);
      }
      if (datePickerRef.current && !datePickerRef.current.contains(target)) {
        setIsDatePickerOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setIsFilterOpen(false);
        setIsDatePickerOpen(false);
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

  const pickerDays = useMemo(() => {
    const year = pickerMonth.getFullYear();
    const month = pickerMonth.getMonth();

    const firstDayOfMonth = new Date(year, month, 1);
    let startDayOfWeek = firstDayOfMonth.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const daysInCurrentMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days: PickerDayItem[] = [];

    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevDate = new Date(year, month - 1, d);
      const dateStr = formatDateToYYYYMMDD(prevDate);
      days.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: false,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDate,
      });
    }

    for (let d = 1; d <= daysInCurrentMonth; d++) {
      const curDate = new Date(year, month, d);
      const dateStr = formatDateToYYYYMMDD(curDate);
      days.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: true,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDate,
      });
    }

    // Pad out to 35 (or 42 if month spans 6 rows) matching Stitch calendar matrix
    const targetCells = days.length > 35 ? 42 : 35;
    const remaining = targetCells - days.length;
    for (let d = 1; d <= remaining; d++) {
      const nextDate = new Date(year, month + 1, d);
      const dateStr = formatDateToYYYYMMDD(nextDate);
      days.push({
        dateStr,
        dayNum: d,
        isCurrentMonth: false,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDate,
      });
    }

    return days;
  }, [pickerMonth, selectedDate, todayStr]);

  const handlePickDate = (dateStr: string) => {
    onSelectDate?.(dateStr);
    setIsDatePickerOpen(false);
  };

  const handlePickerPrevMonth = () => {
    setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handlePickerNextMonth = () => {
    setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const compactDateLabel = useMemo(() => {
    const active = selectedDate || todayStr;
    if (!active) return weekRangeTitle;
    try {
      const d = parseYYYYMMDD(active);
      if (Number.isNaN(d.getTime())) return active;
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
    } catch {
      return active;
    }
  }, [selectedDate, todayStr, weekRangeTitle]);

  const todayDisplayLabel = useMemo(() => {
    try {
      return parseYYYYMMDD(todayStr).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      });
    } catch {
      return todayStr;
    }
  }, [todayStr]);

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
                onClick={() => {
                  setIsFilterOpen((prev) => !prev);
                  setIsDatePickerOpen(false);
                }}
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
              onClick={() => {
                setIsFilterOpen((prev) => !prev);
                setIsDatePickerOpen(false);
              }}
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

      {/* Single Clean Date Picker Pill Button matching Stitch Screens */}
      <div className="relative shrink-0" ref={datePickerRef}>
        <button
          type="button"
          onClick={() => {
            setIsDatePickerOpen((prev) => !prev);
            setIsFilterOpen(false);
          }}
          aria-haspopup="dialog"
          aria-expanded={isDatePickerOpen}
          aria-label="Choose date"
          className="h-11 lg:h-10 px-2.5 sm:px-3 rounded-xl bg-hospital-card border border-hospital-border shadow-xs inline-flex items-center gap-1.5 hover:bg-hospital-surface transition-colors cursor-pointer"
        >
          <span className="w-6 h-6 rounded-md bg-brand-50 text-brand-700 inline-flex items-center justify-center shrink-0">
            <CalendarIcon className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          <span className="text-xs font-semibold text-hospital-textMain tabular-nums whitespace-nowrap">
            {compactDateLabel}
          </span>
        </button>

        {isDatePickerOpen && (
          <div
            role="dialog"
            aria-label="Choose appointment date"
            className="absolute right-0 mt-1.5 w-72 rounded-xl bg-hospital-card border border-hospital-border shadow-xl p-3.5 z-50 animate-in fade-in-50 zoom-in-95 duration-100 select-none"
          >
            <div className="flex items-center justify-between gap-1 mb-2.5">
              <button
                type="button"
                onClick={handlePickerPrevMonth}
                aria-label="Previous month"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" aria-hidden="true" />
              </button>
              <span className="text-xs font-bold text-hospital-textMain">
                {pickerMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" })}
              </span>
              <button
                type="button"
                onClick={handlePickerNextMonth}
                aria-label="Next month"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-hospital-textMuted mb-1.5 text-[11px] font-semibold">
              {DAY_LABELS.map((lbl) => (
                <span key={lbl}>{lbl}</span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1 text-center">
              {pickerDays.map((item) => {
                let cls =
                  "text-hospital-textMain hover:bg-hospital-surface font-medium";
                if (item.isSelected) {
                  cls = "bg-brand-600 text-white font-semibold shadow-xs";
                } else if (item.isToday) {
                  cls =
                    "bg-brand-50 text-brand-700 ring-1 ring-brand-300 font-semibold";
                } else if (!item.isCurrentMonth) {
                  cls =
                    "text-hospital-textSubtle/60 hover:bg-hospital-surface";
                }
                return (
                  <button
                    key={item.dateStr}
                    type="button"
                    onClick={() => handlePickDate(item.dateStr)}
                    className={`h-8 rounded-lg text-xs tabular-nums transition-colors cursor-pointer ${cls}`}
                  >
                    {item.dayNum}
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 pt-2.5 border-t border-hospital-border flex items-center justify-between">
              <span className="text-[11px] text-hospital-textMuted">
                Today: {todayDisplayLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  onToday?.();
                  setIsDatePickerOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 hover:bg-brand-100 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                Jump to Today
              </button>
            </div>
          </div>
        )}
      </div>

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
