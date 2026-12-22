import type {
  InventoryCategory,
  InventoryTransaction,
  InventoryUnit,
} from "@/lib/api";

export type InventoryV2SectionId = "items" | "history";

export type InventoryV2Filter = "" | "soon" | "low" | "out";

export type InventoryV2DateRange = "all" | "today" | "week" | "month";

export interface HistoryDayGroup {
  dateKey: string;
  label: string;
  entries: InventoryTransaction[];
}

export const INVENTORY_CATEGORIES: InventoryCategory[] = [
  "Medicines",
  "Medical Consumables",
  "Procedure Supplies",
  "Lab Supplies",
  "General Supplies",
];

export const INVENTORY_UNITS: InventoryUnit[] = [
  "Strip",
  "Bottle",
  "Box",
  "Piece",
  "Vial",
  "Tube",
  "Pack",
  "ml",
  "Litre",
  "Pair",
  "Roll",
];
