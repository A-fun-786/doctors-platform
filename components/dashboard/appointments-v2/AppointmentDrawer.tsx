"use client";

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { DoctorWorkingHoursResponse } from "@/lib/api";
import { useBackOverlay } from "@/hooks/useBackOverlay";
import AppointmentDetailsView from "./AppointmentDetailsView";
import AppointmentBookingForm from "./AppointmentBookingForm";
import { DrawerSelection, MatrixColumn } from "./types";

interface AppointmentDrawerProps {
  selection: DrawerSelection | null;
  onClose: () => void;
  columns: MatrixColumn[];
  workingHours: DoctorWorkingHoursResponse | null;
  todayStr: string;
  minDate: string;
  maxDate: string;
  getClosedReason: (dateStr: string) => string;
  canComplete: boolean;
  canCancel: boolean;
  stageOverrides: Record<string, "Waiting" | "Consult">;
  onSetStageOverride: (appointmentId: string, stage: "Waiting" | "Consult") => void;
  onClearStageOverride: (appointmentId: string) => void;
  onSuccess: (message: string, targetDate?: string) => void;
}

export default function AppointmentDrawer({
  selection,
  onClose,
  columns,
  workingHours,
  todayStr,
  minDate,
  maxDate,
  getClosedReason,
  canComplete,
  canCancel,
  stageOverrides,
  onSetStageOverride,
  onClearStageOverride,
  onSuccess,
}: AppointmentDrawerProps) {
  useBackOverlay(!!selection, onClose);
  const [hasNestedPopoverOpen, setHasNestedPopoverOpen] = useState(false);

  useEffect(() => {
    if (!selection) {
      setHasNestedPopoverOpen(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasNestedPopoverOpen) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection, hasNestedPopoverOpen, onClose]);

  if (!selection || typeof document === "undefined") return null;

  const selectionKey = `${selection.mode}:${selection.date}:${selection.staffId}:${selection.startTime}:${
    selection.event?.appointment_id || selection.event?.id || ""
  }`;

  const doctorName =
    columns.find((c) => c.id === selection.staffId)?.name ||
    selection.event?.staff_name ||
    selection.event?.doctor_name ||
    "Doctor";

  return createPortal(
    <>
      <div
        role="presentation"
        aria-label="Close"
        onClick={onClose}
        className="appt-v2-pbg"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 48,
          backgroundColor: "rgba(0, 0, 0, 0.3)",
        }}
      />

      <div id="pane" role="dialog" aria-label="Booking" className="appt-v2-pane">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="xc"
        >
          {"\u00d7"}
        </button>

        {selection.mode === "view" && selection.event ? (
          <AppointmentDetailsView
            key={selectionKey}
            event={selection.event}
            doctorName={doctorName}
            startTime={selection.startTime}
            canComplete={canComplete}
            canCancel={canCancel}
            stageOverrides={stageOverrides}
            onSetStageOverride={onSetStageOverride}
            onClearStageOverride={onClearStageOverride}
            onClose={onClose}
            onSuccess={onSuccess}
          />
        ) : (
          <AppointmentBookingForm
            key={selectionKey}
            initialStaffId={selection.staffId}
            initialDate={selection.date}
            initialStartTime={selection.startTime}
            initialEndTime={selection.endTime}
            columns={columns}
            workingHours={workingHours}
            todayStr={todayStr}
            minDate={minDate}
            maxDate={maxDate}
            getClosedReason={getClosedReason}
            onPopoverOpenChange={setHasNestedPopoverOpen}
            onClose={onClose}
            onSuccess={onSuccess}
          />
        )}
      </div>
    </>,
    document.body
  );
}
