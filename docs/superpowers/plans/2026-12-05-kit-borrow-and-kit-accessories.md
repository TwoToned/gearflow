# Kit borrowing + kit accessories — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the warehouse fulfil a loose model line with units that live in a kit (the kit then reads Incomplete and is blocked), and let kits carry Default/Optional accessories chosen per job.

**Architecture:** Part 1 adds ONE derived fact, "borrowed" (`convex/lib/kitBorrow.ts`, read off `projectLineItemUnits`), and feeds it into the existing kit state, the ONE kit-clash function and the kit deploy preflight; one server guard covers every path that puts a serialised asset on a line. Part 2 adds a `kitAccessories` table and a kit branch inside the existing accessory resolver (`computeWantedAccessorySet`), so kit extras are ordinary ACCESSORY children of the kit parent line.

**Tech Stack:** Convex (mutations/queries, `convex-test`), Next.js 16 server actions, React 19, Vitest, Zod.

**Spec:** `docs/designs/kit-borrow-and-kit-accessories.md` (read it first; this plan argues from it).

## Global Constraints

- pnpm only (`pnpm exec …`), never `npm`/`npx`. Never `npx convex`; never push Convex. New `convex/*.ts` module ⇒ hand-edit `convex/_generated/api.d.ts` (two lines).
- `throw new ConvexError({ code, message })` in Convex, never `Error`. New codes go in `src/lib/api/errors.ts`.
- Every `by_cuid` / `by_kitId` / `by_assetId` / `by_bulkAssetId` read is org-checked (global indexes).
- "Borrowed" is DERIVED, never stored. No new field on `assets`, `kits`, `kitSerializedItems` or units.
- The kit's catalogue contents never change on a borrow: `asset.kitId` and `kitSerializedItems` untouched.
- ONE kit-clash function. `checkKitAvailability`'s own copy (`src/server/line-items.ts:298-358`) is deleted.
- Copy (exact): scan confirm `Take from kit {kitTag}?` / buttons `Take it` · `Cancel`; kit state `Incomplete · {n} on job #{projectNumber}` (n = borrowed count; more than one job ⇒ `Incomplete · {n} on other jobs`); contents row `On job #{projectNumber}`.
- New error codes: `KIT_MEMBER_BORROWED`, `KIT_BOOKED_ELSEWHERE`, `KIT_UNAVAILABLE`, `KIT_BORROW_MODEL_MISMATCH`. Existing `ASSET_IN_KIT` reused for paths that may not start a borrow.
- Kit accessories are never priced/billed and never counted in an ITEMIZED kit's total.
- Behaviour/interface changes update FEATUREDOCS 09, 11, 12, 48, CLAUDE.md, and the `rvlt-flow` / `rvlt-flow-api` skills in the same PR. After any Convex op change: `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`, commit all three.
- Atomic commits, one per task step "Commit".

## Review Focus

