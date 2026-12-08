# Internal lines, groups and categories — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an **Internal** trait to job lines, Project Groups and categories: gear that holds stock and moves through the warehouse like any line, but never reaches money or a client-facing document, and can be added on a pricing-locked job.

**Architecture:** Three optional `internal` flags (line, group, category) plus one on `subHireItems`; ONE pure predicate (`convex/lib/internalLine.ts`) derives each line's effective state from line → group → category → kit/accessory parent. Money is protected by stripping Internal rows at the two load boundaries every money path already shares (`loadTotalsBundle`, `buildFinanceLines`) plus a handful of direct readers; client documents filter on a derived `internal` stamped server-side. Stock readers do not change. ONE writer sets the flag; ONE guard enforces the pricing-lock rule on flips and moves.

**Tech Stack:** Convex (mutations/queries, `convex-test`), Next.js 16 / React 19, Zod, vitest, `@react-pdf/renderer`.

**Spec:** `docs/superpowers/specs/2026-12-08-internal-line-items-design.md` (read it first; this plan argues from it).

## Global Constraints

- pnpm only (`pnpm test`, `pnpm exec …`); never `npm`/`npx`. Never push Convex anywhere; verify with `pnpm test`.
- Field name `internal`, stored only as `true`; "off" is an ABSENT field (never `false`), on all four tables. No backfill.
- UI word **Internal** (`INTERNAL_LABEL` in `src/lib/vocabulary.ts`); inherited wording `Internal (from category)`, `Internal (from group)`, `Internal (from kit)`.
- Error codes: `INTERNAL_OPTIONAL_CONFLICT`, `INTERNAL_TYPE_NOT_ALLOWED`, `INTERNAL_SECTION_MIXED`, `INTERNAL_INHERITED`, and the existing `PRICING_LOCKED` for lock refusals. Always `throw new ConvexError({ code, message })`, never `Error`.
- Every new `*Native` mutation: org-checked ids (`by_cuid` is global), args mirror the Zod schema's bounds, an `agentOps` entry (`danger`), `requireOrgPermission` gate, audit row, exact ids-only Undo built on `convex/lib/fieldEditUndo.ts` or `recordRowOp` (never a caller-supplied "restore to").
- A new `convex/*.ts` module = hand-edit `convex/_generated/api.d.ts` (two lines: the `import type` and the `fullApi` entry). Do not run `convex codegen`.
- After any registry input changes: `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`, commit all three outputs.
- No stock / availability / warehouse-stage reader learns the predicate (Internal gear is ordinary demand).
- Atomic commits, one logical change each. Docs (FEATUREDOCS, CLAUDE.md, skills) land in the same PR (R-5.2).

## Review Focus

1. **A job whose every line is Internal** (a pure "backline" job): totals are exactly 0 / blank, no NaN, no division-by-zero in allocation, the quote PDF renders with an empty table, the invoice can still be created. → test in Task 2.
2. **A line stamped `pricedUnderLock` earlier and later made Internal**: readiness stops listing it as unpriced and the Equipment row shows `Internal`, not the Unpriced badge. → test in Task 3.
3. **Flipping a category Internal on a locked job when nothing in it is priced** (the common "Backline" case) is ALLOWED, while the same flip with one priced line is refused naming that line. → test in Task 4.
4. **Scan-to-add of a model the job already holds as a billable line** creates a SEPARATE Internal line, never merges into or re-flags the billable one. → test in Task 9.
5. **An ITEMIZED kit added Internal, then `Sync members` / a rate recalculation runs**: the kit parent's `lineTotal` stays blank and members stay out of money. → test in Task 2.

---

### Task 1: Schema, the predicate, vocabulary, and the stock guard

**Files:**
- Create: `convex/lib/internalLine.ts`, `convex/lib/internalLine.test.ts`, `convex/internalStockGuard.test.ts`
- Modify: `convex/schema.ts` (`projectLineItems` ~1847 next to `isOptional`; `projectGroups` ~2149; `projectCategories` ~2070; `subHireItems` ~786), `src/lib/vocabulary.ts`

