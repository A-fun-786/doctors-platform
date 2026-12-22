"use client";

import React, { useEffect, useState } from "react";
import {
  deleteInventoryItem,
  getInventoryItem,
  InventoryItem,
  InventoryItemDetail,
} from "@/lib/api";
import { logger } from "@/lib/logger";
import {
  formatExpiryMonth,
  formatPaise,
  formatPackRuleLabel,
  getItemStatusDisplay,
} from "./inventoryV2Utils";
import { useEscapeKey } from "./useEscapeKey";

interface ItemDetailDrawerV2Props {
  open: boolean;
  itemId: string | null;
  isOwner: boolean;
  canDispatch: boolean;
  refreshSignal: number;
  onClose: () => void;
  onAddStock: (item: InventoryItem) => void;
  onDispense: (item: InventoryItem) => void;
  onDeleted: () => void;
}

export default function ItemDetailDrawerV2({
  open,
  itemId,
  isOwner,
  canDispatch,
  refreshSignal,
  onClose,
  onAddStock,
  onDispense,
  onDeleted,
}: ItemDetailDrawerV2Props) {
  const [detail, setDetail] = useState<InventoryItemDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !itemId) {
      setDetail(null);
      return;
    }
    let active = true;
    setLoading(true);
    setErrorMsg(null);
    getInventoryItem(itemId)
      .then((res) => {
        if (active) setDetail(res);
      })
      .catch((err: unknown) => {
        if (!active) return;
        logger.warn("ItemDetailDrawerV2", "Failed to load item detail", {
          itemId,
          error: err instanceof Error ? err.message : String(err),
        });
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load medicine details."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, itemId, refreshSignal]);

  useEscapeKey(open, deleting, onClose);

  if (!open || !itemId) return null;

  const canDelete =
    isOwner &&
    detail &&
    detail.batch_count === 0 &&
    detail.transaction_count === 0;

  const handleDelete = async () => {
    if (!detail || !canDelete || deleting) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteInventoryItem(detail.id);
      onDeleted();
    } catch (err: unknown) {
      logger.warn("ItemDetailDrawerV2", "Failed to delete medicine", {
        itemId: detail.id,
        error: err instanceof Error ? err.message : String(err),
      });
      setErrorMsg(
        err instanceof Error ? err.message : "Could not delete medicine."
      );
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="inv2-dlg-bg"
      style={{ justifyContent: "flex-end", padding: 0 }}
      role="dialog"
      aria-modal="true"
      aria-label="Medicine details"
      onClick={(e) => {
        if (e.target === e.currentTarget && !deleting) onClose();
      }}
    >
      <div
        className="inv2-dlg"
        style={{
          width: "min(460px, 100vw)",
          height: "100%",
          maxHeight: "100dvh",
          borderRadius: 0,
        }}
      >
        <div className="inv2-dh">
          <div className="min-w-0">
            <h2 className="truncate">{detail?.name || "Medicine details"}</h2>
            {detail && (
              <small style={{ color: "var(--inv2-mute)", fontWeight: 400 }}>
                {detail.category}
                {formatPackRuleLabel(detail)
                  ? ` \u00b7 ${formatPackRuleLabel(detail)}`
                  : ""}
              </small>
            )}
          </div>
          <button
            type="button"
            className="inv2-btn"
            aria-label="Close"
            onClick={onClose}
          >
            {"\u2715"}
          </button>
        </div>

        <div className="inv2-db" style={{ flex: 1 }}>
          {loading ? (
            <div style={{ padding: 20, textAlign: "center", color: "var(--inv2-mute)" }}>
              Loading medicine details...
            </div>
          ) : errorMsg ? (
            <div role="alert" className="inv2-alert">
              {errorMsg}
            </div>
          ) : detail ? (
            <>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                  gap: 10,
                }}
              >
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "var(--inv2-bg)",
                    border: "1px solid var(--inv2-line)",
                  }}
                >
                  <small style={{ color: "var(--inv2-mute)" }}>In stock</small>
                  <strong style={{ fontSize: 18 }}>
                    {detail.usable_quantity} {detail.unit}
                  </strong>
                </div>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "var(--inv2-bg)",
                    border: "1px solid var(--inv2-line)",
                  }}
                >
                  <small style={{ color: "var(--inv2-mute)" }}>Status</small>
                  <div style={{ marginTop: 4 }}>
                    <span
                      className={`inv2-st${
                        getItemStatusDisplay(detail).variant
                          ? ` ${getItemStatusDisplay(detail).variant}`
                          : ""
                      }`}
                    >
                      {getItemStatusDisplay(detail).label}
                    </span>
                  </div>
                </div>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "var(--inv2-bg)",
                    border: "1px solid var(--inv2-line)",
                  }}
                >
                  <small style={{ color: "var(--inv2-mute)" }}>Item price</small>
                  <strong style={{ fontSize: 16 }}>
                    {formatPaise(detail.purchase_price_paise)}
                  </strong>
                </div>
                <div
                  style={{
                    padding: "10px 12px",
                    borderRadius: 12,
                    background: "var(--inv2-bg)",
                    border: "1px solid var(--inv2-line)",
                  }}
                >
                  <small style={{ color: "var(--inv2-mute)" }}>Selling price</small>
                  <strong style={{ fontSize: 16 }}>
                    {formatPaise(detail.selling_price_paise)}
                  </strong>
                </div>
              </div>

              <div>
                <h3 className="inv2-day-heading">
                  Batches ({detail.batches.length})
                </h3>
                {detail.batches.length === 0 ? (
                  <p style={{ color: "var(--inv2-mute)", fontSize: 13 }}>
                    No stock batches added yet.
                  </p>
                ) : (
                  detail.batches.map((b) => (
                    <div
                      key={b.id}
                      className="inv2-entry"
                      style={{ padding: "10px 12px" }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          gap: 8,
                        }}
                      >
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                            Batch {b.batch_number || "\u2014"}
                          </div>
                          <small style={{ color: "var(--inv2-mute)" }}>
                            {b.supplier || "Direct purchase"}
                            {b.purchase_price_paise > 0
                              ? ` \u00b7 \u20b9${(b.purchase_price_paise / 100).toFixed(2)}/${detail.unit.toLowerCase()}`
                              : ""}
                          </small>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>
                            {b.remaining_quantity} {detail.unit}
                          </div>
                          <span
                            className={`inv2-exp-pill${
                              b.is_expired || b.is_expiring_soon ? " soon" : ""
                            }`}
                          >
                            {b.is_expired
                              ? "Expired"
                              : `Exp ${formatExpiryMonth(b.expiry_date)}`}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : null}
        </div>

        {detail && (
          <div className="inv2-df">
            {isOwner && (
              <button
                type="button"
                className="inv2-btn go"
                onClick={() => onAddStock(detail)}
              >
                + Add stock
              </button>
            )}
            {canDispatch && Number(detail.usable_quantity) > 0 && (
              <button
                type="button"
                className="inv2-btn"
                onClick={() => onDispense(detail)}
              >
                Give / Sell
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                className="inv2-btn"
                style={{ color: "var(--inv2-bad)", borderColor: "var(--inv2-bbd)" }}
                disabled={deleting}
                onClick={() => void handleDelete()}
              >
                {deleting ? "Deleting..." : "Delete"}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
