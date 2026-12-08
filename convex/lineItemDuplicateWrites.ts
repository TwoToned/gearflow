import { v, ConvexError } from "convex/values";
import { readAllOrRefuse, MAX_UNITS_PER_LINE } from "./lib/boundedRead";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { api } from "./_generated/api";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { sameValue, undoMarkerId } from "./lib/fieldEditUndo";

/**
 * Equipment `Duplicate` (BK-E): a copy of ONE gear line, with an exact server-side Undo.
 *
 * The copy is made by the SAME write every other add goes through (`lineItemWrites.addNative`,
 * run as a nested sub-transaction), so the availability check, the pricing-lock default-to-$0, the
 * archived-model refusal, accessory expansion and the project recalc are not re-implemented here. It
 * copies only what a person would type again (model, quantity, price inputs, placement, notes,
 * disclosure flags, accessory selection); every server-owned field (status, fulfilment counters,
 * units, allocation, sub-hire links, ROI exclusion) starts fresh. It never carries `coverage`.
 *
 * Which lines can be duplicated: a model-backed EQUIPMENT line that is not a kit / kit member /
 * accessory, not a sub-hire line, not a container, not assigned to ONE serial asset (a copy would
 * book that asset twice). A SALE line is refused too: it takes from a stock pool, which a copy would
 * silently draw down again.
 *
 * Undo (`undoDuplicateLineNative`) takes ids only. It reads the forward write's own audit row and
 * refuses, changing nothing, unless: it is this org's row for this line, the caller is the author,
 * it is inside the server window, it was not undone before, and the copy is still UNTOUCHED (every
 * snapshotted field equals what the duplicate left, no fulfilment, no unit rows). It then deletes
 * the copy through `removeNative` (children, units, sale stock, recalc), so a copy someone has
 * since priced, edited or prepped is never deleted out from under them.
 */
const actorValidator = v.object({ userId: v.string(), userName: v.string() });

/** The fields the Undo compares: what the duplicate left, which a later edit would change. */
const SNAPSHOT_FIELDS = [
  "description", "quantity", "unitPrice", "pricingType", "duration", "discount", "discountMode", "taxRate",
  "lineTotal", "notes", "isOptional", "categoryId", "groupId", "groupName", "modelId", "bulkAssetId",
] as const;
const FULFILMENT_FIELDS = [
  "checkedOutQuantity", "returnedQuantity", "assignedQuantity", "packedQuantity", "damagedQuantity", "lostQuantity", "offInventoryQuantity",
] as const;

/** Why this line cannot be duplicated, or `null` when it can. Exported for the unit test. */
export function duplicateRefusal(line: Doc<"projectLineItems">): string | null {
  const rules: [boolean, string][] = [
    [!!line.isKitChild, "A kit member or accessory is copied with its parent."],
    [!!line.kitId, "Add the kit again instead of duplicating its line."],
    [!!line.isContainerLineItem, "A case line can't be duplicated."],
    [!!(line.subHireId || line.subHireItemId || line.subHireGroupId || line.supplierOrderId), "A sub-hire line is copied with its order."],
    [line.type === "SALE", "A sale line draws on stock; add the sale again instead."],
    [line.type !== undefined && line.type !== "EQUIPMENT", "Only gear lines can be duplicated."],
    [!line.modelId || !!line.isCustomItem, "Only gear from the catalog can be duplicated."],
    [!!line.assetId, "This line is one serial asset; a copy would book it twice."],
  ];
  return rules.find(([hit]) => hit)?.[1] ?? null;
}

/** Everything about the copy that must still be as the duplicate left it. Returns the moved snapshot fields. */
async function copyChangedSince(ctx: MutationCtx, copy: Doc<"projectLineItems">, snapshot: Record<string, unknown>, orgId: string): Promise<string[] | null> {
  const moved: string[] = SNAPSHOT_FIELDS.filter((f) => !sameValue((copy as Record<string, unknown>)[f], snapshot[f]));
  const fulfilled = FULFILMENT_FIELDS.some((f) => (((copy as Record<string, unknown>)[f] as number | undefined) ?? 0) > 0);
  const progressed = copy.status !== "CONFIRMED" || copy.prepStatus != null || copy.excludeFromRoi != null || fulfilled;
  const units = await readAllOrRefuse(ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", copy.id)), MAX_UNITS_PER_LINE, "This line's units");
  return moved.length > 0 || progressed || units.some((u) => u.organizationId === orgId) ? moved : null;
}

type DuplicateAudit = { snapshot: Record<string, unknown>; serverSavedAt: number; authorId: string };

/** The Undo's forward row: this org's, for this line, carrying a duplicate snapshot, not undone yet. */
async function loadDuplicateAudit(ctx: MutationCtx, a: { orgId: string; id: string; auditId: string }): Promise<DuplicateAudit> {
  const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
  // `by_cuid` is global: the row must be this org's, for this line.
  if (!row || row.organizationId !== a.orgId || row.entityType !== "lineItem" || row.entityId !== a.id) {
    throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
  }
  const dup = (row.details as { duplicate?: Partial<DuplicateAudit> } | null)?.duplicate;
  if (!isDuplicateAudit(dup)) throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.auditId))).first();
  if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That change was already undone." });
  return dup;
}

