"use client";

import React from "react";
import { cn } from "@/lib/utils";

export interface SegmentedTabOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  disabled?: boolean;
}

export interface SegmentedTabsProps<T extends string = string> {
  options: readonly SegmentedTabOption<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  ariaLabel: string;
  /** Stretch into equal columns below sm breakpoint (matches Stitch mobile portrait). */
  fullWidthOnMobile?: boolean;
  className?: string;
}

const MOBILE_GRID_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

/**
 * Reusable accessible segmented pill tab switcher across mobile, tablet, and desktop.
 */
export function SegmentedTabs<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  fullWidthOnMobile = true,
  className,
}: SegmentedTabsProps<T>) {
  const mobileGridCls = fullWidthOnMobile
    ? cn(
        "grid w-full sm:inline-flex sm:w-auto",
        MOBILE_GRID_COLS[options.length] ?? "grid-flow-col auto-cols-fr"
      )
    : "inline-flex w-auto";

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "items-center p-1 rounded-xl bg-hospital-card border border-hospital-border shadow-2xs",
        mobileGridCls,
        className
      )}
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="tab"
            disabled={opt.disabled}
            aria-selected={active}
            onClick={() => onChange(opt.id)}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 px-3 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-45 disabled:cursor-not-allowed",
              active
                ? "bg-brand-600 text-white shadow-2xs"
                : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface"
            )}
          >
            <span>{opt.label}</span>
            {typeof opt.count === "number" && (
              <span
                className={cn(
                  "px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums leading-none",
                  active
                    ? "bg-white/20 text-white"
                    : "bg-hospital-surface text-hospital-textMuted"
                )}
              >
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default SegmentedTabs;
