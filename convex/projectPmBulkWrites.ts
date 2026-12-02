import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertMemberInOrg } from "./lib/orgRef";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";

/**
 * Jobs list bulk `Assign PM…` (list-pages run 2): ONE write over the job PM field
 * (`projects.projectManagerId`), with an exact server-side Undo built on `fieldEditUndo`.
 *
 * The forward write is one transaction. Per changed job it patches the PM and writes one
 * `recordFieldEdit` audit row whose snapshot holds ONLY `projectManagerId` (before / after), the
 * author and the SERVER clock. The Undo takes `{ id, auditId }` pairs and nothing else: per job it
 * runs the shared `undoFieldEdit` (author only, inside the server window, once via the `undo:`
 * marker, per-field compare-and-set so a later PM change by anyone is never clobbered) and refuses
 * any audit row whose snapshot touched a field other than the PM. A job that changed since stays
 * as it is and is NAMED in the result. Templates and jobs of another org are skipped and named,
 * never thrown. The new PM must be a member of this org (`assertMemberInOrg`); a blank `managerId`
 * clears the PM.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const pair = v.object({ id: v.string(), auditId: v.string() });
const MAX_ITEMS = 500;
const FIELD = "projectManagerId";

const outcome = v.object({
  changed: v.array(pair),
  skipped: v.array(v.object({ id: v.string(), name: v.string(), reason: v.string() })),
});

async function guards(ctx: MutationCtx, orgId: string, count: number, actor: { userId: string; userName: string }) {
  if (count > MAX_ITEMS) throw new ConvexError(`Too many at once (max ${MAX_ITEMS}).`);
  await assertWritesEnabled(ctx, "project");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "project", "update");
  await assertBulkSizeOk(ctx, count);
  return await resolveActor(ctx, actor);
}

async function loadJob(ctx: MutationCtx, id: string, orgId: string) {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return p && p.organizationId === orgId ? p : null; // by_cuid is global: org-check every row
}

export const assignManagerManyNative = mutation({
  args: {
    orgId: v.string(),
    items: v.array(pair),
    /** An org member's user id; omitted clears the PM. */
    managerId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
  },
  returns: outcome,
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.items.length, a.actor);
    if (a.managerId) await assertMemberInOrg(ctx, a.orgId, a.managerId);
    const out: typeof outcome.type = { changed: [], skipped: [] };
    const seen = new Set<string>();
    for (const it of a.items) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const p = await loadJob(ctx, it.id, a.orgId);
      if (!p) { out.skipped.push({ id: it.id, name: it.id, reason: "not found" }); continue; }
      if (p.isTemplate) { out.skipped.push({ id: it.id, name: p.name, reason: "is a template" }); continue; }
      const diff = diffFields(p, { ...p, [FIELD]: a.managerId }, [FIELD]);
      if (!diff) { out.skipped.push({ id: it.id, name: p.name, reason: "already has that PM" }); continue; }
      await ctx.db.patch(p._id, { [FIELD]: a.managerId, updatedAt: a.now });
      await recordFieldEdit(ctx, {
        orgId: a.orgId, entityType: "project", entityId: p.id, entityName: p.name, auditId: it.auditId, actor, now: a.now, diff,
        summary: a.managerId ? "Assigned a project manager" : "Cleared the project manager",
        links: { projectId: p.id },
      });
      out.changed.push(it);
    }
    return out;
  },
});

/** Ids only: reverses exactly what `assignManagerManyNative` recorded, job by job, naming any that moved on. */
export const undoAssignManagerManyNative = mutation({
  args: { orgId: v.string(), items: v.array(pair), now: v.number(), actor: actorValidator },
  returns: v.object({
    restored: v.array(v.string()),
    kept: v.array(v.object({ id: v.string(), name: v.string(), reason: v.string() })),
  }),
  handler: async (ctx, a) => {
    const actor = await guards(ctx, a.orgId, a.items.length, a.actor);
    const restored: string[] = [];
    const kept: { id: string; name: string; reason: string }[] = [];
    for (const it of a.items) {
      const p = await loadJob(ctx, it.id, a.orgId);
      if (!p || p.isTemplate) { kept.push({ id: it.id, name: p?.name ?? it.id, reason: "not found" }); continue; }
      try {
        await undoFieldEdit(ctx, {
          orgId: a.orgId, entityType: "project", entityId: p.id, entityName: p.name, auditId: it.auditId, actor, now: a.now,
          load: async () => loadJob(ctx, it.id, a.orgId),
          apply: async (doc, plan) => {
            // Re-run the forward path's own gate: the audit row may restore the PM field and nothing else.
            const touched = [...Object.keys(plan.set), ...plan.clear];
            if (touched.some((f) => f !== FIELD)) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
            const prior = plan.set[FIELD];
            if (typeof prior === "string") await assertMemberInOrg(ctx, a.orgId, prior);
            await ctx.db.patch(doc._id, { [FIELD]: typeof prior === "string" ? prior : undefined, updatedAt: a.now });
          },
        });
        restored.push(it.id);
      } catch (e) {
        const data = (e as { data?: { message?: string } | string }).data;
        kept.push({ id: it.id, name: p.name, reason: (typeof data === "object" ? data?.message : data) ?? "changed since" });
      }
    }
    return { restored, kept };
  },
});

export const agentOps: AgentOpsAnnotations = {
  assignManagerManyNative: { summary: "Set the project manager (an org member, or none) on several jobs; returns the changed ids with their audit ids for Undo.", danger: "medium" },
  undoAssignManagerManyNative: { summary: "Reverse an assignManagerManyNative from its audit ids; keeps (and names) any job whose PM changed since.", danger: "medium" },
};
