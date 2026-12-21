"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Package, Search } from "lucide-react";
import {
  canDispatchInventory, dispatchInventoryStock, getInventoryItem, getInventoryItems, getInventorySummary, isInventoryOwner,
  type DoctorMeResponse, type InventoryBatch, type InventoryCategory, type InventoryDispatchResponse,
  type InventoryItem, type InventoryItemDetail, type InventoryReceiveType,
  type InventoryStockMutationResponse, type InventoryStockStatus, type InventorySummaryResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { Card } from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import Toast from "@/components/ui/Toast";
import AddItemModal from "./AddItemModal";
import AddStockModal from "./AddStockModal";
import DispatchConfirmModal from "./DispatchConfirmModal";
import DispatchItemsTable from "./DispatchItemsTable";
import DispatchSelectionBar from "./DispatchSelectionBar";
import InventoryHistoryTab from "./InventoryHistoryTab";
import InventoryItemDrawer from "./InventoryItemDrawer";
import InventorySummaryBar from "./InventorySummaryBar";
import StockAdjustmentModal from "./StockAdjustmentModal";
import StockIntakeTab from "./StockIntakeTab";
import { formatQuantity, generateIdempotencyKey, INVENTORY_CATEGORIES, toNumericQuantity } from "./inventoryConstants";
import { INVENTORY_WORKSPACE_TABS, type InventoryWorkspaceTabId } from "./inventoryDispatchUtils";

export interface InventoryTabProps {
  doctor?: DoctorMeResponse;
}

const DEFAULT_PAGE_SIZE = 50;
const SELECTOR_PAGE_SIZE = 100;
const POLL_INTERVAL_MS = 10_000;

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

function pruneSelectedItems(prev: InventoryItem[], freshById: Map<string, InventoryItem>): InventoryItem[] {
  if (prev.length === 0) return prev;
  const next: InventoryItem[] = [];
  let changed = false;
  for (const sel of prev) {
    const fresh = freshById.get(sel.id);
    if (!fresh || !fresh.is_active || toNumericQuantity(fresh.usable_quantity) <= 0) {
      changed = true;
      continue;
    }
    if (fresh !== sel) changed = true;
    next.push(fresh);
  }
  return changed ? next : prev;
}

export default function InventoryTab({ doctor }: InventoryTabProps) {
  const isOwner = isInventoryOwner(doctor);
  const canDispatch = canDispatchInventory(doctor);
  const visibleTabs = useMemo(() => INVENTORY_WORKSPACE_TABS.filter((tab) => !tab.ownerOnly || isOwner), [isOwner]);
  const [activeTab, setActiveTab] = useState<InventoryWorkspaceTabId>("dispatch");
  const effectiveTab: InventoryWorkspaceTabId = activeTab === "intake" && !isOwner ? "dispatch" : activeTab;

  const [summary, setSummary] = useState<InventorySummaryResponse | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [stockSelectorItems, setStockSelectorItems] = useState<InventoryItem[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<InventoryCategory | "ALL">("ALL");
  const [stockStatusFilter, setStockStatusFilter] = useState<InventoryStockStatus | "ALL">("ALL");
  const [selectedItems, setSelectedItems] = useState<InventoryItem[]>([]);
  const [deductingItemIds, setDeductingItemIds] = useState<string[]>([]);
  const [dispatchModalState, setDispatchModalState] = useState<{ items: InventoryItem[]; fromQueue: boolean } | null>(null);
  const [isAddItemOpen, setIsAddItemOpen] = useState<boolean>(false);
  const [addStockState, setAddStockState] = useState<{ item: InventoryItem | null; defaultType: InventoryReceiveType } | null>(null);
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null);
  const [drawerRefreshSignal, setDrawerRefreshSignal] = useState<number>(0);
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState<number>(0);
  const [adjustState, setAdjustState] = useState<{ item: InventoryItemDetail; batches: InventoryBatch[]; preselectedBatchId?: string | null } | null>(null);

  const fetchSeqRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadInventorySilentRef = useRef<() => void>(() => {});
  const deductingSetRef = useRef<Set<string>>(new Set());
  const selectedItemsRef = useRef<InventoryItem[]>([]);
  selectedItemsRef.current = selectedItems;
  const selectedItemIds = useMemo(() => selectedItems.map((item) => item.id), [selectedItems]);

  const showToast = useCallback((message: string, type: "success" | "error" | "info" = "success") => {
    if (toastTimerRef.current !== null) globalThis.clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = globalThis.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => () => { if (toastTimerRef.current !== null) globalThis.clearTimeout(toastTimerRef.current); }, []);

  useEffect(() => {
    if (!isOwner) {
      if (activeTab === "intake") setActiveTab("dispatch");
      setIsAddItemOpen(false); setAddStockState(null); setAdjustState(null);
    }
    if (!canDispatch) {
      setSelectedItems([]); setDispatchModalState(null);
    }
  }, [isOwner, canDispatch, activeTab]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = globalThis.setTimeout(() => { setDebouncedSearch(trimmed); setPage(1); }, 250);
    return () => globalThis.clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const loadInventoryData = useCallback(async (options?: { silent?: boolean }) => {
    const silent = options?.silent ?? false;
    const seq = ++fetchSeqRef.current;
    if (!silent) { setLoading(true); setErrorMsg(null); }
    try {
      const needsAllActive = isOwner || (canDispatch && selectedItemsRef.current.length > 0);
      const filtersApplied = Boolean(debouncedSearch) || categoryFilter !== "ALL" || stockStatusFilter !== "ALL" || page > 1;
      const [summaryRes, itemsRes, selectorItems] = await Promise.all([
        getInventorySummary(),
        getInventoryItems({
          search: debouncedSearch || undefined,
          category: categoryFilter === "ALL" ? undefined : categoryFilter,
          stock_status: stockStatusFilter === "ALL" ? undefined : stockStatusFilter,
          include_inactive: false, page, page_size: DEFAULT_PAGE_SIZE,
        }),
        needsAllActive && filtersApplied ? fetchAllActiveInventoryItems() : Promise.resolve(null),
      ]);
      if (seq !== fetchSeqRef.current) return;

      let nextSelectorItems: InventoryItem[];
      if (!needsAllActive) {
        nextSelectorItems = [];
      } else if (selectorItems) {
        nextSelectorItems = selectorItems;
      } else if (itemsRes.total > DEFAULT_PAGE_SIZE) {
        const allActive = await fetchAllActiveInventoryItems();
        if (seq !== fetchSeqRef.current) return;
        nextSelectorItems = allActive;
      } else {
        nextSelectorItems = itemsRes.items.filter((item) => item.is_active);
      }

      const freshById = new Map<string, InventoryItem>();
      for (const item of nextSelectorItems) freshById.set(item.id, item);
      for (const item of itemsRes.items) freshById.set(item.id, item);

      setSummary(summaryRes);
      setItems(itemsRes.items);
      setTotalItems(itemsRes.total);
      setStockSelectorItems(nextSelectorItems);
      setSelectedItems((prev) => pruneSelectedItems(prev, freshById));
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (silent) { logger.warn("InventoryTab", "Background inventory poll failed", { error: err instanceof Error ? err.message : String(err) }); }
      else {
        logger.error("Failed to fetch clinic inventory", err);
        setErrorMsg(err instanceof Error ? err.message : "Failed to load clinic inventory.");
      }
    } finally {
      if (seq === fetchSeqRef.current) setLoading((prev) => (prev ? false : prev));
    }
  }, [debouncedSearch, categoryFilter, stockStatusFilter, page, isOwner, canDispatch]);

  useEffect(() => { void loadInventoryData(); }, [loadInventoryData]);
  useEffect(() => { loadInventorySilentRef.current = () => { void loadInventoryData({ silent: true }); }; }, [loadInventoryData]);

  useEffect(() => {
    const isVisible = () => typeof document === "undefined" || document.visibilityState === "visible";
    const timerId = globalThis.setInterval(() => { if (isVisible()) loadInventorySilentRef.current(); }, POLL_INTERVAL_MS);
    const onVisibility = () => { if (typeof document !== "undefined" && document.visibilityState === "visible") loadInventorySilentRef.current(); };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") document.addEventListener("visibilitychange", onVisibility);
    return () => {
      globalThis.clearInterval(timerId);
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const hasActiveFilters = useMemo(
    () => Boolean(debouncedSearch) || categoryFilter !== "ALL" || stockStatusFilter !== "ALL",
    [debouncedSearch, categoryFilter, stockStatusFilter]
  );

  const handleClearFilters = () => { setSearchInput(""); setDebouncedSearch(""); setCategoryFilter("ALL"); setStockStatusFilter("ALL"); setPage(1); };

  const triggerPostMutationRefresh = useCallback((message: string, affectedItemIds?: readonly string[], refreshHistory = true) => {
    showToast(message, "success");
    void loadInventoryData({ silent: true });
    if (refreshHistory) setHistoryRefreshSignal((n) => n + 1);
    if (drawerItemId && (!affectedItemIds || affectedItemIds.includes(drawerItemId))) setDrawerRefreshSignal((n) => n + 1);
  }, [drawerItemId, loadInventoryData, showToast]);

  const handleToggleSelect = useCallback((item: InventoryItem) => {
    if (!canDispatch) return;
    setSelectedItems((prev) => {
      if (prev.some((entry) => entry.id === item.id)) return prev.filter((entry) => entry.id !== item.id);
      if (!item.is_active || toNumericQuantity(item.usable_quantity) <= 0) return prev;
      return [...prev, item];
    });
  }, [canDispatch]);

  const handleQuickDeduct = useCallback(async (item: InventoryItem) => {
    if (!canDispatch || !item.is_active || toNumericQuantity(item.usable_quantity) < 1) return;
    if (deductingSetRef.current.has(item.id)) return;
    deductingSetRef.current.add(item.id);
    setDeductingItemIds(Array.from(deductingSetRef.current));
    try {
      await dispatchInventoryStock(
        { items: [{ item_id: item.id, quantity: 1 }] },
        generateIdempotencyKey()
      );
      triggerPostMutationRefresh(`Deducted 1 ${item.unit} of ${item.name}.`, [item.id], true);
    } catch (err) {
      logger.error("Failed to quick-deduct 1 inventory unit", err);
      showToast(err instanceof Error ? err.message : "Failed to deduct stock.", "error");
      void loadInventoryData({ silent: true });
    } finally {
      deductingSetRef.current.delete(item.id);
      setDeductingItemIds(Array.from(deductingSetRef.current));
    }
  }, [canDispatch, loadInventoryData, showToast, triggerPostMutationRefresh]);

  const handleDispatchSuccess = useCallback((res: InventoryDispatchResponse) => {
    const count = res.items?.length ?? 0;
    if (dispatchModalState?.fromQueue) setSelectedItems([]);
    setDispatchModalState(null);
    triggerPostMutationRefresh(count === 1 ? `Dispatched ${res.items[0].name}.` : `Dispatched ${count} inventory items.`, res.items?.map((it) => it.id), true);
  }, [dispatchModalState, triggerPostMutationRefresh]);

  const handleStockIntakeSuccess = useCallback((responses: InventoryStockMutationResponse[]) => {
    const count = responses.length;
    triggerPostMutationRefresh(
      count === 1 ? `Stock received for ${responses[0].item.name} (${formatQuantity(responses[0].item.usable_quantity)} ${responses[0].item.unit} available).` : `Stock received for ${count} batches.`,
      responses.map((r) => r.item.id), true
    );
  }, [triggerPostMutationRefresh]);

  const handleOpenWriteOff = useCallback(async (item: InventoryItem) => {
    if (!isOwner) return;
    try {
      const detail = await getInventoryItem(item.id);
      setAdjustState({ item: detail, batches: detail.batches, preselectedBatchId: null });
    } catch (err) {
      logger.error("Failed to load item batches for write-off", err);
      showToast(err instanceof Error ? err.message : "Failed to load item batches.", "error");
    }
  }, [isOwner, showToast]);

  const handleStockMutationSuccess = (res: InventoryStockMutationResponse) => {
    triggerPostMutationRefresh(`Stock updated for ${res.item.name} (${formatQuantity(res.item.usable_quantity)} ${res.item.unit} available).`, [res.item.id], true);
  };

  const handleItemDeleted = (deletedId: string) => {
    showToast("Inventory item deleted.", "info");
    if (drawerItemId === deletedId) setDrawerItemId(null);
    void loadInventoryData({ silent: true });
    setHistoryRefreshSignal((n) => n + 1);
  };

  const handleTransactionsUpdated = useCallback(() => {
    triggerPostMutationRefresh("Inventory ledger updated.", undefined, false);
  }, [triggerPostMutationRefresh]);

  const totalPages = Math.max(1, Math.ceil(totalItems / DEFAULT_PAGE_SIZE));
  const selectCls = "w-full sm:w-auto h-10 pl-3.5 pr-9 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain appearance-none cursor-pointer focus:outline-none focus:ring-2 focus:ring-brand-500";

  return (
    <div className="space-y-5">
      <Card className="p-5 bg-hospital-card border-hospital-border">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-brand-50 text-brand-700 border border-brand-100 flex items-center justify-center shrink-0">
              <Package className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-hospital-textMain tracking-tight">Clinic Inventory</h1>
              <p className="text-xs text-hospital-textSubtle mt-0.5">Track medicines, consumables, batch expiries, and stock ledger movements.</p>
            </div>
          </div>
          <div role="tablist" aria-label="Inventory workspace tabs" className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-hospital-border bg-hospital-surface p-1 self-start md:self-auto">
            {visibleTabs.map((tab) => {
              const active = effectiveTab === tab.id;
              return (
                <button
                  key={tab.id} type="button" role="tab" aria-selected={active} onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${active ? "bg-brand-600 text-white shadow-xs" : "text-hospital-textMuted hover:text-hospital-textMain hover:bg-white"}`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      {effectiveTab === "dispatch" && (
        <>
          <InventorySummaryBar summary={summary} loading={loading} activeStockStatus={stockStatusFilter} onToggleStockStatus={(s) => { setStockStatusFilter((prev) => (prev === s ? "ALL" : s)); setPage(1); }} />

          <Card className="p-4 bg-hospital-card border-hospital-border">
            <div className="flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-hospital-textSubtle absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                <input
                  type="text" value={searchInput} onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search items by name, brand, generic name, or SKU..." aria-label="Search clinic inventory"
                  className="w-full h-10 pl-10 pr-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative inline-flex items-center w-full sm:w-auto">
                  <select aria-label="Filter by category" value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value as InventoryCategory | "ALL"); setPage(1); }} className={selectCls}>
                    <option value="ALL">All Categories</option>
                    {INVENTORY_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                  <ChevronDown className="w-4 h-4 text-hospital-textSubtle absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                </div>
                <div className="relative inline-flex items-center w-full sm:w-auto">
                  <select aria-label="Filter by stock status" value={stockStatusFilter} onChange={(e) => { setStockStatusFilter(e.target.value as InventoryStockStatus | "ALL"); setPage(1); }} className={selectCls}>
                    <option value="ALL">All Statuses</option>
                    <option value="IN_STOCK">In Stock</option>
                    <option value="LOW_STOCK">Low Stock</option>
                    <option value="OUT_OF_STOCK">Out of Stock</option>
                  </select>
                  <ChevronDown className="w-4 h-4 text-hospital-textSubtle absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
                </div>
              </div>
            </div>
          </Card>

          <DispatchItemsTable
            items={items} loading={loading} hasActiveFilters={hasActiveFilters}
            canDispatch={canDispatch} selectedItemIds={selectedItemIds} deductingItemIds={deductingItemIds}
            onToggleSelect={handleToggleSelect} onQuickDeduct={(item) => { void handleQuickDeduct(item); }}
            onViewItem={(item) => setDrawerItemId(item.id)} onClearFilters={handleClearFilters}
          />

          {totalItems > DEFAULT_PAGE_SIZE && (
            <div className="flex items-center justify-between gap-3 px-1 text-xs text-hospital-textSubtle">
              <span>Showing page {page} of {totalPages} ({totalItems} total items)</span>
              <div className="flex items-center gap-2">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer">
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" /><span>Prev</span>
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white font-semibold text-hospital-textMain disabled:opacity-45 cursor-pointer">
                  <span>Next</span><ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {canDispatch && (
            <DispatchSelectionBar canDispatch={canDispatch} selectedItems={selectedItems} onClear={() => setSelectedItems([])} onProceed={() => setDispatchModalState({ items: selectedItems, fromQueue: true })} />
          )}
        </>
      )}

      {isOwner && effectiveTab === "intake" && (
        <StockIntakeTab items={stockSelectorItems} loading={loading} onOpenAddItem={() => setIsAddItemOpen(true)} onOpenWriteOff={(item) => void handleOpenWriteOff(item)} onStockReceived={handleStockIntakeSuccess} />
      )}

      {effectiveTab === "history" && (
        <InventoryHistoryTab doctor={doctor} canDispatch={canDispatch} refreshSignal={historyRefreshSignal} onTransactionsUpdated={handleTransactionsUpdated} />
      )}

      {isOwner && (
        <>
          <AddItemModal
            isOpen={isAddItemOpen} onClose={() => setIsAddItemOpen(false)}
            onItemCreated={(created) => { showToast(`${created.name} added to clinic inventory.`, "success"); void loadInventoryData({ silent: true }); }}
            onAddInitialStock={(created) => setAddStockState({ item: created, defaultType: "OPENING_STOCK" })}
            onViewExistingItem={(existingId) => setDrawerItemId(existingId)}
          />
          <AddStockModal
            isOpen={Boolean(addStockState)} onClose={() => setAddStockState(null)} items={stockSelectorItems}
            preselectedItem={addStockState?.item ?? null} defaultTransactionType={addStockState?.defaultType ?? "STOCK_RECEIVED"}
            onSuccess={handleStockMutationSuccess}
          />
          {adjustState && (
            <StockAdjustmentModal
              isOpen={Boolean(adjustState)} onClose={() => setAdjustState(null)} item={adjustState.item}
              batches={adjustState.batches} preselectedBatchId={adjustState.preselectedBatchId} onSuccess={handleStockMutationSuccess}
            />
          )}
        </>
      )}

      {canDispatch && (
        <DispatchConfirmModal isOpen={Boolean(dispatchModalState)} onClose={() => setDispatchModalState(null)} items={dispatchModalState?.items ?? []} onSuccess={handleDispatchSuccess} />
      )}

      <InventoryItemDrawer
        isOpen={Boolean(drawerItemId)} itemId={drawerItemId} isOwner={isOwner} refreshSignal={drawerRefreshSignal} onClose={() => setDrawerItemId(null)}
        onAddStock={(item) => { if (isOwner) setAddStockState({ item, defaultType: "STOCK_RECEIVED" }); }}
        onAdjustBatch={(itemDetail, batch) => { if (isOwner) setAdjustState({ item: itemDetail, batches: itemDetail.batches, preselectedBatchId: batch?.id ?? null }); }}
        onItemUpdated={(updated) => { showToast(`${updated.name} updated.`, "success"); void loadInventoryData({ silent: true }); }}
        onItemDeleted={handleItemDeleted}
      />

      <Toast message={toast?.message ?? null} type={toast?.type ?? "success"} />
    </div>
  );
}
