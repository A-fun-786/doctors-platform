"use client";

import React from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { InventoryReceiveType } from "@/lib/api";
import { INVENTORY_RECEIVE_TYPES } from "./inventoryConstants";

export interface AddStockMoreDetailsProps {
  isOpen: boolean;
  onToggle: () => void;
  batchNumber: string;
  onBatchNumberChange: (val: string) => void;
  transactionType: InventoryReceiveType;
  onTransactionTypeChange: (val: InventoryReceiveType) => void;
  supplier: string;
  onSupplierChange: (val: string) => void;
  invoiceNumber: string;
  onInvoiceNumberChange: (val: string) => void;
  notes: string;
  onNotesChange: (val: string) => void;
}

export default function AddStockMoreDetails({
  isOpen,
  onToggle,
  batchNumber,
  onBatchNumberChange,
  transactionType,
  onTransactionTypeChange,
  supplier,
  onSupplierChange,
  invoiceNumber,
  onInvoiceNumberChange,
  notes,
  onNotesChange,
}: AddStockMoreDetailsProps) {
  return (
    <div className="rounded-xl border border-hospital-border bg-hospital-surface/60 overflow-hidden">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={onToggle}
        className="w-full flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-hospital-textMain hover:bg-hospital-surface transition-colors cursor-pointer"
      >
        <span>More Details (Batch, Supplier, Invoice, Notes)</span>
        {isOpen ? (
          <ChevronUp className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-hospital-textMuted" aria-hidden="true" />
        )}
      </button>

      {isOpen && (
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
              onChange={(e) => onBatchNumberChange(e.target.value)}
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
              onChange={(e) =>
                onTransactionTypeChange(e.target.value as InventoryReceiveType)
              }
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
              onChange={(e) => onSupplierChange(e.target.value)}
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
              onChange={(e) => onInvoiceNumberChange(e.target.value)}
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
              onChange={(e) => onNotesChange(e.target.value)}
              placeholder="Optional receipt notes"
              className="w-full h-10 px-3.5 rounded-xl border border-hospital-borderDark bg-white text-sm text-hospital-textMain focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>
      )}
    </div>
  );
}
