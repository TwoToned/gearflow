import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { requireOrgPermission, requireOrgReadFor, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertAuditIdFree } from "./lib/audit";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { claimRowOpUndo, recordRowOp } from "./lib/rowOpUndo";
import {
  isCustomJobTypeKey, jobTypeLabelProblem, MAX_JOB_TYPE_ROWS, normaliseJobTypeLabel, type JobType,
} from "./lib/jobTypes";
import { loadJobTypeRow, loadJobTypeRows, loadJobTypes } from "./lib/jobTypesRead";

/**
 * Settings → Operations → Job types: add, rename and remove the types a job is given (FEATUREDOCS/10).
 *
 *  - **Read** (`list`): the org's whole list (removed types included, flagged), behind `project` read, because
 *    every job surface prints the labels.
 *  - **Add** (`createNative`): a `custom_<cuid>` type. Its Undo (`undoCreateNative`, ids only) deletes the row
 *    only while it is exactly as added and nothing uses it (no job or template, no paperwork rule, not the
 *    WooCommerce default), else it refuses and changes nothing.
 *  - **Rename / Remove / Restore** (`updateNative`): one write over `label` / `archived` with ONE audit row
 *    (`recordFieldEdit`); `undoUpdateNative` is the exact `undoFieldEdit` reverse. Remove is an archive: jobs that
 *    have the type keep it. The last type in the list can't be removed.
 *
 * All writes are behind `orgSettings:update`. Which type a JOB may be given is decided by
 * `assertJobTypeAssignable` (`lib/jobTypesRead.ts`) in the project writes, never here.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const ENTITY = "jobType";
const FIELDS = ["label", "archived"] as const;

const refuse = (code: string, message: string) => new ConvexError({ code, message });

async function gate(ctx: MutationCtx, orgId: string, suppliedActor: { userId: string; userName: string }) {
  await assertWritesEnabled(ctx, "orgSettings");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "orgSettings", "update");
  return resolveActor(ctx, suppliedActor);
}

/** A label the forward gate would accept, or a coded refusal. */
function checkedLabel(raw: string, types: readonly JobType[], selfKey?: string): string {
  const label = normaliseJobTypeLabel(raw);
  const problem = jobTypeLabelProblem(label, types, selfKey);
  if (problem) throw refuse("INVALID_FIELD", problem);
  return label;
}

/** The type as the edit sees it: the resolved label and a plain boolean `archived`. */
function viewOf(t: JobType, orgId: string) {
  return { organizationId: orgId, label: t.label, archived: t.archived };
}

/**
 * Write the resolved `label` / `archived` for one key (insert the override row for a built-in on its first
 * change). `archived: false` is stored as an absent field, so "in the list" has one representation.
 */
async function writeType(ctx: MutationCtx, orgId: string, key: string, next: { label: string; archived: boolean }, now: number) {
  const row = await loadJobTypeRow(ctx, orgId, key);
  if (row) {
    await ctx.db.patch(row._id, { label: next.label, archived: next.archived ? true : undefined, updatedAt: now });
    return;
  }
  const rows = await loadJobTypeRows(ctx, orgId);
  if (rows.length >= MAX_JOB_TYPE_ROWS) throw refuse("LIMIT_REACHED", "This organization has too many job type changes.");
  await ctx.db.insert("jobTypes", {
    organizationId: orgId, key, label: next.label, ...(next.archived ? { archived: true } : {}), createdAt: now, updatedAt: now,
  });
}

function assertOneLeft(types: readonly JobType[], key: string, archived: boolean) {
  if (archived && !types.some((t) => t.key !== key && !t.archived)) {
    throw refuse("LAST_JOB_TYPE", "Keep at least one job type in the list.");
  }
}

/** What an edit leaves. A restored type must not clash with one added under the same name while it was removed. */
function nextTypeState(current: JobType, types: readonly JobType[], a: { key: string; label?: string; archived?: boolean }) {
  const archived = a.archived ?? current.archived;
  const recheck = a.label !== undefined || (current.archived && !archived);
  return { label: recheck ? checkedLabel(a.label ?? current.label, types, a.key) : current.label, archived };
}

function editSummary(current: JobType, next: { label: string; archived: boolean }): string {
  if (next.archived && !current.archived) return `Removed the job type ${current.label}`;
  if (!next.archived && current.archived) return `Restored the job type ${next.label}`;
  return `Renamed the job type ${current.label} to ${next.label}`;
}

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    return loadJobTypes(ctx, orgId);
  },
});

export const createNative = mutation({
  returns: v.object({ key: v.string() }),
  args: { orgId: v.string(), key: v.string(), label: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    const actor = await gate(ctx, a.orgId, a.actor);
    if (!isCustomJobTypeKey(a.key)) throw refuse("INVALID_FIELD", "That isn't a valid job type key.");
    if (await loadJobTypeRow(ctx, a.orgId, a.key)) throw refuse("INVALID_FIELD", "That job type key is already in use.");
    const rows = await loadJobTypeRows(ctx, a.orgId);
    if (rows.length >= MAX_JOB_TYPE_ROWS) throw refuse("LIMIT_REACHED", `An organization can have at most ${MAX_JOB_TYPE_ROWS} job type changes.`);
    const label = checkedLabel(a.label, await loadJobTypes(ctx, a.orgId));
    await assertAuditIdFree(ctx, a.auditId);

    await ctx.db.insert("jobTypes", { organizationId: a.orgId, key: a.key, label, createdAt: a.now, updatedAt: a.now });
    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: a.key, entityName: label, auditId: a.auditId, actor, now: a.now,
      summary: `Added the job type ${label}`, action: "CREATE", op: { op: "add", table: "jobTypes", rowId: a.key, snapshot: { label } },
    });
    return { key: a.key };
  },
});

