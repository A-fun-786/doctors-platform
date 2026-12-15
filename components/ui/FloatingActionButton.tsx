"use client";

import React from "react";
import { Plus } from "lucide-react";

export interface FloatingActionButtonProps {
  onClick: () => void;
  ariaLabel: string;
  title?: string;
  icon?: React.ReactNode;
  className?: string;
}

/** Reusable bottom-right floating action button for primary mobile actions. */
export function FloatingActionButton({
  onClick,
  ariaLabel,
  title,
  icon,
  className = "",
}: FloatingActionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      title={title ?? ariaLabel}
      className={`fixed bottom-5 right-5 z-30 w-14 h-14 rounded-full bg-brand-700 hover:bg-brand-800 active:scale-95 text-white shadow-lg shadow-brand-900/25 flex items-center justify-center transition-all cursor-pointer ${className}`}
    >
      {icon ?? <Plus className="w-6 h-6" aria-hidden="true" />}
    </button>
  );
}
