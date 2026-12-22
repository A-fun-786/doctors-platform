"use client";

import React, { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { AvailableSlot } from "@/lib/api";
import { formatFull12Hour } from "./utils";
import { useAnchoredPopover } from "./useAnchoredPopover";

export interface TimePickerItem {
  start: string;
  end: string;
  slot: AvailableSlot | null;
  statusLabel: string;
  disabled: boolean;
}

interface TimePickerPopoverProps {
  anchorEl: HTMLElement | null;
  isOpen: boolean;
  onClose: () => void;
  items: TimePickerItem[];
  selectedStart: string | null;
  onSelect: (slot: AvailableSlot) => void;
}

export default function TimePickerPopover({
  anchorEl,
  isOpen,
  onClose,
  items,
  selectedStart,
  onSelect,
}: TimePickerPopoverProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const coords = useAnchoredPopover({
    anchorEl,
    containerRef,
    isOpen,
    onClose,
    minWidth: 220,
    estimatedHeight: 220,
    maxHeight: 300,
  });

  useEffect(() => {
    if (!isOpen || !coords) return;
    const selectedBtn = listRef.current?.querySelector(".sel");
    if (selectedBtn) {
      selectedBtn.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, coords]);

  if (!isOpen || !coords || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={containerRef}
      style={{
        left: coords.left,
        top: coords.top,
        bottom: coords.bottom,
        width: coords.width,
        maxHeight: coords.maxHeight,
        zIndex: 65,
      }}
      className="appt-v2-pop dd"
    >
      <div ref={listRef} className="ls" role="listbox" aria-label="Select time">
        {items.length === 0 ? (
          <div className="em">No available slots for this date</div>
        ) : (
          items.map((item) => {
            const isSelected = !item.disabled && selectedStart === item.start;
            return (
              <button
                key={item.start}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={item.disabled}
                onClick={() => {
                  if (item.slot) {
                    onSelect(item.slot);
                    onClose();
                  }
                }}
                className={isSelected ? "sel" : ""}
              >
                <span>{formatFull12Hour(item.start)}</span>
                {item.statusLabel ? <small>{item.statusLabel}</small> : null}
              </button>
            );
          })
        )}
      </div>
    </div>,
    document.body
  );
}
