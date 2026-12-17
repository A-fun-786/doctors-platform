import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const root = process.cwd();
const nodeRequire = createRequire(import.meta.url);
const lucideReact = await import("lucide-react");

function transpileCjs(source) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  }).outputText;
}

const fakeLogger = {
  api: () => {},
  warn: () => {},
  error: () => {},
  info: () => {},
  debug: () => {},
  getSessionId: () => "test-session",
};

const utilsSource = fs.readFileSync(path.join(root, "lib/utils.ts"), "utf8");
const utilsMod = (() => {
  const mod = { exports: {} };
  const fn = new Function("exports", "require", "module", transpileCjs(utilsSource));
  fn(mod.exports, nodeRequire, mod);
  return mod.exports;
})();

const apiMock = {
  getInventoryCatalogue: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
  getInventorySummary: async () => ({
    total_items: 0,
    inactive_items: 0,
    total_available_stock: 0,
    total_expired_stock: 0,
    in_stock_count: 0,
    low_stock_count: 0,
    out_of_stock_count: 0,
    expiring_soon_count: 0,
  }),
  getInventoryItems: async () => ({ items: [], total: 0, page: 1, page_size: 50 }),
  createInventoryItem: async (p) => p,
  getInventoryItem: async () => null,
  updateInventoryItem: async () => null,
  deleteInventoryItem: async () => undefined,
  receiveInventoryStock: async () => null,
  adjustInventoryStock: async () => null,
  getInventoryItemBatches: async () => ({ items: [], total: 0 }),
  getInventoryItemTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 50 }),
  getInventoryTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 50 }),
};

const moduleCache = new Map();

function loadTsx(relPath, extraMocks = {}) {
  if (moduleCache.has(relPath) && Object.keys(extraMocks).length === 0) {
    return moduleCache.get(relPath);
  }
  const fullPath = path.join(root, relPath);
  const src = fs.readFileSync(fullPath, "utf8");
  const mod = { exports: {} };

  const customRequire = (id) => {
    if (id in extraMocks) return extraMocks[id];
    if (id === "lucide-react") return lucideReact;
    if (id === "react") return React;
    if (id === "@/lib/api") return apiMock;
    if (id === "@/lib/logger") return { logger: fakeLogger };
    if (id === "@/lib/utils") return utilsMod;
    if (id === "@/hooks/useOverlayBehavior") return { useOverlayBehavior: () => {} };
    if (id === "@/hooks/useBackOverlay") return { useBackOverlay: () => {} };
    if (id === "@/components/ui/Badge") return loadTsx("components/ui/Badge.tsx");
    if (id === "@/components/ui/Card") return loadTsx("components/ui/Card.tsx");
    if (id === "@/components/ui/StatusBanner") return loadTsx("components/ui/StatusBanner.tsx");
    if (id === "@/components/ui/Toast") return loadTsx("components/ui/Toast.tsx");
    if (id === "@/components/layout") {
      return {
        AdaptiveDataView: loadTsx("components/layout/AdaptiveDataView.tsx").AdaptiveDataView,
        AdaptiveModal: loadTsx("components/layout/AdaptiveModal.tsx").AdaptiveModal,
        ResponsiveGrid: loadTsx("components/layout/ResponsiveGrid.tsx").ResponsiveGrid,
      };
    }
    if (id.startsWith("./")) {
      const targetRel = path
        .relative(root, path.resolve(path.dirname(fullPath), `${id}.tsx`))
        .replace(/\\/g, "/");
      const targetTs = path
        .relative(root, path.resolve(path.dirname(fullPath), `${id}.ts`))
        .replace(/\\/g, "/");
      if (fs.existsSync(path.join(root, targetRel))) return loadTsx(targetRel);
      if (fs.existsSync(path.join(root, targetTs))) return loadTsx(targetTs);
    }
    return nodeRequire(id);
  };

  const fn = new Function("exports", "require", "module", "React", transpileCjs(src));
  fn(mod.exports, customRequire, mod, React);
  if (Object.keys(extraMocks).length === 0) {
    moduleCache.set(relPath, mod.exports);
  }
  return mod.exports;
}

const constantsMod = loadTsx("components/dashboard/inventory/inventoryConstants.ts");
const summaryBarMod = loadTsx("components/dashboard/inventory/InventorySummaryBar.tsx");
const itemsTableMod = loadTsx("components/dashboard/inventory/InventoryItemsTable.tsx");
const addItemModalMod = loadTsx("components/dashboard/inventory/AddItemModal.tsx");
const addItemStepCatalogueMod = loadTsx("components/dashboard/inventory/AddItemStepCatalogue.tsx");
const addItemStepReviewMod = loadTsx("components/dashboard/inventory/AddItemStepReview.tsx");
const addStockModalMod = loadTsx("components/dashboard/inventory/AddStockModal.tsx");
const drawerMod = loadTsx("components/dashboard/inventory/InventoryItemDrawer.tsx");
const drawerBatchesMod = loadTsx("components/dashboard/inventory/DrawerBatchesTab.tsx");
const drawerTxMod = loadTsx("components/dashboard/inventory/DrawerTransactionsTab.tsx");
const drawerOverviewMod = loadTsx("components/dashboard/inventory/DrawerOverviewTab.tsx");
const adjustModalMod = loadTsx("components/dashboard/inventory/StockAdjustmentModal.tsx");
const inventoryTabMod = loadTsx("components/dashboard/inventory/InventoryTab.tsx");

