"use client";

import React, { useMemo, useState } from "react";
import { RoleOverviewProps } from "./types";
import {
  buildStockAlerts,
  formatOverviewInr,
  formatOverviewTxTime,
  getLowOrOutStockCount,
} from "./overviewUtils";
import {
  NoModulesAssignedCard,
  OverviewCard,
  OverviewInfoRow,
  OverviewStatCard,
  StaffOnDutyCard,
} from "./OverviewPrimitives";

export default function PharmacistOverview({
  data,
  permissions,
  onNavigateTab,
  onOpenNewSale,
}: RoleOverviewProps) {
  const [historyQuery, setHistoryQuery] = useState("");

  const summary = data.inventorySummary;
  const lowOrOutCount = getLowOrOutStockCount(summary);

  const stockAlerts = useMemo(
    () => buildStockAlerts(data.inventoryAlerts),
    [data.inventoryAlerts]
  );

  const salesTodayRupees = useMemo(() => {
    return data.inventoryTransactions.reduce((acc, tx) => {
      if (tx.transaction_type !== "STOCK_DISPATCHED") return acc;
      if (tx.created_at?.slice(0, 10) !== data.todayStr) return acc;
      const qty = Math.abs(Number(tx.quantity_delta) || 0);
      const unitRupees = (tx.unit_price_paise || 0) / 100;
      return acc + qty * unitRupees;
    }, 0);
  }, [data.inventoryTransactions, data.todayStr]);

  const dispatchHistory = useMemo(
    () =>
      data.inventoryTransactions.filter(
        (tx) => tx.transaction_type === "STOCK_DISPATCHED"
      ),
    [data.inventoryTransactions]
  );

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    if (!q) return dispatchHistory.slice(0, 10);
    return dispatchHistory
      .filter((tx) => {
        const hay = [
          tx.item_name || "",
          tx.batch_number || "",
          tx.reference_number || "",
          tx.performed_by_name || "",
          tx.reason || "",
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 10);
  }, [dispatchHistory, historyQuery]);

  const waitingItems = useMemo(
    () =>
      data.inventoryAlerts
        .filter((item) => Number(item.usable_quantity) > 0)
        .slice(0, 6),
    [data.inventoryAlerts]
  );

  if (!permissions.canViewInventory && !permissions.canManageStaff) {
    return (
      <NoModulesAssignedCard
        message="Inventory access is currently disabled for your account. Ask the clinic owner to enable Pharmacy & Inventory permission in Manage Staff."
      />
    );
  }

  if (!permissions.canViewInventory && permissions.canManageStaff) {
    return (
      <div className="ov-cols">
        <div className="ov-stack">
          <StaffOnDutyCard staffMembers={data.staffMembers} />
        </div>
        <div className="ov-stack">
          <OverviewCard title="Inventory access disabled">
            <div className="ov-s">
              Ask the clinic owner to enable Inventory access in Manage Staff to view
              stock alerts and dispense medicines.
            </div>
          </OverviewCard>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="ov-stats">
        <OverviewStatCard
          label="Sales today"
          value={formatOverviewInr(salesTodayRupees)}
          highlighted
        />
        <OverviewStatCard label="Pending dues" value={formatOverviewInr(0)} />
        <OverviewStatCard label="Low or out of stock" value={lowOrOutCount} />
        <OverviewStatCard
          label="Expiring soon"
          value={summary?.expiring_soon_count ?? 0}
        />
      </div>

      <div className="ov-cols">
        <div className="ov-stack">
          <OverviewCard title="Prescriptions waiting">
            {waitingItems.length === 0 ? (
              <div className="ov-empty">No prescriptions waiting.</div>
            ) : (
              waitingItems.map((item) => (
                <div key={item.id} className="ov-row2">
                  <div className="min-w-0">
                    <div className="ov-n truncate">{item.name}</div>
                    <div className="ov-s truncate">
                      {item.sku || item.category} {"\u00b7"} {item.usable_quantity}{" "}
                      {item.unit} available
                    </div>
                  </div>
                  {permissions.canDispatchInventory && (
                    <button
                      type="button"
                      className="ov-btn p"
                      onClick={() =>
                        onOpenNewSale
                          ? onOpenNewSale(item)
                          : onNavigateTab("inventory")
                      }
                    >
                      Dispense
                    </button>
                  )}
                </div>
              ))
            )}
          </OverviewCard>
        </div>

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

          {permissions.canManageStaff && (
            <StaffOnDutyCard staffMembers={data.staffMembers} />
          )}
        </div>

        <div className="ov-full">
          <OverviewCard title="Sales history">
            <input
              type="search"
              className="ov-search"
              placeholder="Search name, patient ID or invoice number"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
            />
            {filteredHistory.length === 0 ? (
              <div className="ov-empty">
                {dispatchHistory.length > 0
                  ? "No sale matches."
                  : "No sales yet. Completed sales appear here."}
              </div>
            ) : (
              filteredHistory.map((tx) => {
                const qty = Math.abs(Number(tx.quantity_delta) || 0);
                const amountRupees = (qty * (tx.unit_price_paise || 0)) / 100;
                return (
                  <div key={tx.id} className="ov-row2">
                    <div className="min-w-0">
                      <div className="ov-n truncate">
                        {tx.item_name || "Pharmacy sale"}
                      </div>
                      <div className="ov-s truncate">
                        {tx.reference_number || tx.batch_number || "Dispatch"}
                        {tx.created_at
                          ? ` \u00b7 ${formatOverviewTxTime(tx.created_at)}`
                          : ""}
                        {tx.performed_by_name ? ` \u00b7 ${tx.performed_by_name}` : ""}
                      </div>
                    </div>
                    <div className="ov-acts" style={{ alignItems: "center" }}>
                      <b>
                        {amountRupees > 0
                          ? formatOverviewInr(amountRupees)
                          : `${qty}${tx.item_unit ? ` ${tx.item_unit}` : ""}`}
                      </b>
                      <button
                        type="button"
                        className="ov-btn"
                        onClick={() => onNavigateTab("inventory")}
                      >
                        View
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </OverviewCard>
        </div>
      </div>
    </>
  );
}
