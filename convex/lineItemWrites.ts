import { v, ConvexError } from "convex/values";
import { readAllOrRefuse, MAX_UNITS_PER_LINE, MAX_MODEL_ACCESSORIES } from "./lib/boundedRead";
import { createId } from "@paralleldrive/cuid2";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit, assertBulkSizeOk } from "./lib/rateLimiter";
import { assertOverbookAllowed, assertEmitSideEffectsAgentTrue } from "./lib/agentArgs";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { sanitizeClientSet } from "./lib/sanitizeSet";
import { assertDiscountMode, assertLineMoneyFields } from "./lib/moneyGuards";
import { assertStrLen, assertArrayMax, assertNumRange } from "./lib/fieldGuards";
import { roundCurrency, computeLineTotal } from "./lib/lineTotal";
import { writeActivityLog } from "./lib/audit";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { recalcProjectTotals } from "./lib/recalc";
import { assertMayBeOptional, clearLineMoney, guardPlacement, resolveInternalOnAdd, settlePlacement, withoutLineMoney, type PlacementResult } from "./lib/internalLineRead";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { assertRefInOrg } from "./lib/orgRef";
import { getProjectWindow } from "./lib/projectWindow";
import * as enums from "./lib/validators";
import { getKitByCuid, kitChildrenOf, reconcileKitLineChildren, type KitLineReconcileResult } from "./lib/kits";
import { leaveCarriedTotalAlone, syncItemizedKitForLine } from "./lib/kitItemized";
import { loadKitBookingGate } from "./lib/kitState";
import { takesFromPool } from "./lib/saleStockFacts";
import { applyLineageAdd, applyLineageDelete, applyLineagePatch } from "./lib/lineagePool";
import { kitAccessoriesOf, kitCustomAccessoryKey, expandAccessoryChildLines, reconcileLineAccessoryChildren, rescaleAccessoryChildrenToQuantity, accessoryChildrenOf, type AccessoryPlan } from "./lib/fulfillment";
import { createKitLineItemCore } from "./projectLineItems";
import { assertKitAccessoryPlanKeys } from "./lib/kitAccessoryPlan";
import {
  loadModelAvailabilityBundle,
  computeModelAvailability,
  findAssetConflict,
  findKitConflict,
  kitBorrowClashMessage,
} from "./lib/availabilityCore";
import { computeGroupSuggestedPrice } from "./lib/suggestedPrice";
import { enqueueWebhookEvent } from "./lib/webhookEnqueue";
import {
  inclusiveCalendarDays,
  computeBlendedCharge,
  serializePriceBreakdown,
  parsePriceBreakdown,
  priceStillDerived,
  isBreakdownStale,
  type PriceBreakdown,
} from "./lib/billingDerivation";
import { assertPricingUnlocked, afterLockAuditMetadata, defaultsToZeroOnInsert, LOCKED_LINE_ITEM_FIELDS, pricedUnderLockOnInsert } from "./lib/projectLocks";
import { deleteCommentsAndMarkersForTarget } from "./lib/commentCleanup";
import { assertModelNotArchived } from "./lib/modelArchive";
import { assetInKitError } from "./lib/kitBorrowGuard";
import {
  adjustModelSaleStock,
  sellSerializedAssetForSale,
  adjustBulkTotal,
  unsellSerializedAsset,
  type SaleActor,
} from "./lib/saleStock";
import { liveRows, resolveWriteVersionId, versionRows } from "./lib/versionScope";
import { isTextLine } from "./lib/textLine";

/** Fetch the line's parent project, org-checked — every gate site needs the
 *  project's `status` to resolve its lock tier. */
async function requireLineProjectInOrg(ctx: MutationCtx, projectId: string, orgId: string) {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
  // Distinct from NOT_FOUND (parity with the pre-existing assertProjectInOrg this
  // helper folds in) — a cross-org project is a security-relevant Forbidden, not a
  // generic not-found, so the two read differently in logs/audits.
  if (project.organizationId !== orgId) throw new ConvexError("Forbidden: project belongs to another organization.");
  return project;
}

/**
 * WS11 (#950) — apply a newly-inserted SALE line's stock effects (new-stock
 * decrement, or sell-from-rental-stock disposal: serialised -> AssetStatus
 * "SOLD", bulk -> adjustBulkTotal) and return a non-blocking warning to
 * surface to the caller, if any. Shared by `addNative` and
 * `addLineItemSmartNative` so the two add paths can't drift on this
 * behaviour. Runs AFTER the line insert (the audit trail wants the line's
 * own id). A no-op for every non-SALE line (the overwhelming majority).
 */
async function applySaleStockOnAdd(
  ctx: MutationCtx,
  args: {
    fields: { type?: string; saleMode?: string; modelId?: string; assetId?: string; bulkAssetId?: string; quantity: number };
    orgId: string;
    projectId: string;
    lineItemId: string;
    rentalStart: number | null;
    rentalEnd: number | null;
    actor: SaleActor;
    now: number;
  },
): Promise<string | undefined> {
  const { fields } = args;
  if (fields.type !== "SALE") return undefined;

  if (fields.saleMode === "NEW_STOCK") {
    // The ONE predicate Reserved counts by (`convex/lib/saleStockFacts.ts`), applied PER LINEAGE
    // (`convex/lib/lineagePool.ts`): they cannot drift.
    if (takesFromPool(fields)) {
      const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", args.lineItemId)).first();
      if (line) await applyLineageAdd(ctx, { orgId: args.orgId, line, actor: args.actor, now: args.now });
    }
    return undefined;
  }

  if (fields.saleMode === "FROM_RENTAL_STOCK") return applyFromRentalStockSale(ctx, args);
  return undefined;
}

/** The FROM_RENTAL_STOCK half of `applySaleStockOnAdd` — split out to stay
 *  under the file's per-function line budget. */
async function applyFromRentalStockSale(
  ctx: MutationCtx,
  args: Parameters<typeof applySaleStockOnAdd>[1],
): Promise<string | undefined> {
  const { fields } = args;
  // Disposal is an ASSET action on top of the line-item permission the caller
  // already checked (spec decision: "Extra permission: asset:update on top of
  // project:manage_line_items").
  await requireOrgPermission(ctx, args.orgId, "asset", "update");
  if (fields.assetId) {
    return await sellSerializedAssetForSale(ctx, {
      assetId: fields.assetId,
      orgId: args.orgId,
      projectId: args.projectId,
      lineItemId: args.lineItemId,
      rentalStart: args.rentalStart,
      rentalEnd: args.rentalEnd,
      actor: args.actor,
      now: args.now,
    });
  }
  if (fields.bulkAssetId) {
    const { actualQty } = await adjustBulkTotal(ctx, {
      bulkAssetId: fields.bulkAssetId,
      orgId: args.orgId,
      qty: fields.quantity,
      projectId: args.projectId,
      lineItemId: args.lineItemId,
      reason: "SALE",
      actor: args.actor,
      now: args.now,
    });
    if (actualQty < fields.quantity) {
      return `Only ${actualQty} of ${fields.quantity} could be sold from rental stock — the rest are currently deployed on other jobs.`;
    }
  }
  return undefined;
}

/**
 * WS11 (#950) — restore a NEW_STOCK SALE line's reserved sale stock on delete
 * (spec: "restore on cancel/delete/qty-change delta"). No-op for every other
 * line (the overwhelming majority) — split out of removeNative/removeManyNative
 * to keep their cyclomatic complexity down, not just for reuse.
 */
async function restoreSaleStockOnDelete(
  ctx: MutationCtx,
  line: Doc<"projectLineItems">,
  orgId: string,
  _lineItemId: string,
  actor: SaleActor,
  now: number,
): Promise<void> {
  if (!takesFromPool(line)) return;
  // Per lineage: deleting one copy while another still holds the stock restores nothing.
  await applyLineageDelete(ctx, { orgId, line, actor, now });
}

/**
 * WS11 (#950) — keep Model.saleStockQuantity in sync with a quantity change (or
 * a modelId swap) on an existing NEW_STOCK SALE line, from patchNative.
 * `saleMode`/`type` are immutable-on-patch (LINE_IMMUTABLE_ON_PATCH), so
 * `doc.type`/`doc.saleMode` are authoritative; `modelId` is NOT immutable, so
 * both the old and new model are reconciled on a swap. Split out of patchNative
 * to keep its cyclomatic complexity down, not just for reuse. No-op for every
 * non-NEW_STOCK-SALE line (the overwhelming majority).
 */
async function applySaleStockOnPatch(
  ctx: MutationCtx,
  args: {
    doc: Doc<"projectLineItems">;
    orgId: string;
    id: string;
    actor: SaleActor;
    now: number;
    newModelId: string | null;
    currentQty: number;
    newQty: number;
  },
): Promise<void> {
  const { doc, orgId, actor, now, newModelId, newQty } = args;
  // The ONE predicate (`takesFromPool`): a row that took nothing before and takes nothing after is a no-op.
  if (doc.type !== "SALE" || doc.saleMode !== "NEW_STOCK") return;
  // Per lineage: a copy's quantity or model changing moves the pool only by the change in the lineage's maximum.
  await applyLineagePatch(ctx, { orgId, doc, modelId: newModelId, quantity: newQty, actor, now });
}

/**
 * WS11 (#950) — force a SALE line to `pricingType: FLAT, duration: 1`
 * (spec decision — the UI hides the Days field for a Sale kind, and this is
 * the mutation-level backstop so a browser-direct caller can't bypass it).
 * Mutates `fields` in place; called before `calcLineTotalNative` on every
 * add/patch path that accepts a `type`.
 */
function forceSaleFlatPricing(fields: { type?: string; pricingType?: string; duration?: number }): void {
  if (fields.type !== "SALE") return;
  fields.pricingType = "FLAT";
  fields.duration = 1;
}

/**
 * Native LINE-ITEM write mutations (Phase 5, the money domain — done safely).
 *
 * SCOPE: only the writes whose logic is cleanly separable from the financial
 * orchestration. recalculateProjectTotals stays SERVER-SIDE and runs post-hoc
 * exactly as before (it already runs after the write, never inside the write
 * transaction), so the totals math is byte-identical and parity is preserved by
 * construction. STALE-COMMENT FIX: this used to say "addLineItem is NOT here ... it
 * stays server-orchestrated for now" — it since landed as `addLineItemSmartNative`
 * below, the full in-mutation port (availability + merge-dedup + auto-pricing +
 * accessory expansion), which is what the browser hook (use-line-item-writes.ts
 * `add`) actually calls. `addNative` is the simpler fields-only sibling (no
 * merge-dedup/auto-pricing), currently exercised only by tests/writeParity.
 *
 * removeNative mirrors removeLineItemCascade (convex/projectLineItems.ts) + adds the
 * child-removal guard (kit/accessory children can't be removed directly) + the DELETE
 * audit, all atomic. Browser-direct (the NATIVE_LINEITEM_WRITES legacy server-action gate was removed in the cutover).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/**
 * Mirrors `lineItemSchema` (src/lib/validations/line-item.ts) string-length bounds not
 * already covered by `assertLineMoneyFields` — `description` (max 500) and
 * `subhireOrderNumber` (max 100). `v.string()` only enforces type, not these business
 * constraints, so a browser-direct caller bypassing the client Zod parse would
 * otherwise be able to write an unbounded string into either field (R-8.6.2).
 * `customLineItemSchema`'s DIFFERENT bounds (description min 1/max 200, notes max 500)
 * are enforced separately in `addCustomNative` — the two schemas diverge here.
 */
function assertLineItemFields(f: { description?: string | null; subhireOrderNumber?: string | null; xeroAccountCode?: string | null; xeroTaxType?: string | null }): void {
  assertStrLen(f.description, "description", { max: 500 });
  assertStrLen(f.subhireOrderNumber, "subhireOrderNumber", { max: 100 });
  assertStrLen(f.xeroAccountCode, "xeroAccountCode", { max: 50 });
  assertStrLen(f.xeroTaxType, "xeroTaxType", { max: 50 });
}

/** Bound `accessoryPlan.excluded`/`.added` (R-8.6.2) — a browser-direct caller
 *  bypassing the add-form picker could otherwise send an unbounded array. */
function assertAccessoryPlanFields(plan?: { excluded: string[]; added: { bulkAssetId: string }[]; excludedReasons?: { bulkAssetId: string; reason: string }[]; custom?: { key: string; name: string; quantityPerParent: number }[] }): void {
  if (!plan) return;
  assertArrayMax(plan.custom, "accessoryPlan.custom", 50);
  for (const c of plan.custom ?? []) {
    assertStrLen(c.key, "accessoryPlan.custom.key", { min: 1, max: 64 });
    assertStrLen(c.name.trim(), "accessoryPlan.custom.name", { min: 1, max: 120 });
    assertNumRange(c.quantityPerParent, "accessoryPlan.custom.quantityPerParent", { min: 1, max: 1000, integer: true });
  }
  assertArrayMax(plan.excluded, "accessoryPlan.excluded", 200);
  assertArrayMax(plan.added, "accessoryPlan.added", 200);
  assertArrayMax(plan.excludedReasons, "accessoryPlan.excludedReasons", 200);
  for (const r of plan.excludedReasons ?? []) assertStrLen(r.reason, "accessoryPlan.excludedReasons.reason", { min: 1, max: 500 });
}

/** One audit-log entry per deselected DEFAULT accessory that carries an
 *  override reason (issue #794 follow-up) — a default auto-includes, so
 *  removing one is logged distinctly from the ordinary "added line"/"edited
 *  accessories" entry, next to it in the same audit trail. */
async function logExcludedDefaultAccessories(
  ctx: MutationCtx,
  args: {
    organizationId: string;
    projectId: string;
    lineId: string;
    lineName: string;
    excludedReasons: { bulkAssetId: string; reason: string }[] | undefined;
    userId: string;
    userName: string;
    now: number;
  },
): Promise<void> {
  for (const { bulkAssetId, reason } of args.excludedReasons ?? []) {
    const bulkAsset = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bulkAssetId)).first();
    await writeActivityLog(ctx, {
      id: createId(),
      organizationId: args.organizationId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: args.lineId,
      entityName: args.lineName,
      userId: args.userId,
      userName: args.userName,
      summary: `Removed default accessory ${bulkAsset?.assetTag ?? bulkAssetId} from ${args.lineName}: ${reason}`,
      projectId: args.projectId,
      createdAt: args.now,
    });
  }
}

// ─── Collaboration colour (deterministic from userId) ────────────────────────
// Inlined from src/lib/collaboration-colors.ts getUserColor (same as
// projectGroupsWrites.ts) so the collab events this file writes are byte-identical
// to the ones the server actions emitted via writeCollabActivityEvent.
const COLLAB_COLORS = [
  "#2563eb", "#7c3aed", "#db2777", "#0891b2", "#059669", "#65a30d",
  "#d97706", "#0d9488", "#4f46e5", "#9333ea", "#0284c7", "#16a34a",
] as const;
function getUserColor(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i++) hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  return COLLAB_COLORS[hash % COLLAB_COLORS.length];
}

/** Delete a line + its fulfillment units (replica of deleteLineWithUnits). The unit
 *  cascade org-filters: by_lineItemId is a GLOBAL index, so without the org guard a
 *  cuid-colliding line in another org could have its units swept. */
async function deleteLineWithUnits(ctx: MutationCtx, lineDocId: Id<"projectLineItems">, lineCuid: string, orgId: string) {
  const units = (await ctx.db
    .query("projectLineItemUnits")
    .withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineCuid))
    .collect()).filter((u) => u.organizationId === orgId);
  for (const u of units) await ctx.db.delete(u._id);
  await deleteCommentsAndMarkersForTarget(ctx, orgId, lineCuid);
  await ctx.db.delete(lineDocId);
}

export const removeNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // Gate for the folded collab/webhook side-effects. OPTIONAL + only honored when
    // `=== true`, so the pre-fold app image (never passes it) does NOT double-emit —
    // its own server tail still emits during the deploy window; the new app/browser
    // passes emitSideEffects:true once its tail is conditionalized off. Expand-contract.
    emitSideEffects: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, emitSideEffects, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    await assertEmitSideEffectsAgentTrue(ctx, emitSideEffects);
    const actor = await resolveActor(ctx, suppliedActor);

    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
    if (line.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // Delete is structural — never gated.
    await requireLineProjectInOrg(ctx, line.projectId, orgId);

    // Child items (kit members, sub-hire group children, accessory children) are
    // removed via their parent, never individually — same guard as removeLineItem.
    if (line.isKitChild) {
      const isAccessory = line.childKind === "ACCESSORY";
      throw new ConvexError({
        code: isAccessory ? "ACCESSORY_CHILD" : "KIT_CHILD",
        message: isAccessory ? "This item is an accessory of another asset." : "This item is part of a Kit.",
      });
    }

    // Cascade-delete the children (+ their units) and the line (+ its units) — the
    // exact removeLineItemCascade sequence, now atomic with the guard + audit.
    const children = (await ctx.db
      // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
      .query("projectLineItems")
      .withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", id))
      .collect()).filter((c) => c.organizationId === orgId);
    for (const c of children) await deleteLineWithUnits(ctx, c._id, c.id, orgId);
    await deleteLineWithUnits(ctx, line._id, line.id, orgId);

    // WS11 (#950) — restore reserved NEW_STOCK sale stock (see helper doc —
    // scoped to NEW_STOCK; a FROM_RENTAL_STOCK line's physical disposition is
    // reversed only by the explicit "un-sell" action, never implicitly here).
    await restoreSaleStockOnDelete(ctx, line, orgId, id, actor, now);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "DELETE",
      entityType: "lineItem",
      entityId: id,
      entityName: line.description || "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Removed line item from project",
      projectId: line.projectId,
      createdAt: now,
    });

    // Recalc project totals in the SAME transaction (Option A — collapses the write
    // to one round-trip; org default tax resolved in-mutation from orgSettings, the
    // source of truth, so a browser caller can't spoof it).
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);
    await recalcProjectTotals(ctx, line.projectId, orgId, orgDefaultTaxRate, now);

    // Collab feed — folded from the server tail (writeCollabActivityEvent
    // "line_item_removed"), now transactional. entityId=project, target=the line.
    if (emitSideEffects === true) {
      await ctx.db.insert("activityEvents", {
        orgId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: line.projectId,
        targetType: "lineItem",
        targetId: id,
        action: "line_item_removed",
        summary: `removed ${line.description || "a line item"}`,
        createdAt: now,
      });
    }

    return { projectId: line.projectId };
  },
});

