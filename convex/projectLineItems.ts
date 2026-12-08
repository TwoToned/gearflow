import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { query, mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgReadFor, requireOrgReadDocFor, requireService, requireOrgPermission, resolveActor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { ensureBulkUnit, ensureSerialisedUnit, expandAccessoryChildLines, reconcileLineAccessoryChildren, syncLineItemRollup, type AccessoryPlan } from "./lib/fulfillment";
import { nextOrdinal } from "./lib/lineItemUnits";
import * as enums from "./lib/validators";
import { getKitByCuid, memberPriceFields, memberPricingWindow } from "./lib/kits";
import { itemizedMemberPricing } from "./lib/kitMemberPricing";
import { syncItemizedKitTotal } from "./lib/kitItemized";
import { assetInKitError } from "./lib/kitBorrowGuard";
import { getProjectWindow } from "./lib/projectWindow";
import { pricedUnderLockOnInsert } from "./lib/projectLocks";
import { deleteCommentsAndMarkersForTarget } from "./lib/commentCleanup";
import { liveRows, resolveLiveVersionIdForProject, resolveVersionId, versionRows } from "./lib/versionScope";

/**
 * Thin CRUD for ProjectLineItem (Convex table "projectLineItems"). GENERATED — Phase 2/5.
 *
 * AUTH (Phase 5, convex/lib/auth.ts): mutations require the trusted backend
 * SERVICE token (service-only mirror/read helpers; the browser-direct write path with RBAC +
 * validation + audit enforced inside Convex lives in the *Writes.ts mutations — see FEATUREDOCS/54). Org-scoped reads
 * accept the service token OR a user token scoped to the same org. Lookups use the
 * cuid (`id`) via by_cuid. See FEATUREDOCS/54.
 */

export const list = query({
  args: { orgId: v.string() },
  handler: async (ctx, { orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project"); // Phase 2 read bootstrap (#998)
    return await ctx.db
      .query("projectLineItems")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: GDPR org-delete export needs every line item — see docs/exceptions.md R-8.3.3
      .collect();
  },
});

/**
 * Up to `limit` flagged line items (FLAGGED_FAULTY / FLAGGED_TT_OVERDUE) for the
 * notification digest's flagged-asset scan (perf-convex-efficiency-2026-06.md
 * Finding #0b — replaces a whole-org `list()` + JS prepStatus filter). Bounded via
 * `by_organizationId_prepStatus`, oldest-first (matches the old table-scan order).
 */
export const listFlagged = query({
  args: { orgId: v.string(), limit: v.number() },
  handler: async (ctx, { orgId, limit }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const FLAGGED_STATUSES = ["FLAGGED_FAULTY", "FLAGGED_TT_OVERDUE"] as const;
    const rows = (
      await Promise.all(
        FLAGGED_STATUSES.map((prepStatus) =>
          ctx.db
            .query("projectLineItems")
            .withIndex("by_organizationId_prepStatus", (q) => q.eq("organizationId", orgId).eq("prepStatus", prepStatus))
            .take(limit),
        ),
      )
    ).flat();
    return rows.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0)).slice(0, limit);
  },
});

export const getById = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    await requireOrgReadDocFor(ctx, doc, "project"); // Phase 2 read bootstrap (#998)
    return doc;
  },
});

export const listByProject = query({
  // #1228: optional versionId, defaulting to the project's live version.
  args: { projectId: v.string(), orgId: v.string(), versionId: v.optional(v.string()) },
  handler: async (ctx, { projectId, orgId, versionId }) => {
    await requireOrgReadFor(ctx, orgId, "project"); // Phase 2 read bootstrap (#998)
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) return [];
    const rows = await versionRows(ctx, "projectLineItems", resolveVersionId(project, versionId));
    // `requireOrgReadFor` proves the CALLER belongs to `orgId`. It says nothing about
    // whether `projectId` does — and it short-circuits entirely for the service
    // token. Without this row filter, a foreign projectId returns another org's
    // line items. The sibling bundles (projectDetail, equipmentTab) cross-check too.
    return rows.filter((r) => r.organizationId === orgId);
  },
});

/**
 * Fetch a batch of line items by their cuids (one by_cuid lookup per id).
 * Backs getCheckHistory's lineItemId → projectId resolution (Phase A). Misses
 * are skipped. Org-scoped read.
 */
