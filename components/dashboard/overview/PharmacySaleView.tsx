"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  dispatchInventoryStock,
  getInventoryItems,
  InventoryItem,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { formatDateToYYYYMMDD } from "../calendar/calendarUtils";
import {
  createIdempotencyKey,
  formatPackRuleLabel,
  getDispenseStep,
  paiseToRupeesNumber,
  stepDispenseQty,
} from "../inventory-v2/inventoryV2Utils";
import {
  computePharmacySaleTotals,
  formatOverviewInr,
  validatePharmacySale,
} from "./overviewUtils";
import PharmacyInvoiceModal, {
  CompletedSaleInvoice,
  PharmacyPaymentMode,
} from "./PharmacyInvoiceModal";

interface CartLine {
  item: InventoryItem;
  qty: number;
  rateRupees: number;
}

interface PharmacySaleViewProps {
  clinicName: string;
  clinicDomain?: string;
  inventoryItems: InventoryItem[];
  initialItem?: InventoryItem | null;
  onSaleCompleted: () => void;
}

export default function PharmacySaleView({
  clinicName,
  clinicDomain,
  inventoryItems,
  initialItem,
  onSaleCompleted,
}: PharmacySaleViewProps) {
  const [customerName, setCustomerName] = useState("");
  const [prescribingDoctor, setPrescribingDoctor] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<InventoryItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [cart, setCart] = useState<CartLine[]>(() => {
    if (!initialItem) return [];
    const avail = Number(initialItem.usable_quantity) || 0;
    const step = getDispenseStep(initialItem);
    const defaultRate = paiseToRupeesNumber(initialItem.selling_price_paise);
    return avail >= step ? [{ item: initialItem, qty: step, rateRupees: defaultRate }] : [];
  });
  const [discountPct, setDiscountPct] = useState<string>("");
  const [mode, setMode] = useState<PharmacyPaymentMode>("Cash");
  const [cashReceived, setCashReceived] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completedInvoice, setCompletedInvoice] =
    useState<CompletedSaleInvoice | null>(null);

  const medInputRef = useRef<HTMLInputElement | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const searchSeqRef = useRef(0);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const timer = setTimeout(() => {
      getInventoryItems({
        search: q,
        include_inactive: false,
        page: 1,
        page_size: 12,
      })
        .then((res) => {
          if (seq === searchSeqRef.current) {
            setSearchHits(res.items || []);
          }
        })
        .catch((err: unknown) => {
          if (seq !== searchSeqRef.current) return;
          logger.warn("PharmacySaleView", "Failed to search medicines", {
            error: err instanceof Error ? err.message : String(err),
          });
          setSearchHits([]);
        })
        .finally(() => {
          if (seq === searchSeqRef.current) setSearching(false);
        });
    }, 180);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const addItemToCart = useCallback((item: InventoryItem) => {
    const avail = Number(item.usable_quantity) || 0;
    const step = getDispenseStep(item);
    if (avail < step) return;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.item.id === item.id);
      if (idx >= 0) {
        return prev.map((c, i) =>
          i === idx
            ? { ...c, qty: stepDispenseQty(c.qty, 1, item, avail) }
            : c
        );
      }
      const defaultRate = paiseToRupeesNumber(item.selling_price_paise);
      return [...prev, { item, qty: step, rateRupees: defaultRate }];
    });
    setSearchQuery("");
    setError(null);
    medInputRef.current?.focus();
  }, []);

  const { subtotal, discountRupees, gstRupees, totalRupees: total } = useMemo(
    () => computePharmacySaleTotals(cart, discountPct),
    [cart, discountPct]
  );
  const parsedCash = Number(cashReceived) || 0;

  const validationError = useMemo(() => {
    const baseErr = validatePharmacySale(
      customerName,
      cart.map((c) => ({
        name: c.item.name,
        qty: c.qty,
        rateRupees: c.rateRupees,
        availableStock: Number(c.item.usable_quantity) || 0,
      }))
    );
    if (baseErr) return baseErr;
    for (const c of cart) {
      const step = getDispenseStep(c.item);
      if (c.item.allow_loose_sale === false && step > 1 && c.qty % step !== 0) {
        return `${c.item.name} must be sold in whole packs of ${step}.`;
      }
    }
    return null;
  }, [customerName, cart]);

  // Clear idempotency key whenever the dispatch payload changes so retries after
  // validation/409 edits never reuse a key generated for an earlier cart.
  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [cart, customerName, prescribingDoctor, mode]);

  const canSubmit = !validationError && !submitting;

  const handleSubmitSale = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = createIdempotencyKey("pos");
    }

    const suffix =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID().slice(0, 6).toUpperCase()
        : Math.random().toString(36).slice(2, 8).toUpperCase();
    const dateStamp = formatDateToYYYYMMDD(new Date()).replace(/-/g, "");
    const invoiceNo = `INV-${dateStamp}-${suffix}`;
    const cleanCustomer = customerName.trim();
    const cleanDoctor = prescribingDoctor.trim();

    try {
      await dispatchInventoryStock(
        {
          items: cart.map((c) => ({
            item_id: c.item.id,
            quantity: c.qty,
          })),
          reference_number: invoiceNo,
          reason: `Counter sale (${mode}) — ${cleanCustomer}`,
          notes: cleanDoctor ? `Prescribed by ${cleanDoctor}` : undefined,
        },
        idempotencyKeyRef.current
      );

      idempotencyKeyRef.current = null;

      setCompletedInvoice({
        invoiceNo,
        customerName: cleanCustomer,
        prescribingDoctor: cleanDoctor,
        mode,
        time: new Date().toLocaleString("en-IN", {
          day: "numeric",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        }),
        lines: cart.map((c) => ({
          id: c.item.id,
          name: c.item.name,
          expiry: c.item.nearest_expiry_date?.slice(0, 7) || "\u2014",
          qty: c.qty,
          unit: c.item.unit,
          rateRupees: c.rateRupees,
          amountRupees: c.qty * c.rateRupees,
        })),
        subtotal,
        discountRupees,
        gstRupees,
        totalRupees: total,
      });
    } catch (err: unknown) {
      logger.warn("PharmacySaleView", "Failed to dispatch pharmacy sale", {
        error: err instanceof Error ? err.message : String(err),
      });
      setError(
        err instanceof Error
          ? err.message
          : "Failed to complete sale. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  }, [
    canSubmit,
    cart,
    customerName,
    discountRupees,
    gstRupees,
    mode,
    prescribingDoctor,
    subtotal,
    total,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (completedInvoice) return;
      if (e.key === "F9") {
        e.preventDefault();
        void handleSubmitSale();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [completedInvoice, handleSubmitSale]);

  return (
    <div className="ov-pos">
      {completedInvoice && (
        <PharmacyInvoiceModal
          clinicName={clinicName}
          clinicDomain={clinicDomain}
          invoice={completedInvoice}
          onDone={onSaleCompleted}
        />
      )}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700"
        >
          {error}
        </div>
      )}

      <div className="ov-card ov-bar0">
        <div>
          <div className="ov-s" style={{ marginBottom: 4 }}>
            Patient ID or customer name
          </div>
          <input
            type="text"
            className="ov-search"
            autoComplete="off"
            placeholder="Patient ID or customer name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
          />
          <div className="ov-s" style={{ marginTop: 4 }}>
            Clinic patient or walk-in customer name for the invoice.
          </div>
        </div>

        <div>
          <div className="ov-s" style={{ marginBottom: 4 }}>
            Name on invoice
          </div>
          <b style={{ fontSize: 16 }}>{customerName.trim() || "\u2014"}</b>
        </div>

        <div>
          <div className="ov-s" style={{ marginBottom: 4 }}>
            Prescribing doctor
          </div>
          <input
            type="text"
            className="ov-search"
            placeholder="Doctor name"
            value={prescribingDoctor}
            onChange={(e) => setPrescribingDoctor(e.target.value)}
          />
        </div>
      </div>

      <div className="ov-card">
        <input
          ref={medInputRef}
          type="search"
          className="ov-search"
          autoComplete="off"
          placeholder="Search medicine, salt or SKU, then press Enter"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const firstAvailable = searchHits.find(
                (item) => (Number(item.usable_quantity) || 0) >= getDispenseStep(item)
              );
              if (firstAvailable) addItemToCart(firstAvailable);
            }
          }}
        />

        {searchQuery.trim() && (
          <div>
            {searching ? (
              <div className="ov-s" style={{ padding: "4px 2px" }}>
                Searching medicines...
              </div>
            ) : searchHits.length === 0 ? (
              <div className="ov-s" style={{ padding: "4px 2px" }}>
                No match. Try the medicine name, salt, or SKU.
              </div>
            ) : (
              searchHits.map((item) => {
                const avail = Number(item.usable_quantity) || 0;
                const step = getDispenseStep(item);
                const packRule = formatPackRuleLabel(item);
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="ov-btn ov-hit"
                    disabled={avail < step}
                    onClick={() => addItemToCart(item)}
                  >
                    <span>
                      <b>{item.name}</b>{" "}
                      {item.generic_name && (
                        <span className="ov-s">{item.generic_name}</span>
                      )}
                      {packRule && (
                        <span className="ov-s"> {"\u00b7"} {packRule}</span>
                      )}
                    </span>
                    <span className="ov-s">
                      {avail >= step
                        ? `${avail} ${item.unit} in stock`
                        : avail > 0
                        ? `Only ${avail} left (needs ${step})`
                        : "Out of stock"}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        )}

        <div style={{ overflowX: "auto" }}>
          <table className="ov-tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>Medicine</th>
                <th>Expiry</th>
                <th>Qty</th>
                <th>Rate ({"\u20b9"})</th>
                <th>Amount</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {cart.length === 0 ? (
                <tr>
                  <td colSpan={7} className="ov-empty">
                    {inventoryItems.length === 0
                      ? "No inventory items available yet. Add stock in Inventory first."
                      : "Type a medicine above and press Enter."}
                  </td>
                </tr>
              ) : (
                cart.map((line, idx) => {
                  const avail = Number(line.item.usable_quantity) || 0;
                  const step = getDispenseStep(line.item);
                  const packRule = formatPackRuleLabel(line.item);
                  const over = line.qty > avail;
                  return (
                    <tr key={line.item.id}>
                      <td>{idx + 1}</td>
                      <td>
                        <b>{line.item.name}</b>
                        <div className="ov-s">
                          {line.item.generic_name || line.item.category}
                          {packRule ? ` \u00b7 ${packRule}` : ""}
                        </div>
                      </td>
                      <td>{line.item.nearest_expiry_date?.slice(0, 7) || "\u2014"}</td>
                      <td>
                        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                          <button
                            type="button"
                            className="ov-btn"
                            style={{ height: 34, padding: "0 8px" }}
                            aria-label={`Decrease quantity for ${line.item.name}`}
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((c, i) =>
                                  i === idx
                                    ? { ...c, qty: stepDispenseQty(c.qty, -1, c.item, avail) }
                                    : c
                                )
                              )
                            }
                          >
                            {"\u2212"}
                          </button>
                          <input
                            type="number"
                            min={step}
                            step={step}
                            className="ov-search"
                            style={{ width: 64, height: 34, textAlign: "center" }}
                            aria-label={`Quantity for ${line.item.name}`}
                            value={line.qty}
                            onChange={(e) => {
                              const val = Math.max(step, parseInt(e.target.value, 10) || step);
                              setCart((prev) =>
                                prev.map((c, i) =>
                                  i === idx ? { ...c, qty: val } : c
                                )
                              );
                            }}
                          />
                          <button
                            type="button"
                            className="ov-btn"
                            style={{ height: 34, padding: "0 8px" }}
                            aria-label={`Increase quantity for ${line.item.name}`}
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((c, i) =>
                                  i === idx
                                    ? { ...c, qty: stepDispenseQty(c.qty, 1, c.item, avail) }
                                    : c
                                )
                              )
                            }
                          >
                            +
                          </button>
                        </div>
                        {over && (
                          <div className="ov-tag w" style={{ marginTop: 4 }}>
                            Only {avail}
                          </div>
                        )}
                      </td>
                      <td>
                        <input
                          type="number"
                          min={0}
                          className="ov-search"
                          style={{ width: 84, height: 34 }}
                          aria-label={`Unit price for ${line.item.name}`}
                          value={line.rateRupees}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setCart((prev) =>
                              prev.map((c, i) =>
                                i === idx ? { ...c, rateRupees: val } : c
                              )
                            );
                          }}
                        />
                      </td>
                      <td>
                        <b>{formatOverviewInr(line.qty * line.rateRupees)}</b>
                      </td>
                      <td>
                        <button
                          type="button"
                          className="ov-btn"
                          style={{ height: 32, padding: "0 10px" }}
                          aria-label={`Remove ${line.item.name}`}
                          onClick={() =>
                            setCart((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          {"\u2715"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="ov-card ov-pay">
        <div>
          <div className="ov-row2">
            <span>Subtotal</span>
            <span>{formatOverviewInr(subtotal)}</span>
          </div>
          <div className="ov-row2">
            <span>Discount</span>
            <span>{formatOverviewInr(discountRupees)}</span>
          </div>
          <div className="ov-row2">
            <span>GST included (5%)</span>
            <span>
              {"\u20b9"}
              {gstRupees.toFixed(2)}
            </span>
          </div>
          <div className="ov-big">
            <span>Total</span>
            <b>{formatOverviewInr(total)}</b>
          </div>
          {mode === "Cash" && parsedCash > 0 && (
            <div className="ov-row2">
              <span>{parsedCash >= total ? "Change to return" : "Still short"}</span>
              <b>{formatOverviewInr(Math.abs(parsedCash - total))}</b>
            </div>
          )}
        </div>

        <div>
          <div className="ov-s" style={{ marginBottom: 4 }}>
            Discount %
          </div>
          <input
            type="number"
            min={0}
            max={100}
            className="ov-search"
            value={discountPct}
            onChange={(e) => setDiscountPct(e.target.value)}
          />

          <div className="ov-acts" style={{ margin: "10px 0" }}>
            {(["Cash", "UPI", "Card", "Pay later"] as PharmacyPaymentMode[]).map((m) => (
              <button
                key={m}
                type="button"
                className={`ov-btn${mode === m ? " p" : ""}`}
                onClick={() => setMode(m)}
              >
                {m}
              </button>
            ))}
          </div>

          {mode === "Cash" && (
            <div style={{ marginBottom: 8 }}>
              <div className="ov-s" style={{ marginBottom: 4 }}>
                Cash received
              </div>
              <input
                type="number"
                min={0}
                className="ov-search"
                value={cashReceived}
                onChange={(e) => setCashReceived(e.target.value)}
              />
            </div>
          )}

          <button
            type="button"
            className="ov-btn p"
            style={{ width: "100%", marginTop: 4 }}
            disabled={!canSubmit}
            onClick={() => void handleSubmitSale()}
          >
            {submitting
              ? "Dispensing..."
              : mode === "Pay later"
              ? "Save as due (F9)"
              : "Collect and dispense (F9)"}
          </button>

          {validationError && (
            <div
              className="ov-tag w"
              style={{ marginTop: 8, whiteSpace: "normal", display: "inline-block" }}
            >
              {validationError}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
