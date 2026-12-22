"use client";

import React, { useCallback, useRef, useState } from "react";
import { Check, Search, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { useDismissable } from "@/hooks/useDismissable";

export interface FilterPopoverOption {
  value: string;
  label: string;
}

export interface FilterPopoverSection {
  id: string;
  title: string;
  options: readonly FilterPopoverOption[];
  value: string;
  onChange: (nextValue: string) => void;
  /** Sets aria-pressed on option buttons when true. */
  useAriaPressed?: boolean;
}

export interface SearchFilterPopoverProps {
  inputId?: string;
  searchValue: string;
  onSearchChange: (nextValue: string) => void;
  placeholder: string;
  searchAriaLabel: string;
  filterAriaLabel: string;
  popoverAriaLabel?: string;
  sections: readonly FilterPopoverSection[];
  hasActiveFilters?: boolean;
  /** Optional footer content (e.g., toggles, refresh buttons). Receives a close callback. */
  footer?: (close: () => void) => React.ReactNode;
  /** Optional visually-hidden elements (e.g., synced native <select> controls). */
  hiddenExtras?: React.ReactNode;
  inputClassName?: string;
  popoverClassName?: string;
  className?: string;
}

/**
 * Reusable Stitch search input with inline filter icon button, active dot indicator,
 * and multi-section checkmark popover menu.
 */
export function SearchFilterPopover({
  inputId,
  searchValue,
  onSearchChange,
  placeholder,
  searchAriaLabel,
  filterAriaLabel,
  popoverAriaLabel,
  sections,
  hasActiveFilters = false,
  footer,
  hiddenExtras,
  inputClassName,
  popoverClassName,
  className,
}: SearchFilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const close = useCallback(() => setOpen(false), []);

  useDismissable({ isOpen: open, onClose: close, containerRef });

  return (
    <div className={cn("relative flex-1 min-w-0", className)} ref={containerRef}>
      <Search
        className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
      <input
        id={inputId}
        type="search"
        value={searchValue}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder={placeholder}
        aria-label={searchAriaLabel}
        className={cn(
          "w-full h-10 sm:h-11 lg:h-10 pl-10 pr-12 rounded-xl border border-hospital-border bg-white shadow-2xs text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500 [&::-webkit-search-cancel-button]:hidden",
          inputClassName
        )}
      />
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={filterAriaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          "z-10 absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500",
          open
            ? "bg-brand-50 text-brand-700"
            : "text-hospital-textMuted hover:bg-hospital-surface hover:text-brand-700"
        )}
      >
        <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
        {hasActiveFilters && (
          <span
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-brand-600"
            aria-hidden="true"
          />
        )}
      </button>

      <div
        hidden={!open}
        role="menu"
        aria-label={popoverAriaLabel ?? filterAriaLabel}
        className={cn(
          "absolute right-0 mt-1.5 w-60 rounded-xl bg-white border border-hospital-border shadow-lg p-1.5 z-50",
          open ? "flex flex-col gap-0.5" : "hidden",
          popoverClassName
        )}
      >
        {sections.map((section, idx) => (
          <React.Fragment key={section.id}>
            {idx > 0 && <div className="my-1 border-t border-hospital-border" />}
            <span className="px-2.5 py-1 text-[11px] font-bold text-hospital-textSubtle uppercase tracking-wider">
              {section.title}
            </span>
            {section.options.map((opt) => {
              const active = section.value === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => section.onChange(opt.value)}
                  className={cn(
                    "w-full px-2.5 py-1.5 rounded-lg text-left text-xs flex items-center justify-between cursor-pointer",
                    active
                      ? "bg-brand-50 text-brand-700 font-semibold"
                      : "text-hospital-textMain hover:bg-hospital-surface"
                  )}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                </button>
              );
            })}
          </React.Fragment>
        ))}

        {footer && (
          <>
            <div className="my-1 border-t border-hospital-border" />
            {footer(close)}
          </>
        )}

        {hiddenExtras}
      </div>
    </div>
  );
}

export default SearchFilterPopover;
