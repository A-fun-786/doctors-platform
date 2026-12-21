"use client";

import React, { useMemo } from "react";
import { RoleOverviewProps } from "./types";
import { buildStockAlerts, getLowOrOutStockCount } from "./overviewUtils";
import { OverviewCard, OverviewInfoRow, OverviewStatCard } from "./OverviewPrimitives";

export default function PharmacistOverview({
  data,
  onNavigateTab,
}: RoleOverviewProps) {
  const summary = data.inventorySummary;
  const lowOrOutCount = getLowOrOutStockCount(summary);
  const stockAlerts = useMemo(
    () => buildStockAlerts(data.inventoryAlerts),
    [data.inventoryAlerts]
  );

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="Total items"
          value={summary?.total_items ?? 0}
          highlighted
        />
        <OverviewStatCard label="In stock" value={summary?.in_stock_count ?? 0} />
        <OverviewStatCard label="Low or out of stock" value={lowOrOutCount} />
        <OverviewStatCard
          label="Expiring soon"
          value={summary?.expiring_soon_count ?? 0}
        />
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="Stock alerts">
            {stockAlerts.length === 0 ? (
              <div className="ov-empty">All inventory items are healthy.</div>
            ) : (
              stockAlerts.map((alert) => (
                <OverviewInfoRow
                  key={alert.id}
                  left={alert.name}
                  badge={alert.badge}
                  variant="w"
                />
              ))
            )}
          </OverviewCard>
        </div>

        <div className="ov-stack">
          <OverviewCard title="Inventory summary">
            <OverviewInfoRow
              left="Available stock units"
              badge={String(summary?.total_available_stock ?? 0)}
              variant="g"
            />
            <OverviewInfoRow
              left="Expired stock units"
              badge={String(summary?.total_expired_stock ?? 0)}
              variant={Number(summary?.total_expired_stock ?? 0) > 0 ? "w" : "g"}
            />
            <div className="ov-acts" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="ov-btn p"
                onClick={() => onNavigateTab("inventory")}
              >
                Dispatch stock
              </button>
              <button
                type="button"
                className="ov-btn"
                onClick={() => onNavigateTab("inventory")}
              >
                View inventory
              </button>
            </div>
          </OverviewCard>
        </div>
      </div>
    </>
  );
}
