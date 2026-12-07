# Borrowing units from kits, and kit accessories

> _Owner: Jayden Nawotka · Status: design, approved approaches 2026-12-05. Part 1 (borrow from a kit) and Part 2 (kit accessories) are both built._

Two independent pieces, built in this order:

1. **Borrow from a kit** — put a loose unit on a job even when every unit of that model lives in a kit.
2. **Kit accessories** — Default / Optional extras on a kit (extension cables etc.), chosen per job.

## Why

EW-DX receivers live in kits (racks). Plenty of hires need two channels, not a rack. Today the only way
to send two loose units is to pull them out of the kit in the catalogue and put them back later, which
breaks every job the kit is booked on. Same pain for kit extras: an extension cable that only travels on
some jobs means editing the kit, resyncing the job, then editing the kit back.

## Goals

- A loose model line (e.g. `2× EW-DX EM 4`) can be fulfilled at pick with units that are kit members.
- Availability is unchanged for the loose line: it counts against the model's total stock, which already
  includes kit members, while booked kits' contents already count as demand. All kits booked ⇒ the loose
  line is `Short n` exactly as today.
- A kit with a borrowed member reads **Incomplete** and cannot be deployed.
- You cannot borrow from a kit that is booked on another job whose dates overlap the borrowing job.
- You cannot book a kit onto a job whose dates overlap a job currently holding one of its members.
- A kit can carry accessories marked Default or Optional; each job picks which ones travel.

## Non-goals

- Choosing the source kit at booking time (owner decision: the kit is chosen **at pick**, by what the
  packer scans).
- Borrowing bulk stock from a kit. Bulk is already pooled by `totalQuantity`; a kit's bulk members stay
  as they are.
- Assigning a specific kit unit to a line in the office (`ASSET_IN_KIT` on `addNative` / `patchNative`
  stays). Borrowing happens only in the warehouse.
- Partial kits (booking a kit with only some members). Not built.
- A new "Short" kit status. The kit uses the existing **Incomplete** state (owner decision).

## Anti-goals

- A borrow that changes the kit's catalogue contents. The unit never leaves `kitSerializedItems` and its
  `kitId` never changes. (That was option B, rejected: it desyncs every job the kit is booked on and a lost
  unit silently shrinks the kit.)
- A stored "borrowed" flag. Whether a member is borrowed is **derived** (CLAUDE.md "Kit state is
  DERIVED"); a stored flag would be a second source of truth.
- A second kit-clash formula. There are two today (`findKitConflict` in `convex/lib/availabilityCore.ts`,
  and its own copy inside `checkKitAvailability`, `src/server/line-items.ts:298-358`). This work merges
  them into ONE query-capable function first (`ctx: Pick<QueryCtx, "db">`), then extends that one.
- A second accessory engine. Kit accessories reuse the model-accessory machinery (`accessoryPlan`,
  `accessoryInclusion`, ACCESSORY child lines, the add-time picker, the deploy gate).

## Approaches considered

**Part 1 — what a pull from a kit does**

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | **Borrow in place.** The unit stays a kit member. Being prepped/out on another job's loose line is derived from that job's unit rows and makes the kit Incomplete. Back on the shelf ⇒ kit whole again, nothing to write. | Needs the kit-state and clash reads to look at member unit rows. No schema change. |
| B | Detach on pick, re-attach on return (existing Remove-from-kit + Undo). | Changes catalogue contents; jobs with the kit booked drift; a lost unit shrinks the kit quietly. |
| C | "Partial kit" line chosen at booking. | Booking-time decision (ruled out); pricing gets messy. |

**Part 2 — kit extras**

| | Approach | Trade-off |
|---|---|---|
| **A (picked)** | **Kit accessories**, same shape as model accessories: Default / Optional per kit, per-job `accessoryPlan` on the kit line, expanded as ACCESSORY children of the kit parent line. Stock leaves the shelf only when a job takes it. | New table + a kit branch in the resolver. |
| B | Mark existing kit members "optional". | Kit bulk members leave `availableQuantity` when added to a kit, so the cables would be locked away from every other job permanently. |

---

## Part 1 — Borrow from a kit

### The one derived fact: "borrowed"

A kit member asset is **borrowed** when it has a `projectLineItemUnits` row that:

- is not `CANCELLED` / `RETURNED`,
- is `prepStatus: PACKED` or `status: CHECKED_OUT`, and
- is **not** under that kit's own parent line (i.e. the unit's line is not a child — at any depth — of a
  parent line with `kitId === member.kitId`).

