"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, Package } from "lucide-react";
import {
  canDispatchInventory,
  DoctorMeResponse,
  getInventoryItems,
  getInventorySummary,
  getInventoryTransactions,
  InventoryCategory,
  InventoryItem,
  InventorySummaryResponse,
  InventoryTransaction,
  isInventoryOwner,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { formatDateToYYYYMMDD } from "../calendar/calendarUtils";
import type { DashboardTabId } from "../DashboardShell";
import AddMedicineDialogV2 from "./AddMedicineDialogV2";
import AddStockDialogV2 from "./AddStockDialogV2";
import DispenseDialogV2 from "./DispenseDialogV2";
import InventoryHistorySection from "./InventoryHistorySection";
import InventoryStockSection from "./InventoryStockSection";
import ItemDetailDrawerV2 from "./ItemDetailDrawerV2";
import type { InventoryV2Filter, InventoryV2SectionId } from "./types";

interface InventoryV2TabProps {
  doctor: DoctorMeResponse;
  onNavigateTab?: (tab: DashboardTabId) => void;
}

const PAGE_SIZE = 50;
const HISTORY_PAGE_SIZE = 50;

export default function InventoryV2Tab({
  doctor,
  onNavigateTab,
}: InventoryV2TabProps) {
  const isOwner = isInventoryOwner(doctor);
  const canDispatch = canDispatchInventory(doctor);
  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);

  const [section, setSection] = useState<InventoryV2SectionId>("items");
  const [summary, setSummary] = useState<InventorySummaryResponse | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [page, setPage] = useState(1);
  const [activeFilter, setActiveFilter] = useState<InventoryV2Filter>("");
  const [categoryFilter, setCategoryFilter] = useState<InventoryCategory | "">("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [loadingStock, setLoadingStock] = useState(true);

  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshSignal, setRefreshSignal] = useState(0);

  // Dialogs & Drawers
  const [addStockOpen, setAddStockOpen] = useState(false);
  const [addStockItem, setAddStockItem] = useState<InventoryItem | null>(null);
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [drawerItemId, setDrawerItemId] = useState<string | null>(null);
  const [dispatchItem, setDispatchItem] = useState<InventoryItem | null>(null);

  const summarySeqRef = useRef(0);
  const stockSeqRef = useRef(0);
  const historySeqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchQuery.trim());
      setPage(1);
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const loadSummary = useCallback(async () => {
    const seq = ++summarySeqRef.current;
    try {
      const sumRes = await getInventorySummary();
      if (seq !== summarySeqRef.current) return;
      setSummary(sumRes);
    } catch (err: unknown) {
      if (seq !== summarySeqRef.current) return;
      logger.warn("InventoryV2Tab", "Failed to load inventory summary", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }, []);

  const loadStock = useCallback(async () => {
    const seq = ++stockSeqRef.current;
    setLoadingStock(true);
    setErrorMsg(null);
    try {
      const stockStatusParam =
        activeFilter === "low"
          ? "LOW_STOCK"
          : activeFilter === "out"
          ? "OUT_OF_STOCK"
          : undefined;

      const listRes = await getInventoryItems({
        include_inactive: false,
        search: debouncedQuery || undefined,
        category: categoryFilter || undefined,
        stock_status: stockStatusParam,
        expiring_soon: activeFilter === "soon" ? true : undefined,
        page,
        page_size: PAGE_SIZE,
      });
      if (seq !== stockSeqRef.current) return;
      setItems(listRes.items || []);
      setTotalItems(listRes.total ?? (listRes.items || []).length);
    } catch (err: unknown) {
      if (seq !== stockSeqRef.current) return;
      logger.warn("InventoryV2Tab", "Failed to load stock data", {
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load inventory."
      );
    } finally {
      if (seq === stockSeqRef.current) {
        setLoadingStock(false);
      }
    }
  }, [activeFilter, categoryFilter, debouncedQuery, page]);

  const loadHistory = useCallback(async () => {
    const seq = ++historySeqRef.current;
    setLoadingHistory(true);
    try {
      const res = await getInventoryTransactions({
        page: historyPage,
        page_size: HISTORY_PAGE_SIZE,
      });
      if (seq !== historySeqRef.current) return;
      setTransactions(res.items || []);
      setHistoryTotal(res.total ?? (res.items || []).length);
    } catch (err: unknown) {
      if (seq !== historySeqRef.current) return;
      logger.warn("InventoryV2Tab", "Failed to load inventory history", {
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load past entries."
      );
    } finally {
      if (seq === historySeqRef.current) {
        setLoadingHistory(false);
      }
    }
  }, [historyPage]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, refreshSignal]);

  useEffect(() => {
    void loadStock();
  }, [loadStock, refreshSignal]);

  useEffect(() => {
    if (section === "history") {
      void loadHistory();
    }
  }, [section, loadHistory, refreshSignal]);

  const triggerRefresh = useCallback(() => {
    setRefreshSignal((n) => n + 1);
  }, []);

  const sections: {
    id: InventoryV2SectionId;
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: "items", label: "My stock", Icon: Package },
    { id: "history", label: "Past entries", Icon: History },
  ];

  return (
    <div className="inv2-root">
      <div className="inv2-shell">
        <nav className="inv2-sub" aria-label="Inventory sections">
          <div className="inv2-sub-title">Inventory</div>
          <div className="inv2-tabs">
            {sections.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={section === id ? "on" : ""}
                aria-current={section === id ? "page" : undefined}
                onClick={() => setSection(id)}
              >
                <Icon className="w-5 h-5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </nav>

        <main className="inv2-main">
          <div className="inv2-toolbar">
            {onNavigateTab && (
              <button
                type="button"
                className="inv2-btn"
                onClick={() => onNavigateTab("overview")}
              >
                {"\u2190"} Back
              </button>
            )}

            <div className="inv2-toolbar-right">
              {isOwner && (
                <>
                  <button
                    type="button"
                    className="inv2-btn"
                    onClick={() => setAddItemOpen(true)}
                  >
                    + New medicine
                  </button>
                  <button
                    type="button"
                    className="inv2-btn go"
                    onClick={() => {
                      setAddStockItem(null);
                      setAddStockOpen(true);
                    }}
                  >
                    + Add stock
                  </button>
                </>
              )}
            </div>
          </div>

          {errorMsg && (
            <div role="alert" className="inv2-alert" style={{ marginBottom: 10 }}>
              {errorMsg}
            </div>
          )}

          {section === "items" ? (
            <InventoryStockSection
              summary={summary}
              items={items}
              totalItems={totalItems}
              page={page}
              pageSize={PAGE_SIZE}
              loading={loadingStock}
              activeFilter={activeFilter}
              categoryFilter={categoryFilter}
              searchQuery={searchQuery}
              isOwner={isOwner}
              canDispatch={canDispatch}
              onFilterChange={(next) => {
                setActiveFilter(next);
                setPage(1);
              }}
              onCategoryChange={(next) => {
                setCategoryFilter(next);
                setPage(1);
              }}
              onSearchChange={setSearchQuery}
              onPageChange={setPage}
              onAddStockClick={(item) => {
                setAddStockItem(item);
                setAddStockOpen(true);
              }}
              onDispatchClick={(item) => setDispatchItem(item)}
              onSelectItem={(item) => setDrawerItemId(item.id)}
            />
          ) : (
            <InventoryHistorySection
              transactions={transactions}
              totalCount={historyTotal}
              page={historyPage}
              pageSize={HISTORY_PAGE_SIZE}
              loading={loadingHistory}
              todayStr={todayStr}
              canDispatch={canDispatch}
              onPageChange={setHistoryPage}
              onMutated={triggerRefresh}
            />
          )}
        </main>
      </div>

      {isOwner && (
        <AddStockDialogV2
          open={addStockOpen}
          initialItem={addStockItem}
          todayStr={todayStr}
          onClose={() => {
            setAddStockOpen(false);
            setAddStockItem(null);
          }}
          onSaved={triggerRefresh}
        />
      )}

      {isOwner && (
        <AddMedicineDialogV2
          open={addItemOpen}
          onClose={() => setAddItemOpen(false)}
          onCreated={(created, openAddStock) => {
            setAddItemOpen(false);
            triggerRefresh();
            if (openAddStock) {
              setAddStockItem(created);
              setAddStockOpen(true);
            }
          }}
        />
      )}

      {canDispatch && (
        <DispenseDialogV2
          open={Boolean(dispatchItem)}
          item={dispatchItem}
          onClose={() => setDispatchItem(null)}
          onDispensed={triggerRefresh}
        />
      )}

      <ItemDetailDrawerV2
        open={Boolean(drawerItemId)}
        itemId={drawerItemId}
        isOwner={isOwner}
        canDispatch={canDispatch}
        refreshSignal={refreshSignal}
        onClose={() => setDrawerItemId(null)}
        onAddStock={(item) => {
          setDrawerItemId(null);
          setAddStockItem(item);
          setAddStockOpen(true);
        }}
        onDispense={(item) => {
          setDrawerItemId(null);
          setDispatchItem(item);
        }}
        onDeleted={() => {
          setDrawerItemId(null);
          triggerRefresh();
        }}
      />
    </div>
  );
}
