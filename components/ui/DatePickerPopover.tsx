"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useBackOverlay } from "@/hooks/useBackOverlay";

const DAY_LABELS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"] as const;

interface PickerDayItem {
  dateStr: string;
  dayNum: number;
  ariaLabel: string;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
}

/** Format a local Date into a YYYY-MM-DD calendar string without UTC drift. */
export function formatDateToYYYYMMDD(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** Strictly parse a YYYY-MM-DD string, returning Invalid Date for malformed or rollover dates (e.g. Feb 30). */
export function parseYYYYMMDD(dateStr: string): Date {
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

export interface DatePickerPopoverProps {
  /** Selected local calendar date in YYYY-MM-DD format. */
  selectedDate?: string;
  /** Called with YYYY-MM-DD when a user picks a date from the calendar grid or jumps to today. */
  onSelectDate?: (dateStr: string) => void;
  /** Optional custom handler for the "Jump to Today" footer button. Defaults to selecting today. */
  onToday?: () => void;
  /** Fallback button text when selectedDate is empty. */
  fallbackLabel?: string;
  /** Accessible aria-label for the date-picker trigger button. */
  buttonAriaLabel?: string;
  /** Accessible aria-label for the calendar dialog popover. */
  dialogAriaLabel?: string;
  /** Height utility classes for matching the surrounding toolbar height (default: "h-11 lg:h-10"). */
  heightClassName?: string;
  /** Optional callback fired when popover open state toggles. */
  onOpenChange?: (open: boolean) => void;
  /** Optional extra classes on the outer container. */
  className?: string;
}

/**
 * Shared compact date-picker pill & month calendar popover used across dashboard toolbars
 * (Appointments & Manage Staff). Features a soft brand icon chip, compact "MMM d" label,
 * Monday-first calendar matrix, Jump to Today footer, Escape/outside-click & mobile back dismissal.
 */
export function DatePickerPopover({
  selectedDate = "",
  onSelectDate,
  onToday,
  fallbackLabel = "",
  buttonAriaLabel = "Choose date",
  dialogAriaLabel = "Choose date",
  heightClassName = "h-11 lg:h-10",
  onOpenChange,
  className = "",
}: DatePickerPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const todayStr = formatDateToYYYYMMDD(new Date());

  const resolveAnchorMonth = (dateStr: string): Date => {
    if (dateStr) {
      const parsed = parseYYYYMMDD(dateStr);
      if (!Number.isNaN(parsed.getTime())) {
        return new Date(parsed.getFullYear(), parsed.getMonth(), 1);
      }
    }
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  };

  const [pickerMonth, setPickerMonth] = useState<Date>(() =>
    resolveAnchorMonth(selectedDate)
  );

  const setOpenState = (next: boolean) => {
    if (next) {
      setPickerMonth(resolveAnchorMonth(selectedDate));
    }
    setIsOpen(next);
    onOpenChange?.(next);
  };

  useBackOverlay(isOpen, () => setOpenState(false));

  useEffect(() => {
    if (!selectedDate) return;
    const parsed = parseYYYYMMDD(selectedDate);
    if (!Number.isNaN(parsed.getTime())) {
      setPickerMonth(new Date(parsed.getFullYear(), parsed.getMonth(), 1));
    }
  }, [selectedDate]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpenState(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenState(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const pickerDays = useMemo(() => {
    const year = pickerMonth.getFullYear();
    const month = pickerMonth.getMonth();

    const firstDayOfMonth = new Date(year, month, 1);
    let startDayOfWeek = firstDayOfMonth.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const daysInCurrentMonth = new Date(year, month + 1, 0).getDate();
    const daysInPrevMonth = new Date(year, month, 0).getDate();

    const days: PickerDayItem[] = [];

    const formatAriaDate = (dt: Date) =>
      dt.toLocaleDateString("en-US", {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      });

    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      const prevDate = new Date(year, month - 1, d);
      const dateStr = formatDateToYYYYMMDD(prevDate);
      days.push({
        dateStr,
        dayNum: d,
        ariaLabel: formatAriaDate(prevDate),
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
        ariaLabel: formatAriaDate(curDate),
        isCurrentMonth: true,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDate,
      });
    }

    const targetCells = days.length > 35 ? 42 : 35;
    const remaining = targetCells - days.length;
    for (let d = 1; d <= remaining; d++) {
      const nextDate = new Date(year, month + 1, d);
      const dateStr = formatDateToYYYYMMDD(nextDate);
      days.push({
        dateStr,
        dayNum: d,
        ariaLabel: formatAriaDate(nextDate),
        isCurrentMonth: false,
        isToday: dateStr === todayStr,
        isSelected: dateStr === selectedDate,
      });
    }

    return days;
  }, [pickerMonth, selectedDate, todayStr]);

  const compactDateLabel = useMemo(() => {
    const active = selectedDate || todayStr;
    if (!active) return fallbackLabel;
    const d = parseYYYYMMDD(active);
    if (Number.isNaN(d.getTime())) return active;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }, [selectedDate, todayStr, fallbackLabel]);

  const todayDisplayLabel = useMemo(() => {
    const d = parseYYYYMMDD(todayStr);
    if (Number.isNaN(d.getTime())) return todayStr;
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }, [todayStr]);

  const handlePickDate = (dateStr: string) => {
    onSelectDate?.(dateStr);
    setOpenState(false);
  };

  const handleJumpToday = () => {
    if (onToday) {
      onToday();
    } else {
      onSelectDate?.(todayStr);
    }
    const todayDate = parseYYYYMMDD(todayStr);
    if (!Number.isNaN(todayDate.getTime())) {
      setPickerMonth(new Date(todayDate.getFullYear(), todayDate.getMonth(), 1));
    }
    setOpenState(false);
  };

  const handlePrevMonth = () => {
    setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setPickerMonth((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  return (
    <div ref={containerRef} className={`relative shrink-0 ${className}`}>
      <button
        type="button"
        onClick={() => setOpenState(!isOpen)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={buttonAriaLabel}
        className={`${heightClassName} px-2.5 sm:px-3 rounded-xl bg-hospital-card border border-hospital-border shadow-xs inline-flex items-center gap-1.5 hover:bg-hospital-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 cursor-pointer`}
      >
        <span className="w-6 h-6 rounded-md bg-brand-50 text-brand-700 inline-flex items-center justify-center shrink-0">
          <CalendarIcon className="w-3.5 h-3.5" aria-hidden="true" />
        </span>
        <span className="text-xs font-semibold text-hospital-textMain tabular-nums whitespace-nowrap">
          {compactDateLabel}
        </span>
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label={dialogAriaLabel}
          className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-2rem)] rounded-xl bg-hospital-card border border-hospital-border shadow-xl p-3.5 z-50 animate-in fade-in-50 zoom-in-95 duration-100 select-none"
        >
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="text-xs font-bold text-hospital-textMain">
              {pickerMonth.toLocaleDateString("en-US", {
                month: "long",
                year: "numeric",
              })}
            </span>
            <button
              type="button"
              onClick={handleNextMonth}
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
                cls = "text-hospital-textSubtle/60 hover:bg-hospital-surface";
              }
              return (
                <button
                  key={item.dateStr}
                  type="button"
                  onClick={() => handlePickDate(item.dateStr)}
                  aria-label={item.ariaLabel}
                  aria-pressed={item.isSelected}
                  aria-current={item.isToday ? "date" : undefined}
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
              onClick={handleJumpToday}
              className="px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 hover:bg-brand-100 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              Jump to Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default DatePickerPopover;
