import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import { redactFields, requireOrgPermission } from "./lib/auth";
import { canSeeCrewPay, canSeeJobCost } from "./lib/crewPayVisibility";
import { JOB_COST_FIELDS, SERVICE_CREW_COST_FIELDS } from "./lib/crewPayFields";
import { ASSIGNMENT_COST_FIELDS } from "./crewAssignments";
import { canUnlockPricing } from "./lib/projectLocks";
import { getAuthContext } from "./lib/auth";
import { collectCurrentEntries } from "./lib/projectSnapshots";
import { query } from "./lib/functions";

type Entry = { entityType: string; entityId: string; data: Record<string, unknown> };
type Redact = <E extends Entry>(e: E) => E;

/**
 * A snapshot entry's `data` is the whole stored row, so it carries what the live
 * reads redact. Per entity, the same lists (lib/crewPayFields.ts): a crew call's
 * `responseToken` (a bearer credential) ALWAYS; below the pay line
 * (`canSeeCrewPay`) the call's cost and the service's crew-rolled `costTotal`;
 * and without job cost (`canSeeJobCost`, owner ruling 2026-11-24) the project's
 * job-level cost + margin.
 */
async function entryRedactor(ctx: QueryCtx, orgId: string): Promise<Redact> {
  const [pay, jobCost] = await Promise.all([canSeeCrewPay(ctx, orgId), canSeeJobCost(ctx, orgId)]);
  const hidden: Record<string, readonly string[]> = {
    crewAssignment: pay ? ["responseToken"] : ["responseToken", ...ASSIGNMENT_COST_FIELDS],
    ...(pay ? {} : { service: SERVICE_CREW_COST_FIELDS }),
    ...(jobCost ? {} : { project: JOB_COST_FIELDS }),
  };
  return (e) => {
    const fields = hidden[e.entityType];
    return fields && e.data ? { ...e, data: redactFields(e.data, fields) } : e;
  };
}

const ENTRY_RETURNS = v.array(
  v.object({
    entityType: v.union(
      v.literal("project"),
      v.literal("category"),
      v.literal("group"),
      v.literal("lineItem"),
      v.literal("service"),
      v.literal("crewAssignment"),
      v.literal("subHire"),
      v.literal("subHireItem"),
      v.literal("subHireGroup"),
      v.literal("categorySlot"),
    ),
    entityId: v.string(),
    data: v.any(),
  }),
);

/**
 * BROWSER-facing reads for the #1230 pricing-lock model (successor to the old
 * #957 lifecycle-lock program): the project's `pricingLocked` flag + who can
 * clear it, and the snapshot/version list + a single snapshot's entries (for
 * the Versions/diff UI, #792, unaffected by this phase). Gated on
 * `project:read` — same permission the rest of the project-detail composites
 * use.
 */

export const status = query({
  args: {
    projectId: v.string(),
    orgId: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      pricingLocked: v.boolean(),
      pricingLockedAt: v.optional(v.number()),
      pricingLockedByName: v.optional(v.string()),
      // D42 — whether the CALLER may clear the lock (owner/admin/manager, or
      // this project's own PM). Service tokens (trusted backend) always pass.
      canUnlockPricing: v.boolean(),
    }),
  ),
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) return null;

    const auth = await getAuthContext(ctx);
    const canUnlock =
      auth?.kind === "service" ||
      (auth?.kind === "user" && (await canUnlockPricing(ctx, orgId, projectId, auth.userId)));

    return {
      pricingLocked: project.pricingLocked === true,
      pricingLockedAt: project.pricingLockedAt,
      pricingLockedByName: project.pricingLockedByName,
      canUnlockPricing: canUnlock,
    };
  },
});

export const listSnapshots = query({
  args: { projectId: v.string(), orgId: v.string() },
  returns: v.array(
    v.object({
      id: v.string(),
      // QUOTE_SENT (#986) — a snapshot taken when a quote revision was sent.
      // VERSION_SAVED/PRE_PROMOTE (#1085) — the same "carries `revision`" shape,
      // taken by an explicit Save version, by `newVersionNative` capturing the
      // revision it moves past, and (Phase 2) by a promote's auto-capture. This
      // union MUST stay in lockstep with `projectSnapshots.reason` in
      // convex/schema.ts — a reason absent here throws at read time the moment
      // any project has one (this query's `returns` validator is closed).
      reason: v.union(
        v.literal("CONFIRMED"),
        v.literal("COMPLETED"),
        v.literal("UNLOCK"),
        v.literal("QUOTE_SENT"),
        v.literal("VERSION_SAVED"),
        v.literal("PRE_PROMOTE"),
      ),
      revision: v.optional(v.number()),
      takenAt: v.number(),
      takenBy: v.string(),
      takenByName: v.optional(v.string()),
      statusFrom: v.optional(v.string()),
      statusTo: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    const rows = (
      await ctx.db.query("projectSnapshots").withIndex("by_projectId_takenAt", (q) => q.eq("projectId", projectId)).collect()
    ).filter((s) => s.organizationId === orgId);
    return rows
      .sort((a, b) => b.takenAt - a.takenAt)
      .map((s) => ({
        id: s.id,
        reason: s.reason,
        revision: s.revision,
        takenAt: s.takenAt,
        takenBy: s.takenBy,
        takenByName: s.takenByName,
        statusFrom: s.statusFrom,
        statusTo: s.statusTo,
      }));
  },
});

export const snapshotEntries = query({
  args: { snapshotId: v.string(), orgId: v.string() },
  returns: ENTRY_RETURNS,
  handler: async (ctx, { snapshotId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    // Org-check the parent snapshot row first — snapshotId alone doesn't prove
    // tenancy (by_snapshotId on projectSnapshotEntries is not itself org-scoped).
    const snapshot = await ctx.db.query("projectSnapshots").withIndex("by_cuid", (q) => q.eq("id", snapshotId)).first();
    if (!snapshot || snapshot.organizationId !== orgId) return [];
    const entries = (
      await ctx.db.query("projectSnapshotEntries").withIndex("by_snapshotId", (q) => q.eq("snapshotId", snapshotId)).collect()
    ).filter((e) => e.organizationId === orgId);
    const redact = await entryRedactor(ctx, orgId);
    return entries.map((e) => redact({ entityType: e.entityType, entityId: e.entityId, data: e.data }));
  },
});

/** Read-only "current" state in the same entry shape as a snapshot — lets the
 *  Versions UI diff snapshot↔current through the identical code path as
 *  snapshot↔snapshot (src/lib/project-snapshot-diff.ts). */
export const currentEntries = query({
  args: { projectId: v.string(), orgId: v.string() },
  returns: ENTRY_RETURNS,
  handler: async (ctx, { projectId, orgId }) => {
    await requireOrgPermission(ctx, orgId, "project", "read");
    const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!project || project.organizationId !== orgId) return [];
    const redact = await entryRedactor(ctx, orgId);
    return (await collectCurrentEntries(ctx, orgId, project)).map((e) => redact(e));
  },
});