/**
 * removeManyNative — browser-direct bulk line-item remove. RBAC(project, manage_line_items).
 *
 * Byte-parity port of the deleted `removeLineItemsBatch` server action (+ its Convex
 * `removeManyCascade`): one backend-local pass loops the ids, org-scopes + child-guards
 * each row (a kit/accessory/sub-hire child is removed via its parent, never individually
 * — so it's SKIPPED here, matching the server), cascade-deletes each removable line's
 * children + units via the same `deleteLineWithUnits` removeNative uses, then writes ONE
 * aggregate DELETE audit and recalcs each affected project ONCE. All atomic. The org
 * default tax rate is resolved in-mutation from orgSettings (a browser caller can't spoof it).
 */
export const removeManyNative = mutation({
  returns: v.object({ removed: v.number(), skipped: v.number() }),
  args: {
    ids: v.array(v.string()),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { ids, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await assertBulkSizeOk(ctx, ids.length);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    let removed = 0;
    let skipped = 0;
    // Affected projectIds in first-seen order (recalc each once; audit uses [0]).
    const affected: string[] = [];
    const affectedSet = new Set<string>();

    // Deleting is structural — never gated.
    for (const id of ids) {
      const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      // Missing / cross-org (by_cuid is GLOBAL) / a child item → skipped, never removed.
      if (!line || line.organizationId !== orgId || line.isKitChild) {
        skipped++;
        continue;
      }
      const children = (await ctx.db
        // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
        .query("projectLineItems")
        .withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", id))
        .collect()).filter((c) => c.organizationId === orgId);
      for (const c of children) await deleteLineWithUnits(ctx, c._id, c.id, orgId);
      await deleteLineWithUnits(ctx, line._id, line.id, orgId);
      // WS11 (#950) — restore reserved sale stock (NEW_STOCK only — see removeNative).
      await restoreSaleStockOnDelete(ctx, line, orgId, id, actor, now);
      if (!affectedSet.has(line.projectId)) {
        affectedSet.add(line.projectId);
        affected.push(line.projectId);
      }
      removed++;
    }

    if (removed > 0) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId: orgId,
        action: "DELETE",
        entityType: "lineItem",
        entityId: ids[0],
        entityName: `${removed} line item${removed === 1 ? "" : "s"}`,
        userId: actor.userId,
        userName: actor.userName,
        summary: `Removed ${removed} line item${removed === 1 ? "" : "s"} from project`,
        projectId: affected[0],
        createdAt: now,
      });
      const rate = await resolveOrgDefaultTaxRate(ctx, orgId);
      for (const pid of affected) await recalcProjectTotals(ctx, pid, orgId, rate, now);
    }

    return { removed, skipped };
  },
});

/**
 * Fields a client must NEVER set or clear on a line via `patchNative` (a public mutation
 * with a `set: v.any()` surface). None are sent by the two legit callers
 * (src/server/line-items.ts updateLineItem — quantity/pricingType/duration/isOptional/
 * showSubhireOnDocs/description/unitPrice/discount/lineTotal/groupName/notes/
 * subhireOrderNumber/modelId/assetId/bulkAssetId/supplierId), so stripping them is
 * non-breaking. Covers: the tenant/immutable anchors, the parent/child structural tree
 * (a forged `isKitChild`/`parentLineItemId` corrupts the ~40 kit-child filters + recalc),
 * lifecycle/status (`status:"CANCELLED"` silently drops a line from revenue), the
 * warehouse fulfillment counters, the recalc-owned allocation fields, and the internal
 * sub-hire linkage. Money integrity of the ALLOWED fields is enforced separately by
 * assertLineMoneyFields. */
const LINE_IMMUTABLE_ON_PATCH = [
  "projectId",
  // NOTE: `type` is intentionally NOT here — updateLineItem legitimately patches it.
  // `saleMode` (WS11 #950) IS here, unlike `type` — it's stamped once at add time
  // (never inferred) and never legitimately changes after: flipping NEW_STOCK <->
  // FROM_RENTAL_STOCK post-creation would leave a dangling asset/bulk stock state
  // with nothing to reconcile it.
  "saleMode",
  "kitId", "isKitChild", "childKind", "parentLineItemId", "pricingMode", "isCustomItem", "isContainerLineItem",
  "status", "returnStatus", "prepStatus", "prepContainer", "returnCondition", "returnNotes",
  "checkedOutQuantity", "returnedQuantity", "assignedQuantity", "packedQuantity", "damagedQuantity", "lostQuantity",
  // Server-owned: written only by warehouseOps.convertUnit*OffInventory* (it moves with a
  // generic unit row, so a client patch would desync stock demand from fulfilment).
  "offInventoryQuantity",
  // Server-owned: money (it makes a member bill beside its group's bundle), so only the dedicated
  // lineItemGroupExtraWrites path may set it (lock-gated, exact Undo).
  "chargeAsExtra",
  // Server-owned: the client never sees or pays for an Internal line, so only lineItemInternalWrites sets it
  // (lock-guarded, exact Undo).
  "internal",
  "checkedOutAt", "checkedOutById", "returnedAt", "returnedById",
  "allocatedRevenue", "allocationBasis",
  "subHireId", "subHireItemId", "subHireGroupId", "supplierOrderId",
  "createdAt",
  // Server-derived (see schema comment) — only `defaultsToZeroOnInsert`'s
  // path and the explicit-money-edit clear below may ever set this.
  "pricedUnderLock",
] as const;

const LINE_NEVER_CLEAR = new Set<string>(["id", "organizationId", ...LINE_IMMUTABLE_ON_PATCH]);

/**
 * patchNative — apply a set/clear patch to a line item + UPDATE audit, atomic.
 * RBAC(project, manage_line_items). STALE-COMMENT FIX: this used to say "the server
 * action still does the availability re-check ... + the stale-revision guard + builds
 * set/clear" — there is no server action anymore. `set`/`clear` are built client-side
 * (`buildLineItemSetClear` in use-line-item-writes.ts) and the availability re-check on
 * a quantity increase runs IN-mutation below. There is still NO stale-revision guard
 * (baseUpdatedAt) on either side — edit locks remain the only defence against a
 * lost-update race; see the hook's comment. recalc stays server-side (post-write, via
 * a separate recalcNative call).
 */
/**
 * A line with custom (off-inventory) units keeps them coherent across edits
 * (FEATUREDOCS/12): the counter and its generic unit rows describe THIS model on THIS
 * line, so the edits that would silently break either are refused up front.
 *  - changing the model / type, clearing the model, or pinning a specific (bulk) asset
 *    would move or drop the demand without anyone converting anything;
 *  - lowering the quantity below (custom + serial units) would drop a stock-backed
 *    unit instead of the custom one the user presumably meant.
 */
/** Would this edit move a line's demand to a different model, type or asset? */
function editChangesLineIdentity(
  doc: Doc<"projectLineItems">,
  clearSet: Set<string>,
  setObj: Record<string, unknown>,
): boolean {
  if (clearSet.has("modelId") || setObj.assetId || setObj.bulkAssetId) return true;
  if (setObj.modelId !== undefined && setObj.modelId !== doc.modelId) return true;
  return setObj.type !== undefined && setObj.type !== (doc.type ?? "EQUIPMENT");
}

/** Units on the line that a serial (asset or bulk asset) backs. */
async function taggedUnitCount(ctx: MutationCtx, lineId: string): Promise<number> {
  return (await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineId)).collect())
    .filter((u) => u.status !== "CANCELLED" && (u.assetId || u.bulkAssetId))
    .reduce((n, u) => n + (u.quantity ?? 1), 0);
}

async function assertCustomUnitsStayCoherent(
  ctx: MutationCtx,
  doc: Doc<"projectLineItems">,
  edit: { newQty: number; clearSet: Set<string>; setObj: Record<string, unknown> },
): Promise<void> {
  const custom = doc.offInventoryQuantity ?? 0;
  if (custom < 1) return;
  if (editChangesLineIdentity(doc, edit.clearSet, edit.setObj)) {
    throw new ConvexError(`${custom} unit(s) of this line are custom — convert them back to inventory before changing its model, type or asset.`);
  }
  const tagged = await taggedUnitCount(ctx, doc.id);
  if (edit.newQty < custom + tagged) {
    throw new ConvexError(
      `${custom} unit(s) of this line are custom and ${tagged} have serials — convert custom units back to inventory (or remove assigned units) before lowering the quantity below ${custom + tagged}.`,
    );
  }
}

export const patchNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    set: v.any(),
    clear: v.array(v.string()),
    entityName: v.string(),
    allowOverbook: v.boolean(),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // Gate for the folded collab/webhook side-effects. OPTIONAL + only honored when
    // `=== true`, so the pre-fold app image (never passes it) does NOT double-emit —
    // its own server tail still emits during the deploy window; the new app/browser
    // passes emitSideEffects:true once its tail is conditionalized off. Expand-contract.
    emitSideEffects: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, set, clear, entityName, allowOverbook, actor: suppliedActor, auditId, emitSideEffects, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    // §6 privileged arg: softening the availability check needs its own scope.
    await assertOverbookAllowed(ctx, allowOverbook);
    await assertEmitSideEffectsAgentTrue(ctx, emitSideEffects);
    const actor = await resolveActor(ctx, suppliedActor);

    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
    if (doc.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");

    // Strip organizationId/id + the structural/fulfillment/allocation/lifecycle fields a
    // client must never patch (see LINE_IMMUTABLE_ON_PATCH), then bound-check the money
    // fields it CAN set — a browser-direct caller bypasses the server-side Zod.
    const setObj = sanitizeClientSet(set, LINE_IMMUTABLE_ON_PATCH);
    // A text line has no model, quantity or price, and its ONE writer is lineItemTextWrites (exact Undo); nor may
    // a patch turn a line into one (convex/lib/textLine.ts).
    if (isTextLine(doc) || isTextLine(setObj as { type?: string })) {
      throw new ConvexError({ code: "TEXT_LINE", message: "Edit a text line from its own row: it has no quantity or price." });
    }
    // A line that took stock from the new-stock pool cannot change `type`: the units it holds would
    // leave the pool's accounting (SALE -> EQUIPMENT strands them), and nothing reconciles them.
    if (((setObj.type !== undefined && setObj.type !== doc.type) || clear.includes("type")) && takesFromPool(doc)) {
      throw new ConvexError({ code: "SALE_TYPE_LOCKED", message: "A sale line that took stock from the pool can't change its type: remove it (the stock goes back) and add the line you want." });
    }

    // Org-validate every referenced FK the client can patch (by_cuid is global — the
    // row could be another org's). Same block as addNative/addLineItemSmartNative —
    // patchNative was missing this entirely, letting a browser-direct caller point a
    // line at another org's model/asset/bulkAsset/category/group/supplier.
    if (setObj.modelId) await assertRefInOrg(ctx, "models", setObj.modelId as string, orgId);
    // Only a CHANGE of model is a new pick: an existing line on a since-archived model stays editable.
    if (setObj.modelId && setObj.modelId !== doc.modelId) await assertModelNotArchived(ctx, orgId, setObj.modelId as string);
    if (setObj.assetId) await assertRefInOrg(ctx, "assets", setObj.assetId as string, orgId);
    if (setObj.bulkAssetId) await assertRefInOrg(ctx, "bulkAssets", setObj.bulkAssetId as string, orgId);
    if (setObj.groupId) await assertRefInOrg(ctx, "projectGroups", setObj.groupId as string, orgId);
    if (setObj.categoryId) await assertRefInOrg(ctx, "projectCategories", setObj.categoryId as string, orgId);
    if (setObj.supplierId) await assertRefInOrg(ctx, "suppliers", setObj.supplierId as string, orgId);

    // #1230: a money-field edit is gated by `pricingLocked` on the LIVE version
    // only; a purely structural edit (description/notes/quantity/...) is never
    // gated at all.
    const project = await requireLineProjectInOrg(ctx, doc.projectId, orgId);
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const patchWindow = getProjectWindow(project);
    const touchesMoney = LOCKED_LINE_ITEM_FIELDS.some((f) => f in setObj || clear.includes(f));
    if (touchesMoney) assertPricingUnlocked(project, doc.versionId);
    // An Internal line is never offered to the client, so it can't be Optional.
    if (setObj.isOptional === true) await assertMayBeOptional(ctx, doc);
    // A move to another category / group can flip the line's Internal verdict: refuse what the lock or an Internal
    // section forbids BEFORE the write (convex/lib/internalLineRead.ts `guardPlacement`).
    let placement: PlacementResult | undefined;
    if (["categoryId", "groupId"].some((f) => f in setObj || clear.includes(f))) {
      const dest = (f: "categoryId" | "groupId"): string | null =>
        clear.includes(f) ? null : f in setObj ? ((setObj[f] as string | undefined) ?? null) : (doc[f] ?? null);
      const categoryId = dest("categoryId");
      const groupId = dest("groupId");
      if (categoryId !== (doc.categoryId ?? null) || groupId !== (doc.groupId ?? null)) {
        placement = await guardPlacement(ctx, { orgId, projectId: doc.projectId, versionId: doc.versionId, edit: { lines: [{ line: doc, categoryId, groupId }] } });
      }
    }

    assertLineMoneyFields(setObj as {
      quantity?: number; unitPrice?: number; discount?: number; discountMode?: unknown; duration?: number; lineTotal?: number; taxRate?: number;
    });
    // #1012: `discountMode` describes `discount`, so it never outlives it — a patch
    // that clears the amount clears the mode too, whatever the client sent.
    if (clear.includes("discount") && !clear.includes("discountMode")) clear.push("discountMode");
    // Client-document disclosure flags are strict booleans whose `false` is
    // stored as an ABSENT field, so each has exactly ONE representation of
    // "off". A browser-direct caller bypasses the client Zod and `set` is
    // `v.any()`, so normalise here rather than relying on the table schema to
    // reject a truthy non-boolean — these decide what a CLIENT sees, so they
    // fail closed.
    //   revealPriceInRollup — print this row's own price inside a rolled-up
    //     category (src/lib/category-pricing-display.ts).
    //   showInGroupOnDocs   — list this group member under the group's
    //     collapsed row (src/lib/group-child-disclosure.ts).
    //   excludeFromRoi      — #1249, this line earned nothing: it takes no share
    //     of its group/kit pool and never counts toward model ROI
    //     (convex/lib/allocation.ts). Internal attribution only — it moves no
    //     money and changes nothing the client sees, which is why it is NOT in
    //     LOCKED_LINE_ITEM_FIELDS and stays editable on a priced-locked project.
    for (const flag of ["revealPriceInRollup", "showInGroupOnDocs", "excludeFromRoi"] as const) {
      if (!(flag in setObj)) continue;
      if (setObj[flag] !== true) {
        delete setObj[flag];
        if (!clear.includes(flag)) clear.push(flag);
      }
    }
    assertLineItemFields(setObj as { description?: string; subhireOrderNumber?: string; xeroAccountCode?: string; xeroTaxType?: string }); // R-8.6.2

    // lineTotal is a DERIVED value — assertLineMoneyFields only bounds it, it never
    // verifies it matches unitPrice×quantity×duration−discount. The legit client
    // (buildLineItemSetClear) already computes it this exact way on every call, so this
    // is a no-op for real traffic; it closes the gap where a browser-direct caller sends
    // `set: {lineTotal: 999999}` with no matching price inputs. Effective values merge
    // this patch's set/clear over the doc's current values (same pattern the quantity-
    // increase availability check above uses).
    // An ITEMIZED kit's own line carries its members' total (kitItemized.ts), not a price x quantity: leave it to
    // syncItemizedKitForLine below (which also holds the pricing lock), never blank it here.
    if (!leaveCarriedTotalAlone(doc, setObj as Record<string, unknown>, clear)) {
      const clearSetForMoney = new Set(clear.filter((k) => !LINE_NEVER_CLEAR.has(k)));
      const effUnitPrice = clearSetForMoney.has("unitPrice")
        ? undefined
        : ((setObj.unitPrice as number | undefined) ?? (doc.unitPrice != null ? Number(doc.unitPrice) : undefined));
      const effQuantity = clearSetForMoney.has("quantity")
        ? (doc.quantity ?? 0)
        : ((setObj.quantity as number | undefined) ?? (doc.quantity ?? 0));
      const effDuration = clearSetForMoney.has("duration")
        ? 1
        : ((setObj.duration as number | undefined) ?? doc.duration ?? 1);
      const effDiscount = clearSetForMoney.has("discount")
        ? undefined
        : ((setObj.discount as number | undefined) ?? (doc.discount != null ? Number(doc.discount) : undefined));
      const recomputed = calcLineTotalNative(effUnitPrice, effQuantity, effDuration, effDiscount);
      // Reconcile BOTH directions against a client-supplied `clear` — if the client
      // separately sent `clear: ["lineTotal"]` (e.g. a stale/inconsistent payload)
      // alongside inputs that DO price the line, leaving "lineTotal" in `clear` would
      // let the merge-and-delete pass below wipe out the value just set here, silently
      // zeroing a priced line's contribution to recalcProjectTotals.
      const clearIdx = clear.indexOf("lineTotal");
      if (recomputed == null) {
        delete setObj.lineTotal;
        if (clearIdx === -1) clear.push("lineTotal");
      } else {
        setObj.lineTotal = recomputed;
        if (clearIdx !== -1) clear.splice(clearIdx, 1);
      }
    }

    // Availability re-check on a quantity INCREASE (parity with updateLineItem's
    // server-side re-check). Only EQUIPMENT, model-backed, non-sub-hire lines that grow
    // are re-validated. The EFFECTIVE post-patch view must respect `clear` (a caller can
    // clear modelId to convert to a custom line — the server then skips enforcement).
    const currentQty = doc.quantity ?? 0;
    const clearSet = new Set(clear.filter((k) => !LINE_NEVER_CLEAR.has(k)));
    const effField = (key: string): unknown =>
      clearSet.has(key) ? undefined : ((setObj as Record<string, unknown>)[key] ?? (doc as Record<string, unknown>)[key]);
    const effType = effField("type");
    const effModelId = effField("modelId") as string | undefined;
    const newQty = clearSet.has("quantity") ? currentQty : ((setObj.quantity as number | undefined) ?? currentQty);
    await assertCustomUnitsStayCoherent(ctx, doc, { newQty, clearSet, setObj: setObj as Record<string, unknown> });

    // Asset REASSIGNMENT (`assetId` actually changing to a different value) — the same
    // hard guards the dedicated `swapLineItemAsset` mutation runs (model match, kit
    // membership, RETIRED/LOST/SOLD status, dated double-booking). UNCONDITIONAL, no
    // `allowOverbook` escape hatch — these aren't soft stock-count warnings, they're
    // invariants on which physical asset a line may reference. Previously patchNative
    // let a client repoint `assetId` at any asset in the org (or, pre-task-1, any org)
    // with zero validation, silently double-booking or reviving a retired asset.
    const effAssetId = effField("assetId") as string | undefined;
    if (effAssetId && effAssetId !== doc.assetId) {
      const newAsset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", effAssetId)).unique();
      if (!newAsset || newAsset.organizationId !== orgId) throw new ConvexError("Target asset not found");
      if (effModelId && newAsset.modelId !== effModelId) {
        throw new ConvexError("Target asset is a different model");
      }
      if (newAsset.kitId) {
        const kit = await getKitByCuid(ctx, newAsset.kitId);
        throw assetInKitError(kit && kit.organizationId === orgId ? kit.assetTag : newAsset.kitId);
      }
      if (newAsset.status === "RETIRED" || newAsset.status === "LOST" || newAsset.status === "SOLD") {
        throw new ConvexError(`Asset ${newAsset.assetTag} is ${(newAsset.status as string).toLowerCase()}`);
      }
      if (patchWindow.start != null && patchWindow.end != null) {
        const conflict = await findAssetConflict(ctx, {
          assetId: effAssetId,
          orgId,
          excludeProjectId: doc.projectId,
          rentalStart: patchWindow.start,
          rentalEnd: patchWindow.end,
        });
        if (conflict) {
          throw new ConvexError({
            code: "ASSET_DOUBLE_BOOKED",
            message: `This asset is booked on ${conflict.projectNumber} — ${conflict.name} during those dates.`,
          });
        }
      }
    }

    // Gate is `newQty > currentQty` (NOT `!sameModel || ...`) to stay BYTE-parity with
    // updateLineItem (src/server/line-items.ts:565-573), which ALSO skips enforcement when
    // the new qty isn't an increase — even on a model change. Over-enforcing here would
    // throw where the service-token server path does not, breaking the legit path. (A model
    // change with a lower qty escaping the check is a pre-existing server gap, out of scope
    // for a parity port.)
    if (
      effType === "EQUIPMENT" &&
      effModelId &&
      doc.subHireId == null && // subHireId is immutable-on-patch, so read from the doc
      !allowOverbook &&
      newQty > currentQty
    ) {
      const bundle = await loadModelAvailabilityBundle(ctx, effModelId, orgId);
      if (bundle.model) {
        const { available, booked, unavailable, totalStock } = computeModelAvailability(bundle, {
          rentalStart: patchWindow.start,
          rentalEnd: patchWindow.end,
          excludeProjectId: doc.projectId,
        });
        // If the model is UNCHANGED, this line's currentQty is already in `booked`, so
        // compare the DELTA (== updateLineItem's exclude-this-line semantics). If the model
        // CHANGED, the line is NOT in the new model's `booked`, so compare the full newQty.
        const sameModel = doc.modelId != null && effModelId === doc.modelId;
        const requested = sameModel ? newQty - currentQty : newQty;
        if (requested > available) {
          const detail = unavailable > 0
            ? `${booked} booked, ${unavailable} unavailable, ${totalStock} total`
            : `${booked} already booked out of ${totalStock} total`;
          throw new ConvexError({
            code: "INSUFFICIENT_STOCK",
            message: `Only ${available} of ${requested} requested are free during those dates.`,
            hint: `Stock: ${detail}. Reduce the quantity, change the dates, or add a sub-hire to cover the gap.`,
          });
        }
      }
    }

    // WS11 (#950) — new-stock sale-stock delta (see helper doc). Independent of
    // the EQUIPMENT-only availability gate above — sale stock is never
    // date/booking-checked.
    await applySaleStockOnPatch(ctx, {
      doc, orgId, id, actor, now,
      newModelId: (effModelId as string | undefined) ?? null,
      currentQty, newQty,
    });

    // A deliberate `unitPrice` edit reaching here means pricing isn't locked (or
    // this is a non-live version) — clear any stale "priced under lock" flag so
    // the Unpriced badge stops pointing at a cause that's no longer true.
    // Scoped to `unitPrice` itself (not the whole `touchesMoney` set) so a
    // duration-only change on an otherwise-still-$0 line doesn't silently clear it.
    if ("unitPrice" in setObj || clear.includes("unitPrice")) setObj.pricedUnderLock = false;

    if (clear.length === 0) {
      await ctx.db.patch(doc._id, setObj);
    } else {
      const { _id, _creationTime, ...rest } = doc;
      const merged: Record<string, unknown> = { ...rest, ...setObj };
      for (const k of clear) {
        if (LINE_NEVER_CLEAR.has(k)) continue;
        delete merged[k];
      }
      await ctx.db.replace(doc._id, merged as typeof rest);
    }
    if (placement) await settlePlacement(ctx, placement, now);
    // Accessory children ride the parent's quantity (e.g. 6 headsets → 4 headsets).
    if (newQty !== currentQty) await rescaleAccessoriesOnQuantityChange(ctx, doc._id, currentQty);
    // A patch of an ITEMIZED kit's line or of one of its members keeps the carried total in step.
    if (doc.kitId || doc.isKitChild) await syncItemizedKitForLine(ctx, id, orgId, now);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: id,
      entityName,
      userId: actor.userId,
      userName: actor.userName,
      summary: "Updated line item on project",
      projectId: doc.projectId,
      createdAt: now,
    });

    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);
    await recalcProjectTotals(ctx, doc.projectId, orgId, orgDefaultTaxRate, now);

    // Collab feed — folded from updateLineItem's server tail (writeCollabActivityEvent
    // "line_item_updated"), now transactional. Summary + metadata read the POST-patch
    // line (parity with the server, which built these from readBackLine(id) after the
    // write). metadata drops an undefined quantity to match the Convex client stripping
    // it over the wire on the server path.
    if (emitSideEffects === true) {
      const updated = await ctx.db.get(doc._id);
      await ctx.db.insert("activityEvents", {
        orgId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: doc.projectId,
        targetType: "lineItem",
        targetId: id,
        action: "line_item_updated",
        summary: `updated ${updated?.description || "a line item"}`,
        metadata: dropUndefined({
          quantity: updated?.quantity,
          lineTotal: updated?.lineTotal != null ? String(updated.lineTotal) : null,
        }),
        createdAt: now,
      });
    }

    return { projectId: doc.projectId };
  },
});

