import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { resolveVersionId, versionRows } from "./lib/versionScope";

/** How many rows sharing one `by_cuid` id the case-tag lookup scans. An id is
 *  unique by intent; anything past 1 is a duplicate or a cross-org collision,
 *  so a small cap covers it without an unbounded read (R-9.8). */
const MAX_SAME_ID_ROWS = 8;

/**
 * Reads for ProjectContainer (#1296 packing containers — build plan phase
 * 1a). Writes live in `projectContainersWrites.ts` (phase 1b).
 */

export const listForProject = query({
  // Optional versionId, defaulting to the project's live version — same
  // shape every versioned-table read takes (#1228).
  args: { orgId: v.string(), projectId: v.string(), versionId: v.optional(v.string()) },
  handler: async (ctx, { orgId, projectId, versionId }) => {
    await requireOrgReadFor(ctx, orgId, "warehouse");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) return [];

    const resolvedVersionId = resolveVersionId(project, versionId);
    const containers = (await versionRows(ctx, "projectContainers", resolvedVersionId)).filter(
      (c) => c.organizationId === orgId,
    );

    // One `by_containerId` range per container — bounded by the version's
    // container count, not the project's line-item count.
    const withCounts = await Promise.all(
      containers.map(async (c) => {
        const units = (
          await ctx.db
            .query("projectLineItemUnits")
            .withIndex("by_containerId", (q) => q.eq("containerId", c.id))
            .collect()
        ).filter((u) => u.organizationId === orgId && u.status !== "CANCELLED");
        return { ...c, unitCount: units.length };
      }),
    );

    // The container's own asset/bulk-asset tag (batched — same shape as
    // `assets.listByIds`/`bulkAssets.listByIds`, bounded by container count),
    // so a scan-to-activate flow (#1296 phase 2) can match a scanned tag to
    // a container without a second round trip. `null` for CUSTOM containers
    // (no asset backing them) or a stale/deleted/foreign-org asset reference.
    //
    // `by_cuid` is global and NOT unique: never `.unique()` here. A duplicated
    // row (CLAUDE.md "Always use createIfMissing") made `.unique()` throw a
    // plain Error, which Convex masks to a bare "Server Error" and which took
    // the whole warehouse job page down for one decorative tag. Take the
    // caller's org's first row; a foreign-org row is never a match (R-8.4.3).
    const assetIds = [...new Set(withCounts.filter((c) => c.kind === "ASSET" && c.assetId).map((c) => c.assetId as string))];
    const bulkAssetIds = [...new Set(withCounts.filter((c) => c.kind === "BULK_ASSET" && c.bulkAssetId).map((c) => c.bulkAssetId as string))];
    const [assetDocs, bulkAssetDocs] = await Promise.all([
      Promise.all(assetIds.map(async (id) =>
        (await ctx.db.query("assets").withIndex("by_cuid", (q) => q.eq("id", id)).take(MAX_SAME_ID_ROWS)).find((a) => a.organizationId === orgId),
      )),
      Promise.all(bulkAssetIds.map(async (id) =>
        (await ctx.db.query("bulkAssets").withIndex("by_cuid", (q) => q.eq("id", id)).take(MAX_SAME_ID_ROWS)).find((b) => b.organizationId === orgId),
      )),
    ]);
    const assetTagById = new Map(assetDocs.filter((a): a is NonNullable<typeof a> => !!a).map((a) => [a.id, a.assetTag]));
    const bulkAssetTagById = new Map(bulkAssetDocs.filter((b): b is NonNullable<typeof b> => !!b).map((b) => [b.id, b.assetTag]));
    // The case's kind word (`Road case`): the model name of the asset / bulk asset that IS the case, derived on
    // read (never stored). A custom case is `Custom case`; a stale reference is `null`.
    const modelIds = [...new Set([...assetDocs, ...bulkAssetDocs].map((d) => d?.modelId).filter((m): m is string => !!m))];
    const modelDocs = await Promise.all(modelIds.map((id) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).unique()));
    const modelNameById = new Map(modelDocs.filter((m): m is NonNullable<typeof m> => !!m && m.organizationId === orgId).map((m) => [m.id, m.name]));
    const kindLabelOf = (c: { kind: string; assetId?: string; bulkAssetId?: string }): string | null => {
      if (c.kind === "CUSTOM") return "Custom case";
      const doc = c.kind === "ASSET" ? assetDocs.find((a) => a?.id === c.assetId) : bulkAssetDocs.find((b) => b?.id === c.bulkAssetId);
      return doc?.modelId ? modelNameById.get(doc.modelId) ?? null : null;
    };
    const withTags = withCounts.map((c) => ({
      ...c,
      typeLabel: kindLabelOf(c),
      tag:
        c.kind === "ASSET"
          ? (c.assetId ? assetTagById.get(c.assetId) ?? null : null)
          : c.kind === "BULK_ASSET"
            ? (c.bulkAssetId ? bulkAssetTagById.get(c.bulkAssetId) ?? null : null)
            : null,
    }));

    return withTags.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  },
});

export const agentOps: AgentOpsAnnotations = {
  listForProject: { summary: "List a project's packing containers, each with its current unit count and resolved asset tag.", danger: "low", mcpTier: 2 },
};
