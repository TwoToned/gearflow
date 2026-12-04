import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * BROWSER-facing native replacement for getSubHireDashboardStats (Phase 3). The
 * org's sub-hire heads are bounded (far fewer than the asset registry), so this
 * reads them by_organizationId and aggregates the three stats — reactive, no
 * counter needed. `now` + `monthStart` are client-passed (queries can't read the
 * clock). Gated on requireOrgRead (org-scoping — matches getOrgContext).
 */
export const bundle = query({
  args: { orgId: v.string(), now: v.number(), monthStart: v.number() },
  handler: async (ctx, { orgId, now, monthStart }) => {
    await requireOrgReadFor(ctx, orgId, "subHire");
    const subHires = await ctx.db
      .query("subHires")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId)) // r9.8-ok: reviewed, accepted R-9.8 tradeoff over the org set (aggregation/enrichment)
      .collect();

    const activeSubHires = subHires.filter(
      (sh) => sh.status === "CONFIRMED" || sh.status === "ON_HIRE",
    ).length;

    const monthlySubHireCost = subHires
      .filter((sh) => sh.status !== "CANCELLED" && sh.hireStart != null && (sh.hireStart as number) >= monthStart)
      .reduce((sum, sh) => sum + (sh.totalCost ?? 0), 0);

    const overdue = subHires
      .filter((sh) => sh.status === "ON_HIRE" && sh.hireEnd != null && (sh.hireEnd as number) < now)
      .sort((a, b) => (a.hireEnd as number) - (b.hireEnd as number));
    const overdueReturns = overdue.length;
    // The longest-overdue order, for Home's `SH-0012 Scene Change` detail line (no money).
    const first = overdue[0];
    const supplier = first ? await ctx.db.query("suppliers").withIndex("by_cuid", (q) => q.eq("id", first.supplierId)).first() : null;
    const firstOverdue = first ? { orderNumber: first.orderNumber, supplierName: supplier && supplier.organizationId === orgId ? supplier.name : null } : null;

    return { activeSubHires, monthlySubHireCost, overdueReturns, firstOverdue };
  },
});

export const agentOps: AgentOpsAnnotations = {
  bundle: { summary: "Sub-hire dashboard stats: active count, monthly cost, overdue returns.", danger: "low", mcpTier: 2 },
};
