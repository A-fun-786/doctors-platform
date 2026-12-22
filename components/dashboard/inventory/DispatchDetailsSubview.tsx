"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import {
  dispatchInventoryStock,
  type InventoryBatch,
  type InventoryDispatchResponse,
  type InventoryItem,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import EmptyState from "@/components/ui/EmptyState";
import QuantityStepper from "@/components/ui/QuantityStepper";
import StatusBanner from "@/components/ui/StatusBanner";
import { fetchDispatchItemBatches } from "./DispatchConfirmModal";
import { formatDisplayDate, formatQuantity, generateIdempotencyKey, toNumericQuantity } from "./inventoryConstants";
import {
  buildInitialDispatchQuantities,
  stepDispatchQuantity,
  validateDispatchDraft,
} from "./inventoryDispatchUtils";

const PAYMENT_MODES = ["Cash", "UPI", "Card", "Insurance"] as const;
type PaymentMode = (typeof PAYMENT_MODES)[number];
const MAX_PATIENT_NAME_LENGTH = 120;
const MAX_REFERENCE_LENGTH = 100;
const MAX_REASON_LENGTH = 255;
const MAX_NOTES_LENGTH = 255;

export interface DispatchDetailsSubviewProps {
  items: InventoryItem[];
  initialQuantities?: Readonly<Record<string, number>>;
  onBack: () => void;
  onRemoveItem?: (itemId: string) => void;
  onSuccess: (response: InventoryDispatchResponse) => void;
}

/**
 * In-screen Stitch Dispatch Details subview:
 * - Selected Items list with quantity steppers, FEFO batch preview, and remove control
 * - Patient & Payment Details form (Patient name, phone/ID, prescribing doctor/notes, Payment mode)
 */
