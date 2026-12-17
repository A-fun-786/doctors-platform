import type {
  InventoryBatch,
  InventoryTransaction,
  InventoryTransactionDirectionFilter,
  InventoryTransactionReversalStatus,
} from "@/lib/api";
import { sortBatchesFefo, toNumericQuantity } from "./inventoryConstants";

export type InventoryWorkspaceTabId = "dispatch" | "intake" | "history";

export interface InventoryWorkspaceTabConfig {
  id: InventoryWorkspaceTabId;
  label: string;
  ownerOnly: boolean;
  description: string;
}

export const INVENTORY_WORKSPACE_TABS: readonly InventoryWorkspaceTabConfig[] = [
  {
    id: "dispatch",
    label: "Dispatch",
    ownerOnly: false,
    description: "Deduct and dispense stock in FEFO order",
  },
  {
    id: "intake",
    label: "Stock Intake",
    ownerOnly: true,
    description: "Receive new stock batches and manage catalogue",
  },
  {
    id: "history",
    label: "History",
    ownerOnly: false,
    description: "Audit ledger entries, dispatch groups, and returns",
  },
];

export const DISPATCH_QUICK_QUANTITIES = [1, 2, 5, 10] as const;

export interface HistoryDirectionFilterOption {
  value: InventoryTransactionDirectionFilter;
  label: string;
}

export const HISTORY_DIRECTION_FILTERS: readonly HistoryDirectionFilterOption[] = [
  { value: "all", label: "All" },
  { value: "dispatched", label: "Dispatched" },
  { value: "added", label: "Added" },
  { value: "returns", label: "Returns" },
  { value: "adjustments", label: "Adjustments" },
];

export const REVERSAL_STATUS_META: Record<
  InventoryTransactionReversalStatus,
  { label: string; badgeClassName: string }
> = {
  ACTIVE: {
    label: "Active",
    badgeClassName: "bg-brand-50 text-brand-700 border-brand-200",
  },
  PARTIALLY_REVERSED: {
    label: "Partially Reversed",
    badgeClassName: "bg-amber-50 text-amber-800 border-amber-200",
  },
  REVERSED: {
    label: "Reversed",
    badgeClassName: "bg-slate-100 text-slate-700 border-slate-200",
  },
};

const MILLI_FACTOR = 1000;

function toMilliUnits(value: string | number | null | undefined): number {
  const num = toNumericQuantity(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * MILLI_FACTOR);
}

function fromMilliUnits(milli: number): number {
  return milli / MILLI_FACTOR;
}

export interface FefoBatchSplit<T extends InventoryBatch = InventoryBatch> {
  batch: T;
  batchId: string;
  batchNumber: string | null;
  expiryDate: string | null;
  availableQuantity: number;
  takeQuantity: number;
  remainingAfter: number;
}

export interface FefoBatchSplitResult<T extends InventoryBatch = InventoryBatch> {
  splits: FefoBatchSplit<T>[];
  totalRequested: number;
  totalAllocated: number;
  totalAvailable: number;
  shortage: number;
  hasShortage: boolean;
}

/**
 * Compute automatic FEFO batch allocation splits for a requested dispatch quantity
 * using integer milli-unit arithmetic to avoid IEEE-754 floating-point drift.
 */
export function computeFefoBatchSplits<T extends InventoryBatch>(
  batches: readonly T[],
  requestedQty: string | number
): FefoBatchSplitResult<T> {
  const eligibleBatches = sortBatchesFefo(
    batches.filter((b) => !b.is_expired && toMilliUnits(b.remaining_quantity) > 0)
  );

  let totalAvailableMilli = 0;
  for (const batch of eligibleBatches) {
    totalAvailableMilli += toMilliUnits(batch.remaining_quantity);
  }

  const requestedMilli = toMilliUnits(requestedQty);
  if (requestedMilli <= 0) {
    return {
      splits: [],
      totalRequested: 0,
      totalAllocated: 0,
      totalAvailable: fromMilliUnits(totalAvailableMilli),
      shortage: 0,
      hasShortage: false,
    };
  }

  let remainingNeedMilli = requestedMilli;
  const splits: FefoBatchSplit<T>[] = [];

  for (const batch of eligibleBatches) {
    if (remainingNeedMilli <= 0) break;
    const availMilli = toMilliUnits(batch.remaining_quantity);
    if (availMilli <= 0) continue;

    const takeMilli = Math.min(availMilli, remainingNeedMilli);
    splits.push({
      batch,
      batchId: batch.id,
      batchNumber: batch.batch_number ?? null,
      expiryDate: batch.expiry_date ?? null,
      availableQuantity: fromMilliUnits(availMilli),
      takeQuantity: fromMilliUnits(takeMilli),
      remainingAfter: fromMilliUnits(availMilli - takeMilli),
    });
    remainingNeedMilli -= takeMilli;
  }

  const totalAllocatedMilli = requestedMilli - remainingNeedMilli;
  const shortageMilli = Math.max(0, remainingNeedMilli);

  return {
    splits,
    totalRequested: fromMilliUnits(requestedMilli),
    totalAllocated: fromMilliUnits(totalAllocatedMilli),
    totalAvailable: fromMilliUnits(totalAvailableMilli),
    shortage: fromMilliUnits(shortageMilli),
    hasShortage: shortageMilli > 0,
  };
}

