#!/usr/bin/env node
/**
 * Unit tests for components/dashboard/inventory-v2/inventoryV2Utils.ts
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..", "..");

function loadTsModule(relPath) {
  const src = fs.readFileSync(path.join(projectRoot, relPath), "utf-8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", outputText);
  fn(mod.exports, () => ({}), mod);
  return mod.exports;
}

const utils = loadTsModule("components/dashboard/inventory-v2/inventoryV2Utils.ts");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✅ [PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ [FAIL] ${name}: ${err.message}`);
  }
}

console.log("\n============================================================");
console.log("🧪 SUITE: Inventory & Pharmacy V2 Utils Unit Tests");
console.log("============================================================");

test("formatExpiryMonth formats YYYY-MM and ISO dates cleanly", () => {
  assert.equal(utils.formatExpiryMonth("2027-10-31"), "Oct 2027");
  assert.equal(utils.formatExpiryMonth("2027-01"), "Jan 2027");
  assert.equal(utils.formatExpiryMonth(null), "—");
  assert.equal(utils.formatExpiryMonth(""), "—");
});

test("monthInputToLastDayIso resolves month-end dates including leap years", () => {
  assert.equal(utils.monthInputToLastDayIso("2027-10"), "2027-10-31");
  assert.equal(utils.monthInputToLastDayIso("2028-02"), "2028-02-29");
  assert.equal(utils.monthInputToLastDayIso("2027-02"), "2027-02-28");
  assert.equal(utils.monthInputToLastDayIso("invalid"), null);
});

test("getItemStatusDisplay and isItemExpiringSoon classify stock accurately", () => {
  assert.deepStrictEqual(
    utils.getItemStatusDisplay({ stock_status: "OUT_OF_STOCK", usable_quantity: 0 }),
    { variant: "out", label: "Finished" }
  );
  assert.deepStrictEqual(
    utils.getItemStatusDisplay({ stock_status: "LOW_STOCK", usable_quantity: 6 }),
    { variant: "low", label: "Running low" }
  );
  assert.deepStrictEqual(
    utils.getItemStatusDisplay({ stock_status: "IN_STOCK", usable_quantity: 120 }),
    { variant: "", label: "In stock" }
  );
  assert.equal(utils.isItemExpiringSoon({ expiring_soon_quantity: 5, expired_quantity: 0 }), true);
  assert.equal(utils.isItemExpiringSoon({ expiring_soon_quantity: 0, expired_quantity: 0 }), false);
});

test("filterStockItems filters by status, expiry, and search text", () => {
  const items = [
    { id: "1", name: "Atorvastatin 20mg", sku: "MED-101", category: "Medicines", stock_status: "IN_STOCK", usable_quantity: 200, expiring_soon_quantity: 0, expired_quantity: 0 },
    { id: "2", name: "Nitroglycerin", sku: "MED-108", category: "Medicines", stock_status: "LOW_STOCK", usable_quantity: 6, expiring_soon_quantity: 6, expired_quantity: 0 },
    { id: "3", name: "Syringes 5ml", sku: "CON-210", category: "Medical Consumables", stock_status: "OUT_OF_STOCK", usable_quantity: 0, expiring_soon_quantity: 0, expired_quantity: 0 },
  ];
  assert.equal(utils.filterStockItems(items, "low", "").length, 1);
  assert.equal(utils.filterStockItems(items, "out", "").length, 1);
  assert.equal(utils.filterStockItems(items, "soon", "").length, 1);
  assert.equal(utils.filterStockItems(items, "", "med-101").length, 1);
});

test("groupHistoryEntriesByDay groups by Today/Yesterday/formatted date and filters by range & query", () => {
  const txs = [
    { id: "t1", item_name: "Atorvastatin", batch_number: "B1", reference_number: "INV-1", created_at: "2026-12-22T09:40:00Z" },
    { id: "t2", item_name: "Metoprolol", batch_number: "B2", reference_number: "INV-2", created_at: "2026-12-21T16:05:00Z" },
    { id: "t3", item_name: "BP Cuff", batch_number: "E1", reference_number: "OD-1", created_at: "2026-12-07T11:20:00Z" },
  ];

  const allGroups = utils.groupHistoryEntriesByDay(txs, "all", "", "2026-12-22");
  assert.deepStrictEqual(
    allGroups.map((g) => g.label),
    ["Today", "Yesterday", "7 December 2026"]
  );

  const todayOnly = utils.groupHistoryEntriesByDay(txs, "today", "", "2026-12-22");
  assert.equal(todayOnly.length, 1);
  assert.equal(todayOnly[0].entries[0].id, "t1");

  const searchRes = utils.groupHistoryEntriesByDay(txs, "all", "od-1", "2026-12-22");
  assert.equal(searchRes.length, 1);
  assert.equal(searchRes[0].entries[0].id, "t3");
});

test("getDispenseStep and stepDispenseQty step by 1 for loose sale and by pack_size for whole-pack-only items", () => {
  const looseItem = { pack_size: 10, allow_loose_sale: true, unit: "Strip" };
  const stripOnlyItem = { pack_size: 10, allow_loose_sale: false, unit: "Strip" };

  assert.equal(utils.getDispenseStep(looseItem), 1);
  assert.equal(utils.getDispenseStep(stripOnlyItem), 10);

  // Loose sale steps by 1
  assert.equal(utils.stepDispenseQty(1, 1, looseItem, 25), 2);
  assert.equal(utils.stepDispenseQty(2, -1, looseItem, 25), 1);

  // Whole-pack-only steps by pack_size (10 -> 20 -> clamped at 20 when 25 available)
  assert.equal(utils.stepDispenseQty(10, 1, stripOnlyItem, 25), 20);
  assert.equal(utils.stepDispenseQty(20, 1, stripOnlyItem, 25), 20);
  assert.equal(utils.stepDispenseQty(20, -1, stripOnlyItem, 25), 10);

  assert.equal(utils.formatPackRuleLabel(stripOnlyItem), "10/strip · Whole pack only");
  assert.equal(utils.formatPackRuleLabel(looseItem), "10/strip · Loose OK");
});

test("toLocalDateKey, pluralizeUnit, and createIdempotencyKey handle edge cases cleanly", () => {
  // Plain YYYY-MM-DD passes through unchanged
  assert.equal(utils.toLocalDateKey("2026-12-23"), "2026-12-23");
  // Local Date constructed at 00:30 local time must match local YYYY-MM-DD (never shift back to UTC yesterday)
  const localMidnight = new Date(2026, 11, 23, 0, 30, 0);
  assert.equal(utils.toLocalDateKey(localMidnight.toISOString()), "2026-12-23");

  assert.equal(utils.pluralizeUnit("Box"), "boxes");
  assert.equal(utils.pluralizeUnit("Strip"), "strips");
  assert.equal(utils.pluralizeUnit("ml"), "ml");
  assert.equal(utils.pluralizeUnit(""), "units");

  const k1 = utils.createIdempotencyKey("inv2-rcv");
  const k2 = utils.createIdempotencyKey("inv2-rcv");
  assert.ok(k1.startsWith("inv2-rcv-"));
  assert.notEqual(k1, k2);
});

test("rupees/paise helpers validate bounds, finiteness, and formatting cleanly", () => {
  assert.equal(utils.rupeesInputToPaise("25.5"), 2550);
  assert.equal(utils.rupeesInputToPaise("0"), 0);
  assert.equal(utils.rupeesInputToPaise(""), null);
  assert.equal(utils.rupeesInputToPaise("-1"), null);
  assert.equal(utils.rupeesInputToPaise("Infinity"), null);
  assert.equal(utils.rupeesInputToPaise("999999999999"), null);

  assert.equal(utils.paiseToRupeesInput(2550), "25.50");
  assert.equal(utils.paiseToRupeesInput(0), "");
  assert.equal(utils.paiseToRupeesInput(null), "");
  assert.equal(utils.paiseToRupeesNumber(3525), 35.25);
  assert.equal(utils.paiseToRupeesNumber(undefined), 0);
  assert.equal(utils.formatPaise(3500), "\u20b935.00");
  assert.equal(utils.formatPaise(0), "\u2014");
});

console.log(`\n🏁 Inventory V2 Utils Scorecard: ${passed}/${passed + failed} passed\n`);
if (failed > 0) process.exit(1);
