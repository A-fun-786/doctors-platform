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
import { addDaysLocal, getClosedDayReason } from "../appointments-v2/utils";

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

  const selection: DrawerSelection | null = useMemo(() => {
    if (!isOpen) return null;
    return {
      mode: "create",
      staffId: practitioners[0]?.id || "",
      date: defaultDate,
      startTime: "",
      endTime: "",
    };
  }, [isOpen, practitioners, defaultDate]);

  const maxDate = useMemo(() => addDaysLocal(defaultDate, 365), [defaultDate]);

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
