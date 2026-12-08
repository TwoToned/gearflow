import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { callerMay, requireOrgPermission, resolveActor } from "./lib/auth";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertNumRange, assertStrLen } from "./lib/fieldGuards";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { claimRowOpUndo, recordRowOp } from "./lib/rowOpUndo";
import { sameValue, type FieldValue } from "./lib/fieldEditUndo";
import { assertRefInOrg } from "./lib/orgRef";
import { resolveLiveVersionIdForProject } from "./lib/versionScope";
import { assertModelNotArchived } from "./lib/modelArchive";
import { assertTestTagAllowsCheckout } from "./lib/testtag";
import { assertSerialisedAssetMayJoinLine } from "./lib/kitBorrowGuard";
import { assertNoBlockingCommentsInMutation } from "./lib/blockingCommentsGate";
import { expandAccessoryChildLines, lineUnits } from "./lib/fulfillment";
import { saleLineHasPrepProgress as lineHasPrepProgress } from "./lib/saleSource";
import { getKitByCuid } from "./lib/kits";
import { isLiveVersionRow } from "./lib/projectLocks";
import { internalIndexOf, isLineEffectivelyInternal, loadVersionRows, resolveInternalOnAdd } from "./lib/internalLineRead";
import { createKitLineItemCore } from "./projectLineItems";
import { assertKitMayBeAdded, assertLineAvailable, nextLineSort } from "./lineItemWrites";
import { getProjectWindow } from "./lib/projectWindow";
import { deleteLineAndSlot } from "./lineItemTextWrites";

/**
 * The warehouse's ONE way to put gear on a job while prepping (FEATUREDOCS/10 "Internal lines", FEATUREDOCS/12):
 * it adds INTERNAL gear only. The line is always `internal: true`, holds no money at all, sits PENDING, and may only
 * be placed in an Internal section (or none), so a warehouse caller can never create a billable line. A kit goes
 * through `createKitLineItemCore`, the same core `addKitNative` runs, so its members and extras are created as for
 * any kit.
 *
 * Gate: `warehouse:check_out` OR `project:manage_line_items`. Live version only.
 * Undo (`undoAddInternalNative`) reads its own forward audit row (ids only) and deletes the line only while nothing
 * has touched it; Remove (`removeInternalNative`) is for an Internal line nothing has been picked, prepped or sent
 * out for, and has no Undo (the UI confirms first).
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });
const ENTITY = "lineItem";
const TABLE = "projectLineItems";
const MAX_QTY = 9999;

/** The one OR gate: a warehouse packer OR someone who manages the job's lines. */
async function requireInternalWriter(ctx: MutationCtx, orgId: string): Promise<void> {
  await assertWritesEnabled(ctx, "warehouse");
  await enforceBrowserWriteLimit(ctx);
  if (await callerMay(ctx, orgId, "warehouse", "check_out")) return;
  await requireOrgPermission(ctx, orgId, "project", "manage_line_items");
}

async function loadProject(ctx: MutationCtx, projectId: string, orgId: string): Promise<Doc<"projects">> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Job not found." });
  return project;
}

async function loadLine(ctx: MutationCtx, id: string, orgId: string): Promise<Doc<"projectLineItems"> | null> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  return line && line.organizationId === orgId ? line : null;
}

/**
 * A line (or child) nothing physical has happened to. The one "has the warehouse started on it" predicate the kit
 * member writes read too: a unit row on its own is not progress (a kit add creates its members' units up front),
 * only a picked / prepped / packed / out / back line or unit is.
 */
async function lineIsUntouched(ctx: MutationCtx, line: Doc<"projectLineItems">): Promise<boolean> {
  const units = (await lineUnits(ctx, line.id)).filter((u) => u.organizationId === line.organizationId);
  return !lineHasPrepProgress(line, units);
}

/** The line's children (kit members, accessories), org-filtered (`by_parentLineItemId` is global). */
async function childrenOf(ctx: MutationCtx, line: Doc<"projectLineItems">): Promise<Doc<"projectLineItems">[]> {
  const rows = await ctx.db.query("projectLineItems").withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", line.id)).collect();
  return rows.filter((c) => c.organizationId === line.organizationId);
}

async function wholeLineIsUntouched(ctx: MutationCtx, line: Doc<"projectLineItems">, children: Doc<"projectLineItems">[]): Promise<boolean> {
  for (const l of [line, ...children]) if (!(await lineIsUntouched(ctx, l))) return false;
  return true;
}