let passed = 0;
let total = 0;

async function check(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    console.error(`  [FAIL] ${name}: ${err.stack || err.message}`);
    process.exitCode = 1;
  }
}

const sampleItem = {
  id: "item-1",
  doctor_id: "doc-1",
  tenant_id: "ten-1",
  catalogue_item_id: "cat-1",
  name: "Paracetamol 500mg Tablet",
  category: "Medicines",
  unit: "Strip",
  brand: "Calpol",
  sku: "PARA-500",
  min_stock_threshold: "10",
  is_expiry_controlled: true,
  description: null,
  generic_name: "Paracetamol",
  composition: null,
  strength: "500mg",
  formulation: "Tablet",
  is_active: true,
  usable_quantity: "8",
  expired_quantity: "2",
  total_quantity: "10",
  expiring_soon_quantity: "3",
  stock_status: "LOW_STOCK",
  nearest_expiry_date: "2027-01-15",
  batch_count: 2,
  transaction_count: 3,
  created_at: "2026-12-01T08:00:00Z",
  updated_at: "2026-12-01T08:00:00Z",
};

const sampleBatches = [
  {
    id: "batch-expired",
    item_id: "item-1",
    batch_number: "EXP-01",
    expiry_date: "2026-01-01",
    purchase_price_paise: 1500,
    supplier: "MedSupply",
    invoice_number: "INV-1",
    initial_quantity: "5",
    remaining_quantity: "2",
    received_at: "2025-11-01T08:00:00Z",
    is_expired: true,
    is_expiring_soon: false,
    created_at: "2025-11-01T08:00:00Z",
    updated_at: "2025-11-01T08:00:00Z",
  },
  {
    id: "batch-valid-later",
    item_id: "item-1",
    batch_number: "VAL-02",
    expiry_date: "2027-06-01",
    purchase_price_paise: 1800,
    supplier: "MedSupply",
    invoice_number: "INV-2",
    initial_quantity: "10",
    remaining_quantity: "5",
    received_at: "2026-10-01T08:00:00Z",
    is_expired: false,
    is_expiring_soon: false,
    created_at: "2026-10-01T08:00:00Z",
    updated_at: "2026-10-01T08:00:00Z",
  },
  {
    id: "batch-soon",
    item_id: "item-1",
    batch_number: "SOON-01",
    expiry_date: "2027-01-15",
    purchase_price_paise: 1750,
    supplier: "MedSupply",
    invoice_number: "INV-3",
    initial_quantity: "5",
    remaining_quantity: "3",
    received_at: "2026-11-01T08:00:00Z",
    is_expired: false,
    is_expiring_soon: true,
    created_at: "2026-11-01T08:00:00Z",
    updated_at: "2026-11-01T08:00:00Z",
  },
];

await check("inventoryConstants handles PRD categories/units, INR/paise math, fractional quantities, and FEFO sorting", () => {
  assert.equal(constantsMod.INVENTORY_CATEGORIES.length, 5);
  assert.equal(constantsMod.INVENTORY_UNITS.length, 11);
  assert.equal(constantsMod.rupeesToPaise("19.99"), 1999);
  assert.equal(constantsMod.rupeesToPaise("0.1"), 10);
  assert.equal(constantsMod.rupeesToPaise("-5"), null);
  assert.equal(constantsMod.rupeesToPaise("10.123"), null);
  assert.equal(constantsMod.computeLineTotalPaise("3", "19.99"), 5997);
  assert.equal(constantsMod.computeLineTotalPaise("0.125", "40"), 500);
  assert.equal(constantsMod.parsePositiveQuantity("12.5"), 12.5);
  assert.equal(constantsMod.parsePositiveQuantity("0.1234"), null);
  assert.equal(constantsMod.parsePositiveQuantity("0"), null);
  assert.equal(constantsMod.formatQuantity("12.500"), "12.5");

  assert.equal(constantsMod.computeStockStatus(0, 5), "OUT_OF_STOCK");
  assert.equal(constantsMod.computeStockStatus(5, 5), "LOW_STOCK");
  assert.equal(constantsMod.computeStockStatus(6, 5), "IN_STOCK");

  assert.equal(constantsMod.getBatchExpiryStatus(sampleBatches[0], "2026-12-17").status, "expired");
  assert.equal(constantsMod.getBatchExpiryStatus(sampleBatches[2], "2026-12-17").status, "expiring_soon");
  assert.equal(constantsMod.getBatchExpiryStatus(sampleBatches[1], "2026-12-17").status, "valid");
  assert.equal(constantsMod.getBatchExpiryStatus({ expiry_date: null, is_expired: false, is_expiring_soon: false }).status, "none");

  const sorted = constantsMod.sortBatchesFefo(sampleBatches);
  assert.deepEqual(
    sorted.map((b) => b.id),
    ["batch-expired", "batch-soon", "batch-valid-later"]
  );
});

