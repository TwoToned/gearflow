# Kit System

> _Owner: Jayden Nawotka · Last reviewed: 2026-07-23 (review quarterly — POLICY.md R-5.5)_

## Kits List Page (`src/components/kits/kits-list.tsx`, UX Phase 14)
A `ListPage` (config in `src/lib/list-views/kits.ts`) over `kitsList.listPage`: server-side search,
filter words (Category, Location, Tags), derived strip `All · Complete · Missing items · On a job`
(counts from `kitsList.segmentCounts`), one page per query via `useAuthedQuery`. A row's subtitle is the kit's
name and category (the count is the Items column, the phone row's right-hand figure). Columns: Items, Complete,
On job, Location; opt-in from ⋯ › Columns: Value (purchase price, redacted for a `noFinancials` key),
Condition, Tags. Row ⋯: Open, Edit, Force return (only for a kit that is out; confirm, no Undo). Bulk:
`Print list n` (a CSV of the selected kits) and `Force return n` (only when a selected kit is out; each
kit that is not out is skipped and the toast says so). Duplicate and Archive arrive with the kit record
(14b-2): a kit archive releases members and has no exact reverse yet.

## The kit record page (UX fidelity, §9n, `src/components/kits/record/*`)
`/kits/[id]` is the §4.2 page: `DetailHeader` (name, the DERIVED state dot-word from `kit.state`, `K-0042 ·
Audio · Warehouse A · 14 items`, Edit the one primary, ⋯), controlled `?tab=` words Overview · Contents ·
Checks · History · Files and a context rail on every tab but Overview. Rules live in `src/lib/kit-record.ts`
(health rows, headline `Can't go out / Nearly ready / Ready to go`, members with `Present` / `Missing` taken
ONLY from `state.missing`, never the stored status) and menus in `src/lib/row-actions/kit-record.ts`. The ⋯
holds Mark complete (only for the reported-missing marker, exact Undo), Print label…, New kit like this…
(the copy sheet), Force return… (only when out), Retire kit… / Reinstate and Delete kit… (own dialog).
Contents rows have a ⋯ (Open, Remove from kit…) and a bulk `Remove n from kit`; `Add items…` / `Add bulk
item…` reuse the existing dialogs. **Checks** (`kit-checks-tab.tsx`) is the SAME checklist as the model's
(`CheckListSection`, `src/components/assets/check-list-section.tsx`: numbered rows, ⋯ Move up / Move down / Remove…, bulk
`Remove n`, a quiet `+ Add check` link, never a red button or a trash icon per row); a `PER_ITEM` kit has no checklist of
its own, so the tab is one inset card (`Checks run per item`) pointing at the models. The Notes section is gone (D79): notes are a sheet field and show in
Identity. The booking calendar left the page (the booking shows in `Now`). **Overview is on the record-card kit** (record cards, 2026-12-11): a lead `Now` card (`Reserved on #2360 …`, `Out on
a job`, `Not on a job`, `Retired`) with `Open the job ›` when it names one, the checks card titled with the headline
(`RecordChecksCard`, shared with the location page: failing rows link to their fix, the clear ones fold), `Condition` ·
`Value` fact cards (`No value yet`; cost absent for a `noFinancials` key), Identity (`DetailCard`), the folded revenue
split and Recent. The rail prints the same facts (`RailFact`). The revenue split (`KitAllocationPanel`) is folded under `How this kit's revenue is split`, closed by default: it is a setting, not a fact to read at a glance (DESIGN.md, "a surface answers, it never dumps"). A stored `0` case weight prints nothing. Kit accessory activity lines name a stock accessory by its model (then its tag), never by its raw id; rows logged before this fix keep their old text.
**BK-A:** `Check by scanning…` / `Check by scanning ›` and the phone's sticky `Scan` open the Scan page's check form on this kit
(the one scan pipeline). A member row's `Book a repair…` is the existing Report issue dialog, and the page ⋯ has `Book a repair…` too (BK-A2): a small
unit picker (`kit-repair-picker.tsx`, tagged members only: a bulk item has no maintenance record) that hands the chosen unit to
the same dialog; it writes nothing itself and is absent without `maintenance:create` or with no tagged unit. **Retire, Reinstate and Remove from
kit each have an exact server Undo** (`convex/kitUndoWrites.ts`, ids only): Retire and Remove record what they released in their
own audit row (`details.kitUndo`, `lib/kitMemberUndo.ts`) and the Undo restores a member only while its asset is exactly as the
release left it (no kit, the released status, the release's `updatedAt` stamp; bulk stock is re-taken with the guarded
decrement) and refuses the whole Undo otherwise. Reinstate is its own write (`reinstateNative`, from RETIRED only, a field-edit
Undo). **Per-item `Mark missing` / `Mark present` is deliberately NOT built**: a kit's state is derived, a stored per-item flag
would be a second source of truth.

## Kit state is DERIVED (D75, `convex/lib/kitState.ts`)
Incomplete is derived from the kit's contents OR the stored `INCOMPLETE` marker (below); Reserved and
Available are derived. The stored physical statuses (`CHECKED_OUT`, `IN_MAINTENANCE`, `RETIRED`) are still
written by the warehouse and maintenance flows and still win. Precedence: Retired > Out > In maintenance >
Incomplete > Reserved > Available, so a missing item beats a reservation. An archived or retired kit is
unbookable (Retired wins); an archived or retired MEMBER counts as missing, so it makes the kit Incomplete
and unbookable too.
- **Missing**: a serialised member whose asset is gone, `LOST` or retired; a bulk member whose bulk asset
  is gone or holds less in total than the kit needs. A member in maintenance is "in repair", not missing.
- **Borrowed** (`convex/lib/kitBorrow.ts`): a serialised member packed or out on another job's loose line is
  named in `state.missing` with `why: "borrowed"` and the job, so the kit reads `Incomplete · 1 on job #2360`
  (`Incomplete · 2 on other jobs`), and the Contents row says `On job #2360`, never `Missing`. A borrow alone
  does not block the date-agnostic booking gate and is not "reported missing" at check-out; any other missing
  member or the marker still does. A cut read makes the state unknown (a dash), never a guess.
  Copy (`src/lib/kit-record.ts`): `Incomplete · {n} on job #N`, `Incomplete · {n} on other jobs`, contents row `On job #N`.
- **Reserved**: a parent kit line on the LIVE version of a confirmed-or-later job that has not ended.
  A job past its end whose kit line is still `CHECKED_OUT` keeps that booking (an overdue return), so an
  `On a job` kit always names its job in the On job column instead of a dash.
  A reservation never blocks adding the kit to a job (the dated double-booking check owns clashes).
- **The stored `INCOMPLETE` is the human-cleared "reported missing" marker** (review ruling on D75). A
  MISSING return of a kit writes it (`warehouseOps` `checkinKit`), because a kit with only bulk members has
  no `LOST` member to derive from (bulk `totalQuantity` is never reduced by a return). The derived state is
  (a member is missing) OR (the marker is set), and both block booking. ONLY `kitWrites.markCompleteNative`
  ("Mark complete" in the row menu, gated as a kit edit, with an exact field-edit Undo through
  `fieldEditUndo`) clears it: a found asset set back to `AVAILABLE` does not. Legacy `INCOMPLETE` rows keep
  blocking exactly as before. A kit with the marker can still have items added, archived or deleted.
- **Every surface prints the derived state.** The Kits list, the kit page (`kitDetail.bundle` carries `state`; header,
  Status section) and the location record's kit list (`locations.detail`) all read `convex/lib/kitState.ts`; the
  stored status is only the physical lifecycle. The kit page's header has `Mark complete` (absent without
  `kit:update`, with the same Undo) and its status select no longer offers Incomplete (and is hidden while the kit
  is reported missing). The kit sheet's Status is locked on a reported-missing kit. `kitWrites.updateNative` /
  `createNative` refuse to set the marker (only a MISSING return does) or clear it (only Mark complete does);
  re-saving a kit that carries it, unchanged, is fine. **Check-out refuses a kit reported missing**
  (`warehouseOps.checkoutKitPreflight`, shared by the single and batch deploy: `KIT_REPORTED_MISSING`, the same
  derived-OR-marker state as `loadKitBookingGate`, for the kit and each nested kit; the per-line deploy
  `checkoutItemsCore`, which MCP `dispatch_gear` calls, runs the same check on a kit parent line, and the batch
  report carries `code` beside `message`). The booking gate only runs at
  add-line, so a kit already booked on job B and then reported missing on job A's return would otherwise go out on
  B and have its marker overwritten; Mark complete is the way through.
