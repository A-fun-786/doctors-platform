"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import {
  receiveInventoryStock,
  type InventoryItem,
  type InventoryReceiveType,
  type InventoryStockMutationResponse,
  type InventoryStockReceivePayload,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import StatusBanner from "@/components/ui/StatusBanner";
import StockIntakeItemSearch from "./StockIntakeItemSearch";
import {
  computeLineTotalPaise,
  formatInrFromPaise,
  generateIdempotencyKey,
  getLocalTodayIso,
  INVENTORY_RECEIVE_TYPES,
  isDateExpired,
  parsePositiveQuantity,
  rupeesToPaise,
} from "./inventoryConstants";

const FIELD_CLS =
  "w-full h-10 px-3 rounded-xl border border-hospital-border bg-white text-sm text-hospital-textMain placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500";
const LABEL_CLS = "block text-xs font-semibold text-hospital-textMain mb-1";

export interface StockIntakeTabProps {
  items: InventoryItem[];
  loading?: boolean;
  onOpenAddItem: () => void;
  onOpenWriteOff?: (item: InventoryItem) => void;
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
  purchaseDate?: string;
}): IntakeDraftValidation {
  const { rows, activeItems, transactionType, supplier, invoiceNumber, receivedDate, purchaseDate } = params;
  const trimmedDate = receivedDate.trim();
  const headerError =
    !trimmedDate || !/^\d{4}-\d{2}-\d{2}$/.test(trimmedDate)
      ? "Received date is required."
      : null;

  const trimmedSupplier = supplier.trim() || null;
  const trimmedInvoice = invoiceNumber.trim() || null;
  const trimmedPurchaseDate = purchaseDate?.trim() || "";
  const noteText =
    trimmedPurchaseDate && trimmedPurchaseDate !== trimmedDate
      ? `Purchase date: ${trimmedPurchaseDate}`
      : undefined;
  let grandTotalPaise = 0;

  const analyzedRows: IntakeRowAnalysis[] = rows.map((row) => {
    const item = activeItems.find((it) => it.id === row.itemId && it.is_active) ?? null;
    const parsedQty = parsePositiveQuantity(row.quantityRaw);
    const pricePaise = rupeesToPaise(row.unitCostRaw);
    const lineTotalPaise = computeLineTotalPaise(row.quantityRaw, row.unitCostRaw);
    const trimmedExpiry = row.expiryDate.trim();

    let error: string | null = null;
    if (!item) error = "Select an active inventory item.";
    else if (parsedQty === null) error = "Quantity must be greater than 0 (up to 3 decimals).";
    else if (pricePaise === null) error = "Unit cost must be a valid non-negative INR amount (up to 2 decimals).";
    else if (item.is_expiry_controlled && !trimmedExpiry) error = "Expiry date is required for expiry-controlled items.";
    else if (trimmedExpiry && !/^\d{4}-\d{2}-\d{2}$/.test(trimmedExpiry)) error = "Enter a valid expiry date.";

    if (lineTotalPaise !== null && lineTotalPaise > 0) grandTotalPaise += lineTotalPaise;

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
            ...(noteText ? { notes: noteText } : {}),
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
  onStockReceived,
}: StockIntakeTabProps) {
  const activeItems = useMemo(() => items.filter((item) => item.is_active), [items]);

  const [transactionType, setTransactionType] = useState<InventoryReceiveType>("STOCK_RECEIVED");
  const [supplier, setSupplier] = useState("");
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [purchaseDate, setPurchaseDate] = useState(() => getLocalTodayIso());
  const [purchaseDateEdited, setPurchaseDateEdited] = useState(false);
  const [receivedDate, setReceivedDate] = useState(() => getLocalTodayIso());
  const [rows, setRows] = useState<IntakeRowDraft[]>(() => [createEmptyIntakeRow(activeItems[0]?.id ?? "")]);
  const [showValidation, setShowValidation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const rowIdempotencyKeysRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    const firstActiveId = activeItems[0]?.id ?? "";
    setRows((prev) => prev.map((row) => (row.itemId && activeItems.some((it) => it.id === row.itemId) ? row : { ...row, itemId: firstActiveId })));
  }, [activeItems]);
  const validation = useMemo(
    () => validateIntakeDraft({ rows, activeItems, transactionType, supplier, invoiceNumber, receivedDate, purchaseDate: purchaseDateEdited ? purchaseDate : undefined }),
    [rows, activeItems, transactionType, supplier, invoiceNumber, receivedDate, purchaseDate, purchaseDateEdited]
  );
  const clearRowIdempotencyKeys = () => { rowIdempotencyKeysRef.current.clear(); };
  const updateRow = (rowId: string, patch: Partial<IntakeRowDraft>) => {
    rowIdempotencyKeysRef.current.delete(rowId);
    setRows((prev) => prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row)));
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
      setSuccessMsg(`Recorded ${responses.length} stock batch receipt${responses.length === 1 ? "" : "s"}.`);
      onStockReceived(responses);
    } catch (err) {
      logger.error("Failed to record stock intake batch", err);
      if (succeededRowIds.size > 0) {
        setRows((prev) => prev.filter((row) => !succeededRowIds.has(row.rowId)));
        onStockReceived(responses);
      }
      setErrorMsg(err instanceof Error ? err.message : "Failed to save stock intake batch.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const primary = validation.rows[0];

  return (
    <div className="space-y-4">
      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}
      {successMsg && <StatusBanner variant="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />}

      <section aria-label="Stock Intake" className="bg-hospital-card border border-hospital-border rounded-2xl p-4 sm:p-6 shadow-2xs space-y-5">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-hospital-textMain">Stock Intake</h2>
          <p className="text-xs sm:text-sm text-hospital-textSubtle mt-0.5">
            <span className="sm:hidden">Search an existing item or register a new item.</span>
            <span className="hidden sm:inline">Search an existing item to replenish stock or register a new inventory item.</span>
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <StockIntakeItemSearch
            activeItems={activeItems}
            selectedItemId={primary?.row.itemId ?? ""}
            onSelectItem={(itemId) => { if (primary) updateRow(primary.row.rowId, { itemId }); }}
            onOpenAddItem={onOpenAddItem}
          />

          <div className="p-4 sm:p-5 rounded-xl border border-hospital-border bg-white space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-hospital-textMain">Stock Entry Details</h3>
              <select id="intake-tx-type" aria-label="Receipt Type" value={transactionType} onChange={(e) => { setTransactionType(e.target.value as InventoryReceiveType); clearRowIdempotencyKeys(); }} disabled={submitting} className="h-8 px-2.5 rounded-lg border border-hospital-border bg-hospital-surface text-xs font-semibold text-hospital-textMuted focus:outline-none focus:ring-2 focus:ring-brand-500">
                {INVENTORY_RECEIVE_TYPES.map((opt) => (<option key={opt.value} value={opt.value}>{opt.label}</option>))}
              </select>
            </div>

            {primary && (
              <div className="space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor={`intake-qty-${primary.row.rowId}`} className={LABEL_CLS}>Quantity received <span className="text-rose-600">*</span></label>
                    <input id={`intake-qty-${primary.row.rowId}`} type="number" min="0.001" step="any" value={primary.row.quantityRaw} onChange={(e) => updateRow(primary.row.rowId, { quantityRaw: e.target.value })} disabled={submitting} placeholder="Enter quantity" className={`${FIELD_CLS} tabular-nums`} />
                  </div>
                  <div>
                    <label htmlFor={`intake-cost-${primary.row.rowId}`} className={LABEL_CLS}>Purchase price / unit <span className="text-rose-600">*</span></label>
                    <div className="relative">
                      <span className="text-xs text-hospital-textSubtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none">₹</span>
                      <input id={`intake-cost-${primary.row.rowId}`} type="number" min="0" step="0.01" value={primary.row.unitCostRaw} onChange={(e) => updateRow(primary.row.rowId, { unitCostRaw: e.target.value })} disabled={submitting} placeholder="0.00" className="w-full h-10 pl-7 pr-3 rounded-xl border border-hospital-border bg-white text-sm text-hospital-textMain tabular-nums placeholder:text-hospital-textSubtle focus:outline-none focus:ring-2 focus:ring-brand-500" />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="intake-supplier" className={LABEL_CLS}>Supplier <span className="text-rose-600">*</span></label>
                    <input id="intake-supplier" type="text" maxLength={200} value={supplier} onChange={(e) => { setSupplier(e.target.value); clearRowIdempotencyKeys(); }} disabled={submitting} placeholder="Select supplier" className={FIELD_CLS} />
                  </div>
                  <div>
                    <label htmlFor="intake-invoice" className={LABEL_CLS}>Invoice number</label>
                    <input id="intake-invoice" type="text" maxLength={100} value={invoiceNumber} onChange={(e) => { setInvoiceNumber(e.target.value); clearRowIdempotencyKeys(); }} disabled={submitting} placeholder="INV-0001" className={`${FIELD_CLS} font-mono`} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="intake-purchase-date" className={LABEL_CLS}>Purchase date <span className="text-rose-600">*</span></label>
                    <input id="intake-purchase-date" type="date" value={purchaseDate} onChange={(e) => { setPurchaseDate(e.target.value); setPurchaseDateEdited(true); clearRowIdempotencyKeys(); }} disabled={submitting} className={FIELD_CLS} />
                  </div>
                  <div>
                    <label htmlFor="intake-received-date" className={LABEL_CLS}>Received date <span className="text-rose-600">*</span></label>
                    <input id="intake-received-date" type="date" required value={receivedDate} onChange={(e) => { const v = e.target.value; setReceivedDate(v); if (!purchaseDateEdited) setPurchaseDate(v); clearRowIdempotencyKeys(); }} disabled={submitting} className={FIELD_CLS} />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor={`intake-batch-${primary.row.rowId}`} className={LABEL_CLS}>Batch number</label>
                    <input id={`intake-batch-${primary.row.rowId}`} type="text" maxLength={100} value={primary.row.batchNumber} onChange={(e) => updateRow(primary.row.rowId, { batchNumber: e.target.value })} disabled={submitting} placeholder="Enter batch number" className={`${FIELD_CLS} font-mono`} />
                  </div>
                  <div>
                    <label htmlFor={`intake-expiry-${primary.row.rowId}`} className={LABEL_CLS}>Expiry date {primary.item?.is_expiry_controlled && <span className="text-rose-600">*</span>}</label>
                    <input id={`intake-expiry-${primary.row.rowId}`} type="date" required={Boolean(primary.item?.is_expiry_controlled)} value={primary.row.expiryDate} onChange={(e) => updateRow(primary.row.rowId, { expiryDate: e.target.value })} disabled={submitting} className={FIELD_CLS} />
                  </div>
                </div>

                <select id={`intake-item-${primary.row.rowId}`} aria-label="Item #1" value={primary.row.itemId} onChange={(e) => updateRow(primary.row.rowId, { itemId: e.target.value })} disabled={submitting || activeItems.length === 0} className="sr-only">
                  {activeItems.map((it) => (<option key={it.id} value={it.id}>{it.name} ({it.unit})</option>))}
                </select>

                {(showValidation && primary.error) || isDateExpired(primary.row.expiryDate) ? (
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {showValidation && primary.error && <span className="font-semibold text-rose-700">{primary.error}</span>}
                    {isDateExpired(primary.row.expiryDate) && (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-800">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600" aria-hidden="true" />
                        Past expiry date will be recorded as expired stock.
                      </span>
                    )}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className={`flex flex-col-reverse sm:flex-row sm:items-center gap-3 pt-1 ${validation.grandTotalPaise > 0 ? "sm:justify-between" : "sm:justify-end"}`}>
            {validation.grandTotalPaise > 0 && (
              <span className="text-xs font-semibold text-hospital-textMuted tabular-nums">
                Total: <strong className="text-hospital-textMain">{formatInrFromPaise(validation.grandTotalPaise)}</strong>
              </span>
            )}

            <button type="submit" disabled={submitting || loading || activeItems.length === 0} className="w-full sm:w-auto inline-flex items-center justify-center gap-2 h-11 px-5 rounded-xl bg-brand-700 hover:bg-brand-800 text-white text-sm font-semibold disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-2xs cursor-pointer">
              {submitting ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /><span>Saving Intake...</span></> : <><CheckCircle2 className="w-4 h-4" aria-hidden="true" /><span>Save Stock Intake</span></>}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
