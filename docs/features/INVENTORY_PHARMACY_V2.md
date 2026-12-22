# Pharmacy & Inventory Architecture

*Last updated: December 23, 2026*

## Overview
The **Pharmacy & Inventory** module (`components/dashboard/inventory-v2/`) is a plain-language stock management workspace designed for non-technical clinic staff and pharmacists. It renders inside the normal dashboard layout with a YouTube-style collapsible submodule tree (`My stock`, `Past entries`) in the main left sidebar (`DashboardShell.tsx`). It replaces the legacy `components/dashboard/inventory/` implementation completely.

## Module Structure

### Frontend (`components/dashboard/inventory-v2/`)
- **Orchestrator:** [`InventoryV2Tab.tsx`](../../components/dashboard/inventory-v2/InventoryV2Tab.tsx) — Renders the active submodule (`My stock` or `Past entries`, driven by the sidebar tree and synced via `?tab=inventory&section=history`), action toolbar (`+ New medicine`, `+ Add stock`), decoupled summary fetching, stale-request sequence guards, and server-backed pagination.
- **Views:**
  - [`InventoryStockSection.tsx`](../../components/dashboard/inventory-v2/InventoryStockSection.tsx) — Compact KPI filter pills (`All items`, `Expiring soon`, `Running low`, `Finished`), search + category filter bar, stock progress meters, expiry pills, pack-rule badges, and pagination.
  - [`InventoryHistorySection.tsx`](../../components/dashboard/inventory-v2/InventoryHistorySection.tsx) — Local-timezone day-grouped transaction log (`Today`, `Yesterday`, formatted dates), range filters (`All`, `Today`, `This week`, `This month`), pagination, and inline dispatch reversal (`Return some` / `Cancel full entry`).
- **Dialogs & Drawer:**
  - [`AddMedicineDialogV2.tsx`](../../components/dashboard/inventory-v2/AddMedicineDialogV2.tsx) — Creates a clinic medicine with `pack_size` (units per strip/pack), `allow_loose_sale`, `min_stock_threshold`, and `is_expiry_controlled`.
  - [`AddStockDialogV2.tsx`](../../components/dashboard/inventory-v2/AddStockDialogV2.tsx) — Server-backed searchable medicine picker (`getInventoryItems({ search, page_size: 20 })`), batch number, expiry month, collapsible supplier/bill fields, `Idempotency-Key`, and `Save and add another`.
  - [`DispenseDialogV2.tsx`](../../components/dashboard/inventory-v2/DispenseDialogV2.tsx) — Plain-language `Give / Sell stock` dialog that steps by `1` for loose-allowed items or by `pack_size` for whole-pack-only items, with `Idempotency-Key` and over-stock warning.
  - [`ItemDetailDrawerV2.tsx`](../../components/dashboard/inventory-v2/ItemDetailDrawerV2.tsx) — Right slide-over drawer showing item stock summary, individual batches (`getInventoryItem`), quick actions, and owner-only safe deletion (when 0 batches and 0 transactions).
- **Shared Helpers & Styles:**
  - [`types.ts`](../../components/dashboard/inventory-v2/types.ts) — Shared types, `INVENTORY_CATEGORIES`, and `INVENTORY_UNITS`.
  - [`inventoryV2Utils.ts`](../../components/dashboard/inventory-v2/inventoryV2Utils.ts) — Pure helpers (`formatExpiryMonth`, `monthInputToLastDayIso`, `toLocalDateKey`, `groupHistoryEntriesByDay`, `getDispenseStep`, `stepDispenseQty`, `formatPackRuleLabel`, `pluralizeUnit`, `createIdempotencyKey`, `rupeesInputToPaise`, `paiseToRupeesInput`, `paiseToRupeesNumber`, `formatPaise`).
  - [`useEscapeKey.ts`](../../components/dashboard/inventory-v2/useEscapeKey.ts) — Shared Escape-to-close hook for modals/drawers.
  - [`inventory-v2.css`](../../components/dashboard/inventory-v2/inventory-v2.css) — Scoped `.inv2-*` styles imported in `app/layout.tsx` (kept out of `app/dashboard/page.tsx` for Node test harness compatibility). Uses a height-bounded flex chain (`height: 100%; flex: 1; min-height: 0; overflow: hidden;` paired with `overflow-hidden flex flex-col` on `<main>` in `DashboardShell.tsx` and the tab wrapper in `app/dashboard/page.tsx`) so **only `.inv2-list` (with sticky `.inv2-row.head`) and `.inv2-entries` scroll**, using `overscroll-behavior: contain` to prevent outer-page scroll chaining.

### Backend & Schema
- **Migrations:**
  - [`backend/alembic/versions/034_inventory_pack_and_loose_sale.py`](../../backend/alembic/versions/034_inventory_pack_and_loose_sale.py) — Adds `pack_size` (`INTEGER NOT NULL DEFAULT 1`, `CHECK (pack_size >= 1)`) and `allow_loose_sale` (`BOOLEAN NOT NULL DEFAULT TRUE`) to `inventory_items`.
  - [`backend/alembic/versions/035_inventory_item_prices.py`](../../backend/alembic/versions/035_inventory_item_prices.py) — Adds `purchase_price_paise` (item/cost price) and `selling_price_paise` (patient selling price) (`INTEGER NOT NULL DEFAULT 0`, `CHECK >= 0`) to `inventory_items`. Both are required in **New medicine** (with a non-blocking below-cost warning when selling < item price) and pre-fill **Add stock** cost and **+ New sale** rates.
- **Models & Schemas:** [`backend/app/models/inventory.py`](../../backend/app/models/inventory.py), [`backend/app/schemas/inventory.py`](../../backend/app/schemas/inventory.py).
- **Routes & Service:** [`backend/app/api/routes/inventory.py`](../../backend/app/api/routes/inventory.py), [`backend/app/services/inventory_service.py`](../../backend/app/services/inventory_service.py):
  - `GET /api/v1/inventory/items` supports `expiring_soon=true` server-side filtering matching `summary.expiring_soon_count`.
  - `POST /api/v1/inventory/stock/dispatch` enforces whole-pack multiples (`HTTP 422`) when `allow_loose_sale=False` and `pack_size > 1`.
  - Multiple batches with different expiry dates or manufacturing details belong to the same `InventoryItem` (never duplicated as separate items) and deduct in FEFO order.

## RBAC Boundaries
- **Access Tab:** Clinic owners and staff with `can_manage_inventory = true` (`hasInventoryAccess`).
- **Add Medicine / Add Stock / Delete Unused Item:** Clinic owner only (`isInventoryOwner`).
- **Give / Sell (Dispatch) & Return/Reverse:** Clinic owner or Pharmacist with `can_manage_inventory = true` (`canDispatchInventory`).

## Verification
```bash
npm run test:inventory
node scripts/test_subdomain_config_ssot.mjs
npx tsc --noEmit
NEXT_PUBLIC_API_URL="" npm run lint
NEXT_PUBLIC_API_URL="" npm run build
```
