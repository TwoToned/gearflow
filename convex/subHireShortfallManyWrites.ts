import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import { api } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { requireProjectInOrg } from "./lib/quoteState";
import { liveRows } from "./lib/versionScope";
import * as enums from "./lib/validators";

/**
 * Bulk `Sub-hire n short` from the Schedule (UX Phase 18, spec §9o.5): ONE write that covers
 * every short model's shortfall on every job that causes it. It is a pure composition of the
 * existing `coverShortfallNative` (nested `ctx.runMutation` sub-transactions of THIS one, so a
 * throw anywhere rolls ALL of it back: no stray order, no untrimmed line) and its reverse
 * `undoShortfallNative`. Money and pricing logic keep their one copy there; this module only
 * resolves, per job, WHICH stock line is short and which DRAFT order for the supplier to join.
 * The charge is the stock line's own unit price (never a client figure); the cost, pricing type
 * and duration are the per-model figures the operator typed, validated the same way.
 */

/** Each cover is ~4 browser-write tokens (order, item, line patch, the cover itself), bucket 100. */
export const MAX_SHORTFALL_COVERS = 20;

function assertFiniteMin0(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0) throw new ConvexError(`${label} cannot be negative`);
}
function assertIntMin1(value: number, label: string) {
  if (!Number.isInteger(value) || value < 1) throw new ConvexError(`${label} must be at least 1`);
}

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

const jobCover = v.object({
  projectId: v.string(),
  /** The units this job is short on that model (the Schedule's own per-job shortfall). */
  quantity: v.number(),
  /** Client-minted cuids so the call is idempotent and the toast can name them. */
  newOrderId: v.string(),
  itemId: v.string(),
});

const modelCover = v.object({
  modelId: v.string(),
  supplierId: v.string(),
  pricingType: enums.PricingType,
  unitCost: v.number(),
  duration: v.number(),
  jobs: v.array(jobCover),
});

/** The model's non-kit, non-sub-hire stock line on the job with the most units (the one that is short). */
async function shortStockLine(ctx: MutationCtx, project: Doc<"projects">, modelId: string): Promise<Doc<"projectLineItems"> | null> {
  const lines = await liveRows(ctx, project, "projectLineItems");
  const cands = lines.filter((l) => l.modelId === modelId && !l.subHireId && !l.isKitChild && (l.type ?? "EQUIPMENT") === "EQUIPMENT");
  if (cands.length === 0) return null;
  return cands.reduce((a, b) => ((b.quantity ?? 1) > (a.quantity ?? 1) ? b : a));
}

/** The supplier's DRAFT order already on this job (so a second model for it joins the first's order). */
async function draftOrderFor(ctx: MutationCtx, orgId: string, projectId: string, supplierId: string): Promise<string | undefined> {
  const orders = await ctx.db.query("subHires").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).take(100);
  return orders.find((o) => o.organizationId === orgId && o.status === "DRAFT" && o.supplierId === supplierId)?.id;
}

export const coverShortfallManyNative = mutation({
  returns: v.object({
    covers: v.array(
      v.object({
        projectId: v.string(),
        modelId: v.string(),
        orderId: v.string(),
        itemId: v.string(),
        createdOrder: v.boolean(),
        quantity: v.number(),
      }),
    ),
  }),
  args: {
    orgId: v.string(),
    models: v.array(modelCover),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "subHire");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "subHire", "create");
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    const total = a.models.reduce((n, m) => n + m.jobs.length, 0);
    if (total === 0) throw new ConvexError("Nothing to sub-hire");
    await assertBulkSizeOk(ctx, total);
    if (total > MAX_SHORTFALL_COVERS) throw new ConvexError(`Sub-hire at most ${MAX_SHORTFALL_COVERS} job shortfalls at a time`);

    const out: { projectId: string; modelId: string; orderId: string; itemId: string; createdOrder: boolean; quantity: number }[] = [];
    let n = 0;
    for (const m of a.models) {
      assertFiniteMin0(m.unitCost, "Cost");
      assertIntMin1(m.duration, "Duration");
      const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", m.modelId)).first();
      if (!model || model.organizationId !== a.orgId) throw new ConvexError("Model not found");
      for (const j of m.jobs) {
        assertIntMin1(j.quantity, "Quantity");
        const project = await requireProjectInOrg(ctx, j.projectId, a.orgId);
        const line = await shortStockLine(ctx, project, m.modelId);
        if (!line) throw new ConvexError(`${project.projectNumber} has no ${model.name} line to cover`);
        const lineQty = line.quantity ?? 1;
        if (j.quantity > lineQty) throw new ConvexError(`${project.projectNumber} only holds ${lineQty} × ${model.name}`);
        const draftOrderId = await draftOrderFor(ctx, a.orgId, j.projectId, m.supplierId);
        const r = await ctx.runMutation(api.subHiresWrites.coverShortfallNative, {
          orgId: a.orgId,
          lineItemId: line.id,
          supplierId: m.supplierId,
          draftOrderId,
          newOrderId: j.newOrderId,
          itemId: j.itemId,
          hireStart: project.rentalStartDate,
          hireEnd: project.rentalEndDate,
          modelId: m.modelId,
          description: model.name,
          quantity: j.quantity,
          unitCost: m.unitCost,
          unitCharge: line.unitPrice ?? 0,
          pricingType: m.pricingType,
          duration: m.duration,
          discount: 0,
          // Trim only when units remain on the stock line: a fully-short line stays as it is.
          trimLine: lineQty > j.quantity,
          now: a.now,
          actor,
          auditId: `${a.auditId}:${n++}`,
        });
        out.push({ projectId: j.projectId, modelId: m.modelId, orderId: r.orderId, itemId: r.itemId, createdOrder: r.createdOrder, quantity: j.quantity });
      }
    }
    return { covers: out };
  },
});

/**
 * The reverse of `coverShortfallManyNative`: ids only (each order + item the forward returned).
 * Every cover is undone through `undoShortfallNative`, which reads what its cover did from the
 * item's own stored `coverage` and refuses once the order moved on or the line was edited. The
 * covers are reversed NEWEST FIRST (a later item on the same order must go before the one that
 * created it), all inside one transaction, so a single refusal undoes none.
 */
export const undoShortfallManyNative = mutation({
  returns: v.object({ ok: v.boolean(), undone: v.number() }),
  args: {
    orgId: v.string(),
    covers: v.array(v.object({ orderId: v.string(), itemId: v.string() })),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "subHire");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    await assertBulkSizeOk(ctx, a.covers.length);
    if (a.covers.length > MAX_SHORTFALL_COVERS) throw new ConvexError(`Undo at most ${MAX_SHORTFALL_COVERS} covers at a time`);
    const actor = await resolveActor(ctx, a.actor);
    const reversed = [...a.covers].reverse();
    let n = 0;
    for (const c of reversed) {
      await ctx.runMutation(api.subHiresWrites.undoShortfallNative, {
        orgId: a.orgId, orderId: c.orderId, itemId: c.itemId, now: a.now, actor, auditId: `${a.auditId}:${n++}`,
      });
    }
    return { ok: true, undone: reversed.length };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Composite of `coverShortfallNative` per job: trims stock lines AND creates supplier orders.
  coverShortfallManyNative: { danger: "high" },
  // Deletes items (and the orders the covers created) and raises line quantities back.
  undoShortfallManyNative: { danger: "high" },
};
