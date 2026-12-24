"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  canDispatchInventory, getInventoryItem, getInventoryItems, getInventorySummary, isInventoryOwner,
  type DoctorMeResponse, type InventoryBatch, type InventoryCategory, type InventoryDispatchResponse,
  type InventoryItem, type InventoryItemDetail, type InventoryReceiveType,
  type InventoryStockMutationResponse, type InventoryStockStatus, type InventorySummaryResponse,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import StatusBanner from "@/components/ui/StatusBanner";
import Toast from "@/components/ui/Toast";
import AddItemModal from "./AddItemModal";
import AddStockModal from "./AddStockModal";
import DispatchConfirmModal from "./DispatchConfirmModal";
import DispatchDetailsSubview from "./DispatchDetailsSubview";
import DispatchItemsTable from "./DispatchItemsTable";
import DispatchSelectionBar from "./DispatchSelectionBar";
import InventoryFilterPopover from "./InventoryFilterPopover";
import InventoryHistoryTab from "./InventoryHistoryTab";
import InventoryItemDrawer from "./InventoryItemDrawer";
import InventoryMobileFab from "./InventoryMobileFab";
import InventorySummaryBar from "./InventorySummaryBar";
import StockAdjustmentModal from "./StockAdjustmentModal";
import StockIntakeTab from "./StockIntakeTab";
import { formatQuantity, toNumericQuantity } from "./inventoryConstants";
import { fromMilliUnits, INVENTORY_WORKSPACE_TABS, MILLI_FACTOR, pruneSelectedItems, pruneSelectedQuantities, toMilliUnits, type InventoryWorkspaceTabId } from "./inventoryDispatchUtils";

export interface InventoryTabProps {
  doctor?: DoctorMeResponse;
  activeSubTab?: InventoryWorkspaceTabId;
  onSubTabChange?: (nextTab: InventoryWorkspaceTabId) => void;
}

const DEFAULT_PAGE_SIZE = 50;
const SELECTOR_PAGE_SIZE = 100;
const POLL_INTERVAL_MS = 10_000;
const EMPTY_SELECTION: { items: InventoryItem[]; quantities: Record<string, number> } = { items: [], quantities: {} };