/** Anything that still points at a type, in words (`null` = nothing does). */
async function typeInUse(ctx: MutationCtx, orgId: string, key: string): Promise<string | null> {
  const job = await ctx.db
    .query("projects")
    .withIndex("by_organizationId_type", (q) => q.eq("organizationId", orgId).eq("type", key))
    .first();
  if (job) return job.isTemplate ? "a template uses it" : "a job uses it";
  const paperwork = await ctx.db
    .query("jobTypePaperwork")
    .withIndex("by_organizationId_projectType", (q) => q.eq("organizationId", orgId).eq("projectType", key))
    .first();
  if (paperwork) return "it has a paperwork rule";
  const woo = await ctx.db.query("wooCommerceIntegrations").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).take(10);
  if (woo.some((w) => w.organizationId === orgId && w.defaultProjectType === key)) return "it is the WooCommerce default";
  return null;
}

export const undoCreateNative = mutation({
  returns: v.object({ key: v.string() }),
  args: { orgId: v.string(), key: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await gate(ctx, a.orgId, a.actor);
    const row = await loadJobTypeRow(ctx, a.orgId, a.key);
    const name = row?.label ?? "job type";
    const op = await claimRowOpUndo(ctx, { orgId: a.orgId, entityType: ENTITY, entityId: a.key, entityName: name, auditId: a.auditId, actor, now: a.now, table: "jobTypes" });
    if (!row) throw refuse("NOT_FOUND", "That job type no longer exists.");
    // Exactly as the add left it: the same name (recorded in the add's own audit row) and still in the list.
    if (op.rowId !== a.key || row.label !== op.snapshot?.label || row.archived) throw refuse("CHANGED_SINCE", `Can't undo: ${name} was changed since.`);
    const use = await typeInUse(ctx, a.orgId, a.key);
    if (use) throw refuse("IN_USE", `Can't undo: ${use}. Remove it instead.`);
    await ctx.db.delete(row._id);
    return { key: a.key };
  },
});

export const updateNative = mutation({
  returns: v.object({ key: v.string(), changed: v.boolean() }),
  args: {
    orgId: v.string(), key: v.string(), label: v.optional(v.string()), archived: v.optional(v.boolean()),
    actor: actorValidator, auditId: v.string(), now: v.number(),
  },
  handler: async (ctx, a) => {
    const actor = await gate(ctx, a.orgId, a.actor);
    const types = await loadJobTypes(ctx, a.orgId);
    const current = types.find((t) => t.key === a.key);
    if (!current) throw refuse("NOT_FOUND", "That job type isn't in this organization's list.");
    const next = nextTypeState(current, types, a);
    assertOneLeft(types, a.key, next.archived);

    const diff = diffFields(viewOf(current, a.orgId), next, FIELDS);
    if (!diff) return { key: a.key, changed: false };
    await writeType(ctx, a.orgId, a.key, next, a.now);
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: a.key, entityName: next.label, auditId: a.auditId, actor,
      summary: editSummary(current, next), diff, now: a.now,
    });
    return { key: a.key, changed: true };
  },
});

export const undoUpdateNative = mutation({
  returns: v.object({ key: v.string() }),
  args: { orgId: v.string(), key: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await gate(ctx, a.orgId, a.actor);
    const types = await loadJobTypes(ctx, a.orgId);
    const current = types.find((t) => t.key === a.key);
    await undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: a.key, entityName: current?.label ?? "job type", auditId: a.auditId, actor, now: a.now,
      load: async () => (current ? viewOf(current, a.orgId) : null),
      apply: async (doc, plan) => {
        // Only `label` / `archived` are ever restored, and only to values the forward gate would accept now.
        const fields = [...Object.keys(plan.set), ...plan.clear];
        if (fields.some((f) => !(FIELDS as readonly string[]).includes(f))) throw refuse("NOT_UNDOABLE", "This change can't be undone.");
        const archived = typeof plan.set.archived === "boolean" ? plan.set.archived : doc.archived;
        const rawLabel = typeof plan.set.label === "string" ? plan.set.label : doc.label;
        const label = archived ? normaliseJobTypeLabel(rawLabel) : checkedLabel(rawLabel, types, a.key);
        assertOneLeft(types, a.key, archived);
        await writeType(ctx, a.orgId, a.key, { label, archived }, a.now);
      },
    });
    return { key: a.key };
  },
});

export const agentOps: AgentOpsAnnotations = {
  list: { summary: "List the organization's job types (key, label, removed flag). A job stores the key in `type`.", danger: "low", mcpTier: 3 },
  createNative: { summary: "Add a job type (key `custom_<cuid>`). Exactly undoable by its audit id while nothing uses it.", danger: "low" },
  undoCreateNative: { summary: "Exactly undo a recent job type add by its audit id (refuses if it changed or anything uses it).", danger: "high" },
  updateNative: { summary: "Rename, remove (archive) or restore a job type. Jobs that have a removed type keep it. Exactly undoable by its audit id.", danger: "medium" },
  undoUpdateNative: { summary: "Exactly undo a recent job type rename / remove / restore by its audit id (refuses if it changed since).", danger: "high" },
};
