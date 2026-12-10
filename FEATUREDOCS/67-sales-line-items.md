# Sales Line Items (WS11 #950)

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-27 (review quarterly — POLICY.md R-5.5)_

## What this is

A new `LineItemType` value, `SALE`, alongside the existing `EQUIPMENT` /
`SERVICE` / `LABOUR` / `TRANSPORT` / `MISC`. Every model is sellable — bulk
and serialised — with a hybrid taxonomy: `type: "SALE"` plus a `saleMode`
field (`NEW_STOCK` | `FROM_RENTAL_STOCK`), stamped once at add time and never
inferred or changed afterward.

- **`NEW_STOCK`** (default) — "we sell *a* SM58, not *our* SM58." No rental-asset
  impact at all. Decrements `Model.saleStockQuantity`, a single per-model
  sale-stock pool independent of rental assets/bulk. Oversell is allowed
  (warn, never block) — a negative pool surfaces on the Overbookings & Gaps
  board's "Sale stock to procure" section (FEATUREDOCS/65).
- **`FROM_RENTAL_STOCK`** — disposes of an owned unit out of the rental fleet.
  A serialised asset flips to the terminal `AssetStatus: "SOLD"`; a bulk
  quantity decrements `totalQuantity`/`availableQuantity` together, floored at
  whatever's currently deployed (can't sell units out on a job right now).
  Both are reversible via the explicit "un-sell" action.

Sale lines always force `pricingType: FLAT, duration: 1` — there's no rental
window to blend into a rate. `Model.salePrice` auto-prices a NEW_STOCK/
FROM_RENTAL_STOCK line's unit price when left blank (no fallback chain — an
unset `salePrice` requires manual entry, a deliberate spec decision, unlike
rental auto-pricing's dailyRate/weeklyRate blend).

## Where it lives

```
convex/lib/validators.ts       — LineItemType += "SALE", new SaleMode union, AssetStatus += "SOLD"
convex/schema.ts               — projectLineItems.saleMode, models.salePrice/saleStockQuantity,
                                  projects.saleRevenue/saleCostTotal
prisma/schema.prisma            — mirror enums (LineItemType, SaleMode, AssetStatus, AllocationBasis)
src/lib/validations/line-item.ts — Zod type/saleMode
src/lib/validations/model.ts     — Zod salePrice/saleStockQuantity
src/lib/validations/asset.ts     — Zod status += "SOLD"

convex/lib/saleStock.ts         — the 4 write primitives (see below)
convex/lineItemWrites.ts        — wires saleStock.ts into addNative/addLineItemSmartNative/
                                   patchNative/removeNative/removeManyNative, plus the
                                   dedicated unsellLineItemNative mutation
convex/lib/allocation.ts        — AllocationBasis += "EXCLUDED_SALE" (see FEATUREDOCS/57)
convex/lib/recalc.ts            — projects.saleRevenue / saleCostTotal buckets
convex/projectCosts.ts          — surfaces the new buckets in the P&L panel query
convex/lib/overbookingBoard.ts  — "Sale stock to procure" section (FEATUREDOCS/65)

src/lib/pdfme/types.ts               — DocumentLineItem.type (new field)
src/lib/pdfme/plugins/gearflow-table.ts — SALE badge + filter special-case
src/lib/pdfme/document-composer.ts      — getFilteredParentItems mirrors the same filter

src/components/projects/sale-add-form.tsx    — the "Sale" kind in UnifiedAddDialog
src/components/projects/unified-add-dialog.tsx
src/hooks/use-line-item-writes.ts            — add()/unsell() wrappers

src/app/(app)/assets/sales-stock/page.tsx    — Assets -> Sales Stock tab (2026-08)
src/components/assets/sales-stock-list.tsx   — the list (ListPage) + `sales-stock-adjust-dialog.tsx`
src/lib/list-views/sales-stock.ts            — strip, columns, row mapping (pure)
convex/modelsList.ts                         — saleStockPage / saleStockSegmentCounts
convex/lib/saleStockFacts.ts                 — the ONE definition of On hand / Reserved / Available
convex/modelWrites.ts                        — adjustSaleStockNative (single manual adjust), adjustSaleStockManyNative
                                               (the list's row + bulk Adjust stock) and undoSaleStockNative (its exact Undo)
src/hooks/use-model-writes.ts                — adjustSaleStock() / adjustSaleStockMany() / undoSaleStock() wrappers

src/server/csv.ts               — salePrice/saleStockQuantity CSV columns
src/lib/rate-import.ts          — salePrice in the narrow rate-only CSV import
```

