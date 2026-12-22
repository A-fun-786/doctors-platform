"use client";

import React from "react";
import { ArrowRight, ShoppingCart } from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import { formatQuantity, toNumericQuantity } from "./inventoryConstants";
import { fromMilliUnits, toMilliUnits } from "./inventoryDispatchUtils";

export interface DispatchSelectionBarProps {
  canDispatch: boolean;
  selectedItems: readonly InventoryItem[];
  selectedQuantities?: Readonly<Record<string, number>>;
  onClear: () => void;
  onProceed: () => void;
}

/**
 * Sticky shopping-cart style selection bar matching Stitch across all 5 viewports.
 */
export default function DispatchSelectionBar({
  canDispatch,
  selectedItems,
  selectedQuantities,
  onClear,
  onProceed,
}: DispatchSelectionBarProps) {
  if (!canDispatch || selectedItems.length === 0) {
    return null;
  }

  const count = selectedItems.length;
  const totalUnitsMilli = selectedItems.reduce((sum, item) => {
    const usable = toNumericQuantity(item.usable_quantity);
    const defaultQty = usable > 0 && usable < 1 ? usable : 1;
    const raw = selectedQuantities?.[item.id] ?? defaultQty;
    return sum + toMilliUnits(raw);
  }, 0);
  const totalUnits = fromMilliUnits(totalUnitsMilli);

  return (
    <section
      role="region"
      aria-label="Dispatch Selection"
      className="sticky bottom-3 z-30 rounded-2xl border border-hospital-border bg-white/95 backdrop-blur-md px-3.5 sm:px-4 py-2.5 sm:py-3 shadow-sm flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          aria-label="Selected cart items"
          className="relative inline-flex items-center justify-center w-10 h-10 rounded-xl bg-brand-50 border border-brand-200 text-brand-700 shrink-0"
        >
          <ShoppingCart className="w-5 h-5" aria-hidden="true" />
          <span className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1 rounded-full bg-brand-700 text-white text-[11px] font-bold tabular-nums inline-flex items-center justify-center ring-2 ring-white">
            {formatQuantity(totalUnits)}
          </span>
        </div>

        <div className="min-w-0 sm:sr-only">
          <p className="text-xs font-bold text-hospital-textMain truncate tabular-nums">
            {count} {count === 1 ? "item" : "items"} · {formatQuantity(totalUnits)}{" "}
            {totalUnits === 1 ? "unit" : "units"}
          </p>
          <p className="text-[11px] text-hospital-textSubtle truncate">
            Ready to dispatch
          </p>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onClear}
          className="h-9 sm:h-10 px-3 sm:px-4 rounded-xl border border-hospital-border bg-white hover:bg-hospital-surface text-xs font-semibold text-hospital-textMuted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors cursor-pointer"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={onProceed}
          className="inline-flex items-center justify-center gap-1.5 h-9 sm:h-10 px-3.5 sm:px-5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-xs font-semibold shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 transition-colors cursor-pointer"
        >
          <span className="sm:hidden">Checkout</span>
          <span className="hidden sm:inline">Confirm</span>
          <ArrowRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
