import { v, ConvexError } from "convex/values";
import { readAllOrRefuse, MAX_LINE_CHILDREN, MAX_KIT_MEMBER_ROWS, MAX_ASSET_CLAIMS } from "./lib/boundedRead";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { computeLineTotal } from "./lib/lineTotal";
import { sameValue, undoMarkerId, type FieldValue } from "./lib/fieldEditUndo";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { lineUnits } from "./lib/fulfillment";
// Despite the name it tests ANY line (picked, prepped, packed, out or back): a kit member's per-job edit reads it too.
import { saleLineHasPrepProgress as lineHasPrepProgress } from "./lib/saleSource";
import { syncItemizedKitForLine } from "./lib/kitItemized";
import { removeLineItemCascadeCore } from "./projectLineItems";

/**
 * A kit member, on THIS job only (owner decision 2026-12-01): change a bulk member's quantity, or take a member off.
 * The catalogue kit is never touched; `Sync members` (`resyncProjectKitsNative`) puts the catalogue shape back.
 *
 *  - Quantity: a BULK member only (a serialised member is one unit: take it off instead), never above the kit's own
 *    configured quantity for it (the kit's booking already claimed that stock, so `stockBackedQty` demand can only
 *    stay within it), never to zero. The member's price follows (its own unit price x the new quantity) and the
 *    kit's carried total follows through `lib/kitItemized` (the ONE ITEMIZED rule), which holds the pricing lock.
 *  - Remove: the member and its units and accessory children go; the kit parent stays.
 *
 * Both refuse unless the member (its units, its accessory children's units) and the kit line are still unprepped,
 * unpacked and in: the warehouse owns a member the moment it is picked. Each has an exact Undo taking ids only: it
 * reads the forward audit row and refuses unless it is the author, inside the server window, the first Undo, the
 * member is exactly as the forward write left it (or, after a removal, still absent and its unit not claimed by
 * another line), and the job is still unprepped. Kit state (Incomplete / Reserved) stays derived: nothing here
 * touches a kit's stored status.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
type Values = Record<string, FieldValue>;
type RowDoc = Record<string, unknown>;

interface MemberSnapshot {
  kind: "QTY" | "REMOVE";
  parentId: string;
  memberId: string;
  authorId: string;
  serverSavedAt: number;
  line?: { before: Values; after: Values };
  units?: { id: string; before: number | null; after: number }[];
  rows?: { lines: RowDoc[]; units: RowDoc[] };
}

const LINE_FIELDS = ["quantity", "description", "lineTotal"] as const;
const pick = (doc: object, fields: readonly string[]): Values =>
  Object.fromEntries(fields.map((f) => [f, ((doc as Record<string, unknown>)[f] ?? null) as FieldValue]));
const toPatch = (values: Values, now: number): Record<string, unknown> => ({
  ...Object.fromEntries(Object.entries(values).map(([k, val]) => [k, val === null ? undefined : val])),
  updatedAt: now,
});
const holds = (doc: object, expected: Values): boolean =>
  Object.entries(expected).every(([k, val]) => sameValue((doc as Record<string, unknown>)[k] ?? null, val));
const strip = (doc: Doc<"projectLineItems"> | Doc<"projectLineItemUnits">): RowDoc => {
  const { _id, _creationTime, ...rest } = doc as unknown as RowDoc;
  void _id;
  void _creationTime;
  return rest;
};

async function loadMember(ctx: MutationCtx, id: string, orgId: string): Promise<{ member: Doc<"projectLineItems">; parent: Doc<"projectLineItems"> }> {
  const member = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!member) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
  if (member.organizationId !== orgId) throw new ConvexError("Forbidden: organization mismatch.");
  if (!member.isKitChild || member.childKind === "ACCESSORY" || !member.parentLineItemId) {
    throw new ConvexError({ code: "NOT_A_KIT_MEMBER", message: "Only a kit member can be changed this way." });
  }
  const parent = await loadParent(ctx, member.parentLineItemId, orgId);
  return { member, parent };
}

async function loadParent(ctx: MutationCtx, parentId: string, orgId: string): Promise<Doc<"projectLineItems">> {
  const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", parentId)).first();
  if (!parent || parent.organizationId !== orgId || !parent.kitId || parent.isKitChild) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That kit line was not found." });
  }
  return parent;
}

const STARTED = new ConvexError({
  code: "MEMBER_PREPPED",
  message: "This kit has already been picked, prepped or sent out, so its members can't change on this job. Take it back to To pick first.",
});

/** Refuse once the kit line, the member, its accessory children or any of their units have started in the warehouse. */
async function assertNotStarted(ctx: MutationCtx, member: Doc<"projectLineItems">, parent: Doc<"projectLineItems">): Promise<Doc<"projectLineItems">[]> {
  const accessories = (await readAllOrRefuse(ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", member.id)), MAX_LINE_CHILDREN, "This kit member's accessories"))
    .filter((c) => c.organizationId === member.organizationId);
  const rows = [member, ...accessories];
  for (const r of rows) if (lineHasPrepProgress(r, await lineUnits(ctx, r.id))) throw STARTED;
  if (lineHasPrepProgress(parent, [])) throw STARTED;
  return accessories;
}

async function finish(ctx: MutationCtx, parent: Doc<"projectLineItems">, orgId: string, now: number): Promise<void> {
  await syncItemizedKitForLine(ctx, parent.id, orgId, now);
  await recalcProjectTotals(ctx, parent.projectId, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), now);
}

/** The quantity the kit itself is configured to hold of this bulk member: the ceiling on this job. */
async function catalogueQuantity(ctx: MutationCtx, parent: Doc<"projectLineItems">, member: Doc<"projectLineItems">): Promise<number> {
  const rows = await readAllOrRefuse(ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", parent.kitId as string)), MAX_KIT_MEMBER_ROWS, "This kit's bulk members");
  const hit = rows.find((r) => r.bulkAssetId === member.bulkAssetId && r.organizationId === member.organizationId);
  return Math.max(hit?.quantity ?? 0, 0);
}

/** Every gate on a bulk member's quantity change (the forward write's own; the Undo re-runs the started-gate). */
async function assertQuantityChangeAllowed(ctx: MutationCtx, member: Doc<"projectLineItems">, parent: Doc<"projectLineItems">, quantity: number): Promise<void> {
  const refuse = (code: string, message: string) => new ConvexError({ code, message });
  if (!Number.isInteger(quantity) || quantity < 1) throw refuse("BAD_QUANTITY", "A kit member needs a quantity of at least 1. Take it off the kit to remove it.");
  if (!member.bulkAssetId) throw refuse("NOT_BULK", "A serialised member is one unit: take it off the kit instead.");
  if (quantity === (member.quantity ?? 0)) throw refuse("NO_CHANGE", "That is already the quantity.");
  const ceiling = Math.max(await catalogueQuantity(ctx, parent, member), member.quantity ?? 0);
  if (quantity > ceiling) throw refuse("OVER_KIT_QUANTITY", `The kit holds ${ceiling} of this member. Change the kit itself to hold more.`);
  const accessories = await assertNotStarted(ctx, member, parent);
  if (accessories.length > 0) throw refuse("HAS_ACCESSORIES", "This member carries accessories that scale with it: use Sync members to change it.");
}

function newMemberValues(member: Doc<"projectLineItems">, quantity: number): Values {
  const rest = (member.description ?? "").replace(/^\d+x\s+/, "");
  const lineTotal = member.unitPrice != null ? computeLineTotal(Number(member.unitPrice), quantity, member.duration ?? 1, undefined) : null;
  return { quantity, description: `${quantity}x ${rest}`, lineTotal };
}

export const setKitMemberQuantityNative = mutation({
  returns: v.object({ projectId: v.string(), auditId: v.string() }),
  args: { id: v.string(), orgId: v.string(), quantity: v.number(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);
    const { member, parent } = await loadMember(ctx, a.id, a.orgId);
    await assertQuantityChangeAllowed(ctx, member, parent, a.quantity);

    const before = pick(member, LINE_FIELDS);
    const after = newMemberValues(member, a.quantity);
    const units = await lineUnits(ctx, member.id);
    const unitChanges = units.map((u) => ({ id: u.id, before: u.quantity ?? null, after: a.quantity }));
    await ctx.db.patch(member._id, toPatch(after, a.now));
    for (const u of units) await ctx.db.patch(u._id, { quantity: a.quantity, updatedAt: a.now });
    const snapshot: MemberSnapshot = {
      kind: "QTY", parentId: parent.id, memberId: member.id, authorId: actor.userId, serverSavedAt: Date.now(),
      line: { before, after }, units: unitChanges,
    };
    await finish(ctx, parent, a.orgId, a.now);
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: member.id,
      entityName: member.description || "Kit member", userId: actor.userId, userName: actor.userName,
      summary: `Changed a kit member's quantity to ${a.quantity} on this job`, projectId: member.projectId,
      details: { kitMember: snapshot }, createdAt: a.now,
    });
    return { projectId: member.projectId, auditId: a.auditId };
  },
});

