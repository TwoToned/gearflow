import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree } from "./lib/audit";
import { diffFields, recordFieldEdit, undoFieldEdit, sameValue, type FieldValue } from "./lib/fieldEditUndo";
import { claimRowOpUndo, recordRowOp } from "./lib/rowOpUndo";
import { deleteCommentsAndMarkersForTarget } from "./lib/commentCleanup";
import { resolveWriteVersionId } from "./lib/versionScope";
import { checkTextLineText, isTextLine, TEXT_LINE_TYPE } from "./lib/textLine";

/**
 * Text lines (FEATUREDOCS/10 "Text lines"): the ONE writer of a `projectLineItems` row with `type: "TEXT"`.
 * What a text line is, and why it never counts as money, stock or warehouse work: convex/lib/textLine.ts.
 *
 * Every write is structural (words and placement, never money), so none is pricing-lock gated, none recalcs,
 * and each has an EXACT Undo that takes ids only:
 *  - add:    `recordRowOp` (op `add`, the words + placement it was created with); `undoAddTextLineNative`
 *            deletes the line only while it still holds exactly those words in exactly that place;
 *  - edit:   `recordFieldEdit` (before / after of `description` only); `undoEditTextLineNative` via
 *            `undoFieldEdit` (compare-and-set: refuses if the words changed since);
 *  - remove: `recordRowOp` (op `remove`, the whole row as it was); `undoRemoveTextLineNative` re-inserts that row
 *            under its own id, refusing if the id is taken or its category / group / version is gone.
 * Moving and reordering a text line use the ordinary line moves (`moveLineItemNative`, `reorderNative`):
 * placement is the same for every line.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const ENTITY = "lineItem";
const TABLE = "projectLineItems";

async function requireOrgTextLineWriter(ctx: MutationCtx, orgId: string, supplied: { userId: string; userName: string }) {
  await assertWritesEnabled(ctx, "lineItem");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
  return resolveActor(ctx, supplied);
}

/** A line by cuid, org-checked (`by_cuid` is global). */
async function loadLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems"> | null> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return line && line.organizationId === orgId ? line : null;
}

async function loadTextLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems">> {
  const line = await loadLine(ctx, id, orgId);
  if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This text line was deleted by someone else. Refresh the page." });
  if (!isTextLine(line)) throw new ConvexError({ code: "NOT_TEXT_LINE", message: "That line is not a text line." });
  return line;
}

async function requireProject(ctx: MutationCtx, projectId: string, orgId: string): Promise<Doc<"projects">> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Job not found." });
  return project;
}

/**
 * A text line's category / group must be this org's, this job's and on the SAME version the line lands on
 * (`by_cuid` is global, so a caller could otherwise hang a line off another tenant's or another version's row).
 */
async function assertPlacement(
  ctx: MutationCtx,
  a: { orgId: string; projectId: string; versionId: string; categoryId?: string; groupId?: string },
): Promise<void> {
  const owns = (row: { organizationId: string; projectId: string; versionId?: string } | null) =>
    !!row && row.organizationId === a.orgId && row.projectId === a.projectId && row.versionId === a.versionId;
  if (a.categoryId) {
    const cat = await ctx.db.query("projectCategories").withIndex("by_cuid", (q) => q.eq("id", a.categoryId!)).first();
    if (!owns(cat)) throw new ConvexError({ code: "PLACEMENT_GONE", message: "That category is no longer on this version of the job." });
  }
  if (a.groupId) {
    const group = await ctx.db.query("projectGroups").withIndex("by_cuid", (q) => q.eq("id", a.groupId!)).first();
    if (!owns(group)) throw new ConvexError({ code: "PLACEMENT_GONE", message: "That group is no longer on this version of the job." });
  }
}

/** The end of the version's line order (same rule as every other add). */
async function nextSortOrder(ctx: MutationCtx, orgId: string, versionId: string): Promise<number> {
  const top = await ctx.db
    .query("projectLineItems")
    .withIndex("by_versionId_sortOrder", (q) => q.eq("versionId", versionId))
    .order("desc")
    .first();
  return ((top && top.organizationId === orgId ? top.sortOrder : undefined) ?? -1) + 1;
}

function checkedText(raw: string): string {
  const r = checkTextLineText(raw);
  if (!r.ok) throw new ConvexError({ code: "INVALID_TEXT", message: r.message });
  return r.value;
}

/** The words and the place: what an add's Undo requires to be untouched. */
const PLACE_FIELDS = ["description", "categoryId", "groupId"] as const;

