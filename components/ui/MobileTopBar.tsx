"use client";

import React from "react";
import { ArrowLeft, Menu } from "lucide-react";

export interface MobileTopBarProps {
  title: string;
  onBack: () => void;
  backAriaLabel?: string;
  onMenuClick?: () => void;
  menuAriaLabel?: string;
  menuExpanded?: boolean;
  rightAction?: React.ReactNode;
  className?: string;
}

/** Reusable mobile top bar with left back navigation, centered/inline title, and right menu/action slot. */
export function MobileTopBar({
  title,
  onBack,
  backAriaLabel = "Go back",
  onMenuClick,
  menuAriaLabel = "Open navigation menu",
  menuExpanded,
  rightAction,
  className = "",
}: MobileTopBarProps) {
  return (
    <div className={`px-4 h-14 flex items-center justify-between gap-2 ${className}`}>
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <button
          type="button"
          onClick={onBack}
          className="p-1.5 -ml-1.5 text-hospital-textMain hover:text-brand-700 hover:bg-hospital-surface rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0 cursor-pointer"
          aria-label={backAriaLabel}
        >
          <ArrowLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <span className="font-bold tracking-tight text-hospital-textMain text-base truncate">
          {title}
        </span>
      </div>

      {rightAction ??
        (onMenuClick ? (
          <button
            type="button"
            onClick={onMenuClick}
            className="p-1.5 -mr-1.5 text-hospital-textMain hover:text-brand-700 hover:bg-hospital-surface rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 shrink-0 cursor-pointer"
            aria-label={menuAriaLabel}
            aria-expanded={menuExpanded}
          >
            <Menu className="w-5 h-5" aria-hidden="true" />
          </button>
        ) : null)}
    </div>
  );
}