export const listByIds = query({
  args: { ids: v.array(v.string()), orgId: v.string() },
  handler: async (ctx, { ids, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const out = [];
    for (const id of ids) {
      const doc = await ctx.db
        .query("projectLineItems")
        .withIndex("by_cuid", (q) => q.eq("id", id))
        .unique();
      // by_cuid is a GLOBAL index; requireOrgReadFor only authorizes the CALLER's org, so
      // a caller-supplied foreign cuid would otherwise leak another org's line item.
      if (doc && doc.organizationId === orgId) out.push(doc);
    }
    return out;
  },
});

/**
 * Line items for a fixed set of project ids (single round trip). Used by the
 * warehouse-display dashboard to count items per dispatch/return/prep project
 * without scanning the whole org's line-item table on a public endpoint — only
 * the handful of projects the dashboard renders are queried, each via the
 * `by_projectId` index. Org-scoped: `requireOrgReadFor` authorizes the CALLER's org, and
 * every returned row is re-checked to belong to it — `by_projectId` is a GLOBAL index,
 * so a caller-supplied foreign projectId would otherwise leak another org's line items
 * (same footgun as `listByProject`).
 */
export const listByProjectIds = query({
  args: { orgId: v.string(), projectIds: v.array(v.string()) },
  handler: async (ctx, { orgId, projectIds }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const out = [];
    // LIVE-ONLY (#1228) — this dashboard aggregation counts the live plan.
    for (const projectId of projectIds) {
      const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
      if (!project || project.organizationId !== orgId) continue;
      const rows = await liveRows(ctx, project, "projectLineItems");
      for (const r of rows) if (r.organizationId === orgId) out.push(r);
    }
    return out;
  },
});

export const create = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    type: v.optional(enums.LineItemType),
    modelId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    isKitChild: v.optional(v.boolean()),
    childKind: v.optional(enums.LineItemChildKind),
    parentLineItemId: v.optional(v.string()),
    pricingMode: v.optional(enums.KitPricingMode),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unitPrice: v.optional(v.number()),
    pricingType: v.optional(enums.PricingType),
    duration: v.optional(v.number()),
    discount: v.optional(v.number()),
    lineTotal: v.optional(v.number()),
    priceBreakdown: v.optional(v.string()),
    priceOverridden: v.optional(v.boolean()),
    overrideReason: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    groupName: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    notes: v.optional(v.string()),
    isOptional: v.optional(v.boolean()),
    status: v.optional(enums.LineItemStatus),
    checkedOutQuantity: v.optional(v.number()),
    returnedQuantity: v.optional(v.number()),
    assignedQuantity: v.optional(v.number()),
    offInventoryQuantity: v.optional(v.number()),
    packedQuantity: v.optional(v.number()),
    damagedQuantity: v.optional(v.number()),
    lostQuantity: v.optional(v.number()),
    checkedOutAt: v.optional(v.number()),
    checkedOutById: v.optional(v.string()),
    returnedAt: v.optional(v.number()),
    returnedById: v.optional(v.string()),
    returnCondition: v.optional(enums.ReturnCondition),
    returnNotes: v.optional(v.string()),
    prepStatus: v.optional(enums.PrepStatus),
    prepContainer: v.optional(v.string()),
    isContainerLineItem: v.optional(v.boolean()),
    isCustomItem: v.optional(v.boolean()),
    returnStatus: v.optional(enums.ReturnStatus),
    showSubhireOnDocs: v.optional(v.boolean()),
    supplierId: v.optional(v.string()),
    subhireOrderNumber: v.optional(v.string()),
    supplierOrderId: v.optional(v.string()),
    subHireId: v.optional(v.string()),
    subHireItemId: v.optional(v.string()),
    subHireGroupId: v.optional(v.string()),
    // #1228 — optional on this legacy service-only mirror mutation too
    // (additive-only). Defaults to the project's live version when absent,
    // so a caller that predates this phase still inserts a visible row.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireService(ctx);
    const versionId = args.versionId ?? (await resolveLiveVersionIdForProject(ctx, args.projectId, args.organizationId));
    return await ctx.db.insert("projectLineItems", { ...args, versionId, lineageId: args.lineageId ?? args.id });
  },
});

export const createIfMissing = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    type: v.optional(enums.LineItemType),
    modelId: v.optional(v.string()),
    assetId: v.optional(v.string()),
    bulkAssetId: v.optional(v.string()),
    kitId: v.optional(v.string()),
    isKitChild: v.optional(v.boolean()),
    childKind: v.optional(enums.LineItemChildKind),
    parentLineItemId: v.optional(v.string()),
    pricingMode: v.optional(enums.KitPricingMode),
    description: v.optional(v.string()),
    quantity: v.optional(v.number()),
    unitPrice: v.optional(v.number()),
    pricingType: v.optional(enums.PricingType),
    duration: v.optional(v.number()),
    discount: v.optional(v.number()),
    lineTotal: v.optional(v.number()),
    priceBreakdown: v.optional(v.string()),
    priceOverridden: v.optional(v.boolean()),
    overrideReason: v.optional(v.string()),
    sortOrder: v.optional(v.number()),
    groupName: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    notes: v.optional(v.string()),
    isOptional: v.optional(v.boolean()),
    status: v.optional(enums.LineItemStatus),
    checkedOutQuantity: v.optional(v.number()),
    returnedQuantity: v.optional(v.number()),
    assignedQuantity: v.optional(v.number()),
    offInventoryQuantity: v.optional(v.number()),
    packedQuantity: v.optional(v.number()),
    damagedQuantity: v.optional(v.number()),
    lostQuantity: v.optional(v.number()),
    checkedOutAt: v.optional(v.number()),
    checkedOutById: v.optional(v.string()),
    returnedAt: v.optional(v.number()),
    returnedById: v.optional(v.string()),
    returnCondition: v.optional(enums.ReturnCondition),
    returnNotes: v.optional(v.string()),
    prepStatus: v.optional(enums.PrepStatus),
    prepContainer: v.optional(v.string()),
    isContainerLineItem: v.optional(v.boolean()),
    isCustomItem: v.optional(v.boolean()),
    returnStatus: v.optional(enums.ReturnStatus),
    showSubhireOnDocs: v.optional(v.boolean()),
    supplierId: v.optional(v.string()),
    subhireOrderNumber: v.optional(v.string()),
    supplierOrderId: v.optional(v.string()),
    subHireId: v.optional(v.string()),
    subHireItemId: v.optional(v.string()),
    subHireGroupId: v.optional(v.string()),
    // #1228 — see the identical note on `create` above.
    versionId: v.optional(v.string()),
    lineageId: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireService(ctx);
    const existing = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", args.id)).unique();
    if (existing) return { _id: existing._id, created: false };
    const versionId = args.versionId ?? (await resolveLiveVersionIdForProject(ctx, args.projectId, args.organizationId));
    const _id = await ctx.db.insert("projectLineItems", { ...args, versionId, lineageId: args.lineageId ?? args.id });
    return { _id, created: true };
  },
});

/**
 * Create N project line items in ONE array mutation (bulk single-call invariant,
 * Phase 3) — replaces the WooCommerce order-ingest server loop firing one `create`
 * per matched product (N round-trips). `organizationId` is stamped from the ARG
 * onto every row (a caller can't smuggle a per-row org), and each row is inserted
 * only if its id is new (idempotent on retry). Mirrors
 * modelCheckItems.createManyIfMissing. Returns how many were created.
 */
