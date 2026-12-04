import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { undoMarkerId } from "./lib/fieldEditUndo";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { lineUnits } from "./lib/fulfillment";
import { getProjectWindow } from "./lib/projectWindow";
import { applyLineageSourceChange } from "./lib/lineagePool";
import { saleLineHasPrepProgress } from "./lib/saleSource";
import { adjustBulkTotal, sellSerializedAssetForSale, unsellSerializedAsset, type SaleActor } from "./lib/saleStock";

/**
 * Switch a SALE line from the new-stock pool to the rental fleet (the row's `From fleet`), with an exact Undo.
 * Owner decision 2026-12-01: allowed ONLY BEFORE THE LINE IS PREPPED (`lib/saleSource.ts`); the stock choice is made
 * here (a unit of the line's own model: `assetId` for a serialised model, `bulkAssetId` for a bulk one) and goes
 * through the same disposal the add-sale path runs (`sellSerializedAssetForSale` / `adjustBulkTotal`).
 *
 * One transaction: the pool takes back what the line held (`applyLineageSourceChange`, per lineage like every other
 * pool write), the unit is disposed, the line's `saleMode` / `assetId` / `bulkAssetId` change. Price and quantity are
 * untouched, so there is no recalc. `saleMode` stays immutable on `patchNative`: this is the ONLY path that moves it.
 *
 * The Undo takes ids only: it reads the forward audit row, and refuses unless it is the author, inside the server
 * window, the first Undo, the line is still exactly as the switch left it and still unprepped, the unit is still
 * sold, and the pool can give the quantity back. Then it reverses the same three steps.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

interface SourceSnapshot {
  lineId: string;
  /** What the line held before: always a NEW_STOCK line (the only direction this write goes). */
  assetId: string | null;
  bulkAssetId: string | null;
  /** The chosen unit(s), and the bulk quantity that actually left the fleet (a deployed floor can clamp it). */
  soldAssetId: string | null;
  soldBulkAssetId: string | null;
  soldBulkQty: number;
  quantity: number;
  authorId: string;
  serverSavedAt: number;
}

async function loadSaleLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems">> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
  if (line.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
  if (line.type !== "SALE") throw new ConvexError({ code: "NOT_SELLABLE", message: "Only a sale line has a stock source." });
  return line;
}

async function assertNotPrepped(ctx: MutationCtx, line: Doc<"projectLineItems">): Promise<void> {
  if (saleLineHasPrepProgress(line, await lineUnits(ctx, line.id))) {
    throw new ConvexError({
      code: "SALE_PREPPED",
      message: "This sale has already been picked or prepped, so its stock source can't change. Take it back to To pick first, or remove the line and add the one you want.",
    });
  }
}

type Choice = { assetId?: string; bulkAssetId?: string };

/** The stock choice: exactly one unit of the line's own model, in this org. The same checks the add path leans on. */
async function validateChoice(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string, c: Choice): Promise<void> {
  if ((c.assetId == null) === (c.bulkAssetId == null)) {
    throw new ConvexError({ code: "CHOOSE_STOCK", message: "Choose the unit to sell: one serialised asset or one bulk stock row." });
  }
  if (c.assetId) return validateAsset(ctx, line, orgId, c.assetId);
  return validateBulk(ctx, line, orgId, c.bulkAssetId as string);
}

async function validateAsset(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string, assetId: string): Promise<void> {
  const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", assetId)).first();
  if (!asset || asset.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Asset not found in this organization." });
  if (asset.modelId !== line.modelId) throw new ConvexError({ code: "WRONG_MODEL", message: `${asset.assetTag} is not the same model as this line.` });
  if ((line.quantity ?? 0) !== 1) throw new ConvexError({ code: "SERIALISED_QTY", message: "A serialised unit sells one at a time: set the quantity to 1 first." });
}

async function validateBulk(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string, bulkAssetId: string): Promise<void> {
  const bulk = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bulkAssetId)).first();
  if (!bulk || bulk.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Bulk asset not found in this organization." });
  if (bulk.modelId !== line.modelId) throw new ConvexError({ code: "WRONG_MODEL", message: `${bulk.assetTag} is not the same model as this line.` });
}

