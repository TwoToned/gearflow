import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { getKitByCuid } from "./lib/kits";
import { getKitGuarded } from "./kits";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { KIT_CHANGED, loadKitUndoSnap, restoreMembers } from "./lib/kitMemberUndo";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * Kit Retire / Reinstate / Remove-from-kit Undos (UX fidelity, BK-A). Every Undo takes ids only and reads what to
 * restore from its own forward audit row (`lib/kitMemberUndo.ts`, `lib/fieldEditUndo.ts`): author, server window,
 * once marker, compare-and-set. Reinstate is its own write (a kit comes back from RETIRED only here), not a generic edit.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/** The exact reverse of ONE `archiveNative` (Retire kit): the kit comes back as it was and every released member is put back. */
export const undoArchiveNative = mutation({
  returns: v.object({ id: v.string(), restored: v.number() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "delete"); // the forward write's own permission
    const actor = await resolveActor(ctx, a.actor);
    const snap = await loadKitUndoSnap(ctx, { orgId: a.orgId, kitId: a.id, auditId: a.auditId }, actor.userId, "retire");
    const kit = await getKitByCuid(ctx, a.id);
    if (!kit || kit.organizationId !== a.orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Kit not found" });
    if (kit.status !== "RETIRED" || kit.isActive !== false || kit.updatedAt !== snap.stamp) throw KIT_CHANGED("The kit");
    await restoreMembers(ctx, a.orgId, a.id, snap, a.now);
    await ctx.db.patch(kit._id, { status: snap.priorKitStatus as NonNullable<typeof kit.status>, isActive: snap.priorKitIsActive ?? true, updatedAt: a.now });
    await writeActivityLog(ctx, {
      id: `undo:${a.auditId}`, organizationId: a.orgId, action: "UNDO", entityType: "kit", entityId: a.id, entityName: kit.assetTag,
      userId: actor.userId, userName: actor.userName, summary: `Undid retiring kit ${kit.assetTag}`, kitId: a.id, details: { undoOf: a.auditId }, createdAt: a.now,
    });
    return { id: a.id, restored: snap.assets.length + snap.bulk.length };
  },
});

/** The exact reverse of ONE `removeSerializedItemNative` / `removeBulkItemNative`: the member goes back in, only while nothing moved on. */
export const undoRemoveNative = mutation({
  returns: v.object({ id: v.string(), restored: v.number() }),
  args: { orgId: v.string(), kitId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
    const kind = (row?.details as { kitUndo?: { kind?: string } } | undefined)?.kitUndo?.kind;
    if (kind !== "remove-asset" && kind !== "remove-bulk") throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
    const snap = await loadKitUndoSnap(ctx, { orgId: a.orgId, kitId: a.kitId, auditId: a.auditId }, actor.userId, kind);
    const kit = await getKitGuarded(ctx, a.kitId, a.orgId);
    await restoreMembers(ctx, a.orgId, a.kitId, snap, a.now);
    await writeActivityLog(ctx, {
      id: `undo:${a.auditId}`, organizationId: a.orgId, action: "UNDO", entityType: "kit", entityId: a.kitId, entityName: kit.assetTag,
      userId: actor.userId, userName: actor.userName, summary: `Undid removing from kit ${kit.assetTag}`, kitId: a.kitId, details: { undoOf: a.auditId }, createdAt: a.now,
    });
    return { id: a.kitId, restored: snap.assets.length + snap.bulk.length };
  },
});

/** Reinstate a retired kit (`Reinstate`): back to Available and active. The only way out of RETIRED; one field-edit audit row for its exact Undo. */
export const reinstateNative = mutation({
  returns: v.object({ id: v.string(), changed: v.boolean() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const doc = await getKitByCuid(ctx, a.id);
    if (!doc || doc.organizationId !== a.orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Kit not found" });
    if (doc.status !== "RETIRED") throw new ConvexError({ code: "NOT_RETIRED", message: `Kit ${doc.assetTag} is not retired, so it can't be reinstated.` });
    await assertAuditIdFree(ctx, a.auditId);
    const next = { ...doc, status: "AVAILABLE" as const, isActive: true };
    const diff = diffFields(doc, next, ["status", "isActive"]);
    if (!diff) return { id: a.id, changed: false };
    await ctx.db.patch(doc._id, { status: "AVAILABLE", isActive: true, updatedAt: a.now });
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: "kit", entityId: a.id, entityName: doc.assetTag, auditId: a.auditId, actor, now: a.now, diff,
      summary: `Reinstated kit ${doc.assetTag}`, links: { kitId: a.id },
    });
    return { id: a.id, changed: true };
  },
});

/** Exactly reverses `reinstateNative` (the kit is retired again; refused if its status changed since, by another person, or after 10 minutes). */
export const undoReinstateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "kit");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "kit", "update");
    const actor = await resolveActor(ctx, a.actor);
    const named = await getKitByCuid(ctx, a.id);
    await undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: "kit", entityId: a.id, entityName: named?.assetTag ?? a.id, auditId: a.auditId, actor, now: a.now,
      load: async () => (named && named.organizationId === a.orgId ? { ...named, isActive: named.isActive ?? true } : null),
      apply: async (doc, plan) => {
        if (Object.keys(plan.set).some((f) => f !== "status" && f !== "isActive") || plan.clear.length > 0) throw new ConvexError("This change can't be undone");
        await ctx.db.patch(doc._id, { ...plan.set, updatedAt: a.now });
      },
    });
    return { id: a.id };
  },
});

export const agentOps: AgentOpsAnnotations = {
  undoArchiveNative: { danger: "high", summary: "Exactly undo retiring a kit by its audit id: the kit and every released member are put back (refused if anything moved on)." },
  undoRemoveNative: { danger: "medium", summary: "Exactly undo removing an asset or bulk item from a kit by its audit id (refused if the item moved on)." },
  reinstateNative: { danger: "medium", summary: "Reinstate a retired kit: back to available and active (it comes back empty; members released by Retire are not re-added)." },
  undoReinstateNative: { danger: "medium", summary: "Exactly undo a kit Reinstate by its audit id." },
};