export const removeKitMemberNative = mutation({
  returns: v.object({ projectId: v.string(), auditId: v.string() }),
  args: { id: v.string(), orgId: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const { member, parent } = await loadMember(ctx, a.id, a.orgId);
    const accessories = await assertNotStarted(ctx, member, parent);
    const lines = [member, ...accessories];
    const units: Doc<"projectLineItemUnits">[] = [];
    for (const l of lines) units.push(...(await lineUnits(ctx, l.id)));
    const snapshot: MemberSnapshot = {
      kind: "REMOVE", parentId: parent.id, memberId: member.id, authorId: actor.userId, serverSavedAt: Date.now(),
      rows: { lines: lines.map(strip), units: units.map(strip) },
    };
    await removeLineItemCascadeCore(ctx, member.id);
    await finish(ctx, parent, a.orgId, a.now);
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: member.id,
      entityName: member.description || "Kit member", userId: actor.userId, userName: actor.userName,
      summary: "Took a member off the kit on this job", projectId: member.projectId,
      details: { kitMember: snapshot }, createdAt: a.now,
    });
    return { projectId: member.projectId, auditId: a.auditId };
  },
});

function readSnapshot(details: unknown): MemberSnapshot {
  const s = (details as { kitMember?: Partial<MemberSnapshot> } | null | undefined)?.kitMember;
  if (!s || (s.kind !== "QTY" && s.kind !== "REMOVE") || typeof s.memberId !== "string" || typeof s.parentId !== "string" || typeof s.authorId !== "string" || typeof s.serverSavedAt !== "number") {
    throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  }
  return s as MemberSnapshot;
}

