# Asset Management System

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-27 (review quarterly — POLICY.md R-5.5)_

## Three Asset Types
1. **Serialized** (`Asset`): Individually tracked, unique tag, has status lifecycle
2. **Bulk** (`BulkAsset`): Quantity-tracked, `totalQuantity`/`availableQuantity`
3. **Kit** (`Kit`): Container of serialized + bulk assets (see [kits.md](./09-kits.md))

### ⚠️ Stock-type resolution — `model.assetType` may be absent OR a stale label
`Model.assetType` is `v.optional` in the Convex schema, so older / backfilled model
docs read back `undefined`. Every stock/availability computation used to coerce it
with `assetType ?? "SERIALIZED"` — which sent a genuine BULK model down the
serialized branch of `computeStockBreakdown` (`totalStock = assets.length = 0`, since
a bulk model has no serialized assets), so **every bulk line showed "0 available"**
and was spuriously overbooked. Use **`resolveModelAssetType(assetType, hasBulkAssets,
hasAssets)`** (`src/lib/overbooking-core.ts`) instead of the `?? "SERIALIZED"` default
at every stock site: it returns a present value unchanged and falls back to `BULK`
only when the model has active bulk assets. Applied at all five computation sites —
`overbooking-core.ts` (`reconstructOverbookedStatus`), `line-items.ts` (`addLineItem`
/ `updateLineItem` / `checkAvailability`), and `server/availability.ts` (calendar
stock). Regression: `overbooking-core.test.ts`. Follow-up (durable, needs a prod
backfill): always-write `assetType` on the model mirror so no consumer has to guess —
`models-read.ts` mapping a lone doc still can't resolve without the bulk-asset signal.

**gearflow#801:** the undefined-only fallback above never fires for a *new* model,
because `model-form.tsx`'s create form defaults `assetType` to an EXPLICIT
`"SERIALIZED"` (there's a Serialized/Bulk selector, but Serialized is what you get
unless you deliberately switch it) — so a model stocked exclusively with bulk assets
and never switched away from the default reads back `assetType: "SERIALIZED"`,
present not absent, and stayed stuck at `available: 0` forever. `hasAssets` (the
model's active serialized-asset count) closes that gap: an explicit `"SERIALIZED"`
label is only overridden to `"BULK"` when the model has real bulk stock AND zero
actual serialized assets — the one case where the label can't possibly be right,
since a model with genuine serialized assets keeps its explicit label untouched.
Regression: `overbooking-core.test.ts` / `convex/availabilityCore.test.ts`.

## Auto-Incrementing Tags
Stored in `Organization.metadata` JSON:
```json
{ "assetTagPrefix": "TTP", "assetTagDigits": 5, "assetTagCounter": 42 }
```
- `peekNextAssetTags(count)` — Read-only preview for form pre-fill (no increment)
- `reserveAssetTags(count)` — Atomic increment, called ONLY after successful creation
- Users can override suggested tags. Adding/removing form rows doesn't burn numbers

## Asset form rules (the old `AssetForm`, now `AssetSheet`)
**Superseded (UX Phase 12):** `asset-form.tsx` and `bulk-asset-form.tsx` and their
`/new` + `/edit` pages are gone; the same fields, schemas and rules live in
`AssetSheet` (see "AssetSheet" below). The notes on this page about the helper rail
and live preview describe the old full-page form, which no longer exists (the preview
rail is dropped); the field rules (tag pre-fill, supplier-scoped order combobox,
custom fields, tags) still hold.

Historical note, the old form was the **reference
"smart single-page form"** that sets the bar for the app's moderate forms —
modelled on the new-project wizard's quality (helper rail, smart inputs, inline
quick-create, RVLT tokens, fun microcopy) but as ONE clean page, not multi-step.

- **Layout** — two columns (`lg:grid-cols-[1fr_280px]`): the form card (`1fr`) +
  a sticky **helper rail** (`hidden lg:block`, drops on mobile). The new/edit
  pages widen the serialized container to `max-w-5xl` (bulk stays `max-w-3xl`).
- **Sections** (flat, `border-t` separators, no per-section card):
  1. **Identity** — Equipment model, asset tag / serial (+ multi-asset add-rows),
     custom name.
  2. **Condition & location** — status, condition, location.
  3. **Purchase** — purchase date, price, supplier, PO# (revealed when a supplier
     is set), warranty expiry.
  4. **More details** — custom fields + notes + tags, collapsed by default in a
     registry `Accordion` (progressive disclosure; the common case is fast).
- **Smart inputs:**
  - Model — `ComboboxPicker` (searchable). No quick-create-model component exists,
    so the picker's "＋ New model" routes to `/assets/models/new`.
  - Asset tag — `AssetTagInput` (mono), pre-filled via `peekNextAssetTags(1)`
    (preview only, no counter burn). The `+`-button multi-asset branch is intact.
  - Location / Supplier — `ComboboxPicker` with inline quick-create
    (`QuickCreateLocation` / `QuickCreateSupplier`).
  - Status / Condition — registry `Select` with explicit `SelectValue` children
    from `assetStatusLabels` / `conditionLabels`.
- **Helper rail** — a Kalam (`font-hand text-t-out`) contextual tip that changes
  with progress, plus a **live preview**: a mini gear card that updates as you
  type (model image or `Package` placeholder, model/custom name, asset tag in
  mono, and a `StatusIndicator` pill driven by the chosen status).
- **Preserved:** same `assetSchema` (unchanged), same `createAsset` /
  `createAssets` / `updateAsset` server actions, same persisted fields, the
  bulk-create extra-rows path, and the permission gates on the route pages.

### Shared shell — `SmartFormLayout`
`src/components/ui/smart-form.tsx` extracts the asset-form scaffold into a
reusable shell so other moderate forms get the same quality without
reimplementing it. `asset-form.tsx` is intentionally **not** refactored onto it
(the approved reference stays as-is); the shell is for the directory forms
(client / supplier — see [22-suppliers](./22-suppliers.md) — and location), the
crew-member form (see [31-crew-management](./31-crew-management.md)), the
**model form** (`model-form.tsx`), and future forms.

### Locations list (UX Phase 14, `/locations`)
A `ListPage` (`src/components/locations/locations-list.tsx`, config `src/lib/list-views/locations.ts`) over
`locationsList.listPage`. Strip `All · Warehouses · Vehicles · Sites · Empty` (Sites = Venue + Offsite;
Empty = nothing in the place or any bin under it). Columns: Assets (assets + bulk lines + kits stored
here), Capacity (`412 / 600 · 69%`, `—` without one, never 0%; a phone card skips the dash), Last movement (a date, `—` when none
was ever recorded); opt-in Address, Tags. Bins are child locations. Row ⋯: Open, Edit, Move contents…,
Print bin label, Delete… (the existing guarded delete: refused while the place has bins or contents; there
is no archived state; no Undo). Bulk: `Move contents n` and `Print bin labels n`.
- **Move contents** (`locationsWrites.moveContentsNative`): everything stored at the selected locations
  moves to the chosen one. Units out on a job, kit members, accessories, kits that are out and partly-out
  bulk lines stay and are counted by reason in the toast. At most 500 rows per call. Its Undo
  (`undoMoveContentsNative`, ids only) is by the same person, within 10 minutes on the server clock, once;
  it puts back only rows still exactly where the move left them and says how many had moved on.
- **Bin labels** are print-only: a sheet of the location's name and a QR code of its page address.
  Printing stamps `locations.labelPrintedAt` on exactly the locations printed; no Undo (reprint instead).
