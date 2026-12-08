# Internal lines, groups and categories

> Status: final draft for approval, 2026-12-08. Owner: Jayden Nawotka.

## Why

Once a job is confirmed, the crew always needs extra "back end" gear the client never sees and never pays for:
cables, stands, spare accessories, rigging. Today there is no clean way to put that on a job:

- Adding lines after the quote is sent is already allowed (since #1230 the pricing lock gates money fields only, never
  structure), but such a line lands at `$0` with `pricedUnderLock`. It wears an Unpriced badge, trips a readiness
  warning, becomes a `$0` line on the invoice and prints on any re-quote.
- The warehouse's scan-to-add (`warehouseWrites.quickAddAndCheckOut`, the `Add & deploy` dialog) inserts a bare,
  unpriced, uncategorised line that is billable by default: the same mess.
- `isOptional` is not the answer. It prints on the quote (OPTIONAL badge) and only PENCILS stock even on a confirmed
  job. Internal gear must hold stock and never reach the client.

## What

A new trait, **Internal** (UI word; add it to `src/lib/vocabulary.ts`). An Internal line works exactly like any asset /
kit / model line in every stock and warehouse sense. It simply does not exist for money or for the client.

**Optional stays as it is.** Internal is a separate, additional trait.

### Goals

- A line, a Project Group or a category can be marked Internal. Everything inside an Internal group or category, and
  every kit member / accessory child of an Internal parent, IS Internal (inherited, derived on read).
- Internal = no money anywhere: not in totals, tax, discount, revenue allocation / ROI, finance lines (quote, invoice,
  Xero), version-compare money, suggested price, Equipment subtotals, readiness "unpriced" checks.
- Internal = never on a client-facing surface: quote PDF, invoice PDF, Equipment tab Client view.
- Internal = a full stock line: hard-holds stock on a confirmed job, counts in clashes / Schedule / Overbookings / the
  Gear grid, appears on warehouse documents (pull slip, delivery docket, return sheet, manifest), is picked, prepped,
  packed (packing plan), deployed, returned and de-prepped like any line.
- Addable and removable on a pricing-locked job without unlocking.
- Added by the PM on the Equipment tab AND by the warehouse on the warehouse job page while prepping.

### Non-goals

- Changing Optional.
- A cost / internal charge-back figure on Internal gear ("this cable costs us $x"). Internal has NO money fields.
- Utilisation / days-out reporting changes (those read units, not money; they keep counting Internal gear).
- Bulk "convert this job's unpriced lines to Internal" migration tool.

### Anti-goals (a failure even if it "works")

- Internal gear ever printing on a quote or invoice, or a client seeing an Internal price.
- A priced line silently leaving (or re-entering) the totals of a pricing-locked job because of a flag or a move.
- Internal gear NOT holding stock (it would double-book cables on a busy weekend).
- A second copy of "is this line Internal" stored anywhere (R-3.1).

## Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| **A** | **Derived inheritance.** An optional `internal` flag on `projectLineItems`, `projectGroups`, `projectCategories`. One pure predicate decides "is this line Internal" from the line, its group, its category and its kit/accessory parent. | One source of truth; moves / copies / versions just carry three flags. Money and client-doc readers must have the group, category and parent at hand (most already do for rollup / bundles). | **Chosen** (owner, 2026-12-08). |
| B | Stamp the flag onto every line; group/category marks cascade writes, moves re-stamp. | Simple readers, but a second copy of one fact; every move / add / kit change / duplicate / make-live must remember to re-stamp. Policy defect (R-3.1). | Rejected. |
| C | One fixed "Internal" section per job, no flag. | Simplest, but no group or line granularity. | Rejected: owner wants line + group + category. |

## Design

### Data model (widen only, no backfill)

| Field | Table | Meaning |
|---|---|---|
| `internal?: true` | `projectLineItems` | This line is marked Internal itself. Absent = not (false is never stored). |
| `internal?: true` | `projectGroups` | Every line in this group is Internal. |
| `internal?: true` | `projectCategories` | Every line and group in this category is Internal. |
| `internal?: true` | `subHireItems` | Lines generated from this order item are Internal (see Combinations). |

The field is server-owned on lines (add to `LINE_IMMUTABLE_ON_PATCH`): written only by the Internal writer below and by
add paths that create a line Internal from birth.

### The ONE predicate: `convex/lib/internalLine.ts`