await check("InventorySummaryBar renders KPIs, clickable Low/Out of Stock pills, and active filter states", () => {
  const html = renderToStaticMarkup(
    React.createElement(summaryBarMod.default, {
      summary: {
        total_items: 14,
        inactive_items: 2,
        total_available_stock: "120.5",
        total_expired_stock: "4",
        in_stock_count: 10,
        low_stock_count: 3,
        out_of_stock_count: 1,
        expiring_soon_count: 2,
      },
      activeStockStatus: "LOW_STOCK",
      onToggleStockStatus: () => {},
    })
  );
  assert.ok(html.includes("Total Inventory Items"));
  assert.ok(html.includes("Total Available Stock"));
  assert.ok(html.includes("Low Stock (3)"));
  assert.ok(html.includes("Out of Stock (1)"));
  assert.ok(html.includes('aria-pressed="true"'));
  assert.ok(html.includes("2 batches expiring within 30 days"));
});

await check("InventoryItemsTable renders desktop/mobile item data, expired indicators, and empty states", () => {
  const html = renderToStaticMarkup(
    React.createElement(itemsTableMod.default, {
      items: [sampleItem],
      loading: false,
      hasActiveFilters: false,
      showInactive: false,
      onClearFilters: () => {},
      onAddItem: () => {},
      onAddStock: () => {},
      onViewItem: () => {},
    })
  );
  assert.ok(html.includes("Paracetamol 500mg Tablet"));
  assert.ok(html.includes("Calpol • 500mg • SKU: PARA-500"));
  assert.ok(html.includes("Expiry Controlled"));
  assert.ok(html.includes("2 expired"));
  assert.ok(html.includes("Low Stock"));
  assert.ok(html.includes("Add Stock"));
  assert.ok(html.includes("View Batches / Ledger"));

  const emptyFilteredHtml = renderToStaticMarkup(
    React.createElement(itemsTableMod.default, {
      items: [],
      loading: false,
      hasActiveFilters: true,
      showInactive: false,
      onClearFilters: () => {},
      onAddItem: () => {},
      onAddStock: () => {},
      onViewItem: () => {},
    })
  );
  assert.ok(emptyFilteredHtml.includes("No matching inventory items"));
  assert.ok(emptyFilteredHtml.includes("Clear Filters"));
});

