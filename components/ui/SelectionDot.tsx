"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface SelectionDotProps {
  selected: boolean;
  disabled?: boolean;
  ariaLabel: string;
  size?: "sm" | "md";
  onToggle: () => void;
  className?: string;
}

/**
 * Reusable circular radio-style multi-select indicator button.
 */
export function SelectionDot({
  selected,
  disabled = false,
  ariaLabel,
  size = "md",
  onToggle,
  className,
}: SelectionDotProps) {
  const isSm = size === "sm";

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (!disabled) onToggle();
      }}
      aria-pressed={selected}
      aria-label={ariaLabel}
      className={cn(
        isSm ? "w-6 h-6 mt-0.5" : "w-9 h-9",
        "rounded-full inline-flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
        disabled
          ? "opacity-40 cursor-not-allowed"
          : "hover:bg-brand-50 cursor-pointer",
        className
      )}
    >
      <span
        className={cn(
          isSm ? "w-4 h-4" : "w-5 h-5",
          "rounded-full border-2 inline-flex items-center justify-center transition-colors",
          disabled
            ? "border-hospital-border bg-slate-50"
            : selected
              ? "border-brand-700 bg-brand-700"
              : "border-hospital-borderDark bg-white"
        )}
      >
        {selected && !disabled && (
          <span
            className={cn(
              isSm ? "w-1.5 h-1.5" : "w-2 h-2",
              "rounded-full bg-white"
            )}
          />
        )}
      </span>
    </button>
  );
}

export default SelectionDot;
