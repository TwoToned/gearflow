import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertStrLen } from "./lib/fieldGuards";
import { assertAuditIdFree } from "./lib/audit";
import { claimRowOpUndo, recordRowOp } from "./lib/rowOpUndo";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * Scan-to-confirm on the asset page (A16): reading the page's OWN tag confirms the unit is
 * where the scanner is. It writes ONE `assetScanLogs` row (`SCAN_VERIFY`), which is what the
 * page's `Last scan` fact already reads (`convex/lib/lastScan.ts`, derived on read), so
 * nothing else is stored.
 *
 * The exact Undo takes ids only: the forward audit row (`recordRowOp`, an `add` on
 * `assetScanLogs`) proves author, server window, once and org/entity; the Undo then deletes
 * that ONE log row and nothing else. A scan log has no edit path, so there is nothing that
 * can have changed since but the row's own removal (already gone = refused, marker unspent).
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const TABLE = "assetScanLogs";

export const confirmNative = mutation({
  returns: v.object({ scanId: v.string() }),
  args: {
    orgId: v.string(),
    assetId: v.string(),
    /** Client-minted ids (a Convex mutation cannot mint a cuid): the log row and its audit row. */
    scanId: v.string(),
    auditId: v.string(),
    /** Where the scanner says it is, when it says (free text, <= 200). */
    location: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_in");
    const actor = await resolveActor(ctx, a.actor);
    assertStrLen(a.location, "location", { max: 200 });
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.assetId)).first();
    if (!asset || asset.organizationId !== a.orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Asset not found." });
    const dup = await ctx.db.query("assetScanLogs").withIndex("by_cuid", (q) => q.eq("id", a.scanId)).first();
    if (dup) throw new ConvexError({ code: "DUPLICATE", message: "That scan was already recorded." });
    await assertAuditIdFree(ctx, a.auditId); // the Undo finds its forward row by this id
    await ctx.db.insert("assetScanLogs", {
      id: a.scanId,
      organizationId: a.orgId,
      assetId: a.assetId,
      action: "SCAN_VERIFY",
      scannedById: actor.userId,
      scannedAt: Date.now(), // the server clock, not the caller's
      ...(a.location?.trim() ? { location: a.location.trim() } : {}),
    });
    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: "asset", entityId: a.assetId, entityName: asset.assetTag, auditId: a.auditId, actor, now: a.now,
      summary: `Scanned ${asset.assetTag} to confirm it`, action: "UPDATE",
      op: { op: "add", table: TABLE, rowId: a.scanId, snapshot: null },
    });
    return { scanId: a.scanId };
  },
});

export const undoConfirmNative = mutation({
  returns: v.object({ removed: v.boolean() }),
  args: { orgId: v.string(), assetId: v.string(), forwardAuditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "warehouse");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "warehouse", "check_in");
    const actor = await resolveActor(ctx, a.actor);
    const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.assetId)).first();
    if (!asset || asset.organizationId !== a.orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Asset not found." });
    const op = await claimRowOpUndo(ctx, {
      orgId: a.orgId, entityType: "asset", entityId: a.assetId, entityName: asset.assetTag, auditId: a.forwardAuditId, actor, now: a.now, table: TABLE,
    });
    if (op.op !== "add") throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
    const row = await ctx.db.query("assetScanLogs").withIndex("by_cuid", (q) => q.eq("id", op.rowId)).first();
    // The row must be THIS org's scan of THIS asset (by_cuid is global); anything else refuses the whole Undo.
    if (!row || row.organizationId !== a.orgId || row.assetId !== a.assetId || row.action !== "SCAN_VERIFY") {
      throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: that scan is no longer on record." });
    }
    await ctx.db.delete(row._id);
    return { removed: true };
  },
});

export const agentOps: AgentOpsAnnotations = {
  confirmNative: { summary: "Record that a unit's own tag was scanned, which becomes its Last scan.", danger: "low", mcpTier: 3 },
  undoConfirmNative: { summary: "Remove ONE scan confirmation from its own audit row (author, window, once).", danger: "medium", mcpTier: 3 },
};
