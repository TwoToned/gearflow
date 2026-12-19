import { v, ConvexError } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import { requireOrgReadFor } from "./lib/auth";
import { getProjectWindow } from "./lib/projectWindow";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { candidateBoardProjects } from "./lib/overbookingBoard";
import { fetchCandidateProjects, fetchGearData } from "./lib/overbookingFetch";
import {
  computeProjectGearReadiness,
  computeProjectCrewReadiness,
  computeProjectPricingReadiness,
  computeProjectPackingReadiness,
  computeProjectIncidentReadiness,
  INCIDENT_SCAN_CAP,
  type ReadinessGearSection,
} from "./lib/projectReadiness";
import { liveRows } from "./lib/versionScope";
import { buildInternalIndex } from "./lib/internalLine";
import { countsOnItsOwn, isUnpricedLine } from "./lib/unpricedLine";
import { resolveOrgInvoiceConfig } from "./lib/orgSettings";
import { isTaskOverdue } from "./lib/taskDue";
import { readPaperwork } from "./lib/jobPaperwork";
import { gearStillOutCount } from "./lib/overdueReturns";
import { query } from "./lib/functions";

/** Tasks read for the overdue count; one row past it only decides `truncated`. */
const TASK_SCAN_CAP = 500;

/**
 * The lines and groups the Equipment tab marks Unpriced (convex/lib/unpricedLine.ts), with a usable label on each.
 *
 * Model names are resolved only for the rows that will actually be listed: an
 * unpriced line usually has no hand-typed description (it was added by picking
 * a model), and a checklist row reading "Line item" tells nobody anything —
 * the same fallback chain `buildFinanceLines` resolves for finance documents,
 * for the same reason. `by_cuid` is GLOBAL, so each resolved model is
 * org-checked before its name is trusted (R-8.4.3); a foreign-org id falls
 * through to the generic label rather than leaking that org's model name.
 */
async function readPricingReadiness(ctx: QueryCtx, orgId: string, projectId: string) {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  // Missing/cross-org project: same graceful-empty behaviour the old
  // by_projectId reads had (no version id to resolve without a project row).
  if (!project || project.organizationId !== orgId) return computeProjectPricingReadiness(projectId, [], []);
  // LIVE-ONLY (#1228) — the readiness checklist checks the live plan.
  const [ownLines, ownGroups, ownCategories] = await Promise.all([
    liveRows(ctx, project, "projectLineItems"),
    liveRows(ctx, project, "projectGroups"),
    liveRows(ctx, project, "projectCategories"),
  ]);
  const scopedLines = ownLines.filter((li) => li.organizationId === orgId);
  const scopedGroups = ownGroups.filter((g) => g.organizationId === orgId);
  // Internal rows are never billed, so a pricedUnderLock flag on one is not a pricing gap.
  const internal = buildInternalIndex(
    scopedLines,
    scopedGroups,
    ownCategories.filter((c) => c.organizationId === orgId),
  );

  const namedModelIds = [
    ...new Set(
      scopedLines
        .filter((li) => !li.description && li.modelId && countsOnItsOwn(li) && isUnpricedLine({ ...li, internal: internal.internalLineIds.has(li.id) }))
        .map((li) => li.modelId!),
    ),
  ];
  const modelDocs = await Promise.all(
    namedModelIds.map((id) => ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", id)).unique()),
  );
  const modelNameById = new Map(
    modelDocs.filter((m) => m && m.organizationId === orgId).map((m) => [m!.id, m!.name]),
  );

  return computeProjectPricingReadiness(
    projectId,
    scopedLines.map((li) => ({
      id: li.id,
      projectId: li.projectId,
      description: li.description ?? null,
      modelName: li.modelId ? modelNameById.get(li.modelId) ?? null : null,
      // Optional fields pass through as-is: absent reads the same as null / false in every predicate.
      pricedUnderLock: li.pricedUnderLock,
      isKitChild: li.isKitChild,
      status: li.status,
      internal: internal.internalLineIds.has(li.id),
      type: li.type,
      unitPrice: li.unitPrice,
      isContainerLineItem: li.isContainerLineItem,
      groupId: li.groupId,
      subHireGroupId: li.subHireGroupId,
    })),
    scopedGroups.map((g) => ({
      id: g.id,
      projectId: g.projectId,
      title: g.title,
      pricedUnderLock: g.pricedUnderLock ?? false,
      internal: internal.internalGroupIds.has(g.id),
      price: g.price ?? null,
    })),
  );
}

/**
 * #1296 build plan phase 4 — "N lines not planned" for the Packing readiness
 * row. Live line items (same LIVE-ONLY plan the rest of this checklist
 * reads) plus their units' `containerId` (physical reality, not a versioned
 * table — bounded per-line lookups, same convention `warehouseDetail.ts`
 * uses), fed into the pure `computeProjectPackingReadiness`.
 */
async function readPackingReadiness(ctx: QueryCtx, orgId: string, projectId: string) {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) return computeProjectPackingReadiness(projectId, [], []);

  const ownLines = (await liveRows(ctx, project, "projectLineItems")).filter((li) => li.organizationId === orgId);
  const unitArrays = await Promise.all(
    ownLines.map((li) =>
      ctx.db.query("projectLineItemUnits").withIndex("by_lineItemId", (q) => q.eq("lineItemId", li.id)).collect(),
    ),
  );
  const units = unitArrays.flat().filter((u) => u.organizationId === orgId);

  return computeProjectPackingReadiness(
    projectId,
    ownLines.map((li) => ({
      id: li.id,
      projectId: li.projectId,
      type: li.type ?? null,
      status: li.status ?? null,
      isKitChild: li.isKitChild ?? false,
      isContainerLineItem: li.isContainerLineItem ?? false,
      plannedContainerId: li.plannedContainerId ?? null,
    })),
    units.map((u) => ({ lineItemId: u.lineItemId, containerId: u.containerId ?? null, status: u.status })),
  );
}