Read with `projectLineItemUnits.by_organizationId_assetId_status` (or `by_assetId` + org check). The
result carries the borrowing job (id, number, name, project window via `getProjectWindow`).

Lives in ONE helper, `convex/lib/kitBorrow.ts` (`loadBorrowedMembers(ctx, orgId, kitId, budget)`, pure
`isBorrowUnit(...)`). Everything below reads it; nothing else re-derives it.

A borrow therefore starts when the unit is prepped onto the loose line and ends when it is returned,
de-prepped or the line is cancelled — no write is needed to end it, and every existing Undo (un-prep,
un-deploy, un-return) ends or restores it automatically.

### Kit state

`convex/lib/kitState.ts`:

- `KitMissingItem.why` gains `"borrowed"` (with `projectId`, `projectNumber`, `projectName`).
  `missingMembers` / `deriveKitState` take the borrowed set as an input; a borrowed member makes the kit
  **Incomplete** through the existing precedence (Retired > Out > In maintenance > Incomplete > …).
- Copy everywhere the state prints (kit list, kit page, location record): `Incomplete · 1 on job #2360`.
  The kit page's Contents row for that member shows `On job #2360` (link) instead of `Missing`.
- `loadKitStates` reads borrows from the same `ReadBudget` (a cut ⇒ `state: null`, never a guess).

### What a borrow blocks

1. **Deploying the kit.** `checkoutKitPreflight` (`convex/warehouseOps.ts`) refuses with a new code
   `KIT_MEMBER_BORROWED` (`src/lib/api/errors.ts`), naming the unit and job, for the kit and each nested
   kit. Same for `checkoutItemsCore` on a kit parent line (MCP `dispatch_gear`) and the batch deploy.
   Verifying (scanning) a borrowed member on the kit's own job is refused with the same message.
