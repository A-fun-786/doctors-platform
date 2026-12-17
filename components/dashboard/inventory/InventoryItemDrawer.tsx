"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  History,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  deleteInventoryItem,
  getInventoryItem,
  getInventoryItemTransactions,
  updateInventoryItem,
  type InventoryBatch,
  type InventoryCategory,
  type InventoryItem,
  type InventoryItemDetail,
  type InventoryItemUpdatePayload,
  type InventoryTransaction,
  type InventoryTransactionType,
  type InventoryUnit,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { useOverlayBehavior } from "@/hooks/useOverlayBehavior";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  formatDisplayDate,
  formatDisplayDateTime,
  formatInrFromPaise,
  formatQuantity,
  getBatchExpiryStatus,
  getStockStatusMeta,
  INVENTORY_CATEGORIES,
  INVENTORY_TRANSACTION_LABELS,
  INVENTORY_UNITS,
  parseNonNegativeQuantity,
  sortBatchesFefo,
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
  const [showEmptyBatches, setShowEmptyBatches] = useState(false);

  const [loading, setLoading] = useState(false);
  const [txLoading, setTxLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editCategory, setEditCategory] = useState<InventoryCategory>("Medicines");
  const [editUnit, setEditUnit] = useState<InventoryUnit>("Piece");
  const [editBrand, setEditBrand] = useState("");
  const [editSku, setEditSku] = useState("");
  const [editMinThreshold, setEditMinThreshold] = useState("0");
  const [editExpiryControlled, setEditExpiryControlled] = useState(true);
  const [editGenericName, setEditGenericName] = useState("");
  const [editStrength, setEditStrength] = useState("");
  const [editFormulation, setEditFormulation] = useState("");
  const [editDescription, setEditDescription] = useState("");

  const [savingEdit, setSavingEdit] = useState(false);
  const [togglingActive, setTogglingActive] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const syncEditForm = useCallback((item: InventoryItemDetail) => {
    setEditName(item.name);
    setEditCategory(item.category);
    setEditUnit(item.unit);
    setEditBrand(item.brand ?? "");
    setEditSku(item.sku ?? "");
    setEditMinThreshold(String(item.min_stock_threshold ?? "0"));
    setEditExpiryControlled(Boolean(item.is_expiry_controlled));
    setEditGenericName(item.generic_name ?? "");
    setEditStrength(item.strength ?? "");
    setEditFormulation(item.formulation ?? "");
    setEditDescription(item.description ?? "");
  }, []);

  const loadItemDetail = useCallback(async () => {
    if (!isOpen || !itemId) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await getInventoryItem(itemId);
      setDetail(data);
      syncEditForm(data);
    } catch (err) {
      logger.error("Failed to fetch inventory item detail", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load inventory item details."
      );
    } finally {
      setLoading(false);
    }
  }, [isOpen, itemId, syncEditForm]);

  const loadTransactions = useCallback(async () => {
    if (!isOpen || !itemId) return;
    setTxLoading(true);
    try {
      const res = await getInventoryItemTransactions(itemId, {
        transaction_type: txTypeFilter === "ALL" ? undefined : txTypeFilter,
        page: 1,
        page_size: 50,
      });
      setTransactions(res.items);
    } catch (err) {
      logger.error("Failed to fetch inventory item transactions", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load item ledger."
      );
    } finally {
      setTxLoading(false);
    }
  }, [isOpen, itemId, txTypeFilter]);

  useEffect(() => {
    if (!isOpen) {
      setConfirmDelete(false);
      setSuccessMsg(null);
      setErrorMsg(null);
      return;
    }
    setActiveTab("batches");
    setTxTypeFilter("ALL");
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
  }, [isOpen, itemId, refreshSignal, txTypeFilter, loadTransactions]);

  const sortedBatches = useMemo(() => {
    if (!detail) return [];
    const sorted = sortBatchesFefo(detail.batches);
    if (showEmptyBatches) return sorted;
    return sorted.filter((b) => toNumericQuantity(b.remaining_quantity) > 0);
  }, [detail, showEmptyBatches]);

  const emptyBatchCount = useMemo(() => {
    if (!detail) return 0;
    return detail.batches.filter((b) => toNumericQuantity(b.remaining_quantity) <= 0)
      .length;
  }, [detail]);

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || savingEdit) return;

    const trimmedName = editName.trim();
    if (!trimmedName) {
      setErrorMsg("Item name cannot be blank.");
      return;
    }

    const parsedThreshold = parseNonNegativeQuantity(editMinThreshold);
    if (parsedThreshold === null) {
      setErrorMsg(
        "Minimum stock threshold must be 0 or greater (up to 3 decimal places)."
      );
      return;
    }

    const payload: InventoryItemUpdatePayload = {
      name: trimmedName,
      category: editCategory,
      unit: editUnit,
      brand: editBrand.trim() || null,
      sku: editSku.trim() || null,
      min_stock_threshold: parsedThreshold,
      is_expiry_controlled: editExpiryControlled,
      generic_name: editGenericName.trim() || null,
      strength: editStrength.trim() || null,
      formulation: editFormulation.trim() || null,
      description: editDescription.trim() || null,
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
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-hospital-textSubtle">
                      Batches ordered by FEFO (earliest expiry first).
                    </p>
                    <div className="flex items-center gap-3">
                      {emptyBatchCount > 0 && (
                        <label className="inline-flex items-center gap-1.5 text-xs text-hospital-textMuted cursor-pointer">
                          <input
                            type="checkbox"
                            checked={showEmptyBatches}
                            onChange={(e) => setShowEmptyBatches(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
                          />
                          <span>Show empty ({emptyBatchCount})</span>
                        </label>
                      )}
                      {detail.batches.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onAdjustBatch(detail)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Adjust Stock</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {sortedBatches.length === 0 ? (
                    <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-6 text-center space-y-2">
                      <p className="text-sm font-semibold text-hospital-textMain">
                        {detail.batches.length === 0
                          ? "No stock batches recorded yet"
                          : "No active batches with remaining quantity"}
                      </p>
                      <p className="text-xs text-hospital-textSubtle">
                        Receive stock to create the first batch for {detail.name}.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {sortedBatches.map((batch) => {
                        const expiryMeta = getBatchExpiryStatus(batch);
                        const remaining = toNumericQuantity(batch.remaining_quantity);
                        return (
                          <div
                            key={batch.id}
                            className={`rounded-2xl border p-4 transition-colors ${
                              remaining <= 0
                                ? "bg-slate-50 border-hospital-border opacity-75"
                                : "bg-white border-hospital-border"
                            }`}
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-sm font-bold text-hospital-textMain">
                                    {batch.batch_number || "Unnumbered Batch"}
                                  </span>
                                  <Badge
                                    variant="outline"
                                    className={expiryMeta.badgeClassName}
                                  >
                                    {expiryMeta.label}
                                  </Badge>
                                </div>
                                <p className="mt-1 text-xs text-hospital-textSubtle">
                                  Expiry:{" "}
                                  <span className="font-medium text-hospital-textMain">
                                    {formatDisplayDate(batch.expiry_date)}
                                  </span>{" "}
                                  • Received: {formatDisplayDate(batch.received_at)}
                                </p>
                              </div>

                              <div className="text-right">
                                <p className="text-sm font-bold text-hospital-textMain tabular-nums">
                                  {formatQuantity(batch.remaining_quantity)} /{" "}
                                  {formatQuantity(batch.initial_quantity)} {detail.unit}
                                </p>
                                <p className="text-[11px] text-hospital-textSubtle tabular-nums">
                                  Unit price: {formatInrFromPaise(batch.purchase_price_paise)}
                                </p>
                              </div>
                            </div>

                            {(batch.supplier || batch.invoice_number) && (
                              <p className="mt-2 text-xs text-hospital-textMuted">
                                {batch.supplier ? `Supplier: ${batch.supplier}` : ""}
                                {batch.supplier && batch.invoice_number ? " • " : ""}
                                {batch.invoice_number
                                  ? `Invoice: ${batch.invoice_number}`
                                  : ""}
                              </p>
                            )}

                            <div className="mt-3 pt-2.5 border-t border-hospital-border flex justify-end">
                              <button
                                type="button"
                                onClick={() => onAdjustBatch(detail, batch)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>Record Adjustment / Write-Off</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "transactions" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-hospital-textSubtle">
                      Immutable stock ledger (newest first).
                    </p>
                    <select
                      aria-label="Filter transactions by type"
                      value={txTypeFilter}
                      onChange={(e) =>
                        setTxTypeFilter(
                          e.target.value as InventoryTransactionType | "ALL"
                        )
                      }
                      className="h-9 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                    >
                      <option value="ALL">All Types</option>
                      {Object.entries(INVENTORY_TRANSACTION_LABELS).map(
                        ([typeKey, meta]) => (
                          <option key={typeKey} value={typeKey}>
                            {meta.label}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  {txLoading ? (
                    <div className="py-8 flex items-center justify-center gap-2 text-xs text-hospital-textSubtle">
                      <Loader2 className="w-4 h-4 animate-spin text-brand-600" aria-hidden="true" />
                      <span>Loading ledger...</span>
                    </div>
                  ) : transactions.length === 0 ? (
                    <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-6 text-center">
                      <p className="text-sm font-semibold text-hospital-textMain">
                        No transactions found
                      </p>
                      <p className="mt-1 text-xs text-hospital-textSubtle">
                        Stock receipts and adjustments will appear here permanently.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {transactions.map((tx) => {
                        const txMeta = INVENTORY_TRANSACTION_LABELS[tx.transaction_type];
                        const deltaNum = toNumericQuantity(tx.quantity_delta);
                        const isPositive = deltaNum > 0;
                        return (
                          <div
                            key={tx.id}
                            className="rounded-2xl border border-hospital-border bg-white p-3.5 space-y-1.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Badge
                                  variant="outline"
                                  className={txMeta.badgeClassName}
                                >
                                  {txMeta.label}
                                </Badge>
                                <span className="text-xs text-hospital-textSubtle">
                                  {tx.batch_number || "Batch"}
                                </span>
                              </div>
                              <span
                                className={`text-sm font-bold tabular-nums ${
                                  isPositive ? "text-brand-700" : "text-rose-700"
                                }`}
                              >
                                {isPositive ? "+" : ""}
                                {formatQuantity(tx.quantity_delta)} {detail.unit}
                              </span>
                            </div>

                            {tx.reason && (
                              <p className="text-xs text-hospital-textMain">
                                {tx.reason}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-hospital-textSubtle">
                              <span>
                                By {tx.performed_by_name}
                                {tx.reference_number
                                  ? ` • Ref: ${tx.reference_number}`
                                  : ""}
                              </span>
                              <span>
                                Balance after:{" "}
                                <strong className="text-hospital-textMain">
                                  {formatQuantity(tx.balance_after_batch)} {detail.unit}
                                </strong>{" "}
                                • {formatDisplayDateTime(tx.created_at)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "overview" && (
                <div className="space-y-5">
                  <form onSubmit={handleSaveEdit} className="space-y-3.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="inv-edit-name"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Item Name <span className="text-rose-600">*</span>
                        </label>
                        <input
                          id="inv-edit-name"
                          type="text"
                          required
                          maxLength={200}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-category"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Category
                        </label>
                        <select
                          id="inv-edit-category"
                          value={editCategory}
                          onChange={(e) =>
                            setEditCategory(e.target.value as InventoryCategory)
                          }
                          className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        >
                          {INVENTORY_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-unit"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Unit
                        </label>
                        <select
                          id="inv-edit-unit"
                          value={editUnit}
                          onChange={(e) =>
                            setEditUnit(e.target.value as InventoryUnit)
                          }
                          className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        >
                          {INVENTORY_UNITS.map((unit) => (
                            <option key={unit} value={unit}>
                              {unit}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-threshold"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Min Stock Threshold ({editUnit})
                        </label>
                        <input
                          id="inv-edit-threshold"
                          type="number"
                          min="0"
                          step="any"
                          value={editMinThreshold}
                          onChange={(e) => setEditMinThreshold(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-sku"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          SKU / Clinic Code
                        </label>
                        <input
                          id="inv-edit-sku"
                          type="text"
                          maxLength={64}
                          value={editSku}
                          onChange={(e) => setEditSku(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-brand"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Brand
                        </label>
                        <input
                          id="inv-edit-brand"
                          type="text"
                          maxLength={120}
                          value={editBrand}
                          onChange={(e) => setEditBrand(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-strength"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Strength
                        </label>
                        <input
                          id="inv-edit-strength"
                          type="text"
                          maxLength={100}
                          value={editStrength}
                          onChange={(e) => setEditStrength(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-generic"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Generic Name
                        </label>
                        <input
                          id="inv-edit-generic"
                          type="text"
                          maxLength={200}
                          value={editGenericName}
                          onChange={(e) => setEditGenericName(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="inv-edit-formulation"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Formulation
                        </label>
                        <input
                          id="inv-edit-formulation"
                          type="text"
                          maxLength={100}
                          value={editFormulation}
                          onChange={(e) => setEditFormulation(e.target.value)}
                          className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label
                          htmlFor="inv-edit-description"
                          className="block text-xs font-semibold text-hospital-textMain mb-1"
                        >
                          Description / Notes
                        </label>
                        <textarea
                          id="inv-edit-description"
                          rows={2}
                          maxLength={2000}
                          value={editDescription}
                          onChange={(e) => setEditDescription(e.target.value)}
                          className="w-full px-3.5 py-2 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="flex items-start gap-3 p-3 rounded-xl border border-hospital-border bg-hospital-surface cursor-pointer">
                          <input
                            type="checkbox"
                            checked={editExpiryControlled}
                            onChange={(e) => setEditExpiryControlled(e.target.checked)}
                            className="mt-0.5 h-4 w-4 rounded border-hospital-borderDark text-brand-600 focus:ring-brand-500"
                          />
                          <div>
                            <span className="text-xs font-semibold text-hospital-textMain block">
                              Expiry Controlled
                            </span>
                            <span className="text-[11px] text-hospital-textSubtle">
                              Require an expiry date on all incoming stock receipts.
                            </span>
                          </div>
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={savingEdit}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        {savingEdit ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            <span>Saving...</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Save Changes</span>
                          </>
                        )}
                      </button>
                    </div>
                  </form>

                  {/* Lifecycle Controls: Deactivate / Reactivate & Delete */}
                  <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold text-hospital-textMain">
                          {detail.is_active ? "Deactivate Item" : "Reactivate Item"}
                        </h3>
                        <p className="text-[11px] text-hospital-textSubtle mt-0.5">
                          {detail.is_active
                            ? "Hide this item from active inventory while preserving all batch and ledger history."
                            : "Restore this item to active inventory so stock can be received."}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={togglingActive}
                        onClick={handleToggleActive}
                        className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        {detail.is_active ? (
                          <>
                            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Deactivate</span>
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3.5 h-3.5 text-brand-600" aria-hidden="true" />
                            <span>Reactivate</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="pt-3 border-t border-hospital-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <h3 className="text-xs font-bold text-rose-800">Delete Item</h3>
                        <p className="text-[11px] text-hospital-textSubtle mt-0.5">
                          {deletable
                            ? "Permanently delete this item (no batches or transactions recorded)."
                            : `Disabled because this item has ${detail.transaction_count} ledger transaction(s). Deactivate it instead.`}
                        </p>
                      </div>

                      {!confirmDelete ? (
                        <button
                          type="button"
                          disabled={!deletable}
                          onClick={() => setConfirmDelete(true)}
                          className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete Item</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDelete(false)}
                            disabled={deleting}
                            className="px-3 py-1.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={handleDelete}
                            disabled={deleting || !deletable}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{deleting ? "Deleting..." : "Confirm Delete"}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