- **The Kit sheet** (UX Phase 14, 14b-2; `src/components/kits/kit-sheet.tsx`, opened by `KitSheetHost` from `?new=1` /
  `?edit=1` / `?copy=1`): create, edit and duplicate in ONE `FormSheet`; there is no Status field. The host opens only for
  a caller who may (`kit:create` for New and Duplicate, `kit:update` for Edit) once their permissions have arrived,
  otherwise it drops the param with a toast. `kitSheetInitialOf` (`src/lib/kit-sheet-initial.ts`) is the ONE mapping from
  a kit read to the sheet's values: a stored `0` weight or price stays `0` (an unchanged save must not clear it), and the
  purchase date shows as `yyyy-mm-dd`. Duplicate keeps the case and the setup but not `purchasePrice` or `purchaseDate`
  (a different physical kit). `kitWrites.editNative` sets and CLEARS fields in one field-edit audit row; a save that
  changes nothing (an absent `tags` and `[]` count as the same) writes nothing and offers no Undo.
- **Kit cost follows the read line.** `purchasePrice` is `KIT_COST_FIELDS` (`lib/gearCostFields.ts`). A `noFinancials`
  key can neither set nor clear it through `editNative` or `createNative`, and its `undoEditNative` refuses as a whole
  (`NOT_UNDOABLE`) when the edit it would reverse touched it. `undoCreateNative` refuses once ANY of `kitSerializedItems`,
  `kitBulkItems`, `projectLineItems`, `kitMedia`, `kitCheckItems`, `groupTemplateItems`, `maintenanceRecords`,
  `checkRecords`, `assetScanLogs` or `kitRevenueAllocations` names the kit.