**Interfaces:**
- Produces (all pure, ctx-free, importable from `src/`):
  - `type InternalSource = "line" | "group" | "category" | "parent"`
  - `interface InternalVerdict { internal: boolean; source: InternalSource | null }`
  - `isInternalFlag(v: unknown): boolean` — `v === true`
  - `buildInternalIndex(lines: readonly InternalLineInput[], groups: readonly { id: string; internal?: boolean | null; categoryId?: string | null }[], categories: readonly { id: string; internal?: boolean | null }[]): InternalIndex`
    - `InternalLineInput = { id: string; internal?: boolean|null; groupId?: string|null; categoryId?: string|null; parentLineItemId?: string|null }`
    - `InternalIndex = { line(id: string): InternalVerdict; group(id: string): InternalVerdict; category(id: string): boolean; internalLineIds: ReadonlySet<string>; internalGroupIds: ReadonlySet<string> }`
  - `canBeMarkedInternal(line: { type?: string|null; isCustomItem?: boolean|null; subHireId?: string|null; isKitChild?: boolean|null; parentLineItemId?: string|null; isOptional?: boolean|null; chargeAsExtra?: boolean|null }): { ok: true } | { ok: false; code: "INTERNAL_TYPE_NOT_ALLOWED" | "INTERNAL_OPTIONAL_CONFLICT" | "INTERNAL_INHERITED"; message: string }`
  - `mayLiveInInternalSection(line): boolean` — true for a line `canBeMarkedInternal` accepts (ignoring the child rule), a text line, a kit child / accessory child, or a sub-hire line already stamped `internal`.
  - `src/lib/vocabulary.ts`: `INTERNAL_LABEL = "Internal"`, `internalSourceLabel(source: InternalSource): string`.

- [ ] **Step 1: Write failing predicate tests** in `convex/lib/internalLine.test.ts`:
  - `"line flag alone"` → `index.line("a")` equals `{ internal: true, source: "line" }`.
  - `"group flag makes members internal"` → member `{ internal: true, source: "group" }`; `index.group("g")` `{ internal: true, source: "group" }`.
  - `"category flag reaches a grouped line through the group's category"` (line has `groupId` and no `categoryId`; group has `categoryId: "c"`; category internal) → `source: "category"`.
  - `"kit member and accessory-of-member inherit from the parent"` → both `source: "parent"`.
  - `"nearest source wins: line flag reported before category"` → `source: "line"`.
  - `"absent / false / null are all not internal"`.
  - `"internalLineIds and internalGroupIds list exactly the internal rows"`.
  - `canBeMarkedInternal`: SALE → `INTERNAL_TYPE_NOT_ALLOWED`; `type: "SERVICE"` → same; `subHireId` set → same; `isOptional: true` → `INTERNAL_OPTIONAL_CONFLICT`; `chargeAsExtra: true` → `INTERNAL_OPTIONAL_CONFLICT`; `isKitChild: true` → `INTERNAL_INHERITED`; EQUIPMENT / custom item → ok.