## The 4 write primitives (`convex/lib/saleStock.ts`)

- **`adjustModelSaleStock`** — `Model.saleStockQuantity += delta` (negative on
  a sale, positive on a restore). Used on add/delete/qty-change for a
  NEW_STOCK line. Writes an activity-log entry with
  `details.saleStock: {from, to, projectId, lineItemId}`.
- **`sellSerializedAssetForSale`** — flips an asset to `SOLD` (+`isActive:
  false`, mirroring `assetWrites.ts`'s `archiveNative` RETIRED pattern so
  dashboard counters and fleet ROI's `isActive` filter drop it for free — see
  FEATUREDOCS/57's ROI note). Pre-checks `findAssetConflict` for a future
  overlapping booking and returns a **non-blocking warning** rather than
  throwing (the same warn-never-block philosophy every availability gate in
  this codebase already follows) — sold anyway; the conflicting booking needs
  a different unit. Throws only for genuine errors (missing asset,
  already-`SOLD`).
- **`unsellSerializedAsset`** — reverses the above: `SOLD` -> `AVAILABLE`,
  `isActive: true`.
- **`adjustBulkTotal`** — decrements/restores a bulk asset's `totalQuantity` +
  `availableQuantity` together. Floored at the deployed quantity
  (`totalQuantity - availableQuantity`) on a sell — returns the ACTUAL
  quantity decremented, which can be less than requested if the floor
  clamps it; the caller (lineItemWrites.ts) surfaces the shortfall as a
  non-blocking warning. Status auto-flips to `OUT_OF_STOCK` at zero; a
  restore that brings it back above zero flips an `OUT_OF_STOCK` row back to
  `ACTIVE`.

## Extra permission: `asset:update`

Selling from rental stock (either mode) requires `asset:update` **on top of**
`project:manage_line_items` — disposing of a physical asset is an asset
action, not just a line-item edit (spec decision). `unsellLineItemNative`
requires the same pair. NEW_STOCK sales only need `project:manage_line_items`
(no asset is touched).

## Gates that stay `type === "EQUIPMENT"`-only (no code change needed)

Every EQUIPMENT-only gate in `lineItemWrites.ts` — the availability/
double-booking check, the merge-dedup block, the accessory-expansion gate —
already excludes SALE lines simply because the gate condition requires
`type === "EQUIPMENT"`. A SALE line never gets double-booking-checked, never
merges (satisfying the spec's "never across type or saleMode" requirement by
construction), and never expands accessories. The **one exception** was the
auto-pricing block in `addLineItemSmartNative`, which was NOT gated by type
(any model-backed line with no manual price auto-priced via the rental
`computeBlendedCharge` blend) — that block now branches explicitly on
`type === "SALE"` to use `Model.salePrice` instead, a deliberately separate,
simpler mechanism.

Similarly, every **warehouse read site** (`warehouseCloses.ts`,
`warehouseCloseWrites.ts`, `project-line-item-read.ts`,
`warehouse-detail-reconstruct.ts`, `line-item-count-read.ts`,
`warehouse/page.tsx`) already filters strictly on `type === "EQUIPMENT"`, so
SALE lines are invisible to the check-in/return/prep workflow "for free" —
goods are handed over at the docket, not pulled/returned through the
warehouse flow. See the regression tests pinning this in
`line-item-count-read.test.ts` and `warehouse-detail-reconstruct.test.ts`.

**2026-08 partial reversal — NEW_STOCK only.** The "no warehouse involvement"
decision above turned out to undercount real prep work: a NEW_STOCK sale item
still has to be physically pulled off a shelf before a job goes out, so it
belongs on someone's pick list. `reconstructSaleItemsToPrep()`
(`warehouse-detail-reconstruct.ts`) adds a SEPARATE list — deliberately not
merged into the `type === "EQUIPMENT"` scan/kit tree above — of NEW_STOCK sale
lines (`status !== "CANCELLED"`), each carrying its model's `sku` and a
`picked` flag (`salePickedAt != null`). The warehouse page's Pick tab renders
this as its own "Sale items to prepare" section
(`src/components/warehouse/sale-items-to-prep.tsx`), picked by **SKU**, not
asset tag — a NEW_STOCK line has no underlying asset/bulk record to scan.
`convex/warehouseWrites.ts`'s `setSalePicked` mutation (`danger: "low"`,
`warehouse:check_out`) is the only writer of `projectLineItems.salePickedAt`;
it explicitly re-checks `type === "SALE" && saleMode === "NEW_STOCK"` server-side
so it can never be pointed at an EQUIPMENT line or a FROM_RENTAL_STOCK sale line.