- **New kit with its contents (forms, Contents section).** The sheet's search-first `Contents` (create only; an edit
  manages members on the kit page) saves through `kitWrites.createWithContentsNative`: the kit and every member
  (serialized assets + bulk stock) in ONE all-or-nothing transaction and ONE CREATE audit row (cap 100 items,
  `assertBulkSizeOk`, needs `kit:create` and `kit:update`). The member rules are the shared helpers the add-member writes
  also call (`addSerializedMembers` / `addBulkMember`), never a second copy. Its Undo is the SAME `undoCreateNative`
  (extended, not forked): the audit row records each member row it added (id, the asset's prior location and stamp,
  the bulk quantity) and the Undo removes the kit only when every one is still exactly as the create left it and
  nothing ELSE names the kit; it returns each asset to where it was and the stock to the shelf. Any later change to a
  member refuses the whole Undo (`contents changed since`). `src/lib/kit-contents.ts` is the picker's one search / quantity /
  payload logic.
- **Reads are budgeted.** `kitsList.listPage` / `segmentCounts` draw every member, booking-line and
  member-count read from ONE per-call budget (`convex/lib/readBudget.ts`). A kit the budget cannot cover has
  `state: null` (the row prints a dash, never a guess), and the response says `truncated`. The strip is
  `All · Complete · Missing items · On a job · In maintenance · Retired`; the booking gate reads ONE kit and
  is never budgeted.
- **Sort is an allow-list** (`assetTag, name, condition, purchasePrice, category, location, state`); an
  unknown key, or `purchasePrice` for a `noFinancials` key, falls back to the default order, ascending
  whatever direction was asked.
- **The three booking gates use the one helper** (`loadKitBookingGate`): `lineItemWrites.addKitNative`,
  `groupTemplatesWrites.applyNative`, and `src/server/line-items.ts` `checkKitAvailability` (through the
  `kitsList.bookingGate` query). A kit blocks booking exactly when it is In maintenance or Incomplete.