/**
 * patchManyNative — browser-direct bulk line-item EDIT (shared fields). RBAC(project,
 * manage_line_items). Byte-parity port of the deleted `updateLineItemsBatch` server
 * action (+ its Convex `patchMany`): loops the ids, org-scopes + child-guards each row
 * (kit/accessory/sub-hire children are SKIPPED), builds the set/clear IN-mutation from the
 * shared `patch`, then writes ONE aggregate UPDATE audit + recalcs each affected project once.
 *
 * MONEY — the discount %/lineTotal recompute reads the DOC's OWN unitPrice/quantity/duration
 * (never a client-supplied base), so a browser caller can't inflate a line total by lying
 * about the base. Only `patch.discount.{mode,value}` (the intended input) is client-supplied,
 * and `assertLineMoneyFields` bound-checks the resulting discount/lineTotal before it lands.
 */
export const patchManyNative = mutation({
  returns: v.object({ updated: v.number(), skipped: v.number() }),
  args: {
    ids: v.array(v.string()),
    orgId: v.string(),
    patch: v.object({
      pricingType: v.optional(v.string()),
      discount: v.optional(v.union(v.object({ mode: v.string(), value: v.number() }), v.null())),
      notes: v.optional(v.union(v.string(), v.null())),
      isOptional: v.optional(v.boolean()),
      // T3 (#1091) — per-line tax rate override, bulk-settable like discount.
      // `null` clears back to inheriting the project/org rate.
      taxRate: v.optional(v.union(v.number(), v.null())),
    }),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { ids, orgId, patch, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await assertBulkSizeOk(ctx, ids.length);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    let updated = 0;
    let skipped = 0;
    // Affected projectIds in first-seen order (recalc each once; audit uses [0]).
    const affected: string[] = [];
    const affectedSet = new Set<string>();
    const projectCache = new Map<string, Doc<"projects">>();
    // `discount`/`taxRate` are the money fields patchMany touches — pricingType/
    // notes/isOptional are structural, never gated (#1230).
    const touchesMoney = patch.discount !== undefined || patch.taxRate !== undefined;

    for (const id of ids) {
      const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      // Missing / cross-org (by_cuid is GLOBAL) / a child item / a text line (no price or terms) → skipped, never edited.
      if (!doc || doc.organizationId !== orgId || doc.isKitChild || isTextLine(doc)) {
        skipped++;
        continue;
      }
      if (patch.isOptional === true) await assertMayBeOptional(ctx, doc);
      if (touchesMoney) {
        let project = projectCache.get(doc.projectId);
        if (!project) {
          project = await requireLineProjectInOrg(ctx, doc.projectId, orgId);
          projectCache.set(doc.projectId, project);
        }
        // #1230: pricing-lock only applies to the row's own LIVE version.
        assertPricingUnlocked(project, doc.versionId);
      }

      // Build set/clear IN-mutation — byte-parity with updateLineItemsBatch, reading the
      // doc's OWN money fields (never the client's) for the % discount + lineTotal recompute.
      const set: Record<string, unknown> = { updatedAt: now };
      const clear: string[] = [];

      if (patch.pricingType !== undefined) set.pricingType = patch.pricingType;
      if (patch.isOptional !== undefined) set.isOptional = patch.isOptional;
      if (patch.notes !== undefined) {
        if (patch.notes == null || patch.notes === "") clear.push("notes");
        else set.notes = patch.notes;
      }

      if (patch.discount !== undefined) {
        // #1012: `mode` used to be consumed here and thrown away — it now lands
        // in `discountMode` alongside the resolved amount so documents can print
        // the discount the way it was entered. `mode` arrives as a bare
        // `v.string()` (pre-#1012 arg shape), so validate it explicitly.
        assertDiscountMode(patch.discount?.mode);
        let discountApplied: number | undefined;
        if (patch.discount == null || patch.discount.value <= 0) {
          clear.push("discount");
          clear.push("discountMode");
          discountApplied = undefined;
        } else if (patch.discount.mode === "%") {
          const base = (doc.unitPrice ?? 0) * (doc.quantity ?? 0) * (doc.duration ?? 1);
          discountApplied = roundCurrency((base * patch.discount.value) / 100);
          set.discount = discountApplied;
          set.discountMode = "%";
        } else {
          discountApplied = patch.discount.value;
          set.discount = discountApplied;
          set.discountMode = "$";
        }
        // Discount feeds the stored line total — recompute from the item's own
        // price/quantity/duration (unchanged) + the new discount.
        const lineTotal = computeLineTotal(
          doc.unitPrice ?? undefined,
          doc.quantity ?? 0,
          doc.duration ?? 1,
          discountApplied,
        );
        if (lineTotal == null) clear.push("lineTotal");
        else set.lineTotal = lineTotal;
      }

      if (patch.taxRate !== undefined) {
        if (patch.taxRate == null) clear.push("taxRate");
        else set.taxRate = patch.taxRate;
      }

      // Belt-and-braces bound-check on the money fields this bulk edit can touch (a
      // browser-direct caller bypasses the server-side Zod).
      assertLineMoneyFields(set as {
        quantity?: number; unitPrice?: number; discount?: number; discountMode?: unknown; duration?: number; lineTotal?: number; taxRate?: number;
      });

      if (clear.length === 0) {
        await ctx.db.patch(doc._id, set);
      } else {
        const { _id, _creationTime, ...rest } = doc;
        const merged: Record<string, unknown> = { ...rest, ...set };
        for (const k of clear) {
          if (LINE_NEVER_CLEAR.has(k)) continue;
          delete merged[k];
        }
        await ctx.db.replace(doc._id, merged as typeof rest);
      }
      // A bulk discount recompute reads the row's own price, which an ITEMIZED kit's line does not have.
      if (doc.kitId) await syncItemizedKitForLine(ctx, id, orgId, now);

      if (!affectedSet.has(doc.projectId)) {
        affectedSet.add(doc.projectId);
        affected.push(doc.projectId);
      }
      updated++;
    }

    if (updated > 0) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId: orgId,
        action: "UPDATE",
        entityType: "lineItem",
        entityId: ids[0],
        entityName: `${updated} line item${updated === 1 ? "" : "s"}`,
        userId: actor.userId,
        userName: actor.userName,
        summary: `Bulk edited ${updated} line item${updated === 1 ? "" : "s"}`,
        projectId: affected[0],
        createdAt: now,
      });
      const rate = await resolveOrgDefaultTaxRate(ctx, orgId);
      for (const pid of affected) await recalcProjectTotals(ctx, pid, orgId, rate, now);
    }

    return { updated, skipped };
  },
});

/** Next sort order for a project's lines in ONE version (replica of
 *  projectLineItems.ts's own nextLineSort). #1221 follow-up: takes an
 *  explicit `versionId` (defaulting to live, resolved by the caller via
 *  `resolveWriteVersionId`) instead of always resolving live itself — a new
 *  line landing on a non-live version must be sorted among THAT version's
 *  own siblings, not live's. */
export async function nextLineSort(ctx: MutationCtx, projectId: string, organizationId: string, versionId: string): Promise<number> {
  // desc-first on by_versionId_sortOrder (1 doc) instead of collecting all the
  // version's lines to reduce the max (O(N) per add, O(N^2) across a bulk add).
  const top = await ctx.db
    .query("projectLineItems")
    .withIndex("by_versionId_sortOrder", (q) => q.eq("versionId", versionId))
    .order("desc")
    .first();
  return ((top && top.organizationId === organizationId ? top.sortOrder : undefined) ?? -1) + 1;
}

// ─── addLineItemSmartNative helpers (money-math ports) ────────────────────────

/** roundCurrency port (src/lib/formatters.ts:27) — bankers-free half-up on cents. */
const roundCurrencyNative = (n: number): number => Math.round(n * 100) / 100;

/**
 * Byte-parity port of src/server/line-items.ts:1595 `calculateLineTotal`:
 * unitPrice==null → null; gross=round(unitPrice·qty·duration); result=max(0, round(gross−disc)).
 */
function calcLineTotalNative(
  unitPrice: number | undefined,
  quantity: number,
  duration: number,
  discount: number | undefined,
): number | null {
  if (unitPrice == null) return null;
  const gross = roundCurrencyNative(unitPrice * quantity * duration);
  const disc = discount ?? 0;
  return Math.max(0, roundCurrencyNative(gross - disc));
}

/**
 * Recompute + persist a project group's suggested price (mirrors the server
 * calculateSuggestedPrice + projectGroupsWrites.recomputeGroupSuggestedById). No-op if
 * the group is gone / cross-org. Uses the shared computeGroupSuggestedPrice port.
 */
async function recomputeGroupSuggestedNative(
  ctx: MutationCtx,
  groupId: string,
  orgId: string,
  now: number,
): Promise<void> {
  const group = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", groupId)).first();
  if (!group || group.organizationId !== orgId) return;
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", group.projectId)).first();
  const suggested = await computeGroupSuggestedPrice(ctx, {
    projectId: group.projectId,
    groupId,
    orgId,
    rentalStartDate: project?.rentalStartDate ?? undefined,
    rentalEndDate: project?.rentalEndDate ?? undefined,
  });
  await ctx.db.patch(group._id, { suggestedPrice: suggested, updatedAt: now });
}

/** The line's model when it is this org's AND carries a rate (with neither rate there is nothing to derive a price from), else `null`. */
async function ratedModelOf(ctx: MutationCtx | QueryCtx, li: { modelId?: string; organizationId: string }): Promise<Doc<"models"> | null> {
  if (!li.modelId) return null;
  const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", li.modelId!)).first();
  if (!model || model.organizationId !== li.organizationId) return null;
  return model.dailyRate == null && model.weeklyRate == null ? null : model;
}

/**
 * One auto-priced line's fresh-vs-stored comparison (#943 stale-price flow).
 * A line is ELIGIBLE when it's model-backed, carries a stored priceBreakdown
 * (i.e. it WAS auto-priced at some point), and hasn't been manually
 * `priceOverridden` — an overridden line's price is a deliberate human choice
 * and must never be silently recomputed out from under it.
 */
async function computeAutoPricedLineUpdate(
  ctx: MutationCtx | QueryCtx,
  li: { modelId?: string; organizationId: string; priceBreakdown?: string; priceOverridden?: boolean; unitPrice?: number; quantity?: number; discount?: number },
  chargeableDays: number,
): Promise<{ stale: boolean; unitPrice: number; breakdown: PriceBreakdown; stored: PriceBreakdown } | null> {
  if (!li.priceBreakdown || li.priceOverridden === true) return null;
  const stored = parsePriceBreakdown(li.priceBreakdown);
  // A price typed by hand since it was auto-priced is a human choice, like `priceOverridden`.
  if (stored && !priceStillDerived(li.unitPrice, stored)) return null;
  const model = stored ? await ratedModelOf(ctx, li) : null;
  if (!stored || !model) return null;
  const { perUnitCharge, breakdown } = computeBlendedCharge({
    chargeableDays,
    dailyRate: model.dailyRate ?? null,
    weeklyRate: model.weeklyRate ?? null,
  });
  return { stale: isBreakdownStale(stored, breakdown), unitPrice: perUnitCharge, breakdown, stored };
}

/**
 * "Are any of this project's auto-priced lines stale?" — the read side of the
 * #943 stale-price flow. Drives the amber "Rates derived from old dates —
 * recalculate" banner: a rental-date edit doesn't silently reprice anything
 * (POLICY.md — nothing silent), it just makes THIS query start returning a
 * non-zero count until the user explicitly recalculates.
 */
