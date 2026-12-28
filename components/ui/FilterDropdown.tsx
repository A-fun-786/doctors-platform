"use client";

import React, { useCallback, useRef, useState } from "react";
import { Check, ChevronDown, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDismissable } from "@/hooks/useDismissable";

export interface FilterDropdownOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  disabled?: boolean;
}

export interface FilterDropdownProps<T extends string = string> {
  options: readonly FilterDropdownOption<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  ariaLabel: string;
  /** Optional prefix label shown before the active option inside the trigger. */
  prefixLabel?: string;
  /** Optional leading icon rendered inside the trigger button. */
  icon?: React.ReactNode;
  /** Horizontal alignment of the dropdown popover relative to the trigger. */
  align?: "left" | "right";
  /** Wrapper container classes (e.g., responsive visibility or flex sizing). */
  className?: string;
  /** Additional classes applied to the trigger button. */
  buttonClassName?: string;
}

/**
 * Reusable accessible filter dropdown selector with outside-click/Escape dismissal
 * and hospital theme tokens across mobile, tablet, and desktop viewports.
 */
export function FilterDropdown<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  prefixLabel,
  icon,
  align = "right",
  className,
  buttonClassName,
}: FilterDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);

  useDismissable({ isOpen: open, onClose: close, containerRef });

  const activeOption = options.find((opt) => opt.id === value) ?? options[0];

  return (
    <div className={cn("relative", className)} ref={containerRef}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "w-full h-10 sm:h-9 px-3 rounded-xl border border-hospital-border bg-hospital-surface hover:bg-brand-50/60 hover:border-brand-300 text-xs font-semibold text-hospital-textMain shadow-2xs inline-flex items-center justify-between gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
          open && "border-brand-400 bg-brand-50/50",
          buttonClassName
        )}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {icon ?? (
            <SlidersHorizontal
              className="w-3.5 h-3.5 text-brand-700 shrink-0"
              aria-hidden="true"
            />
          )}
          {prefixLabel && (
            <span className="text-hospital-textMuted font-medium shrink-0">
              {prefixLabel}:
            </span>
          )}
          <span className="truncate">{activeOption?.label}</span>
          {typeof activeOption?.count === "number" && (
            <span className="text-[11px] text-hospital-textSubtle tabular-nums shrink-0">
              ({activeOption.count})
            </span>
          )}
        </span>
        <ChevronDown
          className={cn(
            "w-3.5 h-3.5 text-hospital-textSubtle shrink-0 transition-transform duration-150",
            open && "rotate-180 text-brand-600"
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={cn(
            "absolute top-full mt-1.5 min-w-[160px] w-full sm:w-44 rounded-xl bg-hospital-card border border-hospital-border shadow-xl p-1.5 z-40 flex flex-col gap-0.5",
            align === "left" ? "left-0" : "right-0"
          )}
        >
          {options.map((opt) => {
            const active = opt.id === value;
            return (
              <button
                key={opt.id}
                type="button"
                role="option"
                disabled={opt.disabled}
                aria-selected={active}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
                className={cn(
                  "w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-45 disabled:cursor-not-allowed",
                  active
                    ? "bg-brand-50 text-brand-700 font-semibold"
                    : "text-hospital-textMain hover:bg-hospital-surface font-medium"
                )}
              >
                <span className="truncate">{opt.label}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {typeof opt.count === "number" && (
                    <span className="text-[11px] text-hospital-textSubtle tabular-nums">
                      {opt.count}
                    </span>
                  )}
                  {active && (
                    <Check className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default FilterDropdown;