async function fetchAllActiveInventoryItems(): Promise<InventoryItem[]> {
  const firstPage = await getInventoryItems({ include_inactive: false, page: 1, page_size: SELECTOR_PAGE_SIZE });
  const totalPages = Math.max(1, Math.ceil(firstPage.total / SELECTOR_PAGE_SIZE));
  if (totalPages === 1) return firstPage.items.filter((item) => item.is_active);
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

export default function InventoryTab({ doctor, activeSubTab, onSubTabChange }: InventoryTabProps) {
  const isOwner = isInventoryOwner(doctor);
  const canDispatch = canDispatchInventory(doctor);
  const visibleTabs = useMemo(() => INVENTORY_WORKSPACE_TABS.filter((tab) => !tab.ownerOnly || isOwner), [isOwner]);
  const [internalTab, setInternalTab] = useState<InventoryWorkspaceTabId>("dispatch");
  const isControlled = activeSubTab !== undefined;
  const activeTab: InventoryWorkspaceTabId = isControlled ? activeSubTab : internalTab;
  const setActiveTab = useCallback((nextTab: InventoryWorkspaceTabId) => {
    if (nextTab !== "dispatch") setShowDispatchDetails(false);
    if (!isControlled) setInternalTab(nextTab);
    onSubTabChange?.(nextTab);
  }, [isControlled, onSubTabChange]);
  const effectiveTab: InventoryWorkspaceTabId = activeTab === "intake" && !isOwner ? "dispatch" : activeTab;

  const [summary, setSummary] = useState<InventorySummaryResponse | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [stockSelectorItems, setStockSelectorItems] = useState<InventoryItem[]>([]);
  const [totalItems, setTotalItems] = useState<number>(0);
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedSearch, setDebouncedSearch] = useState<string>("");
  const [categoryFilter, setCategoryFilter] = useState<InventoryCategory | "ALL">("ALL");
  const [stockStatusFilter, setStockStatusFilter] = useState<InventoryStockStatus | "ALL">("ALL");
  const [showInactive, setShowInactive] = useState<boolean>(false);

  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const { items: selectedItems, quantities: selectedQuantities } = selection;
  const [showDispatchDetails, setShowDispatchDetails] = useState<boolean>(false);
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
  const selectedItemsRef = useRef<InventoryItem[]>([]);
  selectedItemsRef.current = selectedItems;
  const selectedItemIds = useMemo(() => selectedItems.map((item) => item.id), [selectedItems]);

  const showToast = useCallback((message: string, type: "success" | "error" | "info" = "success") => {
    if (toastTimerRef.current !== null) globalThis.clearTimeout(toastTimerRef.current);
    setToast({ message, type });
    toastTimerRef.current = globalThis.setTimeout(() => setToast(null), 3500);
  }, []);

  useEffect(() => () => { if (toastTimerRef.current !== null) globalThis.clearTimeout(toastTimerRef.current); }, []);

  useEffect(() => { if (effectiveTab !== "dispatch") setShowDispatchDetails(false); }, [effectiveTab]);

  useEffect(() => {
    if (!isOwner) {
      if (activeTab === "intake") setActiveTab("dispatch");
      setIsAddItemOpen(false); setAddStockState(null); setAdjustState(null);
    }
    if (!canDispatch) {
      setSelection((prev) => (prev.items.length === 0 && Object.keys(prev.quantities).length === 0 ? prev : EMPTY_SELECTION));
      setShowDispatchDetails(false); setDispatchModalState(null);
    }
  }, [isOwner, canDispatch, activeTab, setActiveTab]);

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
      const filtersApplied = Boolean(debouncedSearch) || categoryFilter !== "ALL" || stockStatusFilter !== "ALL" || showInactive || page > 1 || pageSize !== DEFAULT_PAGE_SIZE;
      const [summaryRes, itemsRes, selectorItems] = await Promise.all([
        getInventorySummary(),
        getInventoryItems({
          search: debouncedSearch || undefined,
          category: categoryFilter === "ALL" ? undefined : categoryFilter,
          stock_status: stockStatusFilter === "ALL" ? undefined : stockStatusFilter,
          include_inactive: showInactive, page, page_size: pageSize,
        }),
        needsAllActive && filtersApplied ? fetchAllActiveInventoryItems() : Promise.resolve(null),
      ]);
      if (seq !== fetchSeqRef.current) return;

      let nextSelectorItems: InventoryItem[];
      if (!needsAllActive) nextSelectorItems = [];
      else if (selectorItems) nextSelectorItems = selectorItems;
      else if (itemsRes.total > pageSize) {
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
      setSelection((prev) => {
        const nextItems = pruneSelectedItems(prev.items, freshById);
        const nextQuantities = pruneSelectedQuantities(prev.quantities, freshById, nextItems);
        if (nextItems === prev.items && nextQuantities === prev.quantities) return prev;
        return { items: nextItems, quantities: nextQuantities };
      });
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
  }, [debouncedSearch, categoryFilter, stockStatusFilter, showInactive, page, pageSize, isOwner, canDispatch]);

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
    () => Boolean(debouncedSearch) || categoryFilter !== "ALL" || stockStatusFilter !== "ALL" || showInactive,
    [debouncedSearch, categoryFilter, stockStatusFilter, showInactive]
  );

  const handleClearFilters = () => { setSearchInput(""); setDebouncedSearch(""); setCategoryFilter("ALL"); setStockStatusFilter("ALL"); setShowInactive(false); setPage(1); };

  const triggerPostMutationRefresh = useCallback((message: string, affectedItemIds?: readonly string[], refreshHistory = true) => {
    showToast(message, "success");
    void loadInventoryData({ silent: true });
    if (refreshHistory) setHistoryRefreshSignal((n) => n + 1);
    if (drawerItemId && (!affectedItemIds || affectedItemIds.includes(drawerItemId))) setDrawerRefreshSignal((n) => n + 1);
  }, [drawerItemId, loadInventoryData, showToast]);

  const handleToggleSelect = useCallback((item: InventoryItem) => {
    if (!canDispatch) return;
    setSelection((prev) => {
      if (prev.items.some((entry) => entry.id === item.id)) {
        const nextQuantities = { ...prev.quantities };
        delete nextQuantities[item.id];
        return { items: prev.items.filter((entry) => entry.id !== item.id), quantities: nextQuantities };
      }
      const usable = toNumericQuantity(item.usable_quantity);
      if (!item.is_active || usable <= 0) return prev;
      return { items: [...prev.items, item], quantities: { ...prev.quantities, [item.id]: usable < 1 ? usable : 1 } };
    });
  }, [canDispatch]);

  const handleStepQuantity = useCallback((item: InventoryItem, delta: number) => {
    if (!canDispatch) return;
    const usableMilli = toMilliUnits(item.usable_quantity);
    if (!item.is_active || usableMilli <= 0) return;
    setSelection((prev) => {
      const currentMilli = toMilliUnits(prev.quantities[item.id] ?? 0);
      const deltaMilli = Math.round(delta * MILLI_FACTOR);
      const nextMilli = currentMilli === 0 && deltaMilli > 0 ? Math.min(usableMilli, MILLI_FACTOR) : Math.min(usableMilli, Math.max(0, currentMilli + deltaMilli));
      if (nextMilli <= 0) {
        if (!prev.items.some((entry) => entry.id === item.id) && !(item.id in prev.quantities)) return prev;
        const nextQuantities = { ...prev.quantities };
        delete nextQuantities[item.id];
        return { items: prev.items.filter((entry) => entry.id !== item.id), quantities: nextQuantities };
      }
      const nextItems = prev.items.some((entry) => entry.id === item.id) ? prev.items : [...prev.items, item];
      return { items: nextItems, quantities: { ...prev.quantities, [item.id]: fromMilliUnits(nextMilli) } };
    });
  }, [canDispatch]);

  const handleQuickDeduct = useCallback((item: InventoryItem) => {
    if (!canDispatch || !item.is_active || toNumericQuantity(item.usable_quantity) <= 0) return;
    setDispatchModalState({ items: [item], fromQueue: false });
  }, [canDispatch]);

  const handleDispatchSuccess = useCallback((res: InventoryDispatchResponse) => {
    const count = res.items?.length ?? 0;
    if (dispatchModalState?.fromQueue || showDispatchDetails) {
      setSelection(EMPTY_SELECTION);
      setShowDispatchDetails(false);
    }
    setDispatchModalState(null);
    triggerPostMutationRefresh(count === 1 ? `Dispatched ${res.items[0].name}.` : `Dispatched ${count} inventory items.`, res.items?.map((it) => it.id), true);
  }, [dispatchModalState, showDispatchDetails, triggerPostMutationRefresh]);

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

  return (
    <div className="space-y-4 pb-16 md:pb-0">
      <h1 className="sr-only">Clinic Inventory</h1>

      <div className="sr-only">
        <SegmentedTabs options={visibleTabs} value={effectiveTab} onChange={(nextTab) => { setActiveTab(nextTab); if (nextTab !== "dispatch") setShowDispatchDetails(false); }} ariaLabel="Inventory workspace tabs" />
      </div>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      {effectiveTab === "dispatch" && (
        showDispatchDetails ? (
          <DispatchDetailsSubview
            items={selectedItems}
            initialQuantities={selectedQuantities}
            onBack={() => setShowDispatchDetails(false)}
            onRemoveItem={(itemId) => {
              setSelection((prev) => {
                const nextQuantities = { ...prev.quantities };
                delete nextQuantities[itemId];
                return { items: prev.items.filter((it) => it.id !== itemId), quantities: nextQuantities };
              });
            }}
            onSuccess={handleDispatchSuccess}
          />
        ) : (
          <div className="space-y-4 md:bg-hospital-card md:border md:border-hospital-border md:rounded-2xl md:p-5 md:shadow-2xs">
            <InventoryFilterPopover
              searchInput={searchInput}
              onSearchInputChange={setSearchInput}
              categoryFilter={categoryFilter}
              onCategoryFilterChange={(cat) => { setCategoryFilter(cat); setPage(1); }}
              stockStatusFilter={stockStatusFilter}
              onStockStatusFilterChange={(st) => { setStockStatusFilter(st); setPage(1); }}
              showInactive={showInactive}
              onShowInactiveChange={(checked) => { setShowInactive(checked); setPage(1); }}
              loading={loading}
              onRefresh={() => void loadInventoryData()}
            />

            <InventorySummaryBar
              summary={summary}
              loading={loading}
              activeStockStatus={stockStatusFilter}
              onToggleStockStatus={(s) => { setStockStatusFilter((prev) => (prev === s ? "ALL" : s)); setPage(1); }}
              onResetStockStatus={() => { setStockStatusFilter("ALL"); setPage(1); }}
            />

            <DispatchItemsTable
              items={items}
              loading={loading}
              hasActiveFilters={hasActiveFilters}
              showInactive={showInactive}
              canDispatch={canDispatch}
              selectedItemIds={selectedItemIds}
              selectedQuantities={selectedQuantities}
              onToggleSelect={handleToggleSelect}
              onStepQuantity={handleStepQuantity}
              onQuickDeduct={handleQuickDeduct}
              onViewItem={(item) => setDrawerItemId(item.id)}
              onClearFilters={handleClearFilters}
              page={page}
              pageSize={pageSize}
              totalItems={totalItems}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => { setPageSize(nextSize); setPage(1); }}
            />

            {canDispatch && (
              <DispatchSelectionBar
                canDispatch={canDispatch}
                selectedItems={selectedItems}
                selectedQuantities={selectedQuantities}
                onClear={() => setSelection(EMPTY_SELECTION)}
                onProceed={() => setShowDispatchDetails(true)}
              />
            )}
          </div>
        )
      )}

      {isOwner && effectiveTab === "intake" && (
        <StockIntakeTab items={stockSelectorItems} loading={loading} onOpenAddItem={() => setIsAddItemOpen(true)} onOpenWriteOff={(item) => void handleOpenWriteOff(item)} onStockReceived={handleStockIntakeSuccess} />
      )}

      {effectiveTab === "history" && (
        <InventoryHistoryTab doctor={doctor} canDispatch={canDispatch} refreshSignal={historyRefreshSignal} onTransactionsUpdated={handleTransactionsUpdated} onAddStockClick={isOwner ? () => setActiveTab("intake") : undefined} />
      )}

      {!showDispatchDetails && (
        <InventoryMobileFab
          activeTab={effectiveTab}
          showIntake={isOwner}
          offsetBottom={effectiveTab === "dispatch" && canDispatch && selectedItems.length > 0}
          onSelectTab={setActiveTab}
        />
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