## Borrowing a unit from a kit (`convex/lib/kitBorrow.ts`, `kitBorrowGuard.ts`)
A serialised kit member can be put on ANOTHER job's loose line (a hire that needs two receivers, not the rack).
A borrow is **derived, never stored**: a unit is borrowed while its `projectLineItemUnits` row is PACKED or
`CHECKED_OUT` on a line that is not under its own kit (`isBorrowUnit`), and it ends with no write when the unit is
cancelled, returned or de-prepped. **The catalogue never changes**: `asset.kitId` and `kitSerializedItems` stay as
they are, so nothing needs restoring.
- **ONE helper**, `kitBorrow.ts`: `loadBorrowedMembers(kit)` (kit side), `loadBorrowsForAsset(asset)` (unit side),
  `lineIsUnderKit`, `isBorrowUnit`. The hold window is `[start, max(end, now)]` while the unit is not returned (an
  overdue unit holds to today; a dateless job always overlaps). `null` means "could not read it" and every caller
  fails CLOSED (a refusal, `unknown`, or "not checked"), never a pass.
- **ONE guard**, `kitBorrowGuard.ts` `assertSerialisedAssetMayJoinLine` / `assertMayBorrow`, on every path that puts
  a serialised asset on a line (prep, check-and-pack, whole-line assign, the kit-member serial swap
  `reassignKitMemberSerial`, and the line `swap_asset` / `swapLineItemAsset`). A kit member on a line that is not its
  kit's is `ASSET_IN_KIT` unless the call carries `borrowFromKit: true` (only `prepItems` and `completeCheckAndPack`
  start a borrow; the scan confirm sends it; `completeCheckAndPack` is danger-high, so an API caller needs `confirm`).
  The kit-member serial swap passes `borrowFromKit: false`, so putting another kit's unit into a kit slot is
  `ASSET_IN_KIT`; a loose or same-kit unit still swaps. `swap_asset` throws the same shared `ASSET_IN_KIT`. A borrow
  then needs: the line's model (`KIT_BORROW_MODEL_MISMATCH`), an available kit (`KIT_UNAVAILABLE`: retired, out, in
  maintenance), the kit not on THIS job (one unit may not fill the kit slot and a loose line: `ASSET_IN_KIT`), the kit
  not booked on another live job over this job's dates (`KIT_BOOKED_ELSEWHERE`), and this unit not already on another
  job (`KIT_MEMBER_BORROWED`: one unit, one job). A borrow already on the line (deploy, re-prep) passes.
- **Kit state**: a borrowed member makes the kit read `Incomplete` with `why: "borrowed"` plus the job (see "Kit state
  is DERIVED"); `hasNonBorrowGap` separates a borrow-only gap. `loadKitBookingGate` deliberately ignores borrows (it is
  about state, not time); the time clash is `findKitConflict` (FEATUREDOCS/11).
- **Prep and deploy**: prepping a kit (`prepKitChildren` / `prepKitsBatch`; the batch skips that kit with its own
  error) and checking one out both refuse `KIT_MEMBER_BORROWED` while a member is borrowed by another job
  (`checkRecordOps.assertKitTreeMembersNotBorrowed`, `warehouseOps.assertKitsNotBorrowed`, for the kit and each nested
  kit).
- **Return**: `fulfillment.returnLocationFor` sends a returned borrowed unit to its KIT's location, not the job's
  return default, so it goes back on the kit's shelf. A force-return of the unit (`forceReturnAssetCore`) does the same.
- **Scanning** is `kitMemberScan` and its confirm `Take from kit K?` (FEATUREDOCS/12). A date move is NOT warned about
  a borrow overlap before it saves (`useDateMoveGate` reads `overbookingBoard.dateMoveImpact`, which does not know
  borrows); after the save the clash shows in Overview readiness (`projectConflicts`, FEATUREDOCS/11), and deploying
  the kit is blocked while the unit is on the other job.
- **Known limitation**: a borrow out of a kit nested inside another kit is not flagged on a date move.

## Data Model
- `Kit` has own `assetTag`, `status`, `condition`
- `Kit.checkMode`: `KIT_LEVEL` (default) or `PER_ITEM` — controls whether kit-level check items are used or each child uses its model's checks
- Contents: `KitSerializedItem[]` (Kit → Asset, one asset per kit) and `KitBulkItem[]` (Kit → BulkAsset with quantity)
- `KitCheckItem[]`: check items assigned to the kit (used when `checkMode=KIT_LEVEL`)
- Join tables use `addedAt` (not `createdAt`), plus `position`, `sortOrder`, `addedById`, `notes`
- `kitAccessories[]` (`convex/schema.ts`, `by_kitId`): the kit's Default / Optional extras, a stock item (`bulkAssetId`) XOR free text (`name`), at most 200 per kit. Not a catalogue member: it never touches `asset.kitId`, `kitSerializedItems` or bulk availability. See "Kit accessories on the kit page".