export const createMany = mutation({
  args: {
    organizationId: v.string(),
    rows: v.array(
      v.object({
        id: v.string(),
        projectId: v.string(),
        type: v.optional(enums.LineItemType),
        modelId: v.optional(v.string()),
        assetId: v.optional(v.string()),
        bulkAssetId: v.optional(v.string()),
        kitId: v.optional(v.string()),
        isKitChild: v.optional(v.boolean()),
        childKind: v.optional(enums.LineItemChildKind),
        parentLineItemId: v.optional(v.string()),
        pricingMode: v.optional(enums.KitPricingMode),
        description: v.optional(v.string()),
        quantity: v.optional(v.number()),
        unitPrice: v.optional(v.number()),
        pricingType: v.optional(enums.PricingType),
        duration: v.optional(v.number()),
        discount: v.optional(v.number()),
        lineTotal: v.optional(v.number()),
        priceBreakdown: v.optional(v.string()),
        priceOverridden: v.optional(v.boolean()),
        overrideReason: v.optional(v.string()),
        sortOrder: v.optional(v.number()),
        groupName: v.optional(v.string()),
        categoryId: v.optional(v.string()),
        groupId: v.optional(v.string()),
        notes: v.optional(v.string()),
        isOptional: v.optional(v.boolean()),
        status: v.optional(enums.LineItemStatus),
        checkedOutQuantity: v.optional(v.number()),
        returnedQuantity: v.optional(v.number()),
        assignedQuantity: v.optional(v.number()),
        offInventoryQuantity: v.optional(v.number()),
        packedQuantity: v.optional(v.number()),
        damagedQuantity: v.optional(v.number()),
        lostQuantity: v.optional(v.number()),
        checkedOutAt: v.optional(v.number()),
        checkedOutById: v.optional(v.string()),
        returnedAt: v.optional(v.number()),
        returnedById: v.optional(v.string()),
        returnCondition: v.optional(enums.ReturnCondition),
        returnNotes: v.optional(v.string()),
        prepStatus: v.optional(enums.PrepStatus),
        prepContainer: v.optional(v.string()),
        isContainerLineItem: v.optional(v.boolean()),
        isCustomItem: v.optional(v.boolean()),
        returnStatus: v.optional(enums.ReturnStatus),
        showSubhireOnDocs: v.optional(v.boolean()),
        supplierId: v.optional(v.string()),
        subhireOrderNumber: v.optional(v.string()),
        supplierOrderId: v.optional(v.string()),
        subHireId: v.optional(v.string()),
        subHireItemId: v.optional(v.string()),
        subHireGroupId: v.optional(v.string()),
        // #1228 — see the identical note on `create` above.
        versionId: v.optional(v.string()),
        lineageId: v.optional(v.string()),
        createdAt: v.optional(v.number()),
        updatedAt: v.optional(v.number()),
      }),
    ),
  },
  handler: async (ctx, { organizationId, rows }) => {
    await requireService(ctx);
    let created = 0;
    const versionIdByProject = new Map<string, string>();
    for (const r of rows) {
      const existing = await ctx.db
        .query("projectLineItems")
        .withIndex("by_cuid", (q) => q.eq("id", r.id))
        .unique();
      if (existing) continue;
      let versionId = r.versionId ?? versionIdByProject.get(r.projectId);
      if (!versionId) {
        versionId = await resolveLiveVersionIdForProject(ctx, r.projectId, organizationId);
        versionIdByProject.set(r.projectId, versionId);
      }
      await ctx.db.insert("projectLineItems", { ...r, organizationId, versionId, lineageId: r.lineageId ?? r.id });
      created++;
    }
    return { created };
  },
});

export const update = mutation({
  args: {
    id: v.string(),
    patch: v.object({
      organizationId: v.optional(v.string()),
      projectId: v.optional(v.string()),
      type: v.optional(enums.LineItemType),
      modelId: v.optional(v.string()),
      assetId: v.optional(v.string()),
      bulkAssetId: v.optional(v.string()),
      kitId: v.optional(v.string()),
      isKitChild: v.optional(v.boolean()),
      childKind: v.optional(enums.LineItemChildKind),
      parentLineItemId: v.optional(v.string()),
      pricingMode: v.optional(enums.KitPricingMode),
      description: v.optional(v.string()),
      quantity: v.optional(v.number()),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      lineTotal: v.optional(v.number()),
      priceBreakdown: v.optional(v.string()),
      priceOverridden: v.optional(v.boolean()),
      overrideReason: v.optional(v.string()),
      sortOrder: v.optional(v.number()),
      groupName: v.optional(v.string()),
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      status: v.optional(enums.LineItemStatus),
      checkedOutQuantity: v.optional(v.number()),
      returnedQuantity: v.optional(v.number()),
      assignedQuantity: v.optional(v.number()),
      offInventoryQuantity: v.optional(v.number()),
      packedQuantity: v.optional(v.number()),
      damagedQuantity: v.optional(v.number()),
      lostQuantity: v.optional(v.number()),
      checkedOutAt: v.optional(v.number()),
      checkedOutById: v.optional(v.string()),
      returnedAt: v.optional(v.number()),
      returnedById: v.optional(v.string()),
      returnCondition: v.optional(enums.ReturnCondition),
      returnNotes: v.optional(v.string()),
      prepStatus: v.optional(enums.PrepStatus),
      prepContainer: v.optional(v.string()),
      isContainerLineItem: v.optional(v.boolean()),
      isCustomItem: v.optional(v.boolean()),
      returnStatus: v.optional(enums.ReturnStatus),
      showSubhireOnDocs: v.optional(v.boolean()),
      supplierId: v.optional(v.string()),
      subhireOrderNumber: v.optional(v.string()),
      supplierOrderId: v.optional(v.string()),
      subHireId: v.optional(v.string()),
      subHireItemId: v.optional(v.string()),
      subHireGroupId: v.optional(v.string()),
      createdAt: v.optional(v.number()),
      updatedAt: v.optional(v.number()),
    }),
  },
  handler: async (ctx, { id, patch }) => {
    await requireService(ctx);
    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    if (!doc) throw new ConvexError("projectLineItems not found: " + id);
    const safePatch = { ...patch };
    delete safePatch.organizationId;
    await ctx.db.patch(doc._id, safePatch);
    return doc._id;
  },
});

export const remove = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    await requireService(ctx);
    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    if (!doc) throw new ConvexError("projectLineItems not found: " + id);
    await deleteCommentsAndMarkersForTarget(ctx, doc.organizationId, doc.id);
    await ctx.db.delete(doc._id);
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// ── CUSTOM (Phase C — core mega-flip) — re-add on regen ──────────────────────
// Line-item CRUD. Pricing/availability are resolved in the server action (Convex
// reads); these mutations own the atomic write: maxSort in-mutation (no TOCTOU),
// accessory expansion + cascade delete in one transaction.
// ─────────────────────────────────────────────────────────────────────────────

