import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { requireOrgPermission, callerMayRead } from "./lib/auth";
import { ReadBudget } from "./lib/readBudget";
import { MAX_UNITS_PER_LINE } from "./lib/boundedRead";
import type { Doc } from "./_generated/dataModel";
import { outboundFor } from "./warehouseList";
import { poFactsFor, summariseUnitChecks, type CheckRecordLite } from "./lib/warehouseRowFacts";
import { jobCostRedactor } from "./lib/crewPayVisibility";
import { getKitByCuid } from "./lib/kits";
import { gearBundleCostGuard } from "./lib/gearCostRedact";
import { liveRows, requireLiveVersionId } from "./lib/versionScope";
import { internalIndexOf, loadVersionRows } from "./lib/internalLineRead";


/**
 * BROWSER-facing composite for the WAREHOUSE detail page (Phase 2 native reads).
 * Returns the warehouse page's data as RAW docs so the client reconstructs
 * `{ ...project, lineItems, client, location }` from ONE live subscription
 * (replacing the version-vector doorbell → the old getProjectForWarehouse
 * refetch; that action is deleted). Gated on requireOrgPermission(project, read).
 *
 * Referenced-only: assets/bulks point-read by the ids the lines AND units
 * reference; kits/models/suppliers by line refs; categories by referenced models;
 * model/kit check-item counts computed for referenced models/kits only. Returns
 * `null` when the project is missing / not in the org / a template (the page shows
 * its not-found state).
 */