/**
 * UX Phase 7 — open incidents on this job's gear for the Overview's incidents
 * row: ONE project's records (never the org-wide table the old
 * `OpenIssuesBadge` subscribed to), capped — one row past the cap is read only
 * to know whether to report `truncated`. The caller has already org-checked
 * the project; `by_projectId` is a GLOBAL index, so a row from another org is
 * still dropped here (R-8.4.3, defensive).
 */
async function readIncidentReadiness(ctx: QueryCtx, orgId: string, projectId: string) {
  const records = await ctx.db
    .query("maintenanceRecords")
    .withIndex("by_projectId", (q) => q.eq("projectId", projectId))
    // Newest first, so a capped scan reads the records most likely still open.
    .order("desc")
    .take(INCIDENT_SCAN_CAP + 1);
  return computeProjectIncidentReadiness(
    records.map((r) => ({ organizationId: r.organizationId, incidentType: r.incidentType ?? null, status: r.status ?? null })),
    orgId,
  );
}

/**
 * UX Phase 10 — overdue open tasks on this job, by THE one rule (`taskDue.ts`:
 * stored due day vs today in the org's timezone). `null` when the caller sent no
 * clock, so the client reports "not checked" rather than a false all-clear.
 * Newest first so a capped scan reads the tasks most likely still open; a
 * foreign-org row (global `by_projectId`) is dropped (R-8.4.3).
 */
async function readOverdueTasks(ctx: QueryCtx, orgId: string, projectId: string, now: number | undefined) {
  if (now == null) return null;
  const [tasks, config] = await Promise.all([
    ctx.db.query("projectTasks").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).order("desc").take(TASK_SCAN_CAP + 1),
    resolveOrgInvoiceConfig(ctx, orgId),
  ]);
  const scanned = tasks.slice(0, TASK_SCAN_CAP).filter((t) => t.organizationId === orgId);
  return {
    overdueCount: scanned.filter((t) => isTaskOverdue(t, now, config.timezone)).length,
    truncated: tasks.length > TASK_SCAN_CAP,
  };
}

/**
 * "Is this project ready to go out the door?" — the read behind the project
 * Overview tab's Readiness checklist (#1061).
 *
 * Four sections in one round trip, so the checklist is one subscription
 * rather than five: gear shortage on the models THIS project books, crew that
 * hasn't confirmed plus services still under-staffed, lines/groups a
 * lifecycle lock forced to $0 and nobody has priced since, (#1296 build
 * plan phase 4) equipment lines with no planned or actual container, and (UX
 * Phase 7) a bounded count of open incidents on the job's gear.
 *
 * Two further checks the panel renders are deliberately NOT computed here —
 * they already have exactly one home each and duplicating either would be an
 * R-3.1 defect:
 *   - double-booked serialized assets → `reservationConflicts.projectConflicts`
 *     (which also owns the swap-to-a-free-asset action)
 *   - stale auto-pricing → `lineItemWrites.projectPricingStaleness`
 * The panel subscribes to those two alongside this query.
 *
 * Unlike `overbookingBoard.confirmImpact`, this reports the project's ACTUAL
 * status rather than simulating `CONFIRMED` — the checklist describes what is
 * true now, and the confirm-time dialog keeps owning "what would change if you
 * confirmed". Reads are the same bounded, referenced-only shape the org board
 * uses (R-9.8): candidate projects are the two range-scans bounded by this
 * project's own window end, and everything else is a `by_projectId` lookup.
 */