/** Max sortOrder within ONE version = desc-first on by_versionId_sortOrder (1
 *  doc), instead of collecting ALL the version's lines to reduce the max
 *  (O(N) per add, O(N^2) across a bulk add). `versionId` defaults to the
 *  project's live version (every pre-#1221 caller's exact behaviour — this
 *  legacy CRUD layer's own `create`/`createCustomLineItem` callers still
 *  only ever write the live plan); `createKitLineItemCore` (#1221 follow-up)
 *  passes an explicit target instead. */
async function nextLineSort(ctx: MutationCtx, projectId: string, organizationId: string, versionId?: string): Promise<number> {
  const targetVersionId = versionId ?? (await resolveLiveVersionIdForProject(ctx, projectId, organizationId));
  const top = await ctx.db
    .query("projectLineItems")
    .withIndex("by_versionId_sortOrder", (q) => q.eq("versionId", targetVersionId))
    .order("desc")
    .first();
  return ((top && top.organizationId === organizationId ? top.sortOrder : undefined) ?? -1) + 1;
}

async function deleteLineWithUnits(
  ctx: MutationCtx,
  lineDocId: import("./_generated/dataModel").Id<"projectLineItems">,
  lineCuid: string,
  orgId: string,
) {
  const units = await ctx.db
    .query("projectLineItemUnits")
    .withIndex("by_lineItemId", (q) => q.eq("lineItemId", lineCuid))
    .collect();
  for (const u of units) await ctx.db.delete(u._id);
  await deleteCommentsAndMarkersForTarget(ctx, orgId, lineCuid);
  await ctx.db.delete(lineDocId);
}

const LINE_NEVER_CLEAR = new Set(["id", "organizationId", "projectId"]);

/** Create a line (sortOrder in-mutation) + optionally expand permanent accessories. */
export const createLineItem = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fields: v.object({
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      type: v.optional(enums.LineItemType),
      modelId: v.optional(v.string()),
      assetId: v.optional(v.string()),
      bulkAssetId: v.optional(v.string()),
      description: v.optional(v.string()),
      quantity: v.number(),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      lineTotal: v.optional(v.number()),
      groupName: v.optional(v.string()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      showSubhireOnDocs: v.optional(v.boolean()),
      supplierId: v.optional(v.string()),
      subhireOrderNumber: v.optional(v.string()),
    }),
    includeAccessories: v.boolean(),
    accessoryPlan: v.optional(enums.AccessoryPlanArg),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const versionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
    const sortOrder = await nextLineSort(ctx, a.projectId, a.organizationId, versionId);
    await ctx.db.insert("projectLineItems", {
      id: a.id,
      organizationId: a.organizationId,
      projectId: a.projectId,
      versionId,
      lineageId: a.id,
      ...a.fields,
      accessoryPlan: a.accessoryPlan,
      status: "CONFIRMED",
      sortOrder,
      createdAt: a.now,
      updatedAt: a.now,
    });
    if (a.includeAccessories && a.fields.type === "EQUIPMENT" && (a.fields.assetId || a.fields.modelId)) {
      await expandAccessoryChildLines(ctx, {
        id: a.id,
        assetId: a.fields.assetId,
        modelId: a.fields.modelId,
        quantity: a.fields.quantity,
        categoryId: a.fields.categoryId,
        groupId: a.fields.groupId,
        duration: a.fields.duration,
        pricingType: a.fields.pricingType,
        organizationId: a.organizationId,
        projectId: a.projectId,
        accessoryPlan: a.accessoryPlan ?? null,
        versionId,
      });
    }
    return { id: a.id, sortOrder };
  },
});

/** Create a custom (non-equipment) line. */
export const createCustomLineItem = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    fields: v.object({
      description: v.optional(v.string()),
      quantity: v.number(),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      groupName: v.optional(v.string()),
      lineTotal: v.optional(v.number()),
    }),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    const sortOrder = await nextLineSort(ctx, a.projectId, a.organizationId);
    const versionId = await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId);
    await ctx.db.insert("projectLineItems", {
      id: a.id,
      organizationId: a.organizationId,
      projectId: a.projectId,
      versionId,
      lineageId: a.id,
      type: "EQUIPMENT",
      isCustomItem: true,
      ...a.fields,
      sortOrder,
      createdAt: a.now,
      updatedAt: a.now,
    });
    return { id: a.id, sortOrder };
  },
});

/**
 * Create a kit line: parent + a child line per serialised/bulk member, read from
 * the kit's Convex member rows. ITEMIZED pricing pulls child prices from the
 * member model's date-blended day/week rate (kitMemberPricing). maxSort in-mutation.
 */
export const createKitLineItem = mutation({
  args: {
    id: v.string(),
    organizationId: v.string(),
    projectId: v.string(),
    kitId: v.string(),
    unitPrice: v.optional(v.number()),
    pricingMode: enums.KitPricingMode,
    groupName: v.optional(v.string()),
    categoryId: v.optional(v.string()),
    groupId: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    return createKitLineItemCore(ctx, a);
  },
});

/**
 * Kit-line expansion core (extracted so the native addKitNative in
 * convex/lineItemWrites.ts reuses the EXACT parent + member-child creation +
 * ITEMIZED pricing rather than duplicating it). Inserts the kit parent line + one
 * child line per serialized / bulk member, computing sortOrder in-mutation.
 */
/**
 * Guard the line-item create paths against inserting into ANOTHER org's project. The
 * create mutations take `projectId` from the browser; `requireOrgPermission` only
 * authorizes the CALLER's org, and `recalcProjectTotals` sweeps lines `by_projectId`
 * with NO org filter — so a line inserted into a FOREIGN project (stamped with the
 * caller's org) would be swept into that project's org's totals and corrupt them.
 * Rejects only when the project EXISTS in a different org: a non-existent projectId has
 * no recalc target (recalc returns early on a missing project) and thus no victim, so
 * it's left permissive to avoid over-constraining callers/fixtures.
 */
export async function assertProjectInOrg(
  ctx: MutationCtx,
  projectId: string,
  orgId: string,
): Promise<void> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (project && project.organizationId !== orgId) {
    throw new ConvexError({ code: "FORBIDDEN", message: "Forbidden: project belongs to another organization." });
  }
}