1. **The kit is on the SAME job as the loose line.** Scanning its member must verify the kit member (today's behaviour), never borrow it onto the loose line. → Task 7 test `kit on this job: member scan verifies, not borrow`.
2. **The loose line is cancelled or de-prepped while the unit is packed.** The borrow must end with no write (the unit is CANCELLED/unpacked). → Task 1 test `cancelled or unpacked unit is not a borrow`.
3. **Nested kits.** A borrowed member of a nested kit blocks deploying the OUTER kit too. → Task 4 test `nested kit member borrowed blocks the outer kit`.
4. **Same kit, two borrowing jobs.** Both show in the state and both block clashes. → Task 2 test `two jobs` copy and Task 3 test `two borrows, either window clashes`.
5. **Dateless borrowing job.** Borrow refused if the kit has any live booking on another job; while held it clashes with every booking. → Task 5 test `dateless job` and Task 3 test `dateless borrow clashes with any window`.

---

## Part 1 — Borrow from a kit

### Task 1: The derived "borrowed" fact

**Files:**
- Create: `convex/lib/kitBorrow.ts`
- Test: `convex/lib/kitBorrow.test.ts` (convex-test, seed pattern of `convex/kitCheckoutReportedMissing.test.ts`)

**Interfaces:**
- Produces:
  - `type KitBorrow = { assetId: string; assetTag: string; unitId: string; lineItemId: string; projectId: string; projectNumber: string; projectName: string; holdStart: number | null; holdEnd: number | null }`
  - `isBorrowUnit(unit: Pick<Doc<"projectLineItemUnits">, "status" | "prepStatus">, underOwnKit: boolean): boolean` — pure: `!underOwnKit && status ∉ {CANCELLED, RETURNED} && (prepStatus === "PACKED" || status === "CHECKED_OUT")`.
  - `loadBorrowedMembers(ctx: Pick<QueryCtx,"db">, orgId: string, kitId: string, budget: ReadBudget, now: number): Promise<KitBorrow[] | null>` — `null` when the budget cuts. Reads `kitSerializedItems.by_kitId`, then each asset's units via `projectLineItemUnits.by_organizationId_assetId_status`. "Under own kit" = walking `parentLineItemId` up (max 3 levels) reaches a line with `kitId === kitId` (or with `kitId` = the asset's nested kit). Hold window = `getProjectWindow(project)`; `holdEnd = max(end, now)` while the unit is not RETURNED (overdue keeps blocking).
  - `loadBorrowsForAsset(ctx, orgId, assetId, now): Promise<KitBorrow[]>` — same rule for one asset (used by Tasks 5 and 7).

- [ ] **Step 1: Write the failing tests** — `kitBorrow.test.ts`:
  - `packed unit on a loose line of another job is a borrow` → one `KitBorrow` with that job's number and window.
  - `unit under the kit's own parent line is not a borrow` → `[]`.
  - `cancelled or unpacked unit is not a borrow` → `[]` for `status: "CANCELLED"`, `status: "RETURNED"`, and `prepStatus` absent + `status: "CONFIRMED"`.
  - `overdue: holdEnd is now when the job ended but the unit is out` → job end `NOW - 2d`, unit CHECKED_OUT, `holdEnd === NOW`.
  - `budget cut returns null` → `new ReadBudget(1)`.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/lib/kitBorrow.test.ts` — expect FAIL (module not found).
- [ ] **Step 3: Implement `convex/lib/kitBorrow.ts`** to the interfaces above.
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(kits): derive borrowed kit members from unit rows`.

### Task 2: Kit state reads borrows

**Files:**
- Modify: `convex/lib/kitState.ts` (`KitMissingItem`, `KitStateInput`, `missingMembers`, `deriveKitState`, `loadKitStates`, `loadKitBookingGate`)
- Modify: `src/lib/kit-record.ts` (`kitStatusWord`, `kitHealth`, `kitMembers`) + the kit list row word (`src/lib/list-views/kits.ts` or wherever `state.missing` is worded)
- Test: `convex/lib/kitState.test.ts`, `src/lib/kit-record.test.ts` (create if absent)

**Interfaces:**
- Consumes: `KitBorrow`, `loadBorrowedMembers` (Task 1).
- Produces:
  - `KitMissingItem.why: "missing" | "lost" | "retired" | "short" | "borrowed"`, plus optional `job?: { projectId: string; projectNumber: string; projectName: string }` (set only for `borrowed`).
  - `KitStateInput.borrowed?: KitBorrow[]`.
  - `KitState.blocksBooking` = `key === "IN_MAINTENANCE" || (key === "INCOMPLETE" && (reportedMissing || missing.some((m) => m.why !== "borrowed")))` — a borrow alone never blocks the date-agnostic gate (the dated clash in Task 3 owns it).
  - `KitState.borrowed: KitBorrow[]` (always present, `[]` when none) — Task 4 reads it.
  - `loadKitBookingGate(ctx, orgId, kit, now?)` loads borrows too (unbudgeted, one kit).

- [ ] **Step 1: Failing tests** — `kitState.test.ts`:
  - `a borrowed member makes the kit INCOMPLETE` → `key: "INCOMPLETE"`, `missing[0].why === "borrowed"`, `missing[0].job.projectNumber === "2360"`.
  - `borrow alone does not block booking` → `blocksBooking === false`.
  - `borrow + a lost member blocks booking` → `true`.
  - `precedence: CHECKED_OUT still wins over a borrow`.
  - `kit-record.test.ts`: `kitStatusWord` → `"Incomplete · 1 on job #2360"`; two borrows on two jobs → `"Incomplete · 2 on other jobs"`; `kitMembers` marks the borrowed member `On job #2360` (not `Missing`).
