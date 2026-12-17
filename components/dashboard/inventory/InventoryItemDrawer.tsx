"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { History, Layers, Loader2, Plus, SlidersHorizontal, X } from "lucide-react";
import {
  deleteInventoryItem,
  getInventoryItem,
  getInventoryItemTransactions,
  updateInventoryItem,
  type InventoryBatch,
  type InventoryItem,
  type InventoryItemDetail,
  type InventoryItemUpdatePayload,
  type InventoryTransaction,
  type InventoryTransactionType,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useOverlayBehavior } from "@/hooks/useOverlayBehavior";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import DrawerBatchesTab from "./DrawerBatchesTab";
import DrawerOverviewTab, { type DrawerEditState } from "./DrawerOverviewTab";
import DrawerTransactionsTab from "./DrawerTransactionsTab";
import {
  formatQuantity,
  getStockStatusMeta,
  parseNonNegativeQuantity,
  toNumericQuantity,
} from "./inventoryConstants";

export interface InventoryItemDrawerProps {
  isOpen: boolean;
  itemId: string | null;
  refreshSignal?: number;
  onClose: () => void;
  onAddStock: (item: InventoryItem) => void;
  onAdjustBatch: (item: InventoryItemDetail, batch?: InventoryBatch) => void;
  onItemUpdated: (item: InventoryItemDetail) => void;
  onItemDeleted: (itemId: string) => void;
}

type DrawerTabId = "batches" | "transactions" | "overview";

const TX_PAGE_SIZE = 25;

const INITIAL_EDIT_STATE: DrawerEditState = {
  name: "",
  category: "Medicines",
  unit: "Piece",
  brand: "",
  sku: "",
  minThreshold: "0",
  expiryControlled: true,
  genericName: "",
  strength: "",
  formulation: "",
  description: "",
};

export function canDeleteInventoryItem(
  item?: Pick<InventoryItem, "transaction_count" | "batch_count"> | null
): boolean {
  if (!item) return false;
  return item.transaction_count === 0 && item.batch_count === 0;
}