function placeOf(line: Record<string, unknown>): Record<string, FieldValue> {
  return Object.fromEntries(PLACE_FIELDS.map((f) => [f, (line[f] ?? null) as FieldValue]));
}

const entityName = (text: string | undefined) => (text && text.length > 60 ? `${text.slice(0, 57)}…` : text || "Text line");

// ─── add ─────────────────────────────────────────────────────────────────────

export const addTextLineNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string() }),
  args: {
    id: v.string(),
    orgId: v.string(),
    projectId: v.string(),
    // The version the line lands on; absent = live (same shape as every add).
    versionId: v.optional(v.string()),
    text: v.string(),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const text = checkedText(a.text);
    const project = await requireProject(ctx, a.projectId, a.orgId);
    const versionId = await resolveWriteVersionId(ctx, project, a.versionId);
    await assertPlacement(ctx, { orgId: a.orgId, projectId: a.projectId, versionId, categoryId: a.categoryId, groupId: a.groupId });
    // A reused client id would break `.first()` reads by cuid (the index is global and non-unique).
    if (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.id)).first()) {
      throw new ConvexError("Line item already exists");
    }
    await assertAuditIdFree(ctx, a.auditId);

    const row = {
      id: a.id,
      organizationId: a.orgId,
      projectId: a.projectId,
      versionId,
      lineageId: a.id,
      type: TEXT_LINE_TYPE,
      description: text,
      ...(a.categoryId ? { categoryId: a.categoryId } : {}),
      ...(a.groupId ? { groupId: a.groupId } : {}),
      sortOrder: await nextSortOrder(ctx, a.orgId, versionId),
      createdAt: a.now,
      updatedAt: a.now,
    };
    await ctx.db.insert("projectLineItems", row);
    await recordRowOp(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: entityName(text),
      auditId: a.auditId,
      actor,
      now: a.now,
      action: "CREATE",
      summary: "Added a text line",
      projectId: a.projectId,
      // For an add the snapshot is what the line was created with: the Undo deletes it only while it is untouched.
      op: { op: "add", table: TABLE, rowId: a.id, snapshot: placeOf(row) },
    });
    return { id: a.id, auditId: a.auditId };
  },
});

export const undoAddTextLineNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const line = await loadTextLine(ctx, a.id, a.orgId);
    const op = await claimRowOpUndo(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: entityName(line.description),
      auditId: a.auditId,
      actor,
      now: a.now,
      table: TABLE,
    });
    if (op.op !== "add" || op.rowId !== a.id || !op.snapshot) {
      throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
    }
    const moved = PLACE_FIELDS.filter((f) => !sameValue(line[f], op.snapshot![f]));
    if (moved.length > 0) {
      throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: the text line was edited or moved since.", fields: moved });
    }
    await deleteLineAndSlot(ctx, line, a.orgId);
    return { ok: true };
  },
});

/** Delete a text line, its comment threads / markers and its category slot (it has no units or children). */
export async function deleteLineAndSlot(ctx: MutationCtx, line: Doc<"projectLineItems">, orgId: string): Promise<void> {
  const slots = await ctx.db
    // VERSION-SCOPE: safe — categorySlots has no versionId of its own; reached through this one line's id.
    .query("categorySlots")
    .withIndex("by_lineItemId", (q) => q.eq("lineItemId", line.id))
    // A line holds one slot; the cap bounds the read and fails closed rather than leave slots behind.
    .take(9);
  if (slots.length > 8) throw new ConvexError({ code: "UNEXPECTED_STATE", message: "This line has more category slots than expected; nothing was deleted." });
  for (const s of slots) await ctx.db.delete(s._id);
  await deleteCommentsAndMarkersForTarget(ctx, orgId, line.id);
  await ctx.db.delete(line._id);
}

// ─── edit ────────────────────────────────────────────────────────────────────

export const editTextLineNative = mutation({
  returns: v.object({ changed: v.boolean(), auditId: v.union(v.string(), v.null()) }),
  args: { orgId: v.string(), id: v.string(), text: v.string(), now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const text = checkedText(a.text);
    const line = await loadTextLine(ctx, a.id, a.orgId);
    const diff = diffFields(line, { ...line, description: text }, ["description"]);
    if (!diff) return { changed: false, auditId: null };
    await ctx.db.patch(line._id, { description: text, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: entityName(text),
      auditId: a.auditId,
      actor,
      summary: "Edited a text line",
      diff,
      now: a.now,
      links: { projectId: line.projectId },
    });
    return { changed: true, auditId: a.auditId };
  },
});