- [ ] **Step 2: Run** `pnpm exec vitest run convex/lib/kitState.test.ts src/lib/kit-record.test.ts` — FAIL.
- [ ] **Step 3: Implement** the interface changes; `loadKitStates` calls `loadBorrowedMembers` with the call's budget (a `null` ⇒ that kit's state `null`).
- [ ] **Step 4: Run** — PASS. Also `pnpm exec vitest run convex/kitDetail.test.ts convex/kitsList` (existing) — PASS.
- [ ] **Step 5: Commit** `feat(kits): a borrowed member reads Incomplete with the borrowing job`.

### Task 3: ONE kit-clash function, borrow-aware

**Files:**
- Modify: `convex/lib/availabilityCore.ts` (`findKitConflict`)
- Modify: `convex/lineItemWrites.ts:2415`, `convex/groupTemplatesWrites.ts:545` (callers)
- Create query: `kitClash` in `convex/kitsList.ts` (next to `bookingGate`), with `agentOps` entry
- Modify: `src/server/line-items.ts` `checkKitAvailability` — delete lines computing its own conflict set; call `api.kitsList.kitClash`
- Test: `convex/availabilityCore.test.ts`, `convex/kitClash.test.ts` (new)

**Interfaces:**
- Consumes: `loadBorrowedMembers` (Task 1).
- Produces:
  - `type KitClash = { project: Doc<"projects">; via: "booking" | "borrow"; assetTag?: string }`
  - `findKitConflict(ctx: Pick<QueryCtx,"db">, opts: { kitId; orgId; excludeProjectId; rentalStart; rentalEnd; now: number }): Promise<KitClash | null>` — existing booking rule unchanged (incl. live-version filter); then each borrow whose `projectId !== excludeProjectId` clashes when `holdStart <= rentalEnd && holdEnd >= rentalStart`, or when the hold window has no dates.
  - `kitsList.kitClash` query `{ orgId, kitId, rentalStart, rentalEnd, excludeProjectId? } → { projectNumber, projectName, via, assetTag } | null` (guard `requireOrgReadFor(ctx, orgId, "kit")`).
  - Message for `via: "borrow"`: `Kit {kitTag}: {assetTag} is on job #{projectNumber}` (both callers and `checkKitAvailability.conflictsWith`).

- [ ] **Step 1: Failing tests** — `kitClash.test.ts`:
  - `borrow on an overlapping job clashes` → `via: "borrow"`, borrowing job's number.
  - `borrow on a non-overlapping job does not clash`.
  - `overdue borrow still clashes tomorrow` (borrowing job ended yesterday, unit out).
  - `two borrows, either window clashes`.
  - `dateless borrow clashes with any window`.
  - `addKitNative refuses a kit borrowed onto an overlapping job` (through the real mutation; existing conflict error shape).
  - Existing `availabilityCore.test.ts` cases still pass with the new return shape.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitClash.test.ts convex/availabilityCore.test.ts` — FAIL.
- [ ] **Step 3: Implement**; update both callers to read `clash.project`.
- [ ] **Step 4: Run** — PASS; `pnpm exec vitest run convex/groupTemplates convex/lineItemWrites` — PASS.
- [ ] **Step 5:** `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`.
- [ ] **Step 6: Commit** `refactor(kits): one kit-clash function, aware of borrowed members`.

### Task 4: Deploying a kit with a borrowed member is refused

**Files:**
- Modify: `src/lib/api/errors.ts` (add `KIT_MEMBER_BORROWED`, `category: "gate"`, `status: 409`, `retryable: false`, recovery hint `Return the unit from job #N, or take a unit from another kit.`)
- Modify: `convex/warehouseOps.ts` — add `assertKitsNotBorrowed(ctx, orgId, kitIds, now)` beside `assertKitsNotReportedMissing` (line ~733); call it from `checkoutKitPreflight` (line ~751) and `assertKitLineNotReportedMissing` (line ~726, the per-line deploy).
- Test: `convex/kitCheckoutBorrowed.test.ts`

