"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Loader2, PackagePlus, Plus, Trash2 } from "lucide-react";
import {
  receiveInventoryStock,
  type InventoryItem,
  type InventoryReceiveType,
  type InventoryStockMutationResponse,
  type InventoryStockReceivePayload,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import Badge from "@/components/ui/Badge";
import Card from "@/components/ui/Card";
import StatusBanner from "@/components/ui/StatusBanner";
import {
  computeLineTotalPaise,
  formatInrFromPaise,
  formatQuantity,
  generateIdempotencyKey,
  getLocalTodayIso,
  INVENTORY_RECEIVE_TYPES,
  isDateExpired,
  parsePositiveQuantity,
  rupeesToPaise,
  toNumericQuantity,
} from "./inventoryConstants";

const FIELD_CLS =
  "w-full h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500";
const LABEL_CLS = "block text-xs font-semibold text-hospital-textMain mb-1";

export interface StockIntakeTabProps {
  items: InventoryItem[];
  loading?: boolean;
  onOpenAddItem: () => void;
  onOpenWriteOff: (item: InventoryItem) => void;
  onStockReceived: (responses: InventoryStockMutationResponse[]) => void;
}

export interface IntakeRowDraft {
  rowId: string;
  itemId: string;
  batchNumber: string;
  expiryDate: string;
  quantityRaw: string;
  unitCostRaw: string;
}

export interface IntakeRowAnalysis {
  row: IntakeRowDraft;
  item: InventoryItem | null;
  lineTotalPaise: number | null;
  error: string | null;
  payload: InventoryStockReceivePayload | null;
}

export interface IntakeDraftValidation {
  headerError: string | null;
  rows: IntakeRowAnalysis[];
  grandTotalPaise: number;
  hasErrors: boolean;
}

let rowCounter = 0;

export function createEmptyIntakeRow(defaultItemId = ""): IntakeRowDraft {
  rowCounter += 1;
  return {
    rowId: `intake-row-${rowCounter}`,
    itemId: defaultItemId,
    batchNumber: "",
    expiryDate: "",
    quantityRaw: "",
    unitCostRaw: "",
  };
}

export function validateIntakeDraft(params: {
  rows: readonly IntakeRowDraft[];
  activeItems: readonly InventoryItem[];
  transactionType: InventoryReceiveType;
  supplier: string;
  invoiceNumber: string;
  receivedDate: string;
}): IntakeDraftValidation {
  const { rows, activeItems, transactionType, supplier, invoiceNumber, receivedDate } = params;
  const trimmedDate = receivedDate.trim();
  const headerError =
    !trimmedDate || !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)
      ? "Received date is required."
      : null;

  const trimmedSupplier = supplier.trim() || null;
  const trimmedInvoice = invoiceNumber.trim() || null;
  let grandTotalPaise = 0;

  const analyzedRows: IntakeRowAnalysis[] = rows.map((row) => {
    const item = activeItems.find((it) => it.id === row.itemId && it.is_active) ?? null;
    const parsedQty = parsePositiveQuantity(row.quantityRaw);
    const pricePaise = rupeesToPaise(row.unitCostRaw);
    const lineTotalPaise = computeLineTotalPaise(row.quantityRaw, row.unitCostRaw);
    const trimmedExpiry = row.expiryDate.trim();

    let error: string | null = null;
    if (!item) {
      error = "Select an active inventory item.";
    } else if (parsedQty === null) {
      error = "Quantity must be greater than 0 (up to 3 decimals).";
    } else if (pricePaise === null) {
      error = "Unit cost must be a valid non-negative INR amount (up to 2 decimals).";
    } else if (item.is_expiry_controlled && !trimmedExpiry) {
      error = "Expiry date is required for expiry-controlled items.";
    } else if (trimmedExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)) {
      error = "Enter a valid expiry date.";
    }

    if (lineTotalPaise !== null && lineTotalPaise > 0) {
      grandTotalPaise += lineTotalPaise;
    }

    const payload: InventoryStockReceivePayload | null =
      !error && !headerError && item && parsedQty !== null && pricePaise !== null
        ? {
            item_id: item.id,
            transaction_type: transactionType,
            quantity: parsedQty,
            purchase_price_paise: pricePaise,
            expiry_date: trimmedExpiry || null,
            received_date: trimmedDate,
            batch_number: row.batchNumber.trim() || null,
            supplier: trimmedSupplier,
            invoice_number: trimmedInvoice,
          }
        : null;

    return { row, item, lineTotalPaise, error, payload };
  });

  const hasErrors = Boolean(headerError) || analyzedRows.length === 0 || analyzedRows.some((r) => r.error !== null);
  return { headerError, rows: analyzedRows, grandTotalPaise, hasErrors };
}

