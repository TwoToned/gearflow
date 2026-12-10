import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { callerMayRead, requireOrgPermission, requireOrgReadFor, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { canonicalCategories, PAPERWORK_CATEGORIES } from "./lib/jobPaperwork";
import * as enums from "./lib/validators";
import { assertJobTypeKnown } from "./lib/jobTypesRead";
import { jobTypeLabel } from "./lib/jobTypes";

/**
 * Settings → Operations → Job paperwork (owner decision 2026-12-02): which FILE categories each job type
 * requires on file. One row per (org, job type); an absent row means no requirement.
 *
 *  - **Read** (`list`) is the settings page's list, behind `orgSettings:read`.
 *  - **Write** (`setNative`) replaces ONE type's category list, behind `orgSettings:update`, and records ONE
 *    audit row (`recordFieldEdit`: the before/after of `categories`, the author and the server clock).
 *  - **Undo** (`undoSetNative`) takes ids only (`projectType` + `auditId`), re-runs the forward gates and
 *    refuses unless: same org and type, the author, inside the server window, once, and `categories` still
 *    equals what the forward write left (`undoFieldEdit`). It restores `categories` and nothing else.
 *
 * The readiness row that uses the list is DERIVED in `projectReadiness.forProject`; nothing about a job is
 * stored here.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const FIELDS = ["categories"] as const;
const ENTITY = "jobTypePaperwork";

const refuse = (code: string, message: string) => new ConvexError({ code, message });
const typeWords = (projectType: string) => jobTypeLabel(projectType)?.toLowerCase() ?? "job type";

async function loadRow(ctx: MutationCtx, orgId: string, projectType: string): Promise<Doc<"jobTypePaperwork"> | null> {
  const row = await ctx.db
    .query("jobTypePaperwork")
    .withIndex("by_organizationId_projectType", (q) => q.eq("organizationId", orgId).eq("projectType", projectType))
    .first();
  return row && row.organizationId === orgId ? row : null;
}

/** Server-side mirror of the Zod bounds: only the allow-listed categories, none repeated. */
function assertCategories(input: readonly string[]) {
  if (input.length > PAPERWORK_CATEGORIES.length * 2) throw refuse("INVALID_FIELD", "Too many categories.");
  const { ok, rejected } = canonicalCategories(input);
  if (rejected.length > 0) throw refuse("INVALID_FIELD", `${rejected.join(", ")} can't be a required category.`);
  return ok;
}

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "orgSettings");
    if (!(await callerMayRead(ctx, orgId, "orgSettings"))) return [];
    const rows = await ctx.db.query("jobTypePaperwork").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).take(50);
    return rows.map((r) => ({ projectType: r.projectType, categories: r.categories }));
  },
});

export const setNative = mutation({
  returns: v.object({ projectType: v.string(), changed: v.boolean() }),
  args: { orgId: v.string(), projectType: enums.ProjectType, categories: v.array(enums.ProjectMediaType), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "orgSettings");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "orgSettings", "update");
    const actor = await resolveActor(ctx, a.actor);
    const next = assertCategories(a.categories);
    await assertJobTypeKnown(ctx, a.orgId, a.projectType);
    const row = await loadRow(ctx, a.orgId, a.projectType);

    const diff = diffFields({ categories: row?.categories ?? [] }, { categories: next }, FIELDS);
    if (!diff) return { projectType: a.projectType, changed: false };

    if (row) await ctx.db.patch(row._id, { categories: next, updatedAt: a.now });
    else await ctx.db.insert("jobTypePaperwork", { organizationId: a.orgId, projectType: a.projectType, categories: next, createdAt: a.now, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: a.projectType, entityName: `${typeWords(a.projectType)} paperwork`,
      auditId: a.auditId, actor, summary: `Changed the paperwork required for ${typeWords(a.projectType)} jobs`, diff, now: a.now,
    });
    return { projectType: a.projectType, changed: true };
  },
});

export const undoSetNative = mutation({
  returns: v.object({ projectType: v.string() }),
  args: { orgId: v.string(), projectType: enums.ProjectType, auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "orgSettings");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "orgSettings", "update");
    const actor = await resolveActor(ctx, a.actor);
    const row = await loadRow(ctx, a.orgId, a.projectType);
    await undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: a.projectType, entityName: `${typeWords(a.projectType)} paperwork`, auditId: a.auditId, actor, now: a.now,
      load: async () => (row as (Record<string, unknown> & Doc<"jobTypePaperwork">) | null),
      apply: async (doc, plan) => {
        // Only `categories` is ever restored, and only to values the forward gate would have accepted.
        const fields = [...Object.keys(plan.set), ...plan.clear];
        if (fields.some((f) => !(FIELDS as readonly string[]).includes(f))) throw refuse("NOT_UNDOABLE", "This change can't be undone.");
        const restored = Array.isArray(plan.set.categories) ? assertCategories(plan.set.categories as string[]) : [];
        await ctx.db.patch(doc._id, { categories: restored, updatedAt: a.now });
      },
    });
    return { projectType: a.projectType };
  },
});

export const agentOps: AgentOpsAnnotations = {
  list: { summary: "List the file categories each job type requires on file before a job reads as paperwork-ready.", danger: "low", mcpTier: 3 },
  setNative: { summary: "Set the file categories one job type requires on file (replaces that type's list). Exactly undoable by its audit id.", danger: "medium" },
  undoSetNative: { summary: "Exactly undo a recent job-paperwork change by its audit id (refuses if the list changed since).", danger: "high" },
};