async function readWarehouseDetail(ctx: QueryCtx, projectId: string, orgId: string) {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).unique();
  if (!project || project.organizationId !== orgId || project.isTemplate === true) return null;

  // LIVE-ONLY (#1228) — warehouse dispatch/pack/return always operates on the
  // live plan; there is no non-live-version warehouse concept.
  const lineItems = await liveRows(ctx, project, "projectLineItems");
  const lineItemIds = lineItems.map((li) => li.id);

  const unitArrays = await Promise.all(
    lineItemIds.map((id) =>
      ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", id)).collect(),
    ),
  );
  const units = unitArrays.flat().filter((u) => u.organizationId === orgId);

  const uniq = (arr: Array<string | undefined | null>): string[] => [
    ...new Set(arr.filter((x): x is string => !!x)),
  ];
  // assets/bulks referenced on BOTH lines and units (the warehouse attach pipeline).
  const refAssetIds = uniq([...lineItems.map((li) => li.assetId), ...units.map((u) => u.assetId)]);
  const refBulkIds = uniq([...lineItems.map((li) => li.bulkAssetId), ...units.map((u) => u.bulkAssetId)]);
  const refKitIds = uniq(lineItems.map((li) => li.kitId));
  const refModelIds = uniq(lineItems.map((li) => li.modelId));
  const refSupplierIds = uniq(lineItems.map((li) => li.supplierId));

  const pr = <T>(rows: Promise<T | null>[]) => Promise.all(rows);
  const [assetDocs, bulkDocs, kitDocs, modelDocs, supplierDocs] = await Promise.all([
    pr(refAssetIds.map((id) => ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    pr(refBulkIds.map((id) => ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    pr(refKitIds.map((id) => getKitByCuid(ctx, id))),
    pr(refModelIds.map((id) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
    pr(refSupplierIds.map((id) => ctx.db.query("suppliers").withIndex("by_cuid", (q) => q.eq("id", id)).unique())),
  ]);

  const inOrg = <T extends { organizationId?: string | null }>(arr: (T | null)[]) =>
    arr.filter((d): d is T => d !== null && d.organizationId === orgId);

  // A `noFinancials` key never sees what the gear cost to own (sell rates stay): absent, never zeroed.
  const cost = await gearBundleCostGuard(ctx);
  const models = inOrg(modelDocs).map(cost.model);
  const refCategoryIds = uniq(models.map((m) => m.categoryId));
  const categoryDocs = await pr(
    refCategoryIds.map((id) => ctx.db.query("categories").withIndex("by_cuid", (q) => q.eq("id", id)).unique()),
  );

  // Referenced-only check-item counts (model + kit).
  const kits = inOrg(kitDocs).map(cost.kit);
  const [modelCountEntries, kitCountEntries] = await Promise.all([
    Promise.all(
      models.map(async (m) => {
        const rows = await ctx.db.query("modelCheckItems").withIndex("by_modelId", (q) => q.eq("modelId", m.id)).collect();
        return [m.id, rows.filter((r) => r.organizationId === orgId).length] as const;
      }),
    ),
    Promise.all(
      kits.map(async (k) => {
        const rows = await ctx.db.query("kitCheckItems").withIndex("by_kitId", (q) => q.eq("kitId", k.id)).collect();
        return [k.id, rows.filter((r) => r.organizationId === orgId).length] as const;
      }),
    ),
  ]);

  // Internal gear (FEATUREDOCS/10): ONE derived verdict per line, from the live version's own lines, groups and
  // categories (never a stored copy); the Internal categories are what the warehouse's add may place a line in.
  const versionRows = await loadVersionRows(ctx, requireLiveVersionId(project), orgId, project.id);
  const internalIndex = internalIndexOf(versionRows);
  const internalLineIds = lineItems.filter((l) => internalIndex.line(l.id).internal).map((l) => l.id);
  const internalCategories = versionRows.categories
    .filter((c) => internalIndex.category(c.id))
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((c) => ({ id: c.id, name: c.name }));

  const client = project.clientId
    ? await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", project.clientId!)).unique()
    : null;
  const location = project.locationId
    ? await ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", project.locationId!)).unique()
    : null;

  return {
    // Job-level cost and margin follow the job-cost rule (owner ruling
    // 2026-11-24): absent for a caller without invoice:read and for a noFinancials key.
    project: (await jobCostRedactor(ctx, orgId))(project),
    lineItems,
    internalLineIds,
    internalCategories,
    units,
    assets: inOrg(assetDocs).map(cost.asset),
    bulkAssets: inOrg(bulkDocs).map(cost.bulk),
    kits,
    models,
    suppliers: inOrg(supplierDocs),
    orgCategories: inOrg(categoryDocs),
    modelCheckCounts: Object.fromEntries(modelCountEntries) as Record<string, number>,
    kitCheckCounts: Object.fromEntries(kitCountEntries) as Record<string, number>,
    client: client && client.organizationId === orgId ? client : null,
    location: location && location.organizationId === orgId ? location : null,
  };
}

export const bundle = query({
  args: { projectId: v.string(), orgId: v.string() },
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    return readWarehouseDetail(ctx, projectId, orgId);
  },
});

/** Documents one `rowFacts` call may read beyond the lines and units (Convex caps a query at 16,384). */
const ROW_FACTS_BUDGET = 3000;
const CHECKS_PER_LINE = 60;

/**
 * The warehouse job page's DERIVED row facts (spec 9.2, mockup `.sub` / unit chips / header), one bounded live
 * read beside `bundle`: the shelf each unit's asset sits on, the latest check result per unit, the PO a short
 * line waits on, the accessories left behind for this job, and the header's truck + packer. Nothing is stored;
 * a cut sets `truncated` and the page prints nothing for what the cut dropped (never a guessed pass).
 */
export const rowFacts = query({
  args: { projectId: v.string(), orgId: v.string() },
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).unique();
    if (!project || project.organizationId !== orgId || project.isTemplate === true) return null;
    const budget = new ReadBudget(ROW_FACTS_BUDGET);
    const lines = (await liveRows(ctx, project, "projectLineItems")).filter((l) => l.organizationId === orgId);
    const [shelves, checks, purchaseOrders, skipped, header] = await Promise.all([
      shelvesFor(ctx, orgId, lines, budget),
      checksFor(ctx, orgId, lines, budget),
      purchaseOrdersFor(ctx, orgId, projectId, budget),
      skippedFor(ctx, orgId, lines, budget),
      headerFor(ctx, orgId, project),
    ]);
    return { shelves, checks, purchaseOrders, skipped, header, truncated: budget.truncated };
  },
});

/** Every line's units, drawn from the page's ONE read budget: a line the budget cannot cover contributes none and sets `truncated` (never a silent slice). */
async function unitsWithinBudget(ctx: QueryCtx, lineIds: string[], budget: ReadBudget) {
  const out: Doc<"projectLineItemUnits">[] = [];
  for (const id of lineIds) {
    const room = Math.min(budget.left, MAX_UNITS_PER_LINE);
    if (room <= 0) {
      budget.take(1);
      continue;
    }
    const rows = await ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", id)).take(room);
    budget.take(rows.length);
    if (rows.length === room) budget.truncated = true;
    out.push(...rows);
  }
  return out;
}

/** assetId / bulkAssetId -> the name of the location it sits in (units' and lines' own assets). */
async function shelvesFor(ctx: QueryCtx, orgId: string, lines: Array<{ id: string; assetId?: string; bulkAssetId?: string }>, budget: ReadBudget): Promise<Record<string, string>> {
  const units = await unitsWithinBudget(ctx, lines.map((l) => l.id), budget);
  const assetIds = [...new Set([...lines.map((l) => l.assetId), ...units.map((u) => u.assetId)].filter((x): x is string => !!x))];
  const bulkIds = [...new Set([...lines.map((l) => l.bulkAssetId), ...units.map((u) => u.bulkAssetId)].filter((x): x is string => !!x))];
  const grant = budget.take(assetIds.length + bulkIds.length);
  const wanted = [...assetIds.map((id) => ["assets", id] as const), ...bulkIds.map((id) => ["bulkAssets", id] as const)].slice(0, grant);
  const docs = await Promise.all(wanted.map(async ([table, id]) => {
    const d = table === "assets"
      ? await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).unique()
      : await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).unique();
    return d && d.organizationId === orgId && d.locationId ? ([id, d.locationId] as const) : null;
  }));
  const locIds = [...new Set(docs.flatMap((d) => (d ? [d[1]] : [])))];
  const locs = await Promise.all(locIds.slice(0, budget.take(locIds.length)).map((id) => ctx.db.query("locations").withIndex("by_cuid", (q) => q.eq("id", id)).unique()));
  const nameById = new Map(locs.flatMap((l) => (l && l.organizationId === orgId ? [[l.id, l.name] as const] : [])));
  const out: Record<string, string> = {};
  for (const d of docs) if (d && nameById.has(d[1])) out[d[0]] = nameById.get(d[1])!;
  return out;
}

