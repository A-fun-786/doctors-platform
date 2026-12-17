"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Loader2,
  PackagePlus,
} from "lucide-react";
import {
  receiveInventoryStock,
  type InventoryItem,
  type InventoryReceiveType,
  type InventoryStockMutationResponse,
  type InventoryStockReceivePayload,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { AdaptiveModal } from "@/components/layout";
import Badge from "@/components/ui/Badge";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  computeLineTotalPaise,
  formatInrFromPaise,
  formatQuantity,
  generateIdempotencyKey,
  INVENTORY_RECEIVE_TYPES,
  isDateExpired,
  parsePositiveQuantity,
  rupeesToPaise,
} from "./inventoryConstants";

export interface AddStockModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: InventoryItem[];
  preselectedItem?: InventoryItem | null;
  defaultTransactionType?: InventoryReceiveType;
  onSuccess: (response: InventoryStockMutationResponse) => void;
}

export interface AddStockValidationInput {
  item: InventoryItem | null | undefined;
  quantityRaw: string;
  unitPriceRupeesRaw: string;
  expiryDate: string;
  transactionType: InventoryReceiveType;
  batchNumber: string;
  supplier: string;
  invoiceNumber: string;
  notes: string;
}

export function validateAndBuildReceivePayload(
  input: AddStockValidationInput
): { payload?: InventoryStockReceivePayload; error?: string } {
  const { item } = input;
  if (!item) {
    return { error: "Please select an inventory item." };
  }
  if (!item.is_active) {
    return { error: "Cannot receive stock for an inactive inventory item." };
  }

  const parsedQty = parsePositiveQuantity(input.quantityRaw);
  if (parsedQty === null) {
    return {
      error: "Quantity received must be greater than 0 (up to 3 decimal places).",
    };
  }

  const pricePaise = rupeesToPaise(input.unitPriceRupeesRaw);
  if (pricePaise === null) {
    return {
      error: "Purchase price must be a valid non-negative INR amount (up to 2 decimals).",
    };
  }

  const trimmedExpiry = input.expiryDate.trim();
  if (item.is_expiry_controlled && !trimmedExpiry) {
    return {
      error: "Expiry date is required for expiry-controlled items.",
    };
  }

  return {
    payload: {
      item_id: item.id,
      transaction_type: input.transactionType,
      quantity: parsedQty,
      purchase_price_paise: pricePaise,
      expiry_date: trimmedExpiry || null,
      batch_number: input.batchNumber.trim() || null,
      supplier: input.supplier.trim() || null,
      invoice_number: input.invoiceNumber.trim() || null,
      notes: input.notes.trim() || null,
    },
  };
}