export async function createKitLineItemCore(
  ctx: MutationCtx,
  a: {
    id: string;
    organizationId: string;
    projectId: string;
    kitId: string;
    unitPrice?: number;
    /** Flat dollar amount off `unitPrice`, KIT_PRICE mode only — mirrors how
     *  discount already works for equipment/custom line items. */
    discount?: number;
    /** #1012 — entry shape of `discount` ($ off vs % of `unitPrice`). Display
     *  only; stored alongside the resolved dollar amount above. */
    discountMode?: "$" | "%";
    /** T3 (#1091) — per-line tax rate override on the PARENT line only, same
     *  scope as `discount` above; see docs/designs/tax-model.md §3. */
    taxRate?: number;
    pricingMode: "KIT_PRICE" | "ITEMIZED";
    groupName?: string;
    categoryId?: string;
    groupId?: string;
    /** True when the caller's `unitPrice`/`discount` above were already forced to
     *  $0/unset by `guard.defaultToZero` — recorded on the parent line so the
     *  Unpriced badge points at the real cause (see schema comment on
     *  `pricedUnderLock`). Omitted (the service-only `createKitLineItem` path,
     *  which has no lock guard of its own) leaves the row unflagged. */
    pricedUnderLock?: boolean;
    /** Per-job pick of the kit's Default/Optional extras (Part 2); absent = every Default. The caller has already
     *  checked its keys against this kit's own accessories (`assertKitAccessoryPlanKeys`). */
    accessoryPlan?: AccessoryPlan;
    /** #1221 follow-up — the version this kit lands on. `addKitNative`
     *  resolves + validates this itself (it already loads the project doc)
     *  and passes it straight through; the service-only `createKitLineItem`
     *  path (no project doc in scope, no lock guard) omits it and gets the
     *  old LIVE-ONLY behaviour unchanged. */
    versionId?: string;
    /** The kit line's OWN Internal flag (only ever `true`). */
    internal?: true;
    /** Internal by ANY source (own flag or the destination section): the kit and its members carry no price. */
    unpriced?: boolean;
    now: number;
  },
): Promise<{ id: string }> {
    await assertProjectInOrg(ctx, a.projectId, a.organizationId);
    const kit = await getKitByCuid(ctx, a.kitId);
    if (!kit || kit.organizationId !== a.organizationId) throw new ConvexError("Kit not found");
    const versionId = a.versionId ?? (await resolveLiveVersionIdForProject(ctx, a.projectId, a.organizationId));
    let sort = await nextLineSort(ctx, a.projectId, a.organizationId, versionId);

    // Discount only means anything alongside a flat unitPrice (KIT_PRICE mode) —
    // ITEMIZED kits have no parent-row price to discount against.
    const kitLineTotal =
      a.unitPrice != null ? Math.max(0, a.unitPrice - (a.discount ?? 0)) : a.unitPrice;

    await ctx.db.insert("projectLineItems", {
      id: a.id, organizationId: a.organizationId, projectId: a.projectId, versionId, lineageId: a.id, type: "EQUIPMENT", kitId: a.kitId,
      description: `${kit.assetTag} - ${kit.name}`, quantity: 1, unitPrice: a.unitPrice, pricingType: "PER_DAY",
      duration: 1, discount: a.unitPrice != null ? a.discount : undefined,
      discountMode: a.unitPrice != null && a.discount != null ? a.discountMode : undefined,
      taxRate: a.taxRate,
      lineTotal: kitLineTotal, sortOrder: sort++, pricingMode: a.pricingMode,
      groupName: a.groupName, categoryId: a.categoryId, groupId: a.groupId, status: "CONFIRMED",
      pricedUnderLock: pricedUnderLockOnInsert(a.pricedUnderLock),
      accessoryPlan: a.accessoryPlan,
      internal: a.internal,
      createdAt: a.now, updatedAt: a.now,
    });

    // ITEMIZED members are priced like any gear line (date-blended day/week charge, kitMemberPricing) and the kit
    // line carries their sum (syncItemizedKitTotal, below). A kit on a pricing-locked LIVE version, or one the
    // caller already defaulted to $0, leaves its members unpriced too: the lock holds and nothing bills.
    const window = a.pricedUnderLock || a.unpriced ? null : await memberPricingWindow(ctx, { projectId: a.projectId, organizationId: a.organizationId, versionId, pricingMode: a.pricingMode });
    const serialized = await ctx.db.query("kitSerializedItems").withIndex("by_kitId", (q) => q.eq("kitId", a.kitId)).collect();
    for (const si of serialized) {
      const asset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", si.assetId)).unique();
      const model = asset?.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", asset.modelId!)).unique() : null;
      const pricing = window && model?.organizationId === a.organizationId ? itemizedMemberPricing(model, 1, window.days) : {};
      const childId = createId();
      await ctx.db.insert("projectLineItems", {
        id: childId, organizationId: a.organizationId, projectId: a.projectId, versionId, lineageId: childId, type: "EQUIPMENT",
        modelId: asset?.modelId, assetId: si.assetId, description: model?.name ?? asset?.modelId ?? "",
        quantity: 1, ...memberPriceFields(pricing), pricingType: "PER_DAY", duration: 1,
        sortOrder: sort++, isKitChild: true, parentLineItemId: a.id, status: "CONFIRMED", createdAt: a.now, updatedAt: a.now,
      });
      // Kit per-unit fulfillment (Phase 1): seed the member's unit row at kit-add,
      // in CONFIRMED state, so serials are visible/trackable per job exactly like
      // loose gear. Prep/checkout/checkin patch this row. See
      // docs/designs/kit-per-unit-fulfillment.md.
      await ensureSerialisedUnit(ctx, { organizationId: a.organizationId, lineItemId: childId, assetId: si.assetId });
    }
    const bulk = await ctx.db.query("kitBulkItems").withIndex("by_kitId", (q) => q.eq("kitId", a.kitId)).collect();
    for (const bi of bulk) {
      const ba = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", bi.bulkAssetId)).unique();
      const model = ba?.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", ba.modelId!)).unique() : null;
      const pricing = window && model?.organizationId === a.organizationId ? itemizedMemberPricing(model, bi.quantity, window.days) : {};
      const childId = createId();
      await ctx.db.insert("projectLineItems", {
        id: childId, organizationId: a.organizationId, projectId: a.projectId, versionId, lineageId: childId, type: "EQUIPMENT",
        modelId: ba?.modelId, bulkAssetId: bi.bulkAssetId, description: `${bi.quantity}x ${model?.name ?? ba?.modelId ?? ""}`,
        quantity: bi.quantity, ...memberPriceFields(pricing), pricingType: "PER_DAY",
        duration: 1, sortOrder: sort++, isKitChild: true, parentLineItemId: a.id,
        status: "CONFIRMED", createdAt: a.now, updatedAt: a.now,
      });
      // Kit per-unit fulfillment (Phase 1): seed the bulk member's unit (one row
      // carrying quantity, like a loose bulk line).
      await ensureBulkUnit(ctx, { organizationId: a.organizationId, lineItemId: childId, bulkAssetId: bi.bulkAssetId, quantity: bi.quantity });
    }
    const parent = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (a.pricingMode === "ITEMIZED" && parent) await syncItemizedKitTotal(ctx, parent, a.now);
    // The kit's own extras (Part 2): ACCESSORY children of the kit line, unpriced, in the kit line's version. They never
    // enter the ITEMIZED sum above (`kitChildrenOf` excludes ACCESSORY children), so they are reconciled after it.
    if (parent) {
      await reconcileLineAccessoryChildren(ctx, {
        id: a.id, assetId: null, modelId: null, kitId: a.kitId, quantity: 1, categoryId: a.categoryId, groupId: a.groupId,
        duration: 1, pricingType: "PER_DAY", organizationId: a.organizationId, projectId: a.projectId, versionId,
      }, a.accessoryPlan ?? null);
    }
    return { id: a.id };
}