**Interfaces:**
- Consumes: `loadBorrowedMembers` (Task 1).
- Produces: refusal `ConvexError({ code: "KIT_MEMBER_BORROWED", message: "Kit {kitTag}: {assetTag} is on job #{projectNumber}" })`.

- [ ] **Step 1: Failing tests:** `checkoutKit refuses KIT_MEMBER_BORROWED`; `checkoutKitsBatch reports the code per kit`; `checkoutItems on a kit parent line refuses`; `nested kit member borrowed blocks the outer kit`; `after the unit is returned the kit deploys`.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitCheckoutBorrowed.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; also `convex/kitCheckoutReportedMissing.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(kits): refuse deploying a kit whose member is on another job`.

### Task 5: One server guard on every path that puts a serialised asset on a line

**Files:**
- Modify: `convex/lib/kitBorrow.ts` (add guards)
- Modify: `convex/lib/fulfillment.ts` `prepUnit` (assetId branch, before `ensureSerialisedUnit` at ~1358; new arg `borrowFromKit?: boolean`)
- Modify: `convex/checkRecordOps.ts` `prepItems` args (`borrowFromKit: v.optional(v.boolean())` per item) → `prepUnit`
- Modify: `src/server/check-records.ts:203` (thread `borrowFromKit` through)
- Modify: `convex/warehouseOps.ts` `checkOutSerializedItem` (~110), `reassignSerialisedUnitCore` (~2252); `convex/warehouseWrites.ts` `quickAddAndCheckOut` (~1420)
- Modify: `src/lib/api/errors.ts` (`KIT_BOOKED_ELSEWHERE`, `KIT_UNAVAILABLE`, `KIT_BORROW_MODEL_MISMATCH`)
- Test: `convex/kitBorrowGuard.test.ts`