**FROM_RENTAL_STOCK sale lines are still fully excluded from the warehouse
page** — the original decision stands for that half. A FROM_RENTAL_STOCK sale
already IS a specific serialised asset or bulk unit; threading it into the
scan/kit-cascade tree (`flipLineUnits` and friends) is a separate, larger
piece of work than this pass took on, deliberately deferred. Don't reuse
`salePickedAt` for it — it means "grab this off the shelf," which a
FROM_RENTAL_STOCK line never is.

Do NOT reuse the scan-driven `prepStatus`/`projectLineItemUnits` unit system
for NEW_STOCK sale-item picking. `prepStatus` is explicitly barred from the
generic `patchNative` client mutation (`LINE_IMMUTABLE_ON_PATCH` in
`lineItemWrites.ts`) precisely because it's owned by that asset-scan machinery
— a NEW_STOCK sale line has no asset/bulk unit to scan, so `salePickedAt` is a
deliberately separate, much simpler field.

## On-project equipment table

Until the sales-items expansion (2026-08), a SALE line rendered identically to a
rental EQUIPMENT line on the project's own equipment tab — the badge described
below existed only in generated PDFs (see "PDF pipeline"). `describeRow()`
(`equipment-row-descriptors.ts`) now adds `"sale"` as a fourth `RowSource`
(alongside `owned`/`subhire`/`custom`) and an `isSale` boolean, computed from
`item.type === "SALE"`. `equipment-rows.tsx` renders one of two badges next to
the line name (desktop row and mobile card, same as Kit/Subhire/Custom):

- `saleMode === "NEW_STOCK"` → green **"Sale · New stock"** badge (`status="ok"`)
- `saleMode === "FROM_RENTAL_STOCK"` → amber **"Sale · From fleet"** badge
  (`status="warn"`) — a visual cue that this line is an actual serialised
  asset/bulk unit leaving the rental fleet for good, not a shelf pick.

