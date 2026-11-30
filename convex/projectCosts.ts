import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireOrgPermission } from "./lib/auth";
import { canSeeJobCost } from "./lib/crewPayVisibility";
import { liveRows } from "./lib/versionScope";
import { subHireChargedRevenue } from "./lib/recalc";

/**
 * Operational P&L for a project (Phase 3 browser-direct — replaces the
 * `getProjectOperationalCosts` server action / `computeProjectOperationalCosts`
 * Node helper). Same arithmetic, but project-scoped: services + maintenance are read
 * by `by_projectId` (not the org-wide scan the server helper did), so the reactive
 * read-set stays narrow (Appendix B). Browser-callable via `requireOrgPermission`
 * (service tokens — PDF/CSV — pass too).
 */

const costsShape = {
  equipmentRevenue: v.number(),
  // Additive: the slice of `equipmentRevenue` that is sub-hired gear charged on to the client (the
  // Finance tab's "Sub-hire charged on" row). Derived on read, never stored. All-zero below the
  // job-cost line like every other field of this read.
  subHireRevenue: v.number(),
  // WS11 (#950) — sale revenue/COGS bucket, additive alongside the existing ones.
  saleRevenue: v.number(),
  saleCostTotal: v.number(),
  serviceRevenue: v.number(),
  // Additive (WS10 #949 labour charge rates & margin): the slice of serviceRevenue
  // billed for LABOUR-type services specifically — non-zero only once a crew role
  // (or per-service override) has a charge rate configured, so the "Labour" row
  // can show revenue alongside its existing cost once auto-pricing exists. See
  // ProjectCostsPanel.
  labourServiceRevenue: v.number(),
  total: v.number(),
  serviceCostTotal: v.number(),
  labourCostTotal: v.number(),
  subHireCostTotal: v.number(),
  maintenanceCostTotal: v.number(),
  netMargin: v.number(),
  marginPercent: v.number(),
  counts: v.object({ maintenanceRecords: v.number() }),
};

const EMPTY = {
  equipmentRevenue: 0,
  subHireRevenue: 0,
  saleRevenue: 0,
  saleCostTotal: 0,
  serviceRevenue: 0,
  labourServiceRevenue: 0,
  total: 0,
  serviceCostTotal: 0,
  labourCostTotal: 0,
  subHireCostTotal: 0,
  maintenanceCostTotal: 0,
  netMargin: 0,
  marginPercent: 0,
  counts: { maintenanceRecords: 0 },
};

export const operationalCosts = query({
  args: { projectId: v.string(), orgId: v.string() },
  returns: v.object(costsShape),
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");

    // Decision 6 (#1002) — a `noFinancials` agent key never sees cost/margin,
    // regardless of the acting user's role. Checked AFTER the RBAC gate (so a
    // key without project:read still gets FORBIDDEN, not a quiet zero) and
    // BEFORE any computation, so nothing costed is ever assembled for it.
    // It is JOB-LEVEL cost and margin, so it follows the job-cost rule (owner
    // ruling 2026-11-24, `canSeeJobCost`: invoice:read and not a noFinancials
    // key). A caller who fails it gets the all-zero EMPTY shape (its fields are a
    // stable contract; it has no non-financial subset), and the panel hides.
    if (!(await canSeeJobCost(ctx, orgId))) return EMPTY;

    const project = await ctx.db
      .query("projects")
      .withIndex("by_cuid", (q) => q.eq("id", projectId))
      .first();
    if (!project || project.organizationId !== orgId) return EMPTY;

    // Service revenue: mirrors sumProjectServiceRevenue (non-cancelled, has a charge
    // set). LIVE-ONLY (#1228).
    const services = await liveRows(ctx, project, "projectServices");
    let serviceRevenue = 0;
    let labourServiceRevenue = 0;
    for (const s of services) {
      if (s.organizationId !== orgId) continue; // defence-in-depth (by_versionId is not org-scoped)
      if (s.status === "CANCELLED") continue;
      if (!s.lineTotal || s.lineTotal <= 0) continue; // billable iff it has an actual charge
      serviceRevenue += s.lineTotal;
      if (s.type === "LABOUR") labourServiceRevenue += s.lineTotal;
    }

    // Sub-hire charged on: the sub-hire-sourced slice of the LIVE equipment lines (the ONE predicate,
    // `subHireChargedRevenue`, which the revenue buckets' own filters sit beside in recalc.ts).
    const lines = await liveRows(ctx, project, "projectLineItems");
    const subHireRevenue = subHireChargedRevenue(lines.filter((li) => li.organizationId === orgId));

    // Maintenance cost: mirrors aggregateMaintenanceForProject (non-cancelled).
    const maintenance = await ctx.db
      .query("maintenanceRecords")
      .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
      .collect();
    let maintenanceCostTotal = 0;
    let maintenanceCount = 0;
    for (const m of maintenance) {
      if (m.organizationId !== orgId) continue;
      if (m.status === "CANCELLED") continue;
      maintenanceCount += 1;
      maintenanceCostTotal += m.cost ?? 0;
    }

    const equipmentRevenue = Number(project.equipmentRevenue ?? 0);
    // WS11 (#950) — persisted by recalcProjectTotals (convex/lib/recalc.ts),
    // same pattern as every other bucket read straight off the project row.
    const saleRevenue = Number(project.saleRevenue ?? 0);
    const saleCostTotal = Number(project.saleCostTotal ?? 0);
    const total = Number(project.total ?? 0);
    const serviceCostTotal = Number(project.serviceCostTotal ?? 0);
    const labourCostTotal = Number(project.labourCostTotal ?? 0);
    const subHireCostTotal = Number(project.subHireCostTotal ?? 0);

    const allCosts = serviceCostTotal + labourCostTotal + subHireCostTotal + maintenanceCostTotal + saleCostTotal;
    // EX GST, the same base as `projects.margin` (`recalcProjectTotals`): `total`
    // includes tax, which is not margin. `netMargin` here also subtracts maintenance.
    const revenueExGst = total - Number(project.taxAmount ?? 0);
    const netMargin = revenueExGst - allCosts;
    const marginPercent = revenueExGst > 0 ? Math.max(0, Math.min(100, (netMargin / revenueExGst) * 100)) : 0;

    return {
      equipmentRevenue,
      subHireRevenue,
      saleRevenue,
      saleCostTotal,
      serviceRevenue,
      labourServiceRevenue,
      total,
      serviceCostTotal,
      labourCostTotal,
      subHireCostTotal,
      maintenanceCostTotal,
      netMargin,
      marginPercent,
      counts: { maintenanceRecords: maintenanceCount },
    };
  },
});
