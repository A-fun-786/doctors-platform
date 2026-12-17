"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Package,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import {
  getInventoryItems,
  getInventorySummary,
  type DoctorMeResponse,
  type InventoryBatch,
  type InventoryCategory,
  type InventoryItem,
  type InventoryItemDetail,
  type InventoryReceiveType,
  type InventoryStockMutationResponse,
  type InventoryStockStatus,
  type InventorySummaryResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import Toast from "@/components/ui/Toast";
import AddItemModal from "./AddItemModal";
import AddStockModal from "./AddStockModal";
import InventoryItemDrawer from "./InventoryItemDrawer";
import InventoryItemsTable from "./InventoryItemsTable";
import InventorySummaryBar from "./InventorySummaryBar";
import StockAdjustmentModal from "./StockAdjustmentModal";
import { formatQuantity, INVENTORY_CATEGORIES } from "./inventoryConstants";

export interface InventoryTabProps {
  doctor?: DoctorMeResponse;
}

const DEFAULT_PAGE_SIZE = 50;
const SELECTOR_PAGE_SIZE = 100;

async function fetchAllActiveInventoryItems(): Promise<InventoryItem[]> {
  const firstPage = await getInventoryItems({
    include_inactive: false,
    page: 1,
    page_size: SELECTOR_PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(firstPage.total / SELECTOR_PAGE_SIZE));
  if (totalPages === 1) {
    return firstPage.items.filter((item) => item.is_active);
  }
  const restPages = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, idx) =>
      getInventoryItems({ include_inactive: false, page: idx + 2, page_size: SELECTOR_PAGE_SIZE })
    )
  );
  const seen = new Set<string>();
  const combined: InventoryItem[] = [];
  for (const res of [firstPage, ...restPages]) {
    for (const item of res.items) {
      if (item.is_active && !seen.has(item.id)) {
        seen.add(item.id);
        combined.push(item);
      }
    }
  }
  return combined;
}