export default function InventoryItemDrawer({
  isOpen,
  itemId,
  refreshSignal = 0,
  onClose,
  onAddStock,
  onAdjustBatch,
  onItemUpdated,
  onItemDeleted,
}: InventoryItemDrawerProps) {
  useOverlayBehavior({ isOpen, onClose });

  const [activeTab, setActiveTab] = useState<DrawerTabId>("batches");
  const [detail, setDetail] = useState<InventoryItemDetail | null>(null);
  const [transactions, setTransactions] = useState<InventoryTransaction[]>([]);
  const [txTypeFilter, setTxTypeFilter] = useState<InventoryTransactionType | "ALL">(
    "ALL"
  );
  const [txPage, setTxPage] = useState(1);
  const [txTotal, setTxTotal] = useState(0);
  const [showEmptyBatches, setShowEmptyBatches] = useState(false);

  const [loading, setLoading] = useState(false);
  const [txLoading, setTxLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [editState, setEditState] = useState<DrawerEditState>(INITIAL_EDIT_STATE);
  const [savingEdit, setSavingEdit] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const detailSeqRef = useRef(0);
  const txSeqRef = useRef(0);

  const syncEditForm = useCallback((item: InventoryItemDetail) => {
    setEditState({
      name: item.name,
      category: item.category,
      unit: item.unit,
      brand: item.brand ?? "",
      sku: item.sku ?? "",
      minThreshold: String(item.min_stock_threshold ?? "0"),
      expiryControlled: Boolean(item.is_expiry_controlled),
      genericName: item.generic_name ?? "",
      strength: item.strength ?? "",
      formulation: item.formulation ?? "",
      description: item.description ?? "",
    });
  }, []);

  const loadItemDetail = useCallback(async () => {
    if (!isOpen || !itemId) return;
    const seq = ++detailSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getInventoryItem(itemId);
      if (seq !== detailSeqRef.current) return;
      setDetail(data);
      syncEditForm(data);
    } catch (err) {
      if (seq !== detailSeqRef.current) return;
      logger.error("Failed to fetch inventory item detail", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load inventory item details."
      );
    } finally {
      if (seq === detailSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isOpen, itemId, syncEditForm]);

  const loadTransactions = useCallback(async () => {
    if (!isOpen || !itemId) return;
    const seq = ++txSeqRef.current;
    setTxLoading(true);
    try {
      const res = await getInventoryItemTransactions(itemId, {
        transaction_type: txTypeFilter === "ALL" ? undefined : txTypeFilter,
        page: txPage,
        page_size: TX_PAGE_SIZE,
      });
      if (seq !== txSeqRef.current) return;
      setTransactions(res.items);
      setTxTotal(res.total);
    } catch (err) {
      if (seq !== txSeqRef.current) return;
      logger.error("Failed to fetch inventory item transactions", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load item ledger."
      );
    } finally {
      if (seq === txSeqRef.current) {
        setTxLoading(false);
      }
    }
  }, [isOpen, itemId, txTypeFilter, txPage]);

  useEffect(() => {
    if (!isOpen) {
      detailSeqRef.current += 1;
      txSeqRef.current += 1;
      setConfirmDelete(false);
      setSuccessMsg(null);
      setErrorMsg(null);
      return;
    }
    setActiveTab("batches");
    setTxTypeFilter("ALL");
    setTxPage(1);
    setConfirmDelete(false);
    setSuccessMsg(null);
  }, [isOpen, itemId]);

  useEffect(() => {
    if (!isOpen || !itemId) return;
    void loadItemDetail();
  }, [isOpen, itemId, refreshSignal, loadItemDetail]);

  useEffect(() => {
    if (!isOpen || !itemId) return;
    void loadTransactions();
  }, [isOpen, itemId, refreshSignal, txTypeFilter, txPage, loadTransactions]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || savingEdit) return;

    const trimmedName = editState.name.trim();
    if (!trimmedName) {
      setErrorMsg("Item name cannot be blank.");
      return;
    }

    const parsedThreshold = parseNonNegativeQuantity(editState.minThreshold);
    if (parsedThreshold === null) {
      setErrorMsg(
        "Minimum stock threshold must be 0 or greater (up to 3 decimal places)."
      );
      return;
    }

    const payload: InventoryItemUpdatePayload = {
      name: trimmedName,
      category: editState.category,
      unit: editState.unit,
      brand: editState.brand.trim() || null,
      sku: editState.sku.trim() || null,
      min_stock_threshold: parsedThreshold,
      is_expiry_controlled: editState.expiryControlled,
      generic_name: editState.genericName.trim() || null,
      strength: editState.strength.trim() || null,
      formulation: editState.formulation.trim() || null,
      description: editState.description.trim() || null,
    };

    setSavingEdit(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const updated = await updateInventoryItem(detail.id, payload);
      setDetail(updated);
      syncEditForm(updated);
      setSuccessMsg("Item details updated.");
      onItemUpdated(updated);
    } catch (err) {
      logger.error("Failed to update inventory item", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to update inventory item."
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async () => {
    if (!detail || togglingActive) return;
    setTogglingActive(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const updated = await updateInventoryItem(detail.id, {
        is_active: !detail.is_active,
      });
      setDetail(updated);
      syncEditForm(updated);
      setSuccessMsg(
        updated.is_active
          ? "Item reactivated and available for stock receipts."
          : "Item deactivated and hidden from default view."
      );
      onItemUpdated(updated);
    } catch (err) {
      logger.error("Failed to toggle inventory item active state", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to change item status."
      );
    } finally {
      setTogglingActive(false);
    }
  };

  const handleDelete = async () => {
    if (!detail || deleting || !canDeleteInventoryItem(detail)) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteInventoryItem(detail.id);
      onItemDeleted(detail.id);
      onClose();
    } catch (err) {
      logger.error("Failed to delete inventory item", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to delete inventory item."
      );
    } finally {
      setDeleting(false);
    }
  };

  if (!isOpen) return null;

  const statusMeta = detail ? getStockStatusMeta(detail.stock_status) : null;
  const deletable = canDeleteInventoryItem(detail);

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={detail ? `${detail.name} inventory details` : "Inventory item details"}
        className="relative z-10 w-full max-w-2xl bg-white h-full shadow-2xl border-l border-hospital-border flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-hospital-border bg-white flex items-start justify-between gap-3">
          <div className="min-w-0">
            {detail ? (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-bold text-hospital-textMain truncate">
                    {detail.name}
                  </h2>
                  {statusMeta && (
                    <Badge
                      variant="outline"
                      className={`gap-1.5 ${statusMeta.badgeClassName}`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`}
                        aria-hidden="true"
                      />
                      {statusMeta.label}
                    </Badge>
                  )}
                  {!detail.is_active && (
                    <Badge
                      variant="outline"
                      className="bg-slate-100 text-slate-600 border-slate-300"
                    >
                      Inactive
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-xs text-hospital-textSubtle">
                  {detail.category} • Unit: {detail.unit} • Available:{" "}
                  <span className="font-semibold text-hospital-textMain">
                    {formatQuantity(detail.usable_quantity)} {detail.unit}
                  </span>
                  {toNumericQuantity(detail.expired_quantity) > 0 && (
                    <span className="text-rose-700 font-semibold">
                      {" "}
                      (+{formatQuantity(detail.expired_quantity)} expired)
                    </span>
                  )}
                </p>
              </>
            ) : (
              <h2 className="text-lg font-bold text-hospital-textMain">
                Inventory Item Details
              </h2>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {detail && detail.is_active && (
              <button
                type="button"
                onClick={() => onAddStock(detail)}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Stock</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close drawer"
              className="p-1.5 rounded-full text-hospital-textSubtle hover:text-hospital-textMain hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Sub-navigation Tabs */}
        <div
          role="tablist"
          aria-label="Item detail sections"
          className="px-5 pt-2 border-b border-hospital-border bg-hospital-surface flex items-center gap-1 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "batches"}
            onClick={() => setActiveTab("batches")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "batches"
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-hospital-textMuted hover:text-hospital-textMain"
            }`}
          >
            <Layers className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Batches ({detail?.batches.length ?? 0})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "transactions"}
            onClick={() => setActiveTab("transactions")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "transactions"
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-hospital-textMuted hover:text-hospital-textMain"
            }`}
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Transactions ({detail?.transaction_count ?? transactions.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "overview"}
            onClick={() => setActiveTab("overview")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === "overview"
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-hospital-textMuted hover:text-hospital-textMain"
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Overview &amp; Edit</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
          {errorMsg && (
            <StatusBanner
              variant="error"
              message={errorMsg}
              onDismiss={() => setErrorMsg(null)}
            />
          )}
          {successMsg && (
            <StatusBanner
              variant="success"
              message={successMsg}
              onDismiss={() => setSuccessMsg(null)}
            />
          )}

          {loading && !detail ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-hospital-textSubtle">
              <Loader2 className="w-5 h-5 animate-spin text-brand-600" aria-hidden="true" />
              <span>Loading item batches and ledger...</span>
            </div>
          ) : !detail ? null : (
            <>
              {activeTab === "batches" && (
                <DrawerBatchesTab
                  detail={detail}
                  showEmptyBatches={showEmptyBatches}
                  onToggleShowEmpty={setShowEmptyBatches}
                  onAdjustBatch={onAdjustBatch}
                />
              )}

              {activeTab === "transactions" && (
                <DrawerTransactionsTab
                  detail={detail}
                  transactions={transactions}
                  txLoading={txLoading}
                  txTypeFilter={txTypeFilter}
                  page={txPage}
                  pageSize={TX_PAGE_SIZE}
                  total={txTotal}
                  onChangeTypeFilter={(value) => {
                    setTxTypeFilter(value);
                    setTxPage(1);
                  }}
                  onPageChange={setTxPage}
                />
              )}

              {activeTab === "overview" && (
                <DrawerOverviewTab
                  detail={detail}
                  editState={editState}
                  onChangeEdit={(patch) =>
                    setEditState((prev) => ({ ...prev, ...patch }))
                  }
                  savingEdit={savingEdit}
                  togglingActive={togglingActive}
                  deletable={deletable}
                  confirmDelete={confirmDelete}
                  deleting={deleting}
                  onSaveEdit={handleSaveEdit}
                  onToggleActive={handleToggleActive}
                  onRequestDelete={() => setConfirmDelete(true)}
                  onCancelDelete={() => setConfirmDelete(false)}
                  onConfirmDelete={handleDelete}
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