await check("AddItemModal supports 3-step catalogue-first pre-population, Already Added badges, and custom fallback", () => {
  const catDraft = addItemModalMod.buildItemDraftFromCatalogue({
    id: "cat-1",
    catalogue_code: "MED-001",
    name: "Amoxicillin 500mg Capsule",
    category: "Medicines",
    default_unit: "Strip",
    brand: "Mox",
    generic_name: "Amoxicillin",
    composition: "Amoxicillin 500mg",
    strength: "500mg",
    formulation: "Capsule",
    synonyms: null,
    is_expiry_controlled: true,
    description: "Antibiotic",
    already_added: false,
    existing_item_id: null,
  });
  assert.equal(catDraft.catalogue_item_id, "cat-1");
  assert.equal(catDraft.unit, "Strip");
  assert.equal(catDraft.is_expiry_controlled, true);

  const customDraft = addItemModalMod.buildItemDraftFromCatalogue(null);
  assert.equal(customDraft.catalogue_item_id, null);
  assert.equal(customDraft.name, "");

  const modalHtml = renderToStaticMarkup(
    React.createElement(addItemModalMod.default, {
      isOpen: true,
      onClose: () => {},
      onItemCreated: () => {},
      onAddInitialStock: () => {},
    })
  );
  assert.ok(modalHtml.includes("Add Inventory Item"));
  assert.ok(modalHtml.includes("Create Custom Item"));
  assert.ok(modalHtml.includes("All Categories"));

  const catalogueStepHtml = renderToStaticMarkup(
    React.createElement(addItemStepCatalogueMod.default, {
      searchInputRef: { current: null },
      searchTerm: "",
      onSearchTermChange: () => {},
      categoryFilter: "ALL",
      onCategoryFilterChange: () => {},
      catalogueItems: [
        {
          id: "cat-1",
          catalogue_code: "MED-001",
          name: "Amoxicillin 500mg Capsule",
          category: "Medicines",
          default_unit: "Strip",
          brand: "Mox",
          generic_name: "Amoxicillin",
          composition: "Amoxicillin 500mg",
          strength: "500mg",
          formulation: "Capsule",
          synonyms: null,
          is_expiry_controlled: true,
          description: "Antibiotic",
          already_added: true,
          existing_item_id: "item-1",
        },
      ],
      catalogueLoading: false,
      catalogueError: null,
      onDismissCatalogueError: () => {},
      onSelectCatalogueItem: () => {},
      onCreateCustomItem: () => {},
      onViewExistingItem: () => {},
      onClose: () => {},
    })
  );
  assert.ok(catalogueStepHtml.includes("Already Added"));
  assert.ok(catalogueStepHtml.includes("Open Item"));
  assert.ok(catalogueStepHtml.includes("h-72 overflow-y-auto"));

  const catalogueLoadingWithItemsHtml = renderToStaticMarkup(
    React.createElement(addItemStepCatalogueMod.default, {
      searchInputRef: { current: null },
      searchTerm: "Amox",
      onSearchTermChange: () => {},
      categoryFilter: "ALL",
      onCategoryFilterChange: () => {},
      catalogueItems: [
        {
          id: "cat-1",
          catalogue_code: "MED-001",
          name: "Amoxicillin 500mg Capsule",
          category: "Medicines",
          default_unit: "Strip",
          brand: "Mox",
          generic_name: "Amoxicillin",
          composition: "Amoxicillin 500mg",
          strength: "500mg",
          formulation: "Capsule",
          synonyms: null,
          is_expiry_controlled: true,
          description: "Antibiotic",
          already_added: false,
          existing_item_id: null,
        },
      ],
      catalogueLoading: true,
      catalogueError: null,
      onDismissCatalogueError: () => {},
      onSelectCatalogueItem: () => {},
      onCreateCustomItem: () => {},
      onViewExistingItem: () => {},
      onClose: () => {},
    })
  );
  assert.ok(catalogueLoadingWithItemsHtml.includes("Amoxicillin 500mg Capsule"));
  assert.ok(catalogueLoadingWithItemsHtml.includes('aria-busy="true"'));
  assert.ok(!catalogueLoadingWithItemsHtml.includes("Searching clinic catalogue..."));

  const catalogueInitialLoadingHtml = renderToStaticMarkup(
    React.createElement(addItemStepCatalogueMod.default, {
      searchInputRef: { current: null },
      searchTerm: "",
      onSearchTermChange: () => {},
      categoryFilter: "ALL",
      onCategoryFilterChange: () => {},
      catalogueItems: [],
      catalogueLoading: true,
      catalogueError: null,
      onDismissCatalogueError: () => {},
      onSelectCatalogueItem: () => {},
      onCreateCustomItem: () => {},
      onViewExistingItem: () => {},
      onClose: () => {},
    })
  );
  assert.ok(catalogueInitialLoadingHtml.includes("Searching clinic catalogue..."));

  const doneStepHtml = renderToStaticMarkup(
    React.createElement(addItemStepReviewMod.AddItemStepDone, {
      createdItem: sampleItem,
      onAddInitialStock: () => {},
      onClose: () => {},
    })
  );
  assert.ok(doneStepHtml.includes("Add Initial Stock"));
  assert.ok(doneStepHtml.includes("Done"));

  const addItemCatalogueSrc = fs.readFileSync(
    path.join(root, "components/dashboard/inventory/AddItemStepCatalogue.tsx"),
    "utf8"
  );
  const addItemReviewSrc = fs.readFileSync(
    path.join(root, "components/dashboard/inventory/AddItemStepReview.tsx"),
    "utf8"
  );
  assert.ok(addItemCatalogueSrc.includes("Already Added"));
  assert.ok(addItemReviewSrc.includes("Add Initial Stock"));
  assert.ok(addItemCatalogueSrc.includes("autoFocus"));
});