/** Clear-to-null patch for a line (edit dialog: omit assoc fields to keep, clear to null). */
export const patchLineItem = mutation({
  args: {
    id: v.string(),
    set: v.object({
      type: v.optional(enums.LineItemType),
      modelId: v.optional(v.string()),
      assetId: v.optional(v.string()),
      bulkAssetId: v.optional(v.string()),
      description: v.optional(v.string()),
      quantity: v.optional(v.number()),
      unitPrice: v.optional(v.number()),
      pricingType: v.optional(enums.PricingType),
      duration: v.optional(v.number()),
      discount: v.optional(v.number()),
      lineTotal: v.optional(v.number()),
      groupName: v.optional(v.string()),
      categoryId: v.optional(v.string()),
      groupId: v.optional(v.string()),
      notes: v.optional(v.string()),
      isOptional: v.optional(v.boolean()),
      showSubhireOnDocs: v.optional(v.boolean()),
      supplierId: v.optional(v.string()),
      subhireOrderNumber: v.optional(v.string()),
      updatedAt: v.optional(v.number()),
    }),
    clear: v.array(v.string()),
  },
  handler: async (ctx, { id, set, clear }) => {
    await requireService(ctx);
    const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    if (!doc) throw new ConvexError("projectLineItems not found: " + id);
    if (clear.length === 0) {
      await ctx.db.patch(doc._id, set);
      return doc._id;
    }
    const { _id, _creationTime, ...rest } = doc;
    const merged: Record<string, unknown> = { ...rest, ...set };
    for (const k of clear) {
      if (LINE_NEVER_CLEAR.has(k)) continue;
      delete merged[k];
    }
    await ctx.db.replace(doc._id, merged as typeof rest);
    return doc._id;
  },
});

/**
 * Cascade-delete a line: its children (+ all units), then the line (+ its units).
 * Extracted as a plain function so mutations that can't call another mutation
 * (Convex forbids mutation→mutation) — e.g. projectWrites.deleteNative — reuse the
 * EXACT child-scan + unit-purge. Callers org-scope the line before invoking.
 */
export async function removeLineItemCascadeCore(ctx: MutationCtx, id: string): Promise<void> {
  const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
  if (!line) throw new ConvexError("projectLineItems not found: " + id);
  const children = await ctx.db
    // VERSION-SCOPE: safe — child/group rows are always stamped with their parent's versionId at write time (insert-side stamping + materializeVersionRowsNative's FK remap), and reached here only via an already-resolved, version-specific parent id — never mixes versions.
    .query("projectLineItems")
    .withIndex("by_parentLineItemId", (q) => q.eq("parentLineItemId", id))
    .collect();
  for (const c of children) await deleteLineWithUnits(ctx, c._id, c.id, c.organizationId);
  await deleteLineWithUnits(ctx, line._id, line.id, line.organizationId);
}

/** Cascade delete a line: its children (+ all units), then the line (+ its units). */
export const removeLineItemCascade = mutation({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    await requireService(ctx);
    await removeLineItemCascadeCore(ctx, id);
  },
});

// ─── Bulk (multi-select) operations ────────────────────────────────────────
/** Atomic reorder: assign sortOrder = index (+ optional groupName) per id. */
export const reorderLineItems = mutation({
  args: {
    orgId: v.string(),
    items: v.array(v.object({ id: v.string(), sortOrder: v.number(), groupName: v.optional(v.string()) })),
    now: v.number(),
  },
  handler: async (ctx, { orgId, items, now }) => {
    await requireService(ctx);
    for (const it of items) {
      const doc = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", it.id)).unique();
      // Per-item org re-check: by_cuid is a GLOBAL index, so without this a caller
      // could reorder another org's line items (mirrors reorderNative's guard).
      if (doc && doc.organizationId === orgId) await ctx.db.patch(doc._id, { sortOrder: it.sortOrder, groupName: it.groupName, updatedAt: now });
    }
  },
});

// ── Group G: asset reassignment (double-booking gate) + split-sibling merge ────

const DEAD_PROJECT_STATUSES = new Set(["CANCELLED", "RETURNED", "COMPLETED", "INVOICED"]);

// Mirrors convex/overbooking.ts's own MIN_TS — an unbounded-below range scan on
// projectStartDate sweeps in every not-yet-backfilled project (undefined sorts
// first in a Convex index), degrading the scoped scan below back into a
// whole-org read. See that file's comment for the full rationale.
const MIN_TS = -8_640_000_000_000_000;

/** Reassign a line's asset, re-checking free-in-window + writing in ONE mutation
 *  (the double-booking TOCTOU guard — OCC makes the check+write race-safe). */