/** The forward write's line gates: a NEW_STOCK sale with a model, not prepped, and the chosen unit valid. */
async function loadSwitchableLine(ctx: MutationCtx, a: { id: string; orgId: string; assetId?: string; bulkAssetId?: string }): Promise<Doc<"projectLineItems">> {
  const line = await loadSaleLine(ctx, a.id, a.orgId);
  if (line.saleMode !== "NEW_STOCK") throw new ConvexError({ code: "NO_CHANGE", message: "This sale is not taking stock from the new-stock pool." });
  if (!line.modelId) throw new ConvexError({ code: "NO_MODEL", message: "This sale has no model, so there is no fleet unit to sell." });
  await assertNotPrepped(ctx, line);
  await validateChoice(ctx, line, a.orgId, { assetId: a.assetId, bulkAssetId: a.bulkAssetId });
  return line;
}

/** Dispose the chosen unit exactly as the add path does; returns the bulk quantity that left the fleet and any non-blocking warning. */
async function disposeChoice(
  ctx: MutationCtx,
  a: { line: Doc<"projectLineItems">; orgId: string; choice: Choice; project: Doc<"projects">; actor: SaleActor; now: number },
): Promise<{ soldBulkQty: number; warning?: string }> {
  const window = getProjectWindow(a.project);
  if (a.choice.assetId) {
    const warning = await sellSerializedAssetForSale(ctx, {
      assetId: a.choice.assetId, orgId: a.orgId, projectId: a.line.projectId, lineItemId: a.line.id,
      rentalStart: window.start, rentalEnd: window.end, actor: a.actor, now: a.now,
    });
    return { soldBulkQty: 0, warning };
  }
  const qty = a.line.quantity ?? 0;
  const { actualQty } = await adjustBulkTotal(ctx, {
    bulkAssetId: a.choice.bulkAssetId as string, orgId: a.orgId, qty, projectId: a.line.projectId, lineItemId: a.line.id,
    reason: "SALE", actor: a.actor, now: a.now,
  });
  const warning = actualQty < qty ? `Only ${actualQty} of ${qty} could be sold from rental stock — the rest are currently deployed on other jobs.` : undefined;
  return { soldBulkQty: actualQty, warning };
}

export const setSaleSourceNative = mutation({
  returns: v.object({ projectId: v.string(), auditId: v.string(), warning: v.optional(v.string()) }),
  args: {
    id: v.string(),
    orgId: v.string(),
    /** The only direction: new stock -> the rental fleet. The way back is the Undo (or Un-sell + a fresh line). */
    to: v.literal("FROM_RENTAL_STOCK"),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    // Disposal is an ASSET action on top of the line permission, exactly as the add-sale path requires.
    await requireOrgPermission(ctx, a.orgId, "asset", "update");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const line = await loadSwitchableLine(ctx, a);
    const choice: Choice = { assetId: a.assetId, bulkAssetId: a.bulkAssetId };

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).first();
    if (!project || project.organizationId !== a.orgId) throw new ConvexError("Forbidden: project belongs to another organization.");

    await applyLineageSourceChange(ctx, { orgId: a.orgId, doc: line, saleMode: "FROM_RENTAL_STOCK", actor, now: a.now });
    const { soldBulkQty, warning } = await disposeChoice(ctx, { line, orgId: a.orgId, choice, project, actor, now: a.now });
    await ctx.db.patch(line._id, { saleMode: "FROM_RENTAL_STOCK", assetId: a.assetId, bulkAssetId: a.bulkAssetId, updatedAt: a.now });

    const snapshot: SourceSnapshot = {
      lineId: line.id, assetId: line.assetId ?? null, bulkAssetId: line.bulkAssetId ?? null,
      soldAssetId: a.assetId ?? null, soldBulkAssetId: a.bulkAssetId ?? null, soldBulkQty,
      quantity: line.quantity ?? 0, authorId: actor.userId, serverSavedAt: Date.now(),
    };
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Sale line", userId: actor.userId, userName: actor.userName,
      summary: "Switched a sale from new stock to the rental fleet", projectId: line.projectId,
      details: { saleSource: snapshot }, createdAt: a.now,
    });
    return { projectId: line.projectId, auditId: a.auditId, warning };
  },
});

function readSnapshot(details: unknown): SourceSnapshot {
  const s = (details as { saleSource?: Partial<SourceSnapshot> } | null | undefined)?.saleSource;
  if (!s || typeof s.lineId !== "string" || typeof s.authorId !== "string" || typeof s.serverSavedAt !== "number" || typeof s.quantity !== "number") {
    throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  }
  return s as SourceSnapshot;
}

