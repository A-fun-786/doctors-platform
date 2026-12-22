import type { InventoryItem, InventoryTransaction } from "@/lib/api";
import type {
  HistoryDayGroup,
  InventoryV2DateRange,
  InventoryV2Filter,
} from "./types";

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function formatExpiryMonth(isoDate?: string | null): string {
  if (!isoDate) return "\u2014";
  const parts = isoDate.slice(0, 7).split("-");
  if (parts.length < 2) return isoDate;
  const year = Number(parts[0]);
  const monthIdx = Number(parts[1]) - 1;
  if (Number.isNaN(year) || monthIdx < 0 || monthIdx > 11) return isoDate;
  return `${SHORT_MONTHS[monthIdx]} ${year}`;
}

export function monthInputToLastDayIso(yyyyMm: string): string | null {
  const trimmed = yyyyMm.trim();
  if (!/^\d{4}-\d{2}$/.test(trimmed)) return null;
  const [y, m] = trimmed.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

export function isItemExpiringSoon(item: InventoryItem): boolean {
  return (
    Number(item.expiring_soon_quantity) > 0 || Number(item.expired_quantity) > 0
  );
}

export function getItemStatusDisplay(item: InventoryItem): {
  variant: "" | "low" | "out";
  label: string;
} {
  if (item.stock_status === "OUT_OF_STOCK" || Number(item.usable_quantity) <= 0) {
    return { variant: "out", label: "Finished" };
  }
  if (item.stock_status === "LOW_STOCK") {
    return { variant: "low", label: "Running low" };
  }
  return { variant: "", label: "In stock" };
}

export function filterStockItems(
  items: InventoryItem[],
  filter: InventoryV2Filter,
  query: string
): InventoryItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter === "low" && item.stock_status !== "LOW_STOCK") return false;
    if (filter === "out" && item.stock_status !== "OUT_OF_STOCK") return false;
    if (filter === "soon" && !isItemExpiringSoon(item)) return false;
    if (!q) return true;
    const hay = [
      item.name,
      item.sku || "",
      item.category || "",
      item.brand || "",
      item.generic_name || "",
    ]
      .join(" ")
      .toLowerCase();
    return hay.includes(q);
  });
}

function shiftDateLocal(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, (m || 1) - 1, (d || 1) + deltaDays);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
    dt.getDate()
  ).padStart(2, "0")}`;
}

export function getDateRangeThreshold(
  range: InventoryV2DateRange,
  todayStr: string
): string {
  if (range === "all") return "";
  if (range === "today") return todayStr;
  if (range === "week") return shiftDateLocal(todayStr, -6);
  // month
  return `${todayStr.slice(0, 7)}-01`;
}

export function formatDayGroupLabel(dateStr: string, todayStr: string): string {
  if (dateStr === todayStr) return "Today";
  if (dateStr === shiftDateLocal(todayStr, -1)) return "Yesterday";
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) return dateStr;
  return `${d} ${LONG_MONTHS[m - 1] || ""} ${y}`;
}

export function formatEntryTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

export function toLocalDateKey(isoTimestamp?: string | null): string {
  if (!isoTimestamp) return "";
  const trimmed = isoTimestamp.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) return trimmed.slice(0, 10);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(
    dt.getDate()
  ).padStart(2, "0")}`;
}

export function groupHistoryEntriesByDay(
  transactions: InventoryTransaction[],
  range: InventoryV2DateRange,
  query: string,
  todayStr: string
): HistoryDayGroup[] {
  const minDate = getDateRangeThreshold(range, todayStr);
  const q = query.trim().toLowerCase();

  const groups: HistoryDayGroup[] = [];
  const groupMap = new Map<string, HistoryDayGroup>();

  for (const tx of transactions) {
    const dateKey = toLocalDateKey(tx.created_at);
    if (minDate && dateKey < minDate) continue;
    if (q) {
      const hay = [
        tx.item_name || "",
        tx.batch_number || "",
        tx.reference_number || "",
        tx.performed_by_name || "",
        tx.reason || "",
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) continue;
    }

    let grp = groupMap.get(dateKey);
    if (!grp) {
      grp = {
        dateKey,
        label: formatDayGroupLabel(dateKey, todayStr),
        entries: [],
      };
      groupMap.set(dateKey, grp);
      groups.push(grp);
    }
    grp.entries.push(tx);
  }

  return groups;
}

/**
 * Returns the quantity step increment for dispensing/selling an item:
 * - If `allow_loose_sale` is false, steps by `pack_size` (whole strip/pack only).
 * - Otherwise steps by 1 single unit.
 */
export function getDispenseStep(
  item: Pick<InventoryItem, "pack_size" | "allow_loose_sale">
): number {
  const packSize = Math.max(1, Math.floor(Number(item.pack_size) || 1));
  if (item.allow_loose_sale === false) {
    return packSize;
  }
  return 1;
}

/**
 * Steps a dispense quantity up (+1) or down (-1) respecting `getDispenseStep(item)`
 * and clamping cleanly to `[step, maxAvailable]`.
 */
export function stepDispenseQty(
  currentQty: number,
  direction: 1 | -1,
  item: Pick<InventoryItem, "pack_size" | "allow_loose_sale">,
  maxAvailable: number
): number {
  const step = getDispenseStep(item);
  const maxAllowed =
    item.allow_loose_sale === false
      ? Math.floor(Math.max(0, maxAvailable) / step) * step
      : Math.max(0, maxAvailable);
  if (maxAllowed < step) return 0;

  const base = Math.max(0, Number(currentQty) || 0);
  const nextRaw =
    direction > 0
      ? Math.floor(base / step) * step + step
      : Math.ceil(base / step) * step - step;
  return Math.min(maxAllowed, Math.max(step, nextRaw));
}

export function formatPackRuleLabel(
  item: Pick<InventoryItem, "pack_size" | "allow_loose_sale" | "unit">
): string {
  const packSize = Math.max(1, Math.floor(Number(item.pack_size) || 1));
  if (packSize <= 1 && item.allow_loose_sale !== false) return "";
  const unitName = (item.unit || "pack").toLowerCase();
  const mode = item.allow_loose_sale === false ? "Whole pack only" : "Loose OK";
  return packSize > 1 ? `${packSize}/${unitName} \u00b7 ${mode}` : mode;
}

export function pluralizeUnit(unit?: string | null): string {
  const raw = (unit || "unit").trim().toLowerCase();
  if (!raw || raw === "ml") return raw || "units";
  if (raw.endsWith("x") || raw.endsWith("s") || raw.endsWith("ch") || raw.endsWith("sh")) {
    return `${raw}es`;
  }
  return `${raw}s`;
}

export function createIdempotencyKey(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const MAX_PAISE_INT = 2_147_483_647;

export function rupeesInputToPaise(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  const paise = Math.round(parsed * 100);
  if (!Number.isFinite(paise) || paise < 0 || paise > MAX_PAISE_INT) return null;
  return paise;
}

export function paiseToRupeesInput(paise?: number | null): string {
  if (paise == null || !Number.isFinite(paise) || paise <= 0) return "";
  return (paise / 100).toFixed(2);
}

export function paiseToRupeesNumber(paise?: number | null): number {
  if (paise == null || !Number.isFinite(paise) || paise <= 0) return 0;
  return Number((paise / 100).toFixed(2));
}

export function formatPaise(paise?: number | null): string {
  const formatted = paiseToRupeesInput(paise);
  return formatted ? `\u20b9${formatted}` : "\u2014";
}
