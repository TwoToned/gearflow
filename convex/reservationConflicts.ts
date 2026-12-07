import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { requireOrgReadDocFor } from "./lib/auth";
import { getProjectWindow } from "./lib/projectWindow";
import { kitBorrowConflicts } from "./lib/kitBorrowConflicts";
import {
  overlappingProjectIds,
  collectHereAssetRefs,
  buildOverlapByAsset,
  toConflictProject,
  filterSwapCandidateAssets,
  collectBookedAssetIds,
  type CLine,
  type CUnit,
  type CProject,
  type CAsset,
} from "./lib/reservationConflicts";

/**
 * Reservation-conflict DETECTION reads (Phase 3 browser-direct — replaces the
 * getProjectConflicts/getSwapCandidates server actions in
 * src/server/reservation-conflicts.ts). Both derive + authorize the org from the fetched
 * anchor row (project / line item) via `requireOrgReadDoc` — so the browser passes only
 * the entity id, never a client-supplied orgId. Conflict detection is inherently
 * org-wide (it must see every booking), so these collect the org's line items / units /
 * assets / projects / models by `by_organizationId`; they're ONE-SHOT reads (the
 * conflicts banner has no liveness need — Appendix B), never a reactive subscription.
 * A bounded/paginated read here would silently miss conflicts outside the fetched
 * page, which is worse than a slow query for a safety-critical double-booking check —
 * so this is a real, dated §15 exception rather than pagination: see
 * docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph.
 */

/** Collect the org-wide inputs both queries need, keyed for O(1) lookup. */
async function loadOrgGraph(ctx: QueryCtx, orgId: string) {
  const [lineItems, units, assets, projects, models] = await Promise.all([
    ctx.db.query("projectLineItems").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: see docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph
    ctx.db.query("projectLineItemUnits").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: see docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph
    ctx.db.query("assets").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: see docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph
    ctx.db.query("projects").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: see docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph
    ctx.db.query("models").withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)).collect(), // r9.8-ok: see docs/exceptions.md R-8.3.3 reservationConflicts-orgGraph
  ]);
  return {
    lineItems: lineItems as CLine[],
    units: units as CUnit[],
    assets: assets as CAsset[],
    projects: projects as CProject[],
    assetMap: new Map(assets.map((a) => [a.id, a as CAsset])),
    projectMap: new Map(projects.map((p) => [p.id, p as CProject])),
    modelMap: new Map(models.map((m) => [m.id, { name: m.name }])),
  };
}

type ConflictRow = {
  lineItemId: string;
  assetId: string;
  assetTag: string;
  modelId: string;
  modelName: string;
  conflictingProject: ReturnType<typeof toConflictProject>;
  conflictingLineItemId: string;
};
type OrgGraph = Awaited<ReturnType<typeof loadOrgGraph>>;

/** The per-asset sweep: every asset the project holds that a live overlapping project also holds. */
function sweepAssetConflicts(g: OrgGraph, here: ReturnType<typeof collectHereAssetRefs>, conflictProjectIds: Set<string>): ConflictRow[] {
  const conflicts: ConflictRow[] = [];
  if (here.length === 0 || conflictProjectIds.size === 0) return conflicts;
  const overlapByAsset = buildOverlapByAsset(new Set(here.map((r) => r.assetId)), conflictProjectIds, g.lineItems, g.units);
  const seen = new Set<string>();
  for (const r of here) {
    const overlap = overlapByAsset.get(r.assetId);
    const conflictProject = overlap ? g.projectMap.get(overlap.projectId) : undefined;
    const key = `${r.lineItemId}:${r.assetId}`;
    if (!overlap || !conflictProject || seen.has(key)) continue;
    seen.add(key);
    conflicts.push({
      lineItemId: r.lineItemId,
      assetId: r.assetId,
      assetTag: r.assetTag,
      modelId: r.modelId ?? "",
      modelName: r.modelName,
      conflictingProject: toConflictProject(conflictProject),
      conflictingLineItemId: overlap.id,
    });
  }
  return conflicts;
}

