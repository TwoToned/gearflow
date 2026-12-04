import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit, assertBulkSizeOk } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";

/**
 * Bulk `Exclude from ROI` / `Include in ROI` on the Equipment tab (BK-E), with a SERVER-side exact Undo.
 *
 * `excludeFromRoi` (#1249) is the ONE way a line is kept out of revenue allocation by hand. This write
 * flips it on many lines in ONE transaction: per changed line it patches the flag AND writes one
 * `recordFieldEdit` audit row (before / after of only that field, the author, the SERVER clock), then
 * recalcs each affected project once (the allocation moves the siblings' `allocatedRevenue`, an internal
 * attribution only: nothing the client sees, which is why it is not a pricing-locked field).
 *
 * The Undo takes only `{ id, auditId }` pairs and per line runs the shared `undoFieldEdit` (author only,
 * inside the server window, once via an `undo:` marker, per-field compare-and-set), then recalcs again, so
 * the allocation, a DERIVED value, returns to exactly where it was. A line that changed since stays, and is
 * NAMED in the result. No caller-supplied "restore to" value exists.
 *
 * Eligibility is the same predicate the UI uses (`canExcludeFromRoi`, src/lib/roi.ts): a model-backed,
 * non-sale, non-custom, non-container, non-sub-hire line. Convex cannot import from `src/`, so the four
 * facts it reads are listed here once; the unit test pins that they agree.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const pair = v.object({ id: v.string(), auditId: v.string() });
const MAX_ITEMS = 500;

const outcome = v.object({
  changed: v.array(pair),
  skipped: v.array(v.object({ id: v.string(), name: v.string(), reason: v.string() })),
});

/** Mirror of `canExcludeFromRoi` (src/lib/roi.ts). Exported for the parity test. */
export function lineCanExcludeFromRoi(line: Pick<Doc<"projectLineItems">, "modelId" | "type" | "isCustomItem" | "isContainerLineItem" | "subHireId">): boolean {
  return line.modelId != null && line.type !== "SALE" && line.isCustomItem !== true && line.isContainerLineItem !== true && line.subHireId == null;
}

async function loadLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems"> | null> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return line && line.organizationId === orgId ? line : null; // by_cuid is global: org-check every row
}

async function guards(ctx: MutationCtx, orgId: string, count: number, supplied: { userId: string; userName: string }) {
  if (count > MAX_ITEMS) throw new ConvexError(`Too many at once (max ${MAX_ITEMS}).`);
  await assertWritesEnabled(ctx, "lineItem");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
  await assertBulkSizeOk(ctx, count);
  return await resolveActor(ctx, supplied);
}

async function recalcEach(ctx: MutationCtx, orgId: string, projectIds: string[], now: number) {
  if (projectIds.length === 0) return;
  const rate = await resolveOrgDefaultTaxRate(ctx, orgId);
  for (const pid of projectIds) await recalcProjectTotals(ctx, pid, orgId, rate, now);
}

/** One line of the forward write: the patch + its audit row, or why it was skipped. */
async function flipOne(
  ctx: MutationCtx,
  a: { orgId: string; excluded: boolean; now: number; actor: { userId: string; userName: string } },
  it: { id: string; auditId: string },
): Promise<{ projectId: string } | { name: string; reason: string }> {
  const line = await loadLine(ctx, it.id, a.orgId);
  if (!line) return { name: it.id, reason: "not found" };
  const name = line.description ?? "Line item";
  if (!lineCanExcludeFromRoi(line)) return { name, reason: "not gear that earns ROI" };
  const next = a.excluded ? true : undefined;
  const diff = diffFields(line, { ...line, excludeFromRoi: next }, ["excludeFromRoi"]);
  if (!diff) return { name, reason: a.excluded ? "already excluded" : "already included" };
  await ctx.db.patch(line._id, { excludeFromRoi: next, updatedAt: a.now });
  await recordFieldEdit(ctx, {
    orgId: a.orgId, entityType: "lineItem", entityId: line.id, entityName: name, auditId: it.auditId, actor: a.actor, now: a.now, diff,
    summary: `${a.excluded ? "Excluded" : "Included"} ${name} ${a.excluded ? "from" : "in"} ROI`,
    links: { projectId: line.projectId },
  });
  return { projectId: line.projectId };
}

export const setRoiExclusionManyNative = mutation({
  returns: outcome,
  args: {
    ids: v.array(v.object({ id: v.string(), auditId: v.string() })),
    orgId: v.string(),
    /** `true` excludes, `false` includes again. */
    excluded: v.boolean(),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.ids.length, a.actor);
    const changed: { id: string; auditId: string }[] = [];
    const skipped: { id: string; name: string; reason: string }[] = [];
    const projects: string[] = [];
    const seen = new Set<string>();
    for (const it of a.ids) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const res = await flipOne(ctx, { ...a, actor }, it);
      if ("reason" in res) { skipped.push({ id: it.id, name: res.name, reason: res.reason }); continue; }
      changed.push(it);
      if (!projects.includes(res.projectId)) projects.push(res.projectId);
    }
    await recalcEach(ctx, a.orgId, projects, a.now);
    return { changed, skipped };
  },
});

export const undoRoiExclusionManyNative = mutation({
  returns: v.object({ restored: v.array(v.string()), kept: v.array(v.object({ id: v.string(), reason: v.string() })) }),
  args: { items: v.array(pair), orgId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.items.length, a.actor);
    const restored: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    const projects: string[] = [];
    for (const it of a.items) {
      const line = await loadLine(ctx, it.id, a.orgId);
      if (!line) { kept.push({ id: it.id, reason: "not found" }); continue; }
      try {
        await undoFieldEdit(ctx, {
          orgId: a.orgId, entityType: "lineItem", entityId: it.id, entityName: line.description ?? "Line item", auditId: it.auditId, actor, now: a.now,
          load: async () => loadLine(ctx, it.id, a.orgId),
          apply: async (doc, plan) => {
            // Only the ROI flag is restorable by this Undo, whatever the audit row holds.
            const fields = [...Object.keys(plan.set), ...plan.clear];
            if (fields.some((f) => f !== "excludeFromRoi")) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
            const patch: Record<string, unknown> = { ...plan.set, updatedAt: a.now };
            for (const f of plan.clear) patch[f] = undefined;
            await ctx.db.patch((doc as Doc<"projectLineItems">)._id, patch);
          },
        });
        restored.push(it.id);
        if (!projects.includes(line.projectId)) projects.push(line.projectId);
      } catch (e) {
        const data = (e as { data?: { message?: string } }).data;
        kept.push({ id: it.id, reason: data?.message ?? (e as Error).message });
      }
    }
    await recalcEach(ctx, a.orgId, projects, a.now);
    return { restored, kept };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Internal revenue attribution only (no client-visible money moves), exactly reversible.
  setRoiExclusionManyNative: { danger: "medium" },
  undoRoiExclusionManyNative: { danger: "medium" },
};