async function checksFor(ctx: QueryCtx, orgId: string, lines: Array<{ id: string }>, budget: ReadBudget) {
  const records: CheckRecordLite[] = [];
  for (const l of lines) {
    const n = budget.take(CHECKS_PER_LINE);
    if (n === 0) break;
    const rows = await ctx.db.query("checkRecords").withIndex("by_lineItemId", (q) => q.eq("lineItemId", l.id)).order("desc").take(n);
    for (const r of rows) if (r.organizationId === orgId) records.push(r);
  }
  return summariseUnitChecks(records);
}

/** The open sub-hire order covering a model on this job (`PO-118 due Mon`); needs sub-hire read. */
async function purchaseOrdersFor(ctx: QueryCtx, orgId: string, projectId: string, budget: ReadBudget) {
  if (!(await callerMayRead(ctx, orgId, "subHire"))) return [];
  const heads = (await ctx.db.query("subHires").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).take(budget.take(50))).filter((h) => h.organizationId === orgId);
  const orders = await Promise.all(heads.map(async (h) => {
    const items = await ctx.db.query("subHireItems").withIndex("by_subHireId", (q) => q.eq("subHireId", h.id)).take(budget.take(100));
    const po = h.supplierOrderId ? await ctx.db.query("supplierOrders").withIndex("by_cuid", (q) => q.eq("id", h.supplierOrderId!)).unique() : null;
    const own = po && po.organizationId === orgId ? po : null;
    return { number: own?.orderNumber ?? h.orderNumber, dueAt: own?.expectedDate ?? h.hireStart, status: h.status, modelIds: items.flatMap((i) => (i.modelId ? [i.modelId] : [])) };
  }));
  return poFactsFor(orders);
}

/** One entry per accessory the parent line's plan leaves behind, with the reason typed when it was skipped. */
async function skippedFor(ctx: QueryCtx, orgId: string, lines: Array<{ id: string; accessoryPlan?: { excluded: string[]; excludedReasons?: Array<{ bulkAssetId: string; reason: string }> } | null }>, budget: ReadBudget) {
  const out: SkippedFact[] = [];
  for (const l of lines) {
    for (const key of l.accessoryPlan?.excluded ?? []) {
      if (key.startsWith("custom:") || budget.take(2) < 2) continue;
      const fact = await skippedFact(ctx, orgId, l, key);
      if (fact) out.push(fact);
    }
  }
  return out;
}

type SkippedFact = { lineItemId: string; accessoryId: string; name: string; tag: string | null; reason: string | null };

/** One excluded accessory of a line, named from its bulk asset's model; `null` for a foreign / missing asset. */
async function skippedFact(
  ctx: QueryCtx, orgId: string,
  l: { id: string; accessoryPlan?: { excludedReasons?: Array<{ bulkAssetId: string; reason: string }> } | null },
  key: string,
): Promise<SkippedFact | null> {
  const bulk = await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", key)).unique();
  if (!bulk || bulk.organizationId !== orgId) return null;
  const model = bulk.modelId ? await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", bulk.modelId!)).unique() : null;
  return {
    lineItemId: l.id, accessoryId: key, name: model && model.organizationId === orgId ? model.name : bulk.assetTag, tag: bulk.assetTag,
    reason: l.accessoryPlan?.excludedReasons?.find((r) => r.bulkAssetId === key)?.reason.trim() || null,
  };
}

/** The header's truck line (the job's earliest outbound service) and the packer's name. */
async function headerFor(ctx: QueryCtx, orgId: string, project: { liveVersionId?: string; packerUserId?: string }) {
  const outbound = project.liveVersionId ? (await outboundFor(ctx, project.liveVersionId, orgId)).outbound : null;
  const packer = project.packerUserId ? await ctx.db.query("users").withIndex("by_cuid", (q) => q.eq("id", project.packerUserId!)).first() : null;
  return { outbound, packerName: packer?.name ?? null };
}