`saleMode` previously wasn't selected by either `mapLineItemDoc` implementation
that feeds this tree (`project-line-item-read.ts`'s server-bundle path and
`project-equipment-reconstruct.ts`'s client-safe native-cutover path — see that
file's header comment on why two copies exist) — both now map it through. If a
future edit to either mapper's field list is made, `saleMode` must stay listed
or the badge silently stops rendering (nothing else would fail — the field is
optional at the type level, so a dropped mapping is not a compile error).

## Sales Stock tab (Assets, 2026-08)

Every model is sellable, but until now there was no UI to VIEW or SET
`Model.saleStockQuantity` outside the model edit form's single number input
(and CSV bulk-edit). **Assets → Sales Stock** (`/assets/sales-stock`,
sidebar sub-nav next to Fleet ROI, gated on `model:read` like Fleet ROI) lists
every active model with its `salePrice`/`saleStockQuantity`, sorted lowest
stock first by default so a negative (oversold) pool sorts to the top, badged
`status="overbooked"` — the same "oversold" vocabulary the Overbookings board
uses. Deliberately lists the WHOLE catalogue, not just models with stock
already set — the point of the tab is to let an operator set it in the first
place.

Each row's **Restock** button (gated `model:update`, matches the
`asset:update`-free NEW_STOCK write bar — no asset is touched) opens a dialog
taking a signed integer delta (positive = stock received, negative = a
stocktake/damage correction) and an optional free-text reason, calling
`modelWrites.adjustSaleStockNative`. That mutation is a thin wrapper: it does
its OWN existence/org check (a manual action should 404 loudly, unlike a
line-item side effect) and then defers the patch + audit-log write to
`saleStock.ts`'s `adjustModelSaleStock` — the SAME primitive the four
line-item write paths use (R-3.1, one authoritative place that touches
`saleStockQuantity`). `projectId`/`lineItemId` are now optional on that
primitive: omitted, the audit summary reads "Added N to sale stock" /
"Removed N from sale stock" (plus the reason) instead of "Sold"/"Restored" —
the caller distinguishes a manual adjustment from a line-item-driven one by
whether `projectId` is present, not by a separate flag. No floor on the
negative side — oversell here is the same warn-never-block posture as
everywhere else in this workstream.

Complements, doesn't duplicate, the Overbookings board's "Sale stock to
procure" section (`overbookingBoard.ts`'s `computeSaleStockToProcure`): that's
a reactive, oversold-only alert pointing at the contributing projects: this is
the general-purpose view + the only UI restock action. The two now cross-link
— the board's model rows link to `/assets/models/{id}`, and the section header
links to `/assets/sales-stock`.

## PDF pipeline (see also FEATUREDOCS/13)

- Quote/invoice: SALE lines included, with a green "SALE" badge
  (`BADGE_STYLES.sale` in `gearflow-table.ts`). No `/day` suffix — a SALE
  line is always `pricingType: FLAT`, whose label is already "flat".
- Delivery docket + packing list: SALE lines always included, regardless of
  status (goods handed over, never checked out through the warehouse flow).
  Packing-list already had no `filterByStatus` at all, so this was free;
  delivery-docket's `["CHECKED_OUT"]` filter now special-cases
  `type === "SALE"` to bypass it.
- Return sheet: SALE lines excluded entirely, regardless of status — never
  expected back.
- Sale lines ride in their existing category/group — no separate "Sales"
  bucket; the badge is the only differentiator.

## Revenue / P&L (see also FEATUREDOCS/10, FEATUREDOCS/57)

- `projects.saleRevenue` — standalone (ungrouped) SALE lines' `lineTotal`,
  mirroring how `standaloneRevenue` sums everything else, excluded from
  `equipmentRevenue`. `subtotal = equipmentRevenue + serviceRevenue +
  saleRevenue`. A SALE line inside a **priced** project group still rides the
  group's bundle price (unaffected) — the "no separate Sales bucket" decision
  is a PDF/badge distinction, not a revenue one.
- `projects.saleCostTotal` — COGS: for each non-cancelled, non-optional SALE
  line, the first positive value in `asset.purchasePrice ->
  model.defaultPurchasePrice -> bulkAsset.purchasePricePerUnit ->
  model.replacementCost`, times quantity. Folds into `margin` alongside
  service/labour/sub-hire costs. Surfaced in the ProjectCostsPanel as a "Sale
  cost of goods" row (shown only when non-zero) and a "Sale revenue" detail
  row.
