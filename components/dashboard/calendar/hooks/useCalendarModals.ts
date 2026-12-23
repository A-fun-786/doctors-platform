"use client";

import { useState, useCallback } from "react";
import {
  createDoctorSchedule,
  createAppointment,
  CalendarEvent,
} from "@/lib/api";
import { BlockType, SelectedEventState } from "../types";
import {
  findConflictingEvents,
  isIntervalOverlapping,
  formatDateToYYYYMMDD,
  isSlotInPast,
  isValidYYYYMMDD,
  timeToMinutes,
  WorkingHoursConfig,
  getDoctorWorkingHours,
  saveDoctorWorkingHours,
} from "../calendarUtils";
import {
  SlotBookingFormData,
  SlotLeaveFormData,
} from "../modals/SlotActionModal";

export function useCalendarModals() {
  // Modal visibility states
  const [showAddAppointmentModal, setShowAddAppointmentModal] = useState(false);
  const [showBlockModal, setShowBlockModal] = useState(false);
  const [showSlotActionModal, setShowSlotActionModal] = useState(false);
  const [slotActionInitialTab, setSlotActionInitialTab] = useState<"booking" | "leave">("booking");
  const [selectedEvent, setSelectedEvent] = useState<SelectedEventState | null>(null);

  // Working Hours Config
  const [workingHoursConfig, setWorkingHoursConfig] = useState<WorkingHoursConfig>(getDoctorWorkingHours);

  // Common Form states
  const [modalDate, setModalDate] = useState(() => formatDateToYYYYMMDD(new Date()));
  const [modalStartTime, setModalStartTime] = useState("09:00");
  const [modalEndTime, setModalEndTime] = useState("13:00");
  const [modalSubmitting, setModalSubmitting] = useState(false);

  // New Appointment Form states
  const [newPatientId, setNewPatientId] = useState<string | null>(null);
  const [newPatientName, setNewPatientName] = useState("");
  const [newPatientContact, setNewPatientContact] = useState("");
  const [newApptReason, setNewApptReason] = useState("");
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");

  // Block Modal Form states
  const [blockType, setBlockType] = useState<BlockType>("BLOCKED");
  const [blockReason, setBlockReason] = useState("");

  // Open modal helpers

  const openAddAppointment = useCallback(
    (date?: string, start = "10:00", end = "10:30", staffId = "") => {
      setModalDate(date || formatDateToYYYYMMDD(new Date()));
      setModalStartTime(start);
      setModalEndTime(end);
      setSelectedStaffId(staffId);
      setNewPatientId(null);
      setNewPatientName("");
      setNewPatientContact("");
      setNewApptReason("");
      setShowAddAppointmentModal(true);
    },
    []
  );

  const openBlockModal = useCallback(
    (date?: string, start = "10:00", end = "13:00") => {
      setModalDate(date || formatDateToYYYYMMDD(new Date()));
      setModalStartTime(start);
      setModalEndTime(end);
      setBlockType("BLOCKED");
      setBlockReason("");
      setShowBlockModal(true);
    },
    []
  );

  const openSlotActionModal = useCallback(
    (date: string, start: string, end: string, initialTab: "booking" | "leave" = "booking", staffId = "") => {
      setModalDate(date);
      setModalStartTime(start);
      setModalEndTime(end);
      setSlotActionInitialTab(initialTab);
      setSelectedStaffId(staffId);
      setShowSlotActionModal(true);
    },
    []
  );

  const openEventDetails = useCallback((event: CalendarEvent, date: string) => {
    setSelectedEvent({ event, date });
  }, []);

  // Submit handlers
  const handleAddAppointmentSubmit = useCallback(
    async (
      e: React.FormEvent,
      onSuccess: () => void,
      showToast: (msg: string) => void,
      existingEvents: CalendarEvent[] = []
    ) => {
      e.preventDefault();
      if (!isValidYYYYMMDD(modalDate)) {
        showToast("Please select a valid appointment date.");
        return;
      }

      const startParts = modalStartTime.split(":").map(Number);
      const endParts = modalEndTime.split(":").map(Number);
      const startM = (startParts[0] || 0) * 60 + (startParts[1] || 0);
      const endM = (endParts[0] || 0) * 60 + (endParts[1] || 0);

      if (endM <= startM) {
        showToast("Invalid time selection: End time must be after start time.");
        return;
      }

      const pastStatus = isSlotInPast(modalDate, modalEndTime);
      if (pastStatus.isPastDate) {
        showToast("Cannot create an appointment on a past date.");
        return;
      }
      if (pastStatus.isElapsedSlot) {
        showToast("Cannot create an appointment in an elapsed time slot.");
        return;
      }

      const conflicts = findConflictingEvents(modalStartTime, modalEndTime, existingEvents, selectedStaffId);
      if (conflicts.length > 0) {
        const first = conflicts[0];
        const conflictLabel = first.patient_name || first.reason || first.type;
        showToast(`Cannot book appointment: Time slot conflicts with ${conflictLabel}.`);
        return;
      }

      if (!selectedStaffId) {
        showToast("Please select a Doctor / Practitioner before booking.");
        return;
      }

      setModalSubmitting(true);
      try {
        await createAppointment({
          staff_id: selectedStaffId,
          patient_id: newPatientId || undefined,
          patient_name: newPatientName,
          patient_contact: newPatientContact || undefined,
          date: modalDate,
          start_time: modalStartTime,
          end_time: modalEndTime,
          reason: newApptReason || undefined,
        });
        showToast(`Appointment booked for ${newPatientName} (${modalStartTime} – ${modalEndTime})!`);
        setShowAddAppointmentModal(false);
        setNewPatientId(null);
        setNewPatientName("");
        setNewPatientContact("");
        setNewApptReason("");
        onSuccess();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Failed to book appointment");
      } finally {
        setModalSubmitting(false);
      }
    },
    [
      newPatientId,
      newPatientName,
      newPatientContact,
      modalDate,
      modalStartTime,
      modalEndTime,
      newApptReason,
      selectedStaffId,
    ]
  );

  const handleBlockSubmit = useCallback(
    async (
      e: React.FormEvent,
      onSuccess: () => void,
      showToast: (msg: string) => void,
      existingEvents: CalendarEvent[] = []
    ) => {
      e.preventDefault();
      if (!isValidYYYYMMDD(modalDate)) {
        showToast("Please select a valid block date.");
        return;
      }

      const startParts = modalStartTime.split(":").map(Number);
      const endParts = modalEndTime.split(":").map(Number);
      const startM = (startParts[0] || 0) * 60 + (startParts[1] || 0);
      const endM = (endParts[0] || 0) * 60 + (endParts[1] || 0);

      if (modalEndTime !== "23:59" && endM <= startM) {
        showToast("Invalid time selection: End time must be after start time.");
        return;
      }

      const conflictingAppointments = existingEvents.filter((ev) => {
        if (ev.type !== "APPOINTMENT" || (ev.status || "").toUpperCase() === "CANCELLED") return false;
        return isIntervalOverlapping(modalStartTime, modalEndTime, ev.start, ev.end);
      });
      if (conflictingAppointments.length > 0) {
        showToast(`Cannot block time: ${conflictingAppointments.length} appointment(s) already booked during this time.`);
        return;
      }

      setModalSubmitting(true);
      try {
        await createDoctorSchedule({
          date: modalDate,
          start_time: modalStartTime,
          end_time: modalEndTime,
          type: blockType,
          reason: blockReason || undefined,
        });
        showToast(`${blockType} recorded successfully for ${modalDate}!`);
        setShowBlockModal(false);
        setBlockReason("");
        onSuccess();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Failed to block time");
      } finally {
        setModalSubmitting(false);
      }
    },
    [modalDate, modalStartTime, modalEndTime, blockType, blockReason]
  );

  const handleSlotBookingSubmit = useCallback(
    async (
      data: SlotBookingFormData,
      onSuccess: () => void,
      showToast: (msg: string) => void,
      existingEvents: CalendarEvent[] = []
    ) => {
      const targetDate = data.date !== undefined ? data.date : modalDate;
      const targetStartTime = data.startTime || modalStartTime;
      const targetEndTime = data.endTime || modalEndTime;

      if (!isValidYYYYMMDD(targetDate)) {
        showToast("Please select a valid appointment date.");
        return;
      }

      if (timeToMinutes(targetEndTime) <= timeToMinutes(targetStartTime)) {
        showToast("Invalid time selection: End time must be after start time.");
        return;
      }

      const pastStatus = isSlotInPast(targetDate, targetEndTime);
      if (pastStatus.isPastDate) {
        showToast("Cannot create an appointment on a past date.");
        return;
      }
      if (pastStatus.isElapsedSlot) {
        showToast("Cannot create an appointment in an elapsed time slot.");
        return;
      }

      const conflicts = findConflictingEvents(targetStartTime, targetEndTime, existingEvents, data.staffId);
      if (conflicts.length > 0) {
        const first = conflicts[0];
        const conflictLabel = first.patient_name || first.reason || first.type;
        showToast(`Cannot book appointment: Time slot conflicts with ${conflictLabel}.`);
        return;
      }

      if (!data.staffId) {
        showToast("Please select a Doctor / Practitioner before booking.");
        return;
      }

      setModalSubmitting(true);
      try {
        const trimmedAge = String(data.patientAge ?? "").trim();
        await createAppointment({
          staff_id: data.staffId,
          patient_id: data.patientId || undefined,
          patient_name: data.patientName,
          patient_contact: data.patientContact,
          patient_gender: data.patientGender,
          patient_age: trimmedAge !== "" ? Number(trimmedAge) : undefined,
          patient_height: data.patientHeight,
          patient_weight: data.patientWeight,
          patient_blood_group: data.patientBloodGroup,
          patient_address: data.patientAddress,
          date: targetDate,
          start_time: targetStartTime,
          end_time: targetEndTime,
          reason: data.reason,
          notes: data.notes,
        });
        showToast(`Appointment booked for ${data.patientName} (${targetStartTime} – ${targetEndTime})!`);
        setShowSlotActionModal(false);
        onSuccess();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Failed to book appointment");
      } finally {
        setModalSubmitting(false);
      }
    },
    [modalDate, modalStartTime, modalEndTime]
  );

  const handleSlotLeaveSubmit = useCallback(
    async (
      data: SlotLeaveFormData,
      onSuccess: () => void,
      showToast: (msg: string) => void,
      existingEvents: CalendarEvent[] = []
    ) => {
      const targetDate = data.date !== undefined ? data.date : modalDate;
      const targetStartTime = data.startTime || modalStartTime;
      const targetEndTime = data.endTime || modalEndTime;

      if (!isValidYYYYMMDD(targetDate)) {
        showToast("Please select a valid leave date.");
        return;
      }

      if (targetEndTime !== "23:59" && timeToMinutes(targetEndTime) <= timeToMinutes(targetStartTime)) {
        showToast("Invalid time selection: End time must be after start time.");
        return;
      }

      const conflictingAppointments = existingEvents.filter((ev) => {
        if (ev.type !== "APPOINTMENT" || (ev.status || "").toUpperCase() === "CANCELLED") return false;
        return isIntervalOverlapping(targetStartTime, targetEndTime, ev.start, ev.end);
      });
      if (conflictingAppointments.length > 0) {
        showToast(`Cannot mark leave: ${conflictingAppointments.length} appointment(s) already booked during this time.`);
        return;
      }

      setModalSubmitting(true);
      try {
        await createDoctorSchedule({
          date: targetDate,
          start_time: targetStartTime,
          end_time: targetEndTime,
          type: "LEAVE",
          reason: data.reason,
        });
        showToast(`Doctor leave recorded for ${targetDate} (${targetStartTime} – ${targetEndTime})!`);
        setShowSlotActionModal(false);
        onSuccess();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Failed to mark leave");
      } finally {
        setModalSubmitting(false);
      }
    },
    [modalDate, modalStartTime, modalEndTime]
  );

  return {
    // Visibility
    showAddAppointmentModal,
    setShowAddAppointmentModal,
    showBlockModal,
    setShowBlockModal,
    showSlotActionModal,
    setShowSlotActionModal,
    slotActionInitialTab,
    setSlotActionInitialTab,
    selectedEvent,
    setSelectedEvent,

    // Working Hours
    workingHoursConfig,
    setWorkingHoursConfig,

    // Form fields
    modalDate,
    setModalDate,
    modalStartTime,
    setModalStartTime,
    modalEndTime,
    setModalEndTime,
    modalSubmitting,
    newPatientId,
    setNewPatientId,
    newPatientName,
    setNewPatientName,
    newPatientContact,
    setNewPatientContact,
    newApptReason,
    setNewApptReason,
    selectedStaffId,
    setSelectedStaffId,
    blockType,
    setBlockType,
    blockReason,
    setBlockReason,

    // Actions
    openAddAppointment,
    openBlockModal,
    openSlotActionModal,
    openEventDetails,
    handleAddAppointmentSubmit,
    handleBlockSubmit,
    handleSlotBookingSubmit,
    handleSlotLeaveSubmit,
  };
}