Pure, ctx-free, imported by `src/` too (the `textLine.ts` pattern, with a header comment that is the rule's home):

```ts
isInternalLine(line, ctx: { group?, category?, parent? }): { internal: boolean; source: "line" | "group" | "category" | "parent" | null }
```

- Internal iff the line, its group, its category (the line's own `categoryId`, or for a grouped line the group's
  category), or its kit / accessory parent line is Internal (the parent's own answer, recursively, so an accessory of a
  kit member in an Internal category is Internal).
- `source` drives the UI wording `Internal (from category)` / `(from group)` / `(from kit)`.
- A helper builds the lookup maps once per project (`internalIndex(lines, groups, categories)`) so readers never do
  N lookups. A reader that counts or bills lines asks this once; nobody re-tests `line.internal`.
- A Project Group is Internal iff its own flag or its category's flag is set (`isInternalGroup`).

### Money: every reader excludes Internal

Each site that today tests `isOptional` / `isKitChild` / `CANCELLED` to decide "does this bill" gets the Internal test
alongside, through the predicate:

- `convex/lib/recalc.ts` (equipment / sale / group subtotals, tax contributions, `recalcProjectTotals`): an Internal
  line contributes nothing; an Internal group's `price` / `discount` contribute nothing.
- `convex/lib/allocation.ts` (`allocateProject`): Internal lines take no weight and no share; an Internal group has no
  pool. Internal implies ROI-excluded without writing `excludeFromRoi`.
- `convex/roi.ts` model ROI reads: exclude Internal.
- `convex/lib/financeSnapshot.ts` / `buildFinanceLines` (quotes, invoices, Xero): skipped, like a text line. An
  Internal category is never folded into a `CATEGORY` invoice line.
- `convex/lib/groupExtra.ts`: an Internal line can never `chargeAsExtra` (`canChargeAsExtra` false,
  `billsAsGroupExtra` false).
- `convex/lib/versionCompare.ts`: Internal lines are not money rows. Compare shows them in a muted, unpriced
  `Internal · n lines` group (like the `Packing plan · n lines` row), never with a signed amount.
- `suggestedPrice`, `src/components/projects/equipment-summary.ts` (category head subtotal, footer), the stored
  anchors' footer total: exclude.
- `convex/lib/projectReadiness.ts`: Unpriced / priced-under-lock / "needs review" checks skip Internal lines.
- Kit money: `convex/lib/kitItemized.ts` sums only non-Internal members; an Internal kit parent carries no total
  (`syncItemizedKitTotal` writes blank for it).
- Margin / job cost: unaffected by the Internal flag itself. A sub-hire raised to cover an Internal shortfall is a
  real cost and counts in job cost as any sub-hire does.

### Client-facing documents: Internal is invisible

- `src/lib/react-pdf/line-items-table-model.ts`: a `filterInternal` config flag next to `filterOptional`; `true` for
  `QUOTE_TABLE_CONFIG` and the invoice config, `false` for every warehouse doc. The filter runs where `filterOptional`
  does and also drops an Internal category's head, subtitle and text lines, and an Internal group's collapsed row.
- `DocumentLineItem` gains a derived `internal: boolean` stamped in `buildDocumentLineItemData` /
  `structureLineItems` from the predicate (renderers never read the stored flags). Verify against BOTH consumers named
  in CLAUDE.md's PDF section, with a full-pipeline integration test.
- Client view (`src/server/equipment-client-view.ts`) runs the quote chain, so it inherits this; extend the parity
  fixture with an Internal line, group and category.
- Warehouse docs print Internal lines like any line, with no badge (packers do not care).

### Stock and warehouse: no change, and that is the point

No stock reader learns the predicate. `availabilityCore`, `overbookingBoard`, `overbooking-core`, `scheduleBoard`,
`gearGrid`, `stockBackedQty`, packing, `warehouseStage`, `projectAutoStatus`'s "deployable" test all keep treating an
Internal line as an ordinary EQUIPMENT line. A guard test asserts an Internal line on a CONFIRMED job is HARD demand.

### Combinations

- **Internal + Optional:** refused (`INTERNAL_OPTIONAL_CONFLICT`). Optional is a client-facing quote concept; Internal
  hides from the client. Marking a line Internal that is Optional (or setting Optional on an Internal line) is refused
  with a message naming the other trait.
- **Internal + Charge as extra:** refused (above).
- **Line types:** Internal is allowed on EQUIPMENT lines (model, serialised asset, bulk, kit) and custom items. Refused
  on SALE, SERVICE / LABOUR / TRANSPORT / MISC and sub-hire GROUP wrappers (`INTERNAL_TYPE_NOT_ALLOWED`).
  Text lines: carry no flag; they are hidden on client docs only when their category / group is Internal.
- **Only top-level lines carry the flag themselves** (builder's call). A kit member or accessory child is Internal
  only through its parent (or the section); the row ⋯ never offers `Mark internal` on a child, and the writer refuses
  a child id. So an ITEMIZED kit is wholly Internal or wholly billable, and `syncItemizedKitTotal` never sees a mix.
- **Mixed sections are refused, not half-hidden** (builder's call). Marking a group or category Internal is refused
  while it holds a line that cannot be Internal (SALE, SERVICE / LABOUR / TRANSPORT / MISC, a non-Internal sub-hire
  line, an Optional line, a Charge-as-extra line); the error names the lines. Moving or adding such a line into an
  Internal section is refused the same way. So "everything in an Internal section is Internal" holds with no
  exceptions, and a SALE that disposes of stock can never vanish from an invoice.
- **Sub-hire covering an Internal shortfall** (builder's call). Sub-hire project lines are generated artefacts
  (`convex/lib/subHireLineGen.ts` deletes and re-creates them from the order), so the source of truth is the order
  ITEM: `subHireItems.internal?: true`, set by `coverShortfallNative` when the short line is Internal (and by an
  `Internal` toggle on a manually added order item). The generator stamps `internal` on the lines it makes from that
  item, exactly as it stamps `lineTotal` from `unitCharge` (derived from the item, never edited on the line), and
  never charges the client for it (no `subHireGroupedRevenue` contribution). The order's COST still counts in job
  cost. `undoShortfallNative` needs no change (it deletes the item).
- **Internal category + rollup (`pricingDisplay: ROLLUP`):** the rollup is irrelevant (the whole section is hidden
  from client docs). Marking a category Internal leaves `pricingDisplay` untouched so un-marking restores it.
- **Stored prices on an Internal line / group:** kept, ignored by every money reader. The Equipment tab shows
  `Internal` in place of Unit / Total. Taking the trait off brings the old price back (subject to the lock rule below).

### The pricing lock (the rule that makes it safe)

Adding and removing Internal lines on a pricing-locked live version is always allowed (structure is never gated). A new
Internal line is written with NO money fields and NO `pricedUnderLock` stamp, so it never shows Unpriced.

A change in a line's or group's EFFECTIVE Internal state on a pricing-locked live version is a money change. ONE guard,
`assertInternalChangeAllowed` (in `internalLine.ts` or `convex/lib/projectLocks.ts`), used by:

- marking / un-marking a line, group or category Internal;
- moving a line or group between categories / groups (`moveLineItemNative`, group move, `patchNative` /
  `patchManyNative` changing `categoryId` / `groupId`);
- adding a line into an Internal group / category (allowed: it is simply Internal from birth).

Rule: on a pricing-locked LIVE version, refuse (`PRICING_LOCKED`, the existing code, with a message that names the
priced rows) when any line or group whose effective Internal state would flip carries a stored price (`lineTotal`
non-zero, or a group `price`). Rows with no stored money may flip freely (an Internal line moved into a normal section
lands unpriced, exactly like a new line added under the lock, and is stamped `pricedUnderLock`). Non-live versions are
exempt, as for every lock rule.

### Writes

1. **`convex/lineItemInternalWrites.ts` — the ONE writer of the flag** (lines, groups, categories):
   - `setInternalNative({ target: "lines" | "group" | "category", ids, internal })` with the lock guard, the
     combination guards, `recordFieldEdit` audit, `recalcProjectTotals` once at the end, and an ids-only exact Undo
     `undoInternalNative` built on `convex/lib/fieldEditUndo.ts`.
   - Gate: `project:manage_line_items`. `danger: "medium"` (changes what is billed when unlocked).
2. **Add paths accept `internal: true`** so a line is born Internal: `addNative`, `addCustomNative`, `addKitNative`,
   `addLineItemSmartNative` (skip auto-pricing entirely when Internal). Zod + Convex args mirror each other.
3. **Warehouse add — `warehouseInternalWrites.addInternalNative`** (warehouse job page, new `+ Add internal` on the
   stage action bar / page ⋯):
   - Gate: `warehouse:check_out` OR `project:manage_line_items`. It can only ever create Internal lines, so the
     warehouse role gains no power over money.
   - Model / bulk / kit / serial picker, quantity, optional category (default: the job's Internal category if one
     exists, else uncategorised). Same model-archived, T&T, kit-borrow and blocking-comment gates as
     `quickAddCore`. Live version only.
   - Audited (`recordRowOp`) with an exact Undo (`undoAddInternalNative`: deletes only while the line is untouched:
     no units prepped, not moved).
   - `warehouseWrites.quickAddAndCheckOut` (scan an unlisted item → `Add & deploy`) creates the line **Internal**
     from now on (warehouse adds are never billable) — owner decision 1.
   - `removeInternalNative`: the warehouse may remove an Internal line it can see, only while nothing on it is
     picked / prepped / out (same refusal as the Equipment tab's delete). Same gate.
4. **Copy paths carry the flags unchanged**: `copyPlanGraph` (versions / make-live), `duplicateCore` (duplicate job,
   templates), `lineItemDuplicateWrites`, group / category duplicate. Add the field to the copy allow-lists where they
   are explicit.

### UI

- **Equipment tab** (`equipment-tab.tsx`, `equipment-sections.tsx`, `src/lib/row-actions/gear-line.ts`):
  - Row ⋯: `Mark internal` / `Make it billable` (absent when inherited; the row instead says
    `Internal (from category)`). Same verb on the group head ⋯ and category head ⋯.
  - Row state word `Internal` (dot-word from `equipmentRowModel`, muted), Unit / Total cells print `Internal`.
  - Filter word `Internal` in `src/lib/equipment-filter.ts`. Footer: `n internal` count, never a sum.
  - AddBar: an `Internal` toggle on `+ Add` (sticky per session in component state) and a `Internal` checkbox on the
    add / edit dialogs (`equipment-add-form.tsx`, `custom-item-add-form.tsx`, `edit-line-item-dialog.tsx`,
    `bulk-edit-line-items-dialog.tsx`), mutually exclusive with Optional.
  - Phone `RowEditorSheet`: the same toggle and the inherited wording in its context slot.
  - Client view: Internal rows absent (automatic via the quote chain).
- **Warehouse job page**: `+ Add internal` (sheet on phone) using the existing picker components; Internal rows show
  a muted `Internal` word in the row facts. `page.tsx` must stay ≤ 800 lines: put logic in
  `components/warehouse/job/use-add-internal.ts` and a dialog file.
- **Wording** lives in `src/lib/vocabulary.ts` (`INTERNAL_LABEL`, the inherited phrasings).

### API / MCP / Mira

- `internal` arg on the add operations and `add_line_items` curated tool (additive change, allowed on a stable tool).
- New mutations get `agentOps` entries (`setInternalNative` medium, `addInternalNative` low, removes medium); run
  `pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`.
- `get_project` / project reads return the derived `internal` per line. Update `.claude/skills/rvlt-flow` (money
  rules) and `rvlt-flow-api` (curated tool args) in the same PR.

### Docs (same PR)

FEATUREDOCS/10 (Equipment tab), 12 (warehouse add), 13 (PDF filter), 57 (allocation), 62 / 78 (lock rule),
66 (finance lines), 74 (rollup interplay), 11 (stock: unchanged, by design), `docs/glossary.md` (Internal),
CLAUDE.md (a short "Internal lines" convention block: one predicate, one writer, the lock rule).

### Tests (minimum)

- Predicate unit tests: every inheritance source, nested kit + accessory, group-in-category.
- Money: recalc / allocation / finance lines / versionCompare exclude Internal lines, groups, categories.
- Lock: flips and moves of priced rows refused on a locked live version; unpriced flips allowed; non-live exempt.
- Stock guard: an Internal line on a CONFIRMED job is HARD demand in the overbooking sweep.
- PDF full-pipeline: quote + invoice omit Internal line / group / category; pull slip + docket include them.
- Client-view parity fixture extended.
- Warehouse role can add / remove Internal, cannot set the flag on a billable line, cannot create a billable line.
- Undo: each exact Undo refuses when the row changed since.

## Owner decisions (2026-12-08)

1. **Scan-to-add creates Internal lines.** `quickAddAndCheckOut` (`Add & deploy` for a scanned unlisted item) writes
   `internal: true`. Warehouse adds never bill; a PM who wants it billed uses `Make it billable` (allowed under the
   lock because the line carries no stored price; it lands unpriced and `pricedUnderLock`, like any line added after
   the lock).
2. **The delivery docket lists Internal gear.** It is the custody record the client signs for what was dropped off and
   must come back; no prices print on it. Only the quote, the invoice and the Client view hide Internal.

## Left to the builder

Exact component layout of `+ Add internal`, picker reuse, the internalIndex data structure, test file placement,
error copy (plain, names the fix).
