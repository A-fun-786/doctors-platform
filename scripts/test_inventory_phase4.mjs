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
  dispatchInventoryStock: async () => ({ dispatch_group_id: "grp-1", items: [], transactions: [] }),
  reverseInventoryTransaction: async () => null,
  updateInventoryBatch: async () => null,
  getInventoryItemBatches: async () => ({ items: [], total: 0 }),
  getInventoryItemTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 50 }),
  getInventoryTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 50 }),
  listStaff: async () => [],
  hasInventoryAccess: (doctor) => {
    if (!doctor) return false;
    if (doctor.scope === "owner_portal") return false;
    return doctor.user_type !== "staff" || Boolean(doctor.can_manage_inventory);
  },
  isPharmacistRole: (role) => Boolean(role && role.trim().toLowerCase().includes("pharmacist")),
  isInventoryOwner: (doctor) => Boolean(doctor && doctor.scope !== "owner_portal" && doctor.user_type === "doctor"),
  canDispatchInventory: (doctor) => {
    if (!doctor || doctor.scope === "owner_portal") return false;
    if (doctor.user_type !== "staff") return doctor.user_type === "doctor";
    return Boolean(doctor.can_manage_inventory) && Boolean(doctor.role && doctor.role.trim().toLowerCase().includes("pharmacist"));
  },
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
    if (id === "@/hooks/useDismissable") return loadTsx("hooks/useDismissable.ts");
    if (id.startsWith("@/components/ui/")) {
      const uiFile = `components/ui/${id.slice("@/components/ui/".length)}.tsx`;
      return loadTsx(uiFile);
    }
    if (id === "@/components/landing/MobileCarousel") return loadTsx("components/landing/MobileCarousel.tsx");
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
const dispatchUtilsMod = loadTsx("components/dashboard/inventory/inventoryDispatchUtils.ts");
const dispatchItemsTableMod = loadTsx("components/dashboard/inventory/DispatchItemsTable.tsx");
const dispatchSelectionBarMod = loadTsx("components/dashboard/inventory/DispatchSelectionBar.tsx");
const dispatchConfirmModalMod = loadTsx("components/dashboard/inventory/DispatchConfirmModal.tsx");
const summaryBarMod = loadTsx("components/dashboard/inventory/InventorySummaryBar.tsx");
const addItemModalMod = loadTsx("components/dashboard/inventory/AddItemModal.tsx");
const addItemStepCatalogueMod = loadTsx("components/dashboard/inventory/AddItemStepCatalogue.tsx");
const addItemStepReviewMod = loadTsx("components/dashboard/inventory/AddItemStepReview.tsx");
const addStockModalMod = loadTsx("components/dashboard/inventory/AddStockModal.tsx");
const drawerMod = loadTsx("components/dashboard/inventory/InventoryItemDrawer.tsx");
const drawerBatchesMod = loadTsx("components/dashboard/inventory/DrawerBatchesTab.tsx");
const drawerTxMod = loadTsx("components/dashboard/inventory/DrawerTransactionsTab.tsx");
const drawerOverviewMod = loadTsx("components/dashboard/inventory/DrawerOverviewTab.tsx");
const stockIntakeTabMod = loadTsx("components/dashboard/inventory/StockIntakeTab.tsx");
const editBatchModalMod = loadTsx("components/dashboard/inventory/EditBatchModal.tsx");
const reverseDeductionModalMod = loadTsx("components/dashboard/inventory/ReverseDeductionModal.tsx");
const inventoryHistoryTabMod = loadTsx("components/dashboard/inventory/InventoryHistoryTab.tsx");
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
  assert.ok(html.includes("Inventory Summary"));
  assert.ok(html.includes("Total Items"));
  assert.ok(html.includes("Low Stock"));
  assert.ok(html.includes("Out of Stock"));
  assert.ok(html.includes("Expired Stock"));
  assert.ok(html.includes("inv-summary-carousel"));
  assert.ok(html.includes("inv-summary-grid"));
  assert.ok(html.includes('aria-pressed="true"'));
  assert.ok(html.includes("Near/Exp"));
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
      isOwner: true,
      showEmptyBatches: false,
      onToggleShowEmpty: () => {},
      onAdjustBatch: () => {},
      onEditBatch: () => {},
    })
  );
  assert.ok(batchesHtmlActiveOnly.includes("Show empty (1)"));
  assert.ok(batchesHtmlActiveOnly.includes("Adjust Qty"));
  assert.ok(batchesHtmlActiveOnly.includes("Edit Details"));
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
      isOwner: true,
      showEmptyBatches: true,
      onToggleShowEmpty: () => {},
      onAdjustBatch: () => {},
      onEditBatch: () => {},
    })
  );
  assert.ok(batchesHtmlEmptyOnly.includes("B-EMPTY"));
  assert.equal(
    batchesHtmlEmptyOnly.includes("Adjust Qty"),
    false,
    "Zero-remaining batches must not show Adjust Qty"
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
      isOwner: true,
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
      isOwner: true,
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

await check("InventoryTab orchestrator renders 3-tab workspace, paginates >100 active items, and adheres to logger & SSOT constraints", async () => {
  const html = renderToStaticMarkup(
    React.createElement(inventoryTabMod.default, {
      doctor: {
        id: "doc-1",
        full_name: "Dr. Test",
        onboarding_completed: true,
        auth_provider: "email",
        user_type: "doctor",
        scope: "tenant",
      },
    })
  );
  assert.ok(html.includes("Clinic Inventory"));
  assert.ok(html.includes("Dispatch"));
  assert.ok(html.includes("Stock Intake"));
  assert.ok(html.includes("History"));
  assert.ok(!html.includes("Add Item"));
  assert.ok(!html.includes("Add Stock"));
  assert.ok(html.includes("Show Inactive"));
  assert.ok(html.includes("Total Items"));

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
    const prevSetInterval = globalThis.setInterval;
    const prevClearInterval = globalThis.clearInterval;
    const activeIntervals = new Set();
    let intervalsRegistered = 0;
    let nextIntervalId = 1;
    globalThis.window = { setTimeout: () => 1, clearTimeout: () => {} };
    globalThis.setInterval = () => {
      const id = nextIntervalId++;
      intervalsRegistered += 1;
      activeIntervals.add(id);
      return id;
    };
    globalThis.clearInterval = (id) => {
      activeIntervals.delete(id);
    };
    try {
      const paginatedTabMod = loadTsx("components/dashboard/inventory/InventoryTab.tsx", {
        react: statefulReact,
        "@/lib/api": {
          ...apiMock,
          isInventoryOwner: (d) => Boolean(d && d.scope !== "owner_portal" && d.user_type === "doctor"),
          canDispatchInventory: (d) => Boolean(d && d.scope !== "owner_portal" && d.user_type === "doctor"),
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
            doctor: { id: "doc-1", full_name: "Dr. Test", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" },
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
      for (const h of hooks) {
        if (h && typeof h.cleanup === "function") {
          h.cleanup();
          h.cleanup = undefined;
        }
      }
      globalThis.window = prevWindow;
      globalThis.setInterval = prevSetInterval;
      globalThis.clearInterval = prevClearInterval;
    }
    assert.ok(intervalsRegistered > 0, "Expected InventoryTab to register polling interval");
    assert.equal(activeIntervals.size, 0, "Effect cleanup on teardown must clear all polling intervals");
  }

  const inventoryFiles = [
    "components/dashboard/inventory/inventoryConstants.ts",
    "components/dashboard/inventory/inventoryDispatchUtils.ts",
    "components/dashboard/inventory/DispatchItemsTable.tsx",
    "components/dashboard/inventory/DispatchSelectionBar.tsx",
    "components/dashboard/inventory/DispatchConfirmModal.tsx",
    "components/dashboard/inventory/StockIntakeTab.tsx",
    "components/dashboard/inventory/EditBatchModal.tsx",
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    "components/dashboard/inventory/ReverseDeductionModal.tsx",
    "components/dashboard/inventory/InventorySummaryBar.tsx",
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

function loadApiModuleForMockTests() {
  const apiSource = fs.readFileSync(path.join(root, "lib/api.ts"), "utf8");
  const mod = { exports: {} };
  const fakeBrand = {
    BRAND_CONFIG: {
      storage: { authTokenKey: "test_auth_token", legacyAuthTokenKey: "doctor_token" },
      assets: { emblem: "/emblem.png", logo: "/logo.png" },
    },
  };
  const sandboxRequire = (id) => {
    if (id === "./logger") return { logger: fakeLogger };
    if (id === "@/config/brand.config") return fakeBrand;
    throw new Error(`Unexpected import in lib/api.ts sandbox: ${id}`);
  };
  const prevApiUrl = process.env.NEXT_PUBLIC_API_URL;
  process.env.NEXT_PUBLIC_API_URL = "";
  try {
    const fn = new Function("exports", "require", "module", transpileCjs(apiSource));
    fn(mod.exports, sandboxRequire, mod);
    return mod.exports;
  } finally {
    if (prevApiUrl === undefined) {
      delete process.env.NEXT_PUBLIC_API_URL;
    } else {
      process.env.NEXT_PUBLIC_API_URL = prevApiUrl;
    }
  }
}

await check("TC-5.1: inventoryConstants & inventoryDispatchUtils configs, line budgets, and SSOT compliance", () => {
  const labels = constantsMod.INVENTORY_TRANSACTION_LABELS;
  assert.deepEqual(labels.STOCK_DISPATCHED, {
    label: "Dispatched",
    badgeClassName: "bg-rose-50 text-rose-700 border-rose-200",
  });
  for (const priorKey of [
    "OPENING_STOCK",
    "STOCK_RECEIVED",
    "STOCK_ADJUSTMENT",
    "DAMAGED_STOCK",
    "EXPIRED_STOCK",
    "STOCK_RETURN",
  ]) {
    assert.ok(labels[priorKey]?.label, `Missing prior transaction label ${priorKey}`);
  }

  assert.deepEqual(
    dispatchUtilsMod.INVENTORY_WORKSPACE_TABS.map((t) => ({ id: t.id, ownerOnly: t.ownerOnly })),
    [
      { id: "dispatch", ownerOnly: false },
      { id: "intake", ownerOnly: true },
      { id: "history", ownerOnly: false },
    ]
  );
  assert.deepEqual([...dispatchUtilsMod.DISPATCH_QUICK_QUANTITIES], [1, 2, 5, 10]);
  assert.deepEqual(
    dispatchUtilsMod.HISTORY_DIRECTION_FILTERS.map((f) => f.value),
    ["all", "dispatched", "added", "returns", "adjustments"]
  );
  for (const status of ["ACTIVE", "PARTIALLY_REVERSED", "REVERSED"]) {
    assert.ok(dispatchUtilsMod.REVERSAL_STATUS_META[status]?.label);
    assert.ok(dispatchUtilsMod.REVERSAL_STATUS_META[status]?.badgeClassName);
  }

  const constantsLines = fs
    .readFileSync(path.join(root, "components/dashboard/inventory/inventoryConstants.ts"), "utf8")
    .split("\n").length;
  const dispatchUtilsLines = fs
    .readFileSync(path.join(root, "components/dashboard/inventory/inventoryDispatchUtils.ts"), "utf8")
    .split("\n").length;
  assert.ok(constantsLines < 430, `inventoryConstants.ts too long (${constantsLines} lines)`);
  assert.ok(dispatchUtilsLines < 450, `inventoryDispatchUtils.ts too long (${dispatchUtilsLines} lines)`);
});

await check("TC-5.2: computeFefoBatchSplits handles FEFO ordering, exclusions, milli-unit precision, and shortage", () => {
  const mkBatch = (id, overrides) => ({
    id,
    item_id: "item-1",
    batch_number: id.toUpperCase(),
    expiry_date: null,
    purchase_price_paise: 1000,
    supplier: null,
    invoice_number: null,
    initial_quantity: "10",
    remaining_quantity: "1",
    received_at: "2026-05-01T00:00:00Z",
    is_expired: false,
    is_expiring_soon: false,
    created_at: "2026-05-01T00:00:00Z",
    updated_at: "2026-05-01T00:00:00Z",
    ...overrides,
  });

  const batches = [
    mkBatch("expired", { is_expired: true, expiry_date: "2026-01-01", remaining_quantity: "5" }),
    mkBatch("empty", { expiry_date: "2027-01-05", remaining_quantity: "0" }),
    mkBatch("batch-d", { expiry_date: null, remaining_quantity: "2" }),
    mkBatch("batch-c", { expiry_date: "2027-02-01", received_at: "2026-05-05T00:00:00Z", remaining_quantity: "1.2" }),
    mkBatch("batch-b", { expiry_date: "2027-02-01", received_at: "2026-05-02T00:00:00Z", remaining_quantity: "0.5" }),
    mkBatch("batch-a", { expiry_date: "2027-01-10", remaining_quantity: "0.75" }),
  ];

  // (a) Single batch
  const single = dispatchUtilsMod.computeFefoBatchSplits(batches, 0.5);
  assert.equal(single.splits.length, 1);
  assert.equal(single.splits[0].batchId, "batch-a");
  assert.equal(single.splits[0].takeQuantity, 0.5);
  assert.equal(single.totalAllocated, 0.5);
  assert.equal(single.shortage, 0);
  assert.equal(single.hasShortage, false);

  // (b) Multi-batch fractional split without IEEE-754 float drift
  const multi = dispatchUtilsMod.computeFefoBatchSplits(batches, 1.35);
  assert.deepEqual(
    multi.splits.map((s) => ({ id: s.batchId, take: s.takeQuantity })),
    [
      { id: "batch-a", take: 0.75 },
      { id: "batch-b", take: 0.5 },
      { id: "batch-c", take: 0.1 },
    ]
  );
  assert.equal(multi.totalAllocated, 1.35);
  assert.equal(multi.shortage, 0);
  assert.equal(multi.hasShortage, false);

  // (c) Shortage exceeding usable total 4.45
  const short = dispatchUtilsMod.computeFefoBatchSplits(batches, 5);
  assert.deepEqual(
    short.splits.map((s) => ({ id: s.batchId, take: s.takeQuantity })),
    [
      { id: "batch-a", take: 0.75 },
      { id: "batch-b", take: 0.5 },
      { id: "batch-c", take: 1.2 },
      { id: "batch-d", take: 2 },
    ]
  );
  assert.equal(short.totalAvailable, 4.45);
  assert.equal(short.totalAllocated, 4.45);
  assert.equal(short.shortage, 0.55);
  assert.equal(short.hasShortage, true);
});

await check("TC-5.3: computeFefoBatchSplits handles boundary and invalid quantities", () => {
  const batches = [
    {
      id: "batch-a",
      item_id: "item-1",
      batch_number: "A",
      expiry_date: "2027-01-10",
      purchase_price_paise: 1000,
      initial_quantity: "5",
      remaining_quantity: "0.75",
      received_at: "2026-05-01T00:00:00Z",
      is_expired: false,
      is_expiring_soon: false,
      created_at: "2026-05-01T00:00:00Z",
      updated_at: "2026-05-01T00:00:00Z",
    },
    {
      id: "batch-b",
      item_id: "item-1",
      batch_number: "B",
      expiry_date: null,
      purchase_price_paise: 1000,
      initial_quantity: "5",
      remaining_quantity: "3.7",
      received_at: "2026-05-02T00:00:00Z",
      is_expired: false,
      is_expiring_soon: false,
      created_at: "2026-05-02T00:00:00Z",
      updated_at: "2026-05-02T00:00:00Z",
    },
  ];

  for (const invalidQty of [0, -2, Number.NaN]) {
    const res = dispatchUtilsMod.computeFefoBatchSplits(batches, invalidQty);
    assert.deepEqual(res.splits, []);
    assert.equal(res.totalAllocated, 0);
    assert.equal(res.shortage, 0);
    assert.equal(res.hasShortage, false);
  }

  const minUnit = dispatchUtilsMod.computeFefoBatchSplits(batches, 0.001);
  assert.equal(minUnit.splits.length, 1);
  assert.equal(minUnit.splits[0].takeQuantity, 0.001);
  assert.equal(minUnit.splits[0].remainingAfter, 0.749);
  assert.equal(minUnit.shortage, 0);

  const exact = dispatchUtilsMod.computeFefoBatchSplits(batches, "4.45");
  assert.equal(exact.totalAllocated, 4.45);
  assert.equal(exact.shortage, 0);
  assert.equal(exact.hasShortage, false);

  const emptyRes = dispatchUtilsMod.computeFefoBatchSplits(
    [{ ...batches[0], is_expired: true }],
    1
  );
  assert.deepEqual(emptyRes.splits, []);
  assert.equal(emptyRes.totalAvailable, 0);
  assert.equal(emptyRes.totalAllocated, 0);
  assert.equal(emptyRes.shortage, 1);
  assert.equal(emptyRes.hasShortage, true);
});

await check("TC-5.4: groupTransactionsByDispatch groups dispatch batches, summarizes reversals, and keeps legacy null rows standalone", () => {
  const mkTx = (id, overrides) => ({
    id,
    item_id: "item-1",
    item_name: "Paracetamol",
    item_unit: "Strip",
    batch_id: "batch-1",
    batch_number: "B-1",
    expiry_date: "2027-01-10",
    transaction_type: "STOCK_DISPATCHED",
    quantity_delta: "-1",
    balance_after_batch: "0",
    unit_price_paise: 1000,
    reason: null,
    reference_number: null,
    dispatch_group_id: null,
    parent_transaction_id: null,
    performed_by_type: "staff",
    performed_by_id: "staff-1",
    performed_by_name: "Asha",
    performed_by_role: "Pharmacist",
    reversed_quantity: "0",
    net_quantity_delta: "-1",
    reversal_status: "ACTIVE",
    child_reversal_ids: [],
    created_at: "2026-05-10T10:00:00Z",
    ...overrides,
  });

  const txs = [
    mkTx("tx-g1-a", {
      dispatch_group_id: "g1",
      quantity_delta: "-10",
      reversed_quantity: "4",
      net_quantity_delta: "-6",
      reversal_status: "PARTIALLY_REVERSED",
      reference_number: "RX-101",
      reason: "OPD Dispense",
      created_at: "2026-05-10T12:00:00Z",
    }),
    mkTx("tx-g1-b", {
      dispatch_group_id: "g1",
      quantity_delta: "-5",
      reversed_quantity: "5",
      net_quantity_delta: "0",
      reversal_status: "REVERSED",
      reference_number: "RX-101",
      reason: "OPD Dispense",
      created_at: "2026-05-10T12:00:00Z",
    }),
    mkTx("tx-legacy-rec", {
      transaction_type: "STOCK_RECEIVED",
      quantity_delta: "20",
      dispatch_group_id: null,
      reversal_status: null,
      net_quantity_delta: null,
      created_at: "2026-05-10T11:00:00Z",
    }),
    mkTx("tx-legacy-adj", {
      transaction_type: "STOCK_ADJUSTMENT",
      quantity_delta: "-2",
      dispatch_group_id: null,
      reversal_status: null,
      net_quantity_delta: null,
      created_at: "2026-05-10T10:30:00Z",
    }),
    mkTx("tx-legacy-ret", {
      transaction_type: "STOCK_RETURN",
      quantity_delta: "4",
      dispatch_group_id: null,
      parent_transaction_id: "tx-g1-a",
      reversal_status: null,
      net_quantity_delta: null,
      created_at: "2026-05-10T10:15:00Z",
    }),
    mkTx("tx-g2-a", {
      dispatch_group_id: "g2",
      quantity_delta: "-3",
      reversed_quantity: "0",
      net_quantity_delta: "-3",
      reversal_status: "ACTIVE",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-05-10T09:00:00Z",
    }),
  ];

  const grouped = dispatchUtilsMod.groupTransactionsByDispatch(txs);
  assert.equal(grouped.length, 5);
  assert.deepEqual(
    grouped.map((e) => e.kind),
    ["group", "standalone", "standalone", "standalone", "group"]
  );

  const g1 = grouped[0];
  assert.equal(g1.dispatchGroupId, "g1");
  assert.equal(g1.transactions.length, 2);
  assert.equal(g1.totalDispatched, 15);
  assert.equal(g1.totalReversed, 9);
  assert.equal(g1.netDispatched, 6);
  assert.equal(g1.reversalStatus, "PARTIALLY_REVERSED");
  assert.equal(g1.referenceNumber, "RX-101");
  assert.equal(g1.reason, "OPD Dispense");
  assert.equal(g1.performedByName, "Asha");

  assert.equal(grouped[1].transaction.id, "tx-legacy-rec");
  assert.equal(grouped[2].transaction.id, "tx-legacy-adj");
  assert.equal(grouped[3].transaction.id, "tx-legacy-ret");

  const g2 = grouped[4];
  assert.equal(g2.dispatchGroupId, "g2");
  assert.equal(g2.totalDispatched, 3);
  assert.equal(g2.totalReversed, 0);
  assert.equal(g2.netDispatched, 3);
  assert.equal(g2.reversalStatus, "ACTIVE");
  assert.equal(g2.performedByRole, "Clinic Admin");

  // P8-MED-1: STOCK_RETURN rows inheriting dispatch_group_id without parent STOCK_DISPATCHED rows render standalone
  const orphanReturns = dispatchUtilsMod.groupTransactionsByDispatch([
    mkTx("ret-only-1", {
      transaction_type: "STOCK_RETURN",
      quantity_delta: "4",
      dispatch_group_id: "g-returns",
      parent_transaction_id: "tx-g1-a",
      reversal_status: null,
      net_quantity_delta: null,
    }),
    mkTx("ret-only-2", {
      transaction_type: "STOCK_RETURN",
      quantity_delta: "2",
      dispatch_group_id: "g-returns",
      parent_transaction_id: "tx-g1-b",
      reversal_status: null,
      net_quantity_delta: null,
    }),
  ]);
  assert.deepEqual(
    orphanReturns.map((e) => [e.kind, e.transaction.id]),
    [
      ["standalone", "ret-only-1"],
      ["standalone", "ret-only-2"],
    ]
  );
});

await check("TC-5.5: lib/api.ts mutation methods serialize endpoints, headers, Idempotency-Key, and received_date", async () => {
  const api = loadApiModuleForMockTests();
  const prevFetch = globalThis.fetch;
  const calls = [];

  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(
      JSON.stringify({ ok: true, url }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    const dispatchPayload = { items: [{ item_id: "item-1", quantity: "2.5" }], reference_number: "RX-9" };
    await api.dispatchInventoryStock(dispatchPayload, "idem-disp-1");
    await api.dispatchInventoryStock(dispatchPayload);
    await api.reverseInventoryTransaction("tx/1", { return_quantity: "2.5", reason: "Damaged" }, "idem-rev-1");
    await api.updateInventoryBatch("batch/1", { batch_number: "B-2", purchase_price_paise: 1500 });
    await api.receiveInventoryStock(
      { item_id: "item-1", quantity: "10", received_date: "2026-05-08" },
      "idem-rec-1"
    );
    await api.receiveInventoryStock({ item_id: "item-1", quantity: "5" });

    assert.equal(calls.length, 6);

    assert.equal(calls[0].url, "/api/v1/inventory/dispatch");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.credentials, "include");
    assert.equal(calls[0].init.headers["Content-Type"], "application/json");
    assert.equal(calls[0].init.headers["Idempotency-Key"], "idem-disp-1");
    assert.deepEqual(JSON.parse(calls[0].init.body), dispatchPayload);

    assert.equal(calls[1].url, "/api/v1/inventory/dispatch");
    assert.equal(calls[1].init.headers["Idempotency-Key"], undefined);

    assert.equal(calls[2].url, "/api/v1/inventory/transactions/tx%2F1/reverse");
    assert.equal(calls[2].init.method, "POST");
    assert.equal(calls[2].init.credentials, "include");
    assert.equal(calls[2].init.headers["Idempotency-Key"], "idem-rev-1");
    assert.deepEqual(JSON.parse(calls[2].init.body), { return_quantity: "2.5", reason: "Damaged" });

    assert.equal(calls[3].url, "/api/v1/inventory/batches/batch%2F1");
    assert.equal(calls[3].init.method, "PATCH");
    assert.equal(calls[3].init.credentials, "include");
    assert.equal(calls[3].init.headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(calls[3].init.body), { batch_number: "B-2", purchase_price_paise: 1500 });

    assert.equal(calls[4].url, "/api/v1/inventory/stock/receive");
    assert.equal(calls[4].init.headers["Idempotency-Key"], "idem-rec-1");
    assert.equal(JSON.parse(calls[4].init.body).received_date, "2026-05-08");

    assert.equal(calls[5].url, "/api/v1/inventory/stock/receive");
    assert.equal(calls[5].init.headers["Idempotency-Key"], undefined);
    assert.equal("received_date" in JSON.parse(calls[5].init.body), false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

await check("TC-5.6: lib/api.ts filtered transaction history URL and query serialization", async () => {
  const api = loadApiModuleForMockTests();
  const prevFetch = globalThis.fetch;
  const requestedUrls = [];

  globalThis.fetch = async (url) => {
    requestedUrls.push(url);
    return new Response(
      JSON.stringify({ items: [], total: 0, page: 1, page_size: 25 }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };

  try {
    await api.getInventoryTransactions();
    await api.getInventoryItemTransactions("item/1");
    await api.getInventoryTransactions({
      item_id: "item-1",
      transaction_type: "STOCK_DISPATCHED",
      direction: "dispatched",
      search: "50% B_1",
      date_from: "2026-05-01",
      date_to: "2026-05-10",
      performed_by_id: "actor-1",
      dispatch_group_id: "grp-1",
      page: 2,
      page_size: 25,
    });
    await api.getInventoryItemTransactions("item/1", {
      direction: "returns",
      search: "",
      date_from: undefined,
      page: 1,
    });

    assert.equal(requestedUrls[0], "/api/v1/inventory/transactions");
    assert.equal(requestedUrls[1], "/api/v1/inventory/items/item%2F1/transactions");

    const parsedFull = new URL(requestedUrls[2], "http://localhost");
    assert.equal(parsedFull.pathname, "/api/v1/inventory/transactions");
    assert.equal(parsedFull.searchParams.get("item_id"), "item-1");
    assert.equal(parsedFull.searchParams.get("transaction_type"), "STOCK_DISPATCHED");
    assert.equal(parsedFull.searchParams.get("direction"), "dispatched");
    assert.equal(parsedFull.searchParams.get("search"), "50% B_1");
    assert.equal(parsedFull.searchParams.get("date_from"), "2026-05-01");
    assert.equal(parsedFull.searchParams.get("date_to"), "2026-05-10");
    assert.equal(parsedFull.searchParams.get("performed_by_id"), "actor-1");
    assert.equal(parsedFull.searchParams.get("dispatch_group_id"), "grp-1");
    assert.equal(parsedFull.searchParams.get("page"), "2");
    assert.equal(parsedFull.searchParams.get("page_size"), "25");

    const parsedItem = new URL(requestedUrls[3], "http://localhost");
    assert.equal(parsedItem.pathname, "/api/v1/inventory/items/item%2F1/transactions");
    assert.equal(parsedItem.searchParams.get("direction"), "returns");
    assert.equal(parsedItem.searchParams.has("search"), false);
    assert.equal(parsedItem.searchParams.has("date_from"), false);
    assert.equal(parsedItem.searchParams.get("page"), "1");
  } finally {
    globalThis.fetch = prevFetch;
  }
});

await check("TC-5.7: lib/api.ts handles 401 refresh retry, zero 503 retries on mutations, and 409/422/403 errors", async () => {
  const api = loadApiModuleForMockTests();
  const prevFetch = globalThis.fetch;

  try {
    // (a) 401 -> refresh -> single retry succeeds
    let callLog = [];
    globalThis.fetch = async (url) => {
      callLog.push(url);
      if (url === "/api/v1/inventory/dispatch" && callLog.filter((u) => u === "/api/v1/inventory/dispatch").length === 1) {
        return new Response(JSON.stringify({ detail: "Expired" }), { status: 401 });
      }
      if (url === "/api/v1/auth/refresh") {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(
        JSON.stringify({ dispatch_group_id: "grp-99", items: [], transactions: [] }),
        { status: 201 }
      );
    };
    const refreshedResp = await api.dispatchInventoryStock({ items: [{ item_id: "i1", quantity: "1" }] }, "k1");
    assert.equal(refreshedResp.dispatch_group_id, "grp-99");
    assert.deepEqual(callLog, [
      "/api/v1/inventory/dispatch",
      "/api/v1/auth/refresh",
      "/api/v1/inventory/dispatch",
    ]);

    // (b) Zero automatic 503 retries on POST / PATCH mutations
    for (const invoke of [
      () => api.dispatchInventoryStock({ items: [{ item_id: "i1", quantity: "1" }] }, "k2"),
      () => api.reverseInventoryTransaction("tx-1", { reason: "Err" }, "k3"),
      () => api.updateInventoryBatch("b-1", { batch_number: "B2" }),
    ]) {
      let count = 0;
      globalThis.fetch = async () => {
        count++;
        return new Response(JSON.stringify({ detail: "Unavailable" }), { status: 503 });
      };
      await assert.rejects(invoke, (err) => err.status === 503);
      assert.equal(count, 1, "POST/PATCH mutations must never auto-retry on 503");
    }

    // (c) 409 / 422 / 403 exact status & detail propagation
    for (const [statusCode, detail] of [
      [409, "Insufficient usable stock"],
      [422, "Validation failed"],
      [403, "Owner only"],
    ]) {
      globalThis.fetch = async () =>
        new Response(JSON.stringify({ detail }), {
          status: statusCode,
          headers: { "Content-Type": "application/json" },
        });
      await assert.rejects(
        () => api.dispatchInventoryStock({ items: [{ item_id: "i1", quantity: "1" }] }),
        (err) => err.status === statusCode && err.message === detail
      );
    }
  } finally {
    globalThis.fetch = prevFetch;
  }
});

// =========================================================================
// Phase 6: Tab 1 (Dispatch) 2-Step Deduction Workspace UI
// =========================================================================

function collectTreeNodes(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) collectTreeNodes(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children) collectTreeNodes(node.props.children, predicate, out);
  return out;
}

function extractTreeText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractTreeText).join("");
  if (typeof node === "object" && node.props?.children !== undefined) {
    return extractTreeText(node.props.children);
  }
  return "";
}

async function flushMicrotasks(ticks = 10) {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

function createStatefulModalHarness(apiOverrides = {}, extraMocks = {}) {
  const hooks = [];
  let hookIdx = 0;
  let pendingEffects = [];
  let stateChanged = false;
  const timers = [];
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
  const modalMod = loadTsx("components/dashboard/inventory/DispatchConfirmModal.tsx", {
    react: statefulReact,
    "@/lib/api": { ...apiMock, ...apiOverrides },
    ...extraMocks,
  });

  const renderTree = (props) => {
    let tree;
    for (let pass = 0; pass < 6; pass++) {
      hookIdx = 0;
      pendingEffects = [];
      stateChanged = false;
      tree = modalMod.default(props);
      for (const item of pendingEffects) {
        if (typeof item.cleanup === "function") item.cleanup();
        const cleanup = item.effect();
        hooks[item.idx] = { deps: item.deps, cleanup };
      }
      if (!stateChanged) break;
    }
    return tree;
  };

  return { modalMod, renderTree, timers };
}

await check("TC-6.1: Phase 6 components obey line budgets, SSOT registration, and palette/brand hygiene", () => {
  const specs = [
    { rel: "components/dashboard/inventory/DispatchItemsTable.tsx", maxLines: 450 },
    { rel: "components/dashboard/inventory/DispatchSelectionBar.tsx", maxLines: 150 },
    { rel: "components/dashboard/inventory/DispatchConfirmModal.tsx", maxLines: 450 },
  ];
  const ssotSrc = fs.readFileSync(
    path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
    "utf8"
  );
  const brandSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_BRAND_SCOPED_FILES"),
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES")
  );
  const paletteSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES"),
    ssotSrc.indexOf("const HARDCODED_PALETTE_RE")
  );

  for (const { rel, maxLines } of specs) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const lineCount = src.split("\n").length;
    assert.ok(lineCount < maxLines, `${rel} has ${lineCount} lines (expected < ${maxLines})`);
    assert.ok(brandSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_BRAND_SCOPED_FILES`);
    assert.ok(paletteSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_PALETTE_STRICT_FILES`);
    assert.equal(src.match(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/), null, `${rel} uses disallowed palette`);
    assert.equal(src.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/), null, `${rel} uses raw hex`);
    assert.equal(src.match(/(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i), null, `${rel} hardcodes brand`);
    assert.equal(/\bconsole\.(log|warn)\s*\(/.test(src), false, `${rel} calls console.log/warn`);
  }
});

await check("TC-6.2: DispatchItemsTable renders table-fixed geometry, mobile cards, and loading/empty/filtered states", () => {
  const longItem = {
    ...sampleItem,
    id: "item-long",
    name: "Amoxicillin + Clavulanic Acid 625mg Film-Coated Tablet Pack of 10 Strips Extended Label",
    usable_quantity: "25.5",
    unit: "Strip",
    expiring_soon_quantity: "5",
    expired_quantity: "0",
    nearest_expiry_date: "2027-01-15",
    stock_status: "IN_STOCK",
    is_expiry_controlled: true,
    brand: "Augmentin",
    strength: "625mg",
    sku: "AUG-625",
  };

  const html = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [longItem],
      loading: false,
      hasActiveFilters: false,
      showInactive: false,
      canDispatch: true,
      selectedItemIds: [],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(html.includes("overflow-x-hidden"));
  assert.ok(html.includes("table-fixed w-full"));
  assert.ok(html.includes("inv-mobile-cards"));
  assert.ok(html.includes("inv-desktop-table-wrap"));
  assert.ok(html.includes("min-w-0 line-clamp-2"));
  assert.ok(html.includes("line-clamp-2"));
  assert.ok(html.includes("Expiry controlled"));
  assert.ok(html.includes("truncate"));
  assert.ok(html.includes("AUG-625"));
  assert.ok(html.includes("tabular-nums"));
  assert.ok(html.includes("25.5 Strip"));
  assert.ok(html.includes("15 Jan 2027"));
  assert.ok(html.includes("In Stock"));
  assert.ok(html.includes("md:hidden"));

  const loadingHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [],
      loading: true,
      hasActiveFilters: false,
      showInactive: false,
      canDispatch: true,
      selectedItemIds: [],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(loadingHtml.includes("animate-pulse"));
  assert.equal(loadingHtml.includes("<table"), false);

  const filteredEmptyHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [],
      loading: false,
      hasActiveFilters: true,
      showInactive: false,
      canDispatch: true,
      selectedItemIds: [],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(filteredEmptyHtml.includes("No matching inventory items"));
  assert.ok(filteredEmptyHtml.includes("Clear Filters"));

  const unfilteredEmptyHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [],
      loading: false,
      hasActiveFilters: false,
      showInactive: false,
      canDispatch: true,
      selectedItemIds: [],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(unfilteredEmptyHtml.includes("No clinic inventory items yet"));
  assert.equal(unfilteredEmptyHtml.includes("Clear Filters"), false);
});

await check("TC-6.3: DispatchItemsTable enforces zero-stock, inactive-item, and canDispatch=false isolation", () => {
  const activeStocked = { ...sampleItem, id: "item-active", name: "Active Stocked Med", usable_quantity: "10", is_active: true };
  const zeroStock = { ...sampleItem, id: "item-zero", name: "Zero Stock Med", usable_quantity: "0", stock_status: "OUT_OF_STOCK", is_active: true };
  const inactiveItem = { ...sampleItem, id: "item-inactive", name: "Inactive Med", usable_quantity: "5", is_active: false };

  const activeOnlyHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [activeStocked],
      hasActiveFilters: false,
      showInactive: false,
      canDispatch: true,
      selectedItemIds: ["item-active"],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(activeOnlyHtml.includes('aria-pressed="true"'));
  assert.ok(activeOnlyHtml.includes("Decrease Active Stocked Med quantity"));
  assert.ok(activeOnlyHtml.includes("Increase Active Stocked Med quantity"));

  const zeroInactiveHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [zeroStock, inactiveItem],
      hasActiveFilters: false,
      showInactive: true,
      canDispatch: true,
      selectedItemIds: [],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.ok(zeroInactiveHtml.includes('disabled=""'));
  assert.ok(zeroInactiveHtml.includes("Unavailable"));
  assert.ok(zeroInactiveHtml.includes("Zero Stock Med"));
  assert.ok(zeroInactiveHtml.includes("Inactive Med"));

  const readOnlyHtml = renderToStaticMarkup(
    React.createElement(dispatchItemsTableMod.default, {
      items: [activeStocked, zeroStock, inactiveItem],
      hasActiveFilters: false,
      showInactive: true,
      canDispatch: false,
      selectedItemIds: ["item-active"],
      onToggleSelect: () => {},
      onQuickDeduct: () => {},
      onViewItem: () => {},
      onClearFilters: () => {},
    })
  );
  assert.equal(readOnlyHtml.includes("Decrease Active Stocked Med quantity"), false);
  assert.equal(readOnlyHtml.includes("Increase Active Stocked Med quantity"), false);
  assert.equal(/>Select</.test(readOnlyHtml), false);
  assert.ok(readOnlyHtml.includes("Active Stocked Med"));
  assert.ok(readOnlyHtml.includes("View"));
});

await check("TC-6.4: DispatchSelectionBar gates visibility, formats selection counts, and triggers callbacks", () => {
  const emptyHtml = renderToStaticMarkup(
    React.createElement(dispatchSelectionBarMod.default, {
      canDispatch: true,
      selectedItems: [],
      onClear: () => {},
      onProceed: () => {},
    })
  );
  assert.equal(emptyHtml, "");

  const nonDispatcherHtml = renderToStaticMarkup(
    React.createElement(dispatchSelectionBarMod.default, {
      canDispatch: false,
      selectedItems: [sampleItem],
      onClear: () => {},
      onProceed: () => {},
    })
  );
  assert.equal(nonDispatcherHtml, "");

  const oneHtml = renderToStaticMarkup(
    React.createElement(dispatchSelectionBarMod.default, {
      canDispatch: true,
      selectedItems: [sampleItem],
      onClear: () => {},
      onProceed: () => {},
    })
  );
  assert.ok(oneHtml.includes("1 item · 1 unit"));

  let cleared = 0;
  let proceeded = 0;
  const threeItems = [
    sampleItem,
    { ...sampleItem, id: "item-2", name: "Gloves" },
    { ...sampleItem, id: "item-3", name: "Syringe" },
  ];
  const threeTree = dispatchSelectionBarMod.default({
    canDispatch: true,
    selectedItems: threeItems,
    onClear: () => { cleared++; },
    onProceed: () => { proceeded++; },
  });
  const threeHtml = renderToStaticMarkup(threeTree);
  assert.ok(threeHtml.includes("3 items · 3 units"));
  assert.ok(threeHtml.includes("bg-brand-700"));

  const buttons = collectTreeNodes(threeTree, (n) => n.type === "button");
  const clearBtn = buttons.find((b) => extractTreeText(b).includes("Clear"));
  const proceedBtn = buttons.find((b) => extractTreeText(b).includes("Confirm"));
  assert.ok(clearBtn && proceedBtn);
  clearBtn.props.onClick();
  proceedBtn.props.onClick();
  assert.equal(cleared, 1);
  assert.equal(proceeded, 1);
});

await check("TC-6.5: Single-item Quick Deduct preserves existing multi-select queue without mutation", () => {
  const itemA = { ...sampleItem, id: "item-a", name: "Item A", usable_quantity: "10" };
  const itemB = { ...sampleItem, id: "item-b", name: "Item B", usable_quantity: "8" };
  const itemC = { ...sampleItem, id: "item-c", name: "Item C", usable_quantity: "6" };

  let selectedItemIds = ["item-a", "item-b"];
  let modalItems = [];
  let modalOpen = false;

  const tableTree = dispatchItemsTableMod.default({
    items: [itemA, itemB, itemC],
    hasActiveFilters: false,
    showInactive: false,
    canDispatch: true,
    selectedItemIds,
    onToggleSelect: (item) => {
      selectedItemIds = selectedItemIds.includes(item.id)
        ? selectedItemIds.filter((id) => id !== item.id)
        : [...selectedItemIds, item.id];
    },
    onQuickDeduct: (item) => {
      modalItems = [item];
      modalOpen = true;
    },
    onViewItem: () => {},
    onClearFilters: () => {},
  });

  // Verify inline stepper in desktop table increments item-c
  const rows = collectTreeNodes(tableTree, (n) => n.type === "tr" && Boolean(n.key));
  assert.equal(rows.length, 3);
  const stepperNode = collectTreeNodes(
    rows[2],
    (n) => typeof n.type === "function" && n.props?.itemLabel === "Item C"
  )[0];
  assert.ok(stepperNode);
  const stepperTree = stepperNode.type(stepperNode.props);
  const incBtn = collectTreeNodes(
    stepperTree,
    (n) => n.type === "button" && n.props?.["aria-label"] === "Increase Item C quantity"
  )[0];
  assert.ok(incBtn);
  incBtn.props.onClick();
  assert.deepEqual(selectedItemIds, ["item-a", "item-b", "item-c"]);
});

await check("TC-6.6: DispatchConfirmModal fetches batches, auto-focuses, clamps defaults, steps/quick-selects, and previews FEFO splits", async () => {
  const item1 = { ...sampleItem, id: "item-1", name: "Paracetamol", usable_quantity: "8", unit: "Strip" };
  const item2 = { ...sampleItem, id: "item-2", name: "Syrup", usable_quantity: "0.5", unit: "Bottle" };
  const batchCalls = [];
  const batchesByItem = {
    "item-1": [
      { id: "b1", item_id: "item-1", batch_number: "B1", expiry_date: "2027-01-10", purchase_price_paise: 1000, initial_quantity: "3", remaining_quantity: "3", received_at: "2026-01-01T00:00:00Z", is_expired: false, is_expiring_soon: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
      { id: "b2", item_id: "item-1", batch_number: "B2", expiry_date: "2027-02-01", purchase_price_paise: 1000, initial_quantity: "5", remaining_quantity: "5", received_at: "2026-01-02T00:00:00Z", is_expired: false, is_expiring_soon: false, created_at: "2026-01-02T00:00:00Z", updated_at: "2026-01-02T00:00:00Z" },
    ],
    "item-2": [
      { id: "b3", item_id: "item-2", batch_number: "B3", expiry_date: "2027-03-01", purchase_price_paise: 2000, initial_quantity: "0.5", remaining_quantity: "0.5", received_at: "2026-01-03T00:00:00Z", is_expired: false, is_expiring_soon: false, created_at: "2026-01-03T00:00:00Z", updated_at: "2026-01-03T00:00:00Z" },
    ],
  };

  let focusedFirstInput = false;
  const scheduledCallbacks = [];
  const prevWindow = globalThis.window;
  globalThis.window = {
    setTimeout: (cb) => {
      scheduledCallbacks.push(cb);
      return scheduledCallbacks.length;
    },
    clearTimeout: () => {},
  };

  try {
    const { renderTree } = createStatefulModalHarness({
      getInventoryItemBatches: async (id, params) => {
        batchCalls.push({ id, params });
        return { items: batchesByItem[id] ?? [], total: (batchesByItem[id] ?? []).length };
      },
    });

    const props = { isOpen: true, onClose: () => {}, items: [item1, item2], onSuccess: () => {} };
    let tree = renderTree(props);
    await flushMicrotasks();
    tree = renderTree(props);

    const qtyInputs = collectTreeNodes(
      tree,
      (n) => n.type === "input" && String(n.props?.["aria-label"] ?? "").startsWith("Quantity for")
    );
    assert.equal(qtyInputs.length, 2);
    assert.equal(qtyInputs[0].props.value, "1");
    assert.equal(qtyInputs[1].props.value, "0.5");

    // Simulate ref attachment & auto-focus callback
    if (qtyInputs[0].ref) {
      qtyInputs[0].ref.current = { focus: () => { focusedFirstInput = true; } };
    }
    for (const cb of scheduledCallbacks) cb();
    assert.equal(focusedFirstInput, true);

    assert.deepEqual(batchCalls, [
      { id: "item-1", params: { include_empty: false } },
      { id: "item-2", params: { include_empty: false } },
    ]);

    const chip10 = collectTreeNodes(
      tree,
      (n) => n.type === "button" && extractTreeText(n).trim() === "10"
    )[0];
    assert.equal(chip10.props.disabled, true);

    const incBtn1 = collectTreeNodes(
      tree,
      (n) => n.type === "button" && n.props?.["aria-label"] === "Increase quantity for Paracetamol"
    )[0];
    incBtn1.props.onClick();
    tree = renderTree(props);
    assert.equal(
      collectTreeNodes(tree, (n) => n.type === "input" && n.props?.["aria-label"] === "Quantity for Paracetamol")[0].props.value,
      "2"
    );

    const chip5 = collectTreeNodes(
      tree,
      (n) => n.type === "button" && extractTreeText(n).trim() === "5"
    )[0];
    chip5.props.onClick();
    tree = renderTree(props);

    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes("B1"));
    assert.ok(html.includes("−3 Strip"));
    assert.ok(html.includes("B2"));
    assert.ok(html.includes("−2 Strip"));
    assert.equal(html.includes("Insufficient usable stock"), false);

    // P6-001: '-' stepper must never increase fractional quantity < 1 (e.g. 0.5 -> 1), and '+' disabled when availableQuantity is 0
    assert.equal(dispatchConfirmModalMod.stepDispatchQuantity("0.5", -1, 8), "0.5");
    assert.equal(dispatchConfirmModalMod.stepDispatchQuantity("1.5", -1, 8), "0.5");
    const zeroItem = { ...sampleItem, id: "item-zero", name: "ZeroStock", usable_quantity: "0", unit: "Strip" };
    const zeroHarness = createStatefulModalHarness({
      getInventoryItemBatches: async () => ({ items: [], total: 0 }),
    });
    const zeroProps = { isOpen: true, onClose: () => {}, items: [zeroItem], onSuccess: () => {} };
    let zeroTree = zeroHarness.renderTree(zeroProps);
    await flushMicrotasks();
    zeroTree = zeroHarness.renderTree(zeroProps);
    const zeroIncBtn = collectTreeNodes(
      zeroTree,
      (n) => n.type === "button" && n.props?.["aria-label"] === "Increase quantity for ZeroStock"
    )[0];
    assert.equal(zeroIncBtn.props.disabled, true);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

await check("TC-6.7: DispatchConfirmModal validates boundary and invalid quantities", () => {
  const item = { ...sampleItem, id: "item-val", name: "Paracetamol", usable_quantity: "4.5", unit: "Strip" };
  const batches = [
    { id: "b1", item_id: "item-val", batch_number: "B1", expiry_date: "2027-01-10", purchase_price_paise: 1000, initial_quantity: "4.5", remaining_quantity: "4.5", received_at: "2026-01-01T00:00:00Z", is_expired: false, is_expiring_soon: false, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-01-01T00:00:00Z" },
  ];

  for (const invalidRaw of ["0", "-1", "", "NaN", "1.2345", "5"]) {
    const res = dispatchConfirmModalMod.validateDispatchDraft({
      items: [item],
      quantities: { "item-val": invalidRaw },
      batchesByItem: { "item-val": batches },
      referenceNumber: "",
      notes: "",
    });
    assert.equal(res.hasErrors, true, `Expected ${invalidRaw} to fail validation`);
    assert.equal(res.payload, null);
    if (invalidRaw === "5") {
      assert.ok(res.lines[0].splitsResult.hasShortage);
      assert.equal(res.lines[0].splitsResult.shortage, 0.5);
    }
  }

  for (const validRaw of ["0.001", "4.5"]) {
    const res = dispatchConfirmModalMod.validateDispatchDraft({
      items: [item],
      quantities: { "item-val": validRaw },
      batchesByItem: { "item-val": batches },
      referenceNumber: "",
      notes: "",
    });
    assert.equal(res.hasErrors, false, `Expected ${validRaw} to pass validation`);
    assert.equal(res.lines[0].splitsResult.hasShortage, false);
    assert.equal(res.payload.items[0].quantity, validRaw);
  }
});

await check("TC-6.8: DispatchConfirmModal submits dispatchInventoryStock with Idempotency-Key, guards double-submit, and invokes onSuccess", async () => {
  const item1 = { ...sampleItem, id: "item-1", name: "Paracetamol", usable_quantity: "8", unit: "Strip" };
  const item2 = { ...sampleItem, id: "item-2", name: "Syrup", usable_quantity: "0.5", unit: "Bottle" };
  const dispatchCalls = [];
  let resolveDispatch;
  const dispatchPromise = new Promise((resolve) => {
    resolveDispatch = resolve;
  });
  let successPayload = null;

  const { renderTree } = createStatefulModalHarness(
    {
      getInventoryItemBatches: async (id) => ({
        items: [
          {
            id: `b-${id}`,
            item_id: id,
            batch_number: "B1",
            expiry_date: "2027-01-10",
            purchase_price_paise: 1000,
            initial_quantity: "10",
            remaining_quantity: id === "item-1" ? "8" : "0.5",
            received_at: "2026-01-01T00:00:00Z",
            is_expired: false,
            is_expiring_soon: false,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 1,
      }),
      dispatchInventoryStock: (payload, key) => {
        dispatchCalls.push({ payload, key });
        return dispatchPromise;
      },
    },
    {
      "./inventoryConstants": {
        ...constantsMod,
        generateIdempotencyKey: () => "idem-phase6-1",
      },
    }
  );

  const props = {
    isOpen: true,
    onClose: () => {},
    items: [item1, item2],
    onSuccess: (res) => { successPayload = res; },
  };
  let tree = renderTree(props);
  await flushMicrotasks();
  tree = renderTree(props);

  const qty1 = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.["aria-label"] === "Quantity for Paracetamol")[0];
  qty1.props.onChange({ target: { value: "5" } });
  const refInput = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-reference-number")[0];
  refInput.props.onChange({ target: { value: "RX-1042" } });
  const notesInput = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-notes")[0];
  notesInput.props.onChange({ target: { value: "OPD counter" } });
  tree = renderTree(props);

  const form = collectTreeNodes(tree, (n) => n.type === "form")[0];
  const pendingSubmit1 = form.props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);

  const submitBtnPending = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.type === "submit")[0];
  assert.equal(submitBtnPending.props.disabled, true);

  // Second click while in-flight must be ignored
  const formPending = collectTreeNodes(tree, (n) => n.type === "form")[0];
  const pendingSubmit2 = formPending.props.onSubmit({ preventDefault: () => {} });

  const mockResponse = { dispatch_group_id: "grp-123", items: [item1, item2], transactions: [] };
  resolveDispatch(mockResponse);
  await Promise.all([pendingSubmit1, pendingSubmit2]);

  assert.equal(dispatchCalls.length, 1);
  assert.equal(dispatchCalls[0].key, "idem-phase6-1");
  assert.deepEqual(dispatchCalls[0].payload, {
    items: [
      { item_id: "item-1", quantity: "5" },
      { item_id: "item-2", quantity: "0.5" },
    ],
    reference_number: "RX-1042",
    notes: "OPD counter",
  });
  assert.deepEqual(successPayload, mockResponse);
});

await check("TC-6.9: DispatchConfirmModal handles 409 Conflict with StatusBanner, preserves inputs, and supports Refresh Availability", async () => {
  const item1 = { ...sampleItem, id: "item-1", name: "Paracetamol", usable_quantity: "8", unit: "Strip" };
  let batchFetchCount = 0;
  let currentBatchQty = "8";
  let closed = false;

  const { renderTree } = createStatefulModalHarness({
    getInventoryItemBatches: async (id, params) => {
      batchFetchCount++;
      assert.equal(id, "item-1");
      assert.deepEqual(params, { include_empty: false });
      return {
        items: [
          {
            id: "b1",
            item_id: "item-1",
            batch_number: "B1",
            expiry_date: "2027-01-10",
            purchase_price_paise: 1000,
            initial_quantity: "8",
            remaining_quantity: currentBatchQty,
            received_at: "2026-01-01T00:00:00Z",
            is_expired: false,
            is_expiring_soon: false,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 1,
      };
    },
    dispatchInventoryStock: async () => {
      const err = new Error("Insufficient usable stock for Paracetamol");
      err.status = 409;
      throw err;
    },
  });

  const props = {
    isOpen: true,
    onClose: () => { closed = true; },
    items: [item1],
    onSuccess: () => {},
  };
  let tree = renderTree(props);
  await flushMicrotasks();
  tree = renderTree(props);

  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.["aria-label"] === "Quantity for Paracetamol")[0]
    .props.onChange({ target: { value: "6" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-reference-number")[0]
    .props.onChange({ target: { value: "RX-99" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-notes")[0]
    .props.onChange({ target: { value: "Urgent" } });
  tree = renderTree(props);

  const form = collectTreeNodes(tree, (n) => n.type === "form")[0];
  await form.props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);

  assert.equal(closed, false);
  const banner = collectTreeNodes(
    tree,
    (n) => n.props?.variant === "error" && typeof n.props?.message === "string"
  )[0];
  assert.ok(banner);
  assert.equal(banner.props.message, "Insufficient usable stock for Paracetamol");
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.["aria-label"] === "Quantity for Paracetamol")[0].props.value,
    "6"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-reference-number")[0].props.value,
    "RX-99"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-notes")[0].props.value,
    "Urgent"
  );

  // Now stock was concurrently depleted to 4; user clicks Refresh Availability
  currentBatchQty = "4";
  const refreshBtn = collectTreeNodes(
    tree,
    (n) => n.type === "button" && extractTreeText(n).includes("Refresh Availability")
  )[0];
  assert.ok(refreshBtn);
  await refreshBtn.props.onClick();
  tree = renderTree(props);

  assert.equal(batchFetchCount, 2);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.["aria-label"] === "Quantity for Paracetamol")[0].props.value,
    "6"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-reference-number")[0].props.value,
    "RX-99"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-notes")[0].props.value,
    "Urgent"
  );

  const htmlAfterRefresh = renderToStaticMarkup(tree);
  assert.ok(htmlAfterRefresh.includes("short by 2 Strip"));
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "button" && n.props?.type === "submit")[0].props.disabled,
    true
  );

  // P6-002: failed submit preserves Idempotency-Key for exact retry, while input edit rotates it
  let keyCounter = 0;
  const retryKeys = [];
  let shouldFailDispatch = true;
  const retryHarness = createStatefulModalHarness(
    {
      getInventoryItemBatches: async () => ({
        items: [
          {
            id: "b-retry",
            item_id: "item-1",
            batch_number: "B1",
            expiry_date: "2027-01-10",
            purchase_price_paise: 1000,
            initial_quantity: "8",
            remaining_quantity: "8",
            received_at: "2026-01-01T00:00:00Z",
            is_expired: false,
            is_expiring_soon: false,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        total: 1,
      }),
      dispatchInventoryStock: async (_payload, key) => {
        retryKeys.push(key);
        if (shouldFailDispatch) {
          throw new Error("Network timeout");
        }
        return { dispatch_group_id: "grp-retry", items: [item1], transactions: [] };
      },
    },
    {
      "./inventoryConstants": {
        ...constantsMod,
        generateIdempotencyKey: () => `idem-retry-${++keyCounter}`,
      },
    }
  );
  const retryProps = { isOpen: true, onClose: () => {}, items: [item1], onSuccess: () => {} };
  let retryTree = retryHarness.renderTree(retryProps);
  await flushMicrotasks();
  retryTree = retryHarness.renderTree(retryProps);
  await collectTreeNodes(retryTree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  retryTree = retryHarness.renderTree(retryProps);
  shouldFailDispatch = false;
  await collectTreeNodes(retryTree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  assert.equal(retryKeys.length, 2);
  assert.equal(retryKeys[0], retryKeys[1], "Retry after failure must reuse same Idempotency-Key");
});

// =========================================================================
// Phase 7: Tab 2 (Stock Intake · Owner-Only) & Drawer Batch Metadata Edit / RBAC UI
// =========================================================================

function createStatefulComponentHarness(relPath, apiOverrides = {}, extraMocks = {}) {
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
    useCallback(fn, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { value: fn, deps };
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

  const mod = loadTsx(relPath, {
    react: statefulReact,
    "@/lib/api": { ...apiMock, ...apiOverrides },
    ...extraMocks,
  });

  const renderTree = (props) => {
    let tree;
    for (let pass = 0; pass < 8; pass++) {
      hookIdx = 0;
      pendingEffects = [];
      stateChanged = false;
      tree = mod.default(props);
      for (const item of pendingEffects) {
        if (typeof item.cleanup === "function") item.cleanup();
        const cleanup = item.effect();
        hooks[item.idx] = { deps: item.deps, cleanup };
      }
      if (!stateChanged) break;
    }
    return tree;
  };

  const unmount = () => {
    for (const h of hooks) {
      if (h && typeof h.cleanup === "function") {
        h.cleanup();
        h.cleanup = undefined;
      }
    }
  };

  return { mod, renderTree, unmount };
}

await check("TC-7.1: Phase 7 components obey line budgets, SSOT registrations, ergonomics, and palette/brand hygiene", () => {
  const files = [
    "components/dashboard/inventory/StockIntakeTab.tsx",
    "components/dashboard/inventory/EditBatchModal.tsx",
    "components/dashboard/inventory/InventoryItemDrawer.tsx",
    "components/dashboard/inventory/DrawerBatchesTab.tsx",
    "components/dashboard/inventory/DrawerOverviewTab.tsx",
  ];
  const ssotSrc = fs.readFileSync(
    path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
    "utf8"
  );
  const brandSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_BRAND_SCOPED_FILES"),
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES")
  );
  const paletteSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES"),
    ssotSrc.indexOf("const HARDCODED_PALETTE_RE")
  );

  for (const rel of files) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const lineCount = src.split("\n").length;
    assert.ok(lineCount < 450, `${rel} has ${lineCount} lines (expected < 450)`);
    assert.ok(brandSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_BRAND_SCOPED_FILES`);
    assert.ok(paletteSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_PALETTE_STRICT_FILES`);
    assert.equal(src.match(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/), null, `${rel} uses disallowed palette`);
    assert.equal(src.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/), null, `${rel} uses raw hex`);
    assert.equal(src.match(/(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i), null, `${rel} hardcodes brand`);
    assert.equal(/\bconsole\.(log|warn)\s*\(/.test(src), false, `${rel} calls console.log/warn`);
  }

  for (const rel of [
    "components/dashboard/inventory/StockIntakeTab.tsx",
    "components/dashboard/inventory/EditBatchModal.tsx",
  ]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(src.includes("h-10"), `${rel} missing h-10 input ergonomics`);
    assert.ok(src.includes("rounded-xl"), `${rel} missing rounded-xl input ergonomics`);
  }
});

await check("TC-7.2: StockIntakeTab renders shared header, dynamic rows, live INR totals, and catalog/disposal tools", () => {
  const activeExpiryItem = {
    ...sampleItem,
    id: "item-active-1",
    name: "Amoxicillin 500mg",
    unit: "Strip",
    is_active: true,
    is_expiry_controlled: true,
    usable_quantity: "10",
    expired_quantity: "3",
  };
  const activeNonExpiryItem = {
    ...sampleItem,
    id: "item-active-2",
    name: "Surgical Gloves",
    unit: "Pair",
    is_active: true,
    is_expiry_controlled: false,
    usable_quantity: "25",
    expired_quantity: "0",
  };
  const inactiveItem = {
    ...sampleItem,
    id: "item-inactive-1",
    name: "Discontinued Syringe",
    unit: "Piece",
    is_active: false,
    expired_quantity: "0",
  };

  let addItemOpened = 0;
  const writeOffCalls = [];

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/StockIntakeTab.tsx",
    {},
    {
      "./inventoryConstants": {
        ...constantsMod,
        getLocalTodayIso: () => "2026-05-10",
      },
    }
  );

  const props = {
    items: [activeExpiryItem, activeNonExpiryItem, inactiveItem],
    onOpenAddItem: () => { addItemOpened += 1; },
    onOpenWriteOff: (item) => { writeOffCalls.push(item.id); },
    onStockReceived: () => {},
  };

  let tree = renderTree(props);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "select" && n.props?.id === "intake-tx-type")[0].props.value,
    "STOCK_RECEIVED"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-received-date")[0].props.value,
    "2026-05-10"
  );

  // Inactive item must be excluded from item selector and Add Row must be removed
  const initialHtml = renderToStaticMarkup(tree);
  assert.equal(initialHtml.includes("Discontinued Syringe"), false);
  assert.equal(initialHtml.includes("Add Row"), false);

  const qtyInputs = collectTreeNodes(
    tree,
    (n) => n.type === "input" && typeof n.props?.id === "string" && n.props.id.startsWith("intake-qty-")
  );
  const costInputs = collectTreeNodes(
    tree,
    (n) => n.type === "input" && typeof n.props?.id === "string" && n.props.id.startsWith("intake-cost-")
  );

  qtyInputs[0].props.onChange({ target: { value: "2.5" } });
  costInputs[0].props.onChange({ target: { value: "12.50" } });
  tree = renderTree(props);

  const totalsHtml = renderToStaticMarkup(tree);
  assert.ok(totalsHtml.includes("₹31.25"), "Expected live total ₹31.25");

  // Trigger + New Catalog Item (wired via StockIntakeItemSearch) and verify Write-Off / Disposal Tools is removed
  assert.ok(totalsHtml.includes("+ New Catalog Item"));
  const searchNode = collectTreeNodes(
    tree,
    (n) => typeof n.type === "function" && typeof n.props?.onOpenAddItem === "function"
  )[0];
  searchNode.props.onOpenAddItem();
  assert.equal(addItemOpened, 1);

  assert.equal(totalsHtml.includes("Write-Off / Disposal Tools"), false);
  assert.equal(totalsHtml.includes("Write Off Expired"), false);
  assert.equal(totalsHtml.includes("Write Off / Adjust"), false);
  assert.deepEqual(writeOffCalls, []);
});

await check("TC-7.3: StockIntakeTab validates expiry-controlled items, quantities, and unit costs before API calls", async () => {
  const expiryItem = {
    ...sampleItem,
    id: "item-exp",
    name: "Insulin Pen",
    is_active: true,
    is_expiry_controlled: true,
  };
  const nonExpiryItem = {
    ...sampleItem,
    id: "item-nonexp",
    name: "Cotton Roll",
    is_active: true,
    is_expiry_controlled: false,
  };

  let receiveCalls = 0;
  const { mod, renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/StockIntakeTab.tsx",
    {
      receiveInventoryStock: async () => {
        receiveCalls += 1;
        return null;
      },
    }
  );

  // Pure validation checks for invalid cases (a)-(c) and valid case (d)
  const makeRow = (itemId, qty, cost, expiry = "") => ({
    rowId: "r-1",
    itemId,
    batchNumber: "B1",
    expiryDate: expiry,
    quantityRaw: qty,
    unitCostRaw: cost,
  });

  const missingExpiry = mod.validateIntakeDraft({
    rows: [makeRow("item-exp", "2", "10", "")],
    activeItems: [expiryItem, nonExpiryItem],
    transactionType: "STOCK_RECEIVED",
    supplier: "",
    invoiceNumber: "",
    receivedDate: "2026-05-10",
  });
  assert.equal(missingExpiry.hasErrors, true);
  assert.ok(missingExpiry.rows[0].error.includes("Expiry date is required"));

  for (const badQty of ["0", "-1", "", "1.2345"]) {
    const res = mod.validateIntakeDraft({
      rows: [makeRow("item-nonexp", badQty, "10", "")],
      activeItems: [expiryItem, nonExpiryItem],
      transactionType: "STOCK_RECEIVED",
      supplier: "",
      invoiceNumber: "",
      receivedDate: "2026-05-10",
    });
    assert.equal(res.hasErrors, true, `Expected qty ${badQty} to fail`);
  }

  for (const badCost of ["-5", "12.345"]) {
    const res = mod.validateIntakeDraft({
      rows: [makeRow("item-nonexp", "2", badCost, "")],
      activeItems: [expiryItem, nonExpiryItem],
      transactionType: "STOCK_RECEIVED",
      supplier: "",
      invoiceNumber: "",
      receivedDate: "2026-05-10",
    });
    assert.equal(res.hasErrors, true, `Expected cost ${badCost} to fail`);
  }

  const validNonExpiry = mod.validateIntakeDraft({
    rows: [makeRow("item-nonexp", "0.001", "", "")],
    activeItems: [expiryItem, nonExpiryItem],
    transactionType: "STOCK_RECEIVED",
    supplier: "",
    invoiceNumber: "",
    receivedDate: "2026-05-10",
  });
  assert.equal(validNonExpiry.hasErrors, false);
  assert.equal(validNonExpiry.rows[0].payload.purchase_price_paise, 0);
  assert.equal(validNonExpiry.rows[0].payload.expiry_date, null);

  // Submitting invalid expiry-controlled row in UI blocks API call & renders inline error
  const props = {
    items: [expiryItem, nonExpiryItem],
    onOpenAddItem: () => {},
    onOpenWriteOff: () => {},
    onStockReceived: () => {},
  };
  let tree = renderTree(props);
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-qty-"))[0].props.onChange({
    target: { value: "5" },
  });
  tree = renderTree(props);
  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);
  assert.equal(receiveCalls, 0);
  assert.ok(renderToStaticMarkup(tree).includes("Expiry date is required"));
});

await check("TC-7.4: StockIntakeTab submits sequentially with received_date, per-row Idempotency-Key, and double-submit guard", async () => {
  const item1 = { ...sampleItem, id: "item-1", name: "Tab A", is_active: true, is_expiry_controlled: true };
  const item2 = { ...sampleItem, id: "item-2", name: "Gauze B", is_active: true, is_expiry_controlled: false };

  const keys = ["idem-row-1", "idem-row-2"];
  let keyIdx = 0;
  const apiCalls = [];
  let resolveFirst;
  let callbackResponses = null;

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/StockIntakeTab.tsx",
    {
      receiveInventoryStock: async (payload, idempotencyKey) => {
        apiCalls.push({ payload, idempotencyKey });
        if (apiCalls.length === 1) {
          await new Promise((res) => { resolveFirst = res; });
        }
        return {
          item: payload.item_id === "item-1" ? item1 : item2,
          batch: { ...sampleBatches[0], id: `batch-${apiCalls.length}` },
          transaction: { id: `tx-${apiCalls.length}` },
        };
      },
    },
    {
      "./inventoryConstants": {
        ...constantsMod,
        getLocalTodayIso: () => "2026-05-10",
        generateIdempotencyKey: () => keys[keyIdx++] ?? `idem-extra-${keyIdx}`,
      },
    }
  );

  const props = {
    items: [item1, item2],
    onOpenAddItem: () => {},
    onOpenWriteOff: () => {},
    onStockReceived: (resList) => { callbackResponses = resList; },
  };
  let tree = renderTree(props);

  // Set shared header
  collectTreeNodes(tree, (n) => n.type === "select" && n.props?.id === "intake-tx-type")[0].props.onChange({ target: { value: "OPENING_STOCK" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-supplier")[0].props.onChange({ target: { value: "MedCo" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-invoice")[0].props.onChange({ target: { value: "INV-77" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-received-date")[0].props.onChange({ target: { value: "2026-05-08" } });

  // Populate single intake entry
  const batchInputs = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-batch-"));
  const expiryInputs = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-expiry-"));
  const qtyInputs = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-qty-"));
  const costInputs = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-cost-"));

  batchInputs[0].props.onChange({ target: { value: "B-10" } });
  expiryInputs[0].props.onChange({ target: { value: "2027-06-01" } });
  qtyInputs[0].props.onChange({ target: { value: "5" } });
  costInputs[0].props.onChange({ target: { value: "12.50" } });
  tree = renderTree(props);

  // Trigger rapid double submit while first request is pending
  const form = collectTreeNodes(tree, (n) => n.type === "form")[0];
  const submitPromise1 = form.props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "button" && n.props?.type === "submit")[0].props.disabled,
    true
  );
  const submitPromise2 = form.props.onSubmit({ preventDefault: () => {} });
  assert.equal(apiCalls.length, 1, "Second submit while in-flight must be ignored");

  resolveFirst();
  await Promise.all([submitPromise1, submitPromise2]);
  tree = renderTree(props);

  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].idempotencyKey, "idem-row-1");
  assert.deepEqual(apiCalls[0].payload, {
    item_id: "item-1",
    transaction_type: "OPENING_STOCK",
    quantity: 5,
    purchase_price_paise: 1250,
    expiry_date: "2027-06-01",
    received_date: "2026-05-08",
    batch_number: "B-10",
    supplier: "MedCo",
    invoice_number: "INV-77",
  });
  assert.equal(callbackResponses?.length, 1);
});

await check("TC-7.5: StockIntakeTab error recovery preserves fields and rotates Idempotency-Key on header edit", async () => {
  const item1 = { ...sampleItem, id: "item-1", name: "Item 1", is_active: true, is_expiry_controlled: false };

  const callsByBatch = [];
  const keysByCall = [];
  let failNext = true;
  let keySeq = 0;

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/StockIntakeTab.tsx",
    {
      receiveInventoryStock: async (payload, key) => {
        callsByBatch.push(payload.batch_number);
        keysByCall.push({ batch: payload.batch_number, key });
        if (failNext) {
          throw new Error("Invalid batch expiry");
        }
        return {
          item: item1,
          batch: { ...sampleBatches[0], batch_number: payload.batch_number },
          transaction: { id: `tx-${callsByBatch.length}` },
        };
      },
    },
    {
      "./inventoryConstants": {
        ...constantsMod,
        generateIdempotencyKey: () => `intake-idem-${++keySeq}`,
      },
    }
  );

  const props = {
    items: [item1],
    onOpenAddItem: () => {},
    onOpenWriteOff: () => {},
    onStockReceived: () => {},
  };
  let tree = renderTree(props);

  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-supplier")[0].props.onChange({ target: { value: "ApexVendor" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-batch-"))[0].props.onChange({ target: { value: "ROW-1" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-qty-"))[0].props.onChange({ target: { value: "2" } });
  tree = renderTree(props);

  // Attempt 1: fails with API error and preserves entered inputs
  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);

  const errBanner = collectTreeNodes(tree, (n) => n.props?.variant === "error" && typeof n.props?.message === "string")[0];
  assert.equal(errBanner?.props?.message, "Invalid batch expiry");
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-supplier")[0].props.value,
    "ApexVendor"
  );
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id?.startsWith("intake-batch-"))[0].props.value,
    "ROW-1"
  );

  // Attempt 2: edit header field (Supplier) -> must rotate cached Idempotency-Key before retry
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "intake-supplier")[0].props.onChange({
    target: { value: "ApexVendorUpdated" },
  });
  tree = renderTree(props);
  failNext = false;
  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);

  assert.deepEqual(callsByBatch, ["ROW-1", "ROW-1"]);
  assert.notEqual(keysByCall[0].key, keysByCall[1].key, "Header edit must rotate cached row Idempotency-Key");
});

await check("TC-7.6: EditBatchModal pre-populates INR cost, enforces expiry-controlled guard, and submits metadata-only payload", async () => {
  const batch = {
    ...sampleBatches[0],
    id: "batch-1",
    batch_number: "B-100",
    expiry_date: "2027-03-01",
    purchase_price_paise: 1550,
    supplier: "MedSupply",
    invoice_number: "INV-1",
  };
  const updateCalls = [];
  let successPayload = null;

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/EditBatchModal.tsx",
    {
      updateInventoryBatch: async (batchId, payload) => {
        updateCalls.push({ batchId, payload });
        return { item: sampleItem, batch: { ...batch, ...payload } };
      },
    }
  );

  // (a) Expiry-controlled item blocks blank expiry & invalid prices
  const expiryProps = {
    isOpen: true,
    onClose: () => {},
    item: { ...sampleItem, is_expiry_controlled: true },
    batch,
    onSuccess: (res) => { successPayload = res; },
  };
  let tree = renderTree(expiryProps);
  const costInputA = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-cost")[0];
  assert.ok(costInputA.props.value === "15.5" || costInputA.props.value === "15.50");

  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-expiry")[0].props.onChange({ target: { value: "" } });
  tree = renderTree(expiryProps);
  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(expiryProps);
  assert.equal(updateCalls.length, 0);
  assert.ok(renderToStaticMarkup(tree).includes("Expiry date is required"));

  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-expiry")[0].props.onChange({ target: { value: "2027-03-01" } });
  for (const badPrice of ["-1", "10.999"]) {
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-cost")[0].props.onChange({ target: { value: badPrice } });
    tree = renderTree(expiryProps);
    await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
    assert.equal(updateCalls.length, 0);
  }

  // (b) Non-expiry item allows clearing expiry_date and sends strictly metadata fields
  const nonExpiryProps = {
    isOpen: true,
    onClose: () => {},
    item: { ...sampleItem, is_expiry_controlled: false },
    batch: { ...batch, id: "batch-2" },
    onSuccess: (res) => { successPayload = res; },
  };
  tree = renderTree(nonExpiryProps);
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-number")[0].props.onChange({ target: { value: " B-101 " } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-cost")[0].props.onChange({ target: { value: "17.25" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-supplier")[0].props.onChange({ target: { value: "NewVendor" } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-invoice")[0].props.onChange({ target: { value: "  " } });
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-expiry")[0].props.onChange({ target: { value: "" } });
  tree = renderTree(nonExpiryProps);

  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  assert.equal(updateCalls.length, 1);
  assert.equal(updateCalls[0].batchId, "batch-2");
  assert.deepEqual(updateCalls[0].payload, {
    batch_number: "B-101",
    expiry_date: null,
    purchase_price_paise: 1725,
    supplier: "NewVendor",
    invoice_number: null,
  });
  for (const forbidden of ["initial_quantity", "remaining_quantity", "item_id", "doctor_id"]) {
    assert.equal(forbidden in updateCalls[0].payload, false);
  }
  assert.ok(successPayload);
});

await check("TC-7.7: EditBatchModal guards double-submit and preserves edited inputs on 422/403 API error", async () => {
  const batch = { ...sampleBatches[0], id: "batch-err-1", batch_number: "B-OLD", purchase_price_paise: 1000 };
  let callCount = 0;
  let rejectPending;
  let closed = false;

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/EditBatchModal.tsx",
    {
      updateInventoryBatch: async () => {
        callCount += 1;
        return await new Promise((_, rej) => { rejectPending = rej; });
      },
    }
  );

  const props = {
    isOpen: true,
    onClose: () => { closed = true; },
    item: { ...sampleItem, is_expiry_controlled: true },
    batch,
    onSuccess: () => {},
  };
  let tree = renderTree(props);
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-number")[0].props.onChange({ target: { value: "B-EDITED" } });
  tree = renderTree(props);

  const form = collectTreeNodes(tree, (n) => n.type === "form")[0];
  const p1 = form.props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "button" && n.props?.type === "submit")[0].props.disabled,
    true
  );
  const p2 = form.props.onSubmit({ preventDefault: () => {} });
  assert.equal(callCount, 1);

  rejectPending(new Error("Expiry date is required"));
  await Promise.all([p1, p2]);
  tree = renderTree(props);

  assert.equal(closed, false);
  const errBanner = collectTreeNodes(tree, (n) => n.props?.variant === "error" && typeof n.props?.message === "string")[0];
  assert.equal(errBanner?.props?.message, "Expiry date is required");
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "edit-batch-number")[0].props.value,
    "B-EDITED"
  );
});