- [ ] **Step 2:** `pnpm test convex/lib/internalLine.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `convex/lib/internalLine.ts` with a header comment that is the rule's home (copy the `textLine.ts` style: what Internal means, who reads the predicate, who writes the flag). Parent recursion must be cycle-safe (visited set). Add the four schema fields with comments pointing at `internalLine.ts`. Add vocabulary exports.
- [ ] **Step 4:** `pnpm test convex/lib/internalLine.test.ts` → PASS.
- [ ] **Step 5: Stock guard test** `convex/internalStockGuard.test.ts`: seed two CONFIRMED jobs overlapping the same dates, model with 2 units; job A has a 2× line with `internal: true`, job B a 1× billable line. Assert the overbooking sweep used by the Overbookings board (`convex/lib/overbookingBoard.ts`) reports B short by 1 with a HARD (not pencilled) overage, and a category-internal variant gives the same result. Run → PASS with no production change (it documents the "no stock reader changes" rule).
- [ ] **Step 6:** `pnpm exec tsc --noEmit -p .` clean; commit `feat(internal): schema fields and the one Internal predicate`.

### Task 2: Money — totals, allocation, kits

**Files:**
- Modify: `convex/lib/recalc.ts` (`loadTotalsBundle` ~278, `TotalsBundle`, `recalcProjectTotals` ~554), `convex/lib/allocation.ts` (`AllocationInput`, `isInactive` ~187, `applyProjectAllocation` ~682), `convex/lib/kitItemized.ts`, `convex/lib/kitMemberPricing.ts`
- Test: `convex/internalMoney.test.ts`

**Interfaces:**
- Consumes: `buildInternalIndex` (Task 1).
- Produces:
  - `TotalsBundle` gains `allLines: Doc<"projectLineItems">[]` and `internal: InternalIndex`; its existing `projectLines` and `groups` become the BILLABLE subsets (Internal lines and Internal groups removed). `computeTotals` is unchanged and therefore excludes Internal by construction; every `loadTotalsBundle` caller (quotes freeze, versions preview/read, finance artifacts) inherits it.
  - `loadTotalsBundle` additionally reads `versionRows(ctx, "projectCategories", targetVersionId)`.
  - `AllocationInput.internalLineIds?: ReadonlySet<string>`; `isInactive` treats a listed line as inactive (no weight, no share, allocation stamped as for a cancelled line). `recalcProjectTotals` passes `lines: bundle.allLines`, `groups: bundle.groups` (billable) and `internalLineIds`.
  - `syncItemizedKitTotal` writes a blank `lineTotal` for an Internal kit parent and sums only non-Internal members.

- [ ] **Step 1: Failing tests** in `convex/internalMoney.test.ts` (seed shape: copy `convex/lineItemTextWrites.test.ts`'s `makeT`/`seed`; job with a $1,000 priced group, a $50 loose line, a $30 line):
  - `"an internal line adds nothing to subtotal"` — mark the $30 line `internal: true`, `recalcProjectTotals` → `subtotal === 1050`.
  - `"an internal group's bundle price is not billed"` → group internal → `subtotal === 80` (50 + 30).
  - `"an internal category removes everything in it"` → category holding the group and the $50 line internal → `subtotal === 30`.
  - `"internal line gets no allocated revenue and is not in the pool"` → its `allocatedRevenue` is 0/absent and the sibling's allocation equals the full pool.
  - `"all-internal job totals to zero without NaN"` (Review Focus 1) → `subtotal === 0`, `total === 0`, every allocation finite.
  - `"internal itemized kit stays blank through a member resync"` (Review Focus 5) → add an ITEMIZED kit with priced members, set its parent `internal`, run `syncItemizedKitForLine` → parent `lineTotal` undefined and `subtotal` unchanged.
  - `"loadTotalsBundle for a non-live version strips that version's internal rows"`.
- [ ] **Step 2:** `pnpm test convex/internalMoney.test.ts` → FAIL.
- [ ] **Step 3:** Implement the bundle split, allocation input, and kit rule as specified in Interfaces. Keep `computeTotals` pure and untouched.
- [ ] **Step 4:** `pnpm test convex/internalMoney.test.ts convex/lib/recalc.test.ts convex/lib/allocation.test.ts convex/kitItemizedMoney.test.ts` → PASS (existing suites stay green).
- [ ] **Step 5:** Commit `feat(internal): internal rows never reach totals, allocation or kit totals`.

### Task 3: Money — finance lines, compare, readiness, ROI report, group extras

**Files:**
- Modify: `convex/lib/financeSnapshot.ts` (`buildFinanceLines` ~134), `convex/lib/versionCompare.ts` (`isComparableLine` ~153 + the compare result), `convex/lib/projectReadiness.ts` (`isUnpricedLine` ~310 and the group branch ~330), `convex/projectReadiness.ts` (~51, ~75), `convex/roi.ts` (~385 unpriced-group report), `convex/lib/groupExtra.ts` (`canChargeAsExtra`, `billsAsGroupExtra`), `convex/lib/suggestedPrice.ts` (`computeGroupSuggestedPrice`: Internal members add nothing to a group's suggested bundle price)
- Test: extend `convex/internalMoney.test.ts`; `src/components/projects/compare/__tests__/` for the sheet row if a test dir exists there, else alongside the compare component.

**Interfaces:**
- Consumes: `buildInternalIndex`, `isInternalFlag` (Task 1).
- Produces:
  - `buildFinanceLines` reads categories, builds the index, and skips Internal lines and Internal groups (never a GROUP, EQUIPMENT or CATEGORY finance line from them).
  - `compareVersions` result gains `internalLineCount: { a: number; b: number }`; Internal lines are excluded from row-level money diff. The Compare sheet renders a muted `Internal · n lines` row (the same treatment as `Packing plan · n lines`).
  - Readiness: an Internal line or group is never "unpriced" even with `pricedUnderLock`.
  - `canChargeAsExtra` / `billsAsGroupExtra` return false for a line whose own flag is `internal` (callers that have an index pass the effective verdict; signature: add optional `opts?: { internal?: boolean }`).
  - ROI unpriced-group report skips Internal groups and lines.

- [ ] **Step 1: Failing tests:**
  - `"buildFinanceLines omits internal line, group and category"` → seeded job's finance lines' `sourceLineItemId`s contain none of them; `sum(lineTotal) === project.subtotal` after recalc.
  - `"an internal category never becomes a CATEGORY rollup line"` (category `pricingDisplay: "ROLLUP"` + `internal`).
  - `"readiness ignores a pricedUnderLock line once it is internal"` (Review Focus 2).
  - `"compareVersions counts internal lines without diffing their money"`.
  - `"an internal line never bills as a group extra"`.
  - `"an internal member adds nothing to the group's suggestedPrice"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement per Interfaces.