const mixed = () =>
  new ConvexError({
    code: "INTERNAL_SECTION_MIXED",
    message: "The warehouse can only add Internal items, and only to an Internal section. Pick an Internal category, or none.",
  });

/**
 * Where the new line goes: an explicit category must be an Internal one on THIS live version (else
 * `INTERNAL_SECTION_MIXED`); with none, the job's first Internal category, else uncategorised.
 */
async function resolvePlacement(
  ctx: MutationCtx,
  a: { orgId: string; projectId: string; versionId: string; categoryId?: string },
): Promise<string | undefined> {
  const rows = await loadVersionRows(ctx, a.versionId, a.orgId, a.projectId);
  if (a.categoryId) {
    const cat = rows.categories.find((c) => c.id === a.categoryId);
    if (!cat || !internalIndexOf(rows).category(cat.id)) throw mixed();
    return cat.id;
  }
  const first = rows.categories.filter((c) => c.internal === true).sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0))[0];
  return first?.id;
}

/** What an add's Undo requires to be untouched: where the line is and how many. */
const PLACE_FIELDS = ["categoryId", "groupId", "quantity"] as const;
const placeOf = (line: Record<string, unknown>): Record<string, FieldValue> =>
  Object.fromEntries(PLACE_FIELDS.map((f) => [f, (line[f] ?? null) as FieldValue]));

interface Subject {
  kind: "kit" | "gear" | "custom";
}

/** The serial / bin / quantity rules that follow once exactly one subject is chosen. */
function assertSubjectDetails(a: { assetId?: string; bulkAssetId?: string; quantity: number }, kit: boolean, gear: boolean): void {
  if ((a.assetId || a.bulkAssetId) && !gear) {
    throw new ConvexError({ code: "INVALID_FIELD", message: "A serial or bin needs its model." });
  }
  if (a.assetId && a.bulkAssetId) throw new ConvexError({ code: "INVALID_FIELD", message: "Add a serial or a bin, not both." });
  if ((kit || a.assetId) && a.quantity !== 1) throw new ConvexError({ code: "INVALID_FIELD", message: "A kit or a single serial is quantity 1." });
}

function classify(a: { kitId?: string; modelId?: string; assetId?: string; bulkAssetId?: string; description?: string; quantity: number }): Subject {
  const kit = !!a.kitId;
  const gear = !!a.modelId;
  const custom = a.description != null;
  if ([kit, gear, custom].filter(Boolean).length !== 1) {
    throw new ConvexError({ code: "INVALID_FIELD", message: "Add exactly one of: a kit, a model (with an optional serial or bin), or a custom item." });
  }
  assertSubjectDetails(a, kit, gear);
  return { kind: kit ? "kit" : gear ? "gear" : "custom" };
}

export const addInternalNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.string() }),
  args: {
    orgId: v.string(),
    projectId: v.string(),
    modelId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    /** A custom (not-in-inventory) item: its words, 1-500. */
    description: v.optional(v.string()),
    quantity: v.number(),
    categoryId: v.optional(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await requireInternalWriter(ctx, a.orgId);
    const actor = await resolveActor(ctx, a.actor);
    assertNumRange(a.quantity, "quantity", { min: 1, max: MAX_QTY, integer: true });
    assertStrLen(a.description, "description", { min: 1, max: 500 });
    const { kind } = classify(a);

    const project = await loadProject(ctx, a.projectId, a.orgId);
    await assertNoBlockingCommentsInMutation(ctx, a.orgId, a.projectId, { actionLabel: "add items" });
    await assertAuditIdFree(ctx, a.auditId);
    // LIVE-ONLY: the warehouse always works on the live plan.
    const versionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.orgId);
    const categoryId = await resolvePlacement(ctx, { orgId: a.orgId, projectId: a.projectId, versionId, categoryId: a.categoryId });
    // The ONE Internal verdict (own flag on, in an Internal section or none): refuses a type that can't carry it.
    await resolveInternalOnAdd(ctx, {
      orgId: a.orgId, projectId: a.projectId, versionId, line: { type: "EQUIPMENT", isCustomItem: kind === "custom" }, categoryId, internal: true,
    });

    const id = createId();
    let entityName = a.description ?? "Internal item";
    if (kind === "kit") {
      await assertRefInOrg(ctx, "kits", a.kitId!, a.orgId);
      const kit = await getKitByCuid(ctx, a.kitId!);
      if (!kit || kit.organizationId !== a.orgId) throw new ConvexError("Kit not found");
      await assertKitMayBeAdded(ctx, { kit, orgId: a.orgId, projectId: a.projectId, project });
      await createKitLineItemCore(ctx, {
        id, organizationId: a.orgId, projectId: a.projectId, kitId: a.kitId!, pricingMode: "KIT_PRICE",
        categoryId, now: a.now, versionId, internal: true, unpriced: true,
      });
      entityName = `${kit.assetTag} - ${kit.name}`;
    } else {
      const sortOrder = await nextLineSort(ctx, a.projectId, a.orgId, versionId);
      const base = {
        id, organizationId: a.orgId, projectId: a.projectId, versionId, lineageId: id, type: "EQUIPMENT" as const,
        quantity: a.quantity, categoryId, internal: true as const, status: "CONFIRMED" as const, prepStatus: "PENDING" as const,
        checkedOutQuantity: 0, sortOrder, createdAt: a.now, updatedAt: a.now,
      };
      if (kind === "custom") {
        await ctx.db.insert("projectLineItems", { ...base, isCustomItem: true, description: a.description });
      } else {
        await insertGearLine(ctx, { ...a, project }, base);
      }
    }

    await recordRowOp(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: id, entityName, auditId: a.auditId, actor, now: a.now,
      action: "CREATE", summary: "Added an Internal item from the warehouse", projectId: a.projectId,
      op: { op: "add", table: TABLE, rowId: id, snapshot: placeOf({ categoryId, quantity: kind === "kit" ? 1 : a.quantity }) },
    });
    return { id, auditId: a.auditId };
  },
});