export const undoEditTextLineNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const line = await loadTextLine(ctx, a.id, a.orgId);
    await undoFieldEdit(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: entityName(line.description),
      auditId: a.auditId,
      actor,
      now: a.now,
      load: async () => loadTextLine(ctx, a.id, a.orgId),
      apply: async (doc, plan) => {
        // A text line's words are never blank: an Undo only ever restores the words it had before.
        if (plan.clear.includes("description") || typeof plan.set.description !== "string") {
          throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
        }
        await ctx.db.patch(doc._id, { description: plan.set.description, updatedAt: a.now });
      },
    });
    return { ok: true };
  },
});

// ─── remove ──────────────────────────────────────────────────────────────────

/** The stored row minus Convex's own system fields: what a remove's Undo re-inserts. */
function rowSnapshot(line: Doc<"projectLineItems">): Record<string, FieldValue> {
  const { _id, _creationTime, ...rest } = line;
  void _id;
  void _creationTime;
  return rest as unknown as Record<string, FieldValue>;
}

export const removeTextLineNative = mutation({
  returns: v.object({ projectId: v.string(), auditId: v.string() }),
  args: { orgId: v.string(), id: v.string(), now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const line = await loadTextLine(ctx, a.id, a.orgId);
    await assertAuditIdFree(ctx, a.auditId);
    const snapshot = rowSnapshot(line);
    await deleteLineAndSlot(ctx, line, a.orgId);
    await recordRowOp(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: entityName(line.description),
      auditId: a.auditId,
      actor,
      now: a.now,
      action: "DELETE",
      summary: "Removed a text line",
      projectId: line.projectId,
      op: { op: "remove", table: TABLE, rowId: a.id, snapshot },
    });
    return { projectId: line.projectId, auditId: a.auditId };
  },
});

/** The fields of a removed text line the Undo re-inserts, read back from its snapshot (nothing else is trusted). */
function textRowFromSnapshot(s: Record<string, FieldValue>, orgId: string): Omit<Doc<"projectLineItems">, "_id" | "_creationTime"> {
  const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : undefined);
  const num = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : undefined);
  const id = str("id");
  const projectId = str("projectId");
  if (!id || !projectId || s.organizationId !== orgId || s.type !== TEXT_LINE_TYPE) {
    throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  }
  const out: Record<string, unknown> = {
    id,
    organizationId: orgId,
    projectId,
    type: TEXT_LINE_TYPE,
    description: str("description"),
    versionId: str("versionId"),
    lineageId: str("lineageId"),
    categoryId: str("categoryId"),
    groupId: str("groupId"),
    sortOrder: num("sortOrder"),
    createdAt: num("createdAt"),
    updatedAt: num("updatedAt"),
  };
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out as Omit<Doc<"projectLineItems">, "_id" | "_creationTime">;
}

export const undoRemoveTextLineNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await requireOrgTextLineWriter(ctx, a.orgId, a.actor);
    const op = await claimRowOpUndo(ctx, {
      orgId: a.orgId,
      entityType: ENTITY,
      entityId: a.id,
      entityName: "Text line",
      auditId: a.auditId,
      actor,
      now: a.now,
      table: TABLE,
    });
    if (op.op !== "remove" || op.rowId !== a.id || !op.snapshot) {
      throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
    }
    const row = textRowFromSnapshot(op.snapshot, a.orgId);
    if (await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", row.id)).first()) {
      throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: that text line is already back." });
    }
    await requireProject(ctx, row.projectId, a.orgId);
    if (row.versionId) {
      const version = await ctx.db.query("projectVersions").withIndex("by_cuid", (q) => q.eq("id", row.versionId!)).first();
      if (!version || version.organizationId !== a.orgId || version.projectId !== row.projectId) {
        throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: that version of the job is gone." });
      }
      await assertPlacement(ctx, { orgId: a.orgId, projectId: row.projectId, versionId: row.versionId, categoryId: row.categoryId, groupId: row.groupId });
    }
    await ctx.db.insert("projectLineItems", { ...row, updatedAt: a.now });
    return { ok: true };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Words and placement only: no money, stock or warehouse effect, each with an exact Undo.
  addTextLineNative: { danger: "low" },
  undoAddTextLineNative: { danger: "low" },
  editTextLineNative: { danger: "low" },
  undoEditTextLineNative: { danger: "low" },
  // A delete (the agent policy classes every delete high, so the API asks for confirm), exactly reversible.
  removeTextLineNative: { danger: "high" },
  undoRemoveTextLineNative: { danger: "low" },
};
