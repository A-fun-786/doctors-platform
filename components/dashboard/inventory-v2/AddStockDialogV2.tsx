"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  getInventoryItems,
  InventoryItem,
  receiveInventoryStock,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  createIdempotencyKey,
  monthInputToLastDayIso,
  paiseToRupeesInput,
  pluralizeUnit,
} from "./inventoryV2Utils";
import { useEscapeKey } from "./useEscapeKey";

interface AddStockDialogV2Props {
  open: boolean;
  initialItem?: InventoryItem | null;
  todayStr: string;
  onClose: () => void;
  onSaved: () => void;
}

export default function AddStockDialogV2({
  open,
  initialItem,
  todayStr,
  onClose,
  onSaved,
}: AddStockDialogV2Props) {
  const [selectedItem, setSelectedItem] = useState<InventoryItem | null>(null);
  const [pickerQuery, setPickerQuery] = useState("");
  const [pickerResults, setPickerResults] = useState<InventoryItem[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);

  const [qty, setQty] = useState("");
  const [batchNumber, setBatchNumber] = useState("");
  const [expiryMonth, setExpiryMonth] = useState("");
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [receivedDate, setReceivedDate] = useState(todayStr);
  const [unitPriceRupees, setUnitPriceRupees] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setSelectedItem(initialItem || null);
    setPickerQuery("");
    setQty("");
    setBatchNumber("");
    setExpiryMonth("");
    setSupplier("");
    setInvoiceNumber("");
    setReceivedDate(todayStr);
    setUnitPriceRupees(paiseToRupeesInput(initialItem?.purchase_price_paise));
    setStatusMsg(null);
    setErrorMsg(null);
    idempotencyKeyRef.current = null;
  }, [open, initialItem, todayStr]);

  useEffect(() => {
    if (!open || selectedItem) return;
    const seq = ++searchSeqRef.current;
    const timer = setTimeout(() => {
      setPickerLoading(true);
      getInventoryItems({
        include_inactive: false,
        search: pickerQuery.trim() || undefined,
        page: 1,
        page_size: 20,
      })
        .then((res) => {
          if (seq === searchSeqRef.current) {
            setPickerResults(res.items || []);
          }
        })
        .catch((err: unknown) => {
          if (seq !== searchSeqRef.current) return;
          logger.warn("AddStockDialogV2", "Failed to search medicines", {
            error: err instanceof Error ? err.message : String(err),
          });
        })
        .finally(() => {
          if (seq === searchSeqRef.current) setPickerLoading(false);
        });
    }, pickerQuery ? 180 : 0);

    return () => clearTimeout(timer);
  }, [open, selectedItem, pickerQuery]);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [
    selectedItem,
    qty,
    batchNumber,
    expiryMonth,
    supplier,
    invoiceNumber,
    receivedDate,
    unitPriceRupees,
  ]);

  useEscapeKey(open, submitting, onClose);

  if (!open) return null;

  const currentStock = Number(selectedItem?.usable_quantity) || 0;
  const parsedQty = Number(qty) || 0;

  const submitStock = async (keepOpenForAnother: boolean) => {
    setErrorMsg(null);
    setStatusMsg(null);

    if (!selectedItem) {
      setErrorMsg("Choose a medicine first.");
      return;
    }
    if (parsedQty <= 0) {
      setErrorMsg("Enter how many units came in (at least 1).");
      return;
    }
    if (!batchNumber.trim()) {
      setErrorMsg("Enter the batch number.");
      return;
    }
    if (selectedItem.is_expiry_controlled && !expiryMonth) {
      setErrorMsg("Expiry month is required for this item.");
      return;
    }

    const expiryIso = expiryMonth ? monthInputToLastDayIso(expiryMonth) : null;
    const parsedPrice = Number(unitPriceRupees);
    const pricePaise =
      !Number.isNaN(parsedPrice) && parsedPrice > 0
        ? Math.round(parsedPrice * 100)
        : 0;

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = createIdempotencyKey("inv2-rcv");
    }

    setSubmitting(true);
    try {
      await receiveInventoryStock(
        {
          item_id: selectedItem.id,
          transaction_type: "STOCK_RECEIVED",
          quantity: parsedQty,
          batch_number: batchNumber.trim(),
          expiry_date: expiryIso,
          supplier: supplier.trim() || null,
          invoice_number: invoiceNumber.trim() || null,
          received_date: receivedDate || todayStr,
          purchase_price_paise: pricePaise,
        },
        idempotencyKeyRef.current
      );

      idempotencyKeyRef.current = null;
      onSaved();

      if (keepOpenForAnother) {
        const savedName = selectedItem.name;
        setSelectedItem(null);
        setPickerQuery("");
        setQty("");
        setBatchNumber("");
        setExpiryMonth("");
        setUnitPriceRupees("");
        setStatusMsg(
          `Saved ${parsedQty} \u00d7 ${savedName}. Search and choose the next item.`
        );
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else {
        onClose();
      }
    } catch (err: unknown) {
      logger.warn("AddStockDialogV2", "Failed to save incoming stock", {
        itemId: selectedItem.id,
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save stock entry."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="inv2-dlg-bg"
      role="dialog"
      aria-modal="true"
      aria-labelledby="inv2-dlg-ttl"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        className="inv2-dlg"
        onSubmit={(e) => {
          e.preventDefault();
          void submitStock(false);
        }}
      >
        <div className="inv2-dh">
          <div>
            <h2 id="inv2-dlg-ttl">Add stock</h2>
            <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
              Adds a new batch to this medicine (never creates a duplicate).
            </small>
          </div>
          <button
            type="button"
            className="inv2-btn"
            aria-label="Close"
            disabled={submitting}
            onClick={onClose}
          >
            {"\u2715"}
          </button>
        </div>

        <div className="inv2-db">
          <div>
            <label htmlFor="inv2-med-search">Medicine</label>
            {selectedItem ? (
              <div className="inv2-picker-selected" style={{ marginTop: 5 }}>
                <div className="min-w-0">
                  <div className="truncate" style={{ fontWeight: 700, fontSize: 14 }}>
                    {selectedItem.name}
                  </div>
                  <small style={{ color: "var(--inv2-mute)", fontWeight: 500 }}>
                    Currently in stock: {currentStock} {selectedItem.unit}
                  </small>
                </div>
                <button
                  type="button"
                  className="inv2-btn"
                  disabled={submitting}
                  onClick={() => {
                    setSelectedItem(null);
                    setPickerQuery("");
                    setStatusMsg(null);
                  }}
                >
                  Change
                </button>
              </div>
            ) : (
              <div style={{ marginTop: 5 }}>
                <input
                  id="inv2-med-search"
                  ref={searchInputRef}
                  type="search"
                  placeholder="Type medicine name, salt, or brand..."
                  value={pickerQuery}
                  onChange={(e) => {
                    setPickerQuery(e.target.value);
                    setStatusMsg(null);
                  }}
                />
                <div className="inv2-picker-list" role="listbox" aria-label="Matching medicines">
                  {pickerLoading ? (
                    <div style={{ padding: "10px 12px", fontSize: 12.5, color: "var(--inv2-mute)" }}>
                      Searching medicines...
                    </div>
                  ) : pickerResults.length === 0 ? (
                    <div style={{ padding: "10px 12px", fontSize: 12.5, color: "var(--inv2-mute)" }}>
                      No medicines found.
                    </div>
                  ) : (
                    pickerResults.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        role="option"
                        aria-selected={false}
                        className="inv2-picker-item"
                        onClick={() => {
                          setSelectedItem(item);
                          setUnitPriceRupees(paiseToRupeesInput(item.purchase_price_paise));
                          setStatusMsg(null);
                        }}
                      >
                        <span className="truncate" style={{ fontWeight: 600 }}>
                          {item.name}
                        </span>
                        <span style={{ fontSize: 12, color: "var(--inv2-mute)", flexShrink: 0 }}>
                          {item.usable_quantity} {item.unit}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <label htmlFor="inv2-num">
            How many {selectedItem ? pluralizeUnit(selectedItem.unit) : "units"} came in?
          </label>
          <div className="inv2-count">
            <button
              type="button"
              aria-label="One less"
              onClick={() => setQty(String(Math.max(1, parsedQty - 1)))}
            >
              {"\u2212"}
            </button>
            <input
              id="inv2-num"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              placeholder="0"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              required
            />
            <button
              type="button"
              aria-label="One more"
              onClick={() => setQty(String(Math.max(1, parsedQty + 1)))}
            >
              +
            </button>
          </div>

          <p className="inv2-after" role="status">
            {statusMsg ||
              (selectedItem && parsedQty > 0
                ? `After saving you will have ${currentStock + parsedQty} ${selectedItem.unit}`
                : "")}
          </p>

          <div className="inv2-pair">
            <label>
              Batch number
              <input
                type="text"
                placeholder="Printed on the pack"
                value={batchNumber}
                onChange={(e) => setBatchNumber(e.target.value)}
                required
              />
            </label>
            <label>
              Expiry month
              <input
                type="month"
                value={expiryMonth}
                onChange={(e) => setExpiryMonth(e.target.value)}
                required={Boolean(selectedItem?.is_expiry_controlled)}
              />
            </label>
          </div>

          <details className="inv2-details">
            <summary>Supplier and bill (optional)</summary>
            <div className="inv2-pair">
              <label>
                Supplier
                <input
                  type="text"
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                />
              </label>
              <label>
                Bill number
                <input
                  type="text"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                />
              </label>
              <label>
                Date received
                <input
                  type="date"
                  value={receivedDate}
                  onChange={(e) => setReceivedDate(e.target.value)}
                />
              </label>
              <label>
                Cost per unit ({"\u20b9"})
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={unitPriceRupees}
                  onChange={(e) => setUnitPriceRupees(e.target.value)}
                />
              </label>
            </div>
          </details>

          {errorMsg && (
            <div role="alert" className="inv2-alert">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="inv2-df">
          <button
            type="button"
            className="inv2-btn"
            disabled={submitting}
            onClick={() => void submitStock(true)}
          >
            Save and add another
          </button>
          <button type="submit" className="inv2-btn go" disabled={submitting}>
            {submitting ? "Saving..." : "Save stock"}
          </button>
        </div>
      </form>
    </div>
  );
}
