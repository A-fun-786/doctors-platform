import type {
  InventoryAdjustType,
  InventoryBatch,
  InventoryCategory,
  InventoryReceiveType,
  InventoryStockStatus,
  InventoryTransactionType,
  InventoryUnit,
} from "@/lib/api";

export const INVENTORY_CATEGORIES: readonly InventoryCategory[] = [
  "Medicines",
  "Medical Consumables",
  "Procedure Supplies",
  "Lab Supplies",
  "General Supplies",
];

export const INVENTORY_UNITS: readonly InventoryUnit[] = [
  "Piece",
  "Box",
  "Strip",
  "Bottle",
  "Pack",
  "Vial",
  "Tube",
  "ml",
  "Litre",
  "Pair",
  "Roll",
];

export const INVENTORY_RECEIVE_TYPES: ReadonlyArray<{
  value: InventoryReceiveType;
  label: string;
}> = [
  { value: "STOCK_RECEIVED", label: "Stock Received" },
  { value: "OPENING_STOCK", label: "Opening Stock" },
];

export const INVENTORY_ADJUST_TYPES: ReadonlyArray<{
  value: InventoryAdjustType;
  label: string;
  description: string;
  allowsAdd: boolean;
}> = [
  {
    value: "STOCK_ADJUSTMENT",
    label: "Stock Adjustment",
    description: "Add or deduct stock for physical count corrections.",
    allowsAdd: true,
  },
  {
    value: "DAMAGED_STOCK",
    label: "Damaged Stock",
    description: "Write off damaged or unusable units from active stock.",
    allowsAdd: false,
  },
  {
    value: "EXPIRED_STOCK",
    label: "Expired Stock",
    description: "Write off units from an already-expired batch.",
    allowsAdd: false,
  },
  {
    value: "STOCK_RETURN",
    label: "Stock Return",
    description: "Deduct stock returned to a supplier or vendor.",
    allowsAdd: false,
  },
];

export const INVENTORY_ADJUST_REASON_CHIPS: Record<InventoryAdjustType, readonly string[]> = {
  STOCK_ADJUSTMENT: [
    "Physical count correction",
    "Clinic consumption",
    "Opening balance correction",
  ],
  DAMAGED_STOCK: [
    "Damaged packaging",
    "Breakage / spillage",
    "Storage spoilage",
  ],
  EXPIRED_STOCK: [
    "Expired batch write-off",
    "Routine expiry audit",
  ],
  STOCK_RETURN: [
    "Returned to supplier",
    "Near-expiry vendor return",
    "Incorrect delivery return",
  ],
};

export const INVENTORY_TRANSACTION_LABELS: Record<
  InventoryTransactionType,
  { label: string; badgeClassName: string }
> = {
  OPENING_STOCK: {
    label: "Opening Stock",
    badgeClassName: "bg-brand-50 text-brand-700 border-brand-200",
  },
  STOCK_RECEIVED: {
    label: "Stock Received",
    badgeClassName: "bg-brand-50 text-brand-700 border-brand-200",
  },
  STOCK_DISPATCHED: {
    label: "Dispatched",
    badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
  },
  STOCK_ADJUSTMENT: {
    label: "Stock Adjustment",
    badgeClassName: "bg-slate-100 text-slate-700 border-slate-200",
  },
  DAMAGED_STOCK: {
    label: "Damaged Stock",
    badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
  },
  EXPIRED_STOCK: {
    label: "Expired Stock",
    badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
  },
  STOCK_RETURN: {
    label: "Stock Return",
    badgeClassName: "bg-amber-50 text-amber-800 border-amber-200",
  },
};

export const MAX_INVENTORY_QUANTITY = 999999999.999;
export const MAX_PAISE_INT = 2000000000;

export function toNumericQuantity(value: string | number | null | undefined): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return 0;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

export function formatQuantity(value: string | number | null | undefined): string {
  const num = toNumericQuantity(value);
  const rounded = Math.round(num * 1000) / 1000;
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 3,
  }).format(rounded);
}

function hasAtMostThreeDecimals(raw: string): boolean {
  const dotIdx = raw.indexOf(".");
  if (dotIdx === -1) return true;
  return raw.length - dotIdx - 1 <= 3;
}

export function parsePositiveQuantity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^\d+(\.\d+)?$/.test(trimmed)) return null;
  if (!hasAtMostThreeDecimals(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > MAX_INVENTORY_QUANTITY) {
    return null;
  }
  return Math.round(num * 1000) / 1000;
}

export function parseNonNegativeQuantity(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  if (!hasAtMostThreeDecimals(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > MAX_INVENTORY_QUANTITY) {
    return null;
  }
  return Math.round(num * 1000) / 1000;
}

export function rupeesToPaise(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return 0;
  const trimmed = String(raw).trim();
  if (!trimmed) return 0;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const dotIdx = trimmed.indexOf(".");
  if (dotIdx !== -1 && trimmed.length - dotIdx - 1 > 2) {
    return null;
  }
  const rupees = Number(trimmed);
  if (!Number.isFinite(rupees) || rupees < 0) return null;
  const paise = Math.round(rupees * 100);
  if (!Number.isSafeInteger(paise) || paise > MAX_PAISE_INT) return null;
  return paise;
}

export function paiseToRupeesInput(paise: number | null | undefined): string {
  if (!paise || !Number.isFinite(paise) || paise <= 0) return "";
  return (paise / 100).toFixed(2).replace(/\.00$/, "");
}

export function formatInrFromPaise(paise: number | null | undefined): string {
  const safePaise = typeof paise === "number" && Number.isFinite(paise) ? paise : 0;
  const rupees = safePaise / 100;
  const hasFraction = Math.round(safePaise) % 100 !== 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rupees);
}