/** Append the kit-borrow conflicts the sweep did not already report (same line + asset key). */
function mergeKitConflicts(
  conflicts: ConflictRow[],
  kitHits: Awaited<ReturnType<typeof kitBorrowConflicts>>["rows"],
  modelMap: OrgGraph["modelMap"],
) {
  const swept = new Set(conflicts.map((c) => `${c.lineItemId}:${c.assetId}`));
  const seen = new Set<string>();
  for (const k of kitHits) {
    const key = `${k.lineItemId}:${k.assetId}:${k.conflictingLineItemId}`;
    if (swept.has(`${k.lineItemId}:${k.assetId}`) || seen.has(key)) continue;
    seen.add(key);
    conflicts.push({
      lineItemId: k.lineItemId,
      assetId: k.assetId,
      assetTag: k.assetTag,
      modelId: k.modelId ?? "",
      modelName: modelMap.get(k.modelId ?? "")?.name ?? "—",
      conflictingProject: toConflictProject(k.conflictingProject),
      conflictingLineItemId: k.conflictingLineItemId,
    });
  }
  return conflicts;
}

/** Every double-booked asset on the project. Empty when it has no window or no conflicts. */
export const projectConflicts = query({
  args: { projectId: v.string() },
  handler: async (ctx, { projectId }) => {
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    await requireOrgReadDocFor(ctx, project, "project"); // authorizes + confirms the project is in the caller's org — Phase 2 read bootstrap (#998)
    if (!project) return [];
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const { start: startMs, end: endMs } = getProjectWindow(project);
    if (startMs == null || endMs == null) return [];

    const orgId = project.organizationId;
    const g = await loadOrgGraph(ctx, orgId);

    const here = collectHereAssetRefs(projectId, g.lineItems, g.units, g.assetMap, g.modelMap);
    const conflictProjectIds = overlappingProjectIds(g.projects, startMs, endMs, projectId);
    const conflicts = sweepAssetConflicts(g, here, conflictProjectIds);

    // A kit unit borrowed onto one job holds the kit up on another: the per-asset sweep cannot see a kit PARENT line.
    const heldAssets = [...new Set(here.map((r) => r.assetId))].flatMap((id) => g.assetMap.get(id) ?? []);
    const kitLines = g.lineItems.filter(
      (l) => l.projectId === projectId && l.status !== "CANCELLED" && !!l.kitId && !l.isKitChild && l.versionId != null && l.versionId === project.liveVersionId,
    );
    const kit = await kitBorrowConflicts(ctx, { orgId, projectId, startMs, endMs, now: Date.now() }, heldAssets, kitLines);
    const merged = mergeKitConflicts(conflicts, kit.rows, g.modelMap);
    // A cut kit-borrow read with nothing found is UNKNOWN, not "no conflicts": throw so the readiness check reads "not checked".
    if (kit.cut && merged.length === 0) throw new ConvexError({ code: "KIT_BORROW_CHECK_INCOMPLETE", message: "The kit-borrow check could not finish; try again." });
    return merged;
  },
});

/** Free same-model assets the conflicting line item could swap to. */
export const swapCandidates = query({
  args: { lineItemId: v.string() },
  handler: async (ctx, { lineItemId }) => {
    const lineItem = await ctx.db.query("projectLineItems").withIndex("by_cuid", (q) => q.eq("id", lineItemId)).first();
    await requireOrgReadDocFor(ctx, lineItem, "project"); // authorizes + confirms the line item is in the caller's org — Phase 2 read bootstrap (#998)
    if (!lineItem || !lineItem.modelId) return [];

    const orgId = lineItem.organizationId;
    const g = await loadOrgGraph(ctx, orgId);

    const lineItemProject = g.projectMap.get(lineItem.projectId) ?? null;
    // Gear-committed window, not raw rental dates — see project-window.ts.
    const { start: startMs, end: endMs } = getProjectWindow(lineItemProject ?? {});
    if (startMs == null || endMs == null) return [];

    const assets = filterSwapCandidateAssets(g.assets, lineItem.modelId);
    if (assets.length === 0) return [];

    const candidateAssetIds = new Set(assets.map((a) => a.id));
    const conflictProjectIds = overlappingProjectIds(g.projects, startMs, endMs, "");
    const bookedIds = conflictProjectIds.size
      ? collectBookedAssetIds(candidateAssetIds, conflictProjectIds, lineItemId, g.lineItems, g.units)
      : new Set<string>();

    return assets
      .filter((a) => a.id !== lineItem.assetId && !bookedIds.has(a.id))
      .map((a) => ({
        assetId: a.id,
        assetTag: a.assetTag,
        serialNumber: a.serialNumber ?? null,
        customName: a.customName ?? null,
        status: a.status ?? "",
      }));
  },
});
