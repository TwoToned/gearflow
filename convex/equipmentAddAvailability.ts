import { v, ConvexError } from "convex/values";
import { query } from "./_generated/server";
import { requireOrgReadFor } from "./lib/auth";
import { computeModelAvailability, loadModelAvailabilityBundle } from "./lib/availabilityCore";
import { getProjectWindow } from "./lib/projectWindow";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * What the Equipment `+ Add` popover prints on a result: `2 of 10 free` for this job's dates, and the
 * asset-tag resolve (`LX-0412` -> its model and serial). Both read the ONE availability core
 * (`loadModelAvailabilityBundle` + `computeModelAvailability`, demand through `stockBackedQty`), the same
 * numbers the add write enforces, so the popover can never promise stock the write then refuses. Nothing
 * here is stored, and no cost or rate is read.
 */

/** Results per call: the popover shows at most 8 models. */
const MAX_MODELS = 8;

export const forModels = query({
  args: { orgId: v.string(), projectId: v.string(), modelIds: v.array(v.string()) },
  handler: async (ctx, { orgId, projectId, modelIds }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    // Stock counts are model data: read the resource actually read.
    await requireOrgReadFor(ctx, orgId, "model");
    if (modelIds.length > MAX_MODELS) throw new ConvexError({ code: "TOO_MANY", message: `Ask for at most ${MAX_MODELS} models at a time.` });
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) throw new ConvexError("Project not found");
    const window = getProjectWindow(project);
    const rows = await Promise.all(
      [...new Set(modelIds)].map(async (modelId) => {
        const bundle = await loadModelAvailabilityBundle(ctx, modelId, orgId);
        if (!bundle.model) return null;
        const a = computeModelAvailability(bundle, { rentalStart: window.start, rentalEnd: window.end, excludeProjectId: projectId });
        // `dated` false = the job has no dates yet: `booked` then counts only THIS job, so the words say so.
        return { modelId, free: a.available, total: a.effectiveStock, dated: window.start != null && window.end != null };
      }),
    );
    return rows.filter((r): r is NonNullable<typeof r> => r !== null);
  },
});

export const resolveAssetTag = query({
  args: { orgId: v.string(), tag: v.string() },
  handler: async (ctx, { orgId, tag }) => {
    await requireOrgReadFor(ctx, orgId, "asset");
    const wanted = tag.trim();
    if (wanted.length < 2 || wanted.length > 100) return null;
    const asset = await ctx.db
      .query("assets")
      .withIndex("by_organizationId_assetTag", (q) => q.eq("organizationId", orgId).eq("assetTag", wanted))
      .first();
    if (!asset || asset.isActive === false) return null;
    const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", asset.modelId)).first();
    if (!model || model.organizationId !== orgId) return null;
    return { modelId: model.id, modelName: model.name, assetTag: asset.assetTag, serialNumber: asset.serialNumber ?? null };
  },
});

// Both are reads; they need no `danger`. An empty annotations export keeps the registry generator's contract.
export const agentOps: AgentOpsAnnotations = {};