const hireLength = v.object({ weeks: v.number(), days: v.number() });

export const projectPricingStaleness = query({
  returns: v.object({
    staleLineCount: v.number(),
    /** What the job is billed as now, and (only when every stale line agrees) what they were priced for. */
    jobLength: v.optional(hireLength),
    pricedLength: v.optional(hireLength),
  }),
  args: { projectId: v.string(), orgId: v.string() },
  handler: async (ctx, { projectId, orgId }) => {
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) return { staleLineCount: 0 };
    const chargeableDays = inclusiveCalendarDays(project.rentalStartDate, project.rentalEndDate);
    // LIVE-ONLY (#1228).
    const lines = (await liveRows(ctx, project, "projectLineItems")).filter((li) => li.organizationId === orgId);
    let staleLineCount = 0;
    const priced = new Set<string>();
    let jobLength: { weeks: number; days: number } | undefined;
    for (const li of lines) {
      const update = await computeAutoPricedLineUpdate(ctx, li, chargeableDays);
      if (!update?.stale) continue;
      staleLineCount++;
      priced.add(`${update.stored.weeks}:${update.stored.days}`);
      jobLength = { weeks: update.breakdown.weeks, days: update.breakdown.days };
    }
    const [weeks, days] = priced.size === 1 ? [...priced][0].split(":").map(Number) : [];
    return { staleLineCount, jobLength, pricedLength: priced.size === 1 ? { weeks, days } : undefined };
  },
});

/**
 * The write side of the #943 stale-price flow — "Recalculate" button. Recomputes
 * every eligible auto-priced line's unitPrice/priceBreakdown from the project's
 * CURRENT rental dates (respecting `priceOverridden` — an overridden line is
 * never touched), then recomputes every group's suggestedPrice and the
 * project's totals. Always safe to call even when nothing is stale (idempotent).
 */
export const recalcAutoPricedLinesNative = mutation({
  returns: v.object({ linesUpdated: v.number(), groupsUpdated: v.number() }),
  args: {
    projectId: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { projectId, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) throw new ConvexError("Project not found");
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);

    const chargeableDays = inclusiveCalendarDays(project.rentalStartDate, project.rentalEndDate);
    // LIVE-ONLY (#1228).
    const lines = (await liveRows(ctx, project, "projectLineItems")).filter((li) => li.organizationId === orgId);

    let linesUpdated = 0;
    const touchedGroupIds = new Set<string>();
    const touchedKitMembers: string[] = [];
    for (const li of lines) {
      const update = await computeAutoPricedLineUpdate(ctx, li, chargeableDays);
      if (!update) continue;
      const newLineTotal = calcLineTotalNative(update.unitPrice, li.quantity ?? 0, 1, li.discount);
      await ctx.db.patch(li._id, {
        unitPrice: update.unitPrice,
        duration: 1,
        priceBreakdown: serializePriceBreakdown(update.breakdown),
        lineTotal: newLineTotal ?? undefined,
        updatedAt: now,
      });
      linesUpdated++;
      if (li.groupId) touchedGroupIds.add(li.groupId);
      if (li.isKitChild) touchedKitMembers.push(li.id);
    }
    // A re-priced ITEMIZED kit member moves its kit's carried total (the sync is a no-op on a locked live version).
    for (const memberId of touchedKitMembers) await syncItemizedKitForLine(ctx, memberId, orgId, now);

    for (const groupId of touchedGroupIds) {
      await recomputeGroupSuggestedNative(ctx, groupId, orgId, now);
    }

    await recalcProjectTotals(ctx, projectId, orgId, orgDefaultTaxRate, now);

    if (linesUpdated > 0) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId: orgId,
        action: "UPDATE",
        entityType: "project",
        entityId: projectId,
        entityName: project.projectNumber,
        userId: actor.userId,
        userName: actor.userName,
        summary: `Recalculated pricing for ${linesUpdated} line item${linesUpdated === 1 ? "" : "s"} after a rental-date change`,
        projectId,
        createdAt: now,
      });
    }

    return { linesUpdated, groupsUpdated: touchedGroupIds.size };
  },
});

/** Drop keys whose value is undefined (parity with the Convex client stripping undefined
 *  args over the wire — the server merge/insert relied on that to mean "leave unset"). */
function dropUndefined<T extends Record<string, unknown>>(obj: T): T {
  for (const k of Object.keys(obj)) if (obj[k] === undefined) delete obj[k];
  return obj;
}

/**
 * Emit the `line_item_added` collab event + `line_item.added` webhook for a resulting
 * line (parity with addLineItem's server tail — writeCollabActivityEvent + emitWebhookEvent).
 * Both the merge and insert returns of addLineItemSmartNative call this with the resulting
 * line's POST-write values. The collab insert is transactional; the webhook enqueue is
 * best-effort (swallowed — a webhook failure must never roll back the add, mirroring emit).
 */
async function emitLineItemAdded(
  ctx: MutationCtx,
  args: {
    orgId: string;
    actor: { userId: string; userName: string };
    projectId: string;
    line: { id: string; modelId?: string | null; quantity?: number | null; type?: string | null; description?: string | null };
    now: number;
  },
): Promise<void> {
  const { orgId, actor, projectId, line, now } = args;
  await ctx.db.insert("activityEvents", {
    orgId,
    actorUserId: actor.userId,
    actorName: actor.userName,
    actorColor: getUserColor(actor.userId),
    entityType: "project",
    entityId: projectId,
    targetType: "lineItem",
    targetId: line.id,
    action: "line_item_added",
    summary: `added ${line.description || "a line item"}`,
    createdAt: now,
  });
  try {
    await enqueueWebhookEvent(ctx, orgId, "line_item.added", {
      projectId,
      lineItemId: line.id,
      modelId: line.modelId ?? null,
      quantity: line.quantity ?? null,
      type: line.type ?? null,
      description: line.description ?? null,
    }, now);
  } catch {
    // Best-effort: a webhook read/insert failure must never roll back the add.
  }
}

/**
 * addCustomNative — insert a custom (non-inventory) line item + CREATE audit, atomic.
 * RBAC(project, manage_line_items). Custom items never consume inventory, so there's
 * NO availability check to keep server-side — this is a fully-native add. sortOrder is
 * computed in-mutation (nextLineSort replica); recalc stays server-side (post-write).
 */
/** A custom (free-text) item has no catalog accessories — only the per-line `plan.custom` ones — so
 *  expand just those, in the add transaction. No-op without any. */
async function expandCustomItemAccessories(
  ctx: MutationCtx,
  a: {
    id: string; organizationId: string; projectId: string; versionId: string | undefined;
    fields: { quantity: number; categoryId?: string; groupId?: string; duration?: number; pricingType?: string };
    accessoryPlan: { custom?: unknown[] } | undefined;
  },
): Promise<void> {
  if (!a.accessoryPlan?.custom?.length) return;
  await expandAccessoryChildLines(ctx, {
    id: a.id, assetId: null, modelId: null, quantity: a.fields.quantity, categoryId: a.fields.categoryId,
    groupId: a.fields.groupId, duration: a.fields.duration, pricingType: a.fields.pricingType,
    organizationId: a.organizationId, projectId: a.projectId, accessoryPlan: a.accessoryPlan as AccessoryPlan, versionId: a.versionId,
  });
}

type AddMoneyFields = { unitPrice?: number; discount?: number; discountMode?: unknown; taxRate?: number };

/** The money rules of a custom add: an Internal line writes no money at all; a locked LIVE version defaults the
 *  price to $0 (no amount, no entry shape, no tax override). Returns whether the lock defaulted it to zero. */
function applyAddMoneyRules(fields: AddMoneyFields, internal: boolean, project: Doc<"projects">, versionId: string): boolean {
  if (internal) clearLineMoney(fields); // Internal: no price, ever, locked or not
  const defaultToZero = !internal && defaultsToZeroOnInsert(project, versionId);
  if (defaultToZero) {
    fields.unitPrice = 0;
    fields.discount = undefined;
    fields.discountMode = undefined; // #1012: no amount, no entry shape
    fields.taxRate = undefined; // T3 (#1091) — same lock treatment as discount
  }
  return defaultToZero;
}

export const addCustomNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fields: v.object({
      description: v.optional(v.string()),
      quantity: v.number(),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      // #1012 — entry shape of `discount` (display only; the number above is
      // still the resolved flat dollar amount every money path reads).
      discountMode: v.optional(enums.DiscountMode),
      // T3 (#1091) — per-line tax rate override; see docs/designs/tax-model.md §3.
      taxRate: v.optional(v.number()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      groupName: v.optional(v.string()),
      lineTotal: v.optional(v.number()),
    }),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // Gate for the folded collab/webhook side-effects. OPTIONAL + only honored when
    // `=== true`, so the pre-fold app image (never passes it) does NOT double-emit —
    // its own server tail still emits during the deploy window; the new app/browser
    // passes emitSideEffects:true once its tail is conditionalized off. Expand-contract.
    emitSideEffects: v.optional(v.boolean()),
    // #1221 follow-up (closes Phase 5's Equipment write-side gap) — the version
    // this new line lands on, defaulting to live when absent (additive-only,
    // same "optional versionId" shape Phase 2 gave every read). Validated
    // against `project` (same org + project) by resolveWriteVersionId — a
    // caller can't smuggle a line onto a foreign project's version.
    versionId: v.optional(v.string()),
    // Free-text accessories for this custom item (only `custom` is meaningful —
    // there's no catalog entry to include/exclude from). FEATUREDOCS/48.
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    // Internal lines (FEATUREDOCS/10): the new line is gear the client never sees or pays for. Stored only as `true`;
    // an Internal line (own flag or its destination section) writes no money at all.
    internal: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, organizationId, projectId, fields, actor: suppliedActor, auditId, emitSideEffects, versionId, accessoryPlan, internal, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    await assertEmitSideEffectsAgentTrue(ctx, emitSideEffects);
    const actor = await resolveActor(ctx, suppliedActor);
    const project = await requireLineProjectInOrg(ctx, projectId, organizationId); // client projectId — must be the caller's org
    const targetVersionId = await resolveWriteVersionId(ctx, project, versionId);

    // Adding is structural — never gated. While pricing is locked, a new item
    // still defaults to $0 (server-enforced, not just a client suggestion — a
    // browser-direct caller must not be able to smuggle a real price into a
    // confirmed quote). #1221: only the LIVE version's money is ever gated —
    // an add targeting a non-live version keeps its real price regardless.
    const internalVerdict = await resolveInternalOnAdd(ctx, {
      orgId: organizationId, projectId, versionId: targetVersionId,
      line: { type: "EQUIPMENT", isCustomItem: true, isOptional: fields.isOptional }, categoryId: fields.categoryId, groupId: fields.groupId, internal,
    });
    const defaultToZero = applyAddMoneyRules(fields, internalVerdict.effective, project, targetVersionId);

    assertLineMoneyFields(fields); // reject NaN/Infinity/out-of-range before it reaches recalc
    // #1012: `discountMode` describes `discount` — it never lands without one.
    if (fields.discount == null) fields.discountMode = undefined;
    // customLineItemSchema bounds (src/lib/validations/line-item.ts): description is
    // required 1-200 chars, notes optional up to 500 — DIFFERENT from lineItemSchema's
    // bounds (assertLineItemFields), so checked inline rather than shared.
    assertStrLen(fields.description, "description", { min: 1, max: 200 });
    assertStrLen(fields.notes, "notes", { max: 500 });
    assertAccessoryPlanFields(accessoryPlan);

    // lineTotal is a DERIVED value — see addNative's comment for the full rationale.
    // The legit client already computes it this exact way (use-line-item-writes.ts
    // addCustom), so this is a no-op for real traffic and only closes the forgery gap.
    const computedLineTotal = calcLineTotalNative(fields.unitPrice, fields.quantity, fields.duration ?? 1, fields.discount);

    // Dup-guard the client-minted id (by_cuid is global + non-unique) — a reused id
    // both breaks .unique() reads AND (with the unit cascade) enables a cross-org delete.
    const dup = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (dup) throw new ConvexError("Line item already exists");

    const sortOrder = await nextLineSort(ctx, projectId, organizationId, targetVersionId);
    await ctx.db.insert("projectLineItems", {
      id,
      organizationId,
      projectId,
      versionId: targetVersionId,
      lineageId: id,
      type: "EQUIPMENT",
      isCustomItem: true,
      ...fields,
      lineTotal: computedLineTotal ?? undefined,
      pricedUnderLock: pricedUnderLockOnInsert(defaultToZero),
      accessoryPlan,
      internal: internalVerdict.own,
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    await expandCustomItemAccessories(ctx, { id, organizationId, projectId, fields, accessoryPlan, versionId: targetVersionId });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId,
      action: "CREATE",
      entityType: "lineItem",
      entityId: id,
      entityName: fields.description || "Custom item",
      userId: actor.userId,
      userName: actor.userName,
      summary: `Added custom item "${fields.description ?? ""}" to project`,
      metadata: afterLockAuditMetadata(defaultToZero),
      projectId,
      createdAt: now,
    });

    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
    await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);

    // Collab feed — folded from addCustomLineItem's server tail
    // (writeCollabActivityEvent "custom_item_added"), now transactional.
    if (emitSideEffects === true) {
      await ctx.db.insert("activityEvents", {
        orgId: organizationId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: projectId,
        targetType: "lineItem",
        targetId: id,
        action: "custom_item_added",
        summary: `added custom item "${fields.description ?? ""}"`,
        createdAt: now,
      });
    }

    return { id };
  },
});

/** The in-mutation availability / double-booking enforcement for a gear line, shared by `addNative` and the
 *  warehouse's `addInternalNative` (never a second copy): a kit asset, a dated double-booking, a retired / lost /
 *  sold asset, or a quantity beyond effective stock refuses. Callers own any `allowOverbook` short-circuit. */
export async function assertLineAvailable(
  ctx: MutationCtx,
  a: { orgId: string; projectId: string; modelId: string; assetId?: string; quantity: number; window: { start: number | null; end: number | null } },
): Promise<void> {
  if (a.assetId) await assertAssetAvailable(ctx, { ...a, assetId: a.assetId });
  else await assertModelStockAvailable(ctx, a);
}

type AvailabilityArgs = { orgId: string; projectId: string; modelId: string; quantity: number; window: { start: number | null; end: number | null } };

/** Asset branch: (a) kit membership, (b) dated double-booking, (c) permanently unavailable. */
async function assertAssetAvailable(ctx: MutationCtx, a: AvailabilityArgs & { assetId: string }): Promise<void> {
  const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.assetId)).unique();
  const own = asset && asset.organizationId === a.orgId ? asset : null;
  if (own?.kitId) await throwAssetInKit(ctx, own.kitId, a.orgId); // (a) a kit asset must be booked via the kit workflow
  await assertNoAssetDoubleBooking(ctx, a); // (b)
  if (own) assertAssetNotRetired(own); // (c)
}

/** (a) Kit membership — names the kit by tag. */
async function throwAssetInKit(ctx: MutationCtx, kitId: string, orgId: string): Promise<never> {
  const kit = await getKitByCuid(ctx, kitId);
  throw assetInKitError(kit && kit.organizationId === orgId ? kit.assetTag : kitId);
}

/** (b) Dated double-booking across overlapping projects (legacy line OR unit). */
async function assertNoAssetDoubleBooking(ctx: MutationCtx, a: AvailabilityArgs & { assetId: string }): Promise<void> {
  const { start: rentalStart, end: rentalEnd } = a.window;
  if (rentalStart == null || rentalEnd == null) return;
  const conflict = await findAssetConflict(ctx, { assetId: a.assetId, orgId: a.orgId, excludeProjectId: a.projectId, rentalStart, rentalEnd });
  if (conflict) {
    throw new ConvexError({
      code: "ASSET_DOUBLE_BOOKED",
      message: `This asset is booked on ${conflict.projectNumber} — ${conflict.name} during those dates.`,
    });
  }
}

const UNBOOKABLE_ASSET_STATUSES: ReadonlySet<string> = new Set(["RETIRED", "LOST", "SOLD"]);

/** (c) Permanently unavailable (retired / lost / sold). */
function assertAssetNotRetired(asset: Doc<"assets">): void {
  const status = asset.status ?? "";
  if (!UNBOOKABLE_ASSET_STATUSES.has(status)) return;
  throw new ConvexError({
    code: "ASSET_UNAVAILABLE",
    message: `This asset is marked ${status.replace("_", " ").toLowerCase()}.`,
    hint: status === "LOST"
      ? "Find the asset and mark it Available, or pick a different one."
      : "Retired assets cannot be booked. Pick a different asset.",
  });
}

/** Model-level branch — enforce quantity against effective stock. */
async function assertModelStockAvailable(ctx: MutationCtx, a: AvailabilityArgs): Promise<void> {
  const bundle = await loadModelAvailabilityBundle(ctx, a.modelId, a.orgId);
  if (!bundle.model) return;
  const { available, booked, unavailable, totalStock } = computeModelAvailability(bundle, {
    rentalStart: a.window.start,
    rentalEnd: a.window.end,
    excludeProjectId: a.projectId,
  });
  if (a.quantity > available) {
    const detail = unavailable > 0
      ? `${booked} booked, ${unavailable} unavailable, ${totalStock} total`
      : `${booked} already booked out of ${totalStock} total`;
    throw new ConvexError({
      code: "INSUFFICIENT_STOCK",
      message: `Only ${available} of ${a.quantity} requested are free during those dates.`,
      hint: `Stock: ${detail}. Reduce the quantity, change the dates, or add a sub-hire to cover the gap.`,
    });
  }
}

/**
 * addNative — insert an inventory line item (+ atomic accessory expansion via the
 * shared expandAccessoryChildLines, the SAME helper createLineItem uses) + CREATE
 * audit, all in one transaction. RBAC(project, manage_line_items).
 *
 * STALE-COMMENT FIX: this used to say "the server action keeps the cross-project
 * availability/double-booking check ... and the price computation" — that server
 * action (createLineItem, src/server/line-items.ts) is gone. The availability/
 * double-booking check now runs IN-mutation below (copied verbatim into
 * addLineItemSmartNative too), and the price is whatever `fields` carries in — this
 * mutation does the atomic write (parent + accessory children + units) + audit.
 * recalc stays server-side (recalcNative, called by the caller after this returns).
 */