/** The chosen serial / bin must be in the org and belong to the model; returns the serial (or null). */
async function loadGearRefs(
  ctx: MutationCtx,
  a: { orgId: string; assetId?: string; bulkAssetId?: string },
  modelId: string,
): Promise<Doc<"assets"> | null> {
  let asset: Doc<"assets"> | null = null;
  if (a.assetId) {
    await assertRefInOrg(ctx, "assets", a.assetId, a.orgId);
    asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.assetId!)).first();
    if (!asset || asset.modelId !== modelId) throw new ConvexError({ code: "INVALID_FIELD", message: "That serial is not this model." });
  }
  if (a.bulkAssetId) {
    await assertRefInOrg(ctx, "bulkAssets", a.bulkAssetId, a.orgId);
    const bulk = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", a.bulkAssetId!)).first();
    if (!bulk || bulk.modelId !== modelId) throw new ConvexError({ code: "INVALID_FIELD", message: "That bin is not this model." });
  }
  return asset;
}

/** A model / serial / bin line: the same preflights the scan-add runs, then the insert and its accessories. */
async function insertGearLine(
  ctx: MutationCtx,
  a: { orgId: string; projectId: string; modelId?: string; assetId?: string; bulkAssetId?: string; quantity: number; now: number; project: Doc<"projects"> },
  base: Omit<Doc<"projectLineItems">, "_id" | "_creationTime">,
): Promise<void> {
  const modelId = a.modelId!;
  await assertRefInOrg(ctx, "models", modelId, a.orgId);
  await assertModelNotArchived(ctx, a.orgId, modelId);
  const asset = await loadGearRefs(ctx, a, modelId);
  await assertTestTagAllowsCheckout(ctx, a.orgId, {
    assetIds: a.assetId ? [a.assetId] : [], bulkAssetIds: a.bulkAssetId ? [a.bulkAssetId] : [],
  });
  // Internal gear is hard stock demand: the same check addNative runs, with no override (refuse, never overbook).
  await assertLineAvailable(ctx, {
    orgId: a.orgId, projectId: a.projectId, modelId, assetId: a.assetId, quantity: a.quantity, window: getProjectWindow(a.project),
  });
  const docId = await ctx.db.insert("projectLineItems", { ...base, modelId, assetId: a.assetId, bulkAssetId: a.bulkAssetId });
  if (asset) {
    const line = await ctx.db.get(docId);
    // A new loose line never borrows from a kit; a throw rolls the insert back.
    if (line) await assertSerialisedAssetMayJoinLine(ctx, { orgId: a.orgId, line, asset, borrowFromKit: false, now: a.now });
  }
  await expandAccessoryChildLines(ctx, {
    id: base.id, assetId: a.assetId, modelId, quantity: a.quantity, categoryId: base.categoryId, groupId: undefined,
    duration: undefined, pricingType: undefined, organizationId: a.orgId, projectId: a.projectId, accessoryPlan: null, versionId: base.versionId,
  });
}

