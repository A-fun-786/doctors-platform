"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  Plus,
  Trash2,
  Check,
  AlertCircle,
  Loader2,
  Copy,
} from "lucide-react";
import { TIME_OPTIONS_30M } from "../calendar/constants";
import {
  WorkingHoursConfig,
  WorkingHoursShift,
  calculateShiftSlotCount,
  saveDoctorWorkingHours,
  timeToMinutes,
} from "../calendar/calendarUtils";
import { updateDoctorWorkingHours } from "@/lib/api";
import { logger } from "@/lib/logger";

export const DAYS_OF_WEEK = [
  { index: 0, label: "Sun", full: "Sunday" },
  { index: 1, label: "Mon", full: "Monday" },
  { index: 2, label: "Tue", full: "Tuesday" },
  { index: 3, label: "Wed", full: "Wednesday" },
  { index: 4, label: "Thu", full: "Thursday" },
  { index: 5, label: "Fri", full: "Friday" },
  { index: 6, label: "Sat", full: "Saturday" },
];

export const DAYS_MON_TO_SUN = [1, 2, 3, 4, 5, 6, 0].map(
  (idx) => DAYS_OF_WEEK[idx]
);

export interface WorkingHoursFormProps {
  initialConfig: WorkingHoursConfig;
  initialDay?: number;
  onSave: (newConfig: WorkingHoursConfig) => void;
  onCancel: () => void;
  scrollContainerClassName?: string;
}

function getDefaultFallbackShifts(
  config: WorkingHoursConfig
): WorkingHoursShift[] {
  if (config.shifts && config.shifts.length > 0) {
    return config.shifts.map((s) => ({ ...s, enabled: s.enabled !== false }));
  }
  return [
    {
      id: "shift_1",
      label: "Morning Shift",
      start: "09:00",
      end: "18:00",
      enabled: true,
    },
  ];
}

function normalizeDaySchedules(
  config: WorkingHoursConfig
): Record<string, WorkingHoursShift[]> {
  const fallback = getDefaultFallbackShifts(config);
  const result: Record<string, WorkingHoursShift[]> = {};

  for (let d = 0; d < 7; d++) {
    const key = String(d);
    const existing = config.day_schedules?.[key];
    if (Array.isArray(existing) && existing.length > 0) {
      result[key] = existing.map((s) => ({ ...s, enabled: s.enabled !== false }));
    } else {
      result[key] = fallback.map((s) => ({ ...s }));
    }
  }
  return result;
}

