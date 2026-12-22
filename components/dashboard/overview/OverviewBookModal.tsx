"use client";

import React, { useEffect, useState } from "react";
import { createAppointment, Practitioner } from "@/lib/api";
import { logger } from "@/lib/logger";
import AddAppointmentModal from "../calendar/modals/AddAppointmentModal";
import { addMinutesToTime } from "../calendar/calendarUtils";

interface OverviewBookModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultDate: string;
  practitioners: Practitioner[];
  onSuccess: () => void;
}

function getDefaultNextStartTime(): string {
  const now = new Date();
  let h = now.getHours();
  let m = now.getMinutes() < 30 ? 30 : 0;
  if (m === 0) h += 1;
  if (h < 9) {
    h = 9;
    m = 0;
  } else if (h >= 21) {
    h = 9;
    m = 0;
  }
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export default function OverviewBookModal({
  isOpen,
  onClose,
  defaultDate,
  practitioners,
  onSuccess,
}: OverviewBookModalProps) {
  const [patientName, setPatientName] = useState("");
  const [patientContact, setPatientContact] = useState("");
  const [date, setDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState(() => getDefaultNextStartTime());
  const [endTime, setEndTime] = useState(() =>
    addMinutesToTime(getDefaultNextStartTime(), 30)
  );
  const [reason, setReason] = useState("");
  const [selectedStaffId, setSelectedStaffId] = useState<string>(
    practitioners[0]?.id || ""
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setDate(defaultDate);
    const nextStart = getDefaultNextStartTime();
    setStartTime(nextStart);
    setEndTime(addMinutesToTime(nextStart, 30));
    setError(null);
    if (practitioners.length > 0) {
      setSelectedStaffId((prev) => prev || practitioners[0].id);
    }
  }, [isOpen, defaultDate, practitioners]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patientName.trim() || !selectedStaffId || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await createAppointment({
        staff_id: selectedStaffId,
        patient_name: patientName.trim(),
        patient_contact: patientContact.trim() || undefined,
        date,
        start_time: startTime,
        end_time: endTime,
        reason: reason.trim() || undefined,
      });
      setPatientName("");
      setPatientContact("");
      setReason("");
      onSuccess();
    } catch (err: unknown) {
      logger.warn("OverviewBookModal", "Failed to book appointment from overview", {
        error: err instanceof Error ? err.message : String(err),
      });
      setError(
        err instanceof Error ? err.message : "Failed to book appointment."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      {error && isOpen && (
        <div
          role="alert"
          className="fixed bottom-4 right-4 z-[80] px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold shadow-lg"
        >
          {error}
        </div>
      )}
      <AddAppointmentModal
        isOpen={isOpen}
        onClose={onClose}
        patientName={patientName}
        setPatientName={setPatientName}
        patientContact={patientContact}
        setPatientContact={setPatientContact}
        date={date}
        setDate={setDate}
        startTime={startTime}
        setStartTime={setStartTime}
        endTime={endTime}
        setEndTime={setEndTime}
        reason={reason}
        setReason={setReason}
        submitting={submitting}
        onSubmit={handleSubmit}
        selectedStaffId={selectedStaffId}
        setSelectedStaffId={setSelectedStaffId}
        practitioners={practitioners}
      />
    </>
  );
}
