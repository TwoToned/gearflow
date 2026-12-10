import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import type { Actor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertAuditIdFree } from "./lib/audit";
import { assertStrLen, assertNumRange } from "./lib/fieldGuards";
import { assertRefInOrg } from "./lib/orgRef";
import { AccessoryInclusion } from "./lib/validators";
import { diffFields, recordFieldEdit, undoFieldEdit, readSnapshot, type FieldValue } from "./lib/fieldEditUndo";
import { recordRowOp, claimRowOpUndo, type RowOp } from "./lib/rowOpUndo";

/**
 * Native KIT-ACCESSORY writes: Default/Optional extras a kit ships with, chosen per job the
 * way model accessories are. Gate `kit:update`; every row is org-checked (`by_cuid` is global).
 * Mirrors `src/lib/validations/kit-accessory.ts` (1-999 whole units, name <= 120, notes <= 500).
 *
 * Every write is audited under the KIT (entityType "kit", entityId = kitId) and has ONE exact
 * Undo, `undoNative` (ids only): add -> removes the row while it is exactly as added; remove ->
 * re-creates the row from its own audit snapshot; update -> `fieldEditUndo`. Each refuses, changing
 * nothing, unless it is the author, inside the server window, once, and nothing moved since.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const TABLE = "kitAccessories";
const MAX_PER_KIT = 200;
const MAX_QTY = 999;
const EDITABLE = ["quantity", "inclusion", "notes"] as const;

type Row = Doc<"kitAccessories">;
type RowFields = Omit<Row, "_id" | "_creationTime">;

const invalid = (message: string) => new ConvexError({ code: "KIT_ACCESSORY_INVALID", message });
const changed = (message: string) => new ConvexError({ code: "KIT_ACCESSORY_CHANGED", message });

function assertBounds(f: { name?: string; quantity?: number; notes?: string }): void {
  assertStrLen(f.name, "name", { min: 1, max: 120 });
  assertNumRange(f.quantity, "quantity", { min: 1, max: MAX_QTY, integer: true });
  assertStrLen(f.notes, "notes", { max: 500 });
}

/** The kit, org-checked (`by_cuid` is global). */
async function loadKit(ctx: MutationCtx, orgId: string, kitId: string) {
  const kit = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", kitId)).first();
  if (!kit || kit.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Kit not found" });
  return kit;
}

async function loadRow(ctx: MutationCtx, orgId: string, id: string): Promise<Row | null> {
  const row = await ctx.db.query(TABLE).withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return row && row.organizationId === orgId ? row : null;
}

async function kitRows(ctx: MutationCtx, orgId: string, kitId: string): Promise<Row[]> {
  return await ctx.db.query(TABLE).withIndex("by_kitId", (q) => q.eq("kitId", kitId)).filter((q) => q.eq(q.field("organizationId"), orgId)).take(MAX_PER_KIT);
}

/** The row as audit-snapshot values (absent fields omitted: Convex values cannot hold `undefined`). */
function snapshotOf(r: RowFields): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = {
    id: r.id, organizationId: r.organizationId, kitId: r.kitId, quantity: r.quantity, addedById: r.addedById,
  };
  const optional = { bulkAssetId: r.bulkAssetId, name: r.name, inclusion: r.inclusion, sortOrder: r.sortOrder, notes: r.notes, addedAt: r.addedAt };
  for (const [k, val] of Object.entries(optional)) if (val !== undefined) out[k] = val;
  return out;
}

/** A row as `snapshotOf` recorded it, ready to insert. */
function rowFromSnapshot(s: Record<string, FieldValue>): RowFields {
  return {
    id: s.id as string, organizationId: s.organizationId as string, kitId: s.kitId as string, quantity: s.quantity as number, addedById: s.addedById as string,
    ...(s.bulkAssetId !== undefined ? { bulkAssetId: s.bulkAssetId as string } : {}),
    ...(s.name !== undefined ? { name: s.name as string } : {}),
    ...(s.inclusion !== undefined ? { inclusion: s.inclusion as "DEFAULT" | "OPTIONAL" } : {}),
    ...(s.sortOrder !== undefined ? { sortOrder: s.sortOrder as number } : {}),
    ...(s.notes !== undefined ? { notes: s.notes as string } : {}),
    ...(s.addedAt !== undefined ? { addedAt: s.addedAt as number } : {}),
  };
}

/** Is `candidate` a second copy of an accessory already on the kit (same stock item, or same typed name)? */
function isDuplicate(existing: Row[], candidate: { bulkAssetId?: string; name?: string }): boolean {
  return existing.some((r) =>
    candidate.bulkAssetId !== undefined
      ? r.bulkAssetId === candidate.bulkAssetId
      : r.name !== undefined && r.name.toLowerCase() === candidate.name?.toLowerCase());
}

/**
 * What the activity line calls an accessory: its typed name, or the stock item's MODEL name (then its tag),
 * never the raw bulk-asset id (the kit page's Recent printed `1x qy0xhixu5cf9…`). Both reads are by the
 * global `by_cuid` index, so each is org-checked; a row we cannot read falls back to `a stock item`.
 */