- [ ] **Step 4:** `pnpm test convex/internalMoney.test.ts convex/lib/financeSnapshot.test.ts convex/lib/versionCompare.test.ts convex/lineItemGroupExtraWrites.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(internal): finance lines, compare, readiness and extras skip internal rows`.

### Task 4: The one writer and the lock guard

**Files:**
- Create: `convex/lineItemInternalWrites.ts`, `convex/lineItemInternalWrites.test.ts`
- Modify: `convex/lib/internalLine.ts` (guard), `convex/lineItemWrites.ts` (`LINE_IMMUTABLE_ON_PATCH` ~521 add `"internal"`; `patchNative`/`patchManyNative` refuse `isOptional: true` on an effectively Internal line → `INTERNAL_OPTIONAL_CONFLICT`), `convex/lineItemGroupExtraWrites.ts` (refuse on Internal), `convex/_generated/api.d.ts`

**Interfaces:**
- Consumes: Task 1 predicate; `assertPricingUnlocked` semantics from `convex/lib/projectLocks.ts`; `recordFieldEdit` / `undoFieldEdit` from `convex/lib/fieldEditUndo.ts`; `recalcProjectTotals`.
- Produces:
  - `assertInternalChangeAllowed(project: Pick<Doc<"projects">, "pricingLocked" | "liveVersionId">, versionId: string, flipping: { lines: { id: string; description?: string; lineTotal?: number|null }[]; groups: { id: string; title?: string; price?: number|null }[] }): void` in `internalLine.ts` — throws `PRICING_LOCKED` (message names up to 5 rows) when the version is the locked live one and any flipping row has a non-zero `lineTotal` or group `price`; no-op otherwise.
  - `planInternalFlip(before: InternalIndex, after: InternalIndex, lines, groups)` → the rows whose effective verdict changes (pure; used by this task and Task 5).
  - Mutations (all take `orgId`, `projectId`, `now`, `actor`, `auditId`):
    - `setInternalNative({ target: "lines" | "group" | "category", ids: string[] (max 500 / `assertBulkSizeOk`), internal: boolean })` → `{ auditId, changed: number }`. Gate `project:manage_line_items`. Refuses: child / sub-hire / disallowed type / Optional / Charge-as-extra (`canBeMarkedInternal`); a group or category containing a line `mayLiveInInternalSection` rejects → `INTERNAL_SECTION_MIXED` naming the lines; the lock guard on the planned flip. Writes the flag (absent for off), audits with `recordFieldEdit`, recalcs once.
    - `undoInternalNative({ orgId, auditId, now, actor })` → ids only; author, server window, once, compare-and-set (via `undoFieldEdit`); re-runs the lock guard on the reverse flip.
  - `agentOps`: `setInternalNative: { danger: "medium" }`, `undoInternalNative: { danger: "low" }`.

