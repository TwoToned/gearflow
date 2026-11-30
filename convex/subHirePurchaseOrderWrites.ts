import { v, ConvexError } from "convex/values";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { claimRowOpUndo, recordRowOp } from "./lib/rowOpUndo";
import { referenceBlocker } from "./lib/peopleReferences";
import { regenerateSubHireLines } from "./lib/subHireLineGen";

/**
 * `Create PO` on a sub-hire order (Equipment Orders section, the order sheet's Paperwork).
 *
 * ONE atomic write: a DRAFT purchase order with the sub-hire's own supplier and project is created
 * and linked to the order (`subHires.supplierOrderId`, the existing 1:1 link `linkSubHireToSupplierOrderNative`
 * sets). The PO's number is DERIVED from the order's (`SH-0012` -> `PO-0012`, with a `-2`, `-3` suffix
 * when that is taken): nothing the caller sends picks it. It carries no money and no lines; the supplier
 * record's order sheet is where it is filled in. It never emails anyone.
 *
 * The Undo takes ids only. It reads the forward write's own audit row (author, server window, once marker),
 * unlinks the order, and deletes the PO only while it is exactly as created (never edited) and nothing else
 * points at it (`referenceBlocker`, the same map the people create Undo uses). Any refusal throws inside the
 * one transaction, so the link is never dropped without the PO going, nor the PO without the link.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/** The most `-n` suffixes tried before the write refuses (a collision this deep is a data problem, not a retry). */
const MAX_NUMBER_ATTEMPTS = 25;

/** `SH-0012` -> `PO-0012`; any other shape keeps its text after a `PO-` prefix. Pure. */
export function purchaseOrderNumberFor(subHireOrderNumber: string): string {
  const tail = subHireOrderNumber.replace(/^SH-?/i, "").trim();
  return `PO-${tail || subHireOrderNumber}`;
}

async function requireOrderInOrg(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"subHires">> {
  const sh = await ctx.db.query("subHires").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!sh || sh.organizationId !== orgId) throw new ConvexError("Sub-hire not found");
  return sh;
}

async function freeNumber(ctx: MutationCtx, orgId: string, base: string): Promise<string> {
  for (let n = 1; n <= MAX_NUMBER_ATTEMPTS; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    const taken = await ctx.db
      .query("supplierOrders")
      .withIndex("by_organizationId_orderNumber", (q) => q.eq("organizationId", orgId).eq("orderNumber", candidate))
      .first();
    if (!taken) return candidate;
  }
  throw new ConvexError({ code: "PO_NUMBER_TAKEN", message: "Could not find a free purchase order number. Create it from the supplier's orders instead." });
}

export const createPurchaseOrderNative = mutation({
  returns: v.object({ id: v.string(), orderNumber: v.string(), auditId: v.string() }),
  args: {
    /** The sub-hire order's id. */
    id: v.string(),
    orgId: v.string(),
    /** The new purchase order's client-minted id. */
    purchaseOrderId: v.string(),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "subHire");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "supplier", "create");
    const actor = await resolveActor(ctx, a.actor);

    const head = await requireOrderInOrg(ctx, a.id, a.orgId);
    if (head.supplierOrderId) {
      throw new ConvexError({ code: "ALREADY_LINKED", message: `${head.orderNumber} already has a purchase order.` });
    }
    // by_cuid is global: a collision with ANY order (another org's included) is refused, never reused.
    const dup = await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", a.purchaseOrderId)).first();
    if (dup) throw new ConvexError("Order already exists");
    const supplier = await ctx.db.query("suppliers").withIndex("by_cuid", (q) => q.eq("id", head.supplierId)).first();
    if (!supplier || supplier.organizationId !== a.orgId) throw new ConvexError("Supplier not found");

    const orderNumber = await freeNumber(ctx, a.orgId, purchaseOrderNumberFor(head.orderNumber));
    await ctx.db.insert("supplierOrders", {
      id: a.purchaseOrderId,
      organizationId: a.orgId,
      supplierId: head.supplierId,
      orderNumber,
      type: "PURCHASE",
      status: "DRAFT",
      projectId: head.projectId ?? undefined,
      createdById: actor.userId,
      createdAt: a.now,
      updatedAt: a.now,
    });
    await ctx.db.patch(head._id, { supplierOrderId: a.purchaseOrderId, updatedAt: a.now });
    await regenerateSubHireLines(ctx, head.id, a.orgId, a.now);

    // The audit row IS the Undo's source: an "add" of the PO row, on the sub-hire entity.
    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: "subHire", entityId: head.id, entityName: head.orderNumber, auditId: a.auditId, actor, now: a.now,
      action: "UPDATE", summary: `Created purchase order ${orderNumber} for sub-hire ${head.orderNumber}`,
      op: { op: "add", table: "supplierOrders", rowId: a.purchaseOrderId, snapshot: null },
    });
    return { id: a.purchaseOrderId, orderNumber, auditId: a.auditId };
  },
});

export const undoCreatePurchaseOrderNative = mutation({
  returns: v.object({ removed: v.boolean() }),
  args: { id: v.string(), orgId: v.string(), forwardAuditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "subHire");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "subHire", "update");
    await requireOrgPermission(ctx, a.orgId, "supplier", "create");
    // The Undo deletes a purchase order, so it needs the same right `supplierOrdersWrites.deleteNative` does.
    await requireOrgPermission(ctx, a.orgId, "supplier", "delete");
    const actor = await resolveActor(ctx, a.actor);

    const head = await requireOrderInOrg(ctx, a.id, a.orgId);
    const op = await claimRowOpUndo(ctx, { orgId: a.orgId, entityType: "subHire", entityId: head.id, entityName: head.orderNumber, auditId: a.forwardAuditId, actor, now: a.now, table: "supplierOrders" });
    if (op.op !== "add" || head.supplierOrderId !== op.rowId) {
      throw new ConvexError({ code: "NOT_UNDOABLE", message: "This order's purchase order has changed since, so it can't be undone." });
    }
    const po = await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", op.rowId)).first();
    if (!po || po.organizationId !== a.orgId) throw new ConvexError({ code: "NOT_FOUND", message: "That purchase order no longer exists." });
    if (po.updatedAt !== po.createdAt || po.status !== "DRAFT") {
      throw new ConvexError({ code: "NOT_UNDOABLE", message: "The purchase order was edited since, so it can't be undone." });
    }

    // Unlink first so the sub-hire's own pointer is not what blocks the delete; any other reference still does.
    await ctx.db.patch(head._id, { supplierOrderId: undefined, updatedAt: a.now });
    await regenerateSubHireLines(ctx, head.id, a.orgId, a.now);
    const blocker = await referenceBlocker(ctx, "supplierOrder", a.orgId, { id: po.id, _creationTime: po._creationTime });
    if (blocker) throw new ConvexError({ code: "NOT_UNDOABLE", message: `The purchase order can't be undone: ${blocker}.` });
    await ctx.db.delete(po._id);
    return { removed: true };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Creates a record and links it to the order; no money, no email, and an exact Undo.
  createPurchaseOrderNative: { danger: "medium" },
  // Deletes a purchase order (only one that is exactly as created) and unlinks it.
  undoCreatePurchaseOrderNative: { danger: "high" },
};
