"use client";

import React from "react";
import {
  AlertTriangle,
  Clock,
  Package,
  PackageX,
  Search,
} from "lucide-react";
import type {
  InventoryCategory,
  InventoryItem,
  InventorySummaryResponse,
} from "@/lib/api";
import { INVENTORY_CATEGORIES, type InventoryV2Filter } from "./types";
import {
  formatExpiryMonth,
  formatPackRuleLabel,
  getItemStatusDisplay,
  isItemExpiringSoon,
} from "./inventoryV2Utils";

const CATEGORIES: { value: InventoryCategory | ""; label: string }[] = [
  { value: "", label: "All categories" },
  ...INVENTORY_CATEGORIES.map((c) => ({ value: c, label: c })),
];

interface InventoryStockSectionProps {
  summary: InventorySummaryResponse | null;
  items: InventoryItem[];
  totalItems: number;
  page: number;
  pageSize: number;
  loading: boolean;
  activeFilter: InventoryV2Filter;
  categoryFilter: InventoryCategory | "";
  searchQuery: string;
  isOwner: boolean;
  canDispatch: boolean;
  onFilterChange: (next: InventoryV2Filter) => void;
  onCategoryChange: (next: InventoryCategory | "") => void;
  onSearchChange: (q: string) => void;
  onPageChange: (nextPage: number) => void;
  onAddStockClick: (item: InventoryItem) => void;
  onDispatchClick: (item: InventoryItem) => void;
  onSelectItem: (item: InventoryItem) => void;
}