export const addNative = mutation({
  // `saleWarning` (WS11 #950) — a non-blocking sale-stock message (oversell,
  // sold-a-double-booked-asset, bulk floor clamp) for the caller to toast.
  // Absent for every non-SALE line and every clean SALE add.
  returns: v.object({ id: v.string(), sortOrder: v.number(), saleWarning: v.optional(v.string()) }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fields: v.object({
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      type: v.optional(enums.LineItemType),
      // WS11 (#950) — set only on `type: "SALE"` lines, never inferred.
      saleMode: v.optional(enums.SaleMode),
      modelId: v.optional(v.string()),
      assetId: v.optional(v.string()),
      bulkAssetId: v.optional(v.string()),
      description: v.optional(v.string()),
      quantity: v.number(),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      // #1012 — entry shape of `discount` (display only).
      discountMode: v.optional(enums.DiscountMode),
      // T3 (#1091) — per-line tax rate override; see docs/designs/tax-model.md §3.
      taxRate: v.optional(v.number()),
      lineTotal: v.optional(v.number()),
      groupName: v.optional(v.string()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      showSubhireOnDocs: v.optional(v.boolean()),
      supplierId: v.optional(v.string()),
      subhireOrderNumber: v.optional(v.string()),
    }),
    includeAccessories: v.boolean(),
    // Durable per-line accessory selection from the add-form picker (issue #794) —
    // stored on the parent row and consulted by every later expansion (prep,
    // checkout) via resolveLineAccessoryPlan. Absent = template behaviour.
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    allowOverbook: v.boolean(),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // #1230: accepted-but-IGNORED. This mutation is wrapped by a stable/v1
    // curated MCP tool (design §13 decision 12 — additive-only, a field may
    // never be REMOVED from a stable operation's contract), and the JUSTIFY
    // tier this argument used to soften (`assertLifecycleGuard`'s ON_SITE
    // gate) is deleted along with the rest of the 4-tier lock system. A
    // caller may still pass it; it is read, validated by nothing, and never
    // reaches an audit row. See `src/lib/api/privileged-args.ts`'s
    // `justification` policy row.
    justification: v.optional(v.string()),
    // #1221 follow-up — see addCustomNative's identical note.
    versionId: v.optional(v.string()),
    // Internal lines (FEATUREDOCS/10): the new line is gear the client never sees or pays for. Stored only as `true`;
    // an Internal line (own flag or its destination section) writes no money at all.
    internal: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, organizationId, projectId, fields, includeAccessories, accessoryPlan, allowOverbook, actor: suppliedActor, auditId, versionId, internal, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    // §6 privileged arg: softening the availability check needs its own scope.
    await assertOverbookAllowed(ctx, allowOverbook);
    const actor = await resolveActor(ctx, suppliedActor);

    // The client supplies `projectId`; requireOrgPermission only proves the caller's
    // org. Verify the target project IS that org's — else a member could insert a line
    // (stamped with their org) into ANOTHER org's project, which recalcProjectTotals
    // (collects lines by projectId, no org filter) would sweep into that org's totals.
    const addProject = await requireLineProjectInOrg(ctx, projectId, organizationId);
    const targetVersionId = await resolveWriteVersionId(ctx, addProject, versionId);
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const addProjectWindow = getProjectWindow(addProject);

    // Adding is structural — never gated. While pricing is locked, a new line
    // still defaults to $0 (server-enforced). #1221: never gated when the
    // target is a non-live version (defaultsToZeroOnInsert's own gate).
    const internalVerdict = await resolveInternalOnAdd(ctx, {
      orgId: organizationId, projectId, versionId: targetVersionId,
      line: { type: fields.type, isCustomItem: false, subHireId: null, isOptional: fields.isOptional }, categoryId: fields.categoryId, groupId: fields.groupId, internal,
    });
    if (internalVerdict.effective) clearLineMoney(fields); // Internal: no price, ever, locked or not
    const defaultToZero = !internalVerdict.effective && defaultsToZeroOnInsert(addProject, targetVersionId);
    if (defaultToZero) {
      fields.unitPrice = 0;
      fields.discount = undefined;
      fields.discountMode = undefined; // #1012: no amount, no entry shape
      fields.taxRate = undefined; // T3 (#1091) — same lock treatment as discount
    }

    assertLineMoneyFields(fields); // reject NaN/Infinity/out-of-range before it reaches recalc
    // #1012: `discountMode` describes `discount` — it never lands without one.
    if (fields.discount == null) fields.discountMode = undefined;
    assertLineItemFields(fields); // description/subhireOrderNumber length bounds (R-8.6.2)
    assertAccessoryPlanFields(accessoryPlan);
    forceSaleFlatPricing(fields); // WS11 (#950) — SALE always FLAT/duration:1

    // Org-validate every referenced FK (by_cuid is global — the row could be another
    // org's; the service-token read path resolves these with no org re-check). Same
    // block as addLineItemSmartNative, plus supplierId (validated by neither add path before).
    if (fields.modelId) await assertRefInOrg(ctx, "models", fields.modelId, organizationId);
    if (fields.modelId) await assertModelNotArchived(ctx, organizationId, fields.modelId);
    if (fields.assetId) await assertRefInOrg(ctx, "assets", fields.assetId, organizationId);
    if (fields.bulkAssetId) await assertRefInOrg(ctx, "bulkAssets", fields.bulkAssetId, organizationId);
    if (fields.groupId) await assertRefInOrg(ctx, "projectGroups", fields.groupId, organizationId);
    if (fields.categoryId) await assertRefInOrg(ctx, "projectCategories", fields.categoryId, organizationId);
    if (fields.supplierId) await assertRefInOrg(ctx, "suppliers", fields.supplierId, organizationId);

    // lineTotal is a DERIVED value (unitPrice × quantity × duration − discount) —
    // assertLineMoneyFields only bounds it, it doesn't verify it matches its inputs. A
    // browser-direct caller could otherwise send `unitPrice: 1` (passes the bound check)
    // with a wildly larger `lineTotal`, forging the line's — and the project's — totals.
    // Recompute it server-side (byte-parity with calculateLineTotal), same as
    // addLineItemSmartNative/patchMany already do; ignore whatever the client sent.
    const computedLineTotal = calcLineTotalNative(fields.unitPrice, fields.quantity, fields.duration ?? 1, fields.discount);

    // Dup-guard the client-minted id (by_cuid is global + non-unique) — a reused id
    // both breaks .unique() reads AND (with the unit cascade) enables a cross-org delete.
    const dupLine = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (dupLine) throw new ConvexError("Line item already exists");

    // Availability / double-booking enforcement, IN the mutation (parity with the
    // server-action pre-check at src/server/line-items.ts). Runs in ADDITION to the
    // service-authed server pre-check; it only throws in the same cases the server
    // does, so it's non-breaking for the legit path and self-sufficient for a future
    // browser-direct caller. Sub-hire items never consume our stock (excluded).
    if (fields.type === "EQUIPMENT" && fields.modelId && !allowOverbook) {
      await assertLineAvailable(ctx, {
        orgId: organizationId, projectId, modelId: fields.modelId, assetId: fields.assetId, quantity: fields.quantity, window: addProjectWindow,
      });
    }

    // Mirrors createLineItem exactly (sortOrder in-mutation, no TOCTOU; permanent
    // accessories expanded as child lines atomically via the shared helper).
    const sortOrder = await nextLineSort(ctx, projectId, organizationId, targetVersionId);
    await ctx.db.insert("projectLineItems", {
      id,
      organizationId,
      projectId,
      versionId: targetVersionId,
      lineageId: id,
      ...fields,
      lineTotal: computedLineTotal ?? undefined,
      pricedUnderLock: pricedUnderLockOnInsert(defaultToZero),
      accessoryPlan,
      internal: internalVerdict.own,
      status: "CONFIRMED",
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });
    if (includeAccessories && fields.type === "EQUIPMENT" && (fields.assetId || fields.modelId)) {
      await expandAccessoryChildLines(ctx, {
        id,
        assetId: fields.assetId,
        modelId: fields.modelId,
        quantity: fields.quantity,
        categoryId: fields.categoryId,
        groupId: fields.groupId,
        duration: fields.duration,
        pricingType: fields.pricingType,
        organizationId,
        projectId,
        accessoryPlan: (accessoryPlan as AccessoryPlan | undefined) ?? null,
        versionId: targetVersionId,
      });
    }

    // WS11 (#950) — sale-stock effects (new-stock decrement, or sell-from-
    // rental-stock disposal). No-op for every non-SALE line.
    const saleWarning = await applySaleStockOnAdd(ctx, {
      fields,
      orgId: organizationId,
      projectId,
      lineItemId: id,
      rentalStart: addProjectWindow.start,
      rentalEnd: addProjectWindow.end,
      actor,
      now,
    });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId,
      action: "CREATE",
      entityType: "lineItem",
      entityId: id,
      entityName: fields.description || "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Added line item to project",
      metadata: afterLockAuditMetadata(defaultToZero),
      projectId,
      createdAt: now,
    });
    await logExcludedDefaultAccessories(ctx, {
      organizationId, projectId, lineId: id, lineName: fields.description || "Line item",
      excludedReasons: accessoryPlan?.excludedReasons, userId: actor.userId, userName: actor.userName, now,
    });

    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
    await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);
    return { id, sortOrder, saleWarning };
  },
});

/**
 * updateAccessoryPlanNative — post-add "Edit accessories" (issue #794). Reopens the
 * same picker against the current plan; reconciles child lines via the shared
 * `reconcileLineAccessoryChildren` (creates newly-added, cascade-removes newly-
 * excluded, rescales a kept bulk child's quantity). Hard-blocks once any unit of
 * the PARENT line has deployed — the design's "office decides, warehouse
 * verifies": after deploy the warehouse return/swap flow owns changes, not this
 * picker. RBAC(project, manage_line_items).
 */
/** Validate a fetched line is a legal target for an accessory-plan edit — org
 *  match, parent (not a child), has a model/asset, and hasn't deployed yet
 *  (issue #794 decision 2: post-deploy edits are hard-blocked). Extracted so
 *  the mutation handler stays under the complexity ratchet (R-3.6). */
function assertLineOwnsAccessoryPlan(
  line: { organizationId: string; childKind?: string; modelId?: string; assetId?: string; kitId?: string; isCustomItem?: boolean; checkedOutQuantity?: number; status?: string } | null,
  organizationId: string,
): asserts line is NonNullable<typeof line> {
  if (!line || line.organizationId !== organizationId) throw new ConvexError("Line item not found");
  if (line.childKind) throw new ConvexError("Only a parent equipment line can have an accessory plan");
  // A custom (free-text) item has no catalog entry, but can still carry per-line custom accessories.
  if (!line.modelId && !line.assetId && !line.kitId && !line.isCustomItem) {
    throw new ConvexError("This line has no model or asset — there's nothing to attach accessories to");
  }
  if ((line.checkedOutQuantity ?? 0) > 0 || line.status === "CHECKED_OUT") {
    throw new ConvexError(
      "This line has already deployed — accessory selection is locked. Use the warehouse return/swap flow instead.",
    );
  }
}

/** Store a line's accessory plan (`null` clears it) and reconcile its accessory children to it: the ONE place a plan
 *  write lands, shared by "Edit accessories", the warehouse Skip / Pack anyway verb and that verb's Undo. Reconciled
 *  children stay in the parent's OWN version (#1221 follow-up), never re-derived from "live". */
async function patchAndReconcileAccessoryPlan(
  ctx: MutationCtx,
  line: Doc<"projectLineItems">,
  plan: AccessoryPlan | null,
  now: number,
): Promise<void> {
  await ctx.db.patch(line._id, { accessoryPlan: plan ?? undefined, updatedAt: now });
  await reconcileLineAccessoryChildren(ctx, {
    id: line.id,
    assetId: line.assetId,
    modelId: line.modelId,
    kitId: line.kitId,
    quantity: line.quantity ?? 1,
    categoryId: line.categoryId,
    groupId: line.groupId,
    duration: line.duration,
    pricingType: line.pricingType,
    organizationId: line.organizationId,
    projectId: line.projectId,
    versionId: line.versionId,
  }, plan);
}

export const updateAccessoryPlanNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    accessoryPlan: enums.AccessoryPlanArg,
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, organizationId, accessoryPlan, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    assertAccessoryPlanFields(accessoryPlan);

    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    assertLineOwnsAccessoryPlan(line, organizationId);
    if (line.kitId) await assertKitAccessoryPlanKeys(ctx, organizationId, line.kitId, accessoryPlan);

    await patchAndReconcileAccessoryPlan(ctx, line, accessoryPlan, now);
    await writeActivityLog(ctx, {
      id: auditId,
      organizationId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: line.id,
      entityName: line.description || "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Edited accessory selection",
      projectId: line.projectId,
      createdAt: now,
    });
    await logExcludedDefaultAccessories(ctx, {
      organizationId, projectId: line.projectId, lineId: line.id, lineName: line.description || "Line item",
      excludedReasons: accessoryPlan.excludedReasons, userId: actor.userId, userName: actor.userName, now,
    });

    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
    await recalcProjectTotals(ctx, line.projectId, organizationId, orgDefaultTaxRate, now);
    return { ok: true };
  },
});

/** `a` with `key` out of `plan.excluded` / `.excludedReasons` (and out of `.added` when `alsoAdded`). */
function planWithout(plan: AccessoryPlan, key: string, alsoAdded: boolean): AccessoryPlan {
  return {
    ...plan,
    excluded: plan.excluded.filter((k) => k !== key),
    added: alsoAdded ? plan.added.filter((a) => a.bulkAssetId !== key) : plan.added,
    excludedReasons: (plan.excludedReasons ?? []).filter((r) => r.bulkAssetId !== key),
  };
}

/** The plan after leaving ONE catalog accessory behind for this job (`reason` kept beside it) or packing it after all. */
export function nextAccessoryPlan(
  current: AccessoryPlan | null | undefined,
  key: string,
  exclude: boolean,
  reason: string | undefined,
  inclusion: "DEFAULT" | "OPTIONAL",
): AccessoryPlan {
  const base: AccessoryPlan = { excluded: current?.excluded ?? [], added: current?.added ?? [], excludedReasons: current?.excludedReasons, custom: current?.custom };
  return exclude ? planLeavingBehind(base, key, reason ?? "") : planPackingAfterAll(base, key, inclusion);
}

function planLeavingBehind(base: AccessoryPlan, key: string, reason: string): AccessoryPlan {
  const cleared = planWithout(base, key, true);
  return { ...cleared, excluded: [...cleared.excluded, key], excludedReasons: [...(cleared.excludedReasons ?? []), { bulkAssetId: key, reason }] };
}

/** An OPTIONAL accessory only rides when the plan opts it IN; a DEFAULT rides once it is no longer excluded. */
function planPackingAfterAll(base: AccessoryPlan, key: string, inclusion: "DEFAULT" | "OPTIONAL"): AccessoryPlan {
  const cleared = planWithout(base, key, false);
  const optedIn = cleared.added.some((a) => a.bulkAssetId === key);
  return { ...cleared, added: inclusion === "OPTIONAL" && !optedIn ? [...cleared.added, { bulkAssetId: key }] : cleared.added };
}

/** Org-checked parent line a Skip / Pack anyway may edit (the same legality rule as "Edit accessories"). */
async function loadSkipTarget(ctx: MutationCtx, id: string, organizationId: string): Promise<Doc<"projectLineItems">> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
  assertLineOwnsAccessoryPlan(line, organizationId);
  return line;
}

/** Which catalog accessory `accessoryId` is on this line: its inclusion tier, or a refusal. A model line reads its
 *  model's stock accessories; a KIT line reads the kit's own extras (a stock row by `bulkAssetId`, a free-text row by
 *  its `k:<rowId>` key). */
async function requireCatalogAccessory(ctx: MutationCtx, line: Doc<"projectLineItems">, accessoryId: string): Promise<"DEFAULT" | "OPTIONAL"> {
  const inclusion = line.kitId ? await kitExtraInclusion(ctx, line, line.kitId, accessoryId) : await modelAccessoryInclusion(ctx, line, accessoryId);
  if (!inclusion) throw new ConvexError({ code: "NOT_SKIPPABLE", message: "Only an accessory from the model's own list can be left behind for this job." });
  return inclusion;
}

async function modelAccessoryInclusion(ctx: MutationCtx, line: Doc<"projectLineItems">, accessoryId: string) {
  const row = line.modelId
    ? await readAllOrRefuse(ctx.db.query("modelBulkAccessories").withIndex("by_modelId", (q) => q.eq("modelId", line.modelId!)), MAX_MODEL_ACCESSORIES, "This model's accessories")
    : [];
  const m = row.find((r) => r.organizationId === line.organizationId && r.bulkAssetId === accessoryId);
  return m ? (m.inclusion ?? "DEFAULT") : null;
}

async function kitExtraInclusion(ctx: MutationCtx, line: Doc<"projectLineItems">, kitId: string, accessoryId: string) {
  const m = (await kitAccessoriesOf(ctx, line.organizationId, kitId)).find((r) => (r.bulkAssetId ?? kitCustomAccessoryKey(r.id)) === accessoryId);
  return m ? (m.inclusion ?? "DEFAULT") : null;
}

/**
 * setAccessoryExcludedNative — the warehouse's `Skip for this job…` / `Pack anyway` (mockup warehouse-job `accmenu`).
 * NO new storage: it writes the parent line's existing `accessoryPlan.excluded` + `excludedReasons` (the same plan
 * "Edit accessories" writes) and reconciles the children through the one `patchAndReconcileAccessoryPlan`. The
 * skipped state is DERIVED from that plan on read (`warehouseDetail.rowFacts`), never stored beside it.
 * Refuses an accessory already packed (unpack it first), one the model's list does not hold, and a parent that has
 * deployed. Its ONE exact Undo is `undoSetAccessoryExcludedNative` (a `fieldEditUndo` of the whole `accessoryPlan`).
 * RBAC(project, manage_line_items): the warehouse UI gates the item on the same permission.
 */
