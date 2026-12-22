"use client";

import React, { useEffect, useRef, useState } from "react";
import { dispatchInventoryStock, InventoryItem } from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  createIdempotencyKey,
  formatPackRuleLabel,
  getDispenseStep,
  pluralizeUnit,
  stepDispenseQty,
} from "./inventoryV2Utils";
import { useEscapeKey } from "./useEscapeKey";

interface DispenseDialogV2Props {
  open: boolean;
  item: InventoryItem | null;
  onClose: () => void;
  onDispensed: () => void;
}

export default function DispenseDialogV2({
  open,
  item,
  onClose,
  onDispensed,
}: DispenseDialogV2Props) {
  const [qty, setQty] = useState(1);
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open || !item) return;
    const step = getDispenseStep(item);
    setQty(step);
    setReference("");
    setReason("");
    setErrorMsg(null);
    idempotencyKeyRef.current = null;
  }, [open, item]);

  useEffect(() => {
    idempotencyKeyRef.current = null;
  }, [qty, reference, reason]);

  useEscapeKey(open, submitting, onClose);

  if (!open || !item) return null;

  const avail = Number(item.usable_quantity) || 0;
  const step = getDispenseStep(item);
  const packRule = formatPackRuleLabel(item);
  const exceedsStock = qty > avail;
  const remainingAfter = Math.max(0, avail - qty);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (qty <= 0 || qty > avail) {
      setErrorMsg(`Enter a quantity between ${step} and ${avail}.`);
      return;
    }
    if (item.allow_loose_sale === false && step > 1 && qty % step !== 0) {
      setErrorMsg(`This medicine can only be given in multiples of ${step}.`);
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = createIdempotencyKey("inv2-disp");
    }

    setSubmitting(true);
    try {
      await dispatchInventoryStock(
        {
          items: [{ item_id: item.id, quantity: qty }],
          reference_number: reference.trim() || null,
          reason: reason.trim() || "Counter dispense",
        },
        idempotencyKeyRef.current
      );
      idempotencyKeyRef.current = null;
      onDispensed();
      onClose();
    } catch (err: unknown) {
      logger.warn("DispenseDialogV2", "Failed to dispense stock", {
        itemId: item.id,
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Could not complete dispense."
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
      aria-labelledby="inv2-disp-ttl"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form className="inv2-dlg" onSubmit={(e) => void handleSubmit(e)}>
        <div className="inv2-dh">
          <div>
            <h2 id="inv2-disp-ttl">Give / Sell stock</h2>
            <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
              {item.name}
              {packRule ? ` \u00b7 ${packRule}` : ""}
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
          <label htmlFor="inv2-disp-qty">
            How many {pluralizeUnit(item.unit)} to give?
            <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
              Available now: {avail} {item.unit}
              {step > 1 ? ` \u00b7 Steps by ${step}` : ""}
            </small>
          </label>

          <div className="inv2-count">
            <button
              type="button"
              aria-label="Decrease quantity"
              onClick={() =>
                setQty((prev) => stepDispenseQty(prev, -1, item, avail))
              }
            >
              {"\u2212"}
            </button>
            <input
              id="inv2-disp-qty"
              type="number"
              min={step}
              max={avail}
              step={step}
              value={qty}
              onChange={(e) => setQty(Math.max(0, Number(e.target.value) || 0))}
              required
            />
            <button
              type="button"
              aria-label="Increase quantity"
              onClick={() =>
                setQty((prev) => stepDispenseQty(prev, 1, item, avail))
              }
            >
              +
            </button>
          </div>

          <p
            className="inv2-after"
            role="status"
            style={exceedsStock ? { color: "var(--inv2-bad)" } : undefined}
          >
            {exceedsStock
              ? `Only ${avail} ${item.unit} available in stock.`
              : `Left in stock after saving: ${remainingAfter} ${item.unit}`}
          </p>

          <div className="inv2-pair">
            <label>
              Patient / Bill ref (optional)
              <input
                type="text"
                placeholder="e.g. Patient name or bill #"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </label>
            <label>
              Note (optional)
              <input
                type="text"
                placeholder="e.g. OPD prescription"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </div>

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
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="inv2-btn go"
            disabled={submitting || avail < step}
          >
            {submitting ? "Saving..." : "Confirm & deduct"}
          </button>
        </div>
      </form>
    </div>
  );
}