await check("AddStockModal validates expiry-controlled dates, converts INR to paise cleanly, and renders More Details", () => {
  const missingExpiry = addStockModalMod.validateAndBuildReceivePayload({
    item: sampleItem,
    quantityRaw: "10",
    unitPriceRupeesRaw: "25.50",
    expiryDate: "",
    transactionType: "STOCK_RECEIVED",
    batchNumber: "",
    supplier: "",
    invoiceNumber: "",
    notes: "",
  });
  assert.match(missingExpiry.error, /Expiry date is required/);

  const valid = addStockModalMod.validateAndBuildReceivePayload({
    item: sampleItem,
    quantityRaw: "10.5",
    unitPriceRupeesRaw: "19.99",
    expiryDate: "2027-05-01",
    transactionType: "OPENING_STOCK",
    batchNumber: "B-101",
    supplier: "Apollo Dist",
    invoiceNumber: "INV-99",
    notes: "Opening lot",
  });
  assert.equal(valid.error, undefined);
  assert.equal(valid.payload.quantity, 10.5);
  assert.equal(valid.payload.purchase_price_paise, 1999);
  assert.equal(valid.payload.transaction_type, "OPENING_STOCK");

  const nonExpiryItem = { ...sampleItem, is_expiry_controlled: false };
  const optionalExpiry = addStockModalMod.validateAndBuildReceivePayload({
    item: nonExpiryItem,
    quantityRaw: "5",
    unitPriceRupeesRaw: "",
    expiryDate: "",
    transactionType: "STOCK_RECEIVED",
    batchNumber: "",
    supplier: "",
    invoiceNumber: "",
    notes: "",
  });
  assert.equal(optionalExpiry.error, undefined);
  assert.equal(optionalExpiry.payload.expiry_date, null);

  const html = renderToStaticMarkup(
    React.createElement(addStockModalMod.default, {
      isOpen: true,
      onClose: () => {},
      items: [sampleItem],
      preselectedItem: sampleItem,
      onSuccess: () => {},
    })
  );
  assert.ok(html.includes("* Required"));
  assert.ok(html.includes("More Details (Batch, Supplier, Invoice, Notes)"));
  assert.ok(html.includes("Save Stock"));

  const htmlNoPreselect = renderToStaticMarkup(
    React.createElement(addStockModalMod.default, {
      isOpen: true,
      onClose: () => {},
      items: [sampleItem],
      onSuccess: () => {},
    })
  );
  assert.ok(htmlNoPreselect.includes("* Required"));
  assert.ok(htmlNoPreselect.includes("Available: 8 Strip"));

  // Regression: parent items array reference change while open must NOT reset form inputs
  const secondItem = {
    ...sampleItem,
    id: "item-2",
    name: "Surgical Gloves",
    unit: "Box",
    is_expiry_controlled: false,
    usable_quantity: "12",
  };
  const hooks = [];
  let hookIdx = 0;
  let pendingEffects = [];
  let stateChanged = false;
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));
  const statefulReact = {
    ...React,
    useState(init) {
      const idx = hookIdx++;
      if (!(idx in hooks)) {
        hooks[idx] = { value: typeof init === "function" ? init() : init };
      }
      const setter = (next) => {
        const cur = hooks[idx].value;
        const resolved = typeof next === "function" ? next(cur) : next;
        if (!Object.is(cur, resolved)) {
          hooks[idx].value = resolved;
          stateChanged = true;
        }
      };
      return [hooks[idx].value, setter];
    },
    useMemo(factory, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { value: factory(), deps };
      }
      return hooks[idx].value;
    },
    useRef(init) {
      const idx = hookIdx++;
      if (!(idx in hooks)) {
        hooks[idx] = { current: init };
      }
      return hooks[idx];
    },
    useEffect(effect, deps) {
      const idx = hookIdx++;
      const prev = hooks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, effect, deps, cleanup: prev?.cleanup });
      }
    },
  };
  const prevWindow = globalThis.window;
  globalThis.window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
  };
  try {
    const statefulMod = loadTsx("components/dashboard/inventory/AddStockModal.tsx", {
      react: statefulReact,
    });
    const renderModal = (props) => {
      let tree;
      for (let pass = 0; pass < 4; pass++) {
        hookIdx = 0;
        pendingEffects = [];
        stateChanged = false;
        tree = statefulMod.default(props);
        for (const item of pendingEffects) {
          if (typeof item.cleanup === "function") item.cleanup();
          const cleanup = item.effect();
          hooks[item.idx] = { deps: item.deps, cleanup };
        }
        if (!stateChanged) break;
      }
      return tree;
    };
    const findById = (node, targetId) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const child of node) {
          const hit = findById(child, targetId);
          if (hit) return hit;
        }
        return null;
      }
      if (node.props?.id === targetId) return node;
      return node.props?.children ? findById(node.props.children, targetId) : null;
    };

    let tree = renderModal({
      isOpen: true,
      onClose: () => {},
      items: [sampleItem, secondItem],
      onSuccess: () => {},
    });
    assert.equal(findById(tree, "inv-stock-item").props.value, "item-1");

    // Simulate user picking item-2 and entering quantity
    findById(tree, "inv-stock-item").props.onChange({ target: { value: "item-2" } });
    findById(tree, "inv-stock-qty").props.onChange({ target: { value: "15" } });

    // Re-render with fresh parent items array & cloned item objects while modal remains open
    tree = renderModal({
      isOpen: true,
      onClose: () => {},
      items: [{ ...sampleItem }, { ...secondItem }],
      onSuccess: () => {},
    });
    assert.equal(findById(tree, "inv-stock-item").props.value, "item-2");
    assert.equal(findById(tree, "inv-stock-qty").props.value, "15");

    // Close and reopen -> form resets cleanly
    renderModal({
      isOpen: false,
      onClose: () => {},
      items: [sampleItem, secondItem],
      onSuccess: () => {},
    });
    tree = renderModal({
      isOpen: true,
      onClose: () => {},
      items: [sampleItem, secondItem],
      onSuccess: () => {},
    });
    assert.equal(findById(tree, "inv-stock-item").props.value, "item-1");
    assert.equal(findById(tree, "inv-stock-qty").props.value, "");
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  }
});