export const setAccessoryExcludedNative = mutation({
  returns: v.object({ ok: v.boolean(), changed: v.boolean() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    /** The accessory's bulk asset id (a catalog accessory of the line's model). */
    accessoryId: v.string(),
    exclude: v.boolean(),
    /** Required when leaving it behind (1-500 chars, the office-side rule); ignored on Pack anyway. */
    reason: v.optional(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, organizationId, accessoryId, exclude, reason, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    assertStrLen(accessoryId, "accessoryId", { min: 1, max: 64 });
    const trimmed = reason?.trim();
    if (exclude) assertStrLen(trimmed ?? "", "reason", { min: 1, max: 500 });

    const line = await loadSkipTarget(ctx, id, organizationId);
    const inclusion = await requireCatalogAccessory(ctx, line, accessoryId);
    const current = (line.accessoryPlan as AccessoryPlan | undefined) ?? null;
    if (exclude) await assertAccessoryNotPacked(ctx, line, accessoryId);
    const next = nextAccessoryPlan(current, accessoryId, exclude, trimmed, inclusion);
    const diff = diffFields({ accessoryPlan: current }, { accessoryPlan: next }, ["accessoryPlan"]);
    if (!diff) return { ok: true, changed: false };

    await patchAndReconcileAccessoryPlan(ctx, line, next, now);
    await assertAccessoryOutcome(ctx, line, accessoryId, exclude);
    await recordFieldEdit(ctx, {
      orgId: organizationId, entityType: "lineItem", entityId: line.id, entityName: line.description || "Line item",
      auditId, actor, now, diff, links: { projectId: line.projectId },
      summary: exclude ? `Left an accessory behind for this job: ${trimmed}` : "Packed a skipped accessory after all",
      // The marker `undoSetAccessoryExcludedNative` requires: an Undo can only be pointed at THIS write's audit row.
      extraDetails: { accessorySkip: true },
    });
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
    await recalcProjectTotals(ctx, line.projectId, organizationId, orgDefaultTaxRate, now);
    return { ok: true, changed: true };
  },
});

/** The key a plan names an accessory child by: a stock accessory's bulk asset, else a free-text accessory's key. */
const accessoryChildKey = (c: { bulkAssetId?: string; customAccessoryKey?: string }): string | undefined => c.bulkAssetId ?? c.customAccessoryKey;

/** A packed accessory cannot be skipped: dropping its child would delete the packing the floor already did. */
async function assertAccessoryNotPacked(ctx: MutationCtx, line: Doc<"projectLineItems">, accessoryId: string): Promise<void> {
  const child = (await accessoryChildrenOf(ctx, line.organizationId, line.id)).find((c) => accessoryChildKey(c) === accessoryId);
  if (!child) return;
  const units = await readAllOrRefuse(ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", child.id)), MAX_UNITS_PER_LINE, "This accessory's units");
  if (units.some((u) => u.prepStatus === "PACKED" || u.status === "CHECKED_OUT" || u.status === "RETURNED")) {
    throw new ConvexError({ code: "ACCESSORY_PACKED", message: "That accessory is already packed. Unpack it first, then skip it." });
  }
}

/** The reconcile must have really done it: an asset-level accessory ignores `excluded`, so a skip that left its child
 *  standing is refused (the transaction rolls back) rather than reported as done. */
async function assertAccessoryOutcome(ctx: MutationCtx, line: Doc<"projectLineItems">, accessoryId: string, excluded: boolean): Promise<void> {
  const present = (await accessoryChildrenOf(ctx, line.organizationId, line.id)).some((c) => accessoryChildKey(c) === accessoryId);
  if (present === excluded) throw new ConvexError({ code: "NOT_SKIPPABLE", message: excluded ? "That accessory is fixed to this unit and cannot be left behind." : "That accessory could not be added back." });
}

/**
 * undoSetAccessoryExcludedNative — the exact reverse of `setAccessoryExcludedNative`. Ids only: the prior
 * `accessoryPlan` is read from the forward write's own audit row, and the Undo refuses (changing nothing) unless the
 * plan still equals what that write left, the caller is its author, it is inside the server window and unused
 * (`fieldEditUndo`). The children are reconciled to the restored plan.
 */
export const undoSetAccessoryExcludedNative = mutation({
  returns: v.object({ restored: v.array(v.string()) }),
  args: { id: v.string(), organizationId: v.string(), auditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, { id, organizationId, auditId, actor: suppliedActor, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    // Only the audit row of a `setAccessoryExcludedNative` write is undoable here (by_cuid is global: org + entity too).
    const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", auditId)).first();
    const own = row && row.organizationId === organizationId && row.entityType === "lineItem" && row.entityId === id
      && (row.details as { accessorySkip?: unknown } | undefined)?.accessorySkip === true;
    if (!own) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone here." });
    return undoFieldEdit(ctx, {
      orgId: organizationId, entityType: "lineItem", entityId: id, entityName: line?.description || "Line item", auditId, actor, now,
      load: async () => (line && line.organizationId === organizationId ? line : null),
      apply: async (doc, plan) => {
        // The snapshot must hold the accessory plan and NOTHING else.
        const keys = [...Object.keys(plan.set), ...plan.clear];
        if (keys.length !== 1 || keys[0] !== "accessoryPlan") throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone here." });
        assertLineOwnsAccessoryPlan(doc, organizationId);
        const prior = (plan.set.accessoryPlan as AccessoryPlan | undefined) ?? null;
        // Restoring a plan that newly leaves an accessory behind would delete its child: the forward gate applies here too.
        const nowExcluded = new Set(((doc.accessoryPlan as AccessoryPlan | undefined)?.excluded) ?? []);
        for (const key of prior?.excluded ?? []) if (!nowExcluded.has(key)) await assertAccessoryNotPacked(ctx, doc, key);
        await patchAndReconcileAccessoryPlan(ctx, doc, prior, now);
        const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
        await recalcProjectTotals(ctx, doc.projectId, organizationId, orgDefaultTaxRate, now);
      },
    });
  },
});

/**
 * resyncProjectAccessoriesNative — re-run `reconcileLineAccessoryChildren`
 * against every eligible line's OWN already-stored `accessoryPlan` (unchanged),
 * so a model/asset accessory config edited in the catalog AFTER the line was
 * added reaches jobs that haven't shipped yet. This is an explicit, PM-initiated
 * per-project action — there is deliberately no trigger on the catalog write
 * itself (a model-accessory edit reaches many projects at once; FEATUREDOCS/48
 * documents "removing a model accessory ... does NOT retroactively delete the
 * project line item" as a considered invariant, not an oversight — an
 * already-quoted job's composition shouldn't change out from under the PM
 * without them asking for it).
 *
 * Eligible = a top-level equipment line (not itself an accessory/kit child),
 * asset- or model-based, with no deployed unit yet (`assertLineOwnsAccessoryPlan`'s
 * same gate as the post-add "Edit accessories" picker — "office decides,
 * warehouse verifies" holds here too). Accessory child lines carry no price
 * of their own (FEATUREDOCS/48: "no separate price"), so this never touches a
 * `PROJECT_MONEY_ANCHOR` and needs no `assertPricingUnlocked` check, unlike a
 * money-field edit. RBAC(project, manage_line_items).
 */
/** A top-level equipment line is eligible for an accessory resync when it isn't
 *  itself an accessory/kit child, has a model or asset to resolve accessories
 *  from, and hasn't deployed yet — same gate as `assertLineOwnsAccessoryPlan`. */
function isAccessoryResyncEligible(line: Doc<"projectLineItems">): boolean {
  if (line.isKitChild || line.childKind) return false; // accessory/kit children have no plan of their own
  if (!line.modelId && !line.assetId && !line.kitId && !line.isCustomItem) return false;
  if ((line.checkedOutQuantity ?? 0) > 0 || line.status === "CHECKED_OUT") return false; // deployed — warehouse owns it now
  return true;
}

/** Reconcile one line's accessory children against its own stored plan (picking
 *  up any catalog change since it was last resolved) and report what changed. */
async function resyncOneLineAccessories(
  ctx: MutationCtx,
  organizationId: string,
  line: Doc<"projectLineItems">,
): Promise<{ added: number; removed: number }> {
  const before = await accessoryChildrenOf(ctx, organizationId, line.id);
  await reconcileLineAccessoryChildren(ctx, {
    id: line.id,
    assetId: line.assetId,
    modelId: line.modelId,
    kitId: line.kitId,
    quantity: line.quantity ?? 1,
    categoryId: line.categoryId,
    groupId: line.groupId,
    duration: line.duration,
    pricingType: line.pricingType,
    organizationId,
    projectId: line.projectId,
    versionId: line.versionId,
  }, (line.accessoryPlan as AccessoryPlan | undefined) ?? null);
  const after = await accessoryChildrenOf(ctx, organizationId, line.id);

  const beforeIds = new Set(before.map((c) => c.id));
  const afterIds = new Set(after.map((c) => c.id));
  return {
    added: after.filter((c) => !beforeIds.has(c.id)).length,
    removed: before.filter((c) => !afterIds.has(c.id)).length,
  };
}

/** A parent line's quantity just changed — scale its bulk accessory children to
 *  match (6 headsets → 4 headsets must take 6 adaptors → 4). No-op for lines that
 *  aren't eligible (children, custom lines, anything already deployed), and for
 *  an unchanged quantity. Re-reads the line so it sees the post-write quantity. */
async function rescaleAccessoriesOnQuantityChange(
  ctx: MutationCtx,
  lineDocId: Doc<"projectLineItems">["_id"],
  previousQuantity: number,
): Promise<void> {
  const line = await ctx.db.get(lineDocId);
  if (!line || (line.quantity ?? 1) === previousQuantity || !isAccessoryResyncEligible(line)) return;
  await rescaleAccessoryChildrenToQuantity(ctx, {
    id: line.id,
    assetId: line.assetId,
    modelId: line.modelId,
    kitId: line.kitId,
    quantity: line.quantity ?? 1,
    categoryId: line.categoryId,
    groupId: line.groupId,
    duration: line.duration,
    pricingType: line.pricingType,
    organizationId: line.organizationId,
    projectId: line.projectId,
    versionId: line.versionId,
  }, (line.accessoryPlan as AccessoryPlan | undefined) ?? null);
}

export const resyncProjectAccessoriesNative = mutation({
  returns: v.object({ linesChecked: v.number(), linesUpdated: v.number(), childrenAdded: v.number(), childrenRemoved: v.number() }),
  args: {
    projectId: v.string(),
    organizationId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { projectId, organizationId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    const project = await requireLineProjectInOrg(ctx, projectId, organizationId);

    const lines = await liveRows(ctx, project, "projectLineItems");
    let linesChecked = 0;
    let linesUpdated = 0;
    let childrenAdded = 0;
    let childrenRemoved = 0;

    for (const line of lines) {
      if (!isAccessoryResyncEligible(line)) continue;
      linesChecked++;

      const { added, removed } = await resyncOneLineAccessories(ctx, organizationId, line);
      if (added > 0 || removed > 0) linesUpdated++;
      childrenAdded += added;
      childrenRemoved += removed;
    }

    if (linesUpdated > 0) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId,
        action: "UPDATE",
        entityType: "project",
        entityId: projectId,
        entityName: project.name || "Project",
        userId: actor.userId,
        userName: actor.userName,
        summary: `Resynced accessories from catalog defaults (${linesUpdated} line${linesUpdated === 1 ? "" : "s"}, +${childrenAdded}/-${childrenRemoved})`,
        projectId,
        createdAt: now,
      });
      const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
      await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);
    }

    return { linesChecked, linesUpdated, childrenAdded, childrenRemoved };
  },
});

/** A kit parent line is off-limits to resync once ANY of its units have
 *  deployed — its own aggregate (a partial checkout can roll the parent's
 *  own `checkedOutQuantity`/`status` up before every child has) OR any
 *  individual member child's, since kit fulfillment can deploy members one
 *  at a time. Same "office decides, warehouse verifies" gate as
 *  `assertLineOwnsAccessoryPlan` / `resyncProjectAccessoriesNative`. */
async function kitLineHasDeployedUnit(
  ctx: MutationCtx,
  organizationId: string,
  line: { id: string; checkedOutQuantity?: number; status?: string },
): Promise<boolean> {
  if ((line.checkedOutQuantity ?? 0) > 0 || line.status === "CHECKED_OUT") return true;
  const children = await kitChildrenOf(ctx, organizationId, line.id);
  return children.some((c) => (c.checkedOutQuantity ?? 0) > 0 || c.status === "CHECKED_OUT");
}

/** Reconcile one kit parent line if it's eligible — its kit still exists in
 *  this org and no unit on the line has deployed — else `null` (skipped).
 *  Extracted to keep the mutation handler's own branch count under the
 *  complexity ratchet (R-3.6), same reason `resyncOneLineAccessories` exists
 *  for the accessories resync above. */
async function resyncOneKitLine(
  ctx: MutationCtx,
  organizationId: string,
  line: Doc<"projectLineItems">,
): Promise<KitLineReconcileResult | null> {
  if (await kitLineHasDeployedUnit(ctx, organizationId, line)) return null; // deployed — warehouse owns it now
  const kit = await getKitByCuid(ctx, line.kitId!);
  if (!kit || kit.organizationId !== organizationId) return null; // kit deleted/foreign — nothing to reconcile against
  return reconcileKitLineChildren(ctx, {
    id: line.id,
    kitId: line.kitId!,
    organizationId,
    projectId: line.projectId,
    versionId: line.versionId,
    pricingMode: line.pricingMode,
    categoryId: line.categoryId,
    groupId: line.groupId,
  });
}

/**
 * resyncProjectKitsNative — re-run `reconcileKitLineChildren` against every
 * eligible kit parent line's CURRENT `KitSerializedItem`/`KitBulkItem`
 * membership, so a kit whose contents were edited in the catalog AFTER it was
 * already added to a job can pick up the change without re-adding the whole
 * kit. Companion to `resyncProjectAccessoriesNative` above (FEATUREDOCS/09 /
 * FEATUREDOCS/48) — same explicit, PM-initiated, per-project shape, for the
 * same reason: a catalog edit reaches many jobs at once, so it never pushes
 * itself onto an open one automatically.
 *
 * Eligible = a kit parent line (`kitId` set, not itself a child) whose kit
 * still exists in this org, with no deployed unit anywhere on the line
 * (`kitLineHasDeployedUnit`). A newly-added member gets priced the same way
 * `createKitLineItemCore` prices one at add time — ITEMIZED pulls the
 * member's model rate, KIT_PRICE leaves it unpriced (the bundle price is a
 * hand-set number that a new member can't assign itself a share of) — so
 * `unpricedChildrenAdded` is surfaced separately for the caller to flag for
 * PM review rather than imply every resync leaves the job fully priced.
 * RBAC(project, manage_line_items).
 */
/** Every kit parent line, or just `lineItemId`; a named line that is not a kit line on this job is a refusal, never a silent no-op. */
function pickKitLinesToSync<L extends { id: string; kitId?: string; isKitChild?: boolean }>(lines: L[], lineItemId: string | undefined): L[] {
  const picked = lines.filter((l) => !!l.kitId && !l.isKitChild && (lineItemId === undefined || l.id === lineItemId));
  if (lineItemId !== undefined && picked.length === 0) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That kit line was not found on this job." });
  }
  return picked;
}

export const resyncProjectKitsNative = mutation({
  returns: v.object({
    linesChecked: v.number(),
    linesUpdated: v.number(),
    childrenAdded: v.number(),
    childrenRemoved: v.number(),
    unpricedChildrenAdded: v.number(),
  }),
  args: {
    projectId: v.string(),
    organizationId: v.string(),
    /** BK-E: sync ONE kit line (the row's `Sync members`). Absent = every kit on the job, as before. */
    lineItemId: v.optional(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { projectId, organizationId, lineItemId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);
    const project = await requireLineProjectInOrg(ctx, projectId, organizationId);

    const lines = await liveRows(ctx, project, "projectLineItems");
    const kitParents = pickKitLinesToSync(lines, lineItemId);

    let linesChecked = 0;
    let linesUpdated = 0;
    let childrenAdded = 0;
    let childrenRemoved = 0;
    let unpricedChildrenAdded = 0;
    let totalsMoved = false;

    for (const line of kitParents) {
      const result = await resyncOneKitLine(ctx, organizationId, line);
      if (!result) continue;
      linesChecked++;
      // An ITEMIZED kit's line carries its members' total: bring it in step with the members just reconciled. A kit
      // that never carried one and had no member change is left exactly as it was: a whole-job resync must not
      // reprice a job nobody touched (the owner-run backfill decides that, not a side effect).
      if (line.lineTotal != null || result.added > 0 || result.removed > 0) {
        totalsMoved = (await syncItemizedKitForLine(ctx, line.id, organizationId, now)) || totalsMoved;
      }
      if (result.added > 0 || result.removed > 0) linesUpdated++;
      childrenAdded += result.added;
      childrenRemoved += result.removed;
      unpricedChildrenAdded += result.unpricedAdded;
    }

    if (linesUpdated > 0) {
      await writeActivityLog(ctx, {
        id: auditId,
        organizationId,
        action: "UPDATE",
        entityType: "project",
        entityId: projectId,
        entityName: project.name || "Project",
        userId: actor.userId,
        userName: actor.userName,
        summary:
          `Resynced kit membership from catalog (${linesUpdated} line${linesUpdated === 1 ? "" : "s"}, +${childrenAdded}/-${childrenRemoved})` +
          (unpricedChildrenAdded > 0 ? ` — ${unpricedChildrenAdded} added unpriced, review pricing` : ""),
        projectId,
        createdAt: now,
      });
    }
    if (linesUpdated > 0 || totalsMoved) {
      const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
      await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);
    }

    return { linesChecked, linesUpdated, childrenAdded, childrenRemoved, unpricedChildrenAdded };
  },
});

/** The kit add gates, shared by `addKitNative` and the warehouse's `addInternalNative` (never a second copy):
 *  (a) a kit that is missing members / in maintenance can't be booked, (b) a dated double-booking (or a borrow clash)
 *  on an overlapping job refuses. Unconditional: no allowOverbook for kits. */