- **`locations.lastMovementAt`** (optional, no backfill) is stamped ONLY by `convex/lib/locationMovement.ts`,
  on BOTH the location a stock row left and the one it entered, from every write that sets, changes or
  clears the `locationId` of an asset, bulk asset or kit. `convex/locationMovementGuard.test.ts` discovers
  every such write in `convex/**` and fails if one does not reach the helper, so a new write path cannot
  skip it. Deletes and a job's own `locationId` (a venue) are not movements. Sites covered: asset create /
  createMany / update / bulk update (`assetWrites`), the service-only mirrors (`assets`, `bulkAssets`,
  `kits` create / createIfMissing / update / patch / bulkUpdate), bulk-asset create / update
  (`bulkAssetsWrites`), kit create / update (`kitWrites`), kit membership (`kits.assignAssetToKit`),
  accessory attach (`assetAccessoriesWrites`), warehouse check-out / check-in / de-prep / force return
  (`warehouseOps`: `setAssetsStatus`, `patchKitStatusAt`, `releaseKitToLocation`, the two check-out
  patches), `lib/fulfillment.setAssetStatus`, `projectWrites` (kits freed on cancel), and Move contents.
- `capacity` is a whole number >= 1 (`locationsWrites` create / update; update treats an absent value as
  "leave alone" and `null` as "clear", so a form that does not know the field never wipes it). It is set
  from the location sheet.

### Location sheet and record (UX Phase 14b-1, `/locations/[id]`)
- **One sheet** (`src/components/locations/location-sheet.tsx`, on `FormSheet`) creates and edits: Identity
  (name, type) · Place (parent search-first, excluding itself and everything beneath it; address; capacity,
  blank = no limit) · More details (notes, tags, default for new assets; open on edit). Create offers
  `Save and add another` (keeps parent and type). `LocationSheetHost` opens it from the URL: `?new=1` on
  `/locations`, `?edit=1` on the record; `/locations/new` and `/locations/[id]/edit` are server redirects.
  Closing drops the param (replace).
