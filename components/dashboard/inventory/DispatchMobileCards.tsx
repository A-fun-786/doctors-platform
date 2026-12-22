"use client";

import React from "react";
import { ShieldCheck } from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import Badge from "@/components/ui/Badge";
import QuantityStepper from "@/components/ui/QuantityStepper";
import SelectionDot from "@/components/ui/SelectionDot";
import {
  formatDisplayDate,
  formatQuantity,
  getStockStatusMeta,
  toNumericQuantity,
} from "./inventoryConstants";

export function isDispatchableItem(item: InventoryItem): boolean {
  return item.is_active && toNumericQuantity(item.usable_quantity) > 0;
}

export function deriveDispatchRowMeta(
  item: InventoryItem,
  selectedSet: ReadonlySet<string>,
  selectedQuantities?: Readonly<Record<string, number>>
) {
  const usable = toNumericQuantity(item.usable_quantity);
  const dispatchable = isDispatchableItem(item);
  const selected = dispatchable && selectedSet.has(item.id);
  const qtySelected = selected
    ? Math.max(0, selectedQuantities?.[item.id] ?? (usable < 1 ? usable : 1))
    : 0;
  const expiredQty = toNumericQuantity(item.expired_quantity);
  const expiringSoonQty = toNumericQuantity(item.expiring_soon_quantity);
  const statusMeta = getStockStatusMeta(item.stock_status);
  const skuLabel =
    item.sku || `${item.batch_count} batch${item.batch_count === 1 ? "" : "es"}`;
  const expText = item.nearest_expiry_date
    ? `Exp: ${formatDisplayDate(item.nearest_expiry_date)}`
    : "Exp: —";
  const hasExpiryAlert = expiringSoonQty > 0 || expiredQty > 0;

  return {
    usable,
    dispatchable,
    selected,
    qtySelected,
    expiredQty,
    expiringSoonQty,
    statusMeta,
    skuLabel,
    expText,
    hasExpiryAlert,
  };
}

export interface DispatchMobileCardsProps {
  items: InventoryItem[];
  canDispatch: boolean;
  selectedSet: ReadonlySet<string>;
  selectedQuantities?: Readonly<Record<string, number>>;
  onToggleSelect: (item: InventoryItem) => void;
  onStepQuantity?: (item: InventoryItem, delta: number) => void;
  onViewItem: (item: InventoryItem) => void;
}

/**
 * Stitch Mobile Portrait Inventory card list (< md, hidden in mobile landscape).
 * Powered by shared SelectionDot and QuantityStepper primitives.
 */
export default function DispatchMobileCards({
  items,
  canDispatch,
  selectedSet,
  selectedQuantities,
  onToggleSelect,
  onStepQuantity,
  onViewItem,
}: DispatchMobileCardsProps) {
  return (
    <div className="inv-mobile-cards md:hidden p-2.5 flex flex-col gap-2.5 bg-white">
      {items.map((item) => {
        const m = deriveDispatchRowMeta(item, selectedSet, selectedQuantities);
        const handleMobileAdd = () => {
          if (!m.dispatchable) return;
          if (onStepQuantity) onStepQuantity(item, 1);
          else onToggleSelect(item);
        };
        const handleMobileMinus = () => {
          if (!m.dispatchable) return;
          if (onStepQuantity) onStepQuantity(item, -1);
          else onToggleSelect(item);
        };

        return (
          <article
            key={item.id}
            className={`rounded-xl border p-3 transition-colors flex flex-col gap-2 ${
              canDispatch && m.selected
                ? "border-brand-300 bg-brand-50/30 shadow-2xs"
                : "border-hospital-border bg-white"
            } ${!item.is_active ? "opacity-75 bg-slate-50/70" : ""}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                {canDispatch && (
                  <SelectionDot
                    size="sm"
                    selected={m.selected}
                    disabled={!m.dispatchable}
                    ariaLabel={`Select ${item.name} for dispatch`}
                    onToggle={() => onToggleSelect(item)}
                  />
                )}
                <div className="min-w-0">
                  <div className="flex items-start gap-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => onViewItem(item)}
                      className="min-w-0 line-clamp-2 text-[13px] font-bold text-hospital-textMain hover:text-brand-700 text-left leading-snug cursor-pointer break-words"
                    >
                      {item.name}
                    </button>
                    {item.is_expiry_controlled && (
                      <ShieldCheck
                        className="w-3.5 h-3.5 mt-0.5 shrink-0 text-brand-600"
                        aria-label="Expiry controlled"
                      />
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-hospital-textSubtle">
                    <span className="px-1.5 py-0.5 rounded-md border border-hospital-border bg-hospital-surface/80 text-hospital-textMuted font-medium">
                      {item.category}
                    </span>
                    <span className="font-mono">{m.skuLabel}</span>
                    {!item.is_active && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                        Inactive
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <Badge
                variant="outline"
                className={`shrink-0 text-[11px] font-semibold px-2 py-0.5 ${m.statusMeta.badgeClassName}`}
              >
                {m.statusMeta.label}
              </Badge>
            </div>

            <div
              className={`${
                canDispatch ? "pl-8" : ""
              } pt-1.5 border-t border-hospital-border/60 flex items-center justify-between gap-2`}
            >
              <div className="flex items-center gap-1.5 text-[11px] text-hospital-textSubtle min-w-0 flex-wrap">
                <span
                  className={`font-semibold tabular-nums ${
                    m.usable <= 0 ? "text-rose-700" : "text-hospital-textMain"
                  }`}
                >
                  {formatQuantity(item.usable_quantity)} in stock
                </span>
                <span>·</span>
                <span className={m.hasExpiryAlert ? "text-rose-700 font-medium" : ""}>
                  {m.expText.replace("Exp: ", "Exp ")}
                </span>
              </div>

              <div className="shrink-0">
                {canDispatch ? (
                  !m.dispatchable ? (
                    <span className="inline-flex items-center px-3 py-1 rounded-full border border-hospital-border bg-white text-[11px] font-medium text-hospital-textSubtle">
                      {!item.is_active ? "Inactive" : "Unavailable"}
                    </span>
                  ) : (
                    <QuantityStepper
                      variant="solid"
                      addLabel="Add"
                      value={m.qtySelected}
                      displayValue={formatQuantity(m.qtySelected)}
                      min={0}
                      max={m.usable}
                      itemLabel={item.name}
                      onDecrease={handleMobileMinus}
                      onIncrease={handleMobileAdd}
                    />
                  )
                ) : (
                  <button
                    type="button"
                    onClick={() => onViewItem(item)}
                    className="h-8 px-3 rounded-lg border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface cursor-pointer"
                  >
                    View
                  </button>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}