## Kit Form (`KitForm`)
`src/components/kits/kit-form.tsx` — the create/edit form (`/kits/new` +
`/kits/[id]/edit`, edit pre-fills, both reuse the component), on the shared
`SmartFormLayout` shell (see [08-assets § Shared shell](./08-assets.md)). Helper
rail + live preview, single clean page, "More details" accordion.

- **Sections:** Identity (name, asset tag — `AssetTagInput` mono, pre-filled via
  `peekNextAssetTags(1)`; category + location `ComboboxPicker`, location with
  inline `QuickCreateLocation`; status / condition / check-mode registry `Select`s
  with explicit `SelectValue` children) → **Contents** (kit membership is managed
  on the kit's detail page, NOT in this form — the section links there once the kit
  exists; the create/edit form has never carried a member builder) → Case
  information (case type / dimensions / weight) → "More details" accordion
  (purchase date / price, description, notes, tags).
- **Check mode** — the field-level hint switches copy between `KIT_LEVEL`
  ("checked once, contents inherit") and `PER_ITEM` ("each asset gets its own model
  checks"), preserving the original behaviour.
- **Live preview** — kit card (`Boxes` icon + name + asset tag in mono + status
  pill via `StatusIndicator category="kit"` + a check-mode chip).
- **Preserved:** same `kitSchema`, all fields, and `kit` create/update permission
  gates on the route pages. Native `<select>` for status / condition / checkMode
  swapped for registry `Select`. Submit is browser-direct via `useKitWrites()`
  (`src/hooks/use-kit-writes.ts`), calling `convex/kitWrites.ts`'s
  `createNative` / `updateNative` mutations (the old `createKit` / `updateKit`
  server actions are gone).

## Line Item Representation
- Parent line item: `kitId` set, `isKitChild: false`, `pricingMode` = `KIT_PRICE` or `ITEMIZED`
- Child line items: `isKitChild: true`, `parentLineItemId` pointing to parent
- Detection: `!!lineItem.kitId && !lineItem.isKitChild` = kit parent
- Children can themselves be kits (nested kits)
- Kit extras are `childKind: "ACCESSORY"` children of the kit parent line (`isKitChild: true`, no `parentUnitAssetId`). They are never priced, never in an ITEMIZED kit's total, excluded from `kitChildrenOf` and from the `kit_added` member count, and the kit row's qty counts members only (`kitMemberCount`). Detail: FEATUREDOCS/48 "Kit accessories (kit lines)".

## Nested Kits
- A kit inside another kit becomes a child line item with its own `kitId`
- Queries must include 2 levels of `childLineItems` with `kit: true` to render nested kit contents
- This applies to: warehouse page, project page, PDF document API route, pull sheet queries
- UI renders nested kits with chevron expand, Container icon, Kit badge, and indented grandchildren

## Pricing Modes
- **KIT_PRICE**: Single price on parent row, children carry no price
- **ITEMIZED**: Individual prices on each child row; the parent has no price of its own but CARRIES the members'
  total (below). The pricing toggle (`kitPricingWrites`, exact Undo) prices members by the same helper and carries the
  same total; per job, a bulk member's quantity (up to the kit's own quantity) can change and a member can come off
  (`kitMemberWrites`, exact Undo, refused once picked/prepped/out), both through `syncItemizedKitForLine`;
  `Sync members` restores the catalogue shape.

### ITEMIZED kit money: the parent line carries the members' total
`recalcProjectTotals` never counts an `isKitChild` row (it would double-count a KIT_PRICE kit's contents), so the
members of an ITEMIZED kit bill ONLY through the kit's parent line. One rule, one home
(`convex/lib/kitItemized.ts` + the pure `kitMemberPricing.ts`): **an ITEMIZED parent's `lineTotal` = the sum of its
non-cancelled members' `lineTotal`s, blank (absent) when no member is priced, never $0.** It is derived, never typed;
`syncItemizedKitTotal` / `syncItemizedKitForLine` are the only writers, called by kit add (`createKitLineItemCore`, so
`addKitNative` and a group-template apply), `patchNative` / `patchManyNative` (a patch of the kit line or a member),
`resyncProjectKitsNative` and `recalcAutoPricedLinesNative`, each followed by `recalcProjectTotals`. A new path that
changes a member's price or quantity calls it too. (This was a billing bug: kit add never set the parent's total, so an
ITEMIZED kit added $0 to the job.)