export type GroupedTransactionEntry =
  | {
      kind: "group";
      key: string;
      dispatchGroupId: string;
      createdAt: string;
      performedById: string;
      performedByName: string;
      performedByRole: string | null;
      referenceNumber: string | null;
      reason: string | null;
      transactions: InventoryTransaction[];
      dispatchedCount: number;
      totalDispatched: number;
      totalReversed: number;
      netDispatched: number;
      reversalStatus: InventoryTransactionReversalStatus | null;
    }
  | {
      kind: "standalone";
      key: string;
      transaction: InventoryTransaction;
    };

/**
 * Group chronologically ordered ledger rows by `dispatch_group_id` while
 * preserving input order and keeping `dispatch_group_id: null` rows standalone.
 */
export function groupTransactionsByDispatch(
  transactions: readonly InventoryTransaction[]
): GroupedTransactionEntry[] {
  const entries: GroupedTransactionEntry[] = [];
  const groupBuckets = new Map<
    string,
    {
      entryIndex: number;
      rows: InventoryTransaction[];
    }
  >();

  for (const tx of transactions) {
    const groupId = tx.dispatch_group_id ?? null;
    if (!groupId) {
      entries.push({
        kind: "standalone",
        key: tx.id,
        transaction: tx,
      });
      continue;
    }

    let bucket = groupBuckets.get(groupId);
    if (!bucket) {
      const entryIndex = entries.length;
      bucket = { entryIndex, rows: [] };
      groupBuckets.set(groupId, bucket);
      entries.push({
        kind: "group",
        key: `group:${groupId}`,
        dispatchGroupId: groupId,
        createdAt: tx.created_at,
        performedById: tx.performed_by_id,
        performedByName: tx.performed_by_name,
        performedByRole: tx.performed_by_role ?? null,
        referenceNumber: tx.reference_number ?? null,
        reason: tx.reason ?? null,
        transactions: bucket.rows,
        dispatchedCount: 0,
        totalDispatched: 0,
        totalReversed: 0,
        netDispatched: 0,
        reversalStatus: null,
      });
    }
    bucket.rows.push(tx);
  }

  for (const bucket of groupBuckets.values()) {
    const rows = bucket.rows;
    const dispatchRows = rows.filter((r) => r.transaction_type === "STOCK_DISPATCHED");
    const primary = dispatchRows[0] ?? rows[0];

    let totalDispatchedMilli = 0;
    let totalReversedMilli = 0;
    let totalNetMilli = 0;

    for (const row of dispatchRows) {
      const rawDelta = Math.abs(toNumericQuantity(row.quantity_delta));
      const dispatchedMilli = Number.isFinite(rawDelta) ? Math.round(rawDelta * MILLI_FACTOR) : 0;
      const reversedMilli = toMilliUnits(row.reversed_quantity ?? 0);
      const netMilli =
        row.net_quantity_delta !== undefined && row.net_quantity_delta !== null
          ? Math.round(Math.abs(toNumericQuantity(row.net_quantity_delta)) * MILLI_FACTOR)
          : Math.max(0, dispatchedMilli - reversedMilli);

      totalDispatchedMilli += dispatchedMilli;
      totalReversedMilli += reversedMilli;
      totalNetMilli += netMilli;
    }

    let reversalStatus: InventoryTransactionReversalStatus | null = null;
    if (dispatchRows.length > 0) {
      if (totalReversedMilli <= 0) {
        reversalStatus = "ACTIVE";
      } else if (totalNetMilli <= 0) {
        reversalStatus = "REVERSED";
      } else {
        reversalStatus = "PARTIALLY_REVERSED";
      }
    }

    entries[bucket.entryIndex] = {
      kind: "group",
      key: `group:${primary.dispatch_group_id}`,
      dispatchGroupId: primary.dispatch_group_id as string,
      createdAt: primary.created_at,
      performedById: primary.performed_by_id,
      performedByName: primary.performed_by_name,
      performedByRole: primary.performed_by_role ?? null,
      referenceNumber: primary.reference_number ?? null,
      reason: primary.reason ?? null,
      transactions: rows,
      dispatchedCount: dispatchRows.length,
      totalDispatched: fromMilliUnits(totalDispatchedMilli),
      totalReversed: fromMilliUnits(totalReversedMilli),
      netDispatched: fromMilliUnits(totalNetMilli),
      reversalStatus,
    };
  }

  return entries;
}
