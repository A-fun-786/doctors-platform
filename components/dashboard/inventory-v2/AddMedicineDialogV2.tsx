"use client";

import React, { useEffect, useState } from "react";
import {
  createInventoryItem,
  InventoryCategory,
  InventoryItem,
  InventoryUnit,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import { rupeesInputToPaise } from "./inventoryV2Utils";
import { INVENTORY_CATEGORIES, INVENTORY_UNITS } from "./types";
import { useEscapeKey } from "./useEscapeKey";

interface AddMedicineDialogV2Props {
  open: boolean;
  onClose: () => void;
  onCreated: (item: InventoryItem, openAddStock: boolean) => void;
}

export default function AddMedicineDialogV2({
  open,
  onClose,
  onCreated,
}: AddMedicineDialogV2Props) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState<InventoryCategory>("Medicines");
  const [unit, setUnit] = useState<InventoryUnit>("Strip");
  const [packSize, setPackSize] = useState("10");
  const [purchasePriceRupees, setPurchasePriceRupees] = useState("");
  const [sellingPriceRupees, setSellingPriceRupees] = useState("");
  const [allowLooseSale, setAllowLooseSale] = useState(true);
  const [minThreshold, setMinThreshold] = useState("10");
  const [isExpiryControlled, setIsExpiryControlled] = useState(true);
  const [brand, setBrand] = useState("");
  const [genericName, setGenericName] = useState("");
  const [strength, setStrength] = useState("");
  const [sku, setSku] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setCategory("Medicines");
    setUnit("Strip");
    setPackSize("10");
    setPurchasePriceRupees("");
    setSellingPriceRupees("");
    setAllowLooseSale(true);
    setMinThreshold("10");
    setIsExpiryControlled(true);
    setBrand("");
    setGenericName("");
    setStrength("");
    setSku("");
    setErrorMsg(null);
  }, [open]);

  useEscapeKey(open, submitting, onClose);

  if (!open) return null;

  const parsedPackSize = Math.max(1, Math.floor(Number(packSize) || 1));

  const handleSave = async (openAddStockAfter: boolean) => {
    setErrorMsg(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg("Enter the medicine or item name.");
      return;
    }

    const purchasePaise = rupeesInputToPaise(purchasePriceRupees);
    const sellingPaise = rupeesInputToPaise(sellingPriceRupees);

    if (purchasePaise === null) {
      setErrorMsg("Enter a valid item price (0 or more).");
      return;
    }
    if (sellingPaise === null) {
      setErrorMsg("Enter a valid selling price (0 or more).");
      return;
    }

    const parsedMin = Math.max(0, Number(minThreshold) || 0);
    setSubmitting(true);
    try {
      const created = await createInventoryItem({
        name: trimmedName,
        category,
        unit,
        pack_size: parsedPackSize,
        allow_loose_sale: allowLooseSale,
        purchase_price_paise: purchasePaise,
        selling_price_paise: sellingPaise,
        min_stock_threshold: parsedMin,
        is_expiry_controlled: isExpiryControlled,
        brand: brand.trim() || null,
        generic_name: genericName.trim() || null,
        strength: strength.trim() || null,
        sku: sku.trim() || null,
      });
      onCreated(created, openAddStockAfter);
    } catch (err: unknown) {
      logger.warn("AddMedicineDialogV2", "Failed to create medicine", {
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save medicine."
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
      aria-labelledby="inv2-new-med-ttl"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <form
        className="inv2-dlg"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSave(true);
        }}
      >
        <div className="inv2-dh">
          <div>
            <h2 id="inv2-new-med-ttl">New medicine</h2>
            <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
              Add a medicine once, then add stock batches anytime.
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
          <label>
            Medicine or item name *
            <input
              type="text"
              placeholder="e.g. Paracetamol 500mg"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>

          <div className="inv2-pair">
            <label>
              Category
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as InventoryCategory)
                }
              >
                {INVENTORY_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <label>
              Counted by (Unit)
              <select
                value={unit}
                onChange={(e) => setUnit(e.target.value as InventoryUnit)}
              >
                {INVENTORY_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="inv2-pair">
            <label>
              Item price ({"\u20b9"}) *
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="e.g. 25.00"
                value={purchasePriceRupees}
                onChange={(e) => setPurchasePriceRupees(e.target.value)}
                required
              />
            </label>

            <label>
              Selling price ({"\u20b9"}) *
              <input
                type="number"
                min={0}
                step="0.01"
                placeholder="e.g. 35.00"
                value={sellingPriceRupees}
                onChange={(e) => setSellingPriceRupees(e.target.value)}
                required
              />
            </label>
          </div>

          {(() => {
            const p = rupeesInputToPaise(purchasePriceRupees);
            const s = rupeesInputToPaise(sellingPriceRupees);
            return p !== null && s !== null && s < p ? (
              <div
                role="status"
                style={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: "var(--inv2-warn)",
                  background: "var(--inv2-wbg)",
                  border: "1px solid var(--inv2-wbd)",
                  borderRadius: 10,
                  padding: "7px 10px",
                }}
              >
                Selling price is lower than item price. Double-check before saving.
              </div>
            ) : null;
          })()}

          <div className="inv2-pair">
            <label>
              Units per {unit.toLowerCase()}
              <input
                type="number"
                min={1}
                max={1000}
                step={1}
                value={packSize}
                onChange={(e) => setPackSize(e.target.value)}
              />
            </label>

            <label>
              Low stock alert below
              <input
                type="number"
                min={0}
                step={1}
                value={minThreshold}
                onChange={(e) => setMinThreshold(e.target.value)}
              />
            </label>
          </div>

          <label className="inv2-check-card">
            <input
              type="checkbox"
              checked={allowLooseSale}
              onChange={(e) => setAllowLooseSale(e.target.checked)}
            />
            <span>
              <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>
                Allow selling single units (loose)
              </span>
              <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
                {allowLooseSale
                  ? "Staff can sell 1 unit at a time."
                  : `Staff can only sell whole packs (jumps by ${parsedPackSize}).`}
              </small>
            </span>
          </label>

          <label className="inv2-check-card">
            <input
              type="checkbox"
              checked={isExpiryControlled}
              onChange={(e) => setIsExpiryControlled(e.target.checked)}
            />
            <span>
              <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>
                Has expiry date
              </span>
              <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
                Ask for expiry month whenever adding stock for this item.
              </small>
            </span>
          </label>

          <details className="inv2-details">
            <summary>More details (optional)</summary>
            <div className="inv2-pair">
              <label>
                Brand
                <input
                  type="text"
                  placeholder="e.g. Cipla"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                />
              </label>
              <label>
                Salt / Formula
                <input
                  type="text"
                  placeholder="e.g. Acetaminophen"
                  value={genericName}
                  onChange={(e) => setGenericName(e.target.value)}
                />
              </label>
              <label>
                Strength
                <input
                  type="text"
                  placeholder="e.g. 500mg"
                  value={strength}
                  onChange={(e) => setStrength(e.target.value)}
                />
              </label>
              <label>
                Clinic code (SKU)
                <input
                  type="text"
                  placeholder="Optional"
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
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
            onClick={() => void handleSave(false)}
          >
            Save only
          </button>
          <button type="submit" className="inv2-btn go" disabled={submitting}>
            {submitting ? "Saving..." : "Save & add stock"}
          </button>
        </div>
      </form>
    </div>
  );
}
