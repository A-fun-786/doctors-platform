"use client";

import React, { useState } from "react";
import { CalendarEvent, cancelAppointment, completeAppointment } from "@/lib/api";
import { formatFull12Hour, resolveQueueStage, stripStageTag } from "./utils";

interface AppointmentDetailsViewProps {
  event: CalendarEvent;
  doctorName: string;
  startTime: string;
  canComplete: boolean;
  canCancel: boolean;
  stageOverrides: Record<string, "Waiting" | "Consult">;
  onSetStageOverride: (appointmentId: string, stage: "Waiting" | "Consult") => void;
  onClearStageOverride: (appointmentId: string) => void;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export default function AppointmentDetailsView({
  event,
  doctorName,
  startTime,
  canComplete,
  canCancel,
  stageOverrides,
  onSetStageOverride,
  onClearStageOverride,
  onClose,
  onSuccess,
}: AppointmentDetailsViewProps) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const currentStage = resolveQueueStage(event, stageOverrides);
  const displayNotes = stripStageTag(event.notes);

  const handleMarkCompleted = async () => {
    const apptId = event.appointment_id;
    if (!apptId || actionLoading) return;
    setActionLoading(true);
    setErrorMsg("");
    try {
      await completeAppointment(apptId);
      onClearStageOverride(apptId);
      onSuccess("Appointment marked as completed");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to complete appointment");
    } finally {
      setActionLoading(false);
    }
  };

  const handleCancelAppointment = async () => {
    const apptId = event.appointment_id;
    if (!apptId || actionLoading) return;
    if (!confirmCancel) {
      setConfirmCancel(true);
      return;
    }
    setActionLoading(true);
    setErrorMsg("");
    try {
      await cancelAppointment(apptId);
      onClearStageOverride(apptId);
      onSuccess("Appointment cancelled");
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to cancel appointment");
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <>
      <h2>{event.patient_name || "Patient"}</h2>
      <div>
        {doctorName} {"\u00b7"} {formatFull12Hour(startTime)} {"\u00b7"}{" "}
        {currentStage === "Consult" ? "In consult" : currentStage}
      </div>

      {event.patient_contact && <div>Contact: {event.patient_contact}</div>}
      {displayNotes && <div>{displayNotes}</div>}
      {event.reason && <div>Reason: {event.reason}</div>}

      {errorMsg && <div className="err">{errorMsg}</div>}

      {(event.status || "BOOKED") === "BOOKED" && (
        <>
          <button
            type="button"
            disabled={actionLoading}
            onClick={() => {
              const id = event.appointment_id || event.id;
              if (id) {
                onSetStageOverride(id, "Waiting");
                onClose();
              }
            }}
          >
            Check in
          </button>
          <button
            type="button"
            disabled={actionLoading}
            onClick={() => {
              const id = event.appointment_id || event.id;
              if (id) {
                onSetStageOverride(id, "Consult");
                onClose();
              }
            }}
          >
            Start consult
          </button>
          {canComplete && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={handleMarkCompleted}
            >
              {actionLoading ? "Updating..." : "Mark completed"}
            </button>
          )}
          {canCancel && (
            <button
              type="button"
              disabled={actionLoading}
              onClick={handleCancelAppointment}
              className={confirmCancel ? "p" : ""}
            >
              {confirmCancel ? "Tap again to confirm cancel" : "Cancel appointment"}
            </button>
          )}
        </>
      )}

      <button type="button" onClick={onClose}>
        Close
      </button>
    </>
  );
}