- **Undo is exact and ids-only.** `locationsWrites.updateNative` returns `{ id, changed, undoable }` and records
  the field diff through `convex/lib/fieldEditUndo.ts`; `undoUpdateNative` refuses if a changed field was
  edited since, outside the 10-minute server window, for a non-author, or twice. A save that changed nothing
  toasts "Nothing changed" with no Undo; one that changes `isDefault` offers none (it moves another
  location's flag). `createNative` logs a snapshot; `undoCreateNative` removes the location only while it is
  unedited, empty (no bins, contents or files), not the default and the author's. Both toasts share ONE
  closure through `announceListWrite`.
- `updateNative` refuses a parent that is the location itself or one of its own bins
  (`assertNoParentCycle`).
- **The record** (`locations.detail`) now also returns `capacity`, `fill`, `lastMovement`, `labelState` and,
  per bin, its own stored count, capacity, fill, label state and last movement. Header: Edit and a ⋯ menu
  (Move contents…, Print bin label, Delete…) built by the same `buildLocationActions` the list uses; the Notes
  tab is gone (notes are a sheet field and show in the sidebar).
- **The record page is the §4.2 page now** (UX fidelity, §9n; `src/components/locations/record/*`, rules in
  `src/lib/location-record.ts`, menus in `src/lib/row-actions/location-tabs.ts`): `DetailHeader` (name, the
  derived `69% full` dot-word, `Warehouse · address · 11 bins`, Edit the one primary, ⋯), controlled `?tab=`
  words Overview · Contents · Bins · Jobs · History · Files (a bin, a location inside another, has
  Overview · Contents · History · Files), a context rail on every tab but Overview. Overview is on the record-card kit (record cards, 2026-12-11): a lead
  `Now` card (`12 of 40 · 30% full`, `n in the building · n out`), then the checks card titled `Needs
  attention / Nearly tidy / All tidy` with `n of m checks clear` as its tally, over the rows (bins with no printed label, kits
  incomplete from the server's derived kit key, bins at 85%+, `Stocktake not checked` always `unknown`: Flow
  has no count record; it and `No bin over capacity` appear only when there is something to count or bins to fill,
  so an empty venue reads `All tidy`). Each fact once: the header carries type, address and a non-zero bin count; Now
  is absent for an empty place with no capacity, Place is only the Maps link, and Identity drops Type and a
  top-level `Inside`. `locations.detail` lists at most 50 rows a kind, so nothing on the page counts those lists:
  the Contents tab's count and the Overview's `n in the building · n out` come from the read's exact `stock`
  (`contents`: every active row here and in the bins; `out`: rows directly here that are out on a job, the `_count`
  base). Then `Last movement` · `Place` as fact cards, Identity as a label / value card (`DetailCard`) and Recent. The
  location and kit Overviews share ONE checks card, `assets/model-record/record-checks.tsx` (`RecordChecksCard`, on the
  kit's `ChecksCard`): failing rows link to their one fix, the clear ones fold under `n checks clear`. The rail prints
  the same facts and Identity rows (`RailFact`). Contents / Bins are `LineRowList` with checkboxes, a row ⋯ and `BulkBar`; every verb
  is an existing write (`moveContents`, a unit's audited Move, `setLabelsPrinted`, Set as default, Delete).
  **BK-A:** Contents include the BINS' own gear (`locations.detail` arrays carry `binId` / `binName`; a unit also `inCase`
  = its kit and `job` = the job it is out on, `jobFor`, project read only), with Bin / In case / Job columns, a `No bin`
  segment and a `Bin: B2 ✕` filter. Jobs lists the jobs at the place PLUS every job its gear is out on, with `n assets from
  here` (units out on that job now). `+ Add bin…` is the Location sheet given the parent (`?new=1&parent=<id>`, stays on the
  page). `Scan to put away…` (and the phone's sticky `Scan`, via the ScanTarget registry; no second camera) resolves the tag with
  `scanLookup.resolve` and moves a serialised unit in with the unit's own audited Move (its exact `undoUpdate`); a kit member,
  accessory, bulk bin or kit is refused with the reason (`src/lib/put-away.ts`). Put away and the count each keep what their last
  few scans said (`useScanLog`, client state; the toasts stay the record and carry each Undo), and their camera (the dialog's and
  the phone's Scan) shows it live under the viewport (`LiveScanList`; the count adds its `n of m seen` tally).
  **`Start a count…` (BK-A2, a SIMPLE count, owner decision 2026-12-01)** (⋯ and the Contents tab's `Start a count ›`): a dialog,
  `location-count-dialog.tsx` over `use-location-count.tsx` and the pure `src/lib/location-count.ts`. The count is CLIENT STATE: no
  count record exists, the activity log (each resolved line is its own audited write) is the record, and closing the dialog discards
  the session. What it compares against is `locationCount.expected` (the place's and its bins' active tagged units that should be ON
  THE SHELF: `expectedOnShelf` = available or reserved, so a unit out on a job, in maintenance, lost, sold or retired is never
  `missing`; capped at `COUNT_UNIT_CAP`, and a place over the cap refuses to count instead of claiming things are missing) and
  `locationCount.unit` (a scanned unit's recorded home). Scan (through `scanLookup.resolve`, the ONE lookup, and the ScanTarget
  registry so the phone's Scan lands here while it is open and falls back to put-away when it is not; never a second camera) or
  tick; `Finish count` lists **Missing** (expected, not seen) and **Unexpected** (seen, recorded elsewhere). Each resolves with an
  EXISTING write and its exact Undo: `Move here` is the unit's audited Move (`assets.move`, Undo `undoUpdate`, into the place or the
  chosen bin: bins are respected), `Report missing` is Report issue as `Lost / missing` (`incidentWrites.reportIssueNative`, a lost
  unit needs no photo; Undo `undoReportNative`, below) with `Report all n missing…` as ONE confirmed batch and ONE Undo. A verb the
  caller may not do is absent. Bulk stock and kits are not counted here.
- **Asset owner (BK-A2, A10):** `assets.ownerUserId` (an org member, checked with `assertMemberInOrg`) OR `assets.ownerName` (free
  text, <= 200); neither = `Owned`, a member wins. Both are in `assetWrites` create / createMany / update (bounds server-side),
  `EDIT_TRACKED_FIELDS` (so the exact edit Undo covers them) and `assetSchema`. ONE wording function, `src/lib/asset-owner.ts`
  (`ownerText`), prints the Overview's `Value & owner` column, the rail's `Owner` fact and the Assets list's opt-in `Owner`
  column (`assets.listPage` rows already carry the fields). The edit sheet's `Owner` (a team picker) and `Or someone else` sit in
  `Purchase and more details`. The sheet now also holds `purchaseOrderNumber` / `supplierOrderId` (an edit used to clear them).
- **Asset page (BK-A):** `assetDetail.bundle` `facts.lastScan` = `{ at, by, where, what }` of the newest scan or check
  (`convex/lib/lastScan.ts`, derived on read, org-checked); the Checks tab has `Run an ad hoc check ›` (the Scan page's check form
  on this tag); the Maintenance tab's bulk `Mark done n` is `maintenanceLifecycleWrites.bulkCompleteNative` (the same
  `completeRecord` as the one-record verb, default dispositions, a Pass done today; jobs not open are skipped and named) with ONE
  whole-batch Undo (`undoBulkCompleteNative`: each job's exact Undo, all or nothing). The rail is `Now · Last scan · Value · Owner`
  (no `Model`).
- **Asset page (BK-A2):** **Scan confirms the unit** (A16): the page's own tag read writes ONE `assetScanLogs` row (`SCAN_VERIFY`) through
  `assetScanWrites.confirmNative` (`warehouse:check_in`, server clock, audited as a `rowOp`); the toast's Undo is
  `undoConfirmNative` (ids only: author, 10-minute server window, once, and the row must still be this org's scan of this asset). A
  caller without `warehouse:check_in` just gets `That's AURA-01`. **Retire** lists the jobs that hold the unit (`retireEffects`, from the
  bounded `availability.assetBookings` read, only while the dialog is open: `#2341 Hilton 11 Nov to 14 Nov will show short by 1`),
  then only what the write really does (it does not cancel services or detach accessories). **Header:** a 46px photo beside the tag,
  the identity line carries the bin path (`placePath`), and on a phone `Edit…` leads the ⋯ instead of a header button. The ⋯ order is
  Scan · Edit (phone) · Move · Schedule service · Report issue · Print label · New asset like this · Force return · Retire.
  The health list shows the first 3 not-clear rows then `and n more` (the kit's `ChecksCard`). **Files** is a photo grid
  (`asset-photos.tsx`): checkbox + ⋯ per photo (`buildAssetPhotoActions`: Open · Set as photo · Download · Remove), a bulk bar
  (`Set as photo` for one, `Download n`, `Remove n`), `Upload` · `Photo` (phone camera) · drop; Remove deletes stored bytes, so it is
  confirmed with NO Undo; model documents have a ⋯ (Open · Download · Manage on the model). **The sheet:** `Location` and `Bin` are two
  selects over the ONE stored `locationId` (`src/lib/location-bin.ts`: the bin when picked), the edit title is `Edit asset` with
  `AURA-01 · model` under it, and the model picker prints the next tag on each result (a non-searchable badge: the counter is
  org-wide) with Enter picking the top result (`ComboboxPicker enterPicksFirst`, opt-in).

### Models list (UX Phase 14, `/assets/models`)
A `ListPage` (`src/components/assets/models-list.tsx`, config in `src/lib/list-views/models.ts`) over
`modelsList.listPage`: server-side search/filter/sort/paging, strip `All · With stock · No stock · Due for
T&T · Archived` (counts from `modelsList.segmentCounts`; Due reuses the Assets list's `dueAssetMap` rule).
A row's subtitle is category · maker · model number, less a maker or model number the name already says.
Columns: Owned, Available (units available now: active serialised units + bulk `availableQuantity`), Day rate;
opt-in from ⋯ › Columns: Value (replacement cost, redacted for a `noFinancials` key), Type, Tags. Page ⋯:
Export CSV, Import CSV, Import rates…. Row ⋯ (fidelity pass): Open · Edit · Edit rates… · Assign checks… ·
Duplicate model… · Archive… (the model page's soft archive, exact Undo) or Restore on an archived row; `rates incomplete` is an
amber flag and Available prints red at 0. Bulk: `Edit rates n` and `Assign checks n` (the two moved dialogs in
`model-bulk-dialogs.tsx`), each with ONE toast Undo. Edit rates writes one field-edit audit row per model
(`convex/lib/fieldEditUndo.ts`) and `modelWrites.undoModelFieldEditsNative` restores them atomically (refused
as a whole by another person, past 10 minutes, already undone, or when any model's rate changed since).
Assign checks' batch audit row lists the assignment rows it created and `checkItemsWrites.undoAssignChecksNative`
removes exactly those still as it left them (a check item itself is never deleted). Archive stays on
the model page: a model archive deletes the model's assets, so it has no exact reverse. `models.reorderLevel`
(optional, never read as 0) feeds the Sales stock list ([67](./67-sales-line-items.md)).

The **model form** (historical: `ModelForm` was replaced by `ModelSheet`, see
"ModelSheet and the model page" below; the sections carry over) used the shell with these
sections: Identity (name, manufacturer, model number, SKU, category via
`ComboboxPicker` with inline `QuickCreateCategory`, asset-type `Select`,
description) → Pricing (daily/weekly/monthly rate card with the suggested-rate
"Apply 4×/12× daily" buttons, purchase price, replacement cost) → Compliance &
technical (weight, power draw, maintenance interval, requires-test-and-tag with
nested test-profile picker + validity) → "More details" accordion (relocated
`SpecificationsEditor`, tags, active switch). Live preview: a model card
(image/`Package` placeholder + manufacturer-prefixed name + category chip +
daily-rate line). The old native asset-type `<select>` is now a shadcn `Select`
with explicit `SelectValue` children. Same `createModel`/`updateModel` actions,
schema (`modelSchema`), fields, and `model` create/update permission gates.

The **bulk asset form** (`bulk-asset-form.tsx`, served by
`/assets/registry/new?type=bulk` + the bulk branch of `/assets/registry/[id]/edit`)
also uses the shell: Identity (model `ComboboxPicker` with inline "＋ New model"
routing to `/assets/models/new`, asset tag pre-filled via `peekNextAssetTags(1)`,
total quantity) → Status & location (status `Select`, location `ComboboxPicker`
with inline `QuickCreateLocation`) → "More details" accordion (price per unit,
notes, tags). Live preview: a bulk-stock card (model image/`Layers` placeholder +
model name + ×quantity + status pill via `StatusIndicator category="bulkAsset"`).
The old native status `<select>` is now a shadcn `Select` with explicit
`SelectValue` children from `bulkAssetStatusLabels`. Same `createBulkAsset`/
`updateBulkAsset` actions, schema (`bulkAssetSchema`), fields, and permission gates.

- `SmartFormLayout` — owns the `grid gap-6 lg:grid-cols-[1fr_300px]`, the
  left-hand card surface, and the sticky `hidden lg:block` rail. The rail content
  is entity-specific, passed via the `aside` slot. Spreads remaining props onto
  the `<form>` (e.g. `onSubmit`).
- `SmartFormRail` — overline eyebrow + Kalam (`font-hand text-t-out`) tip.
- `SmartFormPreview` — the "Preview" overline + divider wrapper for the live card.
- `SmartFormSection` — flat section (title + hint, `border-t` divider; pass
  `divider={false}` for the first one).
- `SmartFormField` — `Label` + control + hint/error (`text-t-out`, no personality
  copy per §9).

## Asset Registry List (`/assets/registry`) — ListPage (#1393, spec 9b)
`AssetsList` (`src/components/assets/assets-list.tsx`) is the registry on the shared `ListPage`
(FEATUREDOCS/25); `AssetsView`/`AssetTable` below are RETIRED (their dialogs live in
`bulk-asset-dialogs.tsx`). **Table is the default (D12)**; `Table · Grid` words, the choice kept
in localStorage `assets-view-mode`. The URL is the state: `seg`, `q`, `kind=bulk`, `status`,
`condition`, `loc`, `cat`, `tag`, `model`, `sort`, `page`, `view=grid`. Config in
`src/lib/list-views/assets.ts`, row menu in `src/lib/row-actions/asset.ts`.

- **Fidelity pass:** the strip prints counts (`assets.listPage` returns `segmentCounts`, the same
  `assetInSegment` test the filter uses; `assetSegmentCounts` in `convex/lib/assetAttention.ts`) in the
  order All · Available · On jobs · In maintenance · Due for T&T · **Needs attention (red)** · Retired.
  `Group ▾` (Model / Location) is `?group=` and sorts the page by that key. `Scan to find` (desktop focuses
  Search; a phone uses the shell's own Scan, which this page claims with `useScanTarget`: the decoded tag becomes the search). Cells: bold Model with category
  and tags under it, condition Poor amber / Damaged red, `Next due` as `T&T 14 Aug` (amber inside 30 days,
  red `T&T 5d overdue`; Service dates are not on the read yet), `On job` as a link, a red `job overdue`
  flag (`rowExtras.job.overdue`: the unit is out past the job's end date). Row ⋯: Open · Edit… · Job #n ·
  Move to… · Schedule service… (those two open the unit page's own dialogs through `?do=move|service`) ·
  Duplicate… · Force return… (out units) · Reinstate… (retired) · Print label · Retire… (absent while out).
  **Grid** is `cardView` over the same rows: strip, filters, Views, checkbox, ⋯ and bulk all work in it
  (the old `AssetGallery` is gone). Not built: bulk Move to…/Print labels/Schedule service, mixed
  serial + bulk rows, shelf under Location, Owner column.
- **Kind** filter word switches `assets.listPage` (serialized) and `bulkAssets.listPage` (bulk).
  Segments: All, Available, On jobs, In maintenance, Retired, **Due for T&T**, **Needs attention**
  (serialized only; bulk has All + Retired). Derived on read in `convex/lib/assetAttention.ts`.
  **Due for T&T** is the Test & tag list's own rule (`deriveTestTagState` at `DEFAULT_DUE_SOON_DAYS`, 14 days): a unit with
  an item that is Due or Overdue there, a never-tested item included (due, not overdue, so not Needs attention). It
  was once a separate 30-day rule that skipped never-tested items, so Assets read `Due for T&T 0` beside T&T's `Due 14`.
  A **FAILED** item is not Due (T&T files it under Failed) but its unit is always **Needs attention**, whatever its
  date: `dueAssetMap` reads FAILED items through `by_organizationId_status` under the same cap, so a far-future date
  can never hide a failed safety test.
- **Columns:** Tag (thumbnail via `LineRowList`'s `leading` slot) · Model (category, tags) ·
  Serial · Status · Condition · Location · Next due · On job (from `assets.rowExtras`, gated per
  field on `testTag`/`project` read; `requireOrgReadFor` + RBAC); Tags opt-in.
- **Bulk:** Edit…, Add tag…, Force return (only when a selected asset is deployed), Retire
  (`archiveNative` through the shared `useRetireAssets` closure: one exact Undo for the selection,
  see "Retire, Reinstate and Delete" below). Page ⋯: Export / Import CSV (formula-safe). Primary
  `New asset` (`?type=` follows the kind), `n` kept.
- **Saved views:** URL mode; old rows' `locationId/categoryId/tags` keys map to `loc/cat/tag`.
- **Owner column:** opt-in on the serialised list (`assets.owner`, BK-A2). **Deferred:** Group control, mixed serialized/bulk list, dashboard tiles, Value column
  (no gate), bulk Assign PM / bulk Print labels / Schedule service (no
  mutation), bulk-kind bulk verbs.

The sections below describe the pre-6b implementation and its data sources (still accurate for
`assets.listPage`, `bulkAssets.listPage`, `assets.listGallery`).

The old list page (`page.tsx`) was a thin auth-gated wrapper that rendered `<AssetsView />`.

- **`AssetsView`** (`src/components/assets/assets-view.tsx`) — a Grid⇄Table
  segmented toggle (`aria-pressed` + `focusRing`), persisted to localStorage key
  `assets-view-mode`, **defaulting to Grid** (the visual gear-library is the point).
  Mirrors the projects Board⇄Table pattern (`projects/projects-view.tsx`). In Grid
  mode the toggle is injected into the gallery toolbar; in Table mode it sits above
  the table's own toolbar.
- **Grid — `AssetGallery`** (`src/components/assets/asset-gallery.tsx`) — a
  responsive card grid (`grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4`)
  grouped by category under a calm `t-overline` muted overline (uncategorised last).
  Each card: cover photo on top (same resolver as the table — asset's own primary
  photo, then the model's; falls back to a tokenised `ImageIcon` placeholder), model
  name (truncate), asset tag (`t-mono`), a status pill (`getStatusColor("asset", …)`
  via `StatusIndicator`), and a muted condition · location line. Whole card is a
  focus-ringed `<Link href="/assets/registry/{id}">` with the RVLT hard-shadow lift.
  Read-only browse surface: carries its **own** search box + the New-asset action.
- **Table — `AssetTable`** — the dense power view: serialized/bulk toggle, column
  filters, saved views, bulk-select + bulk-edit, force-return, and CSV import/export.
- **Data source (2026-07, perf fix — see `docs/designs/perf-convex-efficiency-2026-06.md`
  Finding #1):** the two views no longer share one whole-org reactive subscription.
  `AssetTable` calls `assets.listPage`/`bulkAssets.listPage` (server-side filter/sort/
  paginate, joins done in Convex) via `useAuthedQuery` — only the current page's rows
  are subscribed to, not the whole org table. `AssetGallery` calls `assets.listGallery`
  (also server-side, but unpaginated — it's a "browse everything, grouped by category"
  view, not a table, so pagination doesn't fit; still reads every active asset in one
  query instead of the old 4 separate whole-org subscriptions it used to mount). Both
  still merge in the same cross-domain photo query (`assets.registryPhotos`) separately,
  client-side. The two views are no longer guaranteed byte-identical (each runs its own
  query with its own filter logic), but both source from the same underlying `assets`
  table so they show the same serialized assets in practice. The Gallery only shows
  serialized assets (the visual library); bulk assets remain Table-only. Filters/bulk/CSV
  are intentionally **not** shared into the Gallery — the Grid keeps its own search only.

## Asset Record Page (`/assets/registry/[id]`)
UX Phase 12 (§9d, D30-D34): a record page in the calm language of the job page.
`page.tsx` is a thin wrapper; the page is `src/components/assets/detail/`
(`asset-detail.tsx`, `asset-overview.tsx`, `asset-tab-bodies.tsx`,
`asset-dialogs-host.tsx`, `asset-facts.tsx`).

- **Header** (`DetailHeader`): the tag as the title (`AURA-01`), a dot-word status,
  and a muted identity line (custom name · model link · category · home location);
  breadcrumb from `PageMeta`. One primary, `Edit` (opens `AssetSheet`, `?edit=1`, key
  `e`). Everything else is in ⋯ (`buildAssetPageActions`, absent-not-disabled):
  `Scan a tag…` (key `/`) · Move to… · Schedule service… · New asset like this… (key
  `n`) · Report issue… · Print label… · Force return… (only when deployed) ·
  Retire…, last and red (a retired unit shows Reinstate…). **Delete is not in the
  menu**: it is a second step inside the Retire dialog, and only for a unit with no
  history (`facts.canDelete`, the server's rule). On a phone the sticky primary is
  `Scan` (Edit moves to ⋯).
- **Tabs** are controlled by `?tab=` (`src/lib/asset-tabs.ts`; an unknown or
  unavailable key lands on Overview): Overview · Availability · Checks · Maintenance
  `n` · History `n` · Notes · Files `n`. The strip has underlined words with counts.
- **Overview** is the record-card kit (`src/components/ui/record-cards/`, DESIGN.md "Record cards, one size
  smaller"), no table. A lead **Now** card first: where the unit is in one sentence (`assetNowWords`,
  `src/lib/asset-now.ts`, over `whereaboutsOf` and `daysOverdueBack`: `Out on <job>` / `In maintenance` / `In the
  building` / `Missing`; `n days overdue` in red when a return is late), its facts (job number, `due back` / `was due`,
  the home place), and ONE quiet verb only where it leads somewhere real (`Open the job ›`, `Maintenance ›`). Then the
  health **checks card** (`ChecksCard` fed `assetHealth()`: the verdict `Ready to go` / `Nearly ready` / `Can't go
  out` is its title, failing rows each with one fix, the clear ones folded under `n checks clear`; the whereabouts row
  is left out because the Now card owns where the unit is and how late it is). Then three fact cards (`FactGrid`):
  `Last scan` (`No scan yet` with `Scan it`), `Value` (`$X to replace`, then cost, supplier and warranty; `No value
  yet` with `Add value` for an editor; cost only when the server sent it, absent for a `noFinancials` key) and
  `Owner` (an owner, or `Owned`). Then Identity and the accessories as rows under ONE `Accessories` card
  (`AssetAccessoriesManager` adds only its `Attach` button, no second label; read-only for callers without
  `asset:update`). The context rail on every other tab prints the same `asset-facts.tsx` pieces, so nothing shows
  twice. `Last scan` is read from records that already exist (scan logs and check records; the page's own tag scan
  now writes one, see BK-A2 above). Its Warranty line is `warrantyText` (`src/lib/asset-warranty.ts`): `to <date>`
  while it runs, `expired <date>` once ended, never `to` a past date. Each fact once: Identity
  (`src/lib/asset-identity.ts`) drops a barcode equal to the tag, the category (in the header) and the test & tag
  state (its own health row with View); with no accessories the card is one line, `None attached. They travel with
  this asset.` + Attach. On a phone the cards stack and the facts become one `label … value` list.
- **Where is it now** (`src/lib/asset-whereabouts.ts`): deployed (job link) /
  maintenance / available / **sold on job** (WS11) / status + home. ONE function.
- **Bookings** feed the double-booked row: `availability.assetBookings` over the next
  year (stable window), counted by `countOverlappingBookings`. Until the read lands
  the row says `not checked`.
- **Tab bodies**: Availability keeps `BookingCalendar` (`?date=` still seeds it); Checks
  is `AssetChecksTab`; Maintenance, History (jobs + the activity feed, `All · Jobs ·
  Changes`, `Show 8 more · n left`, bounded at 60 with `jobsTruncated`) and Files are
  rows; Notes holds the note (`NotesEditor`) and the discussion.
- **Edit and create** are `AssetSheet` (see below). `/assets/registry/[id]/edit`
  redirects to `?edit=1` (bulk: to the model page's `?edit-asset=`), and
  `/assets/registry/new` redirects to the Assets list's `?new=serialized|bulk`.
- **Scan** is the page's `ScanTarget`: the same tag CONFIRMS the unit (a `SCAN_VERIFY` log row with an Undo toast; no write without `warehouse:check_in`),
  a different tag opens that asset, an unknown tag says so. The camera is the shell's
  (`CameraScannerDialog`, opened from the tap).
- **Move to…** is one field through `updateNative` (so it has the exact edit Undo);
  **Schedule service…** creates a scheduled PREVENTATIVE maintenance job (Undo:
  `undoCreate`); **Print label…** is a browser-print QR sheet (no PDF type).
- Not built yet (deferred; the PR body carries the same table), each with its reason:

  | Deferred | Why |
  | --- | --- |
  | ~~8-week lane strip on Availability~~ | Built (UX fidelity §9d): `asset-availability-tab.tsx` reads `availability.assetBookings`; `?date=` no longer seeds it. |
  | Bulk Mark done on Maintenance | Bulk Reschedule is built over `bulkReschedule` (one Undo); Mark done stays a per-row dialog (a completion needs its own result and Undo). |
  | Bulk actions on Files (`Download n`, `Set as photo`) | Same rule: no bulk media write exists, and `Set as photo` is single-select by definition. |
  | ~~History merged stream~~ | Built: jobs and activity rows interleave newest first (`asset-history-tab.tsx`, `src/lib/asset-record.ts`). The `who` of a scan and `where` are still not on the read. |
  | History `Changes` filter beyond the activity feed | The feed is the only change source; a richer filter needs per-field audit rows the edit Undo does not write. |
  | Next-tag hint on each model-picker result | The tag is reserved on save; peeking it per model would take one counter read per option. |
  | Phone ⋯-as-bottom-sheet smoke test for the asset menu | `ActionMenu`'s phone sheet is covered by its own tests; the asset menu adds no phone-specific code. |
  | Screenshots at 1440x900 and 390x844 | No live Convex backend in the build environment; taken against a local self-hosted Convex before merge. |

- **Cost is absent, not zeroed, for a `noFinancials` key** across the whole gear surface:
  `gearCostFields.ts` holds the ONE list per record (`MODEL_`, `ASSET_`, `BULK_ASSET_`,
  `KIT_COST_FIELDS`); asset, bulk, kit, kit-picker, kit-detail, allocation and ROI reads go
  through `gearCostRedact.ts` (or `redactFields` with the same lists), and a hidden cost column
  is not a sort key. `convex/kitCostRedaction.test.ts` and `roiCostRedaction.test.ts` are the
  sentinel sweeps. A new read that returns a unit, kit or model row joins them.
- **Retire and Reinstate are the only paths** into and out of `RETIRED` (and Archive / Restore for
  a model): `updateNative` refuses a status move into or out of `RETIRED` and any `isActive`
  change (`USE_RETIRE` / `USE_ARCHIVE`); the edit sheets do not offer RETIRED as a status. A bulk
  Reinstate takes its status from stock (`bulkStatusForTotal`: out of stock at zero).

Bulk stock has no page of its own: `?type=bulk` forwards to its model's page.

**Missing and damaged bulk stock.** A MISSING or DAMAGED job return takes that count off the bulk row's total
(`bulkAssets.missingQuantity` / `damagedQuantity`, written only by `convex/lib/bulkOffStock.ts`, FEATUREDOCS/12
"Missing and damaged bulk come off stock"). The model page's bulk row flags it `n missing` / `n damaged` (red,
`rowFlags` in `src/lib/list-views/assets.ts`) and its ⋯ offers `Mark found…` / `Mark repaired…` (bulk with
something in that count only, `bulkAsset:update`): one count dialog (`BackOnStockDialog`), then
`bulkAssetsWrites.markFoundNative` / `markRepairedNative` (one shared body) puts that many back on the total AND
the shelf (refusing more than is held, `NOT_MISSING` / `NOT_DAMAGED`). Its audit row is a `fieldEdit` snapshot,
so the toast's Undo is the existing `undoUpdateNative` (ids only), never a second reverse.

## AssetSheet (create and edit, UX Phase 12, D62/D63)

`src/components/assets/asset-sheet.tsx` on `FormSheet` replaces `asset-form`,
`bulk-asset-form` and their pages. Create offers the words `Serialised unit · Bulk
stock`; edit opens the record's own kind. Sections in the live order (Identity ·
Condition & location · Purchase and more details; bulk: Identity · Status & location ·
More), inline errors as you type (tag required / ≤ 50 / unique, price ≥ 0 or blank,
warranty not before purchase, bulk quantity ≥ 1 on create). `Save and add another`
keeps the model, location and condition, advances the tag and clears the serial (it
replaces the old add-row buttons). Edit saves with the exact Undo
(`updateNative` writes the before/after snapshot, `undoUpdateNative` reverses it);
create's Undo removes exactly the unit it made. The sheet holds every field the write
sets (notes, tags, images, custom fields), so an edit never clears what the Notes tab
or the registry owns. The activation hand-off (`Create your first job`), the quick-create
dialogs and the onboarding tour anchor are kept.

## ModelSheet and the model page (UX Phase 12, slice 3, D62/D63)

- **`ModelSheet`** (`src/components/assets/model-sheet.tsx`, fields in `model-sheet-fields.tsx`) on
  `FormSheet` replaces `model-form` and the `/assets/models/new` and `[id]/edit` pages. Sections:
  Identity · Pricing · Xero coding (only when Xero is linked) · Compliance and technical · More details.
  **`<ModelSheetHost />`** is mounted ONCE in `src/app/(app)/assets/layout.tsx` and is driven by the
  URL: `?new-model=1` creates, `?edit-model=<id>` edits, on any page under `/assets` (the models list
  and the model page use it; the old routes redirect). After an edit saves it fires `MODEL_SAVED_EVENT`
  so a page holding a one-shot read of that model refetches.
- **Edit never clears what it did not show.** `modelToFormValues` (`src/lib/model-edit-values.ts`) is the
  ONE mapping from a stored model to form values, with every field the write sets (rates, sale price,
  sale stock, the deprecated `maintenanceIntervalDays`), because the write treats an absent value as
  "clear it". `isActive` is not in the sheet: Archive and Restore are the only paths.
- **The page's ⋯** (`buildModelPageActions`, `src/lib/row-actions/model.ts`): `Edit model…` ·
  `Duplicate model…` · `Print labels for all (n)` · `Archive model…` (last, red, `model:delete`) or `Restore model`
  (`model:update`). `+ New asset` is the header's one primary (the sticky phone primary, hidden while a bulk
  bar is up), `Restore model` for an archived model. Absent, never disabled. Archive, Restore and Duplicate
  each toast with an exact Undo.

### The model record page (UX fidelity, §9e)
`/assets/models/[id]` is a §4.2 record page like the asset page: `src/components/assets/model-record/*`
(`ModelDetailPage` → `DetailHeader` · controlled `TabStrip` · rail), `src/app/.../models/[id]/page.tsx` only
mounts it. The model read stays the one-shot `models.detail`; every write refetches it (and so does each Undo).
- **Header:** name · `Active` / `Archived` dot-word · `Category · $85/day · $340/wk` (sell rates, never cost) ·
  `+ New asset` · ⋯. Archived adds a quiet strip with `Restore model`.
- **Tabs** (`src/lib/model-record.ts`, `?tab=`, counts in the count slot): `Overview · Assets n · Checks n ·
  Documents n · Photos n · ROI`. An unknown key (the old `details`) lands on Overview; `?tab=roi` still deep-links
  from the Fleet ROI table; `?tab=assets&edit-asset=` still opens the bulk-stock sheet.
- **Overview** has no rail and is on the record-card kit (record cards, 2026-12-11): the lead `Stock` card (the photo,
  the stock line `12 owned · 3 out · 1 in service`, `modelStock`, derived on read, who holds what, the free-units
  summary), the checks card `Needs a look` (`modelHealth`: units in service, units overdue for test & tag, checks
  failing >= 25%; three rows then `and n more`; absent when nothing needs a look), Earning (the ROI read, last 12
  months) · Value (`$X to replace`, monthly rate; `No value yet`) · Reliability as fact cards, the Booked card (next 30
  days, `availability.modelBookings`, with the 14-day free strip), Accessories, Model · Technical · Compliance as
  label / value cards (a blank value is omitted), description, Recent. **Every other tab** has the rail (Stock, omitted
  on Assets · Value · Model · Technical · Accessories · Recent) built from the SAME `model-facts.tsx` blocks.
  `replacementCost` is absent for a `noFinancials` key and the blocks print nothing for it.
- **Assets** is a list, not two hand-built tables: segments (`All · Available · On jobs · In maintenance · Due for
  T&T · Needs attention`, Retired only when there is one), search, `Location` / `Condition` words, `LineRowList`
  (checkbox · Tag · Serial · Status · Condition · Location · Next due · On job · ⋯), sort through the ALLOW-LIST
  `ASSET_SORT_KEYS` (never `row[sortBy]`; cost is not a column), `Show n more`, `BulkBar` (`Edit n… · Move n… ·
  Schedule service n · Print labels n · Force return n · Retire n`). Next due and On job come from the existing
  `assets.rowExtras` (first 100 units). Verbs are `src/lib/row-actions/model-tabs.ts`; the hook
  `use-model-asset-verbs.tsx` wires them to EXISTING writes only: Retire / Reinstate through the shared
  `useRetireAssets` (one exact Undo), Move (each unit's audited write, one Undo over the batch), Schedule service
  (one maintenance record for the selection, its own Undo), Force return, `BulkEditDialog`, labels. **There is no
  per-row icon button and no Delete here**: Delete exists only inside the asset page's Retire dialog, for a bare
  unit (CLAUDE.md "Retire has an exact Undo, Delete is for a bare row"). Bulk stock rows offer Open · Edit (the
  `?edit-asset=` sheet) · Print label · Retire.
- **Checks** (`model-checks-tab.tsx` over the shared `check-list-section.tsx`, which the kit's Checks tab uses too): rows
  with number, label, description, type word, ⋯ (Move up / Move down / Remove…), select-all, bulk `Remove n`; `+ Add check`
  opens a picker that stays open; `Failure rates` as thin bars
  with a `high` flag from 25%. Remove only unassigns (past responses stay) and has no Undo.
- **Documents / Photos** (`model-files-tabs.tsx`): rows / a tile grid with checkboxes, ⋯ (Open, Download, Set as
  primary, Move earlier / later, Remove…), bulk `Remove n`, `Upload` (+ drop), through `/api/uploads` and
  `mediaWrites`. Remove deletes the stored file: confirmed, no Undo.
- **ROI** (`model-roi-tab.tsx`): words `Completed & invoiced · Including booked work`, `Last 12 months · All time`,
  `Show cost & payback` (absent for `noFinancials`), a `How is revenue counted?` tooltip link (its own
  `TooltipProvider`), then ONE lead card (record-card kit): `Earned · last 12 months`, the revenue as the card's one
  figure, `$n per unit · n units owned` on the quiet line (fleet cost and payback join that line, with the cost-recovered
  bar, only under `Show cost & payback`), never a grid of equal figures; a cut read is a `NoticeCard`. `Where it earned`
  rows end in `Show 25 more` (no totals footer: the lead card already says the total).
- **Free units · next 14 days, `held for #job`** (BK-A): `scheduleBoard.modelFree` is the Schedule Gear view's OWN row for one
  model (`deriveModelRow` over the same `loadSchedule` read, budget and `stockBackedQty` claim math: never a second
  availability formula; a day the read could not cover is `unknown`, printed as a dash). `heldFor` = the held claims
  (job not yet out) on today. It needs project read; without it the lead falls back to the unit-status `n reserved`.
  **The strip and its summary line show only when they say something** (DESIGN.md's "a surface answers, it never
  dumps"): when every day reads today's free count (`freeStripVaries` false), fourteen identical numbers would only
  repeat the stock line's `4 free`, so neither is drawn. A day that could not be read always shows.
- **Accessories read as a list** on the Overview and in the rail; the two editors (`ModelAccessoriesManager`,
  `ModelCustomAccessoriesManager`) open in a dialog from `Edit accessories` (`Add accessories` when there are none,
  `model:update`), never inline on the page. Both are Radix, so they are safe in the modal Dialog.
- **One `Edit model` link** (under Value); Compliance has none. A stored `0` weight or power draw prints a dash,
  never `0 kg` / `0 W` (an untouched form field, not a measurement).
- **Retired units** are returned apart (`models.detail.retiredAssets`: `isActive:false` + status RETIRED); owned counts,
  stock and labels never include them, the Assets tab lists them only in its Retired segment (Reinstate is the row verb).
- **Not built:** `Test & tag due` on the short New asset sheet is a read-only hint (the schedule registers on the first test).
- **Name:** `modelWrites` trims it (`tidyName`) on create, update and duplicate, so the API is covered too; `modelSchema`
  trims it in the form, where a name of only spaces reads as blank.
- **Duplicate** (`modelWrites.duplicateNative`, `model:create`) is the **create sheet pre-filled from the model**
  (`?duplicate-model=<id>`, `ModelSheet` mode `duplicate`): ONE write copies the edited fields (validated with a create's
  bounds and FK org-checks), the accessory plan (`modelBulkAccessories` + `modelCustomAccessories`) and the check items
  (`lib/modelDuplicate.ts`). Assets, bulk stock, photos and documents stay with the original; the SKU and the new-stock sale
  pool are not copied. The write records a manifest of the children it made in its audit row; the Undo
  (`undoDuplicateNative`, ids only, `model:create`) deletes the copy and those children only while the model is unedited with
  no dependents AND every child is still exactly as copied (nothing added, edited or removed).
- **New asset** on a serialised model opens the SHORT sheet over the page (`?new-asset=<modelId>`: Tag, Serial, Location,
  Condition, Purchase price, the T&T hint; `Create and add another`), through the same `useSerialisedSave`.
- **Print labels for all** is a browser-print QR sheet (`ModelPrintLabelsDialog`, no PDF type): one label
  per live serialised unit and bulk tag (`modelLabels`), retired units left out.
- **ROI `Show cost & payback`** hides fleet cost, payback and the cost-recovered panel until asked for; a
  `noFinancials` key gets none of it (the toggle is absent, `costRedacted`).

## Retire, Reinstate and Delete (UX Phase 12, D32/D33)

- **Retire** (the verb formerly called Archive; `assetWrites.archiveNative` and
  `bulkAssetsWrites.archiveNative`) sets `status: RETIRED` + `isActive: false` and retires the
  unit's linked T&T rows (`retireAssetCore`). Availability, "short by 1" and the jobs that hold
  the unit follow from the status (derived); nothing else is written. A deployed unit is warned
  about in the dialog. **Retire writes an exact-Undo snapshot into its own audit row**
  (`convex/lib/fieldEditUndo.ts`: before/after of `status` / `isActive`, plus the T&T rows it
  changed). `undoRetireNative({ id, auditId })` takes ids only and refuses (changing nothing)
  unless it is within 10 minutes (server clock), the caller is the author, it is the first Undo,
  and the asset and its T&T rows are still exactly as the Retire left them.
- **Reinstate** (`reinstateNative`) sets `isActive: true`, status `AVAILABLE`. T&T rows are NOT
  revived (the health checklist then reads `not registered` with `Register`). It has its own
  Undo through the same `undoRetireNative`.
- **One closure:** `src/hooks/use-retire-assets.ts` is the only caller of these writes for the
  Assets list, the asset page and the model page; its toast Undo reverses exactly the rows that
  call changed, each from its own audit id, and skips rows that were already retired.
- **Delete is only for a bare row** (`convex/lib/assetHistory.ts`, ONE rule): on a job, a
  maintenance link, a recorded T&T test, a check record, a scan log, a kit membership or an
  attached accessory each make the unit "has history" and `deleteNative` throws
  `ASSET_HAS_HISTORY` (the same rule gates bulk stock). Edits and Retire audit rows are not
  history. Delete has no Undo.
- **Model Archive is a true soft archive (behaviour change, owner ruling Q-S1).**
  `modelWrites.archiveNative` used to hard-DELETE every asset and bulk asset of the model; it
  now only sets `isActive: false`: the model leaves new quotes and pickers, its assets stay,
  units out finish on their jobs, reservations hold, quotes are unchanged. `restoreNative`
  (`Restore model`) brings it back; both are audited with the same exact-Undo snapshot
  (`undoArchiveNative`). API/MCP callers see the changed summary and the `undoable` return.
- **Cost fields** (`purchasePrice`, the model's `replacementCost` / `defaultPurchasePrice`,
  `fleetCost`) are ABSENT for a `noFinancials` API key on `assetDetail.bundle`,
  `roi.getModelRoi` and `roi.fleetInventory` (`convex/lib/gearCostFields.ts`).
- **`assetHealth()`** (`convex/lib/assetHealth.ts`, pure, derived on read): the asset Overview
  checklist (test & tag, service, condition, whereabouts, double bookings, open repairs). A
  check that cannot run says `not checked` and never passes; a unit with anything unchecked
  never reads `Ready to go`. A unit still out past its due-back day reads `Out, n days overdue`
  (`daysOverdueBack`, whole UTC days), and the `Now` fact prints the same `· n days overdue` after
  `Due back …`: one rule, never a second late formula on the page.
- **Blank money stays blank** on the model, asset and bulk schemas (`blankableNumber`,
  `src/lib/validations/blankable.ts`).

## Asset Status Lifecycle
```
AVAILABLE → CHECKED_OUT (via warehouse checkout)
AVAILABLE → IN_MAINTENANCE (via maintenance record)
AVAILABLE → RESERVED (manual)
CHECKED_OUT → AVAILABLE (check in with GOOD condition)
CHECKED_OUT → IN_MAINTENANCE (check in with DAMAGED condition)
CHECKED_OUT → LOST (check in with MISSING condition)
IN_MAINTENANCE → AVAILABLE (maintenance completed)
Any → RETIRED (manual)
Any → SOLD (sell-from-rental-stock, FROM_RENTAL_STOCK sale mode only — WS11 #950)
SOLD → AVAILABLE ("un-sell", explicit reversal)
```

**`SOLD` (WS11 #950)** is a second terminal status alongside `RETIRED`: set when a
serialized asset is sold out of the rental fleet via a `SALE` line item with
`saleMode: "FROM_RENTAL_STOCK"` (`sellSerializedAssetForSale`,
`convex/lib/saleStock.ts`), and it flips `isActive: false` the same way
`archiveNative`'s RETIRED path does, so dashboard counters and fleet ROI's
`isActive` filter drop the unit for free (see FEATUREDOCS/57). Unlike RETIRED,
SOLD has a dedicated, explicit reversal — the "un-sell" action
(`unsellSerializedAsset` / `unsellLineItemNative`) flips it back to
`AVAILABLE` with `isActive: true`. See FEATUREDOCS/67 for the full sales
line-item design.

## Categories
- **Routes**: `/assets/categories` (list table), `/assets/categories/[id]` (detail page)
- **Hierarchy**: Self-referential `parentId` on Category model. Table view indents children under parents.
- **Record Overview** (record-card kit, 2026-12-11) says each fact once: the header carries the parent (absent at top
  level, never `Top level`), the model count and a non-zero kit count; the lead card says what the state word means
  (`categoryLead`: `2 models without rates`, `Every model has a rate`, `No models of its own`, `Empty`) over the
  description, and the fact cards add only subcategories, the parent as a link, tags and the T&T default for its
  models, each absent when unset (never `None set`); the rail keeps only the T&T default.
- **List row ⋯** (`buildCategoryListRowActions`, `src/lib/row-actions/category-record.ts`): the record page's OWN verbs, so
  the two cannot disagree. `Add subcategory…` (top level only; the list's dialog is create-only), `Edit…` (opens the
  record's edit sheet, `?edit=1`), and the record's `Delete…` with the same confirm, through the ONE
  `useDeleteCategory` (`components/assets/category/use-delete-category.ts`: `deleteNative` + the toast's exact Undo).
  The list once deleted through the older `removeNative` (which refuses a non-empty category) behind a dialog that said
  subcategories "will also be removed", and edited through the full-replace `updateNative`, which cleared tags and the
  Xero code: neither is reachable from a page any more. Counts are plain figures (a zero is a muted 0; a subcategory's
  own Subcategories cell is a dash, it cannot have any).
- **Relations**: Category → Model[], Category → Kit[], Category → children Category[]
- **Detail page** (UX Phase 14, 14b-5, `CategoryRecord`): header word derived from the live counts (`2 models without
  rates`, `12 models`, `Empty`; a model with a rate of 0 HAS a rate), Overview (contents, parent, the default Test & tag
  class + interval), Models (with `Including subcategories`, which widens the read to the whole subtree via
  `categories.detail`'s `includeSubcategories`), Kits, Subcategories and History. Edit is the sheet (`?edit=1`).
- **Edit sheet** (`CategorySheet`, `categoriesEditWrites.editNative`): name, parent, icon, description, tags, Xero code and
  the default Test & tag class + interval. A plain `recordFieldEdit` with an exact `undoEditNative` (ids only: author,
  10-minute server window, once, compare-and-set). A save sends only what changed against the values the sheet opened
  with (`src/lib/changed-edit.ts`). A parent is a category of this org that is neither the category itself nor anything
  below it (no cycles; checked again on Undo).
- **Delete** (`categoriesEditWrites.deleteNative`) moves the category's models and kits to Uncategorised and its
  subcategories up to the deleted category's own parent (or the top), then removes it, and has an EXACT Undo
  (`undoDeleteNative`): the forward audit row records the whole stored category and the ids it moved; the Undo
  recreates the category under the same id and puts exactly those rows back, refusing as a whole unless each is still
  as the delete left it, its parent still exists, and no category with that id exists again. Author, 10-minute server
  window, once. A category holding more than 500 models, kits or subcategories is refused (move some out first). A
  category the org's settings name (`containerCategoryIds`, the deprecated `prepKitCategoryId`) is refused with
  `USED_BY_SETTINGS` (remove it in Settings first), so no id is left dangling; the one check
  (`convex/lib/categorySettingsRefs.ts`) also guards the older `removeNative` (which otherwise refuses only a category
  that is not empty). Those two keys are the only settings that store a gear category id; sub-hire
  `targetCategoryId` / `defaultTargetCategoryId` point at JOB categories, not these.
- **Default Test & tag class + interval (D77)**: `categories.defaultEquipmentClass` and `categories.defaultTestIntervalMonths`,
  both optional. A model's own value wins; otherwise its OWN category's (never a parent category's); otherwise the
  caller's fallback (class `CLASS_I`, the org's default interval). ONE resolver (`convex/lib/categoryTestDefaults.ts`)
  feeds the per-asset registration, the backfill and the model edit's propagation to its T&T items. A category's default
  applies when an item is registered or a model is saved; changing a category's default does not rewrite existing items.
  **A blank class means INHERIT**: `modelWrites` stores the model's own class only when the caller chose one (it no
  longer stores a hard `CLASS_I`), and the model sheet says what a blank class or interval would inherit (`inherits
  Class II · every 6 months from its category`). A model that already stores a class keeps it as its own (no backfill).
  **A model edit rewrites only the items that follow the model** (`convex/lib/testTagPropagation.ts`): an item's class,
  type or interval is rewritten only when it still equals the model's PREVIOUS effective value; an item set on its own
  is left alone, and an edit that changes no T&T default rewrites no item.
- **Permissions**: Uses `"model"` resource (no dedicated category permission resource)
- **Sidebar**: Under Assets with `Tags` icon, `resource: "model"`

## Assets registry, run 2
- **Next due prints the NEARER of `T&T` and `Service`** (`nearestDue`): `assets.rowExtras` returns `nextService`
  (`{ date, name }`, gated on `maintenance:read`, derived by `convex/lib/assetNextService.ts` from the model's active
  `serviceSchedules`: before the anchor the anchor, else the current cycle's due date unless THIS unit is already checked
  off on that cycle's generated record, then the next cycle). Never stored per unit.
- **Shelf** is derived from `locationId` alone (`convex/lib/placeShelf.ts`): a unit in a place that sits inside another
  prints the enclosing place as its Location and its own place as the cell's second line (`locationParentName` on every
  serial and bulk row).
- **Category** is a sort key (allow-list in `gearCostFields.ts`) and a `Group ▾` word (`groupKeyOf`).
- **Mixed serial + bulk table** (`convex/assetsMixed.ts` `listPage`): one filtered / sorted / paginated list of both kinds
  (bulk lines only for a caller who also passes `bulkAsset` read; serial-only segments and a condition filter list serial
  units only; no cost sort key). **The Assets page now reads it** (run 3): ONE table, `Kind` (Serialised / Bulk) is a filter
  word, not a dataset swap. A bulk line prints `bulk` as its Serial and `n of m in` under its model; its menu, href and
  Retire route by the ROW'S OWN kind (`rowKindOf`, `assetMenu`), the bulk bar's unit verbs act on the serial units in the
  selection and Retire takes every selected row (each to its own write, one Undo).
- **Bulk** `Move n to…` (the Bulk edit dialog's location), `Schedule service n` (the unit page's Schedule service dialog,
  ONE preventative maintenance job linking every selected unit, Undo = the existing `undoCreate`), `Print labels n`
  (desktop; the model page's label sheet).
- **`Export this view (CSV)`** replaces the full-registry export in the page ⋯: `exportAssetsView` (same shape as the
  Jobs one; no cost column) behind `asset:read`, for every reader.
- **Owner column** (opt-in, ⋯ › Columns): `ownerText` (`src/lib/asset-owner.ts`, the same one the asset page prints) over the
  asset's `ownerUserId` / `ownerName`; a unit with neither is `Owned`.

## Assets registry, run 3 (lists)
- `assetsMixed.listPage` takes `kind` (`serialized` | `bulk`) and its `segmentCounts` add a bulk line to `All` / `Retired`
  (so the strip's count matches the rows). Sorting keeps the allow-list (no quantity key: a bulk line has no per-unit status).
- **`Print labels for this view`** (`labelsAssetsView`, a capped sheet of `LABEL_ROW_CAP` labels, the same
  `ModelPrintLabelsDialog`) and `Show retired` join the page ⋯; `Export this view` now walks the mixed read.

## Models list, run 3
- **Manufacturer** is a filter word (`modelsList.listPage` `manufacturerIn`; options are `segmentCounts.manufacturers`, derived).
- **ROI** is an opt-in column: `roi.modelRoiPercents` (allocated revenue over fleet capital, the same snapshot rollups and
  counted statuses `getModelRoi` reads, computed on read, never stored). It is asked for ONLY once its column is on screen
  (the cells call `want`), is ABSENT for a `noFinancials` key or a caller who cannot read reports, prints `—` with no
  capital signal and `at least n%` when a model's rollups were cut at the per-model cap.
- **Bulk `Archive n`** is `useModelVerbs.archiveMany`: the SAME soft `archiveNative` per model (its own audit row and
  `fieldEditUndo` snapshot), skipped rows named, ONE Undo that reverses exactly the models that call archived.
- `Export this view (CSV)` (`exportModelsView`, no cost column) for every reader; the whole-registry CSV stays for `model:create`.

## Locations, Maintenance, Test & tag, Sales stock, Overbookings: lists run 3
- Every `Export this view (CSV)` is a server action (`src/server/list-export-gear.ts`, one `walkView` helper over the list's
  own paginated read and its own spec, `src/lib/list-export-walk.ts`); never a client-built CSV of "the page".
- Locations: capacity is a `FillBar` (amber past 85%; the phone folds the text fact), Last movement reads `Today 09:00` /
  `4 Nov`, `Parent` is a filter word (`parentIdIn`), `Print bin labels for this view`. Locations have no archived state, so
  there is no Archive (Delete stays a confirmed row verb).
- Maintenance: the Due cell reads `7d overdue` (red) / `Today` / `Done 4 Nov`; the status word is the record's OWN status
  (Overdue no longer replaces it) with `· pass` / `· fail` after it; `Assigned` is a filter word (`assignedToIdIn`) with
  `Mine` and `Awaiting parts` shipped views; `Asset <tag>` is a row verb.
- Test & tag: `Print tag` row verb and `Export registry (CSV)` (server default due-soon horizon).
- Sales stock: page ⋯ `Models` and `Export this view (CSV)`.
- Overbookings: `Job` filter word (the board's distinct jobs), page ⋯ `Schedule`, `Crew planner`, `Export this view`, `Print sheet`.
- Clients and Suppliers: `Export this view (CSV)` (money only when the list's read sent it).