export default function DispatchDetailsSubview({
  items,
  initialQuantities,
  onBack,
  onRemoveItem,
  onSuccess,
}: DispatchDetailsSubviewProps) {
  const itemIdsKey = items.map((item) => item.id).join("|");
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const [quantities, setQuantities] = useState<Record<string, string>>(() => {
    const defaults = buildInitialDispatchQuantities(items);
    if (!initialQuantities) return defaults;
    const merged: Record<string, string> = { ...defaults };
    for (const item of items) {
      const q = initialQuantities[item.id];
      if (typeof q === "number" && Number.isFinite(q) && q > 0) {
        const max = toNumericQuantity(item.usable_quantity);
        merged[item.id] = formatQuantity(Math.min(q, max > 0 ? max : q));
      }
    }
    return merged;
  });

  const [batchesByItem, setBatchesByItem] = useState<Record<string, InventoryBatch[]>>({});
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [doctorNotes, setDoctorNotes] = useState("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("Cash");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const submitLockRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(generateIdempotencyKey());

  useEffect(() => {
    const currentItems = itemsRef.current;
    setBatchesByItem({});
    setErrorMsg(null);
    idempotencyKeyRef.current = generateIdempotencyKey();

    let cancelled = false;
    if (currentItems.length > 0) {
      setBatchesLoading(true);
      fetchDispatchItemBatches(currentItems)
        .then((loaded) => {
          if (!cancelled) setBatchesByItem(loaded);
        })
        .catch((err) => {
          if (!cancelled) {
            setErrorMsg(err instanceof Error ? err.message : "Failed to load batch availability.");
          }
        })
        .finally(() => {
          if (!cancelled) setBatchesLoading(false);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [itemIdsKey]);

  const reasonSummary = useMemo(() => {
    const cleanPatient = patientName.trim();
    return (cleanPatient ? `${cleanPatient} (${paymentMode})` : `OPD Dispatch (${paymentMode})`).slice(
      0,
      MAX_REASON_LENGTH
    );
  }, [patientName, paymentMode]);

  const validation = useMemo(
    () =>
      validateDispatchDraft({
        items,
        quantities,
        batchesByItem,
        referenceNumber: patientPhone.trim().slice(0, MAX_REFERENCE_LENGTH) || paymentMode,
        notes: (doctorNotes.trim()
          ? `${reasonSummary} — ${doctorNotes.trim()}`
          : reasonSummary
        ).slice(0, MAX_NOTES_LENGTH),
      }),
    [items, quantities, batchesByItem, patientPhone, paymentMode, doctorNotes, reasonSummary]
  );

  const totalUnits = useMemo(
    () =>
      validation.lines.reduce(
        (sum, line) => sum + (line.parsedQuantity && line.parsedQuantity > 0 ? line.parsedQuantity : 0),
        0
      ),
    [validation.lines]
  );

  const updateItemQuantity = (itemId: string, nextValue: string) => {
    idempotencyKeyRef.current = generateIdempotencyKey();
    setQuantities((prev) => ({ ...prev, [itemId]: nextValue }));
  };

  const handleRefreshAvailability = async () => {
    if (batchesLoading || items.length === 0) return;
    setBatchesLoading(true);
    setErrorMsg(null);
    idempotencyKeyRef.current = generateIdempotencyKey();
    try {
      const loaded = await fetchDispatchItemBatches(items);
      setBatchesByItem(loaded);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to refresh batch availability.");
    } finally {
      setBatchesLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitLockRef.current || submitting || batchesLoading) return;
    if (!patientName.trim()) {
      setErrorMsg("Patient name is required.");
      return;
    }
    if (validation.hasErrors || !validation.payload) {
      const firstErr = validation.lines.find((l) => l.error)?.error;
      setErrorMsg(firstErr ?? "Fix quantity errors before confirming dispatch.");
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const payload = {
        ...validation.payload,
        reason: reasonSummary.slice(0, MAX_REASON_LENGTH),
      };
      const response = await dispatchInventoryStock(payload, idempotencyKeyRef.current);
      idempotencyKeyRef.current = generateIdempotencyKey();
      onSuccess(response);
    } catch (err) {
      logger.error("Failed to dispatch inventory stock", err);
      setErrorMsg(err instanceof Error ? err.message : "Failed to confirm dispatch.");
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to Inventory"
            className="inline-flex items-center gap-1.5 h-10 px-3 rounded-xl bg-white border border-hospital-border text-hospital-textMain hover:bg-hospital-surface text-xs font-semibold shadow-2xs transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span className="sm:hidden">Back</span>
            <span className="hidden sm:inline">Back to Inventory</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-base sm:text-xl font-bold text-hospital-textMain truncate">
              Dispatch Details
            </h2>
            <p className="hidden sm:block text-xs text-hospital-textSubtle truncate">
              Adjust selected item quantities, enter patient details, and confirm dispatch.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center px-3 py-1 rounded-full bg-brand-50 text-brand-700 border border-brand-200 text-xs font-semibold shrink-0 tabular-nums">
          {items.length} {items.length === 1 ? "item" : "items"} selected
        </span>
      </div>

      {errorMsg && <StatusBanner variant="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />}

      <section aria-label="Selected Items" className="bg-hospital-card border border-hospital-border rounded-2xl p-4 sm:p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-hospital-border">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-hospital-textMain">Selected Items</h3>
            <p className="text-xs text-hospital-textSubtle">Adjust quantities or remove items before confirming (FEFO auto-allocated).</p>
          </div>
          <button
            type="button"
            onClick={() => void handleRefreshAvailability()}
            disabled={batchesLoading || items.length === 0}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-hospital-border bg-white text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${batchesLoading ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Refresh Availability</span>
          </button>
        </div>

        {items.length === 0 ? (
          <EmptyState
            variant="dashed"
            description="No items selected for dispatch. Return to Inventory to select items."
            action={
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-2xs cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                <span>Select Items in Inventory</span>
              </button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {validation.lines.map((line) => {
              const { item, availableQuantity, rawQuantity, splitsResult, error } = line;
              const numVal = toNumericQuantity(rawQuantity);
              return (
                <div key={item.id} className="bg-hospital-surface border border-hospital-border rounded-xl p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs sm:text-sm font-bold text-hospital-textMain truncate">{item.name}</p>
                      <p className="font-mono text-xs text-hospital-textSubtle truncate">
                        {item.sku ? `${item.sku} · ` : ""}{formatQuantity(availableQuantity)} {item.unit} available
                      </p>
                    </div>
                    <QuantityStepper
                      editable
                      value={numVal}
                      rawValue={rawQuantity}
                      min={0.001}
                      max={availableQuantity}
                      disabled={submitting}
                      decreaseDisabled={submitting || numVal <= 1}
                      increaseDisabled={submitting || availableQuantity <= 0 || numVal >= availableQuantity}
                      itemLabel={item.name}
                      onDecrease={() => updateItemQuantity(item.id, stepDispatchQuantity(rawQuantity, -1, availableQuantity))}
                      onIncrease={() => updateItemQuantity(item.id, stepDispatchQuantity(rawQuantity, 1, availableQuantity))}
                      onRawChange={(next) => updateItemQuantity(item.id, next)}
                      onRemove={onRemoveItem ? () => onRemoveItem(item.id) : undefined}
                      className="shrink-0"
                    />
                  </div>
                  {error && <p className="text-xs font-semibold text-rose-700">{error}</p>}
                  {!error && splitsResult.splits.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {splitsResult.splits.map((s) => (
                        <span key={s.batchId} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-hospital-border text-[11px] font-medium text-hospital-textMuted tabular-nums">
                          <span>{s.batchNumber || "Batch"}</span>
                          {s.expiryDate && <span>· {formatDisplayDate(s.expiryDate)}</span>}
                          <strong className="text-brand-700">−{formatQuantity(s.takeQuantity)} {item.unit}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Patient & Payment Details Card */}
      <section
        aria-label="Patient & Payment Details"
        className="bg-hospital-card border border-hospital-border rounded-2xl p-4 sm:p-5 shadow-2xs"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="bg-hospital-surface border border-hospital-border rounded-xl p-3.5 sm:p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="dispatch-patient-name" className="block text-xs font-semibold text-hospital-textMain">
                  Patient name <span className="text-rose-600">*</span>
                </label>
                <input
                  id="dispatch-patient-name"
                  type="text"
                  required
                  maxLength={MAX_PATIENT_NAME_LENGTH}
                  value={patientName}
                  onChange={(e) => {
                    idempotencyKeyRef.current = generateIdempotencyKey();
                    setPatientName(e.target.value);
                  }}
                  placeholder="e.g. Rajesh Verma"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-hospital-borderDark text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="dispatch-patient-phone" className="block text-xs font-semibold text-hospital-textMain">
                  Patient phone / ID
                </label>
                <input
                  id="dispatch-patient-phone"
                  type="text"
                  maxLength={MAX_REFERENCE_LENGTH}
                  value={patientPhone}
                  onChange={(e) => {
                    idempotencyKeyRef.current = generateIdempotencyKey();
                    setPatientPhone(e.target.value);
                  }}
                  placeholder="e.g. +91 98765 43210"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-hospital-borderDark text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="dispatch-patient-note" className="block text-xs font-semibold text-hospital-textMain">
                  Prescribing doctor / Notes
                </label>
                <input
                  id="dispatch-patient-note"
                  type="text"
                  maxLength={MAX_NOTES_LENGTH}
                  value={doctorNotes}
                  onChange={(e) => {
                    idempotencyKeyRef.current = generateIdempotencyKey();
                    setDoctorNotes(e.target.value);
                  }}
                  placeholder="e.g. Dr. Priya Nair · OPD"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-hospital-borderDark text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-hospital-textMain">
                Payment mode <span className="text-rose-600">*</span>
              </span>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2" role="radiogroup" aria-label="Payment mode">
                {PAYMENT_MODES.map((mode) => {
                  const active = paymentMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => {
                        idempotencyKeyRef.current = generateIdempotencyKey();
                        setPaymentMode(mode);
                      }}
                      className={`min-h-[40px] px-4 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? "border-brand-600 bg-brand-600 text-white shadow-2xs"
                          : "border-hospital-border bg-white text-hospital-textMain hover:border-brand-500"
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="bg-hospital-surface border border-hospital-border rounded-xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="block text-xs font-medium text-hospital-textSubtle">
                Dispatch summary
              </span>
              <p className="text-base font-bold text-brand-700 tabular-nums">
                {formatQuantity(totalUnits)} {totalUnits === 1 ? "unit" : "units"} across {items.length}{" "}
                {items.length === 1 ? "item" : "items"}
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting || batchesLoading || items.length === 0 || validation.hasErrors}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-sm font-semibold shadow-2xs transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Confirming...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>Confirm Dispatch</span>
                </>
              )}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