await check("TC-7.8: InventoryItemDrawer, DrawerBatchesTab, and DrawerOverviewTab enforce fail-closed RBAC (isOwner omitted/false vs true)", async () => {
  const deletableDetail = {
    ...sampleItem,
    id: "item-rbac-1",
    is_active: true,
    transaction_count: 0,
    batch_count: 0,
    batches: [
      { ...sampleBatches[0], id: "b-active", batch_number: "B-ACT", remaining_quantity: "5" },
      { ...sampleBatches[0], id: "b-empty", batch_number: "B-EMP", remaining_quantity: "0" },
    ],
  };

  // 1. Direct DrawerBatchesTab checks: omitted / false vs true
  for (const flag of [undefined, false]) {
    const html = renderToStaticMarkup(
      React.createElement(drawerBatchesMod.default, {
        detail: deletableDetail,
        ...(flag !== undefined ? { isOwner: flag } : {}),
        showEmptyBatches: true,
        onToggleShowEmpty: () => {},
        onAdjustBatch: () => {},
      })
    );
    assert.ok(html.includes("B-ACT"));
    assert.ok(html.includes("Show empty (1)"));
    assert.equal(html.includes("Adjust Stock"), false);
    assert.equal(html.includes("Edit Details"), false);
    assert.equal(html.includes("Adjust Qty"), false);
  }
  const ownerBatchesHtml = renderToStaticMarkup(
    React.createElement(drawerBatchesMod.default, {
      detail: deletableDetail,
      isOwner: true,
      showEmptyBatches: false,
      onToggleShowEmpty: () => {},
      onAdjustBatch: () => {},
      onEditBatch: () => {},
    })
  );
  assert.ok(ownerBatchesHtml.includes("Adjust Stock"));
  assert.ok(ownerBatchesHtml.includes("Edit Details"));
  assert.ok(ownerBatchesHtml.includes("Adjust Qty"));

  // 2. Direct DrawerOverviewTab checks: omitted / false vs true
  const editState = drawerOverviewMod.itemDetailToEditState(deletableDetail);
  for (const flag of [undefined, false]) {
    const html = renderToStaticMarkup(
      React.createElement(drawerOverviewMod.default, {
        detail: deletableDetail,
        ...(flag !== undefined ? { isOwner: flag } : {}),
        editState,
        onChangeEdit: () => {},
        savingEdit: false,
        togglingActive: false,
        deletable: true,
        confirmDelete: false,
        deleting: false,
        onSaveEdit: () => {},
        onToggleActive: () => {},
        onRequestDelete: () => {},
        onCancelDelete: () => {},
        onConfirmDelete: () => {},
      })
    );
    assert.equal(html.includes("Save Changes"), false);
    assert.equal(html.includes("Deactivate"), false);
    assert.equal(html.includes("Delete Item"), false);
    assert.ok(html.includes("disabled"));
  }
  const ownerOverviewHtml = renderToStaticMarkup(
    React.createElement(drawerOverviewMod.default, {
      detail: deletableDetail,
      isOwner: true,
      editState,
      onChangeEdit: () => {},
      savingEdit: false,
      togglingActive: false,
      deletable: true,
      confirmDelete: false,
      deleting: false,
      onSaveEdit: () => {},
      onToggleActive: () => {},
      onRequestDelete: () => {},
      onCancelDelete: () => {},
      onConfirmDelete: () => {},
    })
  );
  assert.ok(ownerOverviewHtml.includes("Save Changes"));
  assert.ok(ownerOverviewHtml.includes("Deactivate"));
  assert.ok(ownerOverviewHtml.includes("Delete Item"));

  // 3. Full InventoryItemDrawer header + tab RBAC check
  for (const flag of [false, true]) {
    const { renderTree } = createStatefulComponentHarness(
      "components/dashboard/inventory/InventoryItemDrawer.tsx",
      {
        getInventoryItem: async () => deletableDetail,
        getInventoryItemTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
      }
    );
    const props = {
      isOpen: true,
      itemId: deletableDetail.id,
      isOwner: flag,
      onClose: () => {},
      onAddStock: () => {},
      onAdjustBatch: () => {},
      onItemUpdated: () => {},
      onItemDeleted: () => {},
    };
    let tree = renderTree(props);
    await flushMicrotasks();
    tree = renderTree(props);
    const html = renderToStaticMarkup(tree);
    assert.equal(html.includes("Add Stock"), flag);
    assert.equal(html.includes("Overview &amp; Edit"), flag);
    if (!flag) assert.ok(html.includes("Overview"));
  }
});