- **Members are priced like any gear line** (owner decision 2026-12-01): the date-blended day/week charge over the job's
  dates (`computeBlendedCharge`, billed at duration 1, with its `priceBreakdown`, so the stale-rate recalculation
  re-prices a member too), times the member's quantity (a bulk member scales like a bulk line). Guarded on the model
  having a rate (`dailyRate != null || weeklyRate != null`): with neither, a member is unpriced, never a price-looking
  $0 and never a fake breakdown. `defaultRentalPrice` is no longer read here.
- **The pricing lock lives inside the helper.** On a pricing-locked LIVE version the sync is a no-op, so the carried
  total stays frozen (a member quantity edit and a resync land structurally but never move money); `patchNative` also
  leaves the kit line's `lineTotal` alone instead of recomputing it from a price it does not have. A kit ADDED on a
  locked live version defaults to $0 like every new line, members unpriced; a non-live version is exempt.
- **Documents:** a client document (members hidden, `showKitChildren: false`) prints the kit row with the carried
  total; with members listed beneath (the warehouse docs print no money) the kit row stays `-` so a figure never prints
  twice.
- **Existing data — owner-run backfill, unquoted jobs only.** Kits added before this fix carry no total. The
  `internalMutation` `convex/backfillItemizedKitTotals.ts` (`backfillItemizedKitTotalsPage`, args `orgId`, `cursor`,
  `numItems`, `dryRun` — defaults to true) lists the ITEMIZED kit parents with no `lineTotal` and at least one priced
  member per project, classified UNQUOTED (no SENT / ACCEPTED / EXPIRED quote by `effectiveQuoteStatus`, no ISSUED
  invoice, not a template, not pricing-locked) or REVIEW (with reasons). A dry run changes nothing and returns both
  lists (project id / number / name / status, kit line ids, the delta); `dryRun: false` fixes only the UNQUOTED
  projects through the helper + `recalcProjectTotals` (one audit row each) and returns the REVIEW list untouched.
  Nothing runs it automatically. A whole-job resync deliberately does not reprice a kit that never carried a total.

### Discount (issue #883)
`KIT_PRICE` kits support a flat `$` discount off the parent row's
`unitPrice`, set at add time in `KitAddForm`. Reuses the existing
`ProjectLineItem.discount` field (no schema change — kits never had their
own pricing table) via `createKitLineItemCore` /
`convex/lineItemWrites.ts` `addKitNative` /
`useLineItemWrites().addKit()`. Not available in `ITEMIZED` mode — there's
no parent-row price to discount against; discount each child individually
via `EditLineItemDialog` instead. Validated by the existing
`assertLineMoneyFields` bound (finite, 0–999999.99) shared with every
other line-item discount.

## Warehouse Operations
- Kit checkout: `checkOutKit()` — atomic transaction updating kit + all member assets + grandchildren (nested kits)
- Kit checkin: `checkInKit()` — same pattern, handles grandchildren
- `checkOutItems` skips already-deployed line items during partial re-deploy (no "already deployed" errors)
- If scanning a member asset, warehouse shows "scan the kit instead"
- In warehouse UI, kit items detected by `kitId` must route to `kitCheckOutMutation`, NOT regular `checkOutItems`
- Live warehouse page calls these browser-direct: `convex/warehouseWrites.ts`
  (`checkOutKit`, `checkInKit`, `checkOutItems`, `checkInItems`) via
  `src/hooks/use-warehouse-writes.ts`. The same-named functions in
  `src/server/warehouse.ts` are retained only as int-test entrypoints against
  real Postgres + Convex, not the live call path.

