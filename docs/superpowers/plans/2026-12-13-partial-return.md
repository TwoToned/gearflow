# Partial returns + bulk missing off stock — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Receive part of a line on the warehouse job page, split by Good / Damaged / Missing, with a Missing count of bulk gear taken off stock until marked found.

**Architecture:** No new return write: the job page calls the existing `warehouseWrites.checkInItems` with one item per non-zero condition (`quantity` is honoured). Server-side, one helper (`convex/lib/bulkMissing.ts`) owns the missing-stock arithmetic, called from the bulk return branch and from every reverse that wipes a bulk unit's return record. `Mark found…` on the model page's bulk row is a new audited write whose Undo is the existing `bulkAssetsWrites.undoUpdateNative`.

**Tech Stack:** Convex (convex-test), Next.js/React, vitest + RTL.

**Spec:** `docs/superpowers/specs/2026-12-13-partial-return-design.md`

## Global Constraints
- Missing applies to standalone bulk only (`!line.isKitChild`); kit members and accessories keep today's behaviour.
- `bulkAssets.missingQuantity` / `projectLineItemUnits.missingQuantity`: optional numbers, absent = 0, no backfill.
- `availableQuantity` is never incremented for a missing count; `totalQuantity` is floored at 0.
- `ConvexError` only; quantity args are positive integers, server-checked (`assertNumRange`).
- Counts UI appears only when exactly one line with > 1 still out is being received.

## Review Focus
1. A second partial return after a missing one keeps the first missing count (accumulates on the unit) — test in Task 1.
2. Move to Out (unreturn) after 9 good + 1 missing restores total and consumes exactly 9 from available — Task 1.
3. Move to Prepped on a part-returned unit with a missing count puts the missing back on total AND shelf — Task 1.
4. Counts summing to more than what is out are impossible in the dialog (Receive disabled) — Task 3.
5. Mark found more than missing is refused (`NOT_MISSING`) — Task 2.

---

### Task 1: Missing bulk returns leave stock; reverses restore it
**Files:** Create `convex/lib/bulkMissing.ts`, `convex/bulkMissingReturn.test.ts`. Modify `convex/schema.ts` (two optional fields), `convex/lib/fulfillment.ts` (`returnLineUnits` bulk branch), `convex/warehouseOps.ts` (`flipPatch` / `flipLineUnits` / `unreturnItemsCore` / undeploy).

**Interfaces — Produces:**
- `takeBulkOffStockAsMissing(ctx, orgId, bulkAssetId, n): Promise<void>` — total −n (floor 0), missingQuantity +n, status via `bulkStatusForTotal`, counters bumped.
- `restoreBulkMissing(ctx, orgId, bulkAssetId, n, { toShelf: boolean }): Promise<void>` — total +n, missingQuantity −n (floor 0), available +n when `toShelf`.

- [ ] Tests (`bulkMissingReturn.test.ts`): 10 out → return 9 GOOD + 1 MISSING ⇒ unit returnedQuantity 10, missingQuantity 1, status RETURNED; bulk total 19 (from 20), missing 1, available +9 only. Unreturn ⇒ total 20, missing 0, available back to pre-return. Return 4 MISSING of 10 then undeploy ⇒ total/missing restored and available +10. Kit-child line MISSING ⇒ unchanged legacy behaviour.
- [ ] Run, see fail. Implement. Run green. Commit.

### Task 2: `Mark found…` on bulk stock
**Files:** Modify `convex/bulkAssetsWrites.ts` (`markFoundNative`, agentOps `danger: "high"`), `convex/bulkAssets.ts` model detail read if it projects fields, `src/hooks/use-bulk-asset-writes.ts`, `src/lib/row-actions/model-tabs.ts` (`onMarkFound`, bulk + missing > 0 only), `src/components/assets/model-record/{model-assets-tab,use-model-asset-verbs}.tsx` (a `n missing` word on the row; a count dialog); regenerate API registry/docs/MCP.
**Interfaces:** `markFoundNative({ id, orgId, quantity, now, actor, auditId }) → { id, undoable }` recorded with `recordFieldEdit` over `totalQuantity, availableQuantity, missingQuantity, status`; Undo = `undoUpdateNative({ id, orgId, auditId })`.
- [ ] Tests: found 1 of 1 ⇒ total/available +1, missing 0; Undo restores exactly; quantity > missing ⇒ `NOT_MISSING`; foreign org ⇒ not found. Builder test: `Mark found…` absent at missing 0.
- [ ] Implement, regen (`pnpm run api:registry && pnpm run api:docs && pnpm run api:mcp`), commit.

### Task 3: Counts in the return check + row `Receive…`
**Files:** Modify `return-check-dialog.tsx` (optional `split: { name, out }` → Good/Damaged/Missing steppers, Still out), `src/app/(app)/warehouse/[projectId]/page.tsx` (decide split when keys are one line), `use-stage-actions.ts` (`handleReturnSplit(lineId, counts, notes)` → one `returnItems` call), `row-menus.ts` + `src/lib/row-actions/warehouse-line.ts` (`onReceive`, Out stage, label `Receive…`). Pure helper `splitReturnItems(lineId, assetId, counts, notes)` in `src/lib/warehouse-return-split.ts`.
- [ ] Tests: helper drops zero counts and caps nothing (dialog validates); dialog smoke — default Good = out, lowering Good shows Still out 1, sum > out disables Receive, label `Receive n`.
- [ ] Implement, page stays ≤ 800 lines, commit.

### Task 4: Docs
FEATUREDOCS/12 (Out stage counts), 52 (bulk missing), 08/assets note, CLAUDE.md one paragraph, `.claude/skills/rvlt-flow` if it states missing bulk goes back on the shelf. Commit.