export default function InventoryTab({ doctor: _doctor }: InventoryTabProps) {
  const [summary, setSummary] = useState<InventorySummaryResponse | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [stockSelectorItems, setStockSelectorItems] = useState<InventoryItem[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error" | "info";
  } | null>(null);

  // Filters
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<InventoryCategory | "ALL">("ALL");
  const [stockStatusFilter, setStockStatusFilter] = useState<InventoryStockStatus | "ALL">(
    "ALL"
  );
  const [showInactive, setShowInactive] = useState<boolean>(false);

  // Overlays
  const [isAddItemOpen, setIsAddItemOpen] = useState<boolean>(false);
  const [addStockState, setAddStockState] = useState<{
    item: InventoryItem | null;
    defaultType: InventoryReceiveType;
  } | null>(null);
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null);
  const [drawerRefreshSignal, setDrawerRefreshSignal] = useState<number>(0);
  const [adjustState, setAdjustState] = useState<{
    item: InventoryItemDetail;
    batches: InventoryBatch[];
    preselectedBatchId?: string | null;
  } | null>(null);

  const fetchSeqRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (message: string, type: "success" | "error" | "info" = "success") => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ message, type });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3500);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadInventoryData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setErrorMsg(null);

    try {
      const filtersApplied =
        Boolean(debouncedSearch) ||
        categoryFilter !== "ALL" ||
        stockStatusFilter !== "ALL" ||
        showInactive ||
        page > 1;

      const [summaryRes, itemsRes, selectorItems] = await Promise.all([
        getInventorySummary(),
        getInventoryItems({
          search: debouncedSearch || undefined,
          category: categoryFilter === "ALL" ? undefined : categoryFilter,
          stock_status: stockStatusFilter === "ALL" ? undefined : stockStatusFilter,
          include_inactive: showInactive,
          page,
          page_size: DEFAULT_PAGE_SIZE,
        }),
        filtersApplied ? fetchAllActiveInventoryItems() : Promise.resolve(null),
      ]);

      if (seq !== fetchSeqRef.current) return;
      setSummary(summaryRes);
      setItems(itemsRes.items);
      setTotalItems(itemsRes.total);
      if (selectorItems) {
        setStockSelectorItems(selectorItems);
      } else if (itemsRes.total > DEFAULT_PAGE_SIZE) {
        const allActive = await fetchAllActiveInventoryItems();
        if (seq !== fetchSeqRef.current) return;
        setStockSelectorItems(allActive);
      } else {
        setStockSelectorItems(itemsRes.items.filter((item) => item.is_active));
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      logger.error("Failed to fetch clinic inventory", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load clinic inventory."
      );
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [debouncedSearch, categoryFilter, stockStatusFilter, showInactive, page]);

  useEffect(() => {
    void loadInventoryData();
  }, [loadInventoryData]);

  const hasActiveFilters = useMemo(
    () =>
      Boolean(debouncedSearch) ||
      categoryFilter !== "ALL" ||
      stockStatusFilter !== "ALL" ||
      showInactive,
    [debouncedSearch, categoryFilter, stockStatusFilter, showInactive]
  );

  const handleClearFilters = () => {
    setSearchInput("");
    setDebouncedSearch("");
    setCategoryFilter("ALL");
    setStockStatusFilter("ALL");
    setShowInactive(false);
    setPage(1);
  };

  const handleToggleStockStatus = (status: InventoryStockStatus) => {
    setStockStatusFilter((prev) => (prev === status ? "ALL" : status));
    setPage(1);
  };

  const handleItemCreated = (created: InventoryItem) => {
    showToast(`${created.name} added to clinic inventory.`, "success");
    void loadInventoryData();
  };

  const handleAddInitialStock = (created: InventoryItem) => {
    setAddStockState({
      item: created,
      defaultType: "OPENING_STOCK",
    });
  };

  const handleStockMutationSuccess = (res: InventoryStockMutationResponse) => {
    showToast(
      `Stock updated for ${res.item.name} (${formatQuantity(res.item.usable_quantity)} ${res.item.unit} available).`,
      "success"
    );
    void loadInventoryData();
    if (drawerItemId && drawerItemId === res.item.id) {
      setDrawerRefreshSignal((n) => n + 1);
    }
  };

  const handleItemUpdated = (updated: InventoryItemDetail) => {
    showToast(`${updated.name} updated.`, "success");
    void loadInventoryData();
  };

  const handleItemDeleted = (deletedId: string) => {
    showToast("Inventory item deleted.", "info");
    if (drawerItemId === deletedId) {
      setDrawerItemId(null);
    }
    void loadInventoryData();
  };

  const activeItemsForStockReceipt = stockSelectorItems;

  const totalPages = Math.max(1, Math.ceil(totalItems / DEFAULT_PAGE_SIZE));

  return (
    <div className="space-y-5">
      {/* Header */}
      <Card className="p-5 bg-hospital-card border-hospital-border">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-hospital-textMain tracking-tight">
                Clinic Inventory
              </h1>
              <p className="text-xs text-hospital-textSubtle mt-0.5">
                Track medicines, consumables, batch expiries, and stock ledger movements.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setAddStockState({
                  item: activeItemsForStockReceipt[0] ?? null,
                  defaultType: "STOCK_RECEIVED",
                })
              }
              disabled={activeItemsForStockReceipt.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4 text-brand-600" aria-hidden="true" />
              <span>Add Stock</span>
            </button>
            <button
              type="button"
              onClick={() => setIsAddItemOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Item</span>
            </button>
          </div>
        </div>
      </Card>

      {errorMsg && (
        <StatusBanner
          variant="error"
          message={errorMsg}
          onDismiss={() => setErrorMsg(null)}
        />
      )}

      {/* Summary KPI Bar */}
      <InventorySummaryBar
        summary={summary}
        loading={loading}
        activeStockStatus={stockStatusFilter}
        onToggleStockStatus={handleToggleStockStatus}
      />

      {/* Filter Toolbar */}
      <Card className="p-4 bg-hospital-card border-hospital-border">
        <div className="flex flex-col lg:flex-row lg:items-center gap-3">
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search items by name, brand, generic name, or SKU..."
              aria-label="Search clinic inventory"
              className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as InventoryCategory | "ALL");
                setPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Categories</option>
              {INVENTORY_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by stock status"
              value={stockStatusFilter}
              onChange={(e) => {
                setStockStatusFilter(e.target.value as InventoryStockStatus | "ALL");
                setPage(1);
              }}
              className="h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="IN_STOCK">In Stock</option>
              <option value="LOW_STOCK">Low Stock</option>
              <option value="OUT_OF_STOCK">Out of Stock</option>
            </select>

            <label className="inline-flex items-center gap-2 h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => {
                  setShowInactive(e.target.checked);
                  setPage(1);
                }}
                className="h-4 w-4 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
              />
              <span>Show Inactive</span>
            </label>

            <button
              type="button"
              onClick={() => void loadInventoryData()}
              aria-label="Refresh inventory"
              className="h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-hospital-textMuted hover:text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer inline-flex items-center justify-center"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin text-brand-600" : ""}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </Card>

      {/* Items Table / Cards */}
      <InventoryItemsTable
        items={items}
        loading={loading}
        hasActiveFilters={hasActiveFilters}
        showInactive={showInactive}
        onClearFilters={handleClearFilters}
        onAddItem={() => setIsAddItemOpen(true)}
        onAddStock={(item) =>
          setAddStockState({ item, defaultType: "STOCK_RECEIVED" })
        }
        onViewItem={(item) => setDrawerItemId(item.id)}
      />

      {/* Pagination */}
      {totalItems > DEFAULT_PAGE_SIZE && (
        <div className="flex items-center justify-between gap-3 px-1 text-xs text-hospital-textSubtle">
          <span>
            Showing page {page} of {totalPages} ({totalItems} total items)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Modals & Drawer */}
      <AddItemModal
        isOpen={isAddItemOpen}
        onClose={() => setIsAddItemOpen(false)}
        onItemCreated={handleItemCreated}
        onAddInitialStock={handleAddInitialStock}
        onViewExistingItem={(existingId) => setDrawerItemId(existingId)}
      />

      <AddStockModal
        isOpen={Boolean(addStockState)}
        onClose={() => setAddStockState(null)}
        items={activeItemsForStockReceipt}
        preselectedItem={addStockState?.item ?? null}
        defaultTransactionType={addStockState?.defaultType ?? "STOCK_RECEIVED"}
        onSuccess={handleStockMutationSuccess}
      />

      <InventoryItemDrawer
        isOpen={Boolean(drawerItemId)}
        itemId={drawerItemId}
        refreshSignal={drawerRefreshSignal}
        onClose={() => setDrawerItemId(null)}
        onAddStock={(item) =>
          setAddStockState({ item, defaultType: "STOCK_RECEIVED" })
        }
        onAdjustBatch={(itemDetail, batch) =>
          setAdjustState({
            item: itemDetail,
            batches: itemDetail.batches,
            preselectedBatchId: batch?.id ?? null,
          })
        }
        onItemUpdated={handleItemUpdated}
        onItemDeleted={handleItemDeleted}
      />

      {adjustState && (
        <StockAdjustmentModal
          isOpen={Boolean(adjustState)}
          onClose={() => setAdjustState(null)}
          item={adjustState.item}
          batches={adjustState.batches}
          preselectedBatchId={adjustState.preselectedBatchId}
          onSuccess={handleStockMutationSuccess}
        />
      )}

      <Toast message={toast?.message ?? null} type={toast?.type ?? "success"} />
    </div>
  );
}