const notUndoable = () => new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
const stale = (why: string) => new ConvexError({ code: "UNDO_STALE", message: `Can't undo: ${why}` });

/** The added line, only while it is exactly as the add left it: still Internal, not moved, not picked / prepped / sent out. */
async function loadUndoableLine(ctx: MutationCtx, lineId: string, orgId: string, snapshot: Record<string, FieldValue>) {
  const line = await loadLine(ctx, lineId, orgId);
  if (!line) throw stale("the item is already gone.");
  if (line.internal !== true) throw stale("the item is no longer Internal.");
  const moved = PLACE_FIELDS.filter((f) => !sameValue(line[f], snapshot[f]));
  if (moved.length > 0) throw stale("the item was moved or changed since.");
  const children = await childrenOf(ctx, line);
  if (!(await wholeLineIsUntouched(ctx, line, children))) throw stale("the item has been picked, prepped or sent out.");
  return { line, children };
}

export const undoAddInternalNative = mutation({
  returns: v.object({ ok: v.boolean() }),
  args: { orgId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await requireInternalWriter(ctx, a.orgId);
    const actor = await resolveActor(ctx, a.actor);
    // The forward audit row names the line: ids only, nothing else is read from the caller.
    const forward = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
    if (!forward || forward.organizationId !== a.orgId || forward.entityType !== ENTITY) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
    }
    const lineId = forward.entityId;
    const op = await claimRowOpUndo(ctx, {
      orgId: a.orgId, entityType: ENTITY, entityId: lineId, entityName: forward.entityName ?? "Internal item",
      auditId: a.auditId, actor, now: a.now, table: TABLE,
    });
    if (op.op !== "add" || op.rowId !== lineId || !op.snapshot) throw notUndoable();
    const { line, children } = await loadUndoableLine(ctx, lineId, a.orgId, op.snapshot);
    for (const c of children) await deleteLineAndSlot(ctx, c, a.orgId);
    await deleteLineAndSlot(ctx, line, a.orgId);
    return { ok: true };
  },
});

/** A standalone Internal line on the live plan: a kit member / accessory, or a billable or non-live line, is refused. */
async function assertRemovableHere(ctx: MutationCtx, line: Doc<"projectLineItems">, project: Doc<"projects">): Promise<void> {
  if (line.isKitChild || line.parentLineItemId) {
    throw new ConvexError({ code: "INTERNAL_INHERITED", message: "This item belongs to a kit or another item. Remove that one instead." });
  }
  if (!isLiveVersionRow(project, line.versionId) || !(await isLineEffectivelyInternal(ctx, line))) {
    throw new ConvexError({ code: "NOT_INTERNAL", message: "Only an Internal item on the live plan can be removed here. Billable items are removed from the job's Equipment tab." });
  }
}

export const removeInternalNative = mutation({
  returns: v.object({ projectId: v.string() }),
  args: { orgId: v.string(), id: v.string(), now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    await requireInternalWriter(ctx, a.orgId);
    const actor = await resolveActor(ctx, a.actor);
    const line = await loadLine(ctx, a.id, a.orgId);
    if (!line) throw new ConvexError({ code: "NOT_FOUND", message: "This item was deleted by someone else. Refresh the page." });
    const project = await loadProject(ctx, line.projectId, a.orgId);
    await assertRemovableHere(ctx, line, project);
    const children = await childrenOf(ctx, line);
    if (!(await wholeLineIsUntouched(ctx, line, children))) {
      throw new ConvexError({ code: "LINE_IN_PROGRESS", message: "This item has been picked, prepped or sent out. Return or de-prep it first." });
    }
    await assertAuditIdFree(ctx, a.auditId);
    for (const c of children) await deleteLineAndSlot(ctx, c, a.orgId);
    await deleteLineAndSlot(ctx, line, a.orgId);
    await writeActivityLog(ctx, {
      id: a.auditId, organizationId: a.orgId, action: "DELETE", entityType: ENTITY, entityId: line.id,
      entityName: line.description || "Internal item", userId: actor.userId, userName: actor.userName,
      summary: "Removed an Internal item from the job", projectId: line.projectId, createdAt: a.now,
    });
    return { projectId: line.projectId };
  },
});

export const agentOps: AgentOpsAnnotations = {
  // Internal gear only, no money, exactly undoable.
  addInternalNative: { danger: "low" },
  undoAddInternalNative: { danger: "low" },
  // A delete (the agent policy classes every delete high, so the API asks for confirm); no Undo.
  removeInternalNative: { danger: "high" },
};
