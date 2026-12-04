import { v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { callerMayRead, requireOrgReadFor } from "./lib/auth";
import { paginateItems } from "./lib/listQuery";
import { assetCostGuard, bulkAssetCostGuard } from "./lib/gearCostRedact";
import { assetSegmentCounts, dueAssetMap, parseAssetSegment, type AssetSegmentKey } from "./lib/assetAttention";
import { resolveNow } from "./lib/projectSegments";
import {
  bulkMatches,
  bulkPrint,
  joinRow,
  mixedSortKey,
  serialMatches,
  sortMixed,
  type MixedCatalog,
  type MixedFilter,
  type MixedRow,
} from "./lib/assetsMixedRows";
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
 * no cost key, so it can never leak a hidden cost by order. The pure selection / ordering / shaping lives in
 * `lib/assetsMixedRows.ts`.
 */

/** Bulk lines join the table only for a caller who may read them: the agent scope AND the member's live role. */
async function canReadBulk(ctx: QueryCtx, orgId: string): Promise<boolean> {
  try {
    await requireOrgReadFor(ctx, orgId, "bulkAsset");
  } catch {
    return false; // an agent key without bulkAsset:read: the guard throws, and the list simply omits bulk lines
  }
  return callerMayRead(ctx, orgId, "bulkAsset");
}

/** Do bulk lines belong in this view? Only All / Retired apply to them, a condition filter or `kind: serialized` excludes them. */
function bulkInView(key: string, conditionIn: string[] | undefined, kind: string | undefined): boolean {
  if (key !== "all" && key !== "retired") return false;
  if (conditionIn && conditionIn.length > 0) return false;
  return kind !== "serialized";
}

/** The rows in view: serial units (unless `kind: bulk`) and bulk lines (only where they apply AND the caller may read them), each through its own matcher. */
function selectRows(
  src: { assets: Doc<"assets">[]; bulks: Doc<"bulkAssets">[] },
  q: { f: MixedFilter; cat: MixedCatalog; key: AssetSegmentKey; due: Map<string, number>; now: number; active: boolean; kind: string | undefined; bulkReadable: boolean },
): MixedRow[] {
  const serial = q.kind === "bulk" ? [] : src.assets.filter((r) => (r.isActive ?? true) === q.active && serialMatches(r, q.f, q.cat, { key: q.key, due: q.due, now: q.now }));
  const bulkOn = q.bulkReadable && bulkInView(q.key, q.f.conditionIn, q.kind);
  const bulk = bulkOn ? src.bulks.filter((b) => (b.isActive ?? true) === q.active && bulkMatches(b, q.f, q.cat)) : [];
  return [...serial.map((doc): MixedRow => ({ kind: "serialized", doc })), ...bulk.map((doc): MixedRow => ({ kind: "bulk", doc }))];
}

type Guards ={ asset: Awaited<ReturnType<typeof assetCostGuard>>; bulk: Awaited<ReturnType<typeof bulkAssetCostGuard>> };

/** The row a page prints: each kind through its own cost guard. */
function printRow(r: MixedRow, cat: MixedCatalog, g: Guards) {
  if (r.kind === "serialized") return { kind: "serialized" as const, ...g.asset.row(r.doc), ...joinRow(r, cat, g.asset.model) };
  return {
    kind: "bulk" as const,
    ...g.bulk.row(bulkPrint(r.doc)),
    locationId: r.doc.locationId ?? null,
    status: r.doc.status ?? "ACTIVE",
    tags: r.doc.tags ?? [],
    isActive: r.doc.isActive ?? true,
    ...joinRow(r, cat, g.bulk.model),
  };
}

async function loadCatalog(ctx: QueryCtx, orgId: string): Promise<MixedCatalog> {
  const [models, categories, locations] = await Promise.all([
    ctx.db.query("models").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: bounded per-org catalog/config map (list enrichment) — see docs/exceptions.md R-8.3.3
    ctx.db.query("categories").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: same, see docs/exceptions.md R-8.3.3
    ctx.db.query("locations").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: same, see docs/exceptions.md R-8.3.3
  ]);
  return {
    models: new Map(models.map((m) => [m.id, m])),
    categories: new Map(categories.map((c) => [c.id, c])),
    locations: new Map(locations.map((l) => [l.id, l])),
  };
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
    /** The `Kind` filter word: only serial units, only bulk lines, or (absent) both. */
    kind: v.optional(v.union(v.literal("serialized"), v.literal("bulk"))),
    now: v.optional(v.number()),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
    sortBy: v.optional(v.string()),
    sortOrder: v.optional(v.union(v.literal("asc"), v.literal("desc"))),
  },
  handler: async (ctx, a) => {
    await requireOrgReadFor(ctx, a.orgId, "asset");
    const key = parseAssetSegment(a.segment);
    const now = resolveNow(a.now);
    const due = (await dueAssetMap(ctx, a.orgId, now)).due;
    const active = key !== "retired";
    const canBulk = await canReadBulk(ctx, a.orgId);
    const page = a.page ?? 1;
    const pageSize = a.pageSize ?? 25;
    const cat = await loadCatalog(ctx, a.orgId);
    const [assets, bulks] = await Promise.all([
      ctx.db.query("assets").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect(), // r9.8-ok: server-side filter/sort/paginate over the org set, as assets.listPage — see docs/exceptions.md R-8.3.3
      canBulk ? ctx.db.query("bulkAssets").withIndex("by_organizationId", (q) => q.eq("organizationId", a.orgId)).collect() : Promise.resolve([]), // r9.8-ok: same (also feeds the strip's All / Retired counts), see docs/exceptions.md R-8.3.3
    ]);
    const rows = selectRows({ assets, bulks }, { f: a, cat, key, due, now, active, kind: a.kind, bulkReadable: canBulk });
    const sorted = sortMixed(rows, mixedSortKey(a.sortBy), a.sortOrder === "desc" ? -1 : 1, cat);
    const { items, total, totalPages } = paginateItems(sorted, page, pageSize);

    const guards: Guards = { asset: await assetCostGuard(ctx), bulk: await bulkAssetCostGuard(ctx) };
    const out = items.map((r) => printRow(r, cat, guards));
    // The strip's counts: the serial segments are the serial list's own `assetSegmentCounts`; a bulk line joins only All / Retired.
    const counts = assetSegmentCounts(assets, due, now);
    for (const b of bulks) counts[(b.isActive ?? true) ? "all" : "retired"] += 1;
    return { rows: out, total, page, pageSize, totalPages, segmentCounts: counts };
  },
});

export const agentOps: AgentOpsAnnotations = {
  listPage: { summary: "The Assets registry as one table: serial units and bulk stock lines together, filtered, sorted and paginated.", danger: "low", mcpTier: 2 },
};
