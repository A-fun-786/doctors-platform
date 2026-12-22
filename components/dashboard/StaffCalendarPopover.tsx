"use client";

import React from "react";
import {
  DatePickerPopover,
  formatDateToYYYYMMDD,
  parseYYYYMMDD,
} from "@/components/ui/DatePickerPopover";

interface StaffCalendarPopoverProps {
  selectedDate: Date;
  onSelectDate: (date: Date) => void;
}

/**
 * Date-based wrapper around the shared DatePickerPopover primitive
 * for the Manage Staff toolbar, ensuring identical pill & popover styling
 * across Appointments and Manage Staff.
 */
export default function StaffCalendarPopover({
  selectedDate,
  onSelectDate,
}: StaffCalendarPopoverProps) {
  const isValidDate =
    selectedDate instanceof Date && !Number.isNaN(selectedDate.getTime());
  const selectedDateStr = isValidDate ? formatDateToYYYYMMDD(selectedDate) : "";
  const fullLabel = isValidDate
    ? selectedDate.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "Select schedule date";

  return (
    <DatePickerPopover
      selectedDate={selectedDateStr}
      onSelectDate={(dateStr) => {
        const parsed = parseYYYYMMDD(dateStr);
        if (!Number.isNaN(parsed.getTime())) {
          onSelectDate(parsed);
        }
      }}
      buttonAriaLabel={isValidDate ? `Schedule date ${fullLabel}` : "Select schedule date"}
      dialogAriaLabel="Select schedule date"
      heightClassName="h-11"
    />
  );
}
