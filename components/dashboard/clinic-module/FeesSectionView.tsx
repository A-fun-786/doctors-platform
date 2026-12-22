"use client";

import React, { useState } from "react";
import type {
  DoctorFeeRow,
  PaymentMethodRow,
  ServicePriceRow,
} from "./clinicModuleTypes";
import { EditableListCard, ToggleRowListCard } from "./EditableListCard";

interface FeesSectionViewProps {
  doctorFees: DoctorFeeRow[];
  freeFollowUpDays: string;
  services: ServicePriceRow[];
  payments: PaymentMethodRow[];
  invoicePrefix: string;
  invoiceNextNumber: string;
  invoiceTaxPct: string;
  invoiceMaxDiscountPct: string;
  onUpdateDoctorFee: (id: string, newFee: string, followUpFee: string) => void;
  onFreeFollowUpDaysChange: (val: string) => void;
  onAddService: (name: string, price: string) => void;
  onUpdateService: (id: string, name: string, price: string) => void;
  onTogglePayment: (id: string) => void;
  onInvoicePrefixChange: (val: string) => void;
  onInvoiceNextNumberChange: (val: string) => void;
  onInvoiceTaxPctChange: (val: string) => void;
  onInvoiceMaxDiscountPctChange: (val: string) => void;
}

export default function FeesSectionView({
  doctorFees,
  freeFollowUpDays,
  services,
  payments,
  invoicePrefix,
  invoiceNextNumber,
  invoiceTaxPct,
  invoiceMaxDiscountPct,
  onUpdateDoctorFee,
  onFreeFollowUpDaysChange,
  onAddService,
  onUpdateService,
  onTogglePayment,
  onInvoicePrefixChange,
  onInvoiceNextNumberChange,
  onInvoiceTaxPctChange,
  onInvoiceMaxDiscountPctChange,
}: FeesSectionViewProps) {
  const [editingFeeId, setEditingFeeId] = useState<string | null>(null);
  const [newFeeDraft, setNewFeeDraft] = useState("");
  const [followUpDraft, setFollowUpDraft] = useState("");

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
      {/* Left Column: Consultation fees & Service price list */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-2 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug mb-1">
            Consultation fees
          </h2>

          {doctorFees.map((doc) => (
            <div
              key={doc.id}
              className="flex flex-col gap-2 py-2 border-t border-slate-100"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-bold text-hospital-textMain truncate">
                    {doc.name}
                  </div>
                  <div className="text-xs text-hospital-textMuted truncate">
                    New {doc.newFee} · Follow-up {doc.followUpFee}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (editingFeeId === doc.id) {
                      setEditingFeeId(null);
                    } else {
                      setEditingFeeId(doc.id);
                      setNewFeeDraft(doc.newFee);
                      setFollowUpDraft(doc.followUpFee);
                    }
                  }}
                  className="h-11 px-4 rounded-xl bg-brand-50 text-brand-700 hover:bg-brand-100 text-sm font-semibold shrink-0 transition-colors"
                >
                  {editingFeeId === doc.id ? "Close" : "Edit"}
                </button>
              </div>

              {editingFeeId === doc.id && (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <input
                    type="text"
                    value={newFeeDraft}
                    onChange={(e) => setNewFeeDraft(e.target.value)}
                    placeholder="₹500"
                    className="h-10 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm"
                  />
                  <input
                    type="text"
                    value={followUpDraft}
                    onChange={(e) => setFollowUpDraft(e.target.value)}
                    placeholder="₹300"
                    className="h-10 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextNew = newFeeDraft.trim();
                      const nextFollowUp = followUpDraft.trim();
                      if (nextNew && nextFollowUp) {
                        onUpdateDoctorFee(doc.id, nextNew, nextFollowUp);
                      }
                      setEditingFeeId(null);
                    }}
                    className="col-span-2 h-10 rounded-xl bg-brand-600 text-white text-xs font-semibold"
                  >
                    Apply fee
                  </button>
                </div>
              )}
            </div>
          ))}

          <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted pt-1 min-w-0">
            <span>Free follow-up within</span>
            <input
              type="text"
              value={freeFollowUpDays}
              onChange={(e) => onFreeFollowUpDaysChange(e.target.value)}
              className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
            />
          </label>
        </section>

        <EditableListCard
          heading="Service price list"
          items={services.map((s) => ({ id: s.id, title: s.name, subtitle: s.price }))}
          addButtonLabel="Add service"
          newTitleLabel="New service"
          editTitleLabel="Edit service"
          primaryPlaceholder="Service name (e.g. ECG)"
          secondaryPlaceholder="₹350"
          defaultSecondary="₹0"
          saveLabel="Save service"
          onAdd={onAddService}
          onUpdate={onUpdateService}
        />
      </div>

      {/* Right Column: Payments & Invoice */}
      <div className="flex flex-col gap-3.5 min-w-0">
        <ToggleRowListCard
          heading="Payments"
          items={payments.map((p) => ({
            id: p.id,
            title: p.name,
            subtitle: p.subtitle,
            enabled: p.enabled,
          }))}
          onToggle={onTogglePayment}
        />

        <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-sm border border-hospital-border/50 flex flex-col gap-3 min-w-0">
          <h2 className="text-base font-bold text-hospital-textMain border-l-4 border-brand-600 pl-2.5 leading-snug">
            Invoice
          </h2>

          <div className="grid grid-cols-2 gap-2.5 items-end">
            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Prefix</span>
              <input
                type="text"
                value={invoicePrefix}
                onChange={(e) => onInvoicePrefixChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Next number</span>
              <input
                type="text"
                value={invoiceNextNumber}
                onChange={(e) => onInvoiceNextNumberChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Tax %</span>
              <input
                type="text"
                value={invoiceTaxPct}
                onChange={(e) => onInvoiceTaxPctChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
              />
            </label>

            <label className="flex flex-col gap-1 text-xs font-medium text-hospital-textMuted min-w-0">
              <span>Max discount %</span>
              <input
                type="text"
                value={invoiceMaxDiscountPct}
                onChange={(e) => onInvoiceMaxDiscountPctChange(e.target.value)}
                className="h-11 w-full min-w-0 rounded-xl border border-hospital-border bg-hospital-surface px-3 text-sm text-hospital-textMain"
              />
            </label>
          </div>
        </section>
      </div>
    </div>
  );
}