export async function assertKitMayBeAdded(
  ctx: MutationCtx,
  a: { kit: Doc<"kits">; orgId: string; projectId: string; project: Doc<"projects"> },
): Promise<void> {
  const { kit, orgId: organizationId, projectId, project: kitProject } = a;
  const kitId = kit.id;
  // (a) Block truly unavailable kits (allow checked-out — the date check handles those).
  const kitGate = await loadKitBookingGate(ctx, organizationId, kit);
  if (kitGate.blocksBooking) {
    throw new ConvexError({
      code: "KIT_UNAVAILABLE",
      title: "Kit cannot be added",
      message: `Kit ${kit.assetTag} is ${kitGate.key.replace("_", " ").toLowerCase()}.`,
      hint: kitGate.key === "IN_MAINTENANCE"
        ? "Wait for maintenance to finish, or pick a different kit."
        : "Complete the kit's missing items before booking it.",
    });
  }
  // (b) Dated double-booking on an overlapping project (parent kit line only).
  // Gear-committed window, not raw rental dates — see project-window.ts.
  const { start: kitWinStart, end: kitWinEnd } = getProjectWindow(kitProject);
  if (kitWinStart != null && kitWinEnd != null) {
    const conflict = await findKitConflict(ctx, {
      kitId,
      orgId: organizationId,
      excludeProjectId: projectId,
      rentalStart: kitWinStart,
      rentalEnd: kitWinEnd,
      now: Date.now(),
    });
    if (conflict) {
      throw new ConvexError({
        code: "KIT_DOUBLE_BOOKED",
        title: "Kit already booked",
        message: conflict.via === "booking"
          ? `Kit ${kit.assetTag} is on ${conflict.project.projectNumber ?? conflict.project.id} — ${conflict.project.name ?? ""} during those dates.`
          : kitBorrowClashMessage(kit.assetTag, conflict),
        hint: "Pick a different kit, adjust the rental dates, or remove it from the other project.",
      });
    }
  }
}

/**
 * addKitNative — add a kit to a project: parent line + expanded member child lines
 * (ITEMIZED pricing) via the SHARED createKitLineItemCore (same code createKitLineItem
 * runs) + CREATE audit, atomic. RBAC(project, manage_line_items). The kit
 * availability / double-booking check stays server-side; recalc stays server-side.
 */