async function label(ctx: MutationCtx, orgId: string, r: { name?: string; bulkAssetId?: string }): Promise<string> {
  if (r.name) return r.name;
  if (!r.bulkAssetId) return "accessory";
  const bulk = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", r.bulkAssetId!)).first();
  if (!bulk || bulk.organizationId !== orgId) return "a stock item";
  const model = bulk.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", bulk.modelId)).first() : null;
  return model && model.organizationId === orgId ? model.name : bulk.assetTag;
}

/** Every refusal of an add, in one place: shape, bounds, org-owned refs, free audit id, cap, duplicate. */
async function checkAdd(
  ctx: MutationCtx,
  a: { orgId: string; kitId: string; bulkAssetId?: string; name?: string; hasName: boolean; quantity: number; notes?: string; auditId: string },
) {
  // Exactly one of stock item / free text.
  if ((a.bulkAssetId ? 1 : 0) + (a.hasName ? 1 : 0) !== 1) throw invalid("Pick a stock item or type a name, not both.");
  if (a.hasName && !a.name) throw invalid("Name can't be empty.");
  assertBounds({ name: a.name, quantity: a.quantity, notes: a.notes });
  const kit = await loadKit(ctx, a.orgId, a.kitId);
  if (a.bulkAssetId) await assertRefInOrg(ctx, "bulkAssets", a.bulkAssetId, a.orgId);
  await assertAuditIdFree(ctx, a.auditId);
  const existing = await kitRows(ctx, a.orgId, a.kitId);
  if (existing.length >= MAX_PER_KIT) throw invalid(`A kit can have at most ${MAX_PER_KIT} accessories.`);
  if (isDuplicate(existing, a)) {
    throw new ConvexError({ code: "KIT_ACCESSORY_DUPLICATE", message: `${a.name ?? "That item"} is already an accessory of this kit. Edit the quantity instead.` });
  }
  return { kit, existing };
}

export const addNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string() }),
  args: {
    orgId: v.string(),
    kitId: v.string(),
    bulkAssetId: v.optional(v.string()),
    name: v.optional(v.string()),
    quantity: v.number(),
    inclusion: AccessoryInclusion,
    notes: v.optional(v.string()),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const name = a.name?.trim();
    const { kit, existing } = await checkAdd(ctx, { ...a, name, hasName: a.name !== undefined });
    const id = createId();
    const doc: RowFields = {
      id, organizationId: a.orgId, kitId: a.kitId, quantity: a.quantity, inclusion: a.inclusion,
      sortOrder: existing.reduce((m, r) => Math.max(m, r.sortOrder ?? -1), -1) + 1, addedAt: a.now, addedById: actor.userId,
      ...(a.bulkAssetId ? { bulkAssetId: a.bulkAssetId } : {}), ...(name ? { name } : {}), ...(a.notes ? { notes: a.notes } : {}),
    };
    await ctx.db.insert(TABLE, doc);
    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: "kit", entityId: a.kitId, entityName: kit.assetTag, auditId: a.auditId, actor, now: a.now, action: "UPDATE",
      summary: `Added ${a.inclusion === "OPTIONAL" ? "optional" : "default"} accessory ${a.quantity}x ${await label(ctx, a.orgId, doc)} to kit ${kit.assetTag}`,
      op: { op: "add", table: TABLE, rowId: id, snapshot: snapshotOf(doc) },
    });
    return { id, auditId: a.auditId };
  },
});

export const updateNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.union(v.string(), v.null()), changed: v.boolean() }),
  args: {
    orgId: v.string(),
    id: v.string(),
    set: v.object({ quantity: v.optional(v.number()), inclusion: v.optional(AccessoryInclusion), notes: v.optional(v.string()) }),
    actor: actorValidator,
    auditId: v.string(),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    assertBounds({ quantity: a.set.quantity, notes: a.set.notes });
    const row = await loadRow(ctx, a.orgId, a.id);
    if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "That accessory was not found." });
    const kit = await loadKit(ctx, a.orgId, row.kitId);
    // An empty note clears it (stored absent, never "").
    const next = { ...row, ...Object.fromEntries(Object.entries(a.set).filter(([, val]) => val !== undefined)) } as Record<string, unknown>;
    if (a.set.notes === "") delete next.notes;
    const diff = diffFields(row, next, EDITABLE);
    if (!diff) return { id: a.id, auditId: null, changed: false };
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: "kit", entityId: row.kitId, entityName: kit.assetTag, auditId: a.auditId, actor, now: a.now, diff,
      summary: `Edited accessory ${await label(ctx, a.orgId, row)} on kit ${kit.assetTag}`, links: { kitId: row.kitId }, extraDetails: { accessoryId: row.id },
    });
    await ctx.db.patch(row._id, { quantity: next.quantity as number, inclusion: next.inclusion as Row["inclusion"], notes: next.notes as string | undefined });
    return { id: a.id, auditId: a.auditId, changed: true };
  },
});