- Allocation: `AllocationBasis += "EXCLUDED_SALE"` — a SALE line takes no
  weight in any kit/group split and is never rolled up into
  `projectModelRevenues` (never counts toward a model's rental ROI). See
  FEATUREDOCS/57.

**Finance tab / version projection (2026-08 fix).** `saleRevenue`/
`saleCostTotal` are correctly wired into `ProjectCostsPanel` (above) but were
silently dropped by the OTHER money surface on the project — the Finance
tab's `<FinancialSummary>` card and its read-only version-projection twin
(`VersionProjectedFinance`). Both derived `serviceChargeTotal` as `subtotal -
equipmentRevenue`, which was correct pre-WS11 but, once `saleRevenue` became
part of `subtotal`, silently folded every SALE line's revenue into the
"Services" row. Fixed by threading `saleRevenue`/`saleCostTotal` through the
two `mapProject` copies (`src/lib/projects-read.ts` and its client-safe
mirror `src/lib/project-detail-reconstruct.ts` — both had dropped the two
fields from their hand-picked shape) and `project-version-projection.ts`'s
`ProjectedFinance`, subtracting `saleRevenue` too when deriving
`serviceChargeTotal`, and giving `<FinancialSummary>` its own "Sale items"
revenue row / "Sale cost of goods" cost row (shown only when non-zero, same
convention as every other row in that card).

**Xero push coding (2026-08 fix).** `resolveEquipmentLineCode`
(`convex/xeroPush.ts`) hardcoded `lineKind: "RENTAL"` for every equipment
line — written before WS11 shipped, when the SALE branch of
`resolveModelOrKitAccountCode` (`models.xeroSaleAccountCode`) was unit-tested
but structurally unreachable. It now branches `lineKind` on
`projectLineItems.type === "SALE"`, so a SALE line's invoice push resolves
via the model's sale account instead of its rental one. A kit-parent line is
unaffected either way — a SALE line is never kit-backed. See FEATUREDOCS/66.

## CSV / rate import

`Model.salePrice`/`saleStockQuantity` follow the exact `defaultPurchasePrice`/
`replacementCost` pattern: full-model CSV export/import columns, the narrow
rate-only CSV import (alias `saleprice|sale|sellprice|rrp|retail`), and
`bulkUpdateRatesNative`'s `rateType` union (+ the Models list's bulk
`Edit rates` dialog, `model-bulk-dialogs.tsx`). **2026-08 fix:** `saleStockQuantity`'s full-model CSV
import used `parseInt(...) || null`, which reads an explicit `"0"` as falsy
and silently imports it as null — the update path's `data.saleStockQuantity
?? existing.saleStockQuantity` then reads that as "unset" and keeps the OLD
value instead of zeroing it out. `salePrice` on the same row was already fine
(`parseDecimal` uses an explicit `isNaN` check). Fixed by adding a
`parseIntOrNull` helper next to `parseDecimal` in `src/server/csv.ts` with
the same explicit-`isNaN` shape, used for `saleStockQuantity` only — the
file's other `parseInt(...) || null` fields (`powerDraw`,
`testAndTagIntervalDays`, `maintenanceIntervalDays`) don't have a meaningful
zero state the way a stock count does, so they're left as a separate hygiene
follow-up rather than folded into this fix.

## Out of scope (this workstream)

- The dead `SERVICE`/`LABOUR`/`TRANSPORT`/`MISC` line-item-type cleanup — a
  separate hygiene follow-up (these types have no live writer; `projectServices`
  is a wholly separate table from `projectLineItems`).
- Sale-stock receipting/purchasing workflow: see "Not built" below.

## Sales stock list: the stock terms (UX Phase 14, D41)

`/assets/sales-stock` is a `ListPage` (strip `All · Low stock · Out of stock`, the last red when > 0).
`models.saleStockQuantity` is the new-stock pool **net of every sale line**: adding a NEW_STOCK line
decrements it whatever the job's status, and it stays down while the line is out. The three figures are
derived in ONE helper, `convex/lib/saleStockFacts.ts`, and a test pins that they never double-count a line:

- **Available** = the stored pool (what can still be sold).
- **Reserved** = exactly what the pool has given out and the building still holds: quantity on lines for
  which `takesFromPool` is true (type SALE, `saleMode` explicitly `NEW_STOCK`, a model) that have not gone
  out (line status not Checked out / Returned). `takesFromPool` is the SAME predicate `applySaleStockOnAdd`
  decrements by, so the write and the read cannot drift. It deliberately ignores the job's status and the
  line's version: the decrement was applied at add time whatever they were, and **nothing restores it on
  cancel** (a known write-path gap, logged as a follow-up, not fixed here), so a cancelled job's held stock
  honestly reads as reserved. An unset `saleMode` is not decremented today, so it is not counted. A line
  copied into another version is one add and counts once per lineage. The reads draw from one budget
  (`ReadBudget`); a model it could not cover shows `—` for Reserved and On hand, never 0.
- **The pool is accounted PER LINEAGE** (`convex/lib/lineagePool.ts`, the pure `lineagePoolDelta` in
  `saleStockFacts.ts`). A lineage is one logical sale line across versions: what it takes from the pool is the MAX
  quantity over its `takesFromPool` rows, so a copy takes nothing more and deleting one copy while another still
  holds the stock restores nothing. Add, patch (quantity or model), delete of a row and delete of a whole version
  each apply exactly the change in that maximum; Reserved reads the same maximum (and is nothing for a lineage
  with a row that has left the building). So `pool + reserved = physical stock` after every step except cancel
  (still the logged follow-up: it restores nothing and keeps counting as reserved). `restoreSaleStockOnDelete` and
  `applySaleStockOnPatch` go through `takesFromPool` too: one predicate on every path.
- **On hand** = Available + Reserved, so `On hand − Reserved = Available` by construction.
- **State**: `UNTRACKED` when the pool was never set (`models.saleStockQuantity` absent) and nothing is reserved: no
  word, listed in All (that is where stock gets set), in neither Low stock nor Out of stock, so the red `Out of
  stock n` counts only models someone actually stocked or sold. `OUT` when Available ≤ 0 (a pool at 0, or held
  stock against an unset pool; a negative pool reads `Oversold n`), `LOW` when a reorder level is set and
  Available ≤ it. Neither an unset `models.saleStockQuantity` nor an unset `models.reorderLevel` is read as 0.

`Adjust stock…` (row ⋯ and bulk) applies one whole-number quantity to each model through
`adjustSaleStockManyNative`, which returns each write's audit id. The toast's Undo is
`undoSaleStockNative({ auditIds })`: ids only; refuses the whole batch unless every row is a manual
adjustment by the caller inside the 10-minute server-clock window, not already undone, and the model's pool is
still exactly what the adjustment left (a sale, restock or other adjustment since blocks it). The
`Reorder n low` primary only filters the list to `Low stock`; it writes nothing.

`Set reorder level…` (row ⋯ and bulk, `modelWrites.setReorderLevelsNative`): one whole number >= 0 applied to
each selected model, or blank to CLEAR (an unset level is never 0). It writes one field-edit audit row per
changed model (a model already at that value writes nothing); its toast Undo is
`modelWrites.undoModelFieldEditsNative` (shared with bulk `Edit rates`), through `convex/lib/fieldEditUndo.ts`.

## Not built

- Sale-stock receipting/purchasing workflow — the Overbookings & Gaps board's
  procure list is the v1 answer; no PO-generation flow yet.
- Disposal-proceeds reporting (what a sold *rental* asset's proceeds were,
  reconciled against its book value) — noted as a gap in FEATUREDOCS/57's ROI
  section, not built here.
