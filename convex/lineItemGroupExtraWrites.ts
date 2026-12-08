import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { assertPricingUnlocked } from "./lib/projectLocks";
import { canChargeAsExtra } from "./lib/groupExtra";
import { isLineEffectivelyInternal } from "./lib/internalLineRead";

/**
 * `Charge as extra` / `Include in bundle` on a Project Group member (BK-E4, owner decision 2026-12-01).
 *
 * A priced group's bundle price is the whole charge for what is inside it. `chargeAsExtra` is the ONE way a
 * member bills its own `lineTotal` BESIDE the bundle (`convex/lib/groupExtra.ts` holds the rule every consumer
 * reads: recalc, allocation, the finance snapshot, the Equipment subtotal). It is a flag only: the extra's
 * amount is the line's own `lineTotal`, never stored twice.
 *
 * One dedicated write (`chargeAsExtra` is in `LINE_IMMUTABLE_ON_PATCH`, so `patchNative` cannot set it):
 *  - MONEY, so it is refused on a pricing-locked LIVE version, exactly like every other money edit
 *    (`assertPricingUnlocked`); a non-live version is exempt;
 *  - records ONE `recordFieldEdit` audit row (before / after of only that field, the author, the SERVER clock),
 *    then recalcs the job once (revenue, tax, allocation all move);
 *  - the Undo takes ids only, reads that row, RE-RUNS the forward gates (the lock, the line still a group
 *    member that can carry the flag), restores ONLY `chargeAsExtra`, and recalcs again.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });

async function loadLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems"> | null> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return line && line.organizationId === orgId ? line : null; // by_cuid is global: org-check every row
}

async function guards(ctx: MutationCtx, orgId: string, supplied: { userId: string; userName: string }) {
  await assertWritesEnabled(ctx, "lineItem");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
  return await resolveActor(ctx, supplied);
}

/** The forward gates, shared by the write and its Undo: the project is this org's, its pricing is not locked, the line is a member that can carry the flag. */
async function assertMayTouch(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string): Promise<void> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).first();
  if (!project || project.organizationId !== orgId) throw new ConvexError("Forbidden: project belongs to another organization.");
  assertPricingUnlocked(project, line.versionId);
  if (!canChargeAsExtra(line)) {
    throw new ConvexError({ code: "NOT_A_GROUP_MEMBER", message: "Only a gear or custom line inside a Project Group can be charged as an extra." });
  }
}

async function recalc(ctx: MutationCtx, orgId: string, projectId: string, now: number) {
  await recalcProjectTotals(ctx, projectId, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), now);
}

export const setChargeAsExtraNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string(), changed: v.boolean() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    /** `true` bills the member beside the bundle, `false` puts it back inside. */
    extra: v.boolean(),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.actor);
    const line = await loadLine(ctx, a.id, a.orgId);
    if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
    // Internal gear is never billed, so it can't bill beside a bundle (billing an extra would offer it to the client).
    if (a.extra && (await isLineEffectivelyInternal(ctx, line))) {
      throw new ConvexError({ code: "INTERNAL_OPTIONAL_CONFLICT", message: "An Internal item is never billed to the client, so it can't be charged as an extra. Make it client-facing first." });
    }
    await assertMayTouch(ctx, line, a.orgId);
    const next = a.extra ? true : undefined; // `false` is an ABSENT field: one representation of "off"
    const diff = diffFields(line, { ...line, chargeAsExtra: next }, ["chargeAsExtra"]);
    if (!diff) return { id: line.id, auditId: a.auditId, changed: false };

    const name = line.description ?? "Line item";
    await ctx.db.patch(line._id, { chargeAsExtra: next, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: "lineItem", entityId: line.id, entityName: name, auditId: a.auditId, actor, now: a.now, diff,
      summary: a.extra ? `Charged ${name} as an extra beside its group's price` : `Put ${name} back inside its group's price`,
      links: { projectId: line.projectId },
    });
    await recalc(ctx, a.orgId, line.projectId, a.now);
    return { id: line.id, auditId: a.auditId, changed: true };
  },
});

export const undoChargeAsExtraNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.actor);
    const line = await loadLine(ctx, a.id, a.orgId);
    if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "That record no longer exists." });
    // The forward write's own gates, re-run: an Undo must never move money the forward write could not.
    await assertMayTouch(ctx, line, a.orgId);
    await undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: "lineItem", entityId: a.id, entityName: line.description ?? "Line item", auditId: a.forwardAuditId, actor, now: a.now,
      load: async () => loadLine(ctx, a.id, a.orgId),
      apply: async (doc, plan) => {
        // Only the flag is restorable by this Undo, whatever the audit row holds.
        const fields = [...Object.keys(plan.set), ...plan.clear];
        if (fields.length === 0 || fields.some((f) => f !== "chargeAsExtra")) {
          throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
        }
        const patch: Record<string, unknown> = { ...plan.set, updatedAt: a.now };
        for (const f of plan.clear) patch[f] = undefined;
        await ctx.db.patch((doc as Doc<"projectLineItems">)._id, patch);
      },
    });
    await recalc(ctx, a.orgId, line.projectId, a.now);
    return { id: line.id };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Moves client-visible money (an extra bills beside the bundle), recalculates the job, exactly reversible.
  setChargeAsExtraNative: { danger: "medium" },
  undoChargeAsExtraNative: { danger: "medium" },
};