type UndoArgs = { id: string; orgId: string; forwardAuditId: string };

async function claimForwardSnapshot(ctx: MutationCtx, a: UndoArgs, actorId: string): Promise<MemberSnapshot> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.forwardAuditId)).first();
  if (!row || row.organizationId !== a.orgId || row.entityType !== "lineItem" || row.entityId !== a.id) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  const snap = readSnapshot(row.details);
  if (snap.memberId !== a.id) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.forwardAuditId))).first();
  if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That change was already undone." });
  if (snap.authorId !== actorId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who made a change can undo it." });
  assertWithinUndoWindow(snap.serverSavedAt, Date.now(), "change");
  return snap;
}

const changed = () => new ConvexError({ code: "NOT_UNDOABLE", message: "The kit changed since, so the member can't be put back." });

async function undoQuantity(ctx: MutationCtx, a: UndoArgs, snap: MemberSnapshot, now: number): Promise<Doc<"projectLineItems">> {
  const { member, parent } = await loadMember(ctx, a.id, a.orgId);
  if (parent.id !== snap.parentId || !snap.line || !holds(member, snap.line.after)) throw changed();
  await assertNotStarted(ctx, member, parent);
  const current = await lineUnits(ctx, member.id);
  for (const u of snap.units ?? []) {
    if (!current.some((c) => c.id === u.id && (c.quantity ?? null) === u.after)) throw changed();
  }
  await ctx.db.patch(member._id, toPatch(snap.line.before, now));
  for (const u of snap.units ?? []) {
    const doc = current.find((c) => c.id === u.id)!;
    await ctx.db.patch(doc._id, { quantity: u.before ?? undefined, updatedAt: now });
  }
  return parent;
}

/** Every snapshotted row is this org's and its id is still free (nothing took its place). */
async function assertRowsFree(ctx: MutationCtx, lines: RowDoc[], orgId: string): Promise<void> {
  for (const l of lines) {
    const id = l.id as string;
    const exists = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (exists || l.organizationId !== orgId) throw changed();
  }
}

/** A serialised member's asset is not claimed by another line of this job and version meanwhile. */
async function assertAssetUnclaimed(ctx: MutationCtx, member: RowDoc | undefined, parent: Doc<"projectLineItems">): Promise<void> {
  const assetId = member?.assetId as string | undefined;
  if (!assetId) return;
  const claims = await readAllOrRefuse(ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", assetId)), MAX_ASSET_CLAIMS, "This asset's job lines");
  if (claims.some((c) => c.organizationId === parent.organizationId && c.projectId === parent.projectId && c.versionId === parent.versionId)) throw changed();
}

async function undoRemoval(ctx: MutationCtx, a: UndoArgs, snap: MemberSnapshot): Promise<Doc<"projectLineItems">> {
  const parent = await loadParent(ctx, snap.parentId, a.orgId);
  if (lineHasPrepProgress(parent, [])) throw STARTED;
  const lines = snap.rows?.lines ?? [];
  await assertRowsFree(ctx, lines, a.orgId);
  await assertAssetUnclaimed(ctx, lines.find((l) => l.id === snap.memberId), parent);
  for (const l of lines) await ctx.db.insert("projectLineItems", l as never);
  for (const u of snap.rows?.units ?? []) await ctx.db.insert("projectLineItemUnits", u as never);
  return parent;
}

export const undoKitMemberChangeNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), actor: actorValidator, auditId: v.string(), now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const snap = await claimForwardSnapshot(ctx, a, actor.userId);
    const parent = snap.kind === "QTY" ? await undoQuantity(ctx, a, snap, a.now) : await undoRemoval(ctx, a, snap);
    await finish(ctx, parent, a.orgId, a.now);
    for (const id of [undoMarkerId(a.forwardAuditId), a.auditId]) {
      await writeActivityLog(ctx, {
        id, organizationId: a.orgId, action: "UPDATE", entityType: "lineItem", entityId: a.id,
        entityName: "Kit member", userId: actor.userId, userName: actor.userName,
        summary: "Undid a kit member change", projectId: parent.projectId,
        details: id === a.auditId ? undefined : { undoOf: a.forwardAuditId }, createdAt: a.now,
      });
    }
    return { projectId: parent.projectId };
  },
});

export const agentOps: AgentOpsAnnotations = {
  setKitMemberQuantityNative: { danger: "medium" },
  // Deletes a kit member's line and units (restorable by the Undo only): destructive.
  removeKitMemberNative: { danger: "high" },
  undoKitMemberChangeNative: { danger: "medium" },
};