function formatDuration(totalMins: number): string {
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${m < 10 ? "0" : ""}${m}m`;
}

/**
 * Shared working hours & weekly closed-days editor form with per-day customization.
 * Allows clinic owners to configure different working hours for each day of the week.
 */
export default function WorkingHoursForm({
  initialConfig,
  initialDay = 1,
  onSave,
  onCancel,
  scrollContainerClassName = "",
}: WorkingHoursFormProps) {
  const [daySchedules, setDaySchedules] = useState<
    Record<string, WorkingHoursShift[]>
  >(() => normalizeDaySchedules(initialConfig));
  const [closedDays, setClosedDays] = useState<number[]>(
    initialConfig.closed_days ?? []
  );
  const [selectedDay, setSelectedDay] = useState<number>(initialDay);
  const [copiedFeedback, setCopiedFeedback] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [mobileScrollDot, setMobileScrollDot] = useState<0 | 1>(0);
  const mobileTrackRef = useRef<HTMLDivElement | null>(null);
  const shiftCounterRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setDaySchedules(normalizeDaySchedules(initialConfig));
    setClosedDays(initialConfig.closed_days ?? []);
    setError(null);
  }, [initialConfig]);

  useEffect(() => {
    setSelectedDay(initialDay);
  }, [initialDay]);

  const selectedDayKey = String(selectedDay);
  const selectedDayMeta = DAYS_OF_WEEK[selectedDay] || DAYS_OF_WEEK[1];
  const isSelectedDayClosed = closedDays.includes(selectedDay);
  const currentDayShifts = useMemo(
    () => daySchedules[selectedDayKey] ?? [],
    [daySchedules, selectedDayKey]
  );

  const updateCurrentDayShifts = (
    updater: (prev: WorkingHoursShift[]) => WorkingHoursShift[]
  ) => {
    setDaySchedules((prev) => ({
      ...prev,
      [selectedDayKey]: updater(prev[selectedDayKey] ?? []),
    }));
  };

  const handleToggleClosedDay = (dayIndex: number) => {
    setClosedDays((prev) =>
      prev.includes(dayIndex)
        ? prev.filter((d) => d !== dayIndex)
        : [...prev, dayIndex].sort((a, b) => a - b)
    );
    setError(null);
  };

  const handleOpenAllDays = () => {
    setClosedDays([]);
    setError(null);
  };

  const handleToggleShift = (shiftId: string) => {
    updateCurrentDayShifts((prev) =>
      prev.map((s) =>
        s.id === shiftId ? { ...s, enabled: s.enabled === false } : s
      )
    );
    setError(null);
  };

  const handleLabelChange = (shiftId: string, value: string) => {
    updateCurrentDayShifts((prev) =>
      prev.map((s) => (s.id === shiftId ? { ...s, label: value } : s))
    );
  };

  const handleTimeChange = (
    shiftId: string,
    field: "start" | "end",
    value: string
  ) => {
    updateCurrentDayShifts((prev) =>
      prev.map((s) => (s.id === shiftId ? { ...s, [field]: value } : s))
    );
  };

  const handleAddSchedule = () => {
    if (currentDayShifts.length >= 4) {
      setError("Maximum 4 schedule sessions allowed per day.");
      return;
    }

    const lastShift = currentDayShifts[currentDayShifts.length - 1];
    let defStart = "14:00";
    let defEnd = "18:00";

    if (lastShift) {
      const lastEndM = timeToMinutes(lastShift.end);
      let nextStartM = 14 * 60;
      let nextEndM = 18 * 60;

      if (lastEndM < 20 * 60) {
        nextStartM = Math.min(lastEndM + 60, 20 * 60);
        nextEndM = Math.min(nextStartM + 4 * 60, 22 * 60);
      } else if (lastEndM < 21 * 60 + 30) {
        nextStartM = lastEndM + 30;
        nextEndM = Math.min(nextStartM + 2 * 60, 22 * 60);
      } else {
        const isOverlapping = (sM: number, eM: number) =>
          currentDayShifts.some(
            (s) => sM < timeToMinutes(s.end) && eM > timeToMinutes(s.start)
          );

        let found = false;
        for (let sM = 8 * 60; sM + 60 <= 22 * 60; sM += 30) {
          const eM = Math.min(sM + 2 * 60, 22 * 60);
          if (!isOverlapping(sM, eM)) {
            nextStartM = sM;
            nextEndM = eM;
            found = true;
            break;
          }
        }
        if (!found) {
          nextStartM = 8 * 60;
          nextEndM = 9 * 60;
        }
      }

      const sH = Math.floor(nextStartM / 60)
        .toString()
        .padStart(2, "0");
      const sM = (nextStartM % 60).toString().padStart(2, "0");
      const eH = Math.floor(nextEndM / 60)
        .toString()
        .padStart(2, "0");
      const eM = (nextEndM % 60).toString().padStart(2, "0");

      if (nextEndM > nextStartM) {
        defStart = `${sH}:${sM}`;
        defEnd = `${eH}:${eM}`;
      }
    }

    const newShift: WorkingHoursShift = {
      id: `shift_${Date.now()}_${++shiftCounterRef.current}`,
      label: `Schedule ${currentDayShifts.length + 1}`,
      start: defStart,
      end: defEnd,
      enabled: true,
    };

    updateCurrentDayShifts((prev) => [...prev, newShift]);
    setError(null);
  };

  const handleRemoveSchedule = (shiftId: string) => {
    if (currentDayShifts.length <= 1) {
      setError("At least one schedule session is required.");
      return;
    }
    updateCurrentDayShifts((prev) => prev.filter((s) => s.id !== shiftId));
    setError(null);
  };

  const handleCopyToAllOpenDays = () => {
    const sourceShifts = currentDayShifts.map((s) => ({ ...s }));
    setDaySchedules((prev) => {
      const next = { ...prev };
      for (let d = 0; d < 7; d++) {
        if (!closedDays.includes(d)) {
          next[String(d)] = sourceShifts.map((s) => ({ ...s }));
        }
      }
      return next;
    });
    setCopiedFeedback(true);
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = setTimeout(() => setCopiedFeedback(false), 2000);
  };

  const { totalSlots, totalMinutes, enabledCount, shiftSlotCounts, validationError } =
    useMemo(() => {
      let total = 0;
      let mins = 0;
      let activeSessions = 0;
      const counts: Record<string, number> = {};
      let err: string | null = null;

      if (!isSelectedDayClosed) {
        for (const shift of currentDayShifts) {
          if (shift.enabled !== false) {
            const count = calculateShiftSlotCount(shift.start, shift.end);
            const diff = Math.max(0, timeToMinutes(shift.end) - timeToMinutes(shift.start));
            counts[shift.id] = count;
            total += count;
            mins += diff;
            activeSessions += 1;
          } else {
            counts[shift.id] = 0;
          }
        }
      }

      for (const dayMeta of DAYS_MON_TO_SUN) {
        if (closedDays.includes(dayMeta.index)) continue;
        const shiftsForDay = daySchedules[String(dayMeta.index)] ?? [];
        for (const shift of shiftsForDay) {
          if (shift.enabled === false) continue;
          const startM = timeToMinutes(shift.start);
          const endM = timeToMinutes(shift.end);
          if (endM <= startM) {
            err = `${dayMeta.full} (${shift.label || "Schedule"}): End time must be after start time`;
            break;
          }
        }
        if (err) break;

        const enabledShifts = shiftsForDay.filter((s) => s.enabled !== false);
        if (enabledShifts.length > 1) {
          for (let i = 0; i < enabledShifts.length; i++) {
            for (let j = i + 1; j < enabledShifts.length; j++) {
              const s1 = enabledShifts[i];
              const s2 = enabledShifts[j];
              if (
                timeToMinutes(s1.start) < timeToMinutes(s2.end) &&
                timeToMinutes(s1.end) > timeToMinutes(s2.start)
              ) {
                err = `${dayMeta.full}: ${s1.label || "Schedule " + (i + 1)} and ${
                  s2.label || "Schedule " + (j + 1)
                } overlap in time`;
                break;
              }
            }
            if (err) break;
          }
        }
        if (err) break;
      }

      return {
        totalSlots: total,
        totalMinutes: mins,
        enabledCount: activeSessions,
        shiftSlotCounts: counts,
        validationError: err,
      };
    }, [currentDayShifts, daySchedules, closedDays, isSelectedDayClosed]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (validationError) {
      setError(validationError);
      return;
    }
    setIsSaving(true);
    setError(null);

    const firstOpenDay =
      DAYS_MON_TO_SUN.find((d) => !closedDays.includes(d.index))?.index ?? 1;
    const defaultShifts =
      daySchedules[String(firstOpenDay)] ??
      daySchedules["1"] ??
      getDefaultFallbackShifts(initialConfig);

    const newConfig: WorkingHoursConfig = {
      shifts: defaultShifts,
      closed_days: closedDays,
      day_schedules: daySchedules,
    };

    try {
      const updated = await updateDoctorWorkingHours(newConfig);
      const merged: WorkingHoursConfig = {
        ...updated,
        shifts: updated.shifts ?? defaultShifts,
        closed_days: updated.closed_days ?? closedDays,
        day_schedules: updated.day_schedules ?? daySchedules,
      };
      saveDoctorWorkingHours(merged);
      onSave(merged);
    } catch (err: unknown) {
      logger.error("Failed to persist working hours to server", err);
      setError(
        err instanceof Error ? err.message : "Failed to update working hours"
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleMobileTrackScroll = () => {
    const track = mobileTrackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    if (maxScroll <= 0) return;
    setMobileScrollDot(track.scrollLeft > maxScroll * 0.45 ? 1 : 0);
  };

  const scrollToMobileDot = (idx: 0 | 1) => {
    const track = mobileTrackRef.current;
    if (!track) return;
    const maxScroll = track.scrollWidth - track.clientWidth;
    track.scrollTo({ left: idx === 0 ? 0 : maxScroll, behavior: "smooth" });
    setMobileScrollDot(idx);
  };

  return (
    <form
      onSubmit={handleSave}
      className={`flex flex-col gap-4 ${scrollContainerClassName}`}
    >
      {/* Validation Error Banner */}
      {(validationError || error) && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{validationError || error}</span>
        </div>
      )}

      {/* Top Helper Row */}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-slate-600">30-min intervals per day.</p>
        <button
          type="button"
          onClick={handleOpenAllDays}
          disabled={closedDays.length === 0 || isSaving}
          className="px-2.5 py-1 rounded-md bg-brand-50 hover:bg-brand-100 text-brand-700 border border-brand-200 text-[11px] font-semibold shrink-0 transition-colors disabled:opacity-60 cursor-pointer"
        >
          {closedDays.length === 0 ? "All 7 Days Open" : "Open All 7 Days"}
        </button>
      </div>

      {/* Mobile Day Strip (Horizontal Snap Track + Scroll Dots) */}
      <div className="sm:hidden flex flex-col gap-1.5">
        <div
          ref={mobileTrackRef}
          onScroll={handleMobileTrackScroll}
          role="tablist"
          aria-label="Select day of week"
          className="flex gap-1.5 overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar pb-1"
        >
          {DAYS_MON_TO_SUN.map((d) => {
            const isClosed = closedDays.includes(d.index);
            const isSelected = selectedDay === d.index;
            const shiftCount = (daySchedules[String(d.index)] ?? []).filter(
              (s) => s.enabled
            ).length;

            return (
              <button
                key={d.index}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setSelectedDay(d.index)}
                className={`snap-start shrink-0 px-3 py-2 rounded-lg text-center transition-colors cursor-pointer ${
                  isClosed
                    ? isSelected
                      ? "border-2 border-rose-600 bg-rose-50"
                      : "border border-rose-300 bg-rose-50/40"
                    : isSelected
                    ? "border-2 border-brand-600 bg-brand-50"
                    : "border border-slate-200 bg-white"
                }`}
              >
                <span
                  className={`text-xs font-semibold block ${
                    isClosed
                      ? "text-rose-800"
                      : isSelected
                      ? "text-brand-800"
                      : "text-slate-900"
                  }`}
                >
                  {d.label}
                </span>
                <span
                  className={`text-[11px] font-medium block ${
                    isClosed ? "text-rose-600" : "text-slate-600"
                  }`}
                >
                  {isClosed
                    ? "Closed"
                    : `${shiftCount} ${shiftCount === 1 ? "shift" : "shifts"}`}
                </span>
              </button>
            );
          })}
        </div>
        <div
          role="group"
          aria-label="Day strip scroll indicators"
          className="flex items-center justify-center gap-1.5"
        >
          {[0, 1].map((idx) => (
            <button
              key={idx}
              type="button"
              aria-label={idx === 0 ? "Scroll to start of week" : "Scroll to end of week"}
              aria-current={mobileScrollDot === idx ? "true" : "false"}
              onClick={() => scrollToMobileDot(idx as 0 | 1)}
              className={`h-1.5 rounded-full transition-all cursor-pointer ${
                mobileScrollDot === idx
                  ? "w-5 bg-brand-600"
                  : "w-1.5 bg-slate-300"
              }`}
            />
          ))}
        </div>
      </div>

      {/* Tablet & Desktop 7-Column Day Grid */}
      <div
        role="tablist"
        aria-label="Select day of week"
        className="hidden sm:grid grid-cols-7 gap-1.5 md:gap-2"
      >
        {DAYS_MON_TO_SUN.map((d) => {
          const isClosed = closedDays.includes(d.index);
          const isSelected = selectedDay === d.index;
          const shiftCount = (daySchedules[String(d.index)] ?? []).filter(
            (s) => s.enabled
          ).length;

          return (
            <button
              key={d.index}
              type="button"
              role="tab"
              aria-selected={isSelected}
              onClick={() => setSelectedDay(d.index)}
              className={`p-2 md:p-2.5 rounded-lg text-center flex flex-col items-center gap-0.5 transition-colors cursor-pointer ${
                isClosed
                  ? isSelected
                    ? "border-2 border-rose-600 bg-rose-50"
                    : "border border-rose-300 bg-rose-50/40"
                  : isSelected
                  ? "border-2 border-brand-600 bg-brand-50"
                  : "border border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <span
                className={`text-xs font-semibold ${
                  isClosed
                    ? "text-rose-800"
                    : isSelected
                    ? "text-brand-800"
                    : "text-slate-900"
                }`}
              >
                {d.label}
              </span>
              <span
                className={`text-[11px] font-medium ${
                  isClosed ? "text-rose-600" : "text-slate-600"
                }`}
              >
                {isClosed
                  ? "Closed"
                  : `${shiftCount} ${shiftCount === 1 ? "shift" : "shifts"}`}
              </span>
            </button>
          );
        })}
      </div>

      {/* Selected Day Status Banner */}
      <div
        className={`p-3 sm:p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
          isSelectedDayClosed
            ? "bg-rose-50/70 border-rose-300"
            : "bg-brand-50 border-brand-200"
        }`}
      >
        <div>
          <span className="text-sm sm:text-base font-semibold text-slate-900 block">
            {selectedDayMeta.full} Schedule
          </span>
          <span
            className={`text-xs font-medium ${
              isSelectedDayClosed ? "text-rose-700" : "text-brand-800"
            }`}
          >
            {isSelectedDayClosed
              ? "Closed • No active sessions"
              : `${enabledCount} ${
                  enabledCount === 1 ? "Active Session" : "Active Sessions"
                } • ${totalSlots} slots (${formatDuration(totalMinutes)})`}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:flex items-center gap-2">
          <button
            type="button"
            disabled={isSelectedDayClosed || isSaving}
            onClick={handleCopyToAllOpenDays}
            className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 sm:px-3 rounded-md bg-white hover:bg-slate-50 border border-slate-200 text-[11px] font-semibold text-slate-800 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Copy className="w-3 h-3 shrink-0" />
            <span>{copiedFeedback ? "Copied!" : "Copy to Open Days"}</span>
          </button>

          <button
            type="button"
            disabled={isSaving}
            onClick={() => handleToggleClosedDay(selectedDay)}
            className={`py-1.5 px-2.5 sm:px-3 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
              isSelectedDayClosed
                ? "bg-brand-600 hover:bg-brand-700 text-white border-brand-700"
                : "bg-rose-50 hover:bg-rose-600 text-rose-800 hover:text-white border-rose-300"
            }`}
          >
            {isSelectedDayClosed
              ? `Open ${selectedDayMeta.label}`
              : `Mark ${selectedDayMeta.label} Closed`}
          </button>
        </div>
      </div>

      {/* Shifts Grid */}
      {!isSelectedDayClosed && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {currentDayShifts.map((shift, idx) => {
              const slots = shiftSlotCounts[shift.id] ?? 0;
              const isEnabled = shift.enabled !== false;
              return (
                <article
                  key={shift.id}
                  className={`p-3.5 rounded-xl border flex flex-col gap-2.5 transition-colors ${
                    isEnabled
                      ? "bg-slate-50 border-slate-200"
                      : "bg-slate-50/50 border-slate-200/70 opacity-75"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`Toggle ${shift.label || `Shift ${idx + 1}`}`}
                        disabled={isSaving}
                        onClick={() => handleToggleShift(shift.id)}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                          isEnabled ? "bg-brand-600" : "bg-slate-300"
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            isEnabled ? "translate-x-4" : "translate-x-1"
                          }`}
                        />
                      </button>
                      <input
                        type="text"
                        aria-label={`Shift ${idx + 1} label`}
                        value={shift.label}
                        disabled={isSaving}
                        placeholder={`Shift ${idx + 1}`}
                        onChange={(e) =>
                          handleLabelChange(shift.id, e.target.value)
                        }
                        className="min-w-0 flex-1 rounded-md border border-transparent hover:border-slate-200 focus:border-brand-600 bg-transparent focus:bg-white px-1.5 py-0.5 text-xs sm:text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 truncate"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          isEnabled
                            ? "bg-brand-100 text-brand-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {isEnabled
                          ? `${slots} ${slots === 1 ? "slot" : "slots"}`
                          : "Disabled"}
                      </span>
                      <button
                        type="button"
                        disabled={currentDayShifts.length <= 1 || isSaving}
                        onClick={() => handleRemoveSchedule(shift.id)}
                        aria-label={`Delete shift ${idx + 1}`}
                        className="w-7 h-7 rounded-md text-slate-500 hover:text-rose-600 hover:bg-rose-50 inline-flex items-center justify-center transition-colors disabled:opacity-40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      aria-label={`Shift ${idx + 1} start time`}
                      value={shift.start}
                      disabled={isSaving || !isEnabled}
                      onChange={(e) =>
                        handleTimeChange(shift.id, "start", e.target.value)
                      }
                      className="rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900 px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      {TIME_OPTIONS_30M.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label={`Shift ${idx + 1} end time`}
                      value={shift.end}
                      disabled={isSaving || !isEnabled}
                      onChange={(e) =>
                        handleTimeChange(shift.id, "end", e.target.value)
                      }
                      className="rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900 px-2.5 py-2 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-400"
                    >
                      {TIME_OPTIONS_30M.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </article>
              );
            })}
          </div>

          <button
            type="button"
            disabled={currentDayShifts.length >= 4 || isSaving}
            onClick={handleAddSchedule}
            className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <Plus className="w-4 h-4 text-slate-500" />
            <span>
              {currentDayShifts.length >= 4
                ? "Maximum Schedule Windows (4/4)"
                : `Add Another Schedule Window (${currentDayShifts.length}/4)`}
            </span>
          </button>
        </>
      )}

      {/* Footer Actions */}
      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          className="px-4 py-2 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 transition-colors cursor-pointer disabled:opacity-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSaving || Boolean(validationError)}
          className="flex-1 sm:flex-initial px-5 py-2 rounded-lg bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
        >
          {isSaving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4" />
              <span>Save Working Hours</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
