"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  DoctorWorkingHoursResponse,
  getDoctorWorkingHours,
  Practitioner,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import AppointmentDrawer from "../appointments-v2/AppointmentDrawer";
import { DrawerSelection, MatrixColumn } from "../appointments-v2/types";
import {
  addDaysLocal,
  buildDailySlotRows,
  findNextOpenDate,
  getClosedDayReason,
  isSlotElapsed,
} from "../appointments-v2/utils";

interface OverviewBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate: string;
  practitioners: Practitioner[];
  onSuccess: () => void;
}

export default function OverviewBookModal({
  isOpen,
  onClose,
  defaultDate,
  practitioners,
  onSuccess,
}: OverviewBookModalProps) {
  const [workingHours, setWorkingHours] =
    useState<DoctorWorkingHoursResponse | null>(null);

  useEffect(() => {
    if (!isOpen || workingHours) return;
    let active = true;
    getDoctorWorkingHours()
      .then((wh) => {
        if (active) setWorkingHours(wh);
      })
      .catch((err: unknown) => {
        logger.warn("OverviewBookModal", "Failed to load working hours", {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      active = false;
    };
  }, [isOpen, workingHours]);

  const columns: MatrixColumn[] = useMemo(
    () =>
      practitioners.map((p) => ({
        id: p.id,
        name: p.name,
        shortName: p.name,
        speciality: p.speciality || p.role,
      })),
    [practitioners]
  );

  const maxDate = useMemo(() => addDaysLocal(defaultDate, 365), [defaultDate]);

  const selection: DrawerSelection | null = useMemo(() => {
    if (!isOpen) return null;
    const now = new Date();
    const todayRows = buildDailySlotRows(defaultDate, workingHours, []);
    const hasRemainingToday =
      !getClosedDayReason(defaultDate, workingHours, []) &&
      todayRows.some((r) => !r.isBreak && !isSlotElapsed(defaultDate, r.end, now));
    const initialDate = !hasRemainingToday
      ? findNextOpenDate(addDaysLocal(defaultDate, 1), maxDate, workingHours)
      : defaultDate;
    return {
      mode: "create",
      staffId: practitioners[0]?.id || "",
      date: initialDate,
      startTime: "",
      endTime: "",
    };
  }, [isOpen, practitioners, defaultDate, maxDate, workingHours]);

  return (
    <AppointmentDrawer
      selection={selection}
      onClose={onClose}
      columns={columns}
      workingHours={workingHours}
      todayStr={defaultDate}
      minDate={defaultDate}
      maxDate={maxDate}
      getClosedReason={(d) => getClosedDayReason(d, workingHours, [])}
      canComplete={false}
      canCancel={false}
      stageOverrides={{}}
      onSetStageOverride={() => {}}
      onClearStageOverride={() => {}}
      onSuccess={() => onSuccess()}
    />
  );
}
