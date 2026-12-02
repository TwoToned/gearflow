import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { callerMayRead, requireOrgReadFor } from "./lib/auth";
import { matchesSearch, compareValues, paginateItems } from "./lib/listQuery";
import { assetCostGuard, bulkAssetCostGuard } from "./lib/gearCostRedact";
import { assetInSegment, assetSegmentCounts, dueAssetMap, parseAssetSegment } from "./lib/assetAttention";
import { resolveNow } from "./lib/projectSegments";
import { placeParentName } from "./lib/placeShelf";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * The Assets registry's MIXED table (spec §9b.4, A6): serial units and bulk stock lines in ONE
 * paginated, sorted list (`Serial` prints `bulk`, the model line `37 of 48 in`). Read-only; derived
 * on read, nothing stored. The two row kinds keep their own guards: serial units need `asset:read`,
 * bulk lines are added only for a caller who can ALSO read `bulkAsset` (the same RBAC + agent scope the
 * separate bulk list demands), and each kind's cost columns are redacted by its own guard.
 *
 * Segments follow the bulk list's rule: only All and Retired apply to a bulk line (it has no per-unit
 * status, deployment or test-tag schedule), so every serial-only segment lists serial units only. A
 * `condition` filter lists serial units only (bulk stock has no condition). The sort is an allow-list with
 * no cost key, so it can never leak a hidden cost by order.
 */
export const MIXED_SORT_KEYS = ["assetTag", "model", "category", "serialNumber", "status", "condition", "location"] as const;

const A_STATUS_RANK: Record<string, number> = { AVAILABLE: 0, CHECKED_OUT: 1, IN_MAINTENANCE: 2, RETIRED: 3, LOST: 4, RESERVED: 5, SOLD: 6 };
const B_STATUS_RANK: Record<string, number> = { ACTIVE: 0, LOW_STOCK: 1, OUT_OF_STOCK: 2, RETIRED: 3 };
const A_CONDITION_RANK: Record<string, number> = { NEW: 0, GOOD: 1, FAIR: 2, POOR: 3, DAMAGED: 4 };

const anyOf = (list: string[] | undefined, v: string | null | undefined) => !list || list.length === 0 || (v != null && list.includes(v));
const anyTag = (list: string[] | undefined, tags: string[] | null | undefined) => !list || list.length === 0 || (tags ?? []).some((t) => list.includes(t));

/** Bulk lines join the table only for a caller who may read them: the agent scope AND the member's live role. */
async function canReadBulk(ctx: QueryCtx, orgId: string): Promise<boolean> {
  try {
    await requireOrgReadFor(ctx, orgId, "bulkAsset");
  } catch {
    return false; // an agent key without bulkAsset:read: the guard throws, and the list simply omits bulk lines
  }
  return callerMayRead(ctx, orgId, "bulkAsset");
}

