import { v, ConvexError } from "convex/values";
import { query } from "./_generated/server";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * Read for KitAccessory (Convex table "kitAccessories"): the Default/Optional extras a kit
 * ships with. Writes (with exact Undo) live in `kitAccessoriesWrites.ts`.
 */
export const listByKit = query({
  args: { orgId: v.string(), kitId: v.string() },
  handler: async (ctx, { orgId, kitId }) => {
    await requireOrgReadFor(ctx, orgId, "kit");
    // `by_cuid` is global: the kit must be this org's, or a cross-tenant read.
    const kit = await ctx.db.query("kits").withIndex("by_cuid", (q) => q.eq("id", kitId)).first();
    if (!kit || kit.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Kit not found" });
    const rows = await ctx.db
      .query("kitAccessories")
      .withIndex("by_kitId", (q) => q.eq("kitId", kitId))
      .filter((q) => q.eq(q.field("organizationId"), orgId))
      .take(200);
    return rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  },
});

export const agentOps: AgentOpsAnnotations = {
  listByKit: { summary: "List a kit's Default/Optional accessories (stock items and free-text extras), sorted by sortOrder.", danger: "low", mcpTier: 3 },
};
