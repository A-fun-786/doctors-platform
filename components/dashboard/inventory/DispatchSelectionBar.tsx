"use client";

import React from "react";
import { ArrowRight, PackageCheck, X } from "lucide-react";
import type { InventoryItem } from "@/lib/api";

export interface DispatchSelectionBarProps {
  canDispatch: boolean;
  selectedItems: readonly InventoryItem[];
  onClear: () => void;
  onProceed: () => void;
}

export default function DispatchSelectionBar({
  canDispatch,
  selectedItems,
  onClear,
  onProceed,
}: DispatchSelectionBarProps) {
  if (!canDispatch || selectedItems.length === 0) {
    return null;
  }

  const count = selectedItems.length;
  const countLabel = `${count} ${count === 1 ? "item" : "items"} selected`;
  const previewNames = selectedItems.map((item) => item.name).join(", ");

  return (
    <div
      role="region"
      aria-label="Selected items for dispatch"
      className="sticky bottom-4 z-30 rounded-2xl border border-brand-200 bg-hospital-card/95 backdrop-blur-xs px-4 py-3 shadow-lg flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 border border-brand-200">
          <PackageCheck className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-bold text-hospital-textMain">{countLabel}</p>
          <p className="text-xs text-hospital-textSubtle truncate">
            {previewNames}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 shrink-0">
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Clear</span>
        </button>
        <button
          type="button"
          onClick={onProceed}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors shadow-xs cursor-pointer"
        >
          <span>Enter Quantities &amp; Dispatch</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