export function computeLineTotalPaise(
  quantityRaw: string | number,
  unitPriceRupeesRaw: string | number
): number | null {
  const qtyStr = String(quantityRaw).trim();
  if (!qtyStr) return 0;
  const qty = parsePositiveQuantity(qtyStr);
  const pricePaise = rupeesToPaise(unitPriceRupeesRaw);
  if (qty === null || pricePaise === null) return null;
  const qtyMilli = Math.round(qty * 1000);
  return Math.round((qtyMilli * pricePaise) / 1000);
}

export function computeStockStatus(
  usableQuantity: string | number,
  minThreshold: string | number
): InventoryStockStatus {
  const usable = toNumericQuantity(usableQuantity);
  const threshold = toNumericQuantity(minThreshold);
  if (usable <= 0) return "OUT_OF_STOCK";
  if (threshold > 0 && usable <= threshold) return "LOW_STOCK";
  return "IN_STOCK";
}

export function getStockStatusMeta(status: InventoryStockStatus): {
  label: string;
  badgeClassName: string;
  dotClassName: string;
} {
  switch (status) {
    case "IN_STOCK":
      return {
        label: "In Stock",
        badgeClassName: "bg-brand-50 text-brand-700 border-brand-200",
        dotClassName: "bg-brand-600",
      };
    case "LOW_STOCK":
      return {
        label: "Low Stock",
        badgeClassName: "bg-amber-50 text-amber-800 border-amber-200",
        dotClassName: "bg-amber-500",
      };
    case "OUT_OF_STOCK":
      return {
        label: "Out of Stock",
        badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
        dotClassName: "bg-rose-600",
      };
  }
}

export function getLocalTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map((part) => Number(part));
  const dt = new Date(y, m - 1, d + days);
  return getLocalTodayIso(dt);
}

export function isDateExpired(dateStr?: string | null, todayIso?: string): boolean {
  if (!dateStr) return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const today = todayIso ?? getLocalTodayIso();
  return trimmed < today;
}

export type BatchExpiryBadgeStatus = "expired" | "expiring_soon" | "valid" | "none";

export function getBatchExpiryStatus(
  batch: Pick<InventoryBatch, "expiry_date" | "is_expired" | "is_expiring_soon">,
  todayIso?: string
): {
  status: BatchExpiryBadgeStatus;
  label: string;
  badgeClassName: string;
} {
  if (!batch.expiry_date) {
    return {
      status: "none",
      label: "No Expiry",
      badgeClassName: "bg-slate-50 text-slate-600 border-slate-200",
    };
  }

  const today = todayIso ?? getLocalTodayIso();
  const expired =
    todayIso !== undefined ? batch.expiry_date < today : Boolean(batch.is_expired);
  if (expired) {
    return {
      status: "expired",
      label: "Expired",
      badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
    };
  }

  const soonLimit = addDaysIso(today, 30);
  const expiringSoon =
    todayIso !== undefined
      ? batch.expiry_date >= today && batch.expiry_date <= soonLimit
      : Boolean(batch.is_expiring_soon);
  if (expiringSoon) {
    return {
      status: "expiring_soon",
      label: "Expiring <= 30d",
      badgeClassName: "bg-amber-50 text-amber-800 border-amber-200",
    };
  }

  return {
    status: "valid",
    label: "Valid",
    badgeClassName: "bg-brand-50 text-brand-700 border-brand-200",
  };
}

export function sortBatchesFefo<
  T extends Pick<InventoryBatch, "expiry_date" | "received_at">,
>(batches: readonly T[]): T[] {
  return [...batches].sort((a, b) => {
    if (a.expiry_date && b.expiry_date) {
      if (a.expiry_date !== b.expiry_date) {
        return a.expiry_date < b.expiry_date ? -1 : 1;
      }
    } else if (a.expiry_date && !b.expiry_date) {
      return -1;
    } else if (!a.expiry_date && b.expiry_date) {
      return 1;
    }
    if (a.received_at !== b.received_at) {
      return a.received_at < b.received_at ? -1 : 1;
    }
    return 0;
  });
}

export function filterAndSortBatchesForAdjustment(
  batches: readonly InventoryBatch[],
  transactionType: InventoryAdjustType,
  direction: "add" | "deduct"
): InventoryBatch[] {
  const sorted = sortBatchesFefo(batches);

  if (transactionType === "EXPIRED_STOCK") {
    return sorted.filter(
      (b) => b.is_expired && toNumericQuantity(b.remaining_quantity) > 0
    );
  }

  if (transactionType === "DAMAGED_STOCK" || transactionType === "STOCK_RETURN") {
    return sorted.filter(
      (b) => !b.is_expired && toNumericQuantity(b.remaining_quantity) > 0
    );
  }

  // STOCK_ADJUSTMENT
  if (direction === "deduct") {
    return sorted.filter(
      (b) => !b.is_expired && toNumericQuantity(b.remaining_quantity) > 0
    );
  }

  // Add (+): prefer non-expired batches so positive count corrections never land on expired stock
  return sorted.filter((b) => !b.is_expired);
}

export function formatDisplayDate(value?: string | null): string {
  if (!value) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return new Intl.DateTimeFormat("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(new Date(y, m - 1, d));
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(parsed);
}

export function formatDisplayDateTime(value?: string | null): string {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `inv-${crypto.randomUUID()}`;
  }
  return `inv-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