export default function StockIntakeTab({
  items,
  loading = false,
  onOpenAddItem,
  onOpenWriteOff,
  onStockReceived,
}: StockIntakeTabProps) {
  const activeItems = useMemo(() => items.filter((item) => item.is_active), [items]);
  const expiredItems = useMemo(
    () => items.filter((item) => toNumericQuantity(item.expired_quantity) > 0),
    [items]
  );

  const [transactionType, setTransactionType] = useState<InventoryReceiveType>("STOCK_RECEIVED");
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [receivedDate, setReceivedDate] = useState(() => getLocalTodayIso());
  const [rows, setRows] = useState<IntakeRowDraft[]>(() => [
    createEmptyIntakeRow(activeItems[0]?.id ?? ""),
  ]);
  const [writeOffItemId, setWriteOffItemId] = useState(() => activeItems[0]?.id ?? "");
  const [showValidation, setShowValidation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const submittingRef = useRef(false);
  const rowIdempotencyKeysRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    const firstActiveId = activeItems[0]?.id ?? "";
    setRows((prev) =>
      prev.map((row) =>
        row.itemId && activeItems.some((it) => it.id === row.itemId)
          ? row
          : { ...row, itemId: firstActiveId }
      )
    );
    setWriteOffItemId((prev) =>
      prev && activeItems.some((it) => it.id === prev) ? prev : firstActiveId
    );
  }, [activeItems]);

  const validation = useMemo(
    () =>
      validateIntakeDraft({
        rows,
        activeItems,
        transactionType,
        supplier,
        invoiceNumber,
        receivedDate,
      }),
    [rows, activeItems, transactionType, supplier, invoiceNumber, receivedDate]
  );

  const clearRowIdempotencyKeys = () => {
    rowIdempotencyKeysRef.current.clear();
  };

  const updateRow = (rowId: string, patch: Partial<IntakeRowDraft>) => {
    rowIdempotencyKeysRef.current.delete(rowId);
    setRows((prev) => prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
  };

  const handleAddRow = () => {
    setRows((prev) => [...prev, createEmptyIntakeRow(activeItems[0]?.id ?? "")]);
  };

  const handleRemoveRow = (rowId: string) => {
    rowIdempotencyKeysRef.current.delete(rowId);
    setRows((prev) => (prev.length > 1 ? prev.filter((row) => row.rowId !== rowId) : prev));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;

    setShowValidation(true);
    setSuccessMsg(null);

    if (validation.hasErrors) {
      const firstRowErr = validation.rows.find((r) => r.error)?.error;
      setErrorMsg(validation.headerError ?? firstRowErr ?? "Fix intake row errors before submitting.");
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    const succeededRowIds = new Set<string>();
    const responses: InventoryStockMutationResponse[] = [];

    try {
      for (const entry of validation.rows) {
        if (!entry.payload) continue;
        let key = rowIdempotencyKeysRef.current.get(entry.row.rowId);
        if (!key) {
          key = generateIdempotencyKey();
          rowIdempotencyKeysRef.current.set(entry.row.rowId, key);
        }
        const response = await receiveInventoryStock(entry.payload, key);
        succeededRowIds.add(entry.row.rowId);
        rowIdempotencyKeysRef.current.delete(entry.row.rowId);
        responses.push(response);
      }

      setRows([createEmptyIntakeRow(activeItems[0]?.id ?? "")]);
      setShowValidation(false);
      setSuccessMsg(
        `Recorded ${responses.length} stock batch receipt${responses.length === 1 ? "" : "s"}.`
      );
      onStockReceived(responses);
    } catch (err) {
      logger.error("Failed to record stock intake batch", err);
      if (succeededRowIds.size > 0) {
        setRows((prev) => prev.filter((row) => !succeededRowIds.has(row.rowId)));
        onStockReceived(responses);
      }
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save stock intake batch."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const selectedWriteOffItem =
    activeItems.find((item) => item.id === writeOffItemId) ?? activeItems[0] ?? null;

  return (
    <div className="space-y-4">
      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}
      {successMsg && <StatusBanner variant="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />}

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-hospital-textMain">Batch Stock Intake</h2>
            <p className="text-xs text-hospital-textSubtle">
              Receive one or more supplier batches against a shared invoice and receipt date.
            </p>
          </div>
          <Badge variant="outline" className="bg-brand-50 text-brand-700 border-brand-200">
            {rows.length} {rows.length === 1 ? "Row" : "Rows"}
          </Badge>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-2xl border border-hospital-border bg-hospital-surface p-3.5">
            <div>
              <label htmlFor="intake-tx-type" className={LABEL_CLS}>Receipt Type</label>
              <select id="intake-tx-type" value={transactionType} onChange={(e) => { setTransactionType(e.target.value as InventoryReceiveType); clearRowIdempotencyKeys(); }} disabled={submitting} className={FIELD_CLS}>
                {INVENTORY_RECEIVE_TYPES.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
              </select>
            </div>
            <div>
              <label htmlFor="intake-supplier" className={LABEL_CLS}>Supplier</label>
              <input id="intake-supplier" type="text" maxLength={200} value={supplier} onChange={(e) => { setSupplier(e.target.value); clearRowIdempotencyKeys(); }} disabled={submitting} placeholder="Distributor / vendor" className={FIELD_CLS} />
            </div>
            <div>
              <label htmlFor="intake-invoice" className={LABEL_CLS}>Invoice #</label>
              <input id="intake-invoice" type="text" maxLength={100} value={invoiceNumber} onChange={(e) => { setInvoiceNumber(e.target.value); clearRowIdempotencyKeys(); }} disabled={submitting} placeholder="e.g., INV-8821" className={FIELD_CLS} />
            </div>
            <div>
              <label htmlFor="intake-received-date" className={LABEL_CLS}>Received Date <span className="text-rose-600">*</span></label>
              <input id="intake-received-date" type="date" required value={receivedDate} onChange={(e) => { setReceivedDate(e.target.value); clearRowIdempotencyKeys(); }} disabled={submitting} className={FIELD_CLS} />
            </div>
          </div>

          <div className="space-y-2.5">
            {validation.rows.map(({ row, item, lineTotalPaise, error }, idx) => (
              <div key={row.rowId} className="rounded-2xl border border-hospital-border bg-white p-3.5 space-y-2.5">
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                  <div className="md:col-span-4">
                    <label htmlFor={`intake-item-${row.rowId}`} className={LABEL_CLS}>Item #{idx + 1} <span className="text-rose-600">*</span></label>
                    <select id={`intake-item-${row.rowId}`} value={row.itemId} onChange={(e) => updateRow(row.rowId, { itemId: e.target.value })} disabled={submitting || activeItems.length === 0} className={FIELD_CLS}>
                      {activeItems.length === 0 ? (<option value="">No active items available</option>) : activeItems.map((it) => (<option key={it.id} value={it.id}>{it.name} ({it.unit})</option>))}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor={`intake-batch-${row.rowId}`} className={LABEL_CLS}>Batch #</label>
                    <input id={`intake-batch-${row.rowId}`} type="text" maxLength={100} value={row.batchNumber} onChange={(e) => updateRow(row.rowId, { batchNumber: e.target.value })} disabled={submitting} placeholder="B-2026-01" className={FIELD_CLS} />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor={`intake-expiry-${row.rowId}`} className={LABEL_CLS}>Expiry Date {item?.is_expiry_controlled && <span className="text-rose-600">*</span>}</label>
                    <input id={`intake-expiry-${row.rowId}`} type="date" required={Boolean(item?.is_expiry_controlled)} value={row.expiryDate} onChange={(e) => updateRow(row.rowId, { expiryDate: e.target.value })} disabled={submitting} className={FIELD_CLS} />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor={`intake-qty-${row.rowId}`} className={LABEL_CLS}>Qty Received {item ? `(${item.unit})` : ""} <span className="text-rose-600">*</span></label>
                    <input id={`intake-qty-${row.rowId}`} type="number" min="0.001" step="any" value={row.quantityRaw} onChange={(e) => updateRow(row.rowId, { quantityRaw: e.target.value })} disabled={submitting} placeholder="0" className={`${FIELD_CLS} tabular-nums`} />
                  </div>
                  <div className="md:col-span-2">
                    <label htmlFor={`intake-cost-${row.rowId}`} className={LABEL_CLS}>Unit Cost (₹)</label>
                    <div className="flex items-center gap-1.5">
                      <input id={`intake-cost-${row.rowId}`} type="number" min="0" step="0.01" value={row.unitCostRaw} onChange={(e) => updateRow(row.rowId, { unitCostRaw: e.target.value })} disabled={submitting} placeholder="0.00" className={`${FIELD_CLS} tabular-nums`} />
                      <button
                        type="button" onClick={() => handleRemoveRow(row.rowId)} disabled={submitting || rows.length <= 1} aria-label={`Remove row ${idx + 1}`}
                        className="shrink-0 h-10 w-10 rounded-xl border border-hospital-borderDark bg-white text-hospital-textMuted hover:text-rose-700 hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    {showValidation && error && <span className="font-semibold text-rose-700">{error}</span>}
                    {isDateExpired(row.expiryDate) && (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                        Past expiry date will be recorded as expired stock.
                      </span>
                    )}
                  </div>
                  <span className="font-semibold text-hospital-textMuted tabular-nums ml-auto">
                    Line Total: {formatInrFromPaise(lineTotalPaise ?? 0)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-hospital-border">
            <button type="button" onClick={handleAddRow} disabled={submitting || activeItems.length === 0} className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface disabled:opacity-50 transition-colors cursor-pointer">
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>Add Row</span>
            </button>

            <div className="flex flex-wrap items-center gap-3">
              <div className="text-right">
                <span className="text-[11px] uppercase tracking-wide text-hospital-textSubtle block">Grand Total</span>
                <span className="text-sm font-bold text-hospital-textMain tabular-nums">{formatInrFromPaise(validation.grandTotalPaise)}</span>
              </div>
              <button type="submit" disabled={submitting || loading || activeItems.length === 0} className="inline-flex items-center gap-1.5 h-10 px-4 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer">
                {submitting ? (
                  <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /><span>Saving Intake...</span></>
                ) : (
                  <><PackagePlus className="w-4 h-4" aria-hidden="true" /><span>Record Stock Intake</span></>
                )}
              </button>
            </div>
          </div>
        </form>
      </Card>

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-hospital-textMain">Catalog &amp; Disposal Tools</h3>
            <p className="text-xs text-hospital-textSubtle">Add new catalog items or jump directly to write-off expired or damaged batches.</p>
          </div>
          <button type="button" onClick={onOpenAddItem} className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-xl border border-brand-200 bg-brand-50 text-xs font-semibold text-brand-700 hover:bg-brand-100 transition-colors cursor-pointer">
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>+ New Catalog Item</span>
          </button>
        </div>

        <div className="rounded-2xl border border-hospital-border bg-hospital-surface p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-bold text-hospital-textMain">Write-Off Expired / Damaged</h4>
            <div className="flex items-center gap-2">
              <select aria-label="Select active item to write off or adjust" value={writeOffItemId} onChange={(e) => setWriteOffItemId(e.target.value)} disabled={activeItems.length === 0} className="h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500">
                {activeItems.length === 0 ? (<option value="">No active items</option>) : activeItems.map((it) => (<option key={it.id} value={it.id}>{it.name} ({formatQuantity(it.usable_quantity)} {it.unit})</option>))}
              </select>
              <button type="button" disabled={!selectedWriteOffItem} onClick={() => selectedWriteOffItem && onOpenWriteOff(selectedWriteOffItem)} className="h-10 px-3 rounded-xl border border-hospital-borderDark bg-white text-xs font-semibold text-hospital-textMain hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer">
                Write Off / Adjust
              </button>
            </div>
          </div>

          {expiredItems.length > 0 ? (
            <div className="divide-y divide-hospital-border rounded-xl border border-rose-200 bg-white">
              {expiredItems.map((item) => (
                <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-hospital-textMain truncate">{item.name}</p>
                    <p className="text-[11px] font-medium text-rose-700 tabular-nums">Expired: {formatQuantity(item.expired_quantity)} {item.unit}</p>
                  </div>
                  <button type="button" onClick={() => onOpenWriteOff(item)} className="h-10 px-3 rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer">
                    Write Off Expired
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-hospital-textSubtle">No expired stock batches pending write-off.</p>
          )}
        </div>
      </Card>
    </div>
  );
}
