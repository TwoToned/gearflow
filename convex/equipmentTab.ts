import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { callerMayRead, requireOrgPermission } from "./lib/auth";
import { modelCustomAccessoryKey } from "./lib/fulfillment";
import { getKitByCuid } from "./lib/kits";
import { gearBundleCostGuard } from "./lib/gearCostRedact";
import { resolveVersionId, versionRows } from "./lib/versionScope";

/**
 * BROWSER-facing composite for the project EQUIPMENT EDITING TAB (Phase 5 native
 * reads). Returns, as RAW docs, everything the tab's six server-action reads
 * (getProjectCategories / getUncategorizedLineItems / getUncategorized{SubHire,
 * Project}Groups / getSubHires) need, so the client reconstructs all of them from
 * ONE live subscription instead of re-fetching six server actions on every change
 * (the old useProjectEquipmentLiveSync doorbell → refetch path, the source of the
 * slow cross-tab propagation). Gated on requireOrgPermission(project, read).
 *
 * Overbooking is NOT here — it stays on overbooking.bundle (already browser-safe)
 * and computeOverbookedStatus (kept as-is; see equipment-tab-reconstruct).
 */
const EMPTY_EQUIPMENT_TAB = {
  lineItems: [], units: [], categories: [], groups: [], categorySlots: [],
  subHires: [], subHireGroups: [], subHireItems: [], assets: [], bulkAssets: [],
  kits: [], models: [], suppliers: [], orgCategories: [],
  orderPaperwork: [], optionalAccessories: [],
};

/** The most files one order's paperwork count reads (a count past this prints as the cap). */
const PAPERWORK_FILE_CAP = 50;

/**
 * Per sub-hire order, the paperwork the Orders row prints: the linked purchase order's number and the files
 * attached to it (the order's own `subHireMedia` plus the PO's `supplierOrderFiles`). Derived on read, never
 * stored. Both are supplier data, so a caller who may not read suppliers gets an empty list (absent, not zero).
 */
async function readOrderPaperwork(ctx: QueryCtx, orgId: string, subHires: Doc<"subHires">[]) {
  if (!(await callerMayRead(ctx, orgId, "supplier"))) return [];
  return Promise.all(
    subHires.map(async (sh) => {
      const po = sh.supplierOrderId
        ? await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", sh.supplierOrderId as string)).first()
        : null;
      const ownPo = po && po.organizationId === orgId ? po : null;
      const [media, poFiles] = await Promise.all([
        ctx.db.query("subHireMedia").withIndex("by_subHireId", (q) => q.eq("subHireId", sh.id)).take(PAPERWORK_FILE_CAP),
        ownPo
          ? ctx.db.query("supplierOrderFiles").withIndex("by_orderId", (q) => q.eq("orderId", ownPo.id)).take(PAPERWORK_FILE_CAP)
          : Promise.resolve([]),
      ]);
      const own = (r: { organizationId: string }) => r.organizationId === orgId;
      return {
        subHireId: sh.id,
        poOrderId: ownPo?.id ?? null,
        poNumber: ownPo?.orderNumber ?? null,
        fileCount: media.filter(own).length + poFiles.filter(own).length,
      };
    }),
  );
}

/** Most catalog accessories read per model (matches the add form's own cap). */
const ACCESSORY_CATALOG_CAP = 200;

/**
 * Each referenced model's OPTIONAL accessories, keyed the way `accessoryPlan.added` keys them (a bulk asset id, or
 * `m:<row id>` for free text), so a line row can say `n optional not added` without opening the editor. Derived.
 */
async function readOptionalAccessories(ctx: QueryCtx, orgId: string, modelIds: string[]) {
  // Catalogue data: a caller who may not read models gets an empty list (absent, so the client prints no count).
  if (!(await callerMayRead(ctx, orgId, "model"))) return [];
  const rows = await Promise.all(
    modelIds.map(async (modelId) => {
      const [bulk, custom] = await Promise.all([
        ctx.db.query("modelBulkAccessories").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(ACCESSORY_CATALOG_CAP),
        ctx.db.query("modelCustomAccessories").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(ACCESSORY_CATALOG_CAP),
      ]);
      const keys = [
        ...bulk.filter((a) => a.organizationId === orgId && a.inclusion === "OPTIONAL").map((a) => a.bulkAssetId),
        ...custom.filter((a) => a.organizationId === orgId && a.inclusion === "OPTIONAL").map((a) => modelCustomAccessoryKey(a.id)),
      ];
      return { modelId, keys };
    }),
  );
  return rows.filter((r) => r.keys.length > 0);
}