export const swapLineItemAsset = mutation({
  returns: v.object({ lineItemId: v.string(), assetId: v.string() }),
  args: {
    organizationId: v.string(),
    lineItemId: v.string(),
    newAssetId: v.string(),
    now: v.number(),
    actor: v.object({ userId: v.string(), userName: v.string() }),
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    // Browser-direct (Phase 3 — replaces the swapLineItemAsset server action). Gates on
    // project:manage_line_items (it reassigns a line item's asset). The authoritative
    // double-booking guard + write below stay atomic (OCC re-check + patch, race-safe).
    await assertWritesEnabled(ctx, "lineItem");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.organizationId, "project", "manage_line_items");
    const actor = await resolveActor(ctx, a.actor);
    const line = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.lineItemId)).unique();
    if (!line || line.organizationId !== a.organizationId) throw new ConvexError("Line item not found");
    const newAsset = await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", a.newAssetId)).unique();
    if (!newAsset || newAsset.organizationId !== a.organizationId) throw new ConvexError("Target asset not found");
    if (line.modelId && newAsset.modelId !== line.modelId) throw new ConvexError("Target asset is a different model");
    if (newAsset.kitId) {
      const kit = await getKitByCuid(ctx, newAsset.kitId);
      throw assetInKitError(kit && kit.organizationId === a.organizationId ? kit.assetTag : newAsset.kitId);
    }
    if (newAsset.status === "RETIRED" || newAsset.status === "LOST" || newAsset.status === "SOLD") throw new ConvexError(`Asset ${newAsset.assetTag} is ${(newAsset.status as string).toLowerCase()}`);

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", line.projectId)).unique();
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const { start: startMs, end: endMs } = getProjectWindow(project ?? {});
    if (startMs != null && endMs != null) {
      // Range-scan only projects that could overlap [startMs, endMs] — instead of
      // collecting the whole org projects table on every asset reassign. TWO scans
      // (WS2 #941): rentalStartDate <= endMs (as before — its unbounded-below range
      // also sweeps in projectStartDate-unset rows, since undefined sorts first in a
      // Convex index) PLUS projectStartDate <= endMs, so a candidate whose PROJECT
      // window (e.g. an early load-in) starts before endMs is found even when its
      // rental window starts later. The JS getProjectWindow overlap check completes
      // the test on the merged candidate set; null-window projects are excluded.
      const candidates = new Map<string, Doc<"projects">>();
      for await (const p of ctx.db
        .query("projects")
        .withIndex("by_organizationId_rentalStartDate", (q) =>
          q.eq("organizationId", a.organizationId).lte("rentalStartDate", endMs),
        )) {
        candidates.set(p.id, p);
      }
      for await (const p of ctx.db
        .query("projects")
        .withIndex("by_organizationId_projectStartDate", (q) =>
          q.eq("organizationId", a.organizationId).gt("projectStartDate", MIN_TS).lte("projectStartDate", endMs),
        )) {
        candidates.set(p.id, p);
      }
      const overlapping = new Set<string>();
      for (const p of candidates.values()) {
        if (p.isTemplate) continue;
        if (DEAD_PROJECT_STATUSES.has(p.status ?? "")) continue;
        const { start: s, end: e } = getProjectWindow(p);
        if (s == null || e == null) continue;
        if (s <= endMs && e >= startMs) overlapping.add(p.id);
      }
      if (overlapping.size > 0) {
        const lineConflict = (await ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", a.newAssetId)).collect())
          .some((li) => li.organizationId === a.organizationId && li.status !== "CANCELLED" && li.id !== a.lineItemId && overlapping.has(li.projectId));
        let unitConflict = false;
        if (!lineConflict) {
          const units = (await ctx.db.query("projectLineItemUnits").withIndex("by_assetId", (q) => q.eq("assetId", a.newAssetId)).collect())
            .filter((u) => u.organizationId === a.organizationId && u.status !== "RETURNED" && u.lineItemId !== a.lineItemId);
          for (const u of units) {
            const ul = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", u.lineItemId)).unique();
            if (ul && ul.status !== "CANCELLED" && overlapping.has(ul.projectId)) { unitConflict = true; break; }
          }
        }
        if (lineConflict || unitConflict) throw new ConvexError(`Asset ${newAsset.assetTag} is already booked during this window`);
      }
    }
    await ctx.db.patch(line._id, { assetId: a.newAssetId, updatedAt: a.now });

    await writeActivityLog(ctx, {
      id: a.auditId,
      organizationId: a.organizationId,
      action: "UPDATE",
      entityType: "project",
      entityId: line.projectId,
      projectId: line.projectId,
      entityName: newAsset.assetTag ?? "line item",
      userId: actor.userId,
      userName: actor.userName,
      summary: `Swapped a conflicting line item onto asset ${newAsset.assetTag ?? a.newAssetId}`,
      createdAt: a.now,
    });

    return { lineItemId: a.lineItemId, assetId: a.newAssetId };
  },
});

/** Split-sibling collapse: move a sibling's units to the canonical line, repoint
 *  its check records, write the audit row, deactivate the sibling, bump canonical
 *  quantity — all atomic. (projectService repoint stays Prisma in the action.) */