## Kit Verification
- Before deploying or returning a kit, unverified items trigger a confirmation dialog
- `verifiedKitItems` Set tracks confirmed line item IDs
- Verification circles are clickable (manual toggle) for all children and grandchildren — not scan-only
- `collectAllVerifiableIds(children, mode)` filters by mode: deploy counts non-CHECKED_OUT items, return counts CHECKED_OUT items
- Dialog shows "X/Y items verified" with option to proceed or cancel
- "Deploy Verified" automatically includes nested kit parent line items when grandchildren are verified

## Bulk stock accounting
A kit's bulk members leave `bulkAssets.availableQuantity` **when they are added to the kit** (`kitWrites.addBulkItemNative`) and return to it when removed or the kit is archived. Deploy, return, un-deploy, un-return and force-return **never** adjust bulk availability — the stock is already out of the pool. Consuming it again at deploy double-counted it and failed with "Insufficient stock" whenever the kit held all of a bulk asset. `checkoutKitPreflight` also rejects a kit that is already `CHECKED_OUT`.

## Force Return
- `forceReturnKit()` (`convex/warehouseWrites.ts`, called via `src/hooks/use-warehouse-writes.ts`) resets kit + all children (including nested kits and grandchildren) to AVAILABLE, sets line items to RETURNED, always resets location (even to null if no default)
- Bulk force return available from kit list page selection bar

## Delete Kit
- Two-tier delete exposed via `DeleteKitDialog` on the kit detail page
- `archiveNative` (`convex/kitWrites.ts`, soft delete): releases serialized assets, restores bulk quantities, sets `isActive=false, status=RETIRED`. Always available while kit is AVAILABLE + active
- `deleteNative` (`convex/kitWrites.ts`, hard delete): blocked when any `ProjectLineItem` references the kit (historical data preservation). Transaction clears `kitId` on assets, deletes `KitSerializedItem`/`KitBulkItem`/`KitCheckItem`, removes the `Kit` row
- `deletability` query (`convex/kits.ts`) feeds the dialog: returns `{ canArchive, canHardDelete, referencingLineItems, reason }` so the UI disables the hard-delete option with a human-readable reason
- Permission gate: `kit:delete`
- `deleteNative` also deletes the kit's `kitAccessories` rows (`deleteKitAccessories`, org-filtered; kit-scoped metadata with no history). There is no Undo for a hard delete.

