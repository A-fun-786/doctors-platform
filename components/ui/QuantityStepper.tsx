"use client";

import React from "react";
import { Minus, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";

export interface QuantityStepperProps {
  /** Numeric or formatted display value. */
  value: number;
  /** Optional formatted string shown between buttons (defaults to String(value)). */
  displayValue?: string;
  /** Optional raw string value when `editable` is true. */
  rawValue?: string;
  min?: number;
  max?: number;
  step?: number | "any";
  disabled?: boolean;
  decreaseDisabled?: boolean;
  increaseDisabled?: boolean;
  variant?: "outlined" | "solid";
  /** Renders a compact "+ Add" pill button when value <= 0. */
  addLabel?: string;
  /** Label shown in aria-labels (e.g. item name). */
  itemLabel: string;
  /** Shows a numeric input instead of static text. */
  editable?: boolean;
  onDecrease: () => void;
  onIncrease: () => void;
  onRawChange?: (nextRaw: string) => void;
  onRemove?: () => void;
  className?: string;
}

/**
 * Reusable accessible quantity stepper supporting outlined table controls,
 * solid mobile pill controls (with optional "+ Add" state), and editable inputs.
 */
export function QuantityStepper({
  value,
  displayValue,
  rawValue,
  min = 0,
  max,
  step = "any",
  disabled = false,
  decreaseDisabled,
  increaseDisabled,
  variant = "outlined",
  addLabel,
  itemLabel,
  editable = false,
  onDecrease,
  onIncrease,
  onRawChange,
  onRemove,
  className,
}: QuantityStepperProps) {
  const isDecDisabled =
    disabled || (decreaseDisabled ?? value <= min);
  const isIncDisabled =
    disabled || (increaseDisabled ?? (max !== undefined && value >= max));

  if (addLabel && value <= 0 && !editable) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={onIncrease}
        aria-label={`${addLabel} ${itemLabel}`}
        className={cn(
          "h-8 px-3.5 rounded-full border border-brand-700 bg-white hover:bg-brand-50 text-brand-700 text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer",
          className
        )}
      >
        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        <span>{addLabel}</span>
      </button>
    );
  }

  if (variant === "solid" && !editable) {
    return (
      <div
        className={cn(
          "inline-flex items-center rounded-full bg-brand-700 text-white shadow-2xs overflow-hidden",
          className
        )}
      >
        <button
          type="button"
          disabled={isDecDisabled}
          onClick={onDecrease}
          aria-label={`Decrease ${itemLabel} quantity`}
          className="w-8 h-8 inline-flex items-center justify-center hover:bg-brand-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <span className="w-7 text-center text-xs font-semibold tabular-nums">
          {displayValue ?? value}
        </span>
        <button
          type="button"
          disabled={isIncDisabled}
          onClick={onIncrease}
          aria-label={`Increase ${itemLabel} quantity`}
          className="w-8 h-8 inline-flex items-center justify-center hover:bg-brand-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  if (!editable) {
    return (
      <div
        className={cn(
          "inline-flex items-center rounded-lg border border-hospital-border bg-white overflow-hidden",
          disabled && "opacity-50",
          className
        )}
      >
        <button
          type="button"
          disabled={isDecDisabled}
          onClick={onDecrease}
          aria-label={`Decrease ${itemLabel} quantity`}
          className="w-7 h-7 lg:w-8 lg:h-8 text-hospital-textMain hover:bg-hospital-surface inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <span className="w-7 lg:w-8 text-center text-xs lg:text-sm font-semibold text-hospital-textMain tabular-nums select-none">
          {displayValue ?? value}
        </span>
        <button
          type="button"
          disabled={isIncDisabled}
          onClick={onIncrease}
          aria-label={`Increase ${itemLabel} quantity`}
          className="w-7 h-7 lg:w-8 lg:h-8 text-hospital-textMain hover:bg-hospital-surface inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className={cn("inline-flex items-center gap-1.5", className)}>
      <button
        type="button"
        disabled={isDecDisabled}
        onClick={onDecrease}
        aria-label={`Decrease quantity for ${itemLabel}`}
        className="w-9 h-9 rounded-lg border border-hospital-border bg-white hover:bg-slate-50 text-hospital-textMain inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        <Minus className="w-4 h-4" aria-hidden="true" />
      </button>

      <input
        type="number"
        min={min > 0 ? min : "0.001"}
        max={max && max > 0 ? max : undefined}
        step={step}
        disabled={disabled}
        value={rawValue ?? String(value)}
        onChange={(e) => onRawChange?.(e.target.value)}
        aria-label={`Quantity for ${itemLabel}`}
        className="w-16 h-9 text-center rounded-lg border border-hospital-border bg-white text-xs sm:text-sm font-bold text-hospital-textMain tabular-nums focus:outline-none focus:ring-2 focus:ring-brand-500"
      />

      <button
        type="button"
        disabled={isIncDisabled}
        onClick={onIncrease}
        aria-label={`Increase quantity for ${itemLabel}`}
        className="w-9 h-9 rounded-lg border border-hospital-border bg-white hover:bg-slate-50 text-hospital-textMain inline-flex items-center justify-center transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        <Plus className="w-4 h-4" aria-hidden="true" />
      </button>

      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${itemLabel}`}
          className="w-9 h-9 rounded-lg text-hospital-textSubtle hover:text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export default QuantityStepper;