export default function AddStockModal({
  isOpen,
  onClose,
  items,
  preselectedItem = null,
  defaultTransactionType = "STOCK_RECEIVED",
  onSuccess,
}: AddStockModalProps) {
  const activeItems = useMemo(() => {
    const list = items.filter((item) => item.is_active);
    if (
      preselectedItem &&
      !list.some((existing) => existing.id === preselectedItem.id)
    ) {
      return [preselectedItem, ...list];
    }
    return list;
  }, [items, preselectedItem]);

  const preselectedItemId = preselectedItem?.id ?? "";
  const activeItemsRef = useRef(activeItems);
  activeItemsRef.current = activeItems;

  const [selectedItemId, setSelectedItemId] = useState<string>(
    () => preselectedItemId || activeItems[0]?.id || ""
  );
  const [quantityRaw, setQuantityRaw] = useState<string>("");
  const [unitPriceRupeesRaw, setUnitPriceRupeesRaw] = useState<string>("");
  const [expiryDate, setExpiryDate] = useState<string>("");
  const [showMoreDetails, setShowMoreDetails] = useState<boolean>(false);
  const [batchNumber, setBatchNumber] = useState<string>("");
  const [supplier, setSupplier] = useState<string>("");
  const [invoiceNumber, setInvoiceNumber] = useState<string>("");
  const [transactionType, setTransactionType] = useState<InventoryReceiveType>(
    defaultTransactionType
  );
  const [notes, setNotes] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());
  const quantityInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const initialId =
      preselectedItemId || activeItemsRef.current[0]?.id || "";
    setSelectedItemId(initialId);
    setQuantityRaw("");
    setUnitPriceRupeesRaw("");
    setExpiryDate("");
    setShowMoreDetails(false);
    setBatchNumber("");
    setSupplier("");
    setInvoiceNumber("");
    setTransactionType(defaultTransactionType);
    setNotes("");
    setErrorMsg(null);
    setSubmitting(false);
    idempotencyKeyRef.current = generateIdempotencyKey();

    const timer = window.setTimeout(() => {
      quantityInputRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [isOpen, preselectedItemId, defaultTransactionType]);

  useEffect(() => {
    if (!isOpen) return;
    setSelectedItemId((current) =>
      current && activeItems.some((item) => item.id === current)
        ? current
        : preselectedItemId || activeItems[0]?.id || ""
    );
  }, [isOpen, activeItems, preselectedItemId]);

  const resetIdempotencyKey = () => {
    idempotencyKeyRef.current = generateIdempotencyKey();
  };

  const selectedItem = useMemo(
    () => activeItems.find((item) => item.id === selectedItemId) ?? null,
    [activeItems, selectedItemId]
  );

  const lineTotalPaise = useMemo(
    () => computeLineTotalPaise(quantityRaw, unitPriceRupeesRaw),
    [quantityRaw, unitPriceRupeesRaw]
  );

  const expiredDateWarning = useMemo(
    () => isDateExpired(expiryDate),
    [expiryDate]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const { payload, error } = validateAndBuildReceivePayload({
      item: selectedItem,
      quantityRaw,
      unitPriceRupeesRaw,
      expiryDate,
      transactionType,
      batchNumber,
      supplier,
      invoiceNumber,
      notes,
    });

    if (error || !payload) {
      setErrorMsg(error ?? "Invalid stock receipt form values.");
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);

    try {
      const response = await receiveInventoryStock(
        payload,
        idempotencyKeyRef.current
      );
      idempotencyKeyRef.current = generateIdempotencyKey();
      onSuccess(response);
      onClose();
    } catch (err) {
      logger.error("Failed to receive inventory stock", err);
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save received stock."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AdaptiveModal
      isOpen={isOpen}
      onClose={onClose}
      title="Add Stock"
      description="Record incoming clinic stock or opening inventory batch."
      size="md"
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {errorMsg && (
          <StatusBanner
            variant="error"
            message={errorMsg}
            onDismiss={() => setErrorMsg(null)}
          />
        )}

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="inv-stock-item"
              className="text-xs font-semibold text-hospital-textMain"
            >
              Item <span className="text-rose-600">*</span>
            </label>
            {selectedItem && (
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className="text-[10px] bg-slate-50 text-hospital-textMuted border-hospital-border"
                >
                  {selectedItem.unit}
                </Badge>
                <span className="text-[11px] font-medium text-hospital-textSubtle tabular-nums">
                  Available: {formatQuantity(selectedItem.usable_quantity)}{" "}
                  {selectedItem.unit}
                </span>
              </div>
            )}
          </div>
          <select
            id="inv-stock-item"
            value={selectedItemId}
            onChange={(e) => {
              setSelectedItemId(e.target.value);
              resetIdempotencyKey();
            }}
            disabled={activeItems.length === 0}
            className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            {activeItems.length === 0 ? (
              <option value="">No active items available</option>
            ) : (
              activeItems.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name} ({formatQuantity(item.usable_quantity)} {item.unit})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label
              htmlFor="inv-stock-qty"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Quantity Received <span className="text-rose-600">*</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                ref={quantityInputRef}
                id="inv-stock-qty"
                type="number"
                min="0.001"
                step="any"
                required
                value={quantityRaw}
                onChange={(e) => {
                  setQuantityRaw(e.target.value);
                  resetIdempotencyKey();
                }}
                placeholder="e.g., 10"
                className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              {selectedItem && (
                <span className="shrink-0 h-10 px-3 rounded-xl border border-hospital-border bg-hospital-surface text-xs font-semibold text-hospital-textMuted inline-flex items-center">
                  {selectedItem.unit}
                </span>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="inv-stock-price"
              className="block text-xs font-semibold text-hospital-textMain mb-1"
            >
              Purchase Price (₹ / {selectedItem?.unit ?? "unit"})
            </label>
            <input
              id="inv-stock-price"
              type="number"
              min="0"
              step="0.01"
              value={unitPriceRupeesRaw}
              onChange={(e) => {
                setUnitPriceRupeesRaw(e.target.value);
                resetIdempotencyKey();
              }}
              placeholder="0.00"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
            <p className="mt-1 text-[11px] font-medium text-hospital-textSubtle tabular-nums">
              {lineTotalPaise !== null && lineTotalPaise > 0
                ? `Total: ${formatInrFromPaise(lineTotalPaise)}`
                : "Total: ₹0"}
            </p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="inv-stock-expiry"
              className="text-xs font-semibold text-hospital-textMain"
            >
              Expiry Date{" "}
              {selectedItem?.is_expiry_controlled && (
                <span className="text-rose-600">* Required</span>
              )}
            </label>
            {selectedItem && !selectedItem.is_expiry_controlled && (
              <span className="text-[11px] text-hospital-textSubtle">
                Optional for non-expiry item
              </span>
            )}
          </div>
          <input
            id="inv-stock-expiry"
            type="date"
            required={Boolean(selectedItem?.is_expiry_controlled)}
            value={expiryDate}
            onChange={(e) => {
              setExpiryDate(e.target.value);
              resetIdempotencyKey();
            }}
            className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
          />

          {expiredDateWarning && (
            <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              <AlertTriangle
                className="w-4 h-4 text-amber-600 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div>
                <span className="font-semibold">Past expiry date selected.</span>{" "}
                This batch will be recorded as expired stock and excluded from usable clinic stock.
              </div>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-hospital-border bg-hospital-surface/60 overflow-hidden">
          <button
            type="button"
            aria-expanded={showMoreDetails}
            onClick={() => setShowMoreDetails((prev) => !prev)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            <span>More Details (Batch, Supplier, Invoice, Notes)</span>
            {showMoreDetails ? (
              <ChevronUp className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" />
            )}
          </button>

          {showMoreDetails && (
            <div className="p-3.5 pt-2 border-t border-hospital-border bg-white grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="inv-stock-batch"
                  className="block text-xs font-semibold text-hospital-textMain mb-1"
                >
                  Batch Number
                </label>
                <input
                  id="inv-stock-batch"
                  type="text"
                  maxLength={100}
                  value={batchNumber}
                  onChange={(e) => {
                    setBatchNumber(e.target.value);
                    resetIdempotencyKey();
                  }}
                  placeholder="e.g., B-2026-01"
                  className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <label
                  htmlFor="inv-stock-tx-type"
                  className="block text-xs font-semibold text-hospital-textMain mb-1"
                >
                  Transaction Type
                </label>
                <select
                  id="inv-stock-tx-type"
                  value={transactionType}
                  onChange={(e) => {
                    setTransactionType(e.target.value as InventoryReceiveType);
                    resetIdempotencyKey();
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                >
                  {INVENTORY_RECEIVE_TYPES.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="inv-stock-supplier"
                  className="block text-xs font-semibold text-hospital-textMain mb-1"
                >
                  Supplier
                </label>
                <input
                  id="inv-stock-supplier"
                  type="text"
                  maxLength={200}
                  value={supplier}
                  onChange={(e) => {
                    setSupplier(e.target.value);
                    resetIdempotencyKey();
                  }}
                  placeholder="Distributor / Vendor name"
                  className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <label
                  htmlFor="inv-stock-invoice"
                  className="block text-xs font-semibold text-hospital-textMain mb-1"
                >
                  Invoice Number
                </label>
                <input
                  id="inv-stock-invoice"
                  type="text"
                  maxLength={100}
                  value={invoiceNumber}
                  onChange={(e) => {
                    setInvoiceNumber(e.target.value);
                    resetIdempotencyKey();
                  }}
                  placeholder="e.g., INV-8821"
                  className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="inv-stock-notes"
                  className="block text-xs font-semibold text-hospital-textMain mb-1"
                >
                  Notes
                </label>
                <input
                  id="inv-stock-notes"
                  type="text"
                  maxLength={255}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    resetIdempotencyKey();
                  }}
                  placeholder="Optional receipt notes"
                  className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-hospital-border">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !selectedItem}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Saving Stock...</span>
              </>
            ) : (
              <>
                <PackagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Stock</span>
              </>
            )}
          </button>
        </div>
      </form>
    </AdaptiveModal>
  );
}