- [ ] **Step 1: Failing tests** in `convex/lineItemInternalWrites.test.ts`:
  - `"marks lines internal and recalcs"` → subtotal drops by the line's total; row has `internal: true`.
  - `"un-marking stores an absent field, not false"`.
  - `"refuses a kit child with INTERNAL_INHERITED"`, `"refuses SALE with INTERNAL_TYPE_NOT_ALLOWED"`, `"refuses an Optional line with INTERNAL_OPTIONAL_CONFLICT"`.
  - `"category flip refused while it holds a SALE line (INTERNAL_SECTION_MIXED)"`.
  - `"locked live: category with only unpriced lines may flip"` and `"locked live: one priced line refuses with PRICING_LOCKED naming it"` (Review Focus 3).
  - `"locked non-live version is exempt"`.
  - `"undo restores exactly; refuses for another user, twice, or after a later change"`.
  - `"cross-org ids are refused"`.
  - `"patchNative refuses isOptional on an internal-category line"`; `"setChargeAsExtraNative refuses an internal line"`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement the guard, the planner, the module (+ `api.d.ts` lines), the two refusals in existing writes.
- [ ] **Step 4:** `pnpm test convex/lineItemInternalWrites.test.ts convex/lineItemWrites.test.ts convex/lineItemGroupExtraWrites.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(internal): setInternalNative with lock guard and exact undo`.

### Task 5: Add paths, moves and copies respect Internal

**Files:**
- Modify: `convex/lineItemWrites.ts` (`addNative` ~1512, `addCustomNative` ~1350, `addKitNative` ~2347, `addLineItemSmartNative` ~2612, `patchNative`/`patchManyNative` placement changes), `convex/projectGroupsWrites.ts` (`moveLineItemNative` ~626, `moveLineItemsNative` ~734, `updateGroupNative` when `categoryId` changes, `createGroupNative` into an Internal category), `convex/projectCategoriesWrites.ts` (nothing new unless a group move lives here), `convex/lib/versionGraph.ts` (`copyPlanGraph` ~68), `convex/projectWrites.ts` (`duplicateCore` ~1427, line copies ~1572 / ~1823), `convex/lineItemDuplicateWrites.ts` (field list ~42, ~150), `src/lib/validations/line-item.ts` (add `internal: z.boolean().optional()`), `src/hooks/use-line-item-writes.ts`
- Test: `convex/internalPlacement.test.ts`

**Interfaces:**
- Consumes: `assertInternalChangeAllowed`, `planInternalFlip`, `mayLiveInInternalSection`, `canBeMarkedInternal` (Tasks 1, 4).
- Produces:
  - Add mutations accept `internal?: boolean`. When the new line is effectively Internal (own arg or destination section): no money fields are written, no `pricedUnderLock`, no auto-pricing (`addLineItemSmartNative` skips `computeBlendedCharge`), no `afterLock` audit metadata. A disallowed type into an Internal section → `INTERNAL_SECTION_MIXED`. `internal: true` with a disallowed type → `canBeMarkedInternal`'s code.
  - Every placement change (move one / many, patch `categoryId`/`groupId`, group re-categorise) computes the flip with `planInternalFlip` and calls `assertInternalChangeAllowed`; moving a disallowed line into an Internal section → `INTERNAL_SECTION_MIXED`. An unpriced line that becomes billable by a move on the locked live version is stamped `pricedUnderLock: true`.
  - All copy paths carry `internal` on lines, groups and categories unchanged.

- [ ] **Step 1: Failing tests** in `convex/internalPlacement.test.ts`:
  - `"addNative with internal writes no price even on a locked job"` → no `unitPrice`/`lineTotal`/`pricedUnderLock`.
  - `"addLineItemSmartNative into an internal category does not auto-price"`.
  - `"adding a SALE line into an internal category is refused"`.
  - `"moving a priced line into an internal category on a locked job is refused (PRICING_LOCKED)"`.
  - `"moving an internal unpriced line out under the lock lands pricedUnderLock"`.
  - `"moving a group into an internal category flips its members and recalcs"`.
  - `"duplicate job / make-live copy keeps internal on line, group and category"` (call `duplicateCore` and `copyPlanGraph` paths through their public mutations).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Zod and Convex args stay mirrored.
