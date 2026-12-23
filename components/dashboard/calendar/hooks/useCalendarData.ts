"use client";

import { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { CalendarEvent, getDoctorCalendar } from "@/lib/api";
import { logger } from "@/lib/logger";
import { CalendarViewMode, WeekDayItem, MiniCalDayItem } from "../types";
import {
  generateWeekDays,
  computeWeekRangeTitle,
  generateMiniCalDays,
  formatDateToYYYYMMDD,
  parseYYYYMMDD,
} from "../calendarUtils";

export function useCalendarData() {
  // Initialize to current real calendar date
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    return formatDateToYYYYMMDD(new Date());
  });
  const [viewMode, setViewMode] = useState<CalendarViewMode>("agenda");
  const [loading, setLoading] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [apiCalendarData, setApiCalendarData] = useState<Record<string, CalendarEvent[]>>({});
  const [loadedRange, setLoadedRange] = useState<{
    start: string;
    end: string;
    practitionerFilter: string | null;
  } | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [practitionerFilter, setPractitionerFilter] = useState<string | null>(null);

  const fetchSeqRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Mini Calendar Month Navigation initialized to current month
  const [miniCalMonth, setMiniCalMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Jump immediately to today's real date, centering week and mini-calendar
  const handleGoToToday = useCallback(() => {
    const now = new Date();
    const today = formatDateToYYYYMMDD(now);
    setSelectedDate(today);
    setMiniCalMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    logger.action("Calendar", "Navigated to today", { today });
  }, []);

  // Compute 7 days of the selected week (Monday to Sunday)
  const currentWeekDays: WeekDayItem[] = useMemo(() => {
    return generateWeekDays(selectedDate);
  }, [selectedDate]);

  // Compute week range title e.g. "Oct 19 – 25, 2026"
  const weekRangeTitle = useMemo(() => {
    return computeWeekRangeTitle(currentWeekDays);
  }, [currentWeekDays]);

  // Get events for a specific date from live API data.
  // Empty days cleanly return [] so fake demo patients never leak into the calendar.
  const getEventsForDate = useCallback(
    (dateStr: string): CalendarEvent[] => {
      const liveEvents = apiCalendarData[dateStr];
      if (liveEvents && liveEvents.length > 0) {
        return liveEvents;
      }
      return [];
    },
    [apiCalendarData]
  );

  // Mini calendar days generator with event indicator dots
  const miniCalDays: MiniCalDayItem[] = useMemo(() => {
    return generateMiniCalDays(miniCalMonth, selectedDate, getEventsForDate);
  }, [miniCalMonth, selectedDate, getEventsForDate]);

  // Fetch live operational calendar from backend API with sequence guard against stale responses
  const fetchCalendar = useCallback(async (startIso: string, endIso: string) => {
    const seq = ++fetchSeqRef.current;
    try {
      setLoading(true);
      setCalendarError(null);
      const res = await getDoctorCalendar(startIso, endIso, practitionerFilter);
      if (seq !== fetchSeqRef.current) return;
      const map: Record<string, CalendarEvent[]> = {};
      let totalEvents = 0;
      res.dates?.forEach((d) => {
        if (d.date && d.events) {
          map[d.date] = d.events;
          totalEvents += d.events.length;
        }
      });
      setApiCalendarData(map);
      setLoadedRange({ start: startIso, end: endIso, practitionerFilter });
      logger.info("Calendar", `Loaded operational calendar for ${startIso} to ${endIso}`, {
        datesCount: res.dates?.length || 0,
        totalEvents,
        practitionerFilter,
      });
    } catch (err: unknown) {
      if (seq !== fetchSeqRef.current) return;
      const msg = err instanceof Error ? err.message : "Unable to load schedule";
      setCalendarError(msg);
      setLoadedRange(null);
      logger.warn("Calendar", "Backend calendar fetch notice, defaulting to empty calendar view", {
        error: msg,
      });
      showToast("Unable to load calendar events. Please try again.");
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [practitionerFilter, showToast]);

  const activeDateRange = useMemo(() => {
    if (viewMode === "month") {
      const monthStart = new Date(miniCalMonth.getFullYear(), miniCalMonth.getMonth(), 1);
      const monthEnd = new Date(miniCalMonth.getFullYear(), miniCalMonth.getMonth() + 1, 0);
      return {
        start: formatDateToYYYYMMDD(monthStart),
        end: formatDateToYYYYMMDD(monthEnd),
      };
    }
    if (currentWeekDays.length > 0) {
      return {
        start: currentWeekDays[0].dateStr,
        end: currentWeekDays[currentWeekDays.length - 1].dateStr,
      };
    }
    return null;
  }, [viewMode, miniCalMonth, currentWeekDays]);

  const activeStart = activeDateRange?.start;
  const activeEnd = activeDateRange?.end;

  const hasLoadedDate = useCallback(
    (dateStr: string): boolean => {
      if (!dateStr) return false;
      if (
        loadedRange &&
        loadedRange.practitionerFilter === practitionerFilter &&
        dateStr >= loadedRange.start &&
        dateStr <= loadedRange.end
      ) {
        return true;
      }
      return Object.prototype.hasOwnProperty.call(apiCalendarData, dateStr);
    },
    [loadedRange, practitionerFilter, apiCalendarData]
  );

  const ensureDateEventsLoaded = useCallback(
    async (dateStr: string): Promise<CalendarEvent[]> => {
      if (!dateStr) return [];
      if (hasLoadedDate(dateStr)) {
        return apiCalendarData[dateStr] || [];
      }
      const seq = fetchSeqRef.current;
      try {
        const res = await getDoctorCalendar(dateStr, dateStr, practitionerFilter);
        const dayEntry = res.dates?.find((d) => d.date === dateStr);
        const dayEvents = dayEntry?.events ?? [];
        if (seq === fetchSeqRef.current) {
          setApiCalendarData((prev) => ({
            ...prev,
            [dateStr]: dayEvents,
          }));
        }
        return dayEvents;
      } catch (err: unknown) {
        logger.warn("Calendar", `Failed to load events for out-of-range date ${dateStr}`, {
          error: err instanceof Error ? err.message : String(err),
        });
        return [];
      }
    },
    [hasLoadedDate, apiCalendarData, practitionerFilter]
  );

  useEffect(() => {
    if (activeStart && activeEnd) {
      fetchCalendar(activeStart, activeEnd);
    }
  }, [activeStart, activeEnd, fetchCalendar]);

  // Navigate week
  const handlePrevWeek = useCallback(() => {
    const cur = parseYYYYMMDD(selectedDate);
    cur.setDate(cur.getDate() - 7);
    const newDate = formatDateToYYYYMMDD(cur);
    logger.action("Calendar", "Navigated to previous week", {
      from: selectedDate,
      to: newDate,
    });
    setSelectedDate(newDate);
    // Keep mini calendar aligned to visible month
    setMiniCalMonth((prev) => {
      if (prev.getFullYear() !== cur.getFullYear() || prev.getMonth() !== cur.getMonth()) {
        return new Date(cur.getFullYear(), cur.getMonth(), 1);
      }
      return prev;
    });
  }, [selectedDate]);

  const handleNextWeek = useCallback(() => {
    const cur = parseYYYYMMDD(selectedDate);
    cur.setDate(cur.getDate() + 7);
    const newDate = formatDateToYYYYMMDD(cur);
    logger.action("Calendar", "Navigated to next week", {
      from: selectedDate,
      to: newDate,
    });
    setSelectedDate(newDate);
    // Keep mini calendar aligned to visible month
    setMiniCalMonth((prev) => {
      if (prev.getFullYear() !== cur.getFullYear() || prev.getMonth() !== cur.getMonth()) {
        return new Date(cur.getFullYear(), cur.getMonth(), 1);
      }
      return prev;
    });
  }, [selectedDate]);

  // Selecting a date also updates mini calendar month if needed
  const handleSelectDate = useCallback((dateStr: string) => {
    setSelectedDate(dateStr);
    const d = parseYYYYMMDD(dateStr);
    setMiniCalMonth((prev) => {
      if (prev.getFullYear() !== d.getFullYear() || prev.getMonth() !== d.getMonth()) {
        return new Date(d.getFullYear(), d.getMonth(), 1);
      }
      return prev;
    });
  }, []);

  const refreshCurrentWeek = useCallback(() => {
    if (activeDateRange) {
      fetchCalendar(activeDateRange.start, activeDateRange.end);
    }
  }, [activeDateRange, fetchCalendar]);

  return {
    selectedDate,
    setSelectedDate: handleSelectDate,
    viewMode,
    setViewMode,
    loading,
    calendarError,
    toastMessage,
    showToast,
    miniCalMonth,
    setMiniCalMonth,
    currentWeekDays,
    weekRangeTitle,
    miniCalDays,
    handlePrevWeek,
    handleNextWeek,
    handleGoToToday,
    getEventsForDate,
    hasLoadedDate,
    ensureDateEventsLoaded,
    refreshCurrentWeek,
    practitionerFilter,
    setPractitionerFilter,
  };
}