export const addKitNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    kitId: v.string(),
    unitPrice: v.optional(v.number()),
    /** Flat $ discount off unitPrice — KIT_PRICE mode only. Mirrors the
     *  equipment/custom line-item discount field (#883). */
    discount: v.optional(v.number()),
    /** #1012 — entry shape of the discount above (display only). */
    discountMode: v.optional(enums.DiscountMode),
    // T3 (#1091) — per-line tax rate override on the kit's PARENT line, same
    // scope as `discount` above; see docs/designs/tax-model.md §3.
    taxRate: v.optional(v.number()),
    pricingMode: enums.KitPricingMode,
    groupName: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    /** Per-job pick of the kit's Default/Optional extras; absent = every Default. Keys must be this kit's own. */
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    kitLabel: v.string(),
    // Bulk callers (e.g. applyGroupTemplate) pass false + log one grouped collab event
    // instead — parity with addKitLineItem's emitActivity param. OPTIONAL + gated on
    // `=== true` (below) so the pre-fold app image (which never passes it) does NOT
    // double-emit kit_added: the old app's own tail still emits it during the deploy
    // window, and only the new app/browser passes emitActivity:true once its tail is
    // conditionalized off. Expand-contract.
    emitActivity: v.optional(v.boolean()),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // #1221 follow-up — see addCustomNative's identical note.
    versionId: v.optional(v.string()),
    // Internal lines (FEATUREDOCS/10): the new line is gear the client never sees or pays for. Stored only as `true`;
    // an Internal line (own flag or its destination section) writes no money at all.
    internal: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, { id, organizationId, projectId, kitId, unitPrice, discount, discountMode, taxRate, pricingMode, groupName, categoryId, groupId, accessoryPlan, kitLabel, emitActivity, actor: suppliedActor, auditId, versionId, internal, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, suppliedActor);

    // The client supplies projectId; verify it's the caller's org before reading it or
    // sweeping its lines (by_cuid is global) — same guard addNative applies.
    const kitProject = await requireLineProjectInOrg(ctx, projectId, organizationId);
    const targetVersionId = await resolveWriteVersionId(ctx, kitProject, versionId);

    // Adding is structural — never gated. While pricing is locked, a new kit
    // still defaults to $0 (server-enforced). #1221: never gated for a
    // non-live target version.
    const internalVerdict = await resolveInternalOnAdd(ctx, {
      orgId: organizationId, projectId, versionId: targetVersionId, line: { type: "EQUIPMENT" }, categoryId, groupId, internal,
    });
    const isInternal = internalVerdict.effective;
    const defaultToZero = !isInternal && defaultsToZeroOnInsert(kitProject, targetVersionId);
    const effectiveUnitPrice = isInternal ? undefined : defaultToZero ? 0 : unitPrice;
    const effectiveDiscount = isInternal || defaultToZero ? undefined : discount;
    // #1012: no amount, no entry shape.
    const effectiveDiscountMode = effectiveDiscount != null ? discountMode : undefined;
    // T3 (#1091) — same lock treatment as discount.
    const effectiveTaxRate = isInternal || defaultToZero ? undefined : taxRate;

    // Every other add* mutation in this file bounds unitPrice/lineTotal before insert
    // (assertLineMoneyFields) — this one didn't, so a browser caller sending
    // `unitPrice: NaN` (or Infinity/negative) flowed straight into the line and then
    // poisoned recalcProjectTotals' project.total/subtotal/margin to NaN.
    assertLineMoneyFields({ unitPrice: effectiveUnitPrice, discount: effectiveDiscount, taxRate: effectiveTaxRate });

    // Dup-guard the client-minted kit-line id (by_cuid is global + non-unique).
    const dupKit = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (dupKit) throw new ConvexError("Line item already exists");

    // Kit availability enforcement (parity with addKitLineItem, src/server/line-items.ts:
    // 811-860). UNCONDITIONAL — no allowOverbook for kits. (createKitLineItemCore re-reads
    // + org-validates the kit; this pre-read is only for the guards.)
    const kit = await getKitByCuid(ctx, kitId);
    assertAccessoryPlanFields(accessoryPlan);
    if (kit && kit.organizationId === organizationId) {
      await assertKitAccessoryPlanKeys(ctx, organizationId, kitId, accessoryPlan);
      await assertKitMayBeAdded(ctx, { kit, orgId: organizationId, projectId, project: kitProject });
    }

    await createKitLineItemCore(ctx, {
      id, organizationId, projectId, kitId, unitPrice: effectiveUnitPrice, discount: effectiveDiscount,
      discountMode: effectiveDiscountMode, taxRate: effectiveTaxRate, pricingMode, groupName, categoryId, groupId, now,
      accessoryPlan,
      pricedUnderLock: defaultToZero,
      internal: internalVerdict.own,
      unpriced: isInternal,
      // Already resolved + validated above — passed straight through so the
      // core doesn't re-resolve (and silently fall back to live) underneath us.
      versionId: targetVersionId,
    });

    // Parity with the deleted addKitLineItem: when the client can't resolve the kit
    // label (kit absent from the current search results), derive it server-side from the
    // kit doc — "<assetTag> - <name>" — so the audit + collab feed never show a blank kit.
    const resolvedKitLabel =
      kitLabel.trim() || (kit ? `${kit.assetTag} - ${kit.name}` : kitLabel);

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId,
      action: "CREATE",
      entityType: "lineItem",
      entityId: id,
      entityName: resolvedKitLabel,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Added kit ${resolvedKitLabel} to project`,
      metadata: afterLockAuditMetadata(defaultToZero),
      projectId,
      kitId,
      createdAt: now,
    });

    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);
    await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);

    // Collab feed — folded from addKitLineItem's server tail (writeCollabActivityEvent
    // "kit_added"), now transactional. Gated on emitActivity (bulk callers pass false).
    // memberCount = the member child lines the shared core just created (= kit
    // serialized + bulk members), matching the server's kit.serializedItems.length +
    // kit.bulkItems.length. parentItem.description === kitLabel (the parent line's
    // description is `${assetTag} - ${name}`), so the summary reads it from kitLabel.
    if (emitActivity === true) {
      // Real members only: the kit's extras are ACCESSORY children of the same parent (`kitChildrenOf` excludes them).
      const memberCount = (await kitChildrenOf(ctx, organizationId, id)).length;
      await ctx.db.insert("activityEvents", {
        orgId: organizationId,
        actorUserId: actor.userId,
        actorName: actor.userName,
        actorColor: getUserColor(actor.userId),
        entityType: "project",
        entityId: projectId,
        targetType: "lineItem",
        targetId: id,
        action: "kit_added",
        summary: `added kit "${resolvedKitLabel}" (${memberCount} item${memberCount === 1 ? "" : "s"})`,
        createdAt: now,
      });
    }

    return { id };
  },
});

/**
 * reorderNative — bulk sort-order / groupName update for a project's lines. RBAC
 * (project, manage_line_items). Mirrors reorderLineItems; org-scopes each row. No
 * audit (reorder is not audited on the legacy path).
 */
export const reorderNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    orgId: v.string(),
    items: v.array(v.object({ id: v.string(), sortOrder: v.number(), groupName: v.optional(v.string()) })),
    now: v.number(),
  },
  handler: async (ctx, { orgId, items, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await assertBulkSizeOk(ctx, items.length);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    // Reordering is structural (sortOrder-only, no money touched) — never gated.
    for (const it of items) {
      const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", it.id)).first();
      if (doc && doc.organizationId === orgId) {
        await ctx.db.patch(doc._id, { sortOrder: it.sortOrder, groupName: it.groupName, updatedAt: now });
      }
    }
    return { ok: true as const };
  },
});

/**
 * recalcNative — recompute + persist a project's derived totals, backend-local.
 *
 * A drop-in for src/server/line-items.ts `recalculateProjectTotals`: that function
 * did ~3 sequential server→Convex-Cloud round-trips (project read → parallel wave of
 * 5 collection reads → project write), the common ~6–12s write tail. This does the
 * whole thing in ONE mutation (all reads/writes are backend-local). Every write
 * across the app (line-items, groups, services, sub-hires, project edits) funnels
 * through recalculateProjectTotals, so this single collapse speeds up ALL of them.
 *
 * orgDefaultTaxRate is resolved in-mutation from orgSettings (the source of truth), so
 * a browser caller can't spoof a money-affecting tax rate.
 * Browser-direct native recalc (the NATIVE_RECALC legacy gate was removed in the cutover); parity with the server-side math is proven by
 * convex/recalc.test.ts (recalcProjectTotals, the shared core).
 */
export const recalcNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: {
    projectId: v.string(),
    orgId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    now: v.number(),
  },
  handler: async (ctx, { projectId, orgId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, orgId);
    await recalcProjectTotals(ctx, projectId, orgId, orgDefaultTaxRate, now);
    return { ok: true as const };
  },
});

/**
 * addLineItemSmartNative — the FULL browser-direct port of src/server/line-items.ts
 * `addLineItem` (the money-adjacent add orchestration), all in one atomic mutation:
 *
 *   guards → FK org-validation → availability/double-booking → merge-dedup
 *   → auto-pricing → build fields → insert → accessory expansion → group-suggested-price
 *   → recalc.
 *
 * The availability block is copied verbatim from `addNative`; the three still-server-only
 * pieces are ported here for byte-parity:
 *   • auto-pricing  (src/server/line-items.ts:361-401) — PER_DAY, no manual price → fill
 *     from the model's daily/weekly rate × the project's default rental quantity.
 *   • merge-dedup   (src/server/line-items.ts:266-358) — a model-backed, asset-less,
 *     same-group/category add merges into the existing line (quantity summed, lineTotal
 *     recomputed, notes joined) instead of inserting a duplicate row.
 *   • group-suggested-price (computeGroupSuggestedPrice) — persisted onto the group.
 *
 * lineTotal is ALWAYS recomputed in-mutation (calcLineTotalNative) — never trusted from
 * the client. `fields.lineTotal` is intentionally absent from the args.
 */
export const addLineItemSmartNative = mutation({
  // `saleWarning` (WS11 #950) — see addNative's returns comment.
  returns: v.object({ id: v.string(), merged: v.boolean(), saleWarning: v.optional(v.string()) }),
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fields: v.object({
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      type: v.optional(enums.LineItemType),
      // WS11 (#950) — set only on `type: "SALE"` lines, never inferred.
      saleMode: v.optional(enums.SaleMode),
      modelId: v.optional(v.string()),
      assetId: v.optional(v.string()),
      bulkAssetId: v.optional(v.string()),
      description: v.optional(v.string()),
      quantity: v.number(),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      // #1012 — entry shape of `discount` (display only).
      discountMode: v.optional(enums.DiscountMode),
      // T3 (#1091) — per-line tax rate override; see docs/designs/tax-model.md §3.
      taxRate: v.optional(v.number()),
      groupName: v.optional(v.string()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      showSubhireOnDocs: v.optional(v.boolean()),
      supplierId: v.optional(v.string()),
      subhireOrderNumber: v.optional(v.string()),
    }),
    allowOverbook: v.boolean(),
    forceSeparate: v.boolean(),
    includeAccessories: v.boolean(),
    // See addNative — same durable per-line accessory selection (issue #794). Only
    // applied on the insert path; a merge into an existing line keeps that line's
    // own plan untouched.
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    actor: actorValidator,
    auditId: v.string(),
    // Accepted-but-IGNORED for backward-compat with the pre-internalization app image
    // (which still passes it while NATIVE_LINEITEM_WRITES is on in prod). The rate is
    // ALWAYS resolved in-mutation from orgSettings — a client value is never trusted.
    // Remove once the arg-less app image is deployed (expand-contract CONTRACT step).
    orgDefaultTaxRate: v.optional(v.union(v.number(), v.null())),
    // Gate for the folded collab/webhook side-effects. OPTIONAL + only honored when
    // `=== true`, so the pre-fold app image (never passes it) does NOT double-emit —
    // its own server tail still emits during the deploy window; the new app/browser
    // passes emitSideEffects:true once its tail is conditionalized off. Expand-contract.
    emitSideEffects: v.optional(v.boolean()),
    // #1221 follow-up — see addCustomNative's identical note.
    versionId: v.optional(v.string()),
    // Internal lines (FEATUREDOCS/10): stored only as `true`; an Internal line (own flag or destination section)
    // writes no money and is never auto-priced.
    internal: v.optional(v.boolean()),
    now: v.number(),
  },
  handler: async (ctx, {
    id, organizationId, projectId, fields, allowOverbook, forceSeparate, includeAccessories, accessoryPlan,
    actor: suppliedActor, auditId, emitSideEffects, versionId, internal, now,
  }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, organizationId, "project", "manage_line_items");
    // §6 privileged arg: softening the availability check needs its own scope.
    await assertOverbookAllowed(ctx, allowOverbook);
    await assertEmitSideEffectsAgentTrue(ctx, emitSideEffects);
    const actor = await resolveActor(ctx, suppliedActor);

    // Client-supplied projectId: prove it's the caller's org before reading/sweeping its
    // lines (by_cuid + by_projectId are GLOBAL). Then bound-check the money inputs.
    const smartProject = await requireLineProjectInOrg(ctx, projectId, organizationId);
    const targetVersionId = await resolveWriteVersionId(ctx, smartProject, versionId);
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const smartProjectWindow = getProjectWindow(smartProject);

    // Adding is structural — never gated. `defaultToZero` is applied differently
    // below on the two paths: a fresh INSERT forces $0 (below); a MERGE-into-existing
    // instead ignores the client's unitPrice/discount override entirely (ie. keeps
    // the existing line's own price) — resetting an already-priced existing line to
    // $0 just because its quantity grew would be a worse surprise than the lock is
    // meant to prevent, but accepting the override would smuggle a real price past it.
    // #1221: never gated for a non-live target version.
    const internalVerdict = await resolveInternalOnAdd(ctx, {
      orgId: organizationId, projectId, versionId: targetVersionId,
      line: { type: fields.type, isCustomItem: false, subHireId: null, isOptional: fields.isOptional }, categoryId: fields.categoryId, groupId: fields.groupId, internal,
    });
    const isInternal = internalVerdict.effective;
    if (isInternal) clearLineMoney(fields); // Internal: no price, ever, locked or not
    const defaultToZero = !isInternal && defaultsToZeroOnInsert(smartProject, targetVersionId);

    assertLineMoneyFields(fields); // reject NaN/Infinity/out-of-range before it reaches recalc
    assertLineItemFields(fields); // description/subhireOrderNumber length bounds (R-8.6.2)
    assertAccessoryPlanFields(accessoryPlan);
    forceSaleFlatPricing(fields); // WS11 (#950) — SALE always FLAT/duration:1

    // Org default tax rate resolved in-mutation from orgSettings (source of truth) so a
    // browser caller can't spoof it. Used by recalc on both the merge and insert paths.
    const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, organizationId);

    // Org-validate every referenced FK (by_cuid is global — the row could be another org's).
    if (fields.modelId) await assertRefInOrg(ctx, "models", fields.modelId, organizationId);
    if (fields.modelId) await assertModelNotArchived(ctx, organizationId, fields.modelId);
    if (fields.assetId) await assertRefInOrg(ctx, "assets", fields.assetId, organizationId);
    if (fields.bulkAssetId) await assertRefInOrg(ctx, "bulkAssets", fields.bulkAssetId, organizationId);
    if (fields.groupId) await assertRefInOrg(ctx, "projectGroups", fields.groupId, organizationId);
    if (fields.categoryId) await assertRefInOrg(ctx, "projectCategories", fields.categoryId, organizationId);
    if (fields.supplierId) await assertRefInOrg(ctx, "suppliers", fields.supplierId, organizationId);

    // ── Availability / double-booking (copied verbatim from addNative) ─────────
    if (fields.type === "EQUIPMENT" && fields.modelId && !allowOverbook) {
      const { start: rentalStart, end: rentalEnd } = smartProjectWindow;
      const hasDates = rentalStart != null && rentalEnd != null;

      if (fields.assetId) {
        const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", fields.assetId!)).unique();
        if (asset && asset.organizationId === organizationId && asset.kitId) {
          const kit = await getKitByCuid(ctx, asset.kitId!);
          const kitTag = kit && kit.organizationId === organizationId ? kit.assetTag : asset.kitId;
          throw assetInKitError(kitTag);
        }
        if (hasDates) {
          const conflict = await findAssetConflict(ctx, {
            assetId: fields.assetId,
            orgId: organizationId,
            excludeProjectId: projectId,
            rentalStart,
            rentalEnd,
          });
          if (conflict) {
            throw new ConvexError({
              code: "ASSET_DOUBLE_BOOKED",
              message: `This asset is booked on ${conflict.projectNumber} — ${conflict.name} during those dates.`,
            });
          }
        }
        if (asset && asset.organizationId === organizationId && (asset.status === "RETIRED" || asset.status === "LOST" || asset.status === "SOLD")) {
          throw new ConvexError({
            code: "ASSET_UNAVAILABLE",
            message: `This asset is marked ${asset.status.replace("_", " ").toLowerCase()}.`,
            hint: asset.status === "LOST"
              ? "Find the asset and mark it Available, or pick a different one."
              : "Retired assets cannot be booked. Pick a different asset.",
          });
        }
      } else {
        const bundle = await loadModelAvailabilityBundle(ctx, fields.modelId, organizationId);
        if (bundle.model) {
          const { available, booked, unavailable, totalStock } = computeModelAvailability(bundle, {
            rentalStart,
            rentalEnd,
            excludeProjectId: projectId,
          });
          if (fields.quantity > available) {
            const detail = unavailable > 0
              ? `${booked} booked, ${unavailable} unavailable, ${totalStock} total`
              : `${booked} already booked out of ${totalStock} total`;
            throw new ConvexError({
              code: "INSUFFICIENT_STOCK",
              message: `Only ${available} of ${fields.quantity} requested are free during those dates.`,
              hint: `Stock: ${detail}. Reduce the quantity, change the dates, or add a sub-hire to cover the gap.`,
            });
          }
        }
      }
    }

    // ── Merge-dedup (src/server/line-items.ts:266-358) ─────────────────────────
    // A model-backed, asset-less, same-group/category, non-sub-hire, non-child add merges
    // into the existing matching line (quantity summed, lineTotal recomputed) instead of
    // inserting a duplicate row. Never when forceSeparate. WS11 (#950) spec: "never across
    // type or saleMode" — satisfied by construction, since this gate only ever fires for
    // `type === "EQUIPMENT"`; a SALE line (any saleMode) always falls through to a fresh
    // insert below, never merging into an EQUIPMENT line or another SALE line.
    if (fields.type === "EQUIPMENT" && fields.modelId && !fields.assetId && !forceSeparate) {
      // #1221: merge-dedup against the TARGET version's own lines (was
      // LIVE-ONLY, #1228) — a smart-add aimed at a non-live version must
      // merge into THAT version's matching line, never live's.
      const projectLines = (await versionRows(ctx, "projectLineItems", targetVersionId)).filter(
        (li) => li.organizationId === organizationId,
      );
      const existing = projectLines.find(
        (li) =>
          li.modelId === fields.modelId &&
          li.assetId == null &&
          (li.groupId ?? null) === (fields.groupId ?? null) &&
          (li.categoryId ?? null) === (fields.categoryId ?? null) &&
          !li.isKitChild &&
          (li.internal === true) === (internalVerdict.own === true) &&
          li.subHireId == null &&
          li.status !== "CANCELLED",
      );

      if (existing) {
        const newQuantity = (existing.quantity ?? 0) + fields.quantity;
        // #791: while locked (no open session), ignore the client's unitPrice/discount
        // override entirely — a merge must not smuggle a real price past the lock, but
        // an already-priced existing line also isn't reset to $0 just because it grew.
        const mergeUnitPriceInput = defaultToZero ? undefined : fields.unitPrice;
        const mergeDiscountInput = defaultToZero ? undefined : fields.discount;
        // #1012: the entry shape follows the amount it describes — when the
        // client's discount is the one that wins, so is its mode; when the
        // existing line's amount is kept, its stored mode is kept too.
        const mergeDiscountModeInput = mergeDiscountInput != null ? fields.discountMode : undefined;
        // T3 (#1091) — same lock treatment as discount above.
        const mergeTaxRateInput = defaultToZero ? undefined : fields.taxRate;
        // lineTotal recomputed server-side (never trusts the client). Mirrors the server
        // merge exactly: parsed value first, else the existing row's value.
        const mergedUnitPrice = mergeUnitPriceInput ?? (existing.unitPrice != null ? Number(existing.unitPrice) : undefined);
        const mergedDuration = fields.duration || existing.duration || 1;
        const mergedDiscount = mergeDiscountInput ?? (existing.discount != null ? Number(existing.discount) : undefined);
        const newLineTotal = calcLineTotalNative(mergedUnitPrice, newQuantity, mergedDuration, mergedDiscount);
        const mergedNotes = fields.notes
          ? existing.notes ? `${existing.notes}; ${fields.notes}` : fields.notes
          : existing.notes;

        // Only defined keys are patched (the server passed these through the Convex client,
        // which strips undefined — so `?? undefined` meant "leave the field untouched").
        const mergeSet = dropUndefined({
          quantity: newQuantity,
          unitPrice: mergeUnitPriceInput ?? existing.unitPrice ?? undefined,
          pricingType: fields.pricingType || existing.pricingType,
          duration: fields.duration || existing.duration || undefined,
          discount: mergeDiscountInput ?? existing.discount ?? undefined,
          discountMode: mergeDiscountModeInput ?? existing.discountMode ?? undefined,
          // T3 (#1091) — same "client override wins, else keep the existing
          // line's value" precedent as discount above.
          taxRate: mergeTaxRateInput ?? existing.taxRate ?? undefined,
          lineTotal: newLineTotal ?? undefined,
          groupName: fields.groupName || existing.groupName || undefined,
          notes: mergedNotes || undefined,
          // A real client-supplied price wins the merge -> that's a deliberate
          // price, clear any stale lock-artifact flag. Otherwise (qty-only merge,
          // or the merge itself ran under lock) leave the existing row's flag as-is.
          pricedUnderLock: mergeUnitPriceInput != null ? false : existing.pricedUnderLock,
          updatedAt: now,
        } as Record<string, unknown>);
        // An Internal line holds no money: only its quantity / notes move.
        if (isInternal) {
          const moneyFree: Record<string, unknown> = withoutLineMoney(mergeSet);
          delete moneyFree.pricedUnderLock;
          await ctx.db.patch(existing._id, moneyFree);
        } else {
          await ctx.db.patch(existing._id, mergeSet);
        }
        // The merged line grew — its accessory children must grow with it.
        await rescaleAccessoriesOnQuantityChange(ctx, existing._id, existing.quantity ?? 0);

        await writeActivityLog(ctx, {
          id: auditId,
          organizationId,
          action: "UPDATE",
          entityType: "lineItem",
          entityId: existing.id,
          entityName: existing.description || "Line item",
          userId: actor.userId,
          userName: actor.userName,
          summary: `Merged line item into existing on project (qty ${existing.quantity ?? 0} -> ${newQuantity})`,
          metadata: afterLockAuditMetadata(defaultToZero),
          projectId,
          createdAt: now,
        });

        if (existing.groupId) await recomputeGroupSuggestedNative(ctx, existing.groupId, organizationId, now);
        await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);

        // Collab feed + webhook — folded from addLineItem's server tail. On a merge the
        // resulting line is `existing` with the summed quantity (parity with the server,
        // which read back existing.id after the merge).
        if (emitSideEffects === true) {
          await emitLineItemAdded(ctx, {
            orgId: organizationId,
            actor,
            projectId,
            line: {
              id: existing.id,
              modelId: existing.modelId ?? null,
              quantity: newQuantity,
              type: existing.type ?? null,
              description: existing.description ?? null,
            },
            now,
          });
        }

        return { id: existing.id, merged: true };
      }
    }

    // ── Auto-pricing (derived billing weeks/days + best-price capping, #943) ───
    // Any model-backed line with no manual price gets the blended per-unit charge
    // for the project's rental window — weeklyRate/dailyRate best-price-capped via
    // computeBlendedCharge (convex/lib/billingDerivation.ts). Manual prices are
    // kept. Previously gated on `pricingType === "PER_DAY"` only, so a PER_WEEK
    // line silently never auto-priced — that gate is obsolete under blended
    // pricing (the derivation itself picks weekly vs daily tiers from the rates
    // available), so ANY pricingType with no manual price now auto-prices.
    // #791: while locked (no open session) a fresh insert forces $0 instead — skip the
    // rate autofill entirely and drop any client-supplied discount too.
    let autoUnitPrice = defaultToZero ? 0 : fields.unitPrice;
    let autoDuration = fields.duration;
    let autoPriceBreakdown: string | undefined;
    const insertDiscount = defaultToZero ? undefined : fields.discount;
    // #1012: no amount, no entry shape (the lock drops both together).
    const insertDiscountMode = insertDiscount != null ? fields.discountMode : undefined;
    // T3 (#1091) — same lock treatment as discount: a locked/no-session add
    // can't smuggle a tax-rate override in any more than it can a price.
    const insertTaxRate = defaultToZero ? undefined : fields.taxRate;
    // `== null` (not `!unitPrice`) — an EXPLICIT $0 manual price (a free item) is a real
    // choice and must be kept, not overwritten by the model rate.
    if (fields.type === "SALE") {
      // WS11 (#950) — a SALE line auto-prices from Model.salePrice, a flat unit
      // price with NO date/duration math — a completely different, much simpler
      // mechanism than the rental blended-charge system below, and NOT part of
      // it (deliberately its own branch, not folded into computeBlendedCharge).
      // No fallback chain (spec decision): an unset salePrice requires manual
      // entry, same as today's unset dailyRate/weeklyRate falls through to $0.
      if (!defaultToZero && !isInternal && fields.modelId && fields.unitPrice == null) {
        const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", fields.modelId!)).first();
        if (model && model.organizationId === organizationId && model.salePrice != null) {
          autoUnitPrice = model.salePrice;
        }
      }
      autoDuration = 1;
    } else if (!defaultToZero && !isInternal && fields.modelId && fields.unitPrice == null) {
      const [model, proj] = await Promise.all([
        ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", fields.modelId!)).first(),
        ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first(),
      ]);
      if (model && model.organizationId === organizationId && (model.dailyRate != null || model.weeklyRate != null)) {
        const chargeableDays = inclusiveCalendarDays(proj?.rentalStartDate, proj?.rentalEndDate);
        const { perUnitCharge, breakdown } = computeBlendedCharge({
          chargeableDays,
          dailyRate: model.dailyRate ?? null,
          weeklyRate: model.weeklyRate ?? null,
        });
        autoUnitPrice = perUnitCharge;
        // Auto-priced lines always bill at duration=1 — the blended per-unit charge
        // already bakes in the whole chargeable window (#943 de-risked line pricing
        // model: lineTotal = unitPrice × qty × duration stays untouched elsewhere).
        autoDuration = 1;
        autoPriceBreakdown = serializePriceBreakdown(breakdown);
      }
    }

    const lineTotal = calcLineTotalNative(autoUnitPrice, fields.quantity, autoDuration ?? 1, insertDiscount);

    // ── Insert (mirrors createLineItem / addNative) ────────────────────────────
    const dupLine = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (dupLine) throw new ConvexError("Line item already exists");

    const sortOrder = await nextLineSort(ctx, projectId, organizationId, targetVersionId);
    await ctx.db.insert("projectLineItems", {
      id,
      organizationId,
      projectId,
      versionId: targetVersionId,
      lineageId: id,
      type: fields.type,
      saleMode: fields.type === "SALE" ? fields.saleMode : undefined,
      modelId: fields.modelId || undefined,
      assetId: fields.assetId || undefined,
      bulkAssetId: fields.bulkAssetId || undefined,
      description: fields.description || undefined,
      quantity: fields.quantity,
      unitPrice: autoUnitPrice ?? undefined,
      pricingType: fields.pricingType,
      duration: autoDuration ?? undefined,
      discount: insertDiscount ?? undefined,
      discountMode: insertDiscountMode,
      taxRate: insertTaxRate ?? undefined,
      lineTotal: lineTotal ?? undefined,
      pricedUnderLock: pricedUnderLockOnInsert(defaultToZero),
      priceBreakdown: autoPriceBreakdown,
      groupName: fields.groupName || undefined,
      notes: fields.notes || undefined,
      isOptional: fields.isOptional,
      showSubhireOnDocs: fields.showSubhireOnDocs,
      supplierId: fields.supplierId || undefined,
      subhireOrderNumber: fields.subhireOrderNumber || undefined,
      categoryId: fields.categoryId || undefined,
      groupId: fields.groupId || undefined,
      accessoryPlan,
      internal: internalVerdict.own,
      status: "CONFIRMED",
      sortOrder,
      createdAt: now,
      updatedAt: now,
    });

    if (includeAccessories && fields.type === "EQUIPMENT" && (fields.assetId || fields.modelId)) {
      await expandAccessoryChildLines(ctx, {
        id,
        assetId: fields.assetId,
        modelId: fields.modelId,
        quantity: fields.quantity,
        categoryId: fields.categoryId,
        groupId: fields.groupId,
        duration: autoDuration,
        pricingType: fields.pricingType,
        organizationId,
        projectId,
        accessoryPlan: (accessoryPlan as AccessoryPlan | undefined) ?? null,
        versionId: targetVersionId,
      });
    }

    // WS11 (#950) — sale-stock effects (new-stock decrement, or sell-from-
    // rental-stock disposal). No-op for every non-SALE line.
    const saleWarning = await applySaleStockOnAdd(ctx, {
      fields,
      orgId: organizationId,
      projectId,
      lineItemId: id,
      rentalStart: smartProjectWindow.start,
      rentalEnd: smartProjectWindow.end,
      actor,
      now,
    });

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId,
      action: "CREATE",
      entityType: "lineItem",
      entityId: id,
      entityName: fields.description || "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Added line item to project",
      metadata: afterLockAuditMetadata(defaultToZero),
      projectId,
      createdAt: now,
    });
    await logExcludedDefaultAccessories(ctx, {
      organizationId, projectId, lineId: id, lineName: fields.description || "Line item",
      excludedReasons: accessoryPlan?.excludedReasons, userId: actor.userId, userName: actor.userName, now,
    });

    if (fields.groupId) await recomputeGroupSuggestedNative(ctx, fields.groupId, organizationId, now);
    await recalcProjectTotals(ctx, projectId, organizationId, orgDefaultTaxRate, now);

    // Collab feed + webhook — folded from addLineItem's server tail. On an insert the
    // resulting line is the freshly-created row (parity with the server, which read back
    // the new id). modelId/type/description mirror the stored `|| undefined` normalisation.
    if (emitSideEffects === true) {
      await emitLineItemAdded(ctx, {
        orgId: organizationId,
        actor,
        projectId,
        line: {
          id,
          modelId: fields.modelId ?? null,
          quantity: fields.quantity,
          type: fields.type ?? null,
          description: fields.description ?? null,
        },
        now,
      });
    }

    return { id, merged: false, saleWarning };
  },
});

/**
 * unsellLineItemNative — reverse a FROM_RENTAL_STOCK sale (WS11 #950): a
 * serialised unit's "SOLD" status returns to AVAILABLE, or a bulk decrement is
 * restored via `adjustBulkTotal`'s negative-qty branch. RBAC(project,
 * manage_line_items) + asset:update — disposal reversal is an asset action,
 * the same extra permission the sale itself requires.
 *
 * Reverses ONLY the physical stock effect (asset status / bulk quantities) —
 * the SALE line item itself is untouched (still on the project, still priced).
 * If the sale is being undone entirely, pair this with removeNative to also
 * delete the line; un-sell alone is the narrower "the physical unit wasn't
 * actually handed over, put it back in the fleet" correction.
 */
export const unsellLineItemNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, { id, orgId, actor: suppliedActor, auditId, now }) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
    await requireOrgPermission(ctx, orgId, "asset", "update");
    const actor = await resolveActor(ctx, suppliedActor);

    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "Line item not found." });
    if (line.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
    if (line.type !== "SALE" || line.saleMode !== "FROM_RENTAL_STOCK") {
      throw new ConvexError({ code: "NOT_SELLABLE", message: "This line is not a sell-from-rental-stock sale." });
    }

    if (line.assetId) {
      await unsellSerializedAsset(ctx, {
        assetId: line.assetId, orgId, projectId: line.projectId, lineItemId: id, actor, now,
      });
    } else if (line.bulkAssetId) {
      await adjustBulkTotal(ctx, {
        bulkAssetId: line.bulkAssetId,
        orgId,
        qty: -(line.quantity ?? 0),
        projectId: line.projectId,
        lineItemId: id,
        reason: "UNSELL",
        actor,
        now,
      });
    } else {
      throw new ConvexError({ code: "NOT_FOUND", message: "This sale has no linked asset or bulk stock to un-sell." });
    }

    await writeActivityLog(ctx, {
      id: auditId,
      organizationId: orgId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: id,
      entityName: line.description || "Sale line",
      userId: actor.userId,
      userName: actor.userName,
      summary: "Un-sold line item — rental stock restored",
      projectId: line.projectId,
      createdAt: now,
    });

    return { projectId: line.projectId };
  },
});

/** Phase 4 danger classification (docs/designs/api-mcp-reimplementation.md §9). */
export const agentOps: AgentOpsAnnotations = {
  addCustomNative: { danger: "medium" },
  addKitNative: { danger: "medium" },
  addLineItemSmartNative: { danger: "medium" },
  addNative: { danger: "medium" },
  patchManyNative: { danger: "medium" },
  patchNative: { danger: "medium" },
  recalcAutoPricedLinesNative: { danger: "low" },
  recalcNative: { danger: "low" },
  // Delete = high (§9): irreversible from the API's point of view even though the
  // app has an undo path elsewhere — the classification tracks the design's
  // stated categories, not case-by-case recoverability nuance.
  removeManyNative: { danger: "high" },
  removeNative: { danger: "high" },
  reorderNative: { danger: "low" },
  resyncProjectAccessoriesNative: { danger: "medium" },
  resyncProjectKitsNative: { danger: "medium" },
  unsellLineItemNative: { danger: "medium" },
  updateAccessoryPlanNative: { danger: "medium" },
  setAccessoryExcludedNative: { danger: "medium" },
  undoSetAccessoryExcludedNative: { danger: "medium" },
};