- [ ] **Step 4:** `pnpm test convex/internalPlacement.test.ts convex/projectGroupsWrites.test.ts convex/lineItemWrites.test.ts convex/versions*.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(internal): add, move and copy paths respect internal`.

### Task 6: Sub-hire covering an Internal shortfall

**Files:**
- Modify: `convex/lib/subHireLineGen.ts` (`regenerateSubHireLines` ~44, inserts ~146/~180/~227), `convex/subHiresWrites.ts` (`coverShortfallNative`; manual add-item write gains `internal?: boolean`), the sub-hire order item form (`src/components/sub-hires/…` item editor: an `Internal` checkbox)
- Test: `convex/internalSubHire.test.ts`

**Interfaces:**
- Consumes: Task 1 schema field `subHireItems.internal`.
- Produces: generated child lines from an Internal item carry `internal: true`; the wrapper line's `lineTotal` excludes Internal items' charge; a wrapper whose items are all Internal is stamped `internal: true`. `coverShortfallNative` sets `internal: true` on the item when the short line is effectively Internal. `undoShortfallNative` unchanged.

- [ ] **Step 1: Failing tests:** `"covering an internal line's shortfall creates an internal item and bills nothing"` (subtotal unchanged, job cost includes the order cost); `"regeneration after an order edit keeps the internal stamp"`; `"mixed order: only the billable item reaches the wrapper total"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `pnpm test convex/internalSubHire.test.ts convex/subHires*.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(internal): sub-hire items carry internal into generated lines`.

### Task 7: Client documents and the Client view hide Internal

**Files:**
- Modify: `src/lib/pdfme/types.ts` (`DocumentLineItem.internal?: boolean`, `CategoryForStructuring.internal?: boolean`), `src/lib/project-line-item-read.ts` (`buildDocumentLineItemData` ~678: build the index from its three reads and stamp `internal` on every line and category), `src/lib/pdfme/structure-line-items.ts` (`StructureOptions.omitInternal?: boolean`, applied first: drop internal lines, their text lines, and internal categories), `src/lib/pdfme/build-document-data.ts` (~591: `omitInternal: docType === "quote" || docType === "invoice"`), `src/server/equipment-client-view.ts` (~71: `omitInternal: true`), `src/components/projects/__tests__/client-view-parity.fixture.ts`
- Test: `src/lib/pdfme/internal-documents.test.tsx` (full pipeline, render through real doc components with `renderPdfPages` from `src/lib/react-pdf/pdf-test-utils.ts`)

**Interfaces:**
- Consumes: `buildInternalIndex` (Task 1).
- Produces: `DocumentLineItem.internal` (derived, renderers never read stored flags); `structureLineItems(items, categories, { omitInternal: true })` returns no internal rows, no internal category heads.

- [ ] **Step 1: Failing tests:** quote PDF text contains neither an internal line's description, an internal group's title nor an internal category's name or subtitle; invoice PDF likewise; pull slip, delivery docket and return sheet DO contain the internal line; an all-internal job's quote renders (Review Focus 1); client-view parity suite passes with the fixture extended by one internal line, one internal group, one internal category.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `pnpm test src/lib/pdfme src/lib/react-pdf src/components/projects/__tests__/equipment-client-view.parity` → PASS.
- [ ] **Step 5:** Commit `feat(internal): quote, invoice and client view omit internal rows`.

### Task 8: Equipment tab

**Files:**
- Modify: `src/lib/equipment-row-model.ts` (~183 state word), `src/components/projects/equipment-row-types.ts` (`internal`, `internalSource`), `src/lib/project-equipment-reconstruct.ts` (stamp the derived verdict per line/group using the shared predicate), `src/components/projects/equipment-summary.ts` (exclude from amount/unpriced; add `internal: number` count), `src/lib/equipment-filter.ts` (~81 `internal` filter word), `src/lib/row-actions/gear-line.ts` (~243: `Mark internal` / `Make it billable`, absent when inherited, absent for children/disallowed types), group head and category head menu builders in `src/lib/row-actions/`, `src/components/projects/equipment-tab.tsx` (~1338 handler → `setInternalNative` + Undo toast via `announceListWrite`), `equipment-add-bar.tsx` (Internal toggle, component state), `equipment-add-form.tsx` / `custom-item-add-form.tsx` / `edit-line-item-dialog.tsx` / `bulk-edit-line-items-dialog.tsx` (Internal checkbox, mutually exclusive with Optional; bulk uses `setInternalNative`, never `patchManyNative`), `equipment-row-editor.tsx` (toggle + inherited wording in `contextSlot`)
- Test: co-located `__tests__` jsdom smoke tests that OPEN the menus.

**Interfaces:**
- Consumes: `setInternalNative`, `undoInternalNative` (Task 4); add `internal` arg (Task 5); `INTERNAL_LABEL`, `internalSourceLabel` (Task 1).
- Produces: row data `internal: boolean`, `internalSource: InternalSource | null`; Unit/Total cells print `Internal`; footer prints `n internal` (a count, never a sum).

- [ ] **Step 1: Failing tests:** `buildGearLineActions` offers `Mark internal` on a billable EQUIPMENT row, `Make it billable` on an own-flag internal row, neither on a category-inherited row, a kit child or a SALE row; `equipmentSummary` excludes an internal line from `amount` and `unpriced` and counts it in `internal`; the `internal` filter matches inherited rows; a row-model test shows the `Internal` word instead of `Unpriced` for a `pricedUnderLock` internal line; a jsdom smoke test opens a category head menu and clicks `Mark internal`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `pnpm test src/lib/row-actions src/lib/equipment-* src/components/projects` → PASS; `pnpm lint` clean.
- [ ] **Step 5:** Commit `feat(internal): equipment tab marks, shows and filters internal`.

### Task 9: Warehouse writes

**Files:**
- Create: `convex/warehouseInternalWrites.ts`, `convex/warehouseInternalWrites.test.ts`
- Modify: `convex/warehouseOps.ts` (`quickAddCore` ~2057 inserts `internal: true`), `convex/_generated/api.d.ts`

**Interfaces:**
- Consumes: Task 1; the same preflights `quickAddCore` runs (`assertModelNotArchived`, `assertTestTagAllowsCheckout`, `assertSerialisedAssetMayJoinLine`, `assertNoBlockingCommentsInMutation`, `resolveLiveVersionIdForProject`, org FK checks).
- Produces:
  - `addInternalNative({ orgId, projectId, modelId?, kitId?, assetId?, bulkAssetId?, description? (custom item, 1–500), quantity (1–9999), categoryId?, now, actor, auditId })` → `{ id, auditId }`. Gate: `warehouse:check_out` OR `project:manage_line_items`. Live version only, always `internal: true`, no money fields, PENDING prep. A `kitId` goes through the same kit-insert core `addKitNative` uses (extract it to a shared helper in `convex/lineItemWrites.ts` if it is inline; never a second kit expander), so members and extras are created as for any kit. Default placement: the job's first Internal category on the live version, else uncategorised. A `categoryId` must be an Internal category or none (a warehouse caller can never place a line where it would bill) → else `INTERNAL_SECTION_MIXED`. Audit `recordRowOp`.
  - `undoAddInternalNative({ orgId, auditId, now, actor })` → deletes only while untouched (no units, not moved, author, window, once); else `UNDO_STALE`.
  - `removeInternalNative({ orgId, id, now, actor, auditId })` → only an effectively Internal line with nothing picked / prepped / out (reuse `removeNative`'s refusal helper), same gate; no Undo (confirm in UI).
  - `agentOps`: add `low`, undo `low`, remove `high`.

- [ ] **Step 1: Failing tests:** `"warehouse role can add an internal line"`, `"warehouse role cannot place it in a billable category"`, `"a member without either permission is refused"`, `"added line holds no price and is internal"`, `"undo deletes while untouched, refuses after prep"`, `"remove refuses a billable line and a prepped internal line"`, `"quickAddAndCheckOut creates an internal line"`, and Review Focus 4: `"scan-add of a model already billed on the job creates a separate internal line"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (+ `api.d.ts`). **Step 4:** `pnpm test convex/warehouseInternalWrites.test.ts convex/warehouse*.test.ts` → PASS.
- [ ] **Step 5:** Commit `feat(internal): warehouse can add and remove internal lines`.

