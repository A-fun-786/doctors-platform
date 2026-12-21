"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AvailableSlot,
  createAppointment,
  DoctorWorkingHoursResponse,
  getDoctorAvailableSlots,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import DoctorPickerPopover from "./DoctorPickerPopover";
import DatePickerPopover from "./DatePickerPopover";
import TimePickerPopover, { TimePickerItem } from "./TimePickerPopover";
import { MatrixColumn } from "./types";
import {
  buildDailySlotRows,
  filterAvailableSlotsForPicker,
  formatDateChipLabel,
  formatFull12Hour,
  isSlotElapsed,
} from "./utils";

interface AppointmentBookingFormProps {
  initialStaffId: string;
  initialDate: string;
  initialStartTime: string;
  initialEndTime: string;
  columns: MatrixColumn[];
  workingHours: DoctorWorkingHoursResponse | null;
  todayStr: string;
  minDate: string;
  maxDate: string;
  getClosedReason: (dateStr: string) => string;
  onPopoverOpenChange?: (anyOpen: boolean) => void;
  onClose: () => void;
  onSuccess: (message: string, targetDate?: string) => void;
}

export default function AppointmentBookingForm({
  initialStaffId,
  initialDate,
  initialStartTime,
  initialEndTime,
  columns,
  workingHours,
  todayStr,
  minDate,
  maxDate,
  getClosedReason,
  onPopoverOpenChange,
  onClose,
  onSuccess,
}: AppointmentBookingFormProps) {
  const [staffId, setStaffId] = useState(initialStaffId || columns[0]?.id || "");
  const [bookingDate, setBookingDate] = useState(initialDate || todayStr);
  const [selectedSlot, setSelectedSlot] = useState<AvailableSlot | null>(() =>
    initialStartTime && initialEndTime
      ? { start: initialStartTime, end: initialEndTime }
      : null
  );
  const [availableSlots, setAvailableSlots] = useState<AvailableSlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [patientName, setPatientName] = useState("");
  const [patientContact, setPatientContact] = useState("");
  const [visitType, setVisitType] = useState<"New" | "Follow-up">("New");
  const [reason, setReason] = useState("");
  const [actionLoading, setActionLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [doctorPickerOpen, setDoctorPickerOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [timePickerOpen, setTimePickerOpen] = useState(false);

  const doctorBtnRef = useRef<HTMLButtonElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const timeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    onPopoverOpenChange?.(doctorPickerOpen || datePickerOpen || timePickerOpen);
  }, [doctorPickerOpen, datePickerOpen, timePickerOpen, onPopoverOpenChange]);

  useEffect(() => {
    if (!bookingDate || !staffId) {
      setAvailableSlots([]);
      setSelectedSlot(null);
      return;
    }

    let isMounted = true;
    setLoadingSlots(true);
    setErrorMsg("");

    getDoctorAvailableSlots(bookingDate, staffId)
      .then((slots) => {
        if (!isMounted) return;
        const filtered = filterAvailableSlotsForPicker(slots || [], bookingDate);
        setAvailableSlots(filtered);
        setSelectedSlot((prev) => {
          if (prev && filtered.some((s) => s.start.slice(0, 5) === prev.start.slice(0, 5))) {
            return prev;
          }
          return filtered[0] || null;
        });
      })
      .catch((err) => {
        if (!isMounted) return;
        logger.warn("AppointmentBookingForm", "Failed to load available slots", {
          error: String(err),
          bookingDate,
          staffId,
        });
        setAvailableSlots([]);
        setSelectedSlot(null);
      })
      .finally(() => {
        if (isMounted) setLoadingSlots(false);
      });

    return () => {
      isMounted = false;
    };
  }, [bookingDate, staffId]);

  const doctorName = useMemo(
    () => columns.find((c) => c.id === staffId)?.name || "Select doctor",
    [columns, staffId]
  );

  const timePickerItems = useMemo<TimePickerItem[]>(() => {
    if (!bookingDate) return [];
    const availMap = new Map<string, AvailableSlot>();
    for (const s of availableSlots) {
      availMap.set(s.start.slice(0, 5), s);
    }

    const items: TimePickerItem[] = [];
    const seen = new Set<string>();
    const now = new Date();

    const dayRows = buildDailySlotRows(bookingDate, workingHours, []);
    for (const row of dayRows) {
      if (row.isBreak) continue;
      seen.add(row.start);
      const avail = availMap.get(row.start) || null;
      if (avail) {
        items.push({
          start: row.start,
          end: row.end,
          slot: avail,
          statusLabel: "",
          disabled: false,
        });
      } else {
        const elapsed = isSlotElapsed(bookingDate, row.end, now);
        items.push({
          start: row.start,
          end: row.end,
          slot: null,
          statusLabel: elapsed ? "Passed" : "Booked",
          disabled: true,
        });
      }
    }

    for (const s of availableSlots) {
      const key = s.start.slice(0, 5);
      if (!seen.has(key)) {
        items.push({
          start: key,
          end: s.end.slice(0, 5),
          slot: s,
          statusLabel: "",
          disabled: false,
        });
      }
    }

    return items;
  }, [bookingDate, workingHours, availableSlots]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLoading) return;

    if (!staffId) {
      setErrorMsg("No active doctors in clinic roster");
      return;
    }

    const trimmedName = patientName.trim();
    if (!trimmedName) {
      setErrorMsg("Enter patient name");
      return;
    }

    const trimmedContact = patientContact.trim();
    if (trimmedContact && !/^\+?[0-9 ]{10,13}$/.test(trimmedContact)) {
      setErrorMsg("Enter a valid contact number or leave it empty");
      return;
    }

    if (!selectedSlot) {
      setErrorMsg("No free slots for this doctor on this date");
      return;
    }

    setActionLoading(true);
    setErrorMsg("");
    try {
      await createAppointment({
        staff_id: staffId,
        patient_name: trimmedName,
        patient_contact: trimmedContact || undefined,
        date: bookingDate,
        start_time: selectedSlot.start.slice(0, 5),
        end_time: selectedSlot.end.slice(0, 5),
        reason: reason.trim() || undefined,
        notes: `Visit: ${visitType}`,
      });
      onSuccess(
        `Booked for ${formatDateChipLabel(bookingDate, todayStr)} with ${doctorName}`,
        bookingDate
      );
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to book appointment");
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <>
      <form
        onSubmit={handleSubmit}
        style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}
      >
        <h2>Book appointment</h2>

        {errorMsg && <div className="err">{errorMsg}</div>}

        {columns.length === 0 ? (
          <div className="err">
            No active doctors in clinic roster. Add an active Doctor in Manage Staff first.
          </div>
        ) : (
          <>
            <div className="f">
              <span>Doctor</span>
              <button
                ref={doctorBtnRef}
                type="button"
                onClick={() => setDoctorPickerOpen((prev) => !prev)}
                aria-expanded={doctorPickerOpen}
                className="fb"
              >
                {doctorName}
              </button>
            </div>

            <label className="f">
              Patient name
              <input
                type="text"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="Full name"
              />
            </label>

            <label className="f">
              Contact number (optional)
              <input
                type="tel"
                value={patientContact}
                onChange={(e) => setPatientContact(e.target.value)}
                placeholder="Mobile number"
              />
            </label>

            <div className="f">
              <span>Date</span>
              <button
                ref={dateBtnRef}
                type="button"
                onClick={() => setDatePickerOpen((prev) => !prev)}
                aria-expanded={datePickerOpen}
                className="fb"
              >
                {formatDateChipLabel(bookingDate, todayStr)}
              </button>
            </div>

            <div className="f">
              <span>Time</span>
              <button
                ref={timeBtnRef}
                type="button"
                disabled={loadingSlots}
                onClick={() => setTimePickerOpen((prev) => !prev)}
                aria-haspopup="listbox"
                aria-expanded={timePickerOpen}
                className="fb"
              >
                {loadingSlots
                  ? "Loading slots..."
                  : selectedSlot
                  ? formatFull12Hour(selectedSlot.start.slice(0, 5))
                  : "No free slot"}
              </button>
            </div>

            <div className="f">
              <span>Visit type</span>
              <div className="chipset">
                {(["New", "Follow-up"] as const).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={visitType === type}
                    onClick={() => setVisitType(type)}
                    className={visitType === type ? "p" : ""}
                  >
                    {type}
                  </button>
                ))}
              </div>
            </div>

            <label className="f">
              Reason for booking
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. fever, check-up"
              />
            </label>
          </>
        )}

        <div className="ft">
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button
            type="submit"
            disabled={actionLoading || loadingSlots || !selectedSlot || !staffId}
            className="p"
          >
            {actionLoading ? "Booking..." : "Book"}
          </button>
        </div>
      </form>

      <DoctorPickerPopover
        anchorEl={doctorBtnRef.current}
        isOpen={doctorPickerOpen}
        onClose={() => setDoctorPickerOpen(false)}
        columns={columns}
        includeAll={false}
        selectedId={staffId}
        onSelect={(id) => {
          if (id) setStaffId(id);
        }}
      />

      <DatePickerPopover
        anchorEl={dateBtnRef.current}
        isOpen={datePickerOpen}
        onClose={() => setDatePickerOpen(false)}
        value={bookingDate}
        onSelect={(d) => setBookingDate(d)}
        minDate={minDate}
        maxDate={maxDate}
        getClosedReason={getClosedReason}
      />

      <TimePickerPopover
        anchorEl={timeBtnRef.current}
        isOpen={timePickerOpen}
        onClose={() => setTimePickerOpen(false)}
        items={timePickerItems}
        selectedStart={selectedSlot ? selectedSlot.start.slice(0, 5) : null}
        onSelect={(slot) => setSelectedSlot(slot)}
      />
    </>
  );
}