/** The statuses that claim the gear is back: gear still out on one of them is a failing check. */
const GEAR_OUT_CHECK_STATUSES: ReadonlySet<string> = new Set(["RETURNED", "COMPLETED", "INVOICED"]);

export const forProject = query({
  args: { orgId: v.string(), projectId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { orgId, projectId, now }) => {
    await requireOrgReadFor(ctx, orgId, "project");

    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    // `by_cuid` is a GLOBAL index — the org check is what stops a cross-tenant
    // read here (R-8.4.3), not the guard above (which authorizes the CALLER's
    // org, not the row's).
    if (!project || project.organizationId !== orgId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    }

    const { start, end } = getProjectWindow(project);

    // ── Gear ────────────────────────────────────────────────────────────────
    // A dateless project has no window to compare other bookings against, so
    // there is nothing truthful the gear section can say — it reports empty
    // rather than guessing, and the checklist renders that as "no dates set"
    // instead of a false all-clear.
    let gear: ReadinessGearSection = { hard: [], pencilled: [], hardQty: 0, pencilledQty: 0 };
    if (start != null && end != null) {
      const range = { start, end };
      const projectDocsById = await fetchCandidateProjects(ctx, orgId, end);
      projectDocsById.set(project.id, project); // present even if its window predates the scan bound
      const candidates = candidateBoardProjects([...projectDocsById.values()], range);
      const { lineItems, models, assets, bulkAssetsForModels } = await fetchGearData(
        ctx,
        orgId,
        candidates.map((p) => p.id),
        projectDocsById,
      );
      gear = computeProjectGearReadiness(projectId, range, candidates, lineItems, models, assets, bulkAssetsForModels);
    }

    // ── Crew ──────────────────────────────────────────────────────────────── LIVE-ONLY (#1228) for services.
    const [assignments, services] = await Promise.all([
      ctx.db.query("crewAssignments").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect(),
      liveRows(ctx, project, "projectServices"),
    ]);
    const crew = computeProjectCrewReadiness(
      projectId,
      assignments.filter((a) => a.organizationId === orgId),
      services.filter((s) => s.organizationId === orgId),
      { id: project.id, name: project.name, projectNumber: project.projectNumber },
    );

    const pricing = await readPricingReadiness(ctx, orgId, projectId);
    const packing = await readPackingReadiness(ctx, orgId, projectId);
    const incidents = await readIncidentReadiness(ctx, orgId, projectId);
    const tasks = await readOverdueTasks(ctx, orgId, projectId, now);
    const paperwork = await readPaperwork(ctx, orgId, project);
    // Once a job is back or closed, gear still out is the one thing left to say: closing never
    // returns it (it stays an overdue return, `overdueReturns.ts`). `null` before that point.
    const gearOut = GEAR_OUT_CHECK_STATUSES.has(project.status ?? "") ? await gearStillOutCount(ctx, project) : null;

    return {
      hasWindow: start != null && end != null,
      window: start != null && end != null ? { start, end } : null,
      gear,
      crew,
      pricing,
      packing,
      incidents,
      tasks,
      paperwork,
      gearOut,
    };
  },
});

/**
 * Gear still out on one job's live version: the status gate's heads-up before a
 * job is marked Completed or Invoiced (`useConfirmStatusGate`). Closing a job
 * never returns its gear, so those lines stay overdue returns
 * (`convex/lib/overdueReturns.ts`). One bounded read; `truncated` past the cap.
 */
export const gearStillOut = query({
  args: { orgId: v.string(), projectId: v.string() },
  handler: async (ctx, { orgId, projectId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    // `by_cuid` is GLOBAL: the row's org is checked here, not just the caller's (R-8.4.3).
    if (!project || project.organizationId !== orgId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
    }
    return gearStillOutCount(ctx, project);
  },
});

export const agentOps: AgentOpsAnnotations = {
  gearStillOut: {
    summary: "How many lines on one job's live version are still out (CHECKED_OUT): what stays overdue if the job is closed now.",
    danger: "low",
    mcpTier: 3,
  },
  forProject: {
    summary:
      "Readiness checks for one project: gear shortage, unconfirmed crew, understaffed services, unpriced lines, unplanned packing, open incidents, overdue tasks (when `now` is given), and the paperwork the job's type requires against its Files.",
    danger: "low",
    mcpTier: 1,
  },
};