export default function InventoryStockSection({
  summary,
  items,
  totalItems,
  page,
  pageSize,
  loading,
  activeFilter,
  categoryFilter,
  searchQuery,
  isOwner,
  canDispatch,
  onFilterChange,
  onCategoryChange,
  onSearchChange,
  onPageChange,
  onAddStockClick,
  onDispatchClick,
  onSelectItem,
}: InventoryStockSectionProps) {
  const stats: {
    id: InventoryV2Filter;
    label: string;
    value: number;
    icoClass: string;
    Icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      id: "",
      label: "All items",
      value: summary?.total_items ?? totalItems,
      icoClass: "brand",
      Icon: Package,
    },
    {
      id: "soon",
      label: "Expiring soon",
      value: summary?.expiring_soon_count ?? 0,
      icoClass: "warn",
      Icon: Clock,
    },
    {
      id: "low",
      label: "Running low",
      value: summary?.low_stock_count ?? 0,
      icoClass: "warn",
      Icon: AlertTriangle,
    },
    {
      id: "out",
      label: "Finished",
      value: summary?.out_of_stock_count ?? 0,
      icoClass: "bad",
      Icon: PackageX,
    },
  ];

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  return (
    <div className="inv2-section">
      <div className="inv2-stats">
        {stats.map(({ id, label, value, icoClass, Icon }) => (
          <button
            key={id || "all"}
            type="button"
            className={id && activeFilter === id ? "on" : ""}
            onClick={() => onFilterChange(activeFilter === id ? "" : id)}
          >
            <span className="inv2-stat-lbl">
              <span className={`inv2-stat-ico ${icoClass}`}>
                <Icon className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">{label}</span>
            </span>
            <b>{value}</b>
          </button>
        ))}
      </div>

      <div className="inv2-filterbar">
        <div className="inv2-search-wrap">
          <Search className="inv2-search-ico w-4 h-4" />
          <input
            type="search"
            className="inv2-search"
            placeholder="Search medicine name, salt, or brand..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>

        <select
          aria-label="Filter by category"
          className="inv2-select"
          value={categoryFilter}
          onChange={(e) =>
            onCategoryChange(e.target.value as InventoryCategory | "")
          }
        >
          {CATEGORIES.map((c) => (
            <option key={c.value || "all"} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </div>

      <div className="inv2-list">
        <div className="inv2-row head">
          <span className="name">Medicine</span>
          <span className="batch">Expiry</span>
          <span className="stock">In Stock</span>
          <span className="qty">
            {isOwner ? "Add Stock" : canDispatch ? "Give / Sell" : "Details"}
          </span>
          <span
            className="inv2-st"
            style={{
              background: "transparent",
              border: 0,
              color: "inherit",
              padding: 0,
            }}
          >
            Status
          </span>
        </div>

        {loading ? (
          <div style={{ padding: 24, textAlign: "center", color: "var(--inv2-mute)" }}>
            Loading inventory items...
          </div>
        ) : items.length === 0 ? (
          <div
            style={{
              padding: 24,
              color: "var(--inv2-mute)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span>No items match your current filters.</span>
            {(activeFilter || categoryFilter || searchQuery) && (
              <button
                type="button"
                className="inv2-btn"
                onClick={() => {
                  onFilterChange("");
                  onCategoryChange("");
                  onSearchChange("");
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          items.map((item) => {
            const st = getItemStatusDisplay(item);
            const soon = isItemExpiringSoon(item);
            const avail = Number(item.usable_quantity) || 0;
            const threshold = Math.max(1, Number(item.min_stock_threshold) || 10);
            const fillPct =
              avail <= 0
                ? 0
                : Math.min(100, Math.max(10, Math.round((avail / (threshold * 2)) * 100)));
            const packLabel = formatPackRuleLabel(item);

            return (
              <div
                key={item.id}
                className="inv2-row"
                onClick={() => onSelectItem(item)}
                style={{ cursor: "pointer" }}
              >
                <div className="name">
                  <div className="truncate">{item.name}</div>
                  <small className="truncate">
                    {item.sku ? `${item.sku} \u00b7 ` : ""}
                    {item.category}
                    {packLabel ? ` \u00b7 ${packLabel}` : ""}
                  </small>
                </div>

                <div className="batch">
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>
                    {item.batch_count > 0
                      ? `${item.batch_count} ${item.batch_count === 1 ? "batch" : "batches"}`
                      : "No batches"}
                  </span>
                  <span className={`inv2-exp-pill${soon ? " soon" : ""}`}>
                    Exp {formatExpiryMonth(item.nearest_expiry_date)}
                  </span>
                </div>

                <div className="stock">
                  <span>
                    {item.usable_quantity} {item.unit}
                  </span>
                  <div className="inv2-meter" aria-hidden="true">
                    <div
                      className={`inv2-meter-fill${st.variant ? ` ${st.variant}` : ""}`}
                      style={{ width: `${fillPct}%` }}
                    />
                  </div>
                </div>

                <div className="qty" onClick={(e) => e.stopPropagation()}>
                  {isOwner ? (
                    <button type="button" onClick={() => onAddStockClick(item)}>
                      + Add stock
                    </button>
                  ) : canDispatch ? (
                    <button
                      type="button"
                      disabled={avail <= 0}
                      onClick={() => onDispatchClick(item)}
                    >
                      Give / Sell
                    </button>
                  ) : (
                    <button type="button" onClick={() => onSelectItem(item)}>
                      View
                    </button>
                  )}
                </div>

                <span className={`inv2-st${st.variant ? ` ${st.variant}` : ""}`}>
                  {st.label}
                </span>
              </div>
            );
          })
        )}

        {totalPages > 1 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "10px 16px",
              borderTop: "1px solid var(--inv2-line)",
              background: "var(--inv2-bg)",
            }}
          >
            <span style={{ fontSize: 12, color: "var(--inv2-mute)" }}>
              Page {page} of {totalPages} ({totalItems} items)
            </span>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="inv2-btn"
                disabled={page <= 1}
                onClick={() => onPageChange(page - 1)}
              >
                Prev
              </button>
              <button
                type="button"
                className="inv2-btn"
                disabled={page >= totalPages}
                onClick={() => onPageChange(page + 1)}
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