export const mergeGroup = mutation({
  args: {
    organizationId: v.string(),
    canonicalId: v.string(),
    key: v.string(),
    runId: v.string(),
    moves: v.array(v.object({ siblingId: v.string(), assetId: v.optional(v.string()), bulkAssetId: v.optional(v.string()), quantity: v.number() })),
    now: v.number(),
  },
  handler: async (ctx, a) => {
    await requireService(ctx);
    // Scope the whole merge to the caller's org: by_cuid is a GLOBAL index, so verify
    // the canonical belongs to a.organizationId, and skip any sibling that doesn't —
    // BEFORE touching its units/check-records (they're fetched by the sibling id).
    const canon = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", a.canonicalId)).unique();
    if (!canon || canon.organizationId !== a.organizationId) throw new ConvexError("Forbidden: organization mismatch.");
    const canonicalUnits = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", a.canonicalId)).collect();
    const usedOrdinals = new Set(canonicalUnits.map((u) => u.ordinal));
    let quantityAdded = 0;

    for (const move of a.moves) {
      const sib = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", move.siblingId)).unique();
      if (!sib || sib.organizationId !== a.organizationId) continue; // per-item org re-check
      let unit: typeof canonicalUnits[number] | null = null;
      if (move.assetId) {
        unit = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId_assetId", (q) => q.eq("lineItemId", move.siblingId).eq("assetId", move.assetId!)).unique();
      } else if (move.bulkAssetId) {
        unit = (await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", move.siblingId)).collect()).find((u) => u.bulkAssetId === move.bulkAssetId) ?? null;
      }
      let movedUnitId: string | null = null;
      if (unit) {
        let ord = nextOrdinal([...usedOrdinals].map((o) => ({ ordinal: o })));
        while (usedOrdinals.has(ord)) ord += 1;
        usedOrdinals.add(ord);
        await ctx.db.patch(unit._id, { lineItemId: a.canonicalId, ordinal: ord, updatedAt: a.now });
        movedUnitId = unit.id;
      }
      // Repoint check records (Convex) — matched-asset/bulk rows also get lineItemUnitId.
      const crs = await ctx.db.query("checkRecords").withIndex("by_lineItemId", (q) => q.eq("lineItemId", move.siblingId)).collect();
      for (const cr of crs) {
        const matched = !!movedUnitId && (move.assetId ? cr.assetId === move.assetId : cr.bulkAssetId === move.bulkAssetId);
        await ctx.db.patch(cr._id, { lineItemId: a.canonicalId, ...(matched ? { lineItemUnitId: movedUnitId! } : {}) });
      }
      // Audit row (permanent).
      await ctx.db.insert("lineItemMergeMaps", {
        id: createId(), organizationId: a.organizationId, oldLineItemId: move.siblingId, canonicalLineItemId: a.canonicalId,
        movedUnitId: movedUnitId ?? undefined, checkRecordsRepointed: crs.length, serviceRepointed: false,
        notes: `${a.runId} | key=${a.key}`, mergedAt: a.now,
      });
      // Deactivate the sibling (keep row, drop booking footprint). `sib` is fetched +
      // org-verified at the top of the loop.
      const { _id, _creationTime, assetId: _a, bulkAssetId: _b, ...rest } = sib;
      await ctx.db.replace(_id, { ...rest, quantity: 0, status: "CANCELLED", notes: `[merged into ${a.canonicalId} (${a.runId})]`, updatedAt: a.now });
      quantityAdded += move.quantity;
    }

    // `canon` fetched + org-verified at the top.
    await ctx.db.patch(canon._id, { quantity: (canon.quantity ?? 0) + quantityAdded, updatedAt: a.now });
    await syncLineItemRollup(ctx, a.canonicalId);
    return { canonicalId: a.canonicalId };
  },
});

// ── CUSTOM (Phase C H) — relation lookups for delete-guards ──
export const listByAssetId = query({
  args: { assetId: v.string(), orgId: v.string() },
  handler: async (ctx, { assetId, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    return (await ctx.db.query("projectLineItems").withIndex("by_assetId", (q) => q.eq("assetId", assetId)).collect())
      .filter((r) => r.organizationId === orgId);
  },
});

/**
 * Line items referencing ONE model (via by_modelId), org-filtered. Replaces a
 * whole-org `projectLineItems.list` + JS `.filter(li => li.modelId === …)` on the
 * model-level availability check in addLineItem.
 */
export const listByModelId = query({
  args: { modelId: v.string(), orgId: v.string() },
  handler: async (ctx, { modelId, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    return (await ctx.db.query("projectLineItems").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).collect())
      .filter((r) => r.organizationId === orgId);
  },
});

/**
 * Line items referencing ANY of the given models (batched by_modelId scans in one
 * round-trip), org-filtered. Replaces a whole-org `projectLineItems.list` that
 * availability (computeOverbookedStatus) collected then JS-filtered by the project's
 * models. Deduped + capped.
 */
export const listByModelIds = query({
  args: { modelIds: v.array(v.string()), orgId: v.string() },
  handler: async (ctx, { modelIds, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const unique = [...new Set(modelIds)];
    if (unique.length > 1000) throw new ConvexError("projectLineItems.listByModelIds: too many modelIds (max 1000)");
    const groups = await Promise.all(
      unique.map((mid) => ctx.db.query("projectLineItems").withIndex("by_modelId", (q) => q.eq("modelId", mid)).collect()),
    );
    return groups.flat().filter((r) => r.organizationId === orgId);
  },
});

// ── CUSTOM (Phase C H) — by-kit lookup for kit delete-guards ──
export const listByKitId = query({
  args: { kitId: v.string(), orgId: v.string() },
  handler: async (ctx, { kitId, orgId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    return (await ctx.db.query("projectLineItems").withIndex("by_kitId", (q) => q.eq("kitId", kitId)).collect())
      .filter((r) => r.organizationId === orgId);
  },
});

// ─── agentOps annotations (Phase 5 domain slice, #1001) ──────────────────────
export const agentOps: AgentOpsAnnotations = {
  // Phase 4 (#1000) — swaps which physical asset backs a line item. Stock-
  // affecting but the double-booking OCC guard only allows swapping onto a
  // free, compatible, non-retired asset, and it's trivially reversible.
  swapLineItemAsset: { danger: "medium" },
  list: { summary: "List all project line items for an org.", danger: "low", mcpTier: 2 },
  listFlagged: { summary: "List flagged (faulty/overdue tag) line items for an org, oldest first.", danger: "low", mcpTier: 3 },
  getById: { summary: "Get one project line item by id.", danger: "low", mcpTier: 1 },
  listByProject: { summary: "List line items belonging to one project.", danger: "low", mcpTier: 1 },
  listByIds: { summary: "Batch point-read line items by id, scoped to one org.", danger: "low", mcpTier: 2 },
  listByProjectIds: { summary: "Batch line-item lookup across a fixed set of projects in one call.", danger: "low", mcpTier: 3 },
  listByAssetId: { summary: "List line items referencing one asset (delete-guard lookup).", danger: "low", mcpTier: 3 },
  listByModelId: { summary: "List line items referencing one model.", danger: "low", mcpTier: 2 },
  listByModelIds: { summary: "Batch line-item lookup across many models in one call.", danger: "low", mcpTier: 3 },
  listByKitId: { summary: "List line items referencing one kit (delete-guard lookup).", danger: "low", mcpTier: 3 },
};