### Task 10: Warehouse job page UI

**Files:**
- Create: `src/components/warehouse/job/use-add-internal.ts`, `src/components/warehouse/job/add-internal-dialog.tsx`
- Modify: `src/components/warehouse/job/stage-action-bar.tsx` (`+ Add internal`), `job-row-sheet.tsx` / row facts (muted `Internal` word), `add-to-job-dialog.tsx` (copy: "adds it as Internal gear (not billed)"), `src/app/(app)/warehouse/[projectId]/page.tsx` (mount only; must stay ≤ 800 lines, `page-size.test.ts`)
- Test: `src/components/warehouse/job/__tests__/add-internal-dialog.test.tsx`

**Interfaces:**
- Consumes: `addInternalNative`, `undoAddInternalNative`, `removeInternalNative` (Task 9); existing picker (`use-asset-picker.ts`, `asset-picker-dialog.tsx`) for model / kit / serial choice.
- Produces: dialog (sheet on phone) with picker, quantity, optional Internal-category select; toast with Undo through `announceWarehouseWrite`, its `scanUndo` passed unchanged to `ScanStrip`.

- [ ] **Step 1: Failing tests:** dialog renders, submits `addInternalNative` with the picked model and quantity; category select lists only Internal categories; page-size test still passes.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** `pnpm test src/components/warehouse src/app` → PASS; `pnpm lint`.
- [ ] **Step 5:** Commit `feat(internal): add internal gear from the warehouse job page`.