type UndoArgs = { id: string; orgId: string; forwardAuditId: string };

/** The forward audit row, read back: this org's, this line's, the author's, inside the window, not yet undone. */
async function claimForwardSnapshot(ctx: MutationCtx, a: UndoArgs, actorId: string): Promise<SourceSnapshot> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.forwardAuditId)).first();
  if (!row || row.organizationId !== a.orgId || row.entityType !== "lineItem" || row.entityId !== a.id) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  const snap = readSnapshot(row.details);
  if (snap.lineId !== a.id) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.forwardAuditId))).first();
  if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That change was already undone." });
  if (snap.authorId !== actorId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who made a change can undo it." });
  assertWithinUndoWindow(snap.serverSavedAt, Date.now(), "change");
  return snap;
}

/** The forward write's own gates, re-run, and the compare-and-set: the line is exactly as the switch left it. */
async function loadUndoTarget(ctx: MutationCtx, a: UndoArgs, snap: SourceSnapshot): Promise<Doc<"projectLineItems">> {
  const line = await loadSaleLine(ctx, a.id, a.orgId);
  const changed = new ConvexError({ code: "NOT_UNDOABLE", message: "The sale changed since, so its source can't be put back." });
  if (line.saleMode !== "FROM_RENTAL_STOCK" || (line.assetId ?? null) !== snap.soldAssetId || (line.bulkAssetId ?? null) !== snap.soldBulkAssetId) throw changed;
  if ((line.quantity ?? 0) !== snap.quantity) throw changed;
  await assertNotPrepped(ctx, line);
  return line;
}

/** The pool must be able to give the quantity back, and the sold unit must still be sold: else nothing moves. */
async function assertStockCanReturn(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string, snap: SourceSnapshot): Promise<void> {
  const refuse = (message: string) => new ConvexError({ code: "NOT_UNDOABLE", message });
  if (snap.soldAssetId) {
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", snap.soldAssetId as string)).first();
    if (!asset || asset.organizationId !== orgId || asset.status !== "SOLD") throw refuse("The unit is no longer marked sold, so the sale can't be put back.");
  }
  const model = line.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", line.modelId as string)).first() : null;
  if (!model || model.organizationId !== orgId || (model.saleStockQuantity ?? 0) < snap.quantity) {
    throw refuse("The new-stock pool no longer has that quantity, so the sale can't be put back.");
  }
}

export const undoSaleSourceNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    await requireOrgPermission(ctx, a.orgId, "asset", "update");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const snap = await claimForwardSnapshot(ctx, a, actor.userId);
    const line = await loadUndoTarget(ctx, a, snap);
    await assertStockCanReturn(ctx, line, a.orgId, snap);

    if (snap.soldAssetId) {
      await unsellSerializedAsset(ctx, { assetId: snap.soldAssetId, orgId: a.orgId, projectId: line.projectId, lineItemId: line.id, actor, now: a.now });
    } else if (snap.soldBulkAssetId) {
      await adjustBulkTotal(ctx, {
        bulkAssetId: snap.soldBulkAssetId, orgId: a.orgId, qty: -snap.soldBulkQty, projectId: line.projectId, lineItemId: line.id,
        reason: "UNSELL", actor, now: a.now,
      });
    }
    await applyLineageSourceChange(ctx, { orgId: a.orgId, doc: line, saleMode: "NEW_STOCK", actor, now: a.now });
    await ctx.db.patch(line._id, { saleMode: "NEW_STOCK", assetId: snap.assetId ?? undefined, bulkAssetId: snap.bulkAssetId ?? undefined, updatedAt: a.now });

    await writeActivityLog(ctx, {
      id: undoMarkerId(a.forwardAuditId), organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Sale line", userId: actor.userId, userName: actor.userName,
      summary: "Undid a sale source change", projectId: line.projectId, details: { undoOf: a.forwardAuditId }, createdAt: a.now,
    });
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: line.id,
      entityName: line.description || "Sale line", userId: actor.userId, userName: actor.userName,
      summary: "Undid a sale source change", projectId: line.projectId, createdAt: a.now,
    });
    return { projectId: line.projectId };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Disposes a rental unit (terminal SOLD / bulk decrement) and moves the sale-stock pool: stock-affecting.
  setSaleSourceNative: { danger: "high" },
  undoSaleSourceNative: { danger: "high" },
};
