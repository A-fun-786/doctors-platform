"use client";

import React from "react";
import { formatOverviewInr } from "./overviewUtils";

export type PharmacyPaymentMode = "Cash" | "UPI" | "Card" | "Pay later";

export interface CompletedSaleInvoice {
  invoiceNo: string;
  customerName: string;
  prescribingDoctor: string;
  mode: PharmacyPaymentMode;
  time: string;
  lines: {
    id: string;
    name: string;
    expiry: string;
    qty: number;
    unit: string;
    rateRupees: number;
    amountRupees: number;
  }[];
  subtotal: number;
  discountRupees: number;
  gstRupees: number;
  totalRupees: number;
}

interface PharmacyInvoiceModalProps {
  clinicName: string;
  clinicDomain?: string;
  invoice: CompletedSaleInvoice;
  onDone: () => void;
}

export default function PharmacyInvoiceModal({
  clinicName,
  clinicDomain,
  invoice,
  onDone,
}: PharmacyInvoiceModalProps) {
  return (
    <div
      className="ov-modal-bg"
      role="dialog"
      aria-modal="true"
      aria-label="Pharmacy invoice"
    >
      <div className="ov-card ov-dlg">
        <div className="ov-lh">
          <div className="ov-lh-ico" aria-hidden="true">
            +
          </div>
          <div className="min-w-0">
            <div className="ov-cn truncate">{clinicName}</div>
            {clinicDomain && <div className="ov-s truncate">{clinicDomain}</div>}
          </div>
        </div>

        <div className="ov-to">
          <b>Pharmacy invoice {invoice.invoiceNo}</b>
          <span className="ov-s">{invoice.time}</span>
        </div>

        <div className="ov-to">
          <div>
            <div className="ov-s">Billed to</div>
            <b>{invoice.customerName}</b>
          </div>
          {invoice.prescribingDoctor && (
            <div>
              <div className="ov-s">Prescribed by</div>
              <b>{invoice.prescribingDoctor}</b>
            </div>
          )}
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="ov-tbl ov-it">
            <thead>
              <tr>
                <th>Medicine</th>
                <th>Qty</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line) => (
                <tr key={line.id}>
                  <td>
                    <b>{line.name}</b>
                    <div className="ov-s">Exp {line.expiry}</div>
                  </td>
                  <td>{line.qty}</td>
                  <td>{formatOverviewInr(line.rateRupees)}</td>
                  <td>{formatOverviewInr(line.amountRupees)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="ov-row2">
          <span>Subtotal</span>
          <span>{formatOverviewInr(invoice.subtotal)}</span>
        </div>
        <div className="ov-row2">
          <span>Discount</span>
          <span>{formatOverviewInr(invoice.discountRupees)}</span>
        </div>
        <div className="ov-row2">
          <span>GST included (5%)</span>
          <span>
            {"\u20b9"}
            {invoice.gstRupees.toFixed(2)}
          </span>
        </div>
        <div className="ov-grand">
          <span>Total</span>
          <span>{formatOverviewInr(invoice.totalRupees)}</span>
        </div>

        <div style={{ textAlign: "center", margin: "4px 0" }}>
          <span
            className={`ov-tag ${invoice.mode === "Pay later" ? "w" : "g"}`}
          >
            {invoice.mode === "Pay later"
              ? "Payment due"
              : `Paid by ${invoice.mode}`}
          </span>
        </div>

        <div className="ov-s" style={{ textAlign: "center" }}>
          Thank you. Get well soon.
          <br />
          Please check medicines before leaving the counter.
        </div>

        <div
          className="ov-noprint"
          style={{ display: "flex", justifyContent: "center", gap: 8 }}
        >
          <button
            type="button"
            className="ov-btn p"
            style={{ minWidth: 140 }}
            onClick={() => window.print()}
          >
            Print
          </button>
          <button type="button" className="ov-btn" onClick={onDone}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