await check("StockAdjustmentModal filters FEFO batches by type, requires reason, and locks write-off direction", () => {
  const expiredOnly = constantsMod.filterAndSortBatchesForAdjustment(
    sampleBatches,
    "EXPIRED_STOCK",
    "deduct"
  );
  assert.deepEqual(
    expiredOnly.map((b) => b.id),
    ["batch-expired"]
  );

  const damagedEligible = constantsMod.filterAndSortBatchesForAdjustment(
    sampleBatches,
    "DAMAGED_STOCK",
    "deduct"
  );
  assert.deepEqual(
    damagedEligible.map((b) => b.id),
    ["batch-soon", "batch-valid-later"]
  );

  const missingReason = adjustModalMod.validateAndBuildAdjustPayload({
    item: sampleItem,
    transactionType: "DAMAGED_STOCK",
    direction: "add",
    selectedBatchId: "batch-soon",
    eligibleBatches: damagedEligible,
    quantityRaw: "1",
    reason: "   ",
    referenceNumber: "",
  });
  assert.match(missingReason.error, /Reason is required/);

  const overDeduct = adjustModalMod.validateAndBuildAdjustPayload({
    item: sampleItem,
    transactionType: "DAMAGED_STOCK",
    direction: "deduct",
    selectedBatchId: "batch-soon",
    eligibleBatches: damagedEligible,
    quantityRaw: "10",
    reason: "Damaged packaging",
    referenceNumber: "",
  });
  assert.match(overDeduct.error, /Cannot deduct/);

  const validExpiredWriteOff = adjustModalMod.validateAndBuildAdjustPayload({
    item: sampleItem,
    transactionType: "EXPIRED_STOCK",
    direction: "add", // must still lock to deduct
    selectedBatchId: "batch-expired",
    eligibleBatches: expiredOnly,
    quantityRaw: "2",
    reason: "Expired batch write-off",
    referenceNumber: "AUD-1",
  });
  assert.equal(validExpiredWriteOff.error, undefined);
  assert.equal(validExpiredWriteOff.payload.quantity_delta, -2);

  const html = renderToStaticMarkup(
    React.createElement(adjustModalMod.default, {
      isOpen: true,
      onClose: () => {},
      item: sampleItem,
      batches: sampleBatches,
      onSuccess: () => {},
    })
  );
  assert.ok(html.includes("Stock Adjustment"));
  assert.ok(html.includes("Damaged Stock"));
  assert.ok(html.includes("Expired Stock"));
  assert.ok(html.includes("Stock Return"));
  assert.ok(html.includes("Add (+)"));
  assert.ok(html.includes("Deduct (-)"));
  assert.ok(html.includes("Physical count correction"));
});

