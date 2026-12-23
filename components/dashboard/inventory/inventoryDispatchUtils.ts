import type {
  InventoryBatch,
  InventoryDispatchPayload,
  InventoryItem,
  InventoryTransaction,
  InventoryTransactionDirectionFilter,
  InventoryTransactionReversalStatus,
} from "@/lib/api";
import {
  formatQuantity,
  parsePositiveQuantity,
  sortBatchesFefo,
  toNumericQuantity,
} from "./inventoryConstants";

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

export const MILLI_FACTOR = 1000;

export function toMilliUnits(value: string | number | null | undefined): number {
  const num = toNumericQuantity(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * MILLI_FACTOR);
}

export function fromMilliUnits(milli: number): number {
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

type GroupPassEntry =
  | { kind: "standalone"; entry: GroupedTransactionEntry }
  | { kind: "group"; groupId: string };

/**
 * Group chronologically ordered ledger rows by `dispatch_group_id` while
 * preserving input order, keeping `dispatch_group_id: null` rows standalone,
 * and rendering orphan non-dispatch group rows (e.g. `direction="returns"`) inline.
 */
export function groupTransactionsByDispatch(
  transactions: readonly InventoryTransaction[]
): GroupedTransactionEntry[] {
  const orderedSlots: GroupPassEntry[] = [];
  const groupBuckets = new Map<string, InventoryTransaction[]>();

  for (const tx of transactions) {
    const groupId = tx.dispatch_group_id ?? null;
    if (!groupId) {
      orderedSlots.push({
        kind: "standalone",
        entry: { kind: "standalone", key: tx.id, transaction: tx },
      });
      continue;
    }

    let bucket = groupBuckets.get(groupId);
    if (!bucket) {
      bucket = [];
      groupBuckets.set(groupId, bucket);
      orderedSlots.push({ kind: "group", groupId });
    }
    bucket.push(tx);
  }

  const entries: GroupedTransactionEntry[] = [];
  for (const slot of orderedSlots) {
    if (slot.kind === "standalone") {
      entries.push(slot.entry);
      continue;
    }
    const rows = groupBuckets.get(slot.groupId) ?? [];
    const dispatchRows = rows.filter((r) => r.transaction_type === "STOCK_DISPATCHED");
    if (dispatchRows.length === 0) {
      for (const row of rows) {
        entries.push({ kind: "standalone", key: row.id, transaction: row });
      }
      continue;
    }

    const primary = dispatchRows[0];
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

    const reversalStatus: InventoryTransactionReversalStatus =
      totalReversedMilli <= 0
        ? "ACTIVE"
        : totalNetMilli <= 0
        ? "REVERSED"
        : "PARTIALLY_REVERSED";

    entries.push({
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
    });
  }

  return entries;
}

export function getNetDispatchedAbs(
  tx: Pick<InventoryTransaction, "quantity_delta" | "reversed_quantity" | "net_quantity_delta">
): number {
  if (tx.net_quantity_delta !== undefined && tx.net_quantity_delta !== null) {
    return Math.abs(toNumericQuantity(tx.net_quantity_delta));
  }
  const orig = Math.abs(toNumericQuantity(tx.quantity_delta));
  return Math.max(0, Math.round((orig - toNumericQuantity(tx.reversed_quantity ?? 0)) * MILLI_FACTOR) / MILLI_FACTOR);
}

export function getReversalStatusBadgeProps(
  status: InventoryTransactionReversalStatus | null | undefined,
  netQtyAbs: number,
  showActive = false
): { label: string; className: string } | null {
  if (status === "REVERSED") {
    return { label: REVERSAL_STATUS_META.REVERSED.label, className: REVERSAL_STATUS_META.REVERSED.badgeClassName };
  }
  if (status === "PARTIALLY_REVERSED") {
    return {
      label: `Updated · Net −${formatQuantity(netQtyAbs)}`,
      className: REVERSAL_STATUS_META.PARTIALLY_REVERSED.badgeClassName,
    };
  }
  if (showActive && status === "ACTIVE") {
    return { label: REVERSAL_STATUS_META.ACTIVE.label, className: REVERSAL_STATUS_META.ACTIVE.badgeClassName };
  }
  return null;
}

export interface DispatchLineAnalysis {
  item: InventoryItem;
  rawQuantity: string;
  parsedQuantity: number | null;
  availableQuantity: number;
  batchesLoaded: boolean;
  splitsResult: FefoBatchSplitResult;
  error: string | null;
}

export interface DispatchDraftValidation {
  lines: DispatchLineAnalysis[];
  hasErrors: boolean;
  payload: InventoryDispatchPayload | null;
}

export function buildInitialDispatchQuantities(items: readonly InventoryItem[]): Record<string, string> {
  const next: Record<string, string> = {};
  for (const item of items) {
    const usableMilli = toMilliUnits(item.usable_quantity);
    next[item.id] = String(fromMilliUnits(usableMilli > 0 ? Math.min(MILLI_FACTOR, usableMilli) : 0));
  }
  return next;
}

export function stepDispatchQuantity(currentRaw: string, delta: number, maxAvailable: number): string {
  const currentMilli = toMilliUnits(currentRaw);
  const deltaMilli = Math.round(delta * MILLI_FACTOR);
  const maxMilli = toMilliUnits(maxAvailable);
  let nextMilli = currentMilli + deltaMilli;
  if (deltaMilli > 0) {
    if (maxMilli > 0) nextMilli = Math.min(maxMilli, nextMilli);
  } else if (nextMilli <= 0) {
    if (currentMilli > 0) {
      nextMilli = maxMilli > 0 ? Math.min(currentMilli, maxMilli) : currentMilli;
    } else {
      nextMilli = maxMilli > 0 ? Math.min(MILLI_FACTOR, maxMilli) : 1;
    }
  }
  return String(fromMilliUnits(nextMilli));
}

export function selectQuickDispatchQuantity(chipQty: number, maxAvailable: number): string {
  const chipMilli = Math.max(0, Math.round(chipQty * MILLI_FACTOR));
  const maxMilli = toMilliUnits(maxAvailable);
  return String(fromMilliUnits(maxMilli > 0 ? Math.min(chipMilli, maxMilli) : chipMilli));
}

export function pruneSelectedItems(prev: InventoryItem[], freshById: Map<string, InventoryItem>): InventoryItem[] {
  if (prev.length === 0) return prev;
  let changed = false;
  const next: InventoryItem[] = [];
  for (const sel of prev) {
    const fresh = freshById.get(sel.id);
    if (!fresh || !fresh.is_active || toMilliUnits(fresh.usable_quantity) <= 0) { changed = true; continue; }
    if (fresh !== sel) changed = true;
    next.push(fresh);
  }
  return changed ? next : prev;
}

export function pruneSelectedQuantities(
  prev: Record<string, number>,
  freshById: Map<string, InventoryItem>,
  selectedItems: readonly InventoryItem[]
): Record<string, number> {
  const keys = Object.keys(prev);
  if (keys.length === 0) return prev;
  const activeIds = new Set(
    selectedItems.filter((it) => { const f = freshById.get(it.id); return Boolean(f && f.is_active && toMilliUnits(f.usable_quantity) > 0); }).map((it) => it.id)
  );
  let changed = false;
  const next: Record<string, number> = {};
  for (const id of keys) {
    const fresh = activeIds.has(id) ? freshById.get(id) : undefined;
    const clampedMilli = fresh ? Math.min(toMilliUnits(prev[id]), toMilliUnits(fresh.usable_quantity)) : 0;
    if (clampedMilli <= 0) { changed = true; continue; }
    if (clampedMilli !== toMilliUnits(prev[id])) changed = true;
    next[id] = fromMilliUnits(clampedMilli);
  }
  return changed ? next : prev;
}

export function validateDispatchDraft(params: {
  items: readonly InventoryItem[];
  quantities: Record<string, string>;
  batchesByItem: Record<string, InventoryBatch[]>;
  referenceNumber: string;
  notes: string;
}): DispatchDraftValidation {
  const { items, quantities, batchesByItem, referenceNumber, notes } = params;
  const lines: DispatchLineAnalysis[] = items.map((item) => {
    const rawQuantity = (quantities[item.id] ?? "").trim();
    const itemBatches = batchesByItem[item.id];
    const batchesLoaded = Array.isArray(itemBatches);
    const parsedQuantity = parsePositiveQuantity(rawQuantity);
    const splitsResult = computeFefoBatchSplits(batchesLoaded ? itemBatches : [], parsedQuantity ?? 0);
    const availableQuantity = batchesLoaded ? splitsResult.totalAvailable : toNumericQuantity(item.usable_quantity);

    let error: string | null = null;
    if (!rawQuantity) error = "Enter quantity to dispatch.";
    else if (parsedQuantity === null) error = "Enter a valid positive quantity (up to 3 decimals).";
    else if (batchesLoaded && splitsResult.hasShortage) {
      error = `Insufficient usable stock: short by ${formatQuantity(splitsResult.shortage)} ${item.unit} (${formatQuantity(availableQuantity)} available).`;
    } else if (!batchesLoaded && parsedQuantity > availableQuantity) {
      error = `Exceeds available stock (${formatQuantity(availableQuantity)} ${item.unit} available).`;
    }

    return { item, rawQuantity, parsedQuantity, availableQuantity, batchesLoaded, splitsResult, error };
  });

  if (lines.length === 0 || lines.some((line) => line.error !== null)) {
    return { lines, hasErrors: true, payload: null };
  }
  return {
    lines,
    hasErrors: false,
    payload: {
      items: lines.map((line) => ({ item_id: line.item.id, quantity: line.rawQuantity })),
      reference_number: referenceNumber.trim() || null,
      notes: notes.trim() || null,
    },
  };
}