export const listPage = query({
  args: {
    orgId: v.string(),
    search: v.optional(v.string()),
    statusIn: v.optional(v.array(v.string())),
    conditionIn: v.optional(v.array(v.string())),
    locationIdIn: v.optional(v.array(v.string())),
    categoryIdIn: v.optional(v.array(v.string())),
    tagsHasSome: v.optional(v.array(v.string())),
    modelIdIn: v.optional(v.array(v.string())),
    segment: v.optional(v.string()),
    now: v.optional(v.number()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sortBy: v.optional(v.string()),
    sortOrder: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
  },
  handler: async (ctx, a) => {
    await requireOrgReadFor(ctx, a.orgId, "asset");
    const withBulk = await canReadBulk(ctx, a.orgId);
    const segment = parseAssetSegment(a.segment);
    const now = resolveNow(a.now);
    const due =(await dueAssetMap(ctx, a.orgId, now)).due;
    const active = segment !== "retired";
    const bulkApplies = withBulk && (segment === "all" || segment === "retired") && !(a.conditionIn && a.conditionIn.length > 0);
    const page = a.page ?? 1;
    const pageSize = a.pageSize ?? 25;
    const assetCost = await assetCostGuard(ctx);
    const bulkCost = await bulkAssetCostGuard(ctx);
    const sortBy = (MIXED_SORT_KEYS as readonly string[]).includes(a.sortBy ?? "") ? (a.sortBy as string) : "assetTag";
    const dir: 1 | -1 = a.sortOrder === "desc" ? -1 : 1;

    const [assets, bulks, models, categories, locations] = await Promise.all([
      ctx.db.query("assets").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect(), // r9.8-ok: server-side filter/sort/paginate over the org set, as assets.listPage — see docs/exceptions.md R-8.3.3
      bulkApplies ? ctx.db.query("bulkAssets").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect() : Promise.resolve([]), // r9.8-ok: same
      ctx.db.query("models").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect(), // r9.8-ok: bounded per-org catalog/config map (list enrichment) — see docs/exceptions.md R-8.3.3
      ctx.db.query("categories").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect(), // r9.8-ok: same
      ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect(), // r9.8-ok: same
    ]);
    const modelMap = new Map(models.map((m) => [m.id, m]));
    const categoryMap = new Map(categories.map((c) => [c.id, c]));
    const locationMap = new Map(locations.map((l) => [l.id, l]));
    const categoryIdOf = (modelId: string) => modelMap.get(modelId)?.categoryId;
    const modelName = (modelId: string) => modelMap.get(modelId)?.name;
    const categoryName = (modelId: string) => categoryMap.get(categoryIdOf(modelId) ?? "")?.name ?? "";
    const locName = (id: string | null | undefined) => (id ? locationMap.get(id)?.name : null) ?? null;

    type Row = { kind: "serialized"; doc: (typeof assets)[number] } | { kind: "bulk"; doc: (typeof bulks)[number] };
    const rows: Row[] = [];
    for (const r of assets) {
      const status = r.status ?? "AVAILABLE";
      if ((r.isActive ?? true) !== active) continue;
      if (!anyOf(a.statusIn, status) || !anyOf(a.conditionIn, r.condition ?? "GOOD")) continue;
      if (!anyOf(a.locationIdIn, r.locationId) || !anyOf(a.categoryIdIn, categoryIdOf(r.modelId)) || !anyOf(a.modelIdIn, r.modelId) || !anyTag(a.tagsHasSome, r.tags)) continue;
      if (!assetInSegment(r, segment, due, now)) continue;
      if (a.search && !matchesSearch([r.assetTag, r.serialNumber, r.customName, modelName(r.modelId), locName(r.locationId)], a.search)) continue;
      rows.push({ kind: "serialized", doc: r });
    }
    for (const b of bulks) {
      if ((b.isActive ?? true) !== active) continue;
      if (!anyOf(a.statusIn, b.status ?? "ACTIVE") || !anyOf(a.locationIdIn, b.locationId) || !anyOf(a.categoryIdIn, categoryIdOf(b.modelId))) continue;
      if (!anyOf(a.modelIdIn, b.modelId) || !anyTag(a.tagsHasSome, b.tags)) continue;
      if (a.search && !matchesSearch([b.assetTag, modelName(b.modelId), locName(b.locationId)], a.search)) continue;
      rows.push({ kind: "bulk", doc: b });
    }

    const keyOf = (r: Row): unknown => {
      const modelId = r.doc.modelId;
      switch (sortBy) {
        case "model": return modelName(modelId);
        case "category": return categoryName(modelId);
        case "serialNumber": return r.kind === "serialized" ? r.doc.serialNumber : null;
        case "status": return r.kind === "serialized" ? A_STATUS_RANK[r.doc.status ?? "AVAILABLE"] : B_STATUS_RANK[r.doc.status ?? "ACTIVE"];
        case "condition": return r.kind === "serialized" ? A_CONDITION_RANK[r.doc.condition ?? "GOOD"] : null;
        case "location": return locName(r.doc.locationId);
        default: return r.doc.assetTag;
      }
    };
    const sorted = [...rows].sort((x, y) => compareValues(keyOf(x), keyOf(y), dir));
    const { items, total, totalPages } = paginateItems(sorted, page, pageSize);

    const out = items.map((r) => {
      const model = modelMap.get(r.doc.modelId) ?? null;
      const category = model?.categoryId ? (categoryMap.get(model.categoryId) ?? null) : null;
      const location = r.doc.locationId ? (locationMap.get(r.doc.locationId) ?? null) : null;
      const shelf = placeParentName(r.doc.locationId, locationMap);
      if (r.kind === "serialized") {
        const cost = assetCost;
        return { kind: "serialized" as const, ...cost.row(r.doc), model: model ? { ...cost.model(model), category } : null, location, locationParentName: shelf };
      }
      const b = r.doc;
      return {
        kind: "bulk" as const,
        ...bulkCost.row({ id: b.id, organizationId: b.organizationId, modelId: b.modelId, assetTag: b.assetTag, totalQuantity: b.totalQuantity ?? 0, availableQuantity: b.availableQuantity ?? 0, purchasePricePerUnit: b.purchasePricePerUnit ?? null }),
        locationId: b.locationId ?? null,
        status: b.status ?? "ACTIVE",
        tags: b.tags ?? [],
        isActive: b.isActive ?? true,
        model: model ? { ...bulkCost.model(model), category } : null,
        location,
        locationParentName: shelf,
      };
    });
    // The strip's counts: serial units only (the same `assetSegmentCounts` the serial list prints).
    const segmentCounts = assetSegmentCounts(assets, due, now);
    return { rows: out, total, page, pageSize, totalPages, segmentCounts };
  },
});

export const agentOps: AgentOpsAnnotations = {
  listPage: { summary: "The Assets registry as one table: serial units and bulk stock lines together, filtered, sorted and paginated.", danger: "low", mcpTier: 2 },
};
