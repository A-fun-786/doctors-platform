"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  Clock,
  Plus,
  Trash2,
  Check,
  AlertCircle,
  Loader2,
  Calendar,
  Copy,
} from "lucide-react";
import { TIME_OPTIONS_30M } from "../calendar/constants";
import {
  WorkingHoursConfig,
  WorkingHoursShift,
  calculateShiftSlotCount,
  format12Hour,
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
    return config.shifts.map((s) => ({ ...s }));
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
      result[key] = existing.map((s) => ({ ...s }));
    } else {
      result[key] = fallback.map((s) => ({ ...s }));
    }
  }
  return result;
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

  const handleToggleShift = (shiftId: string) => {
    updateCurrentDayShifts((prev) =>
      prev.map((s) => (s.id === shiftId ? { ...s, enabled: !s.enabled } : s))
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

  const handleLabelChange = (shiftId: string, value: string) => {
    updateCurrentDayShifts((prev) =>
      prev.map((s) => (s.id === shiftId ? { ...s, label: value } : s))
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
      id: `shift_${Date.now()}`,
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
    setTimeout(() => setCopiedFeedback(false), 2000);
  };

  const { totalSlots, shiftSlotCounts, validationError } = useMemo(() => {
    let total = 0;
    const counts: Record<string, number> = {};
    let err: string | null = null;

    // Calculate slot counts for currently selected day
    if (!isSelectedDayClosed) {
      for (const shift of currentDayShifts) {
        if (shift.enabled) {
          const count = calculateShiftSlotCount(shift.start, shift.end);
          counts[shift.id] = count;
          total += count;
        } else {
          counts[shift.id] = 0;
        }
      }
    }

    // Validate all open days across the week
    for (const dayMeta of DAYS_MON_TO_SUN) {
      if (closedDays.includes(dayMeta.index)) continue;
      const shiftsForDay = daySchedules[String(dayMeta.index)] ?? [];
      for (const shift of shiftsForDay) {
        if (!shift.enabled) continue;
        const startM = timeToMinutes(shift.start);
        const endM = timeToMinutes(shift.end);
        if (endM <= startM) {
          err = `${dayMeta.full} (${shift.label || "Schedule"}): End time must be after start time`;
          break;
        }
      }
      if (err) break;

      const enabledShifts = shiftsForDay.filter((s) => s.enabled);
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

    // Keep top-level `shifts` populated from Monday (or first open day) for backward compatibility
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

  return (
    <form onSubmit={handleSave} className="space-y-5">
      {/* Validation Error Banner */}
      {(validationError || error) && (
        <div className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{validationError || error}</span>
        </div>
      )}

      {/* Day Selector Strip (Mon - Sun) */}
      <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-brand-600 shrink-0" />
            <div>
              <span className="text-xs font-bold text-slate-900">
                Select Day to Edit
              </span>
              <p className="text-[11px] text-slate-500 font-medium">
                Click any day below to customize its opening hours or mark it closed
              </p>
            </div>
          </div>
          <span className="text-[10px] font-bold text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded-md shrink-0">
            {closedDays.length === 0
              ? "Open All 7 Days"
              : `${7 - closedDays.length} Open · ${closedDays.length} Closed`}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-1">
          {DAYS_MON_TO_SUN.map((d) => {
            const isClosed = closedDays.includes(d.index);
            const isSelected = selectedDay === d.index;
            const shiftsForDay = (daySchedules[String(d.index)] ?? []).filter(
              (s) => s.enabled
            );
            const summaryText = isClosed
              ? "Closed"
              : shiftsForDay.length === 0
              ? "No shifts"
              : shiftsForDay.length === 1
              ? `${format12Hour(shiftsForDay[0].start)} – ${format12Hour(
                  shiftsForDay[0].end
                )}`
              : `${shiftsForDay.length} shifts`;

            return (
              <button
                key={d.index}
                type="button"
                onClick={() => setSelectedDay(d.index)}
                className={`py-2.5 px-2 rounded-xl text-xs border transition-all cursor-pointer text-center flex flex-col items-center justify-center gap-1 ${
                  isSelected
                    ? isClosed
                      ? "bg-rose-50 text-rose-800 border-rose-500 ring-2 ring-rose-500/20 shadow-xs"
                      : "bg-brand-50 text-brand-900 border-brand-600 ring-2 ring-brand-600/20 shadow-xs"
                    : isClosed
                    ? "bg-rose-50/70 text-rose-700 border-rose-200 hover:border-rose-300"
                    : "bg-white text-slate-700 border-slate-200 hover:border-brand-300 hover:bg-brand-50/30"
                }`}
              >
                <span className="text-xs font-bold">{d.label}</span>
                <span
                  className={`text-[10px] font-semibold leading-tight ${
                    isClosed ? "text-rose-600" : "text-slate-500"
                  }`}
                >
                  {summaryText}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Header + Open/Closed Toggle + Capacity */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-gradient-to-r from-brand-50/80 via-emerald-50/50 to-brand-50/80 border border-brand-100">
        <div className="flex items-center gap-2.5">
          <Clock className="w-4 h-4 text-brand-600 shrink-0" />
          <div>
            <span className="text-sm font-bold text-slate-900">
              {selectedDayMeta.full} Schedule
            </span>
            <p className="text-[11px] text-slate-500 font-medium">
              {isSelectedDayClosed
                ? "Clinic is marked closed on this day"
                : `${currentDayShifts.filter((s) => s.enabled).length} Active ${
                    currentDayShifts.filter((s) => s.enabled).length === 1
                      ? "Session"
                      : "Sessions"
                  } · ${totalSlots} slots (${Math.floor(
                    (totalSlots * 30) / 60
                  )}h ${(totalSlots * 30) % 60}m)`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!isSelectedDayClosed && (
            <button
              type="button"
              onClick={handleCopyToAllOpenDays}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition-all cursor-pointer"
              title="Copy this day's hours to all other open days"
            >
              {copiedFeedback ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Copied to Open Days</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>Copy to All Open Days</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => handleToggleClosedDay(selectedDay)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${
              isSelectedDayClosed
                ? "bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700"
                : "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
            }`}
          >
            {isSelectedDayClosed
              ? `Mark ${selectedDayMeta.label} Open`
              : `Mark ${selectedDayMeta.label} Closed`}
          </button>
        </div>
      </div>

      {/* Selected Day Shifts or Closed State */}
      {isSelectedDayClosed ? (
        <div className="p-8 rounded-2xl border border-dashed border-rose-200 bg-rose-50/50 text-center space-y-2">
          <p className="text-sm font-bold text-rose-800">
            Closed on {selectedDayMeta.full}
          </p>
          <p className="text-xs text-rose-600">
            Patients cannot book appointments on {selectedDayMeta.full}. Click{" "}
            <span className="font-semibold">&ldquo;Mark {selectedDayMeta.label} Open&rdquo;</span>{" "}
            above to configure hours for this day.
          </p>
        </div>
      ) : (
        <>
          <div className={`space-y-3 ${scrollContainerClassName}`}>
            {currentDayShifts.map((shift, index) => {
              const slots = shiftSlotCounts[shift.id] || 0;
              const canDelete = currentDayShifts.length > 1;
              const startM = timeToMinutes(shift.start);
              const endM = timeToMinutes(shift.end);
              const durationM = Math.max(0, endM - startM);
              const durH = Math.floor(durationM / 60);
              const durRemM = durationM % 60;

              return (
                <div
                  key={`${selectedDayKey}-${shift.id}-${index}`}
                  className={`p-3.5 rounded-2xl border transition-all duration-200 ${
                    shift.enabled
                      ? "bg-white border-slate-200 shadow-xs hover:border-brand-200"
                      : "bg-slate-50/70 border-slate-200/60 opacity-60"
                  }`}
                >
                  <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 mb-2.5 gap-2">
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div className="w-7 h-7 rounded-lg bg-brand-50 text-brand-600 flex items-center justify-center shrink-0 border border-brand-100 font-bold text-xs">
                        {index + 1}
                      </div>
                      <div className="min-w-0 flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={shift.label}
                          onChange={(e) =>
                            handleLabelChange(shift.id, e.target.value)
                          }
                          placeholder={`Schedule ${index + 1}`}
                          className="text-xs font-bold text-slate-900 bg-transparent border-b border-dashed border-slate-200 hover:border-slate-400 focus:border-brand-600 focus:outline-hidden w-full max-w-[200px] transition-all py-0.5"
                        />
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                            shift.enabled
                              ? "bg-brand-50 text-brand-700 border border-brand-100"
                              : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {shift.enabled
                            ? `${slots} slots (${durH}h${
                                durRemM ? ` ${durRemM}m` : ""
                              })`
                            : "Disabled"}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <label
                        className="relative inline-flex items-center cursor-pointer"
                        title={
                          shift.enabled ? "Disable schedule" : "Enable schedule"
                        }
                      >
                        <input
                          type="checkbox"
                          checked={shift.enabled}
                          onChange={() => handleToggleShift(shift.id)}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-slate-200 peer-focus:outline-hidden rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-brand-600"></div>
                      </label>

                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSchedule(shift.id)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-all cursor-pointer"
                          title="Remove schedule window"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {shift.enabled && (
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                          Start Time
                        </label>
                        <div className="relative">
                          <select
                            value={shift.start}
                            onChange={(e) =>
                              handleTimeChange(shift.id, "start", e.target.value)
                            }
                            className="w-full text-xs font-semibold pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all cursor-pointer"
                          >
                            {TIME_OPTIONS_30M.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1.5">
                          End Time
                        </label>
                        <div className="relative">
                          <select
                            value={shift.end}
                            onChange={(e) =>
                              handleTimeChange(shift.id, "end", e.target.value)
                            }
                            className="w-full text-xs font-semibold pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 transition-all cursor-pointer"
                          >
                            {TIME_OPTIONS_30M.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <Clock className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {currentDayShifts.length < 4 && (
            <button
              type="button"
              onClick={handleAddSchedule}
              className="w-full py-2.5 px-3 rounded-xl border border-dashed border-brand-300 bg-brand-50/40 hover:bg-brand-50 text-brand-700 text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs hover:shadow-xs"
            >
              <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>
                Add Another Schedule Window ({currentDayShifts.length}/4)
              </span>
            </button>
          )}
        </>
      )}

      {/* Form Actions */}
      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-3 border-t border-slate-100">
        <button
          type="button"
          onClick={onCancel}
          className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-all cursor-pointer text-center"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={!!validationError || isSaving}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-brand-600 text-xs font-bold text-white hover:bg-brand-700 shadow-sm transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer text-center"
        >
          {isSaving ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Check className="w-4 h-4 shrink-0" />
              <span>Save Working Hours</span>
            </>
          )}
        </button>
      </div>
    </form>
  );
}