function isDuplicateAudit(d: Partial<DuplicateAudit> | undefined): d is DuplicateAudit {
  return !!d?.snapshot && typeof d.serverSavedAt === "number" && typeof d.authorId === "string";
}

async function loadLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems"> | null> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return line && line.organizationId === orgId ? line : null; // by_cuid is global: org-check every row
}

/** Snapshot of the copy as the duplicate left it (absent = null). */
function snapshotOf(line: Doc<"projectLineItems">): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of SNAPSHOT_FIELDS) out[f] = (line as Record<string, unknown>)[f] ?? null;
  return out;
}

export const duplicateLineNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string() }),
  args: {
    orgId: v.string(),
    /** The line to copy. */
    id: v.string(),
    /** The copy's id (client-minted cuid, like every add). */
    newId: v.string(),
    /** The Undo anchor: the audit row this write stores its snapshot in. */
    auditId: v.string(),
    actor: actorValidator,
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    await assertAuditIdFree(ctx, a.auditId);

    const src = await loadLine(ctx, a.id, a.orgId);
    if (!src) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
    const refusal = duplicateRefusal(src);
    if (refusal) throw new ConvexError({ code: "NOT_DUPLICABLE", message: refusal });

    await ctx.runMutation(api.lineItemWrites.addNative, {
      id: a.newId,
      organizationId: a.orgId,
      projectId: src.projectId,
      versionId: src.versionId,
      fields: {
        type: "EQUIPMENT",
        modelId: src.modelId,
        bulkAssetId: src.bulkAssetId,
        categoryId: src.categoryId,
        groupId: src.groupId,
        groupName: src.groupName,
        description: src.description,
        quantity: src.quantity ?? 1,
        unitPrice: src.unitPrice,
        pricingType: src.pricingType,
        duration: src.duration,
        discount: src.discount,
        discountMode: src.discountMode,
        taxRate: src.taxRate,
        notes: src.notes,
        isOptional: src.isOptional,
        showSubhireOnDocs: src.showSubhireOnDocs,
        supplierId: src.supplierId,
      },
      includeAccessories: true,
      accessoryPlan: src.accessoryPlan,
      // An Internal line's copy is Internal (a section's verdict is inherited by landing in the same place).
      ...(src.internal === true ? { internal: true } : {}),
      allowOverbook: false,
      actor,
      auditId: `${a.auditId}:add`,
      now: a.now,
    });

    const copy = await loadLine(ctx, a.newId, a.orgId);
    if (!copy) throw new ConvexError("The copy was not created.");
    await writeActivityLog(ctx, {
      id: a.auditId,
      organizationId: a.orgId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: a.newId,
      entityName: copy.description ?? "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: `Duplicated ${src.description ?? "a line item"}`,
      projectId: src.projectId,
      details: { duplicate: { of: a.id, snapshot: snapshotOf(copy), serverSavedAt: Date.now(), authorId: actor.userId } },
      createdAt: a.now,
    });
    return { id: a.newId, auditId: a.auditId };
  },
});

export const undoDuplicateLineNative = mutation({
  returns: v.object({ removed: v.string() }),
  args: { orgId: v.string(), id: v.string(), auditId: v.string(), actor: actorValidator, now: v.number() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);

    const dup = await loadDuplicateAudit(ctx, a);
    if (dup.authorId !== actor.userId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who made a change can undo it." });
    assertWithinUndoWindow(dup.serverSavedAt, Date.now(), "change");

    const copy = await loadLine(ctx, a.id, a.orgId);
    if (!copy) throw new ConvexError({ code: "NOT_FOUND", message: "That copy no longer exists." });
    const moved = await copyChangedSince(ctx, copy, dup.snapshot, a.orgId);
    if (moved) {
      throw new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: the copy was changed since. Remove it from the list instead.", fields: moved });
    }

    await ctx.runMutation(api.lineItemWrites.removeNative, {
      id: a.id, orgId: a.orgId, actor, auditId: `${a.auditId}:remove`, emitSideEffects: true, now: a.now,
    });
    await writeActivityLog(ctx, {
      id: undoMarkerId(a.auditId),
      organizationId: a.orgId,
      action: "UPDATE",
      entityType: "lineItem",
      entityId: a.id,
      entityName: copy.description ?? "Line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: `Undid a duplicate of ${copy.description ?? "a line item"}`,
      projectId: copy.projectId,
      details: { undoOf: a.auditId },
      createdAt: a.now,
    });
    return { removed: a.id };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Adds a line (stock demand + money) through addNative; exactly reversible while untouched.
  duplicateLineNative: { danger: "medium" },
  // Deletes the copy it made (through removeNative): a delete, so "high".
  undoDuplicateLineNative: { danger: "high" },
};
