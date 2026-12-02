import { v, ConvexError } from "convex/values";
import { api } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./auth";
import { assertWritesEnabled } from "./writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./rateLimiter";
import { requireProjectInOrg } from "./quoteState";
import { liveRows } from "./versionScope";
import * as enums from "./validators";

/**
 * The ONE all-or-nothing batch core for covering shortfalls with sub-hires (Schedule bulk
 * `Sub-hire n short`, and any later Overbookings batch). It is a pure composition of the existing
 * `subHiresWrites.coverShortfallNative` (nested `ctx.runMutation` sub-transactions of the CALLER's
 * transaction, so a throw anywhere rolls ALL of it back: no stray order, no untrimmed line) and its
 * reverse `undoShortfallNative`. Money and pricing keep their one copy there; this module only
 * resolves, per job, WHICH stock line is short and which DRAFT order for the supplier to join.
 * The charge is the stock line's own unit price (never a client figure); the cost, pricing type and
 * duration are the per-model figures the operator typed, validated the same way.
 *
 * A caller is a thin `mutation` that declares `coverBatchArgs` / `undoBatchArgs` and delegates here;
 * it never re-implements any of this.
 */

/** Each cover is ~4 browser-write tokens (order, item, line patch, the cover itself), bucket 100. */
export const MAX_SHORTFALL_COVERS = 20;

export const actorValidator = v.object({ userId: v.string(), userName: v.string() });

const jobCover = v.object({
  projectId: v.string(),
  /** The units this job is short on that model (the caller's own per-job shortfall). */
  quantity: v.number(),
  /** Client-minted cuids so the call is idempotent and the toast can name them. */
  newOrderId: v.string(),
  itemId: v.string(),
});

export const modelCover = v.object({
  modelId: v.string(),
  supplierId: v.string(),
  pricingType: enums.PricingType,
  unitCost: v.number(),
  duration: v.number(),
  jobs: v.array(jobCover),
});

export const coverBatchArgs = {
  orgId: v.string(),
  models: v.array(modelCover),
  now: v.number(),
  actor: actorValidator,
  auditId: v.string(),
};

export const coverBatchReturns = v.object({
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
});

export const undoBatchArgs = {
  orgId: v.string(),
  covers: v.array(v.object({ orderId: v.string(), itemId: v.string() })),
  now: v.number(),
  actor: actorValidator,
  auditId: v.string(),
};

export const undoBatchReturns = v.object({ ok: v.boolean(), undone: v.number() });

function assertFiniteMin0(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0) throw new ConvexError(`${label} cannot be negative`);
}
function assertIntMin1(value: number, label: string) {
  if (!Number.isInteger(value) || value < 1) throw new ConvexError(`${label} must be at least 1`);
}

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

type CoverArgs = { orgId: string; models: (typeof modelCover.type)[]; now: number; actor: { userId: string; userName: string }; auditId: string };
type Cover = typeof coverBatchReturns.type["covers"][number];

/** Cover every model's shortfall on every listed job, in the caller's transaction. */
export async function coverShortfallBatch(ctx: MutationCtx, a: CoverArgs): Promise<typeof coverBatchReturns.type> {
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

  const out: Cover[] = [];
  let n = 0;
  for (const m of a.models) {
    assertFiniteMin0(m.unitCost, "Cost");
    assertIntMin1(m.duration, "Duration");
    const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", m.modelId)).first();
    if (!model || model.organizationId !== a.orgId) throw new ConvexError("Model not found");
    for (const j of m.jobs) out.push(await coverOneJob(ctx, { orgId: a.orgId, m, j, model, now: a.now, actor, auditId: `${a.auditId}:${n++}` }));
  }
  return { covers: out };
}

type OneJob = {
  orgId: string;
  m: (typeof modelCover.type);
  j: (typeof modelCover.type)["jobs"][number];
  model: Doc<"models">;
  now: number;
  actor: { userId: string; userName: string };
  auditId: string;
};

/** One job's cover: resolve its short stock line and the supplier's draft order, then the existing cover write. */
async function coverOneJob(ctx: MutationCtx, a: OneJob): Promise<Cover> {
  const { m, j, model } = a;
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
    actor: a.actor,
    auditId: a.auditId,
  });
  return { projectId: j.projectId, modelId: m.modelId, orderId: r.orderId, itemId: r.itemId, createdOrder: r.createdOrder, quantity: j.quantity };
}

/**
 * Reverse a batch: ids only. Each cover is undone through `undoShortfallNative`, which reads what its
 * cover did from the item's own stored `coverage` and refuses once the order moved on or the line was
 * edited. Newest first (a later item on the same order must go before the one that created it), all in
 * one transaction, so a single refusal undoes none.
 */
export async function undoShortfallBatch(
  ctx: MutationCtx,
  a: { orgId: string; covers: { orderId: string; itemId: string }[]; now: number; actor: { userId: string; userName: string }; auditId: string },
): Promise<typeof undoBatchReturns.type> {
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
}
