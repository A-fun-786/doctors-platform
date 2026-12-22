"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import { ChevronDown, Search, Store } from "lucide-react";
import type { InventoryItem } from "@/lib/api";
import { useDismissable } from "@/hooks/useDismissable";
import {
  formatQuantity,
  INVENTORY_CATEGORIES,
  INVENTORY_UNITS,
} from "./inventoryConstants";

export interface StockIntakeItemSearchProps {
  activeItems: readonly InventoryItem[];
  selectedItemId: string;
  onSelectItem: (itemId: string) => void;
  onOpenAddItem: () => void;
}

const INPUT_CLS =
  "w-full h-10 px-3 rounded-xl border border-hospital-border bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500";
const READONLY_CLS =
  "w-full h-10 px-3 rounded-xl border border-hospital-border bg-hospital-surface/60 text-sm text-hospital-textMain focus:outline-none";
const LABEL_CLS = "block text-xs font-semibold text-hospital-textMain mb-1";

/**
 * Stitch-aligned "Search or Register Item" card for Stock Intake (Desktop & Mobile).
 */
export default function StockIntakeItemSearch({
  activeItems,
  selectedItemId,
  onSelectItem,
  onOpenAddItem,
}: StockIntakeItemSearchProps) {
  const [itemSearch, setItemSearch] = useState("");
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const comboboxRef = useRef<HTMLDivElement | null>(null);
  const closeDropdown = useCallback(() => setDropdownOpen(false), []);

  useDismissable({ isOpen: dropdownOpen, onClose: closeDropdown, containerRef: comboboxRef });

  const primaryItem = useMemo(
    () => activeItems.find((it) => it.id === selectedItemId) ?? activeItems[0] ?? null,
    [activeItems, selectedItemId]
  );

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return activeItems.slice(0, 40);
    return activeItems
      .filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          (it.sku && it.sku.toLowerCase().includes(q)) ||
          it.category.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [activeItems, itemSearch]);

  return (
    <div className="p-4 sm:p-5 rounded-xl border border-hospital-border bg-white space-y-3.5">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-200 text-brand-700 inline-flex items-center justify-center shrink-0">
          <Store className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-hospital-textMain">
            Search or Register Item
          </h3>
          <p className="text-xs text-hospital-textSubtle leading-relaxed">
            Search and select an existing item, or choose &quot;Other (Fill Item Name)&quot; to register a new product.
          </p>
        </div>
      </div>

      <div className="relative" ref={comboboxRef}>
        <label htmlFor="intake-existing-search" className={LABEL_CLS}>
          Select item (searchable)
        </label>
        <div className="relative">
          <Search
            className="w-4 h-4 text-hospital-textSubtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="intake-existing-search"
            type="search"
            value={itemSearch}
            onFocus={() => setDropdownOpen(true)}
            onChange={(e) => {
              setItemSearch(e.target.value);
              setDropdownOpen(true);
            }}
            placeholder={
              primaryItem
                ? `${primaryItem.name} (${primaryItem.sku || primaryItem.unit})`
                : "Search item name, SKU, or select Other..."
            }
            className="w-full h-10 pl-9 pr-10 rounded-xl bg-white border border-hospital-border text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="button"
            onClick={() => setDropdownOpen((o) => !o)}
            aria-label="Toggle item list"
            aria-expanded={dropdownOpen}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg inline-flex items-center justify-center text-hospital-textSubtle hover:bg-hospital-surface cursor-pointer"
          >
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {dropdownOpen && (
          <div
            role="listbox"
            aria-label="Inventory items"
            className="absolute left-0 right-0 mt-1 max-h-56 overflow-y-auto rounded-xl bg-white border border-hospital-border shadow-lg p-1 z-40 space-y-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setDropdownOpen(false);
                onOpenAddItem();
              }}
              className="w-full px-3 py-2 rounded-lg text-left text-xs font-semibold text-brand-700 hover:bg-brand-50 flex items-center justify-between cursor-pointer"
            >
              <span>Other (Fill Item Name)</span>
              <span className="text-[11px] text-hospital-textSubtle">+ New</span>
            </button>
            {filteredItems.map((it) => {
              const selected = it.id === primaryItem?.id;
              return (
                <button
                  key={it.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onSelectItem(it.id);
                    setItemSearch("");
                    setDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 cursor-pointer ${
                    selected
                      ? "bg-brand-50 text-brand-800 font-semibold"
                      : "text-hospital-textMain hover:bg-hospital-surface"
                  }`}
                >
                  <span className="truncate">
                    {it.name}{" "}
                    {it.sku && (
                      <span className="font-mono text-hospital-textSubtle">({it.sku})</span>
                    )}
                  </span>
                  <span className="text-[11px] text-hospital-textSubtle shrink-0 tabular-nums">
                    {formatQuantity(it.usable_quantity)} {it.unit}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="intake-display-name" className={LABEL_CLS}>
          Item name <span className="text-rose-600">*</span>
        </label>
        <input
          id="intake-display-name"
          type="text"
          readOnly={Boolean(primaryItem)}
          value={primaryItem?.name ?? ""}
          onClick={() => {
            if (!primaryItem) onOpenAddItem();
          }}
          placeholder="Enter item name"
          className={primaryItem ? READONLY_CLS : INPUT_CLS}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div>
          <label htmlFor="intake-display-sku" className={LABEL_CLS}>
            Item code / SKU
          </label>
          <input
            id="intake-display-sku"
            type="text"
            readOnly
            value={primaryItem?.sku ?? ""}
            placeholder="Item code / SKU"
            className={`${READONLY_CLS} font-mono`}
          />
        </div>

        <div>
          <label htmlFor="intake-display-category" className={LABEL_CLS}>
            Category
          </label>
          <select
            id="intake-display-category"
            disabled={Boolean(primaryItem)}
            value={primaryItem?.category ?? INVENTORY_CATEGORIES[0]}
            onChange={() => {}}
            className={`${READONLY_CLS} disabled:opacity-90`}
          >
            {INVENTORY_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="col-span-2 sm:col-span-1">
          <label htmlFor="intake-display-unit" className={LABEL_CLS}>
            Unit
          </label>
          <select
            id="intake-display-unit"
            disabled={Boolean(primaryItem)}
            value={primaryItem?.unit ?? INVENTORY_UNITS[0]}
            onChange={() => {}}
            className={`${READONLY_CLS} disabled:opacity-90`}
          >
            {INVENTORY_UNITS.map((unit) => (
              <option key={unit} value={unit}>
                {unit}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex items-center justify-end">
        <button
          type="button"
          onClick={onOpenAddItem}
          className="text-xs font-semibold text-brand-700 hover:text-brand-800 cursor-pointer"
        >
          + New Catalog Item
        </button>
      </div>
    </div>
  );
}
