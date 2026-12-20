"use client";

import React, { useEffect, useRef, useState } from "react";
import { Calendar, ChevronLeft, ChevronRight } from "lucide-react";

interface StaffCalendarPopoverProps {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;

/** Compact date-picker pill and popover matching the Stitch Manage Staff toolbar. */
export default function StaffCalendarPopover({
  selectedDate,
  onSelectDate,
}: StaffCalendarPopoverProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [viewYear, setViewYear] = useState(selectedDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(selectedDate.getMonth());
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setViewYear(selectedDate.getFullYear());
    setViewMonth(selectedDate.getMonth());
  }, [selectedDate]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const now = new Date();
  const todayYear = now.getFullYear();
  const todayMonth = now.getMonth();
  const todayDay = now.getDate();

  const firstDayOffset = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  const monthTitle = new Date(viewYear, viewMonth, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  const shortLabel = selectedDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
  const fullLabel = selectedDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const handleToday = () => {
    const today = new Date(todayYear, todayMonth, todayDay);
    onSelectDate(today);
    setViewYear(todayYear);
    setViewMonth(todayMonth);
    setIsOpen(false);
  };

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-label={`Schedule date ${fullLabel}`}
        className="h-11 inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 rounded-xl bg-hospital-card hover:bg-hospital-surface border border-hospital-border text-hospital-textMain shadow-2xs transition-colors cursor-pointer"
      >
        <Calendar className="w-4 h-4 text-brand-700 shrink-0" aria-hidden="true" />
        <span className="text-xs font-semibold tabular-nums sm:hidden">
          {shortLabel}
        </span>
        <span className="hidden sm:inline text-xs font-semibold tabular-nums">
          {fullLabel}
        </span>
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Select schedule date"
          className="absolute right-0 mt-1.5 w-72 rounded-2xl bg-hospital-card border border-hospital-border shadow-xl p-3.5 z-40"
        >
          <div className="flex items-center justify-between gap-1 mb-2.5">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textMuted hover:bg-hospital-surface cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" aria-hidden="true" />
            </button>
            <span className="text-xs font-bold text-hospital-textMain">
              {monthTitle}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleToday}
                className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-brand-50 text-brand-700 hover:bg-brand-100 cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textMuted hover:bg-hospital-surface cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-hospital-textSubtle mb-1">
            {WEEKDAYS.map((day) => (
              <span key={day}>{day}</span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-xs">
            {Array.from({ length: firstDayOffset }).map((_, idx) => (
              <span key={`empty-${idx}`} />
            ))}
            {Array.from({ length: daysInMonth }, (_, idx) => {
              const day = idx + 1;
              const isToday =
                viewYear === todayYear &&
                viewMonth === todayMonth &&
                day === todayDay;
              const isSelected =
                viewYear === selectedDate.getFullYear() &&
                viewMonth === selectedDate.getMonth() &&
                day === selectedDate.getDate();

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => {
                    onSelectDate(new Date(viewYear, viewMonth, day));
                    setIsOpen(false);
                  }}
                  className={`w-8 h-8 rounded-full inline-flex items-center justify-center tabular-nums transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-brand-700 text-white font-semibold"
                      : isToday
                        ? "ring-1 ring-brand-500 text-brand-700 font-semibold hover:bg-brand-50"
                        : "text-hospital-textMain hover:bg-hospital-surface"
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