await check("TC-7.9: InventoryItemDrawer EditBatchModal integration refreshes batch metadata and notifies onItemUpdated", async () => {
  const b1 = {
    ...sampleBatches[0],
    id: "b1",
    batch_number: "B1",
    purchase_price_paise: 1000,
    supplier: "OrigVendor",
    invoice_number: "INV-1",
  };
  const detailWithB1 = {
    ...sampleItem,
    id: "item-int-1",
    is_active: true,
    batches: [b1],
  };
  const updatedBatch = { ...b1, batch_number: "B1-REV", purchase_price_paise: 1250 };
  const updatedItemSummary = { ...sampleItem, id: "item-int-1" };
  const itemUpdates = [];
  const patchCalls = [];

  const drawerHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryItemDrawer.tsx",
    {
      getInventoryItem: async () => detailWithB1,
      getInventoryItemTransactions: async () => ({ items: [], total: 0, page: 1, page_size: 25 }),
    }
  );
  const drawerProps = {
    isOpen: true,
    itemId: detailWithB1.id,
    isOwner: true,
    onClose: () => {},
    onAddStock: () => {},
    onAdjustBatch: () => {},
    onItemUpdated: (itemDetail) => { itemUpdates.push(itemDetail); },
    onItemDeleted: () => {},
  };

  let drawerTree = drawerHarness.renderTree(drawerProps);
  await flushMicrotasks();
  drawerTree = drawerHarness.renderTree(drawerProps);

  // Render DrawerBatchesTab node to invoke Edit Details for b1
  const batchesTabNode = collectTreeNodes(drawerTree, (n) => n.type === drawerBatchesMod.default)[0];
  assert.ok(batchesTabNode);
  const batchesTree = drawerBatchesMod.default(batchesTabNode.props);
  const editDetailsBtn = collectTreeNodes(
    batchesTree,
    (n) => n.type === "button" && extractTreeText(n).includes("Edit Details")
  )[0];
  assert.ok(editDetailsBtn);
  editDetailsBtn.props.onClick();
  drawerTree = drawerHarness.renderTree(drawerProps);

  // Grab rendered EditBatchModal props from InventoryItemDrawer and run through EditBatchModal harness
  const editModalNode = collectTreeNodes(
    drawerTree,
    (n) => typeof n.type === "function" && n.props?.batch?.id === "b1"
  )[0];
  assert.ok(editModalNode, "Expected EditBatchModal to open for batch b1");

  const modalHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/EditBatchModal.tsx",
    {
      updateInventoryBatch: async (batchId, payload) => {
        patchCalls.push({ batchId, payload });
        return { item: updatedItemSummary, batch: updatedBatch };
      },
    }
  );
  let modalTree = modalHarness.renderTree(editModalNode.props);
  collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "edit-batch-number")[0].props.onChange({
    target: { value: "B1-REV" },
  });
  collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "edit-batch-cost")[0].props.onChange({
    target: { value: "12.50" },
  });
  modalTree = modalHarness.renderTree(editModalNode.props);
  await collectTreeNodes(modalTree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });

  drawerTree = drawerHarness.renderTree(drawerProps);
  assert.equal(patchCalls.length, 1);
  assert.equal(patchCalls[0].batchId, "b1");
  assert.equal(
    collectTreeNodes(drawerTree, (n) => typeof n.type === "function" && n.props?.batch?.id === "b1").length,
    0,
    "EditBatchModal should close after 200 OK"
  );

  const updatedDrawerHtml = renderToStaticMarkup(drawerTree);
  assert.ok(updatedDrawerHtml.includes("B1-REV"));
  assert.ok(updatedDrawerHtml.includes("₹12.50"));
  assert.equal(itemUpdates.length, 1);
  assert.equal(itemUpdates[0].batches[0].batch_number, "B1-REV");
  assert.equal(itemUpdates[0].batches[0].purchase_price_paise, 1250);
});