**Interfaces:**
- Produces:
  - `assertSerialisedAssetMayJoinLine(ctx, { orgId: string; line: Doc<"projectLineItems">; asset: Doc<"assets">; borrowFromKit: boolean; now: number }): Promise<void>` — no-op when `!asset.kitId` or the line is under the asset's kit. Else: a borrow unit for this asset already on `line` ⇒ allowed; `borrowFromKit` ⇒ `assertMayBorrow`; otherwise throw existing `ASSET_IN_KIT`.
  - `assertMayBorrow(ctx, { orgId; projectId; line; asset; now })` — throws `KIT_BORROW_MODEL_MISMATCH` (line.modelId ≠ asset.modelId), `KIT_UNAVAILABLE` (kit RETIRED/inactive/CHECKED_OUT/IN_MAINTENANCE), `KIT_BOOKED_ELSEWHERE` (`findKitConflict` over this job's window with `excludeProjectId = projectId`, `via: "booking"` only; dateless job ⇒ any live parent kit line on another non-dead job).
- `prepItems` is `requireService` (not agent-reachable); no `agentOps` change. `checkOutItems`, `reassignLineItemUnit`, `quickAddAndCheckOut` never pass `borrowFromKit`.

- [ ] **Step 1: Failing tests:** `prep with borrowFromKit borrows`; `prep without borrowFromKit refuses ASSET_IN_KIT`; `kit booked on an overlapping job: KIT_BOOKED_ELSEWHERE`; `kit booked on a non-overlapping job: allowed`; `kit out: KIT_UNAVAILABLE`; `different model: KIT_BORROW_MODEL_MISMATCH`; `dateless job + kit booked anywhere: refused`; `deploy of an already-borrowed unit via checkOutItems is allowed`; `checkOutItems of a not-borrowed kit member: ASSET_IN_KIT`; `reassign a kit line's member unit onto a loose line: ASSET_IN_KIT`; `quickAddAndCheckOut of a kit member: ASSET_IN_KIT`; `catalogue untouched: asset.kitId and kitSerializedItems unchanged after borrow`.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitBorrowGuard.test.ts` — FAIL.
- [ ] **Step 3: Implement** and wire the four call sites.
- [ ] **Step 4: Run** — PASS; `pnpm exec vitest run convex/warehouse convex/checkRecord` — PASS.
- [ ] **Step 5:** regenerate api registry/docs/mcp (prepItems args changed).
- [ ] **Step 6: Commit** `feat(warehouse): borrow a kit unit at pick, guarded on every assign path`.

### Task 6: A returned borrowed unit goes back to its kit's location

**Files:**
- Modify: the loose return path in `convex/lib/fulfillment.ts` `returnLineUnits` (~340) / `setAssetStatus` (~318)
- Test: `convex/kitBorrowReturn.test.ts`

**Interfaces:** for a returned unit whose asset has `kitId` and is not under its kit's line, the asset's `locationId` = the kit's `locationId` (stamped via `stampLocationMovement`, CLAUDE.md one-writer rule); kit without a location ⇒ existing default.

- [ ] **Step 1: Failing tests:** `borrowed unit returns to the kit's location`; `kit is no longer Incomplete after return` (via `loadKitBookingGate`); `un-return restores the borrow`.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitBorrowReturn.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `convex/locationMovementGuard.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(warehouse): a borrowed unit returns to its kit's location`.

### Task 7: Scanning — borrow at pick, borrowed unit scans at every stage

**Files:**
- Create: `src/lib/kit-member-scan.ts` (pure decision)
- Modify: `src/server/warehouse.ts` `lookupAssetForScan` (kit-member branch, ~65-71) — call the pure decision with the asset, project lines and `api.projectLineItemUnits.listByOrgAndAsset` rows
- Modify: `src/server/warehouse-deprep-scan.ts:42`, `src/components/warehouse/job/use-durable-scans.ts:27-29` (`refuseKitMember`), `src/lib/warehouse-scan-classify.ts` (`memberPlan`, new `borrow` plan)
- Modify: the To pick scan sheet (in `src/components/warehouse/job/use-pick-stage.ts` / its sheet) — confirm dialog + pass `borrowFromKit: true`; covered by `warehouse-scan-memory.ts` "Remember for the next n"
- Test: `src/lib/kit-member-scan.test.ts`, `src/lib/warehouse-scan-classify.test.ts`

**Interfaces:**
- Produces: `kitMemberScan(input: { asset: { id; modelId; kitId }; kitOnJob: boolean; lines: Array<{ id; modelId?; kitId?; isKitChild?; quantity; status? }>; unitsForAsset: Array<{ lineItemId; status; prepStatus? }>; stage: "pick" | "prepped" | "out" | "returned" }) → { kind: "verifyKitMember" } | { kind: "loose"; lineItemId: string } | { kind: "borrow"; lineItemId: string } | { kind: "refuse"; text: string }`.
  - Kit on this job ⇒ `verifyKitMember` (unchanged behaviour), unless this asset has a borrow unit on ANOTHER job ⇒ `refuse` with `{assetTag} is on job #{projectNumber}` (`unitsForAsset` rows carry `projectNumber`).
  - Unit of this asset on a loose line of this job (not CANCELLED) ⇒ `loose` at every stage (normal flow from there).
  - Stage `pick` and a loose, non-child line of the same `modelId` with room ⇒ `borrow`.
  - Else ⇒ `refuse` with today's text `This asset is in a kit ({kitTag}) not on this job.`
- Lookup result gains `borrowFromKit?: { kitId: string; kitTag: string }`; classifier returns `{ kind: "borrow", lineItemId, assetId, kitTag }`; the sheet shows `Take from kit {kitTag}?` (`Take it` / `Cancel`).

- [ ] **Step 1: Failing tests** (`kit-member-scan.test.ts`): `kit on this job: member scan verifies, not borrow`; `pick + loose same-model line with room: borrow`; `pick + no matching line: refuse with kit tag`; `kit on this job but member borrowed elsewhere: refuse naming the job`; `line full: refuse`; `already borrowed onto this job: loose at prepped, out and returned`; `different model loose line: refuse`. Classifier test: `borrow lookup → borrow plan`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/lib/kit-member-scan.test.ts src/lib/warehouse-scan-classify.test.ts` — FAIL.
- [ ] **Step 3: Implement** the pure function, then wire the four call sites and the confirm.
- [ ] **Step 4: Run** — PASS. Add a jsdom smoke test that renders the confirm (`Take from kit K-0042?`) and clicks `Take it` (pattern: `src/components/assets/__tests__/model-roi-tab.smoke.test.tsx`).
- [ ] **Step 5: Commit** `feat(warehouse): scan a kit unit onto a loose line with a confirm`.

### Task 8: Date moves see a borrow (pin, not build)

**Files:** Test: `convex/reservationConflictsBorrow.test.ts`

- [ ] **Step 1:** Write `projectConflicts flags the kit job when a borrowing job is moved into overlap` against `convex/reservationConflicts.ts` `projectConflicts` (kit booked on job A; member borrowed on job B; move B's dates into A's window).
- [ ] **Step 2: Run** `pnpm exec vitest run convex/reservationConflictsBorrow.test.ts`. PASS ⇒ commit the pin. FAIL ⇒ make the per-asset sweep count a borrow unit's asset against the kit line's member asset (in `convex/lib/reservationConflicts.ts`), re-run to PASS.
- [ ] **Step 3: Commit** `test(availability): pin that a moved borrow surfaces as a conflict`.

### Task 9: Part 1 docs

**Files:** `FEATUREDOCS/09-kits.md` (new "Borrowing a unit from a kit" section), `FEATUREDOCS/11-availability.md` (kit clash counts borrows, hold window), `FEATUREDOCS/12-warehouse.md` (scan confirm, guard, return location), `CLAUDE.md` ("Kit state is DERIVED" bullet: borrowed, `kitBorrow.ts` the one helper, the one guard), `.claude/skills/rvlt-flow*/` error-code tables, `docs/designs/kit-borrow-and-kit-accessories.md` status.

- [ ] **Step 1:** Write the sections (reference the helpers and codes above).
- [ ] **Step 2: Run** `pnpm lint && pnpm exec tsc --noEmit && pnpm test` — all PASS.
- [ ] **Step 3: Commit** `docs(kits): borrowing units from kits`.

---

## Part 2 — Kit accessories

### Task 10: `kitAccessories` table and its writes

**Files:**
- Modify: `convex/schema.ts` (new table after `modelCustomAccessories`, ~1089)
- Create: `convex/kitAccessories.ts` (read `listByKit`), `convex/kitAccessoriesWrites.ts` (`addNative`, `updateNative`, `removeNative`, `undoNative`)
- Modify: `convex/_generated/api.d.ts` (two lines per new module)
- Modify: `convex/lib/peopleReferences.ts`-style reference maps if a schema-walk test demands it; `kitWrites.undoCreateNative` / `deleteNative` refuse lists (a kit with accessories)
- Test: `convex/kitAccessoriesWrites.test.ts`

**Interfaces:**
- Table: `{ id, organizationId, kitId, bulkAssetId?: string, name?: string, quantity: number, inclusion?: AccessoryInclusion, sortOrder?, notes?, addedAt?, addedById }`, indexes `by_cuid`, `by_organizationId`, `by_kitId`, `by_bulkAssetId`.
- `addNative({ orgId, kitId, bulkAssetId? | name?, quantity, inclusion, notes?, auditId, now })` → `{ id, auditId }`; refuses: neither/both of bulkAssetId/name, duplicate `(kitId, bulkAssetId)`, quantity outside 1–999, name > 120 chars, refs not in org. `recordRowOp` audit row.
- `updateNative({ orgId, id, set: { quantity?, inclusion?, notes? }, auditId, now })` → `recordFieldEdit`.
- `removeNative({ orgId, id, auditId, now })` → snapshot in audit row.
- `undoNative({ orgId, auditId })` — ids only, `fieldEditUndo` rules (author, window, once, compare-and-set).
- Guards `requireOrgPermission(ctx, orgId, "kit", "update")`; `agentOps` `danger: "low"` (add/update), `"medium"` (remove); mirror Zod in `src/lib/validations/kit-accessory.ts`.
- `kitCustomAccessoryKey = (rowId: string) => \`k:${rowId}\`` exported from `convex/lib/fulfillment.ts` beside `modelCustomAccessoryKey`.

- [ ] **Step 1: Failing tests** for each refusal above, add→undo, update→undo, remove→undo, undo refuses after a later edit, cross-org kit refused.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitAccessoriesWrites.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `pnpm exec vitest run convex/xtenant convex/agentServiceUnreachable.test.ts` — PASS.
- [ ] **Step 5:** regenerate api registry/docs/mcp.
- [ ] **Step 6: Commit** `feat(kits): kit accessories table with exact-Undo writes`.

### Task 11: Kit branch in the accessory resolver; kit lines expand extras

**Files:**
- Modify: `convex/lib/fulfillment.ts` — `ReconcileParentLine` gains `kitId?: string | null`; `computeWantedAccessorySet` (~1128) gets a kit branch `wantedSetForKit(ctx, parentLine, plan)` reusing `isWantedModelBulk`, `resolveWantedModelBulkEntry`, `isCustomAccessoryOn` (no second plan-application logic); custom keys `kitCustomAccessoryKey`.
- Modify: `convex/projectLineItems.ts` `createKitLineItemCore` (~667) — new optional `accessoryPlan`; stores it on the parent line and calls `reconcileLineAccessoryChildren` for the parent once members exist.
- Modify: `convex/lineItemWrites.ts` `addKitNative` (~2323, accept `accessoryPlan`), `updateAccessoryPlanNative` (~1822, accept a kit parent line), `resyncProjectAccessoriesNative` (~2117, include kit parent lines).
- Modify: `docs/designs/kit-borrow-and-kit-accessories.md` "Resolver" paragraph to say "kit branch in `computeWantedAccessorySet`, sharing the existing helpers" (replaces the three-path refactor wording).
- Test: `convex/kitAccessoriesExpand.test.ts`

**Interfaces:**
- Kit extras are children `{ isKitChild: true, childKind: "ACCESSORY", parentLineItemId: kitLine.id, accessoryInclusion, bulkAssetId | customAccessoryKey, versionId: kitLine.versionId }`, quantity = kit accessory quantity × kit line quantity.

- [ ] **Step 1: Failing tests:** `kit add expands DEFAULT extras, not OPTIONAL`; `plan.added opts an OPTIONAL in`; `plan.excluded drops a DEFAULT`; `free-text extra expands with k: key`; `updateAccessoryPlanNative on a kit line reconciles`; `Sync accessories picks up a new kit accessory`; `ITEMIZED kit total unchanged by extras` (via `syncItemizedKitTotal`); `extras land in the kit line's version`.
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitAccessoriesExpand.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `pnpm exec vitest run convex/customAccessories.test.ts convex/modelBulkAccessoriesWrites.test.ts convex/kitItemizedMoney.test.ts` — PASS (no behaviour change for model lines).
- [ ] **Step 5:** regenerate api registry/docs/mcp.
- [ ] **Step 6: Commit** `feat(kits): kit lines expand Default/Optional accessories`.

### Task 12: Warehouse moves kit extras exactly once

**Files:**
- Modify: `convex/warehouseOps.ts` — member cascades skip `childKind === "ACCESSORY"` (`childLines` callers in `checkoutKitCore` ~787, `checkinKitCore` ~903, `patchKitMemberUnits` ~641, `undeployKitCore` ~1579, `unreturnKitCore` ~1667); add the kit's own accessory children to the out/in/reverse cascades with `checkoutAccessoryChildren` / `checkinAccessoryChildren` / `reverseAccessoryChildren` (parent = kit parent line, no `parentUnitAssetId`).
- Modify: prep of a kit (`checkRecordOps.ts` ~504) so extras pack with verify circles (parentless accessory pack, `packParentlessAccessories`).
- Test: `convex/kitAccessoriesWarehouse.test.ts`

- [ ] **Step 1: Failing tests:** `deploy + return moves a stock extra's bulk count exactly once`; `undeploy reverses extras`; `Default extra unpacked trips the deploy gate; Optional skip asks a reason` (existing gate); `kit without extras behaves as before` (snapshot of unit/asset statuses).
- [ ] **Step 2: Run** `pnpm exec vitest run convex/kitAccessoriesWarehouse.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `pnpm exec vitest run convex/forceReturnKitsBatch.test.ts convex/accessoryReversal.test.ts` — PASS.
- [ ] **Step 5: Commit** `feat(warehouse): kit accessories deploy and return with the kit`.

### Task 13: Kit page Accessories section

**Files:**
- Modify: `src/components/assets/model-accessories-manager.tsx` — parameterise the owner (`owner: { kind: "model" | "kit"; id: string }`) and the write hooks; model page behaviour unchanged.
- Modify: `src/components/kits/record/kit-contents.tsx` — render it under members (heading `Accessories`), absent without `kit:update` for edits.
- Create: `src/hooks/use-kit-accessory-writes.ts` (announced writes with the Task 10 Undo)
- Test: `src/components/kits/record/__tests__/kit-accessories.smoke.test.tsx`

- [ ] **Step 1: Failing smoke test:** renders the section, opens Add, picks Default/Optional (Radix `Select` with explicit `SelectValue` children), submits, sees the row; Undo toast present.
- [ ] **Step 2: Run** `pnpm exec vitest run src/components/kits/record/__tests__/kit-accessories.smoke.test.tsx` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `src/components/assets/__tests__/model-detail.smoke.test.tsx` — PASS.
- [ ] **Step 5: Commit** `feat(kits): manage kit accessories on the kit page`.

### Task 14: Choosing extras per job

**Files:**
- Modify: `src/components/projects/kit-add-form.tsx` — render `accessory-selection-fields.tsx` / `custom-accessory-fields.tsx` for the kit's accessories (Defaults ticked with the existing typed-reason untick, Optionals unticked); submit `accessoryPlan` to `addKitNative`.
- Modify: the AddBar kit path (`equipment-add-bar.tsx`) — same picker when the kit has accessories.
- Modify: `edit-accessory-plan-dialog.tsx` / `use-accessory-plan-editor.ts` and `src/lib/row-actions` gear-line builder — offer `Edit accessories` on a kit parent row when its kit has accessories.
- Test: `src/components/projects/__tests__/kit-accessories-picker.smoke.test.tsx`

- [ ] **Step 1: Failing smoke tests:** kit add form shows Default ticked / Optional unticked and submits the plan; kit row ⋯ shows `Edit accessories` and opens the one dialog.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `equipment-add-bar.smoke.test.tsx` — PASS.
- [ ] **Step 5: Commit** `feat(equipment): pick kit accessories per job`.

### Task 15: Documents list kit extras on warehouse docs only

**Files:**
- Modify (only if the test fails): `src/lib/react-pdf/line-items-table-model.ts` (`buildLineItemsTableModel`, `filterAndGroupItems`)
- Test: `src/lib/pdfme/kit-accessories-docs.test.tsx` (pattern: `src/lib/pdfme/plugins/accessories-render.test.tsx`, `renderPdfPages`)

- [ ] **Step 1: Failing tests:** `packing list prints the kit extra under the kit`; `return sheet and docket keep it`; `quote prints only the kit row`.
- [ ] **Step 2: Run** `pnpm exec vitest run src/lib/pdfme/kit-accessories-docs.test.tsx`.
- [ ] **Step 3: Fix** the filter/model only where a test fails.
- [ ] **Step 4: Run** — PASS; `src/lib/react-pdf/regression.test.tsx` — PASS.
- [ ] **Step 5: Commit** `test(docs): kit accessories on warehouse documents`.

### Task 16: Part 2 docs and final gate

**Files:** `FEATUREDOCS/09-kits.md` ("Kit accessories"), `FEATUREDOCS/48-child-assets-accessories.md` (kit as a third accessory owner), `CLAUDE.md` ("Custom accessories" / kit bullets), `docs/designs/kit-borrow-and-kit-accessories.md` status → built.

- [ ] **Step 1:** Write the sections.
- [ ] **Step 2: Run** `pnpm lint && pnpm exec tsc --noEmit && pnpm test && pnpm run api:registry:check` — all PASS.
- [ ] **Step 3: Commit** `docs(kits): kit accessories`.
