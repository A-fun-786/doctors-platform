"use client";

import React, { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { MatrixColumn } from "./types";
import { formatDateChipLabel } from "./utils";
import DoctorPickerPopover from "./DoctorPickerPopover";
import DatePickerPopover from "./DatePickerPopover";

interface AppointmentToolbarProps {
  selectedDate: string;
  todayStr: string;
  minDate: string;
  maxDate: string;
  onDateChange: (dateStr: string) => void;
  onPrevDay: () => void;
  onNextDay: () => void;
  columns: MatrixColumn[];
  selectedDoctorId: string | null;
  onDoctorFilterChange: (id: string | null) => void;
  isDoctorFilterLocked?: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  canBook: boolean;
  onNewBooking: () => void;
  onBack?: () => void;
  getClosedReason: (dateStr: string) => string;
}

export default function AppointmentToolbar({
  selectedDate,
  todayStr,
  minDate,
  maxDate,
  onDateChange,
  onPrevDay,
  onNextDay,
  columns,
  selectedDoctorId,
  onDoctorFilterChange,
  isDoctorFilterLocked = false,
  searchQuery,
  onSearchChange,
  canBook,
  onNewBooking,
  onBack,
  getClosedReason,
}: AppointmentToolbarProps) {
  const [doctorPickerOpen, setDoctorPickerOpen] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);

  const doctorBtnRef = useRef<HTMLButtonElement>(null);
  const dateBtnRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const selectedDoctorLabel = selectedDoctorId
    ? columns.find((c) => c.id === selectedDoctorId)?.name || "Doctor"
    : "All doctors";

  const canGoPrev = selectedDate > minDate;
  const canGoNext = selectedDate < maxDate;

  return (
    <>
      <header className="appt-v2-header">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="back-btn"
          >
            {"\u2190"}
          </button>
        )}

        <h1>Appointments</h1>

        <div className="fl">
          <button
            ref={doctorBtnRef}
            id="doctorFilter"
            type="button"
            disabled={isDoctorFilterLocked}
            onClick={() => setDoctorPickerOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={doctorPickerOpen}
            aria-label="Filter appointments by doctor"
            className="fb"
          >
            {selectedDoctorLabel}
          </button>

          <span className={`sf${searchQuery.length > 0 ? " has" : ""}`}>
            <input
              ref={searchInputRef}
              id="q"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && searchQuery) {
                  e.stopPropagation();
                  onSearchChange("");
                }
              }}
              placeholder="Search patient name"
              aria-label="Search patient"
            />
            <button
              type="button"
              onClick={() => {
                onSearchChange("");
                searchInputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="qx"
            >
              <span aria-hidden="true">
                <svg viewBox="0 0 10 10" width="8" height="8">
                  <path
                    d="M1 1l8 8M9 1L1 9"
                    stroke="#fff"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </button>
          </span>
        </div>

        <div className="dn">
          <button
            type="button"
            onClick={onPrevDay}
            disabled={!canGoPrev}
            aria-label="Previous day"
            className="x dprev"
          >
            {"\u2039"}
          </button>

          <button
            ref={dateBtnRef}
            id="dateBtn"
            type="button"
            onClick={() => setDatePickerOpen((prev) => !prev)}
            aria-haspopup="dialog"
            aria-expanded={datePickerOpen}
          >
            {formatDateChipLabel(selectedDate, todayStr)}
          </button>

          <button
            type="button"
            onClick={onNextDay}
            disabled={!canGoNext}
            aria-label="Next day"
            className="x dnext"
          >
            {"\u203a"}
          </button>
        </div>

        {canBook && (
          <button
            id="new"
            type="button"
            onClick={onNewBooking}
            aria-label="Book appointment"
            className="p new-btn"
          >
            <Plus className="new-btn-ico w-7 h-7" aria-hidden="true" />
            <span className="new-btn-label">+ Book appointment</span>
          </button>
        )}
      </header>

      <DoctorPickerPopover
        anchorEl={doctorBtnRef.current}
        isOpen={doctorPickerOpen}
        onClose={() => setDoctorPickerOpen(false)}
        columns={columns}
        includeAll={!isDoctorFilterLocked}
        selectedId={selectedDoctorId}
        onSelect={onDoctorFilterChange}
      />

      <DatePickerPopover
        anchorEl={dateBtnRef.current}
        isOpen={datePickerOpen}
        onClose={() => setDatePickerOpen(false)}
        value={selectedDate}
        onSelect={onDateChange}
        minDate={minDate}
        maxDate={maxDate}
        getClosedReason={getClosedReason}
      />
    </>
  );
}