// =========================================================================
// Phase 8: Tab 3 (History) Ledger, Grouped View & Deduction Reversal UI
// =========================================================================

await check("TC-8.1: Phase 8 components obey line budgets, SSOT registrations, ergonomics, and palette/brand hygiene", () => {
  const files = [
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    "components/dashboard/inventory/ReverseDeductionModal.tsx",
    "components/dashboard/inventory/DrawerTransactionsTab.tsx",
  ];
  const ssotSrc = fs.readFileSync(
    path.join(root, "scripts/test_subdomain_config_ssot.mjs"),
    "utf8"
  );
  const brandSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_BRAND_SCOPED_FILES"),
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES")
  );
  const paletteSection = ssotSrc.slice(
    ssotSrc.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES"),
    ssotSrc.indexOf("const HARDCODED_PALETTE_RE")
  );

  for (const rel of files) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    const lineCount = src.split("\n").length;
    assert.ok(lineCount < 450, `${rel} has ${lineCount} lines (expected < 450)`);
    assert.ok(brandSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_BRAND_SCOPED_FILES`);
    assert.ok(paletteSection.includes(`"${rel}"`), `${rel} missing from SUBDOMAIN_PALETTE_STRICT_FILES`);
    assert.equal(src.match(/(emerald-|teal-|cyan-|sky-|blue-|indigo-)/), null, `${rel} uses disallowed palette`);
    assert.equal(src.match(/#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/), null, `${rel} uses raw hex`);
    assert.equal(src.match(/(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i), null, `${rel} hardcodes brand`);
    assert.equal(/\bconsole\.(log|warn)\s*\(/.test(src), false, `${rel} calls console.log/warn`);
  }

  for (const rel of [
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    "components/dashboard/inventory/ReverseDeductionModal.tsx",
  ]) {
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(src.includes("h-10"), `${rel} missing h-10 input ergonomics`);
    assert.ok(src.includes("rounded-xl"), `${rel} missing rounded-xl input ergonomics`);
  }
});

function getHistoryFilterPopover(tree) {
  return collectTreeNodes(
    tree,
    (n) => typeof n.type === "function" && Array.isArray(n.props?.sections)
  )[0];
}

await check("TC-8.2: InventoryHistoryTab renders Linear view, reversal badges, child return linkage, semantic deltas, and canDispatch RBAC", async () => {
  const sampleLedger = [
    {
      id: "tx-disp-active",
      item_id: "item-1",
      item_name: "Paracetamol 500mg",
      item_unit: "Strip",
      batch_id: "b-1",
      batch_number: "B-1",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-10",
      balance_after_batch: "40",
      reason: "OPD issue",
      reference_number: "RX-101",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "0",
      net_quantity_delta: "-10",
      reversal_status: "ACTIVE",
      child_reversal_ids: [],
      created_at: "2026-06-01T10:00:00Z",
    },
    {
      id: "tx-disp-partial",
      item_id: "item-1",
      item_name: "Amoxicillin 500mg",
      item_unit: "Strip",
      batch_id: "b-2",
      batch_number: "B-2",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-10",
      balance_after_batch: "14",
      reason: "OPD partial",
      reference_number: "RX-102",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "4",
      net_quantity_delta: "-6",
      reversal_status: "PARTIALLY_REVERSED",
      child_reversal_ids: ["ret-partial-1"],
      created_at: "2026-06-01T09:30:00Z",
    },
    {
      id: "tx-disp-rev",
      item_id: "item-2",
      item_name: "Cefixime 200mg",
      item_unit: "Strip",
      batch_id: "b-3",
      batch_number: "B-3",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-8",
      balance_after_batch: "20",
      reason: "Cancelled Rx",
      reference_number: "RX-103",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "8",
      net_quantity_delta: "0",
      reversal_status: "REVERSED",
      child_reversal_ids: ["ret-1"],
      created_at: "2026-06-01T09:00:00Z",
    },
    {
      id: "ret-1",
      item_id: "item-2",
      item_name: "Cefixime 200mg",
      item_unit: "Strip",
      batch_id: "b-3",
      batch_number: "B-3",
      transaction_type: "STOCK_RETURN",
      quantity_delta: "8",
      balance_after_batch: "28",
      reason: "Patient order cancelled",
      parent_transaction_id: "tx-disp-rev",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      created_at: "2026-06-01T09:05:00Z",
    },
    {
      id: "tx-rec-1",
      item_id: "item-1",
      item_name: "Paracetamol 500mg",
      item_unit: "Strip",
      batch_id: "b-1",
      batch_number: "B-1",
      transaction_type: "STOCK_RECEIVED",
      quantity_delta: "20",
      balance_after_batch: "50",
      performed_by_type: "doctor",
      performed_by_id: "doc-1",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-06-01T08:00:00Z",
    },
    {
      id: "tx-exp-1",
      item_id: "item-3",
      item_name: "Old Gel",
      item_unit: "Tube",
      batch_id: "b-4",
      batch_number: "B-4",
      transaction_type: "EXPIRED_STOCK",
      quantity_delta: "-3",
      balance_after_batch: "0",
      performed_by_type: "doctor",
      performed_by_id: "doc-1",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-06-01T07:00:00Z",
    },
  ];

  for (const canDispatch of [true, false]) {
    const { renderTree } = createStatefulComponentHarness(
      "components/dashboard/inventory/InventoryHistoryTab.tsx",
      {
        getInventoryTransactions: async () => ({
          items: sampleLedger,
          total: sampleLedger.length,
          page: 1,
          page_size: 25,
        }),
        listStaff: async () => [],
      }
    );
    const props = { canDispatch };
    let tree = renderTree(props);
    await flushMicrotasks();
    tree = renderTree(props);

    const popNode = getHistoryFilterPopover(tree);
    assert.equal(popNode?.props?.sections?.find((s) => s.id === "view-mode")?.value, "linear");

    const html = renderToStaticMarkup(tree);
    assert.ok(html.includes("text-brand-700"));
    assert.ok(html.includes("text-rose-700"));
    assert.ok(html.includes("Updated · Net −6"));
    assert.ok(html.includes("bg-amber-50 text-amber-800 border-amber-200"));
    assert.ok(html.includes("Reversed"));
    assert.ok(html.includes("bg-slate-100 text-slate-700 border-slate-200"));
    assert.ok(html.includes("ret-1"));
    assert.ok(html.includes("tx-disp-rev"));
    const plainText = html.replace(/<[^>]+>/g, "");
    assert.ok(plainText.includes("+20 Strip"));
    assert.ok(plainText.includes("-3 Tube"));

    const reverseBtns = collectTreeNodes(
      tree,
      (n) => n.type === "button" && extractTreeText(n).includes("Edit / Reverse")
    );
    if (canDispatch) {
      assert.equal(reverseBtns.length, 2, "Only ACTIVE and PARTIALLY_REVERSED rows show Edit / Reverse");
    } else {
      assert.equal(reverseBtns.length, 0, "canDispatch=false must omit all Edit / Reverse buttons");
    }
  }
});

await check("TC-8.3: InventoryHistoryTab Grouped view collapses dispatch groups, keeps standalone inline, and gates expanded actions", async () => {
  const groupedLedger = [
    {
      id: "g1-row-1",
      item_id: "item-1",
      item_name: "Amoxicillin 500mg",
      item_unit: "Strip",
      batch_id: "b-1",
      batch_number: "B-1",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-10",
      balance_after_batch: "20",
      reason: "OPD issue",
      reference_number: "RX-204",
      dispatch_group_id: "grp-1",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "4",
      net_quantity_delta: "-6",
      reversal_status: "PARTIALLY_REVERSED",
      created_at: "2026-06-02T10:00:00Z",
    },
    {
      id: "g1-row-2",
      item_id: "item-2",
      item_name: "Paracetamol 500mg",
      item_unit: "Strip",
      batch_id: "b-2",
      batch_number: "B-2",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-5",
      balance_after_batch: "15",
      reason: "OPD issue",
      reference_number: "RX-204",
      dispatch_group_id: "grp-1",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "0",
      net_quantity_delta: "-5",
      reversal_status: "ACTIVE",
      created_at: "2026-06-02T10:00:00Z",
    },
    {
      id: "g2-row-1",
      item_id: "item-3",
      item_name: "Azithromycin",
      item_unit: "Strip",
      batch_id: "b-3",
      batch_number: "B-3",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-8",
      balance_after_batch: "8",
      reason: "Cancelled Rx",
      reference_number: "RX-205",
      dispatch_group_id: "grp-2",
      performed_by_type: "staff",
      performed_by_id: "staff-1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      reversed_quantity: "8",
      net_quantity_delta: "0",
      reversal_status: "REVERSED",
      created_at: "2026-06-02T09:00:00Z",
    },
    {
      id: "standalone-rec",
      item_id: "item-4",
      item_name: "Gloves",
      item_unit: "Pair",
      batch_id: "b-4",
      batch_number: "B-4",
      transaction_type: "STOCK_RECEIVED",
      quantity_delta: "50",
      balance_after_batch: "50",
      dispatch_group_id: null,
      performed_by_type: "doctor",
      performed_by_id: "doc-1",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-06-02T08:00:00Z",
    },
    {
      id: "standalone-exp",
      item_id: "item-5",
      item_name: "Saline",
      item_unit: "Bottle",
      batch_id: "b-5",
      batch_number: "B-5",
      transaction_type: "EXPIRED_STOCK",
      quantity_delta: "-2",
      balance_after_batch: "0",
      dispatch_group_id: null,
      performed_by_type: "doctor",
      performed_by_id: "doc-1",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-06-02T07:00:00Z",
    },
  ];

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    {
      getInventoryTransactions: async () => ({
        items: groupedLedger,
        total: groupedLedger.length,
        page: 1,
        page_size: 25,
      }),
      listStaff: async () => [],
    }
  );

  const props = { canDispatch: true };
  let tree = renderTree(props);
  await flushMicrotasks();
  tree = renderTree(props);

  const viewModeSection = getHistoryFilterPopover(tree).props.sections.find((s) => s.id === "view-mode");
  viewModeSection.onChange("grouped");
  tree = renderTree(props);

  const collapsedHtml = renderToStaticMarkup(tree);
  assert.ok(collapsedHtml.includes("15 dispatched"));
  assert.ok(collapsedHtml.includes("4 reversed"));
  assert.ok(collapsedHtml.includes("11 net"));
  assert.ok(collapsedHtml.includes("RX-204"));
  assert.ok(collapsedHtml.includes("OPD issue"));
  assert.ok(collapsedHtml.includes("Asha (Pharmacist)"));
  assert.ok(collapsedHtml.includes("Updated · Net −11"));
  assert.ok(collapsedHtml.includes("Reversed"));
  assert.ok(collapsedHtml.includes("Gloves"), "Standalone STOCK_RECEIVED rendered inline");
  assert.ok(collapsedHtml.includes("Saline"), "Standalone EXPIRED_STOCK rendered inline");
  assert.equal(collapsedHtml.includes("B-1"), false, "Collapsed grp-1 hides per-batch child rows");

  const groupCards = collectTreeNodes(
    tree,
    (n) => n.type === "button" && typeof n.props?.["aria-expanded"] === "boolean" && extractTreeText(n).includes("Dispatch Group")
  );
  assert.equal(groupCards.length, 2);
  assert.equal(groupCards[0].props["aria-expanded"], false);

  groupCards[0].props.onClick();
  tree = renderTree(props);

  const expandedHtml = renderToStaticMarkup(tree);
  const expandedText = expandedHtml.replace(/<[^>]+>/g, "");
  assert.ok(expandedText.includes("Batch: B-1"));
  assert.ok(expandedText.includes("Batch: B-2"));
  const reverseBtns = collectTreeNodes(
    tree,
    (n) => n.type === "button" && extractTreeText(n).includes("Edit / Reverse")
  );
  assert.equal(reverseBtns.length, 2);

  // P8-LOW-2: expand REVERSED group grp-2 -> B-3 visible, zero extra Edit / Reverse buttons
  const groupCardsAfterG1 = collectTreeNodes(
    tree,
    (n) => n.type === "button" && typeof n.props?.["aria-expanded"] === "boolean" && extractTreeText(n).includes("Dispatch Group")
  );
  groupCardsAfterG1[1].props.onClick();
  tree = renderTree(props);
  const expandedWithReversedHtml = renderToStaticMarkup(tree);
  assert.ok(expandedWithReversedHtml.replace(/<[^>]+>/g, "").includes("Batch: B-3"));
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "button" && extractTreeText(n).includes("Edit / Reverse")).length,
    2
  );

  // P8-LOW-2: canDispatch={false} hides Edit / Reverse inside expanded grouped rows
  const readOnlyHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    {
      getInventoryTransactions: async () => ({
        items: groupedLedger,
        total: groupedLedger.length,
        page: 1,
        page_size: 25,
      }),
      listStaff: async () => [],
    }
  );
  let roTree = readOnlyHarness.renderTree({ canDispatch: false });
  await flushMicrotasks();
  roTree = readOnlyHarness.renderTree({ canDispatch: false });
  getHistoryFilterPopover(roTree).props.sections.find((s) => s.id === "view-mode").onChange("grouped");
  roTree = readOnlyHarness.renderTree({ canDispatch: false });
  collectTreeNodes(roTree, (n) => n.type === "button" && typeof n.props?.["aria-expanded"] === "boolean" && extractTreeText(n).includes("Dispatch Group"))[0].props.onClick();
  roTree = readOnlyHarness.renderTree({ canDispatch: false });
  const roExpandedHtml = renderToStaticMarkup(roTree);
  const roExpandedText = roExpandedHtml.replace(/<[^>]+>/g, "");
  assert.ok(roExpandedText.includes("Batch: B-1"));
  assert.ok(roExpandedText.includes("Batch: B-2"));
  assert.equal(
    collectTreeNodes(roTree, (n) => n.type === "button" && extractTreeText(n).includes("Edit / Reverse")).length,
    0
  );

  // P8-MED-1: Grouped view under direction="returns" renders STOCK_RETURN rows inline without "Dispatch Group (0 items)"
  const returnsOnlyHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    {
      getInventoryTransactions: async () => ({
        items: [
          {
            id: "ret-grp-1",
            item_id: "item-1",
            item_name: "Amoxicillin 500mg",
            item_unit: "Strip",
            batch_id: "b-1",
            batch_number: "B-1",
            transaction_type: "STOCK_RETURN",
            quantity_delta: "4",
            balance_after_batch: "24",
            reason: "Returned at counter",
            reference_number: "RX-204",
            dispatch_group_id: "grp-1",
            parent_transaction_id: "g1-row-1",
            performed_by_type: "staff",
            performed_by_id: "staff-1",
            performed_by_name: "Asha",
            performed_by_role: "Pharmacist",
            created_at: "2026-06-02T10:05:00Z",
          },
        ],
        total: 1,
        page: 1,
        page_size: 25,
      }),
      listStaff: async () => [],
    }
  );
  let retTree = returnsOnlyHarness.renderTree({ canDispatch: true });
  await flushMicrotasks();
  retTree = returnsOnlyHarness.renderTree({ canDispatch: true });
  getHistoryFilterPopover(retTree).props.sections.find((s) => s.id === "view-mode").onChange("grouped");
  retTree = returnsOnlyHarness.renderTree({ canDispatch: true });
  const retHtml = renderToStaticMarkup(retTree);
  assert.equal(retHtml.includes("Dispatch Group (0 items)"), false);
  assert.equal(retHtml.includes("0 dispatched"), false);
  assert.ok(retHtml.includes("Return for dispatch: g1-row-1"));
});

await check("TC-8.4: InventoryHistoryTab exercises direction pills, search/date/actor filters, listStaff failure resilience, pagination, and refreshSignal", async () => {
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  const scheduled = [];
  globalThis.setTimeout = (cb) => {
    scheduled.push(cb);
    return scheduled.length;
  };
  globalThis.clearTimeout = () => {};

  try {
    const ownerDoc = {
      id: "doc-owner-1",
      full_name: "Dr. Meera",
      role: "Clinic Admin",
      user_type: "doctor",
      onboarding_completed: true,
      auth_provider: "email",
    };
    const staff1 = { id: "staff-1", full_name: "Asha", role: "Pharmacist" };
    const staff2 = { id: "staff-2", full_name: "Ravi", role: "Receptionist" };

    const apiCalls = [];
    const h1 = createStatefulComponentHarness(
      "components/dashboard/inventory/InventoryHistoryTab.tsx",
      {
        listStaff: async () => [staff1, staff2],
        getInventoryTransactions: async (params) => {
          apiCalls.push(params);
          return {
            items: [
              {
                id: `tx-page-${params.page}`,
                item_id: "item-1",
                item_name: "Item 1",
                item_unit: "Strip",
                batch_id: "b-1",
                batch_number: "B-1",
                transaction_type: "STOCK_RECEIVED",
                quantity_delta: "10",
                balance_after_batch: "10",
                performed_by_type: "doctor",
                performed_by_id: "doc-owner-1",
                performed_by_name: "Dr. Meera",
                created_at: "2026-06-01T10:00:00Z",
              },
            ],
            total: 40,
            page: params.page ?? 1,
            page_size: 25,
          };
        },
      }
    );

    let props = { doctor: ownerDoc, canDispatch: true, refreshSignal: 0 };
    let tree = h1.renderTree(props);
    await flushMicrotasks();
    tree = h1.renderTree(props);

    const actorHtml = renderToStaticMarkup(tree);
    assert.ok(actorHtml.includes("Dr. Meera (Clinic Admin)"));
    assert.ok(actorHtml.includes("Asha (Pharmacist)"));
    assert.ok(actorHtml.includes("Ravi (Receptionist)"));
    assert.equal(apiCalls[0].direction, "all");
    assert.equal(apiCalls[0].page, 1);

    // Go to page 2 via InventoryPaginationBar
    const pagNode = collectTreeNodes(
      tree,
      (n) => typeof n.type === "function" && typeof n.props?.onPageChange === "function"
    )[0];
    const pagTree = pagNode.type(pagNode.props);
    collectTreeNodes(
      pagTree,
      (n) => n.type === "button" && n.props?.["aria-label"] === "Next page"
    )[0].props.onClick();
    tree = h1.renderTree(props);
    await flushMicrotasks();
    tree = h1.renderTree(props);
    assert.equal(apiCalls[apiCalls.length - 1].page, 2);

    // Cycle movement filters via SearchFilterPopover (resets page to 1)
    for (const dirVal of ["dispatched", "added", "returns", "adjustments", "all"]) {
      getHistoryFilterPopover(tree).props.sections.find((s) => s.id === "movement").onChange(dirVal);
      tree = h1.renderTree(props);
      await flushMicrotasks();
      tree = h1.renderTree(props);
    }
    const directionsSeen = apiCalls.map((c) => c.direction);
    for (const expectedDir of ["all", "dispatched", "added", "returns", "adjustments"]) {
      assert.ok(directionsSeen.includes(expectedDir), `Missing direction ${expectedDir}`);
    }
    assert.equal(apiCalls[apiCalls.length - 1].page, 1);

    // Enter search, date_from, date_to, actor
    getHistoryFilterPopover(tree).props.onSearchChange("RX-90");
    tree = h1.renderTree(props);
    while (scheduled.length > 0) scheduled.shift()();
    tree = h1.renderTree(props);
    await flushMicrotasks();

    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "history-date-from")[0].props.onChange({
      target: { value: "2026-05-01" },
    });
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "history-date-to")[0].props.onChange({
      target: { value: "2026-05-31" },
    });
    const footerTree = getHistoryFilterPopover(tree).props.footer(() => {});
    collectTreeNodes(footerTree, (n) => n.type === "select" && n.props?.id === "history-actor-filter")[0].props.onChange({
      target: { value: "staff-1" },
    });
    tree = h1.renderTree(props);
    await flushMicrotasks();
    tree = h1.renderTree(props);

    const lastFilterCall = apiCalls[apiCalls.length - 1];
    assert.equal(lastFilterCall.search, "RX-90");
    assert.equal(lastFilterCall.date_from, "2026-05-01");
    assert.equal(lastFilterCall.date_to, "2026-05-31");
    assert.equal(lastFilterCall.performed_by_id, "staff-1");
    assert.equal(lastFilterCall.page, 1);

    // Increment refreshSignal
    const callsBeforeRefresh = apiCalls.length;
    props = { ...props, refreshSignal: 1 };
    tree = h1.renderTree(props);
    await flushMicrotasks();
    assert.ok(apiCalls.length > callsBeforeRefresh, "refreshSignal increment must trigger re-fetch");

    // Verify resilience when listStaff fails with HTTP 500
    const errCalls = [];
    const hErr = createStatefulComponentHarness(
      "components/dashboard/inventory/InventoryHistoryTab.tsx",
      {
        listStaff: async () => {
          throw new Error("HTTP 500 Internal Server Error");
        },
        getInventoryTransactions: async (params) => {
          errCalls.push(params);
          return { items: [], total: 0, page: 1, page_size: 25 };
        },
      }
    );
    let errTree = hErr.renderTree({ doctor: ownerDoc, canDispatch: false, refreshSignal: 0 });
    await flushMicrotasks();
    errTree = hErr.renderTree({ doctor: ownerDoc, canDispatch: false, refreshSignal: 0 });
    assert.equal(errCalls.length, 1);
    const errHtml = renderToStaticMarkup(errTree);
    assert.equal(errHtml.includes("HTTP 500"), false, "listStaff failure must not block ledger with error banner");
    assert.ok(errHtml.includes("No transactions found"));
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
  }
});

await check("TC-8.5: ReverseDeductionModal renders context, Full Reverse vs Correct Actual Qty live previews, and validation bounds", async () => {
  let apiCalled = 0;
  const tx = {
    id: "tx-rev-modal-1",
    item_id: "item-amox",
    item_name: "Amoxicillin 500mg",
    item_unit: "Strip",
    batch_id: "b-42",
    batch_number: "B-42",
    transaction_type: "STOCK_DISPATCHED",
    quantity_delta: "-10",
    reversed_quantity: "4",
    net_quantity_delta: "-6",
    balance_after_batch: "14",
    performed_by_type: "staff",
    performed_by_id: "staff-1",
    performed_by_name: "Asha",
    created_at: "2026-06-01T10:00:00Z",
  };

  const { renderTree } = createStatefulComponentHarness(
    "components/dashboard/inventory/ReverseDeductionModal.tsx",
    {
      reverseInventoryTransaction: async () => {
        apiCalled += 1;
        return null;
      },
    }
  );
  const props = { isOpen: true, onClose: () => {}, transaction: tx, onSuccess: () => {} };
  let tree = renderTree(props);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "form")[0].props.noValidate,
    true,
    "ReverseDeductionModal form must set noValidate so inline StatusBanner handles invalid numbers"
  );
  const initHtml = renderToStaticMarkup(tree);
  assert.ok(initHtml.includes("Amoxicillin 500mg"));
  assert.ok(initHtml.includes("B-42"));
  assert.ok(initHtml.includes("10 Strip"));
  assert.ok(initHtml.includes("4 Strip"));
  assert.ok(initHtml.includes("6 Strip"));
  assert.ok(initHtml.includes("Returns +6 Strip to B-42"));

  // Blank/whitespace Reason blocks submit
  await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  tree = renderTree(props);
  assert.equal(apiCalled, 0);
  assert.ok(renderToStaticMarkup(tree).includes("Reason is required"));

  // Switch to Correct Actual Qty
  collectTreeNodes(
    tree,
    (n) => n.type === "button" && extractTreeText(n).includes("Correct Actual Qty")
  )[0].props.onClick();
  tree = renderTree(props);

  // Enter "2" -> returns +4
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "reverse-actual-qty")[0].props.onChange({
    target: { value: "2" },
  });
  tree = renderTree(props);
  assert.ok(renderToStaticMarkup(tree).includes("Returns +4 Strip to B-42"));

  // Enter "1.5" -> returns +4.5
  collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "reverse-actual-qty")[0].props.onChange({
    target: { value: "1.5" },
  });
  tree = renderTree(props);
  assert.ok(renderToStaticMarkup(tree).includes("Returns +4.5 Strip to B-42"));

  // Click quick reason chip
  collectTreeNodes(
    tree,
    (n) => n.type === "button" && extractTreeText(n).includes("Wrong quantity entered")
  )[0].props.onClick();
  tree = renderTree(props);
  assert.equal(
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "reverse-reason")[0].props.value,
    "Wrong quantity entered"
  );

  // Test invalid actual qty bounds before API call
  for (const invalidQty of ["6", "8", "-1", "1.2345", "", "abc"]) {
    collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "reverse-actual-qty")[0].props.onChange({
      target: { value: invalidQty },
    });
    tree = renderTree(props);
    await collectTreeNodes(tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
    tree = renderTree(props);
    assert.equal(apiCalled, 0, `Invalid qty "${invalidQty}" must block API call`);
    const errBanner = collectTreeNodes(tree, (n) => n.props?.variant === "error")[0];
    assert.ok(errBanner, `Expected inline validation error for "${invalidQty}"`);
  }
});

await check("TC-8.6: ReverseDeductionModal submits Idempotency-Key, guards double-submit, preserves context on 409, and refreshes InventoryHistoryTab", async () => {
  const initialTx = {
    id: "tx-flow-1",
    item_id: "item-1",
    item_name: "Amoxicillin 500mg",
    item_unit: "Strip",
    batch_id: "b-42",
    batch_number: "B-42",
    transaction_type: "STOCK_DISPATCHED",
    quantity_delta: "-10",
    reversed_quantity: "4",
    net_quantity_delta: "-6",
    reversal_status: "PARTIALLY_REVERSED",
    balance_after_batch: "14",
    performed_by_type: "staff",
    performed_by_id: "staff-1",
    performed_by_name: "Asha",
    performed_by_role: "Pharmacist",
    created_at: "2026-06-01T10:00:00Z",
  };
  const updatedTx = {
    ...initialTx,
    reversed_quantity: "8",
    net_quantity_delta: "-2",
    reversal_status: "PARTIALLY_REVERSED",
    child_reversal_ids: ["ret-new-1"],
  };
  const childReturnTx = {
    id: "ret-new-1",
    item_id: "item-1",
    item_name: "Amoxicillin 500mg",
    item_unit: "Strip",
    batch_id: "b-42",
    batch_number: "B-42",
    transaction_type: "STOCK_RETURN",
    quantity_delta: "4",
    balance_after_batch: "18",
    reason: "Corrected dispense",
    parent_transaction_id: "tx-flow-1",
    performed_by_type: "staff",
    performed_by_id: "staff-1",
    performed_by_name: "Asha",
    performed_by_role: "Pharmacist",
    created_at: "2026-06-01T10:05:00Z",
  };

  let ledgerState = [initialTx];
  const historyHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    {
      getInventoryTransactions: async () => ({
        items: ledgerState,
        total: ledgerState.length,
        page: 1,
        page_size: 25,
      }),
      listStaff: async () => [],
    }
  );
  const histProps = { canDispatch: true };
  let histTree = historyHarness.renderTree(histProps);
  await flushMicrotasks();
  histTree = historyHarness.renderTree(histProps);

  // Open ReverseDeductionModal via Edit / Reverse button
  collectTreeNodes(
    histTree,
    (n) => n.type === "button" && extractTreeText(n).includes("Edit / Reverse")
  )[0].props.onClick();
  histTree = historyHarness.renderTree(histProps);

  const modalNode = collectTreeNodes(
    histTree,
    (n) => typeof n.type === "function" && n.props?.transaction?.id === "tx-flow-1" && n.props?.isOpen
  )[0];
  assert.ok(modalNode, "Expected ReverseDeductionModal to open for tx-flow-1");

  // (a) 409 Conflict preserves context and keeps modal open
  let modalClosedOn409 = false;
  const revCalls = [];
  let resolveSecondSubmit;
  let phase = "409";

  const modalHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/ReverseDeductionModal.tsx",
    {
      reverseInventoryTransaction: async (txId, payload, idemKey) => {
        revCalls.push({ txId, payload, idemKey });
        if (phase === "409") {
          throw new Error("Cannot reverse more than remaining net quantity");
        }
        return await new Promise((res) => { resolveSecondSubmit = res; });
      },
    },
    {
      "./inventoryConstants": {
        ...constantsMod,
        generateIdempotencyKey: () => "idem-rev-ui-1",
      },
    }
  );

  const mProps = {
    ...modalNode.props,
    onClose: () => {
      modalClosedOn409 = true;
      modalNode.props.onClose();
    },
  };

  let modalTree = modalHarness.renderTree(mProps);
  collectTreeNodes(
    modalTree,
    (n) => n.type === "button" && extractTreeText(n).includes("Correct Actual Qty")
  )[0].props.onClick();
  modalTree = modalHarness.renderTree(mProps);
  collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "reverse-actual-qty")[0].props.onChange({
    target: { value: "2" },
  });
  collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "reverse-reason")[0].props.onChange({
    target: { value: "Corrected dispense" },
  });
  modalTree = modalHarness.renderTree(mProps);

  await collectTreeNodes(modalTree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault: () => {} });
  modalTree = modalHarness.renderTree(mProps);

  assert.equal(modalClosedOn409, false);
  const banner409 = collectTreeNodes(modalTree, (n) => n.props?.variant === "error")[0];
  assert.equal(banner409?.props?.message, "Cannot reverse more than remaining net quantity");
  assert.equal(
    collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "reverse-actual-qty")[0].props.value,
    "2"
  );
  assert.equal(
    collectTreeNodes(modalTree, (n) => n.type === "input" && n.props?.id === "reverse-reason")[0].props.value,
    "Corrected dispense"
  );

  // (b) Double-submit guard and 200 OK refresh
  phase = "200";
  const form = collectTreeNodes(modalTree, (n) => n.type === "form")[0];
  const p1 = form.props.onSubmit({ preventDefault: () => {} });
  modalTree = modalHarness.renderTree(mProps);
  assert.equal(
    collectTreeNodes(modalTree, (n) => n.type === "button" && n.props?.type === "submit")[0].props.disabled,
    true
  );
  const p2 = form.props.onSubmit({ preventDefault: () => {} });
  assert.equal(revCalls.length, 2, "Only 1 call for 409 + 1 call for in-flight 200");
  assert.equal(revCalls[1].txId, "tx-flow-1");
  assert.deepEqual(revCalls[1].payload, { return_quantity: 4, reason: "Corrected dispense" });
  assert.equal(revCalls[1].idemKey, "idem-rev-ui-1");

  ledgerState = [childReturnTx, updatedTx];
  resolveSecondSubmit({
    item: sampleItem,
    batch: sampleBatches[0],
    reversal_transaction: childReturnTx,
    original_transaction: updatedTx,
  });
  await Promise.all([p1, p2]);
  await flushMicrotasks();

  histTree = historyHarness.renderTree(histProps);
  await flushMicrotasks();
  histTree = historyHarness.renderTree(histProps);

  const closedModalNodes = collectTreeNodes(
    histTree,
    (n) => typeof n.type === "function" && n.props?.isOpen === true
  );
  assert.equal(closedModalNodes.length, 0, "Modal must close after 200 OK");
  const refreshedHtml = renderToStaticMarkup(histTree);
  assert.ok(refreshedHtml.includes("Updated · Net −2"));
  assert.ok(refreshedHtml.includes("ret-new-1"));
  assert.ok(refreshedHtml.replace(/<[^>]+>/g, "").includes("+4 Strip"));
});

await check("TC-8.7: DrawerTransactionsTab displays performed_by_role and reversal_status badges without regressions", () => {
  const detailSample = { ...sampleItem, unit: "Strip", batches: sampleBatches };
  const txs = [
    {
      id: "dtx-1",
      item_id: sampleItem.id,
      batch_id: "b1",
      batch_number: "B1",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-10",
      reversed_quantity: "0",
      net_quantity_delta: "-10",
      reversal_status: "ACTIVE",
      balance_after_batch: "40",
      performed_by_type: "staff",
      performed_by_id: "s1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      created_at: "2026-06-01T10:00:00Z",
    },
    {
      id: "dtx-2",
      item_id: sampleItem.id,
      batch_id: "b1",
      batch_number: "B1",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-10",
      reversed_quantity: "4",
      net_quantity_delta: "-6",
      reversal_status: "PARTIALLY_REVERSED",
      balance_after_batch: "44",
      performed_by_type: "staff",
      performed_by_id: "s1",
      performed_by_name: "Asha",
      performed_by_role: "Pharmacist",
      created_at: "2026-06-01T09:30:00Z",
    },
    {
      id: "dtx-3",
      item_id: sampleItem.id,
      batch_id: "b1",
      batch_number: "B1",
      transaction_type: "STOCK_DISPATCHED",
      quantity_delta: "-5",
      reversed_quantity: "5",
      net_quantity_delta: "0",
      reversal_status: "REVERSED",
      balance_after_batch: "49",
      performed_by_type: "doctor",
      performed_by_id: "d1",
      performed_by_name: "Dr. Owner",
      performed_by_role: "Clinic Admin",
      created_at: "2026-06-01T09:00:00Z",
    },
    {
      id: "dtx-4",
      item_id: sampleItem.id,
      batch_id: "b1",
      batch_number: "B1",
      transaction_type: "STOCK_RECEIVED",
      quantity_delta: "20",
      balance_after_batch: "50",
      performed_by_type: "doctor",
      performed_by_id: "d1",
      performed_by_name: "Dr. Owner",
      created_at: "2026-06-01T08:00:00Z",
    },
    {
      id: "dtx-5",
      item_id: sampleItem.id,
      batch_id: "b1",
      batch_number: "B1",
      transaction_type: "STOCK_RETURN",
      quantity_delta: "4",
      balance_after_batch: "44",
      performed_by_type: "staff",
      performed_by_id: "s1",
      performed_by_name: "Asha",
      created_at: "2026-06-01T09:35:00Z",
    },
    {
      id: "dtx-6",
      item_id: sampleItem.id,
      batch_id: "b2",
      batch_number: "B2",
      transaction_type: "EXPIRED_STOCK",
      quantity_delta: "-3",
      balance_after_batch: "0",
      performed_by_type: "doctor",
      performed_by_id: "d1",
      performed_by_name: "Dr. Owner",
      created_at: "2026-06-01T07:00:00Z",
    },
  ];

  let filterChanged = null;
  let pageChanged = null;
  const html = renderToStaticMarkup(
    React.createElement(drawerTxMod.default, {
      detail: detailSample,
      transactions: txs,
      txLoading: false,
      txTypeFilter: "ALL",
      page: 2,
      pageSize: 25,
      total: 60,
      onChangeTypeFilter: (v) => { filterChanged = v; },
      onPageChange: (p) => { pageChanged = p; },
    })
  );
  assert.ok(html.includes("Pharmacist"));
  assert.ok(html.includes("Clinic Admin"));
  assert.ok(html.includes("Updated · Net −6"));
  assert.ok(html.includes("bg-amber-50 text-amber-800 border-amber-200"));
  assert.ok(html.includes("Reversed"));
  assert.ok(html.includes("bg-slate-100 text-slate-700 border-slate-200"));
  assert.ok(html.includes("text-brand-700"));
  assert.ok(html.includes("text-rose-700"));
  assert.ok(html.includes("+20 Strip"));
  assert.ok(html.includes("-10 Strip"));
  assert.ok(html.includes("Page 2 of 3 (60 entries)"));

  const tree = drawerTxMod.default({
    detail: detailSample,
    transactions: txs,
    txLoading: false,
    txTypeFilter: "ALL",
    page: 2,
    pageSize: 25,
    total: 60,
    onChangeTypeFilter: (v) => { filterChanged = v; },
    onPageChange: (p) => { pageChanged = p; },
  });
  collectTreeNodes(tree, (n) => n.type === "select")[0].props.onChange({ target: { value: "STOCK_DISPATCHED" } });
  collectTreeNodes(tree, (n) => n.type === "button" && extractTreeText(n).includes("Prev"))[0].props.onClick();
  collectTreeNodes(tree, (n) => n.type === "button" && extractTreeText(n).includes("Next"))[0].props.onClick();
  assert.equal(filterChanged, "STOCK_DISPATCHED");
  assert.equal(pageChanged, 3);

  const loadingHtml = renderToStaticMarkup(
    React.createElement(drawerTxMod.default, {
      detail: detailSample,
      transactions: [],
      txLoading: true,
      txTypeFilter: "ALL",
      page: 1,
      pageSize: 25,
      total: 0,
      onChangeTypeFilter: () => {},
      onPageChange: () => {},
    })
  );
  assert.ok(loadingHtml.includes("Loading ledger..."));

  const emptyHtml = renderToStaticMarkup(
    React.createElement(drawerTxMod.default, {
      detail: detailSample,
      transactions: [],
      txLoading: false,
      txTypeFilter: "ALL",
      page: 1,
      pageSize: 25,
      total: 0,
      onChangeTypeFilter: () => {},
      onPageChange: () => {},
    })
  );
  assert.ok(emptyHtml.includes("No transactions found"));
});

function createPhase9InventoryHarness(apiOverrides = {}, extraMocks = {}) {
  const captured = {
    summaryBarProps: null,
    filterPopoverProps: null,
    dispatchTableProps: null,
    selectionBarProps: null,
    dispatchDetailsProps: null,
    dispatchModalProps: null,
    stockIntakeProps: null,
    historyTabProps: null,
    addItemModalProps: null,
    addStockModalProps: null,
    adjustModalProps: null,
    drawerProps: null,
    toastProps: null,
    dispatchLoadingStates: [],
    mounted: {
      stockIntake: 0,
      addItem: 0,
      addStock: 0,
      adjustModal: 0,
      selectionBar: 0,
      dispatchDetails: 0,
      dispatchModal: 0,
      historyTab: 0,
    },
  };

  const resetCaptureCounts = () => {
    for (const k of Object.keys(captured.mounted)) captured.mounted[k] = 0;
    captured.filterPopoverProps = null;
    captured.stockIntakeProps = null;
    captured.addItemModalProps = null;
    captured.addStockModalProps = null;
    captured.adjustModalProps = null;
    captured.selectionBarProps = null;
    captured.dispatchDetailsProps = null;
    captured.dispatchModalProps = null;
    captured.historyTabProps = null;
  };

  const stub = (key, propName) => ({
    __esModule: true,
    default: (props) => {
      if (key) captured.mounted[key] += 1;
      if (propName === "dispatchTableProps") {
        captured.dispatchLoadingStates.push(Boolean(props.loading));
      }
      captured[propName] = props;
      return null;
    },
  });

  const SegmentedTabsComp = loadTsx("components/ui/SegmentedTabs.tsx").default;
  const SegmentedTabsWrapper = (props) => SegmentedTabsComp(props);
  const expandSegmentedTabs = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(expandSegmentedTabs);
    if (node.type === SegmentedTabsWrapper) {
      return expandSegmentedTabs(SegmentedTabsComp(node.props));
    }
    if (node.props?.children !== undefined) {
      return {
        ...node,
        props: { ...node.props, children: expandSegmentedTabs(node.props.children) },
      };
    }
    return node;
  };
  const harness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryTab.tsx",
    apiOverrides,
    {
      "@/components/ui/SegmentedTabs": { __esModule: true, default: SegmentedTabsWrapper },
      "./InventorySummaryBar": stub(null, "summaryBarProps"),
      "./InventoryFilterPopover": stub(null, "filterPopoverProps"),
      "./DispatchItemsTable": stub(null, "dispatchTableProps"),
      "./DispatchSelectionBar": stub("selectionBar", "selectionBarProps"),
      "./DispatchDetailsSubview": stub("dispatchDetails", "dispatchDetailsProps"),
      "./DispatchConfirmModal": stub("dispatchModal", "dispatchModalProps"),
      "./StockIntakeTab": stub("stockIntake", "stockIntakeProps"),
      "./InventoryHistoryTab": stub("historyTab", "historyTabProps"),
      "./AddItemModal": stub("addItem", "addItemModalProps"),
      "./AddStockModal": stub("addStock", "addStockModalProps"),
      "./StockAdjustmentModal": stub("adjustModal", "adjustModalProps"),
      "./InventoryItemDrawer": stub(null, "drawerProps"),
      "@/components/ui/Toast": stub(null, "toastProps"),
      ...extraMocks,
    }
  );

  const renderAndFlush = async (props) => {
    resetCaptureCounts();
    let tree = harness.renderTree(props);
    renderToStaticMarkup(tree);
    for (let i = 0; i < 8; i++) await Promise.resolve();
    resetCaptureCounts();
    tree = harness.renderTree(props);
    renderToStaticMarkup(tree);
    return expandSegmentedTabs(tree);
  };

  return { ...harness, captured, renderAndFlush, resetCaptureCounts };
}

await check("TC-9.1: InventoryTab line budget, legacy table retirement, and SSOT/hygiene compliance across final inventory files", () => {
  const retiredName = ["InventoryItems", "Table"].join("");
  const retiredPath = path.join(root, `components/dashboard/inventory/${retiredName}.tsx`);
  assert.equal(fs.existsSync(retiredPath), false, `${retiredName}.tsx must be deleted from disk`);

  const inventoryTabPath = path.join(root, "components/dashboard/inventory/InventoryTab.tsx");
  const inventoryTabSrc = fs.readFileSync(inventoryTabPath, "utf8");
  const inventoryTabLines = inventoryTabSrc.split("\n").length;
  assert.ok(inventoryTabLines < 450, `InventoryTab.tsx must be < 450 lines (got ${inventoryTabLines})`);
  assert.equal(inventoryTabSrc.includes(retiredName), false, "InventoryTab.tsx must have zero references to retired table");

  const ssotScript = fs.readFileSync(path.join(root, "scripts/test_subdomain_config_ssot.mjs"), "utf8");
  assert.equal(ssotScript.includes(retiredName), false, "SSOT script must remove retired table reference");
  const selfScript = fs.readFileSync(path.join(root, "scripts/test_inventory_phase4.mjs"), "utf8");
  assert.equal(selfScript.includes(retiredName), false, "Inventory test script must have zero references to retired table");

  const brandBlockStart = ssotScript.indexOf("const SUBDOMAIN_BRAND_SCOPED_FILES = [");
  const brandBlockEnd = ssotScript.indexOf("const SUBDOMAIN_PALETTE_STRICT_FILES = [");
  const paletteBlockEnd = ssotScript.indexOf("const HARDCODED_PALETTE_RE =");
  const brandBlock = ssotScript.slice(brandBlockStart, brandBlockEnd);
  const paletteBlock = ssotScript.slice(brandBlockEnd, paletteBlockEnd);

  const dirFiles = fs
    .readdirSync(path.join(root, "components/dashboard/inventory"))
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
    .map((f) => `components/dashboard/inventory/${f}`);

  const paletteRe = /(emerald-|teal-|cyan-|sky-|blue-|indigo-)/;
  const hexRe = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/;
  const brandRe = /(GoSmartClinic|GoSmart Clinic|gosmartclinic\.com)/i;

  for (const rel of dirFiles) {
    assert.ok(brandBlock.includes(rel), `${rel} must be in SUBDOMAIN_BRAND_SCOPED_FILES`);
    assert.ok(paletteBlock.includes(rel), `${rel} must be in SUBDOMAIN_PALETTE_STRICT_FILES`);
    const src = fs.readFileSync(path.join(root, rel), "utf8");
    assert.equal(paletteRe.test(src), false, `${rel} contains disallowed palette`);
    assert.equal(hexRe.test(src), false, `${rel} contains raw hex color`);
    assert.equal(brandRe.test(src), false, `${rel} contains hardcoded brand literal`);
    assert.equal(/console\.(log|warn)/.test(src), false, `${rel} must not use console.log/warn`);
  }
});

await check("TC-9.2: Role-based workspace tab visibility, header cleanup, and fail-closed owner/dispatcher RBAC", async () => {
  const contexts = [
    {
      name: "owner",
      doctor: { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" },
      expectTabs: ["Dispatch", "Stock Intake", "History"],
      expectOwner: true,
      expectDispatch: true,
    },
    {
      name: "pharmacist",
      doctor: { id: "staff-ph", full_name: "Asha Pharm", onboarding_completed: true, auth_provider: "email", user_type: "staff", can_manage_inventory: true, role: "Pharmacist", scope: "tenant" },
      expectTabs: ["Dispatch", "History"],
      expectOwner: false,
      expectDispatch: true,
    },
    {
      name: "receptionist",
      doctor: { id: "staff-rec", full_name: "Rita Front", onboarding_completed: true, auth_provider: "email", user_type: "staff", can_manage_inventory: true, role: "Receptionist", scope: "tenant" },
      expectTabs: ["Dispatch", "History"],
      expectOwner: false,
      expectDispatch: false,
    },
    {
      name: "undefined",
      doctor: undefined,
      expectTabs: ["Dispatch", "History"],
      expectOwner: false,
      expectDispatch: false,
    },
    {
      name: "owner_portal",
      doctor: { id: "doc-portal", full_name: "Portal Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "owner_portal" },
      expectTabs: ["Dispatch", "History"],
      expectOwner: false,
      expectDispatch: false,
    },
  ];

  for (const ctx of contexts) {
    const h = createPhase9InventoryHarness();
    const tree = await h.renderAndFlush({ doctor: ctx.doctor });
    try {
      const tabButtons = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab");
      assert.deepEqual(
        tabButtons.map((b) => extractTreeText(b).trim()),
        ctx.expectTabs,
        `${ctx.name}: unexpected workspace tabs`
      );
      const headerButtons = collectTreeNodes(tree, (n) => n.type === "button" && (extractTreeText(n).includes("Add Stock") || extractTreeText(n).includes("Add Item")));
      assert.equal(headerButtons.length, 0, `${ctx.name}: top-header Add Stock/Add Item buttons must be absent`);
      assert.equal(h.captured.drawerProps?.isOwner, ctx.expectOwner, `${ctx.name}: drawer isOwner mismatch`);
      assert.equal(h.captured.dispatchTableProps?.canDispatch, ctx.expectDispatch, `${ctx.name}: dispatchTable canDispatch mismatch`);

      if (ctx.expectOwner) {
        assert.ok(h.captured.mounted.addItem > 0, "Owner mounts AddItemModal");
        assert.ok(h.captured.mounted.addStock > 0, "Owner mounts AddStockModal");
      } else {
        assert.equal(h.captured.mounted.stockIntake, 0, `${ctx.name}: StockIntakeTab must not mount`);
        assert.equal(h.captured.mounted.addItem, 0, `${ctx.name}: AddItemModal must not mount`);
        assert.equal(h.captured.mounted.addStock, 0, `${ctx.name}: AddStockModal must not mount`);
        assert.equal(h.captured.mounted.adjustModal, 0, `${ctx.name}: StockAdjustmentModal must not mount`);
      }

      if (!ctx.expectDispatch) {
        assert.equal(h.captured.mounted.selectionBar, 0, `${ctx.name}: DispatchSelectionBar must not mount`);
        assert.equal(h.captured.mounted.dispatchModal, 0, `${ctx.name}: DispatchConfirmModal must not mount`);
      }

      // Check real DispatchItemsTable RBAC markup as well
      const tableHtml = renderToStaticMarkup(
        React.createElement(dispatchItemsTableMod.default, {
          items: [sampleItem],
          loading: false,
          hasActiveFilters: false,
          showInactive: false,
          canDispatch: ctx.expectDispatch,
          selectedItemIds: [],
          onToggleSelect: () => {},
          onQuickDeduct: () => {},
          onViewItem: () => {},
          onClearFilters: () => {},
        })
      );
      if (ctx.expectDispatch) {
        assert.ok(tableHtml.includes("Increase Sample Item quantity") || tableHtml.includes(`Increase ${sampleItem.name} quantity`));
        assert.ok(tableHtml.includes('aria-pressed="false"'));
      } else {
        assert.equal(tableHtml.includes(`Increase ${sampleItem.name} quantity`), false);
        assert.equal(tableHtml.includes(`Select ${sampleItem.name} for dispatch`), false);
      }
    } finally {
      h.unmount();
    }
  }

  // P9-PERF-001: Read-only non-owner, non-dispatch staff skips fetchAllActiveInventoryItems even when total > 50 or filters applied
  {
    const readOnlyCalls = [];
    const receptionist = {
      id: "staff-rec",
      full_name: "Rita Front",
      onboarding_completed: true,
      auth_provider: "email",
      user_type: "staff",
      can_manage_inventory: true,
      role: "Receptionist",
      scope: "tenant",
    };
    const h = createPhase9InventoryHarness({
      getInventoryItems: async (params = {}) => {
        readOnlyCalls.push(params);
        return { items: [sampleItem], total: 65, page: params.page || 1, page_size: params.page_size || 50 };
      },
    });
    try {
      await h.renderAndFlush({ doctor: receptionist });
      h.captured.filterPopoverProps.onCategoryFilterChange("Medicines");
      await h.renderAndFlush({ doctor: receptionist });
      assert.equal(
        readOnlyCalls.some((c) => c.page_size === 100),
        false,
        "Read-only staff must never run fetchAllActiveInventoryItems()"
      );
    } finally {
      h.unmount();
    }
  }
});

await check("TC-9.3: Guarded tab switching defaults to dispatch and falls back from intake when owner role is lost", async () => {
  const owner = { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" };
  const pharmacist = { id: "staff-ph", full_name: "Asha", onboarding_completed: true, auth_provider: "email", user_type: "staff", can_manage_inventory: true, role: "Pharmacist", scope: "tenant" };

  for (const downgraded of [pharmacist, undefined]) {
    const h = createPhase9InventoryHarness();
    try {
      let tree = await h.renderAndFlush({ doctor: owner });
      const activeDispatchTab = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && n.props["aria-selected"] === true);
      assert.equal(extractTreeText(activeDispatchTab[0]).trim(), "Dispatch");

      const intakeTabBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("Stock Intake"))[0];
      intakeTabBtn.props.onClick();
      tree = await h.renderAndFlush({ doctor: owner });
      assert.equal(h.captured.mounted.stockIntake, 1, "StockIntakeTab mounts when owner selects Stock Intake");

      // Re-render with downgraded/undefined doctor
      tree = await h.renderAndFlush({ doctor: downgraded });
      assert.equal(h.captured.mounted.stockIntake, 0, "StockIntakeTab must immediately unmount on role downgrade");
      assert.equal(h.captured.mounted.addItem, 0, "AddItemModal must unmount on role downgrade");
      assert.equal(h.captured.mounted.addStock, 0, "AddStockModal must unmount on role downgrade");
      assert.equal(h.captured.mounted.adjustModal, 0, "StockAdjustmentModal must unmount on role downgrade");
      assert.ok(h.captured.dispatchTableProps !== null, "DispatchItemsTable must render immediately on fallback");
      const activeAfterFallback = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && n.props["aria-selected"] === true);
      assert.equal(extractTreeText(activeAfterFallback[0]).trim(), "Dispatch");
    } finally {
      h.unmount();
    }
  }

  // P9-PERF-001: Read-only non-owner, non-dispatch staff skips fetchAllActiveInventoryItems even when total > 50 or filters applied
  {
    const readOnlyCalls = [];
    const receptionist = {
      id: "staff-rec",
      full_name: "Rita Front",
      onboarding_completed: true,
      auth_provider: "email",
      user_type: "staff",
      can_manage_inventory: true,
      role: "Receptionist",
      scope: "tenant",
    };
    const h = createPhase9InventoryHarness({
      getInventoryItems: async (params = {}) => {
        readOnlyCalls.push(params);
        return { items: [sampleItem], total: 65, page: params.page || 1, page_size: params.page_size || 50 };
      },
    });
    try {
      await h.renderAndFlush({ doctor: receptionist });
      h.captured.filterPopoverProps.onCategoryFilterChange("Medicines");
      await h.renderAndFlush({ doctor: receptionist });
      assert.equal(
        readOnlyCalls.some((c) => c.page_size === 100),
        false,
        "Read-only staff must never run fetchAllActiveInventoryItems()"
      );
    } finally {
      h.unmount();
    }
  }
});

await check("TC-9.4: Tab 1 (Dispatch) filter, pagination, selection bar, and Quick Deduct isolation", async () => {
  const all60 = Array.from({ length: 60 }, (_, idx) => ({
    ...sampleItem,
    id: `item-${idx + 1}`,
    name: `Medicine ${idx + 1}`,
    usable_quantity: "10",
    is_active: true,
  }));
  const itemCalls = [];
  const timers = [];
  const prevSetTimeout = globalThis.setTimeout;
  const prevClearTimeout = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => {
    const id = timers.length + 1;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const t = timers.find((entry) => entry.id === id);
    if (t) t.cleared = true;
  };

  const h = createPhase9InventoryHarness({
    getInventorySummary: async () => ({
      total_items: 60, inactive_items: 0, total_available_stock: 600, total_expired_stock: 0,
      in_stock_count: 60, low_stock_count: 2, out_of_stock_count: 0, expiring_soon_count: 0,
    }),
    getInventoryItems: async (params = {}) => {
      itemCalls.push(params);
      const p = params.page || 1;
      const ps = params.page_size || 50;
      const start = (p - 1) * ps;
      return { items: all60.slice(start, start + ps), total: all60.length, page: p, page_size: ps };
    },
  });

  const pharmacist = { id: "staff-ph", full_name: "Asha", onboarding_completed: true, auth_provider: "email", user_type: "staff", can_manage_inventory: true, role: "Pharmacist", scope: "tenant" };
  try {
    let tree = await h.renderAndFlush({ doctor: pharmacist });

    // Paginate to page 2
    h.captured.dispatchTableProps.onPageChange(2);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.ok(itemCalls.some((c) => c.page === 2 && c.page_size === 50), "Should request page 2");

    // Toggle KPI resets page to 1 and sets stock_status
    itemCalls.length = 0;
    h.captured.summaryBarProps.onToggleStockStatus("LOW_STOCK");
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.ok(itemCalls.some((c) => c.page === 1 && c.stock_status === "LOW_STOCK"), "KPI toggle must reset page to 1");

    // Paginate to page 2, then category change resets to page 1
    h.captured.dispatchTableProps.onPageChange(2);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    itemCalls.length = 0;
    h.captured.filterPopoverProps.onCategoryFilterChange("Consumables");
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.ok(itemCalls.some((c) => c.page === 1 && c.category === "Consumables"), "Category filter must reset page to 1");

    // Show Inactive toggle
    itemCalls.length = 0;
    h.captured.filterPopoverProps.onShowInactiveChange(true);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.ok(itemCalls.some((c) => c.page === 1 && c.include_inactive === true), "Show Inactive must send include_inactive=true");

    // Debounced search
    itemCalls.length = 0;
    h.captured.filterPopoverProps.onSearchInputChange("Paracetamol");
    tree = await h.renderAndFlush({ doctor: pharmacist });
    const searchTimer = [...timers].reverse().find((t) => !t.cleared && t.ms === 250);
    assert.ok(searchTimer, "Search input must schedule 250ms debounce");
    searchTimer.fn();
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.ok(itemCalls.some((c) => c.page === 1 && c.search === "Paracetamol"), "Debounced search must reset page to 1 and query search");

    // Select 2 items, Quick Deduct 3rd item (cancel + complete) without mutating queue
    h.captured.dispatchTableProps.onToggleSelect(all60[0]);
    h.captured.dispatchTableProps.onToggleSelect(all60[1]);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-1", "item-2"]);

    h.captured.dispatchTableProps.onQuickDeduct(all60[2]);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.equal(h.captured.dispatchModalProps.isOpen, true);
    assert.deepEqual(h.captured.dispatchModalProps.items.map((i) => i.id), ["item-3"]);
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-1", "item-2"]);

    // Cancel Quick Deduct
    h.captured.dispatchModalProps.onClose();
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.equal(h.captured.dispatchModalProps.isOpen, false);
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-1", "item-2"]);

    // Complete Quick Deduct
    h.captured.dispatchTableProps.onQuickDeduct(all60[2]);
    tree = await h.renderAndFlush({ doctor: pharmacist });
    h.captured.dispatchModalProps.onSuccess({ dispatch_group_id: "g-q", items: [all60[2]], transactions: [] });
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-1", "item-2"], "Completing Quick Deduct must preserve 2-item selection queue");

    // Proceed via DispatchSelectionBar -> opens in-screen DispatchDetailsSubview
    h.captured.selectionBarProps.onProceed();
    tree = await h.renderAndFlush({ doctor: pharmacist });
    assert.equal(h.captured.mounted.dispatchDetails, 1);
    assert.deepEqual(h.captured.dispatchDetailsProps.items.map((i) => i.id), ["item-1", "item-2"]);
  } finally {
    globalThis.setTimeout = prevSetTimeout;
    globalThis.clearTimeout = prevClearTimeout;
    h.unmount();
  }
});

await check("TC-9.5: Tab 2 (Stock Intake) owner orchestration, >100 active item pagination, owner modals, and drawer delete lifecycle", async () => {
  const all105 = Array.from({ length: 105 }, (_, idx) => ({
    ...sampleItem,
    id: `active-${idx + 1}`,
    name: `Active Item ${idx + 1}`,
    is_active: true,
  }));
  const detailCalls = [];
  let itemsFetchCount = 0;
  const h = createPhase9InventoryHarness({
    getInventorySummary: async () => ({
      total_items: 105, inactive_items: 0, total_available_stock: 1050, total_expired_stock: 0,
      in_stock_count: 105, low_stock_count: 0, out_of_stock_count: 0, expiring_soon_count: 0,
    }),
    getInventoryItems: async (params = {}) => {
      itemsFetchCount++;
      const p = params.page || 1;
      const ps = params.page_size || 50;
      const start = (p - 1) * ps;
      return { items: all105.slice(start, start + ps), total: all105.length, page: p, page_size: ps };
    },
    getInventoryItem: async (id) => {
      detailCalls.push(id);
      return { ...all105[0], id, batches: sampleBatches };
    },
  });

  const owner = { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" };
  try {
    let tree = await h.renderAndFlush({ doctor: owner });
    const intakeBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("Stock Intake"))[0];
    intakeBtn.props.onClick();
    tree = await h.renderAndFlush({ doctor: owner });

    assert.equal(h.captured.stockIntakeProps.items.length, 105, "StockIntakeTab must receive all 105 paginated active items");
    assert.equal(h.captured.stockIntakeProps.items[104].id, "active-105");

    // Open AddItemModal from StockIntakeTab
    h.captured.stockIntakeProps.onOpenAddItem();
    tree = await h.renderAndFlush({ doctor: owner });
    assert.equal(h.captured.addItemModalProps.isOpen, true);

    // Open Write-off StockAdjustmentModal from StockIntakeTab
    h.captured.stockIntakeProps.onOpenWriteOff(all105[0]);
    tree = await h.renderAndFlush({ doctor: owner });
    assert.deepEqual(detailCalls, ["active-1"]);
    assert.equal(h.captured.adjustModalProps?.isOpen, true);
    assert.equal(h.captured.adjustModalProps?.batches.length, sampleBatches.length);

    // Open drawer on active-1 then trigger onItemDeleted("active-1")
    h.captured.drawerProps.onClose();
    const historyCountBeforeDelete = itemsFetchCount;
    // Switch back to dispatch to click view item
    const dispatchBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("Dispatch"))[0];
    dispatchBtn.props.onClick();
    tree = await h.renderAndFlush({ doctor: owner });
    h.captured.dispatchTableProps.onViewItem(all105[0]);
    tree = await h.renderAndFlush({ doctor: owner });
    assert.equal(h.captured.drawerProps.isOpen, true);
    assert.equal(h.captured.drawerProps.itemId, "active-1");

    h.captured.drawerProps.onItemDeleted("active-1");
    tree = await h.renderAndFlush({ doctor: owner });
    assert.equal(h.captured.drawerProps.isOpen, false);
    assert.ok(itemsFetchCount > historyCountBeforeDelete, "Deleting open drawer item must refresh inventory");
  } finally {
    h.unmount();
  }
});

await check("TC-9.6: Tab 3 (History) orchestration and bidirectional post-mutation silent refresh", async () => {
  let summaryCalls = 0;
  let itemCalls = 0;

  const h = createPhase9InventoryHarness({
    getInventorySummary: async () => {
      summaryCalls++;
      return {
        total_items: 1, inactive_items: 0, total_available_stock: 8, total_expired_stock: 2,
        in_stock_count: 1, low_stock_count: 0, out_of_stock_count: 0, expiring_soon_count: 1,
      };
    },
    getInventoryItems: async () => {
      itemCalls++;
      return { items: [sampleItem], total: 1, page: 1, page_size: 50 };
    },
    getInventoryItem: async (id) => ({ ...sampleItem, id, batches: sampleBatches }),
  });

  const owner = { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" };
  try {
    let tree = await h.renderAndFlush({ doctor: owner });
    // Open drawer on "item-1"
    h.captured.dispatchTableProps.onViewItem(sampleItem);
    tree = await h.renderAndFlush({ doctor: owner });
    assert.equal(h.captured.drawerProps.itemId, "item-1");

    const checkHistoryRefreshSignal = async () => {
      const histTabBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("History"))[0];
      histTabBtn.props.onClick();
      tree = await h.renderAndFlush({ doctor: owner });
      const sig = h.captured.historyTabProps.refreshSignal;
      const dispatchBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("Dispatch"))[0];
      dispatchBtn.props.onClick();
      tree = await h.renderAndFlush({ doctor: owner });
      return sig;
    };

    // (a) DispatchConfirmModal.onSuccess
    h.captured.dispatchLoadingStates.length = 0;
    const prevSummary = summaryCalls;
    const prevItems = itemCalls;
    const prevDrawerSig = h.captured.drawerProps.refreshSignal;
    h.captured.dispatchTableProps.onQuickDeduct(sampleItem);
    tree = await h.renderAndFlush({ doctor: owner });
    h.captured.dispatchModalProps.onSuccess({ dispatch_group_id: "g-1", items: [sampleItem], transactions: [] });
    tree = await h.renderAndFlush({ doctor: owner });
    assert.ok(h.captured.toastProps?.message?.includes("Dispatched"));
    assert.equal(summaryCalls, prevSummary + 1);
    assert.equal(itemCalls, prevItems + 1);
    assert.equal(h.captured.dispatchLoadingStates.includes(true), false, "Post-dispatch refresh must be silent");
    assert.equal(h.captured.drawerProps.refreshSignal, prevDrawerSig + 1);
    assert.equal(await checkHistoryRefreshSignal(), 1);

    // (b) StockIntakeTab.onStockReceived
    const intakeBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("Stock Intake"))[0];
    intakeBtn.props.onClick();
    tree = await h.renderAndFlush({ doctor: owner });
    h.captured.dispatchLoadingStates.length = 0;
    const s2 = summaryCalls;
    const i2 = itemCalls;
    const d2 = h.captured.drawerProps.refreshSignal;
    h.captured.stockIntakeProps.onStockReceived([{ item: sampleItem, batch: sampleBatches[1], transaction: { id: "tx-1" } }]);
    tree = await h.renderAndFlush({ doctor: owner });
    assert.ok(h.captured.toastProps?.message?.includes("Stock received"));
    assert.equal(summaryCalls, s2 + 1);
    assert.equal(itemCalls, i2 + 1);
    assert.equal(h.captured.drawerProps.refreshSignal, d2 + 1);
    assert.equal(await checkHistoryRefreshSignal(), 2);

    // (c) StockAdjustmentModal.onSuccess
    h.captured.drawerProps.onAdjustBatch({ ...sampleItem, batches: sampleBatches }, sampleBatches[1]);
    tree = await h.renderAndFlush({ doctor: owner });
    h.captured.dispatchLoadingStates.length = 0;
    const s3 = summaryCalls;
    const i3 = itemCalls;
    const d3 = h.captured.drawerProps.refreshSignal;
    h.captured.adjustModalProps.onSuccess({ item: sampleItem, batch: sampleBatches[1], transaction: { id: "tx-2" } });
    tree = await h.renderAndFlush({ doctor: owner });
    assert.ok(h.captured.toastProps?.message?.includes("Stock updated"));
    assert.equal(summaryCalls, s3 + 1);
    assert.equal(itemCalls, i3 + 1);
    assert.equal(h.captured.dispatchLoadingStates.includes(true), false, "Post-adjust refresh must be silent");
    assert.equal(h.captured.drawerProps.refreshSignal, d3 + 1);
    assert.equal(await checkHistoryRefreshSignal(), 3);

    // (d) InventoryHistoryTab.onTransactionsUpdated
    const histBtn = collectTreeNodes(tree, (n) => n.type === "button" && n.props?.role === "tab" && extractTreeText(n).includes("History"))[0];
    histBtn.props.onClick();
    tree = await h.renderAndFlush({ doctor: owner });
    const s4 = summaryCalls;
    const i4 = itemCalls;
    const d4 = h.captured.drawerProps.refreshSignal;
    h.captured.historyTabProps.onTransactionsUpdated();
    tree = await h.renderAndFlush({ doctor: owner });
    assert.equal(summaryCalls, s4 + 1);
    assert.equal(itemCalls, i4 + 1);
    assert.equal(h.captured.drawerProps.refreshSignal, d4 + 1);
  } finally {
    h.unmount();
  }
});

await check("TC-9.7: 10_000ms visibility-aware polling lifecycle, silent refresh, and selectedItemIds preservation/pruning", async () => {
  const prevSetInterval = globalThis.setInterval;
  const prevClearInterval = globalThis.clearInterval;
  const prevDocument = globalThis.document;

  const intervals = [];
  const docListeners = new Map();
  const fakeDoc = {
    visibilityState: "visible",
    addEventListener: (ev, cb) => docListeners.set(ev, cb),
    removeEventListener: (ev, cb) => {
      if (docListeners.get(ev) === cb) docListeners.delete(ev);
    },
  };
  globalThis.setInterval = (fn, ms) => {
    const entry = { id: intervals.length + 1, fn, ms, cleared: false };
    intervals.push(entry);
    return entry.id;
  };
  globalThis.clearInterval = (id) => {
    const entry = intervals.find((i) => i.id === id);
    if (entry) entry.cleared = true;
  };
  globalThis.document = fakeDoc;

  const activeItem1 = { ...sampleItem, id: "item-active-1", name: "Active 1", usable_quantity: "5", is_active: true };
  let item2State = { ...sampleItem, id: "item-zero-2", name: "Zero 2", usable_quantity: "4", is_active: true };
  let summaryPolls = 0;
  let itemPolls = 0;

  const h = createPhase9InventoryHarness({
    getInventorySummary: async () => {
      summaryPolls++;
      return {
        total_items: 2, inactive_items: 0, total_available_stock: 9, total_expired_stock: 0,
        in_stock_count: 2, low_stock_count: 0, out_of_stock_count: 0, expiring_soon_count: 0,
      };
    },
    getInventoryItems: async () => {
      itemPolls++;
      return { items: [activeItem1, item2State], total: 2, page: 1, page_size: 50 };
    },
  });

  const owner = { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" };
  try {
    await h.renderAndFlush({ doctor: owner });
    const pollInterval = intervals.find((i) => i.ms === 10_000);
    assert.ok(pollInterval, "Must register 10_000ms polling interval");
    assert.equal(typeof docListeners.get("visibilitychange"), "function", "Must register visibilitychange listener");

    // Select both items initially
    h.captured.dispatchTableProps.onToggleSelect(activeItem1);
    h.captured.dispatchTableProps.onToggleSelect(item2State);
    await h.renderAndFlush({ doctor: owner });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-active-1", "item-zero-2"]);

    // Advance 10_000ms while visible -> 1 silent poll
    h.captured.dispatchLoadingStates.length = 0;
    const sBefore = summaryPolls;
    const iBefore = itemPolls;
    pollInterval.fn();
    await h.renderAndFlush({ doctor: owner });
    assert.equal(summaryPolls, sBefore + 1);
    assert.equal(itemPolls, iBefore + 1);
    assert.equal(h.captured.dispatchLoadingStates.includes(true), false, "10_000ms poll must run silently without loading=true");

    // Switch hidden and advance 30_000ms -> 0 polls
    fakeDoc.visibilityState = "hidden";
    const sHidden = summaryPolls;
    const iHidden = itemPolls;
    pollInterval.fn();
    pollInterval.fn();
    pollInterval.fn();
    await h.renderAndFlush({ doctor: owner });
    assert.equal(summaryPolls, sHidden, "Must pause summary polls while hidden");
    assert.equal(itemPolls, iHidden, "Must pause item polls while hidden");

    // Switch back to visible with item-zero-2 now usable_quantity: "0"
    item2State = { ...item2State, usable_quantity: "0" };
    fakeDoc.visibilityState = "visible";
    h.captured.dispatchLoadingStates.length = 0;
    docListeners.get("visibilitychange")();
    await h.renderAndFlush({ doctor: owner });
    assert.equal(summaryPolls, sHidden + 1);
    assert.equal(itemPolls, iHidden + 1);
    assert.equal(h.captured.dispatchLoadingStates.includes(true), false, "Visibility resume refresh must be silent");
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-active-1"], "Non-usable item-zero-2 must be pruned while item-active-1 stays selected");

    // Re-select inactive-becoming item and verify is_active: false pruning too
    item2State = { ...item2State, usable_quantity: "3", is_active: true };
    docListeners.get("visibilitychange")();
    await h.renderAndFlush({ doctor: owner });
    h.captured.dispatchTableProps.onToggleSelect(item2State);
    await h.renderAndFlush({ doctor: owner });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-active-1", "item-zero-2"]);
    item2State = { ...item2State, is_active: false };
    docListeners.get("visibilitychange")();
    await h.renderAndFlush({ doctor: owner });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, ["item-active-1"], "Inactive item must be pruned");

    // Unmount cleans up interval and listener
    h.unmount();
    assert.equal(pollInterval.cleared, true, "Polling interval must be cleared on unmount");
    assert.equal(docListeners.has("visibilitychange"), false, "visibilitychange listener must be removed on unmount");
  } finally {
    globalThis.setInterval = prevSetInterval;
    globalThis.clearInterval = prevClearInterval;
    globalThis.document = prevDocument;
  }
});

await check("TC-9.8: Foreground load failure surfacing, silent poll error resilience, and stale request suppression", async () => {
  const owner = { id: "doc-1", full_name: "Dr. Owner", onboarding_completed: true, auth_provider: "email", user_type: "doctor", scope: "tenant" };

  // (a) Initial foreground HTTP 500 surfaces StatusBanner and returns loading=false
  {
    const h = createPhase9InventoryHarness({
      getInventoryItems: async () => {
        throw new Error("HTTP 500: Inventory service unavailable");
      },
    });
    try {
      const tree = await h.renderAndFlush({ doctor: owner });
      const html = renderToStaticMarkup(tree);
      assert.ok(html.includes("HTTP 500: Inventory service unavailable"), "Foreground error must surface in StatusBanner");
      assert.equal(h.captured.dispatchTableProps.loading, false, "loading must return to false on foreground error");
    } finally {
      h.unmount();
    }
  }

  // (b) Silent 10_000ms poll error preserves loaded summary/items without error banner
  {
    const prevSetInterval = globalThis.setInterval;
    const prevClearInterval = globalThis.clearInterval;
    const prevDoc = globalThis.document;
    const intervals = [];
    globalThis.setInterval = (fn, ms) => { const e = { id: 1, fn, ms }; intervals.push(e); return 1; };
    globalThis.clearInterval = () => {};
    globalThis.document = { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {} };

    let shouldFail = false;
    const h = createPhase9InventoryHarness({
      getInventorySummary: async () => ({
        total_items: 1, inactive_items: 0, total_available_stock: 8, total_expired_stock: 2,
        in_stock_count: 1, low_stock_count: 0, out_of_stock_count: 0, expiring_soon_count: 1,
      }),
      getInventoryItems: async () => {
        if (shouldFail) throw new Error("Transient network timeout");
        return { items: [sampleItem], total: 1, page: 1, page_size: 50 };
      },
    });
    try {
      let tree = await h.renderAndFlush({ doctor: owner });
      assert.equal(h.captured.dispatchTableProps.items.length, 1);
      shouldFail = true;
      intervals[0].fn();
      tree = await h.renderAndFlush({ doctor: owner });
      const html = renderToStaticMarkup(tree);
      assert.equal(h.captured.dispatchTableProps.items.length, 1, "Loaded items must remain rendered on poll failure");
      assert.equal(h.captured.summaryBarProps.summary.total_items, 1, "Loaded summary must remain rendered on poll failure");
      assert.equal(html.includes("Transient network timeout"), false, "Silent poll error must not flash error banner");
    } finally {
      globalThis.setInterval = prevSetInterval;
      globalThis.clearInterval = prevClearInterval;
      globalThis.document = prevDoc;
      h.unmount();
    }
  }

  // (c) Stale overlapping foreground fetch resolves after newer filter fetch and is discarded
  {
    let resolveFirst;
    let resolveSecond;
    let callNum = 0;
    const staleItem = { ...sampleItem, id: "stale-item", name: "Stale Older Result" };
    const freshItem = { ...sampleItem, id: "fresh-item", name: "Newer Filtered Result" };

    const h = createPhase9InventoryHarness({
      getInventoryItems: (params = {}) => {
        callNum++;
        if (callNum === 1) {
          return new Promise((res) => { resolveFirst = res; });
        }
        if (params.category === "Consumables") {
          return new Promise((res) => { resolveSecond = res; });
        }
        return Promise.resolve({ items: [freshItem], total: 1, page: 1, page_size: 50 });
      },
    });
    try {
      let tree = await h.renderAndFlush({ doctor: owner });
      h.captured.filterPopoverProps.onCategoryFilterChange("Consumables");
      tree = await h.renderAndFlush({ doctor: owner });

      // Newer fetch resolves first
      resolveSecond({ items: [freshItem], total: 1, page: 1, page_size: 50 });
      tree = await h.renderAndFlush({ doctor: owner });
      assert.equal(h.captured.dispatchTableProps.items[0]?.id, "fresh-item");

      // Older fetch resolves afterwards -> must be ignored
      resolveFirst({ items: [staleItem], total: 1, page: 1, page_size: 50 });
      tree = await h.renderAndFlush({ doctor: owner });
      assert.equal(h.captured.dispatchTableProps.items[0]?.id, "fresh-item", "Stale response must not overwrite newer filtered results");
    } finally {
      h.unmount();
    }
  }

  // P9-PERF-001: Read-only non-owner, non-dispatch staff skips fetchAllActiveInventoryItems even when total > 50 or filters applied
  {
    const readOnlyCalls = [];
    const receptionist = {
      id: "staff-rec",
      full_name: "Rita Front",
      onboarding_completed: true,
      auth_provider: "email",
      user_type: "staff",
      can_manage_inventory: true,
      role: "Receptionist",
      scope: "tenant",
    };
    const h = createPhase9InventoryHarness({
      getInventoryItems: async (params = {}) => {
        readOnlyCalls.push(params);
        return { items: [sampleItem], total: 65, page: params.page || 1, page_size: params.page_size || 50 };
      },
    });
    try {
      await h.renderAndFlush({ doctor: receptionist });
      h.captured.filterPopoverProps.onCategoryFilterChange("Medicines");
      await h.renderAndFlush({ doctor: receptionist });
      assert.equal(
        readOnlyCalls.some((c) => c.page_size === 100),
        false,
        "Read-only staff must never run fetchAllActiveInventoryItems()"
      );
    } finally {
      h.unmount();
    }
  }
});

await check("Edge-case hardening: DispatchDetailsSubview caps payload lengths & uses radiogroup/radio ARIA, SearchFilterPopover uses menuitemradio, and polling prunes/clamps selectedQuantities with milli-unit math", async () => {
  // 1. DispatchDetailsSubview maxLength + radiogroup/radio ARIA + payload truncation
  let capturedDispatchPayload = null;
  const subviewHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/DispatchDetailsSubview.tsx",
    {
      getInventoryItemBatches: async () => ({ items: [sampleBatches[1]], total: 1 }),
      dispatchInventoryStock: async (payload) => {
        capturedDispatchPayload = payload;
        return { dispatch_group_id: "grp-edge", items: [sampleItem], transactions: [] };
      },
    },
    {
      "./DispatchConfirmModal": {
        fetchDispatchItemBatches: async () => ({ [sampleItem.id]: [sampleBatches[1]] }),
      },
    }
  );
  let tree = subviewHarness.renderTree({
    items: [sampleItem],
    initialQuantities: { [sampleItem.id]: 1 },
    onBack: () => {},
    onSuccess: () => {},
  });
  await flushMicrotasks();
  tree = subviewHarness.renderTree({
    items: [sampleItem],
    initialQuantities: { [sampleItem.id]: 1 },
    onBack: () => {},
    onSuccess: () => {},
  });
  const html = renderToStaticMarkup(tree);
  assert.ok(html.includes('role="radiogroup"'), "Payment mode container must be role=radiogroup");
  assert.ok(html.includes('role="radio"'), "Payment mode buttons must have role=radio");
  assert.ok(html.includes('aria-checked="true"'), "Active payment mode must have aria-checked=true");
  assert.equal(html.includes('aria-pressed='), false, "Radiogroup buttons must not use aria-pressed");

  const nameInput = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-patient-name")[0];
  const phoneInput = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-patient-phone")[0];
  const noteInput = collectTreeNodes(tree, (n) => n.type === "input" && n.props?.id === "dispatch-patient-note")[0];
  assert.equal(nameInput.props.maxLength, 120);
  assert.equal(phoneInput.props.maxLength, 100);
  assert.equal(noteInput.props.maxLength, 255);

  nameInput.props.onChange({ target: { value: "A".repeat(150) } });
  phoneInput.props.onChange({ target: { value: "9".repeat(140) } });
  noteInput.props.onChange({ target: { value: "N".repeat(260) } });
  tree = subviewHarness.renderTree({
    items: [sampleItem],
    initialQuantities: { [sampleItem.id]: 1 },
    onBack: () => {},
    onSuccess: () => {},
  });
  const form = collectTreeNodes(tree, (n) => n.type === "form")[0];
  await form.props.onSubmit({ preventDefault: () => {} });
  assert.ok(capturedDispatchPayload, "Dispatch payload should be submitted");
  assert.ok(capturedDispatchPayload.reference_number.length <= 100, "reference_number must be <= 100 chars");
  assert.ok(capturedDispatchPayload.reason.length <= 255, "reason must be <= 255 chars");
  assert.ok(capturedDispatchPayload.notes.length <= 255, "notes must be <= 255 chars");

  // 2. SearchFilterPopover renders menuitemradio + aria-checked inside role=menu (no dead useAriaPressed prop)
  const popoverSrc = fs.readFileSync(path.join(root, "components/ui/SearchFilterPopover.tsx"), "utf8");
  assert.equal(popoverSrc.includes("useAriaPressed"), false, "SearchFilterPopover must not declare unused useAriaPressed prop");
  const popoverMod = loadTsx("components/ui/SearchFilterPopover.tsx");
  const popHtml = renderToStaticMarkup(
    React.createElement(popoverMod.default, {
      searchValue: "",
      onSearchChange: () => {},
      placeholder: "Search...",
      searchAriaLabel: "Search",
      filterAriaLabel: "Filter",
      sections: [
        {
          id: "status",
          title: "Status",
          value: "ALL",
          onChange: () => {},
          options: [
            { value: "ALL", label: "All" },
            { value: "LOW", label: "Low" },
          ],
        },
      ],
    })
  );
  assert.ok(popHtml.includes('role="menuitemradio"'));
  assert.ok(popHtml.includes('aria-checked="true"'));
  assert.ok(popHtml.includes('aria-checked="false"'));
  assert.equal(popHtml.includes('aria-pressed='), false);

  // 3. Milli-unit math + pruneSelectedQuantities clamping and removal
  assert.equal(dispatchUtilsMod.fromMilliUnits(dispatchUtilsMod.toMilliUnits("0.1") + dispatchUtilsMod.toMilliUnits("0.2") + dispatchUtilsMod.toMilliUnits("0.3")), 0.6);
  const itemA = { ...sampleItem, id: "a", usable_quantity: "2", is_active: true };
  const itemB = { ...sampleItem, id: "b", usable_quantity: "0", is_active: true };
  const freshMap = new Map([["a", itemA], ["b", itemB]]);
  const prunedQty = dispatchUtilsMod.pruneSelectedQuantities({ a: 5, b: 3, gone: 1 }, freshMap, [itemA, itemB]);
  assert.deepEqual(prunedQty, { a: 2 }, "Must clamp reduced stock (5->2) and drop zero/missing items");
  const barHtml = renderToStaticMarkup(
    React.createElement(dispatchSelectionBarMod.default, {
      canDispatch: true,
      selectedItems: [
        { ...sampleItem, id: "f1", usable_quantity: "1" },
        { ...sampleItem, id: "f2", usable_quantity: "1" },
        { ...sampleItem, id: "f3", usable_quantity: "1" },
      ],
      selectedQuantities: { f1: 0.1, f2: 0.2, f3: 0.3 },
      onClear: () => {},
      onProceed: () => {},
    })
  );
  assert.ok(barHtml.includes("0.6"), "DispatchSelectionBar must display exact milli-unit sum 0.6");
});

await check("PR #166 review regressions: pure selection state updater, controlled activeSubTab checkout reset, mobile FAB offset, empty-catalog readOnly input, optional field asterisks, and local date formatting", async () => {
  // 1. StockIntakeItemSearch sets readOnly unconditionally on #intake-display-name even when activeItems is empty
  const itemSearchMod = loadTsx("components/dashboard/inventory/StockIntakeItemSearch.tsx");
  const emptySearchHtml = renderToStaticMarkup(
    React.createElement(itemSearchMod.default, {
      activeItems: [],
      selectedItemId: "",
      onSelectItem: () => {},
      onOpenAddItem: () => {},
    })
  );
  assert.match(
    emptySearchHtml,
    /<input[^>]*id="intake-display-name"[^>]*readonly=""/,
    "#intake-display-name must set readOnly unconditionally on empty catalog"
  );

  // 2. StockIntakeTab only marks validated required fields with *, omitting * on Supplier, Purchase date, and Purchase price / unit
  const intakeHtml = renderToStaticMarkup(
    React.createElement(stockIntakeTabMod.default, {
      items: [sampleItem],
      onOpenAddItem: () => {},
      onStockReceived: () => {},
    })
  );
  assert.equal(/Supplier\s*<span[^>]*>\*<\/span>/.test(intakeHtml), false, "Supplier must not display required *");
  assert.equal(/Purchase date\s*<span[^>]*>\*<\/span>/.test(intakeHtml), false, "Purchase date must not display required *");
  assert.equal(/Purchase price \/ unit\s*<span[^>]*>\*<\/span>/.test(intakeHtml), false, "Purchase price / unit must not display required *");
  assert.ok(/Quantity received\s*<span[^>]*>\*<\/span>/.test(intakeHtml), "Quantity received must keep required *");
  assert.ok(/Received date\s*<span[^>]*>\*<\/span>/.test(intakeHtml), "Received date must keep required *");

  // 3. Controlled activeSubTab change (e.g. from DashboardSidebar) resets showDispatchDetails & shifts mobile FAB when selection bar is active
  let capturedFabProps = null;
  const pharmacist = {
    id: "staff-ph",
    full_name: "Asha",
    onboarding_completed: true,
    auth_provider: "email",
    user_type: "staff",
    can_manage_inventory: true,
    role: "Pharmacist",
    scope: "tenant",
  };
  const h = createPhase9InventoryHarness(
    {
      getInventoryItems: async () => ({ items: [sampleItem], total: 1, page: 1, page_size: 50 }),
    },
    {
      "./InventoryMobileFab": {
        __esModule: true,
        default: (props) => {
          capturedFabProps = props;
          return null;
        },
      },
    }
  );
  try {
    await h.renderAndFlush({ doctor: pharmacist, activeSubTab: "dispatch" });
    assert.equal(capturedFabProps?.offsetBottom, false, "FAB uses normal bottom-5 when no items selected");

    // Toggle item on, off, and back on synchronously to verify pure atomic selection + quantities updater
    h.captured.dispatchTableProps.onToggleSelect(sampleItem);
    h.captured.dispatchTableProps.onToggleSelect(sampleItem);
    h.captured.dispatchTableProps.onToggleSelect(sampleItem);
    await h.renderAndFlush({ doctor: pharmacist, activeSubTab: "dispatch" });
    assert.deepEqual(h.captured.dispatchTableProps.selectedItemIds, [sampleItem.id]);
    assert.deepEqual(h.captured.dispatchTableProps.selectedQuantities, { [sampleItem.id]: 1 });
    assert.equal(capturedFabProps?.offsetBottom, true, "FAB lifts above DispatchSelectionBar when items are selected");

    // Open checkout details, then navigate away via controlled activeSubTab (DashboardSidebar) and back to dispatch
    h.captured.selectionBarProps.onProceed();
    await h.renderAndFlush({ doctor: pharmacist, activeSubTab: "dispatch" });
    assert.equal(h.captured.mounted.dispatchDetails, 1, "DispatchDetailsSubview opens on Proceed");

    await h.renderAndFlush({ doctor: pharmacist, activeSubTab: "history" });
    assert.equal(h.captured.mounted.historyTab, 1, "Controlled activeSubTab switches to History");

    await h.renderAndFlush({ doctor: pharmacist, activeSubTab: "dispatch" });
    assert.equal(
      h.captured.mounted.dispatchDetails,
      0,
      "Returning to Dispatch after sidebar activeSubTab switch must reset showDispatchDetails"
    );
    assert.ok(h.captured.dispatchTableProps !== null, "DispatchItemsTable renders cleanly after returning to Dispatch");
  } finally {
    h.unmount();
  }

  // 4. InventoryMobileFab renders bottom-20 when offsetBottom=true, bottom-5 by default,
  //    and displays an icon-only menu (no visible text labels or descriptions) when opened
  const fabMod = loadTsx("components/dashboard/inventory/InventoryMobileFab.tsx");
  const fabDefaultHtml = renderToStaticMarkup(
    React.createElement(fabMod.default, { activeTab: "dispatch", showIntake: true, onSelectTab: () => {} })
  );
  const fabOffsetHtml = renderToStaticMarkup(
    React.createElement(fabMod.default, { activeTab: "dispatch", showIntake: true, offsetBottom: true, onSelectTab: () => {} })
  );
  assert.ok(fabDefaultHtml.includes("bottom-5"));
  assert.ok(fabOffsetHtml.includes("bottom-20"));

  const selectedTabs = [];
  const fabHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryMobileFab.tsx",
    {},
    { "@/hooks/useDismissable": { useDismissable: () => {} } }
  );
  const findButtons = (node, acc = []) => {
    if (!node || typeof node !== "object") return acc;
    if (Array.isArray(node)) {
      for (const child of node) findButtons(child, acc);
      return acc;
    }
    if (node.type === "button") acc.push(node);
    if (node.props?.children) findButtons(node.props.children, acc);
    return acc;
  };
  try {
    const closedTree = fabHarness.renderTree({
      activeTab: "dispatch",
      showIntake: true,
      onSelectTab: (tab) => selectedTabs.push(tab),
    });
    const triggerBtn = findButtons(closedTree).find(
      (btn) => btn.props["aria-label"] === "Switch inventory section"
    );
    assert.ok(triggerBtn, "FAB trigger button should be rendered");
    triggerBtn.props.onClick();

    const openTree = fabHarness.renderTree({
      activeTab: "dispatch",
      showIntake: true,
      onSelectTab: (tab) => selectedTabs.push(tab),
    });
    const openHtml = renderToStaticMarkup(openTree);
    assert.ok(openHtml.includes('role="menu"'), "Open FAB should render menu container");
    assert.ok(openHtml.includes('aria-label="Dispatch"'));
    assert.ok(openHtml.includes('aria-label="Stock Intake"'));
    assert.ok(openHtml.includes('aria-label="History"'));
    assert.ok(!openHtml.includes(">Dispatch<"), "Menu items must not render visible Dispatch text");
    assert.ok(!openHtml.includes(">Stock Intake<"), "Menu items must not render visible Stock Intake text");
    assert.ok(!openHtml.includes(">History<"), "Menu items must not render visible History text");
    assert.ok(!openHtml.includes("Deduct and dispense stock"), "Menu items must not render descriptions");

    const menuButtons = findButtons(openTree).filter((btn) => btn.props.role === "menuitem");
    assert.equal(menuButtons.length, 3, "Owner should see 3 icon-only menu items");
    const historyBtn = menuButtons.find((btn) => btn.props["aria-label"] === "History");
    assert.ok(historyBtn, "History menu item should be present");
    historyBtn.props.onClick();
    assert.deepEqual(selectedTabs, ["history"], "Clicking menuitem should invoke onSelectTab");

    const reopenedClosedTree = fabHarness.renderTree({
      activeTab: "history",
      showIntake: false,
      onSelectTab: (tab) => selectedTabs.push(tab),
    });
    assert.ok(!renderToStaticMarkup(reopenedClosedTree).includes('role="menu"'), "Menu should close after selecting an item");

    findButtons(reopenedClosedTree)
      .find((btn) => btn.props["aria-label"] === "Switch inventory section")
      .props.onClick();
    const staffOpenTree = fabHarness.renderTree({
      activeTab: "history",
      showIntake: false,
      onSelectTab: (tab) => selectedTabs.push(tab),
    });
    const staffMenuHtml = renderToStaticMarkup(staffOpenTree);
    assert.ok(!staffMenuHtml.includes('aria-label="Stock Intake"'), "Non-owner should not see Stock Intake item");
    assert.equal(
      findButtons(staffOpenTree).filter((btn) => btn.props.role === "menuitem").length,
      2,
      "Non-owner should see 2 icon-only menu items"
    );
  } finally {
    fabHarness.unmount();
  }

  // 5. InventoryHistoryTab formats ISO timestamps using local Date components (not unanchored UTC slice)
  const localMidnightTestIso = "2026-06-15T23:45:00Z";
  const dt = new Date(localMidnightTestIso);
  const expectedLocalShortDate = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  const histDateHarness = createStatefulComponentHarness(
    "components/dashboard/inventory/InventoryHistoryTab.tsx",
    {
      listStaff: async () => [],
      getInventoryTransactions: async () => ({
        items: [
          {
            id: "tx-local-date",
            item_id: "item-1",
            item_name: "Paracetamol",
            item_unit: "Strip",
            batch_id: "b-1",
            batch_number: "B-1",
            transaction_type: "STOCK_RECEIVED",
            quantity_delta: "5",
            balance_after_batch: "5",
            performed_by_type: "doctor",
            performed_by_id: "doc-1",
            performed_by_name: "Dr. Owner",
            created_at: localMidnightTestIso,
          },
        ],
        total: 1,
        page: 1,
        page_size: 25,
      }),
    }
  );
  let histDateTree = histDateHarness.renderTree({ canDispatch: false });
  await flushMicrotasks();
  histDateTree = histDateHarness.renderTree({ canDispatch: false });
  const histDateHtml = renderToStaticMarkup(histDateTree);
  assert.ok(histDateHtml.includes(expectedLocalShortDate), `Expected local date ${expectedLocalShortDate} in ledger`);
});

console.log(`Phase 4 Scorecard: ${passed}/${total} checks passed`);