## Group Templates with Kit Items
- `GroupTemplateItem` supports **either** a `modelId` **or** a `kitId` (Zod XOR refine in `src/lib/validations/group-template.ts`)
- Enables flexible packages: a "Drum Mic Kit" template = 2x SM57 model + 3x e904 model; a "FOH Package" template = 2x SM57 model + 1x rack kit (rigid)
- `saveGroupAsTemplateNative` (`convex/groupTemplatesWrites.ts`) captures both model-backed and kit-backed parent line items from the source group (skips free-text lines and `isKitChild` rows)
- `applyNative` (`convex/groupTemplatesWrites.ts`) splits template items into model vs kit at apply time, atomically in one mutation (no separate post-commit step, unlike the old `src/server/group-templates.ts` split):
  - Model items are created as `ProjectLineItem` rows alongside the new `ProjectGroup`, in the same mutation (rate pulled from the model at project's rental period)
  - Kit items are expanded inline, once per unit of `quantity` (so "2x rack kit" becomes two independent parent rows, matching physical pull behavior)
  - Kit availability is a non-throwing pre-check per kit: an unavailable/double-booked kit is skipped (with a warning collected in `kitWarnings[]`) rather than aborting the whole apply, so warehouse staff still get the model items
- Project totals are recalculated inline (org tax rate) as part of the same mutation when any kit items were expanded
- Activity log summary includes skipped kit warnings

## Catalog changes after a kit is already on a project — resynced on demand, not automatically

A kit's member list is snapshotted onto the project as concrete child
`ProjectLineItem` rows at `createKitLineItemCore` time (see "Data Model" above) —
there is no live join back to `KitSerializedItem`/`KitBulkItem`. Editing a kit's
membership after it's already on an open (not-yet-checked-out) project does
**not** retroactively add/remove the project's child rows on its own.

`resyncProjectKitsNative` (`convex/lineItemWrites.ts`, reconcile core in
`convex/lib/kits.ts`'s `reconcileKitLineChildren`) closes that gap the same way
`resyncProjectAccessoriesNative` (FEATUREDOCS/48) does for accessories: an
explicit, PM-initiated, per-project action — never a trigger on the catalog
write itself, since editing one kit can affect many open jobs at once and an
already-quoted job's composition shouldn't change out from under the PM without
them asking for it. Surfaced as the "Sync kits" toolbar action next to "Sync
accessories" in the Equipment tab (`src/components/projects/equipment-tab.tsx`).

For every kit parent line (`kitId` set, not itself a child) with no deployed
unit anywhere on the line — parent or member child, since kit fulfillment can
deploy members one at a time (`kitLineHasDeployedUnit`) — it diffs the line's
current children against the kit's CURRENT membership:

- A member no longer on the kit: its child line (+ units) is deleted.
- A member the kit doesn't have a child for yet: a new child line is inserted,
  same shape `createKitLineItemCore` would create for it.
- A kept bulk member whose kit-configured `quantity` changed: the child's
  `quantity` (and, in `ITEMIZED` mode, its price) is rescaled to match.
- After reconciling, an ITEMIZED kit's carried total is re-synced (see "ITEMIZED kit money") and the job recalculated.

**Pricing a newly-added member** mirrors `createKitLineItemCore` exactly, which
is what answers the "needs its own design pass" question this section used to
raise: `ITEMIZED` prices the member by the shared member rule (date-blended
rate, see "ITEMIZED kit money"), same as at add-time; on a pricing-locked live
version a new member lands unpriced; `KIT_PRICE` leaves it unpriced, because the bundle price is a
hand-set number on the PARENT row and a new member can't assign itself a share
of it — resync never touches the parent's own price. The mutation returns
`unpricedChildrenAdded` for exactly this case (a `KIT_PRICE` addition, or an
`ITEMIZED` member whose model has no rate configured) so the toolbar can flag
"N added — review pricing" instead of implying every resync leaves the job
fully priced.

Never touched: an existing kept child's price when the kit member's own model
rate changes after the fact — the same "office decides" boundary
`resyncProjectAccessoriesNative` draws around a kept accessory. Repricing an
already-quoted child from a catalog-rate change is a distinct, un-designed
feature, not part of membership resync.

## Kits list, run 3
- Row ⋯: `Job #n` (the booking's job, `state.booking.projectId`), `Print list`, `Archive…` (red, confirmed; offered only for a
  kit the server would retire: Available or Incomplete) and `Reinstate` on a retired kit. Archive is the kit RETIRE
  (`kitWrites.archiveNative` / `kitUndoWrites.undoArchiveNative`: the Undo puts the kit and every released member back and
  refuses naming why if any moved on); Reinstate is `reinstateNative` (the kit comes back empty).
- Bulk `Archive n` runs the same write per kit through `runBulk` (a kit that is out is skipped and named) with ONE Undo for
  the batch. There is no bulk `Duplicate` (a copy needs a tag reserved per kit and a decision on members).
- `Condition` is a filter word (`kitsList.listPage` `conditionIn`; absent reads GOOD). Page ⋯: `Export this view (CSV)`
  (`exportKitsView`, no cost) and `Show retired kits`.

## Kit accessories on the kit page

A kit's Default / Optional accessories ("extras": a bulk stock item or a typed name, never priced) are
managed on the kit page's **Contents** tab under **Accessories** (`src/components/kits/record/kit-accessories.tsx`,
live from `kitAccessories.listByKit`). Add / Edit / Remove are absent without `kit:update`; each write announces
ONE toast whose Undo is `kitAccessoriesWrites.undoNative` (ids only, `useKitAccessoryWrites`). The 200-row cap and
duplicate refusals are the server's own messages.

**Writes and the job.** `kitAccessoriesWrites` `addNative` / `updateNative` / `removeNative` each record an audit row that the exact
ids-only `undoNative` reads (refuses unless the row is still as the write left it). A row is a stock item or free text, never both;
inclusion is `DEFAULT` or `OPTIONAL`. On a job the extras expand as ACCESSORY children of the kit line (FEATUREDOCS/48, FEATUREDOCS/12
for the warehouse). The kit page's list is `ModelAccessoriesManager` parameterised by owner (model or kit), the same component the model page uses.