async function readEquipmentTab(ctx: QueryCtx, projectId: string, orgId: string, versionId?: string) {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  // Missing/cross-org project: same graceful-empty behaviour the old
  // by_projectId reads had (they returned [] rather than throwing) — there
  // is no version id to resolve without a project row.
  if (!project || project.organizationId !== orgId) return EMPTY_EQUIPMENT_TAB;
  // #1228: the VIEWED version (an explicit versionId, or the project's live
  // one) — a non-live version's Equipment tab renders through this SAME
  // reconstruction, per docs/designs/project-versioning-v2.md's "identical
  // copy/labels to the live tab" requirement.
  const targetVersionId = resolveVersionId(project, versionId);
  const [rawLineItems, rawCategories, rawGroups, rawSubHires] = await Promise.all([
    versionRows(ctx, "projectLineItems", targetVersionId),
    versionRows(ctx, "projectCategories", targetVersionId),
    versionRows(ctx, "projectGroups", targetVersionId),
    ctx.db.query("subHires").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect(),
  ]);

  // `requireOrgPermission` validates the CALLER's org, not the project's — and it
  // short-circuits entirely for the service token. `projectId` is caller-supplied,
  // so without this filter a foreign projectId returns another org's equipment.
  // Everything below derives from these four, so filtering here covers the whole
  // bundle (slots come from categories; sub-hire groups/items from subHires).
  const ownedBy = <T extends { organizationId: string }>(rows: T[]) =>
    rows.filter((r) => r.organizationId === orgId);

  const lineItems = ownedBy(rawLineItems);
  const categories = ownedBy(rawCategories);
  const groups = ownedBy(rawGroups);
  const subHires = ownedBy(rawSubHires);

  // Category slots: one indexed read per category (typically ≤10).
  const slotArrays = await Promise.all(
    categories.map((c) =>
      // VERSION-SCOPE: safe — categorySlots has no versionId of its own — reached only through an already version-scoped parent row (projectCategoryId/projectGroupId/subHireGroupId/lineItemId); see categorySlots' schema.ts comment.
      ctx.db.query("categorySlots").withIndex("by_projectCategoryId", (q) => q.eq("projectCategoryId", c.id)).collect(),
    ),
  );
  const categorySlots = slotArrays.flat();

  // Per-unit fulfillment rows (which specific serial is prepped/deployed/returned
  // on each line) — one indexed read per line item, mirroring the pull-sheet /
  // getProjectForWarehouse reconstructs. Feeds the equipment tab's per-unit asset
  // display; `ownedBy` re-asserts org ownership (belt-and-braces; units carry
  // `organizationId`). Every status is kept — RETURNED units are the "what went
  // out" history and must survive check-in + close-out in this view.
  const unitArrays = await Promise.all(
    lineItems.map((li) =>
      ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", li.id)).collect(),
    ),
  );
  const units = ownedBy(unitArrays.flat());

  // Sub-hire groups + items: per sub-hire.
  const subHireIds = subHires.map((s) => s.id);
  const [shGroupArrays, shItemArrays] = await Promise.all([
    Promise.all(subHireIds.map((id) => ctx.db.query("subHireGroups").withIndex("by_subHireId", (q) => q.eq("subHireId", id)).collect())),
    Promise.all(subHireIds.map((id) => ctx.db.query("subHireItems").withIndex("by_subHireId", (q) => q.eq("subHireId", id)).collect())),
  ]);
  const subHireGroups = shGroupArrays.flat();
  const subHireItems = shItemArrays.flat();

  // Referenced-only point reads (by id), NEVER whole-org catalog loads — the
  // attach maps key by id, so loading exactly what the project references yields
  // identical attachments to the old whole-org load (parity-by-construction) at
  // O(referenced) cost. assets/bulks/kits referenced by line items; models by
  // line items; suppliers by line items AND sub-hires; categories by the
  // referenced models' categoryId (resolveAttachedModel nests the model's
  // category). This mirrors getProjectCategories' refIdsFromLineItems fix, and
  // extends referenced-only to models/suppliers/categories too.
  const uniq = (arr: Array<string | undefined | null>): string[] => [
    ...new Set(arr.filter((x): x is string => !!x)),
  ];
  // Assets/bulks referenced by LINE-level FKs AND by per-unit fulfillment rows.
  // A multi-quantity serialised line keeps its serials on `projectLineItemUnits`
  // (its own `assetId` is null), so without the unit ids here those assets are
  // never loaded and their tag resolves to null — the per-unit serials render
  // blank on the equipment tab. Include both.
  const refAssetIds = uniq([
    ...lineItems.map((li) => li.assetId),
    ...units.map((u) => u.assetId),
  ]);
  const refBulkIds = uniq([
    ...lineItems.map((li) => li.bulkAssetId),
    ...units.map((u) => u.bulkAssetId),
  ]);
  const refKitIds = uniq(lineItems.map((li) => li.kitId));
  const refModelIds = uniq(lineItems.map((li) => li.modelId));
  const refSupplierIds = uniq([
    ...lineItems.map((li) => li.supplierId),
    ...subHires.map((s) => s.supplierId),
  ]);

  // Per-table point reads (each keeps its full Doc type — the attach maps and the
  // client reconstruction read concrete fields like id/categoryId/assetTag).
  const byCuid = <T>(rows: Promise<T | null>[]) => Promise.all(rows);
  const [assetDocs, bulkDocs, kitDocs, modelDocs, supplierDocs] = await Promise.all([
    byCuid(refAssetIds.map((id) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    byCuid(refBulkIds.map((id) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    byCuid(refKitIds.map((id) => getKitByCuid(ctx, id))),
    byCuid(refModelIds.map((id) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    byCuid(refSupplierIds.map((id) => ctx.db.query("suppliers").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
  ]);

  const inOrg = <T extends { organizationId?: string | null }>(arr: (T | null)[]) =>
    arr.filter((d): d is T => d !== null && d.organizationId === orgId);

  // A `noFinancials` key never sees what the gear cost to own (sell rates stay): absent, never zeroed.
  const cost = await gearBundleCostGuard(ctx);
  const models = inOrg(modelDocs).map(cost.model);
  const suppliers = inOrg(supplierDocs);

  // Categories referenced by the (in-org) models, point-read by id.
  const refCategoryIds = uniq(models.map((m) => m.categoryId));
  const categoryDocs = await Promise.all(
    refCategoryIds.map((id) => ctx.db.query("categories").withIndex("by_cuid", (q) => q.eq("id", id)).unique()),
  );

  const [orderPaperwork, optionalAccessories] = await Promise.all([
    readOrderPaperwork(ctx, orgId, subHires),
    readOptionalAccessories(ctx, orgId, models.map((m) => m.id)),
  ]);

  return {
    orderPaperwork,
    optionalAccessories,
    lineItems,
    units,
    categories,
    groups,
    categorySlots,
    subHires,
    subHireGroups,
    subHireItems,
    assets: inOrg(assetDocs).map(cost.asset),
    bulkAssets: inOrg(bulkDocs).map(cost.bulk),
    kits: inOrg(kitDocs).map(cost.kit),
    models,
    suppliers,
    orgCategories: inOrg(categoryDocs),
  };
}

export const bundle = query({
  // #1228: optional versionId, defaulting to the project's live version —
  // additive-only per the stable-contract ratchet.
  args: { projectId: v.string(), orgId: v.string(), versionId: v.optional(v.string()) },
  handler: async (ctx, { projectId, orgId, versionId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    return readEquipmentTab(ctx, projectId, orgId, versionId);
  },
});