### Task 11: API, MCP, Mira, skills

**Files:**
- Modify: `src/lib/api/mcp/curated-tool-defs.ts` (`add_line_items`: document optional `internal` per item; additive), generated `src/lib/api/registry.generated.ts`, OpenAPI / llms.txt outputs, `src/lib/api/mcp-manifest.generated.ts`, `.claude/skills/rvlt-flow/` (money rules: Internal never bills, holds stock), `.claude/skills/rvlt-flow-api/` (curated tool arg, new operations)
- Test: `src/lib/api/registry.test.ts` (existing gates)

- [ ] **Step 0:** Project reads that agents use (`projectDetail.bundle`, which backs MCP `get_project` and Mira) return a derived `internal: boolean` per line and group (built with `buildInternalIndex`, never the raw flag alone). Test: `"projectDetail.bundle reports category-inherited internal"`.
- [ ] **Step 1:** `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`; expected: no gate failure (stable contract only grows).
- [ ] **Step 2:** `pnpm run api:registry:check` → clean; `pnpm test src/lib/api convex/agentServiceUnreachable.test.ts convex/xtenantExhaustive.test.ts` → PASS (the cross-tenant sweep auto-covers the new operations).
- [ ] **Step 3:** Update both skills. Commit `feat(internal): expose internal through API and MCP`.

### Task 12: Docs

**Files:**
- Modify: `FEATUREDOCS/10-projects.md` (Equipment tab: verb, word, filter, footer, forms), `12-warehouse.md` (Add internal, scan-to-add now Internal), `13-pdfs.md` (`omitInternal`, docket keeps Internal), `57-revenue-allocation-roi.md`, `62-project-lifecycle-locks.md` + `78-project-versioning-v2.md` (the flip/move lock rule), `66-finance-quotes-invoices-xero.md`, `74-category-price-rollup-group-disclosure.md` (rollup + Internal), `11-availability.md` (Internal is ordinary demand, by design), `39-sub-hires.md` (item flag), `docs/glossary.md` (Internal), `CLAUDE.md` (new short section "Internal lines — one predicate, one writer, one lock rule" mirroring the text-line section), mark the spec `Status: implemented`.

- [ ] **Step 1:** Write the doc changes. **Step 2:** `pnpm lint && pnpm exec tsc --noEmit -p . && pnpm test` → all PASS. **Step 3:** Commit `docs(internal): feature docs, glossary and CLAUDE.md`.