export const removeNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string() }),
  args: { orgId: v.string(), id: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const row = await loadRow(ctx, a.orgId, a.id);
    if (!row) throw new ConvexError({ code: "NOT_FOUND", message: "That accessory was not found." });
    const kit = await loadKit(ctx, a.orgId, row.kitId);
    await assertAuditIdFree(ctx, a.auditId);
    await ctx.db.delete(row._id);
    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: "kit", entityId: row.kitId, entityName: kit.assetTag, auditId: a.auditId, actor, now: a.now, action: "UPDATE",
      summary: `Removed accessory ${row.quantity}x ${await label(ctx, a.orgId, row)} from kit ${kit.assetTag}`,
      op: { op: "remove", table: TABLE, rowId: row.id, snapshot: snapshotOf(row) },
    });
    return { id: a.id, auditId: a.auditId };
  },
});

/** Undo of an ADD: delete the row only while it is exactly as added. */
async function undoAdd(ctx: MutationCtx, orgId: string, op: RowOp): Promise<void> {
  const row = await loadRow(ctx, orgId, op.rowId);
  const was = op.snapshot;
  const same = !!row && !!was && EDITABLE.every((f) => (row[f] ?? null) === (was[f] ?? null));
  if (!row || !same) throw changed("This accessory changed or was removed since, so the add can't be undone.");
  await ctx.db.delete(row._id);
}

/** Undo of a REMOVE: re-create the row from its audit snapshot (same id), unless the kit moved on. */
async function undoRemove(ctx: MutationCtx, orgId: string, op: RowOp): Promise<void> {
  if (!op.snapshot) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const snap = rowFromSnapshot(op.snapshot);
  if (snap.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  await loadKit(ctx, orgId, snap.kitId);
  if (snap.bulkAssetId) await assertRefInOrg(ctx, "bulkAssets", snap.bulkAssetId, orgId);
  if (await loadRow(ctx, orgId, snap.id)) throw changed("That accessory is already back, so the removal can't be undone.");
  if (isDuplicate(await kitRows(ctx, orgId, snap.kitId), snap)) throw changed("The kit has since gained that accessory, so the removal can't be undone.");
  await ctx.db.insert(TABLE, snap);
}

/** The forward audit row of a kit accessory write (org-checked: `by_cuid` is global) and the accessory it touched. */
async function loadForward(ctx: MutationCtx, orgId: string, auditId: string) {
  const forward = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", auditId)).first();
  if (!forward || forward.organizationId !== orgId || forward.entityType !== "kit") {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  const d = forward.details as { accessoryId?: string; rowOp?: { rowId?: string } } | undefined;
  const accessoryId = d?.accessoryId ?? d?.rowOp?.rowId;
  if (!accessoryId) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  return { forward, accessoryId };
}

/**
 * Exactly reverses add / update / remove by the forward write's audit id (ids only; refused unless the author,
 * inside the 10-minute server window, once, and nothing it touched changed since).
 */
export const undoNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { orgId: v.string(), auditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const { forward, accessoryId } = await loadForward(ctx, a.orgId, a.auditId);
    const ent = { orgId: a.orgId, entityType: "kit", entityId: forward.entityId, entityName: forward.entityName };
    if (readSnapshot(forward.details)) {
      await undoUpdate(ctx, { ...ent, auditId: a.auditId, actor, now: a.now, accessoryId });
    } else {
      const op = await claimRowOpUndo(ctx, { ...ent, auditId: a.auditId, actor, now: a.now, table: TABLE });
      await (op.op === "add" ? undoAdd(ctx, a.orgId, op) : undoRemove(ctx, a.orgId, op));
    }
    return { id: accessoryId };
  },
});

async function undoUpdate(
  ctx: MutationCtx,
  a: { orgId: string; entityType: string; entityId: string; entityName: string; auditId: string; actor: Actor; now: number; accessoryId: string },
): Promise<void> {
  await undoFieldEdit(ctx, {
    ...a,
    load: async () => await loadRow(ctx, a.orgId, a.accessoryId),
    apply: async (doc, plan) => {
      const fields = [...Object.keys(plan.set), ...plan.clear];
      if (fields.some((f) => !(EDITABLE as readonly string[]).includes(f))) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
      const patch: Record<string, unknown> = { ...plan.set };
      for (const f of plan.clear) patch[f] = undefined;
      await ctx.db.patch(doc._id, patch);
    },
  });
}

export const agentOps: AgentOpsAnnotations = {
  addNative: { danger: "low", summary: "Add a Default or Optional accessory (a stock item or a free-text extra) to a kit; its Undo is undoNative." },
  updateNative: { danger: "low", summary: "Change a kit accessory's quantity, Default/Optional tier or notes; its Undo is undoNative." },
  removeNative: { danger: "medium", summary: "Remove an accessory from a kit; its Undo is undoNative." },
  undoNative: { danger: "medium", summary: "Exactly undo a kit accessory add / edit / remove by its audit id (refused if changed since, by another person, or after 10 minutes)." },
};