await check("InventoryItemDrawer gates Delete Item to zero-transaction/zero-batch items and structures all 3 tabs", () => {
  assert.equal(drawerMod.canDeleteInventoryItem({ transaction_count: 0, batch_count: 0 }), true);
  assert.equal(drawerMod.canDeleteInventoryItem({ transaction_count: 1, batch_count: 0 }), false);
  assert.equal(drawerMod.canDeleteInventoryItem({ transaction_count: 0, batch_count: 1 }), false);

  const detailSample = {
    ...sampleItem,
    batches: [
      ...sampleBatches,
      {
        ...sampleBatches[0],
        id: "batch-empty",
        batch_number: "B-EMPTY",
        remaining_quantity: "0",
      },
    ],
  };

  const batchesHtmlActiveOnly = renderToStaticMarkup(
    React.createElement(drawerBatchesMod.default, {
      detail: detailSample,
      showEmptyBatches: false,
      onToggleShowEmpty: () => {},
      onAdjustBatch: () => {},
    })
  );
  assert.ok(batchesHtmlActiveOnly.includes("Show empty (1)"));
  assert.ok(batchesHtmlActiveOnly.includes("Record Adjustment / Write-Off"));
  assert.equal(batchesHtmlActiveOnly.includes("B-EMPTY"), false);

  const batchesHtmlEmptyOnly = renderToStaticMarkup(
    React.createElement(drawerBatchesMod.default, {
      detail: {
        ...sampleItem,
        batches: [
          {
            ...sampleBatches[0],
            id: "batch-empty",
            batch_number: "B-EMPTY",
            remaining_quantity: "0",
          },
        ],
      },
      showEmptyBatches: true,
      onToggleShowEmpty: () => {},
      onAdjustBatch: () => {},
    })
  );
  assert.ok(batchesHtmlEmptyOnly.includes("B-EMPTY"));
  assert.equal(
    batchesHtmlEmptyOnly.includes("Record Adjustment / Write-Off"),
    false,
    "Zero-remaining batches must not show Record Adjustment / Write-Off"
  );

  const txHtml = renderToStaticMarkup(
    React.createElement(drawerTxMod.default, {
      detail: detailSample,
      transactions: [
        {
          id: "tx-1",
          item_id: sampleItem.id,
          batch_id: "batch-soon",
          transaction_type: "STOCK_RECEIVED",
          quantity_delta: "10",
          balance_after_batch: "10",
          unit_price_paise: 2500,
          reason: "Initial stock",
          reference_number: "INV-1",
          performed_by_type: "doctor",
          performed_by_name: "Dr. Test",
          created_at: "2026-06-01T10:00:00Z",
          batch_number: "B-SOON",
        },
      ],
      txLoading: false,
      txTypeFilter: "ALL",
      page: 1,
      pageSize: 25,
      total: 40,
      onChangeTypeFilter: () => {},
      onPageChange: () => {},
    })
  );
  assert.ok(txHtml.includes("Stock Received"));
  assert.ok(txHtml.includes("Page 1 of 2 (40 entries)"));
  assert.ok(txHtml.includes("Next"));

  const closedDrawerHtml = renderToStaticMarkup(
    React.createElement(drawerMod.default, {
      isOpen: false,
      itemId: null,
      onClose: () => {},
      onAddStock: () => {},
      onAdjustBatch: () => {},
      onItemUpdated: () => {},
      onItemDeleted: () => {},
    })
  );
  assert.equal(closedDrawerHtml, "");

  const openDrawerHtml = renderToStaticMarkup(
    React.createElement(drawerMod.default, {
      isOpen: true,
      itemId: sampleItem.id,
      onClose: () => {},
      onAddStock: () => {},
      onAdjustBatch: () => {},
      onItemUpdated: () => {},
      onItemDeleted: () => {},
    })
  );
  assert.ok(openDrawerHtml.includes('role="dialog"'));
  assert.ok(openDrawerHtml.includes("Batches (0)"));
  assert.ok(openDrawerHtml.includes("Transactions (0)"));
  assert.ok(openDrawerHtml.includes("Overview &amp; Edit"));

  const overviewHtml = renderToStaticMarkup(
    React.createElement(drawerOverviewMod.default, {
      detail: detailSample,
      editState: {
        name: detailSample.name,
        category: detailSample.category,
        unit: detailSample.unit,
        brand: "",
        sku: "",
        minThreshold: "5",
        expiryControlled: true,
        genericName: "",
        strength: "",
        formulation: "",
        description: "",
      },
      onChangeEdit: () => {},
      savingEdit: false,
      togglingActive: false,
      deletable: false,
      confirmDelete: false,
      deleting: false,
      onSaveEdit: () => {},
      onToggleActive: () => {},
      onRequestDelete: () => {},
      onCancelDelete: () => {},
      onConfirmDelete: () => {},
    })
  );
  assert.ok(overviewHtml.includes("Deactivate Item"));
  assert.ok(overviewHtml.includes("Delete Item"));
});

