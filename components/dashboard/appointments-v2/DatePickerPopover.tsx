"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FULL_MONTHS, formatDateChipLabel, getTodayLocalStr, parseLocalDate } from "./utils";
import { useAnchoredPopover } from "./useAnchoredPopover";

interface DatePickerPopoverProps {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  onClose: () => void;
  value: string;
  onSelect: (dateStr: string) => void;
  minDate?: string;
  maxDate?: string;
  getClosedReason?: (dateStr: string) => string;
  getDisabledReason?: (dateStr: string) => string;
}

export default function DatePickerPopover({
  anchorEl,
  isOpen,
  onClose,
  value,
  onSelect,
  minDate,
  maxDate,
  getClosedReason,
  getDisabledReason,
}: DatePickerPopoverProps) {
  const todayStr = getTodayLocalStr();
  const safeValue = value || todayStr;
  const [viewYear, setViewYear] = useState(() => parseLocalDate(safeValue).getFullYear());
  const [viewMonth, setViewMonth] = useState(() => parseLocalDate(safeValue).getMonth());

  const containerRef = useRef<HTMLDivElement>(null);

  const coords = useAnchoredPopover({
    anchorEl,
    containerRef,
    isOpen,
    onClose,
    fixedWidth: 304,
    estimatedHeight: 340,
    centerOnMobile: true,
  });

  useEffect(() => {
    if (isOpen) {
      const d = parseLocalDate(safeValue);
      setViewYear(d.getFullYear());
      setViewMonth(d.getMonth());
    }
  }, [isOpen, safeValue]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: Array<{
      dateStr: string | null;
      dayNum?: number;
      disabledReason?: string;
      closedReason?: string;
    }> = [];

    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ dateStr: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const ds = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      let dis = "";
      if (minDate && ds < minDate) dis = "out";
      else if (maxDate && ds > maxDate) dis = "out";
      else if (getDisabledReason) dis = getDisabledReason(ds);

      const cl = getClosedReason ? getClosedReason(ds) : "";
      cells.push({ dateStr: ds, dayNum: d, disabledReason: dis, closedReason: cl });
    }
    return cells;
  }, [viewYear, viewMonth, minDate, maxDate, getDisabledReason, getClosedReason]);

  if (!isOpen || !coords || typeof document === "undefined") return null;

  const curMonthIdx = viewYear * 12 + viewMonth;
  const minMonthIdx = minDate
    ? parseLocalDate(minDate).getFullYear() * 12 + parseLocalDate(minDate).getMonth()
    : -Infinity;
  const maxMonthIdx = maxDate
    ? parseLocalDate(maxDate).getFullYear() * 12 + parseLocalDate(maxDate).getMonth()
    : Infinity;

  const canGoPrevMonth = curMonthIdx > minMonthIdx;
  const canGoNextMonth = curMonthIdx < maxMonthIdx;

  const prevMonth = () => {
    if (!canGoPrevMonth) return;
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (!canGoNextMonth) return;
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const isTodayDisabled =
    (minDate && todayStr < minDate) ||
    (maxDate && todayStr > maxDate) ||
    (getDisabledReason ? !!getDisabledReason(todayStr) : false);

  return createPortal(
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Choose date"
      style={{
        left: coords.left,
        width: coords.width,
        top: coords.top,
        bottom: coords.bottom,
      }}
      className="appt-v2-pop cal"
    >
      <div className="cm">
        <button
          type="button"
          onClick={prevMonth}
          disabled={!canGoPrevMonth}
          aria-label="Previous month"
        >
          {"\u2039"}
        </button>
        <b>
          {FULL_MONTHS[viewMonth]} {viewYear}
        </b>
        <button
          type="button"
          onClick={nextMonth}
          disabled={!canGoNextMonth}
          aria-label="Next month"
        >
          {"\u203a"}
        </button>
      </div>

      <div className="wk">
        {["S", "M", "T", "W", "T", "F", "S"].map((w, i) => (
          <span key={i}>{w}</span>
        ))}
      </div>

      <div className="dg">
        {calendarCells.map((cell, idx) => {
          if (!cell.dateStr) {
            return <span key={`empty-${idx}`} />;
          }
          const ds = cell.dateStr;
          const isSelected = ds === safeValue;
          const isToday = ds === todayStr;
          const isDisabled = !!cell.disabledReason;
          const isClosed = !!cell.closedReason;

          return (
            <button
              key={ds}
              type="button"
              disabled={isDisabled}
              title={
                cell.disabledReason && cell.disabledReason !== "out"
                  ? cell.disabledReason
                  : cell.closedReason || undefined
              }
              aria-label={`${formatDateChipLabel(ds, todayStr)}${
                cell.disabledReason && cell.disabledReason !== "out"
                  ? ` (${cell.disabledReason})`
                  : cell.closedReason
                  ? ` (${cell.closedReason})`
                  : ""
              }`}
              aria-current={isSelected ? "date" : undefined}
              onClick={() => {
                onSelect(ds);
                onClose();
              }}
              className={`${isSelected ? "sel " : ""}${isToday ? "td " : ""}${
                isClosed ? "cl" : ""
              }`.trim()}
            >
              {cell.dayNum}
            </button>
          );
        })}
      </div>

      <div className="cf">
        <button
          type="button"
          disabled={isTodayDisabled}
          onClick={() => {
            onSelect(todayStr);
            onClose();
          }}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => {
            onClose();
            anchorEl?.focus();
          }}
        >
          Close
        </button>
      </div>
    </div>,
    document.body
  );
}