2. **Booking the kit onto an overlapping job.** The ONE kit-clash function (merged, see anti-goals) also
   treats each borrow as a booking of the kit by the borrowing job, over a **hold window** = the borrowing
   job's project window, with the end extended to `max(end, now)` while the unit is still not returned
   (an overdue unit keeps blocking until it is physically back). Callers that already use a kit clash
   pick it up with their existing message/UI: `addKitNative`, `groupTemplatesWrites.applyNative`,
   `checkKitAvailability` (kits list / kit add pre-check). The Schedule is per-model and is not changed.
   `reservationConflicts` is per asset; the builder verifies it already flags a borrowed member (the
   kit's member line and the loose line both name the asset) and adds a test pinning it — that is what
   makes Overview readiness warn, AFTER the save, when a later date move puts the kit's job and the borrowing job
   into overlap (`useDateMoveGate` reads `overbookingBoard.dateMoveImpact`, which does not see borrows, so
   nothing warns before the save; deploy of the kit is blocked while the unit is on the other job).
3. **Not** the date-agnostic booking gate. `loadKitBookingGate` ignores `why: "borrowed"` so a kit whose
   unit is out this week can still be booked for a non-overlapping job next month. (Builder's call made
   explicit: "Incomplete" from a borrow is time-bound; "Incomplete" from a lost/retired member is not.)

### Borrowing at pick

Warehouse job page, To pick stage, scan pipeline (`useWarehouseScan` →
`src/lib/warehouse-scan-classify.ts` → `prepItems`).

- **Lookup, every stage** (`src/server/warehouse.ts:65-71`, `src/lib/warehouse-scan-classify.ts`
  `memberPlan`, `src/server/warehouse-deprep-scan.ts:42`,
  `src/components/warehouse/job/use-durable-scans.ts:27-29`): today each refuses a kit member before any
  mode handling. A kit member that already has a borrow unit on THIS job is treated as that loose line's
  unit at every stage (Prepped, Out/return, Returned/de-prep), so it returns and de-preps by scan like any
  loose unit. At To pick, a scanned kit member whose
  kit is **not** on this job, and the job has a loose (non-kit-child) line of the same `modelId` with
  room left, resolves to that line with `borrowFromKit: { kitId, kitTag }` instead of the
  `kit_member` refusal. No matching line ⇒ today's refusal (`This asset is in a kit (K-0042) not on this
  job.`). Kit on this job ⇒ today's kit-member verify (unchanged).
- **Confirm**: the classifier returns a new plan `{ kind: "borrow", lineItemId, assetId, kitTag }`; the
  scan sheet asks `Take from kit K-0042?` → `Take it` / `Cancel`. The scan sheet's existing
  "Remember for the next n" applies, so scanning 4 receivers asks once.
- **Server guard** (authoritative; the client prompt is UX). ONE check, `assertSerialisedAssetMayJoinLine`
  (`kitBorrow.ts`), placed where a serialised unit is created/assigned on a line (e.g.
  `ensureSerialisedUnit`) so EVERY path hits it: `prepUnit`, direct deploy with an `assetId`
  (`checkOutSerializedItem` via `checkOutItems` / MCP `dispatch_gear`), `reassignLineItemUnit` /
  `swap_asset`, `quickAddAndCheckOut`. For a kit member not under its own kit's line:
  - already a borrow unit on this line ⇒ allowed (deploy / return of a borrowed unit);
  - otherwise a NEW borrow is allowed only from prep with an explicit `borrowFromKit: true` (the scan
    sheet's confirm) or `completeCheckAndPack` (also takes `borrowFromKit`); every other path (including the
    kit-member serial swap and `swap_asset`) refuses with the existing `ASSET_IN_KIT`. `completeCheckAndPack`
    is danger-high, so an API/MCP agent can start a borrow only with `confirm: true`, and it goes through the
    full guard below. No new agent-reachable operation, no new `agentOps` entry.
  A new borrow is then checked by `assertMayBorrow(ctx, { orgId, projectId, kitId, assetId })`, which refuses:
  - `KIT_BOOKED_ELSEWHERE` — the kit has a live parent line on another job whose project window overlaps
    this job's (`findKitConflict`'s own rule, so pencilled jobs count exactly as they do for kit clashes);
  - `KIT_UNAVAILABLE` — the kit is out, in maintenance, retired or archived;
  - `KIT_BORROW_MODEL_MISMATCH` — the line's `modelId` differs from the asset's.
  Dateless borrowing job: refuse if the kit has any live booking on another job (nothing to compare).
- Asset-level accessories of the borrowed unit expand on the loose line as for any loose serialised unit
  (`expandAccessoriesForAsset`) — no change.

### Return

The borrowed unit returns through the normal loose return (`checkinItems`). Its `kitId` never changed, so
it is a kit member again the moment the unit row is `RETURNED`. **Location**: a returned borrowed unit is
set to its kit's `locationId` (it goes back in the case), not the default return location. Put-away keeps
refusing kit members (`scan the kit instead`).

### Availability (no change)

Model math (`computeModelAvailability`, overbooking sweep, Gear grid) already counts kit members as stock
and booked kits' member lines as demand. A loose line therefore goes `Short n` when the kits hold
everything. No kit-level heads-up is added (the loose line's own `Short n` is that signal).

---

## Part 2 — Kit accessories

### Data

New table `kitAccessories` (mirrors `modelBulkAccessories` + `modelCustomAccessories` in one table):

```
id, organizationId, kitId,
bulkAssetId?            // stock item, XOR
name?                   // free-text (not in inventory)
quantity                // per kit
inclusion?              // "DEFAULT" | "OPTIONAL", absent = DEFAULT
sortOrder?, notes?, addedAt, addedById
index by_cuid, by_organizationId, by_kitId, by_bulkAssetId
```

Unique on `(kitId, bulkAssetId)` for stock items. Every read by `kitId` / `bulkAssetId` is org-checked.

The kit parent line's existing `accessoryPlan` field (same shape as a model line's) holds the per-job
choice: `excluded` (Defaults dropped, with `excludedReasons`), `added` (Optionals opted into, optional
quantity override). Absent plan = every Default, no Optionals.

### Resolver

A kit branch in `computeWantedAccessorySet` (`wantedSetForKit`, `convex/lib/fulfillment.ts`) reads the kit's
`kitAccessories` rows (org-checked, `.take(200)`) and feeds them through the SAME helpers a model line uses
(`isWantedModelBulk`, `resolveWantedModelBulkEntry`, `isCustomAccessoryOn`), so there is no second plan-application
logic. A kit line's plan keys are checked server-side against that kit's own rows (`assertKitAccessoryPlanKeys`). Extras
become ACCESSORY children (`isKitChild: true`, `childKind: "ACCESSORY"`, `parentLineItemId` = kit parent
line, `parentUnitAssetId` absent — the kit has no serialised parent unit). Each extra's quantity = kit
accessory quantity × kit line quantity (1 for a kit).

### Where it's managed / chosen

- **Kit page → Contents tab**: a new `Accessories` section below members, same component pattern as the
  model page's `ModelAccessoriesManager` (add stock item or free text, quantity, Default/Optional, notes,
  edit, remove). Writes in `convex/kitAccessoriesWrites.ts` with exact Undos (field-edit Undo for edit, row
  op Undo for add/remove), gated `kit:update`, `agentOps` danger `low`/`medium`.
- **Adding a kit to a job**: the Equipment AddBar's kit path shows the same accessories picker the model
  path shows (Defaults ticked, untick asks for a reason; Optionals unticked).
- **After adding**: the kit row's ⋯ › `Edit accessories` opens the ONE `EditAccessoryPlanDialog`, writing
  through `updateAccessoryPlanNative` (extended to accept a kit parent line).
- **Sync**: `Sync accessories` (`resyncProjectAccessoriesNative`) also reconciles kit lines against the
  kit's current accessories; `Sync kits` is unchanged (members only).

### Warehouse

- Extras show under the kit on To pick with verify circles, like member accessories.
- Deploy / return: `checkoutKitCore` / `checkinKitCore` cascade the kit's own ACCESSORY children (the
  existing `checkoutAccessoryChildren` / `checkinAccessoryChildren` with the kit parent line as the parent),
  next to `cascadeKitAccessoriesOut/In` which handle member accessories. Undeploy / unreturn reverse them.
  **`childLines` (warehouseOps.ts:507-511) does not filter `childKind`**, so the member cascades
  (`checkoutKitCore`, `checkinKitCore`, `patchKitMemberUnits`, undeploy/unreturn) must skip
  `childKind === "ACCESSORY"` children, or the extras would be flipped twice (once as members, once as
  accessories — a double bulk return). A test deploys and returns a kit with a stock extra and asserts
  the bulk counts move exactly once.
- The deploy gate's Default-not-packed soft block and Optional-skipped reason apply unchanged.

### Money

Extras are accessories: no price of their own, never billed (same as model accessories). Not counted in an
ITEMIZED kit's carried total (`kitChildrenOf`, `convex/lib/kits.ts:25-28`, already excludes ACCESSORY
children; a test pins it for kit extras).

### Availability

A stock extra's demand is its ACCESSORY child line, counted through `stockBackedQty` exactly like a model
bulk accessory. Free-text extras hold no stock.

### Documents

Warehouse docs list the extras under the kit (as member accessories are today); client docs hide them
(`showKitChildren: false`). Verify against both `line-items-table-model.ts` consumers (CLAUDE.md PDF rule).

---

### Existing kits that carry extras as members

No migration. To convert, remove the cable from the kit's Contents (the existing Remove-from-kit write
returns the stock to the shelf, exact Undo) and add it under Accessories. Jobs that already have the kit
keep the member line until `Sync kits`; the accessory appears after `Sync accessories`.

## Docs to update in the same PR

FEATUREDOCS/09 (kits), 48 (accessories), 11 (availability), 12 (warehouse), `src/lib/api/errors.ts` +
the `rvlt-flow` / `rvlt-flow-api` skills (new error codes), CLAUDE.md "Kit state is DERIVED" bullet,
`ARCHITECTURE.md` if a FEATUREDOC is added. API registry / docs / MCP regenerated for the new writes.

## Left to the builder

- Exact component split for the kit Accessories section (reuse `ModelAccessoriesManager` by
  parameterising its owner, or a thin sibling).
- Index choice for the borrow read and how it shares the kit list's `ReadBudget`.
- Test layout (convex-test for state, clash, preflight and prep guard; classifier unit tests; a
  document-pipeline integration test for extras).
