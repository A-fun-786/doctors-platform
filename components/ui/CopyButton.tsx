"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export interface CopyButtonProps {
  /** Text value to write to the clipboard when clicked. */
  value: string;
  /** Tooltip and accessible label shown before copying. */
  tooltip?: string;
  /** Tooltip and accessible label shown briefly after a successful copy. */
  copiedTooltip?: string;
  /** Optional callback invoked after a successful copy. */
  onCopy?: (value: string) => void;
  /** Optional callback invoked if clipboard write fails. */
  onCopyError?: (error: unknown, value: string) => void;
  /** Button & icon size preset. */
  size?: "xs" | "sm" | "md";
  /** Visual style variant. */
  variant?: "ghost" | "outline";
  /** Additional classes applied to the button element. */
  className?: string;
  /** Additional classes applied to the icon element. */
  iconClassName?: string;
  /** Disable interaction. */
  disabled?: boolean;
  /** Duration in milliseconds before resetting copied feedback. */
  resetDelayMs?: number;
}

const SIZE_CLASSES: Record<NonNullable<CopyButtonProps["size"]>, string> = {
  xs: "h-6 w-6 rounded-md",
  sm: "h-8 w-8 rounded-lg",
  md: "h-9 w-9 rounded-xl",
};

const ICON_SIZE_CLASSES: Record<NonNullable<CopyButtonProps["size"]>, string> = {
  xs: "w-3 h-3",
  sm: "w-3.5 h-3.5",
  md: "w-3.5 h-3.5",
};

const VARIANT_CLASSES: Record<NonNullable<CopyButtonProps["variant"]>, string> = {
  ghost:
    "text-hospital-textSubtle hover:text-brand-700 hover:bg-brand-50",
  outline:
    "border border-hospital-border bg-hospital-surface hover:bg-brand-50 text-brand-600 hover:text-brand-700 shadow-2xs",
};

/**
 * Reusable icon-only copy button with hover/focus tooltip,
 * clipboard write handling, and temporary success feedback.
 */
export default function CopyButton({
  value,
  tooltip = "Copy",
  copiedTooltip = "Copied!",
  onCopy,
  onCopyError,
  size = "md",
  variant = "outline",
  className = "",
  iconClassName = "",
  disabled = false,
  resetDelayMs = 2000,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = useCallback(async () => {
    if (disabled || !value) return;

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        throw new Error("Clipboard API unavailable");
      }

      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, resetDelayMs);

      onCopy?.(value);
    } catch (err: unknown) {
      onCopyError?.(err, value);
    }
  }, [disabled, onCopy, onCopyError, resetDelayMs, value]);

  const activeLabel = copied ? copiedTooltip : tooltip;
  const iconSize = ICON_SIZE_CLASSES[size];

  return (
    <span className="relative inline-flex shrink-0 group/copy">
      <button
        type="button"
        onClick={() => void handleCopy()}
        disabled={disabled || !value}
        title={activeLabel}
        aria-label={activeLabel}
        className={`inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30 ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
      >
        {copied ? (
          <Check
            className={`${iconSize} text-brand-600 ${iconClassName}`.trim()}
            aria-hidden="true"
          />
        ) : (
          <Copy
            className={`${iconSize} ${iconClassName}`.trim()}
            aria-hidden="true"
          />
        )}
      </button>

      <span
        role="tooltip"
        className={`pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 whitespace-nowrap rounded-lg px-2 py-1 text-[11px] font-medium shadow-md transition-opacity duration-150 ${
          copied
            ? "bg-brand-700 text-white opacity-100"
            : "bg-hospital-textMain text-white opacity-0 group-hover/copy:opacity-100 group-focus-within/copy:opacity-100"
        }`}
      >
        {activeLabel}
      </span>
    </span>
  );
}