await check("InventoryTab orchestrator renders full workspace, paginates >100 active items for AddStockModal, and adheres to logger & SSOT constraints", async () => {
  const html = renderToStaticMarkup(
    React.createElement(inventoryTabMod.default, {
      doctor: {
        id: "doc-1",
        full_name: "Dr. Test",
        onboarding_completed: true,
        auth_provider: "email",
        user_type: "doctor",
      },
    })
  );
  assert.ok(html.includes("Clinic Inventory"));
  assert.ok(html.includes("Add Item"));
  assert.ok(html.includes("Add Stock"));
  assert.ok(html.includes("Show Inactive"));
  assert.ok(html.includes("Total Inventory Items"));

  // Verify stockSelectorItems paginates beyond 100 active items (P5-LOW-2 & P4-MED-3)
  {
    const all105 = Array.from({ length: 105 }, (_, idx) => ({
      ...sampleItem,
      id: `active-${idx + 1}`,
      name: `Item ${idx + 1}`,
      is_active: true,
    }));
    const itemApiCalls = [];
    let capturedAddStockItems = [];
    const hooks = [];
    let hookIdx = 0;
    let pendingEffects = [];
    let stateChanged = false;
    const depsChanged = (prev, next) =>
      !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));
    const statefulReact = {
      ...React,
      useState(init) {
        const idx = hookIdx++;
        if (!(idx in hooks)) hooks[idx] = { value: typeof init === "function" ? init() : init };
        const setter = (next) => {
          const cur = hooks[idx].value;
          const resolved = typeof next === "function" ? next(cur) : next;
          if (!Object.is(cur, resolved)) {
            hooks[idx].value = resolved;
            stateChanged = true;
          }
        };
        return [hooks[idx].value, setter];
      },
      useCallback(fn, deps) {
        const idx = hookIdx++;
        if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) hooks[idx] = { value: fn, deps };
        return hooks[idx].value;
      },
      useMemo(factory, deps) {
        const idx = hookIdx++;
        if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) hooks[idx] = { value: factory(), deps };
        return hooks[idx].value;
      },
      useRef(init) {
        const idx = hookIdx++;
        if (!(idx in hooks)) hooks[idx] = { current: init };
        return hooks[idx];
      },
      useEffect(effect, deps) {
        const idx = hookIdx++;
        const prev = hooks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          pendingEffects.push({ idx, effect, deps, cleanup: prev?.cleanup });
        }
      },
    };
    const prevWindow = globalThis.window;
    globalThis.window = { setTimeout: () => 1, clearTimeout: () => {} };
    try {
      const paginatedTabMod = loadTsx("components/dashboard/inventory/InventoryTab.tsx", {
        react: statefulReact,
        "@/lib/api": {
          ...apiMock,
          getInventorySummary: async () => ({
            total_items: 105,
            inactive_items: 0,
            total_available_stock: 1050,
            total_expired_stock: 0,
            in_stock_count: 105,
            low_stock_count: 0,
            out_of_stock_count: 0,
            expiring_soon_count: 0,
          }),
          getInventoryItems: async (params = {}) => {
            itemApiCalls.push(params);
            const page = params.page || 1;
            const pageSize = params.page_size || 50;
            const start = (page - 1) * pageSize;
            return {
              items: all105.slice(start, start + pageSize),
              total: all105.length,
              page,
              page_size: pageSize,
            };
          },
        },
        "./AddStockModal": {
          __esModule: true,
          default: (props) => {
            capturedAddStockItems = props.items;
            return null;
          },
        },
      });
      let lastTree = null;
      const flushPass = async () => {
        for (let pass = 0; pass < 6; pass++) {
          hookIdx = 0;
          pendingEffects = [];
          stateChanged = false;
          lastTree = paginatedTabMod.default({
            doctor: { id: "doc-1", full_name: "Dr. Test", onboarding_completed: true, auth_provider: "email", user_type: "doctor" },
          });
          for (const item of pendingEffects) {
            if (typeof item.cleanup === "function") item.cleanup();
            const cleanup = item.effect();
            hooks[item.idx] = { deps: item.deps, cleanup };
          }
          for (let t = 0; t < 8; t++) await Promise.resolve();
          if (!stateChanged) break;
        }
      };
      await flushPass();
      await flushPass();
      renderToStaticMarkup(lastTree);
      assert.equal(capturedAddStockItems.length, 105, "AddStockModal must receive all 105 active items across pages");
      assert.equal(capturedAddStockItems[104].id, "active-105");
      assert.ok(itemApiCalls.some((c) => c.page === 2 && c.page_size === 100));
    } finally {
      globalThis.window = prevWindow;
    }
  }

  const inventoryFiles = [
    "components/dashboard/inventory/inventoryConstants.ts",
    "components/dashboard/inventory/InventorySummaryBar.tsx",
    "components/dashboard/inventory/InventoryItemsTable.tsx",
    "components/dashboard/inventory/AddItemModal.tsx",
    "components/dashboard/inventory/AddItemStepCatalogue.tsx",
    "components/dashboard/inventory/AddItemStepReview.tsx",
    "components/dashboard/inventory/AddStockModal.tsx",
    "components/dashboard/inventory/AddStockMoreDetails.tsx",
    "components/dashboard/inventory/InventoryItemDrawer.tsx",
    "components/dashboard/inventory/DrawerBatchesTab.tsx",
    "components/dashboard/inventory/DrawerTransactionsTab.tsx",
    "components/dashboard/inventory/DrawerOverviewTab.tsx",
    "components/dashboard/inventory/StockAdjustmentModal.tsx",
    "components/dashboard/inventory/InventoryTab.tsx",
  ];
  const paletteRe = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const brandRe = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;
  const ssotScript = fs.readFileSync(
    path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
    "utf8"
  );

  for (const rel of inventoryFiles) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(paletteRe.test(src), false, `${rel} contains disallowed palette class`);
    assert.equal(hexRe.test(src), false, `${rel} contains raw hex color`);
    assert.equal(brandRe.test(src), false, `${rel} contains hardcoded brand string`);
    assert.equal(/console\.(log|warn)/.test(src), false, `${rel} must use logger instead of console.log/warn`);
    assert.ok(ssotScript.includes(rel), `${rel} must be registered in scripts/test_subdomain_config_ssot.mjs`);
  }
});

console.log(`Phase 4 Scorecard: ${passed}/${total} checks passed`);
