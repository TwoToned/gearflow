import { v, ConvexError } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { requireOrgPermission, resolveActor, type Actor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { writeActivityLog } from "./lib/audit";
import { bumpCountersForTable } from "./lib/counters";
import { resolveRate, calculateEstimatedCost } from "./lib/crewRate";
import { assertRefInOrg } from "./lib/orgRef";
import { assertStrLen } from "./lib/fieldGuards";
import { collectCapped } from "./lib/pagination";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { diffFields, recordFieldEdit, undoFieldEdit } from "./lib/fieldEditUndo";
import { recalcProjectTotals, orgDefaultTaxRate } from "./lib/recalc";
import { recalcServiceCostFromCrew, recalcServiceChargeFromCrew } from "./lib/serviceCost";
import * as enums from "./lib/validators";
import { assertPricingUnlocked, afterLockAuditMetadata, defaultsToZeroOnInsert } from "./lib/projectLocks";
import { TOLD_ON_CANCEL, canCrewCall } from "./lib/crewCallTransitions";
import { deriveCrewTimes, serviceTypeToPhase } from "./lib/serviceSchedule";

/** Fetch a project by cuid, confirm it's the caller's org. */
async function requireCrewProjectInOrg(ctx: MutationCtx, projectId: string, orgId: string) {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!p || p.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
  return p;
}

/**
 * Reject a non-finite OR negative money/hours input before it flows into resolveRate /
 * calculateEstimatedCost → estimatedCost → project labourCostTotal. Convex `v.number()`
 * accepts NaN/Infinity/negatives; a browser-direct caller bypasses the server-side Zod,
 * and a negative/Infinity rate silently poisons the project's margin. `null`/`undefined`
 * skip (unset). */
export function assertCrewMoney(value: number | undefined, field: string): void {
  if (value == null) return;
  if (!Number.isFinite(value) || value < 0) {
    throw new ConvexError({ code: "INVALID_NUMBER", message: `${field} must be a non-negative finite number.` });
  }
}

/**
 * Mirrors `crewAssignmentSchema` (src/lib/validations/crew.ts) string-length bounds +
 * its required `crewMemberId` — `v.string()` only enforces type, not these business
 * constraints, so a browser-direct caller bypassing the client Zod parse would
 * otherwise skip them entirely (R-8.6.2).
 */
function assertAssignmentFields(f: { crewMemberId: string; startTime?: string; endTime?: string; notes?: string; internalNotes?: string }): void {
  assertStrLen(f.crewMemberId, "crewMemberId", { min: 1 });
  assertStrLen(f.startTime, "startTime", { max: 5 });
  assertStrLen(f.endTime, "endTime", { max: 5 });
  assertStrLen(f.notes, "notes", { max: 2000 });
  assertStrLen(f.internalNotes, "internalNotes", { max: 2000 });
}

/**
 * Native CREW-ASSIGNMENT + shift write mutations (Phase 3 browser-direct — replaces
 * createAssignment/updateAssignment/updateAssignmentStatus/deleteAssignment/
 * bulkDeleteAssignments/bulkUpdateAssignmentStatus/generateShifts). 4 guards + per-row
 * org re-check + atomic audit + sharded-counter bumps (parity with the service
 * create/patchAssignment/deleteCascade). The rate cascade + estimatedCost run in the
 * mutation (convex/lib/crewRate.ts); the CONFIRMED status-machine stamp fires only on
 * the first PENDING/OFFERED→CONFIRMED edge. updateShift/deleteShift were dead → dropped.
 */

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

export const assignmentFields = {
  crewMemberId: v.string(),
  crewRoleId: v.optional(v.string()),
  serviceId: v.optional(v.string()),
  status: v.optional(enums.AssignmentStatus),
  phase: v.optional(enums.ProjectPhase),
  isProjectManager: v.optional(v.boolean()),
  startDate: v.optional(v.number()),
  startTime: v.optional(v.string()),
  endDate: v.optional(v.number()),
  endTime: v.optional(v.string()),
  rateOverride: v.optional(v.number()),
  rateType: v.optional(enums.CrewRateType),
  estimatedHours: v.optional(v.number()),
  notes: v.optional(v.string()),
  internalNotes: v.optional(v.string()),
};

type RateInputs = { crewMember: { firstName: string; lastName: string; defaultDayRate?: number | null; defaultHourlyRate?: number | null }; crewRole: { defaultRate?: number | null; rateType?: string | null } | null };

export async function rateInputs(ctx: MutationCtx, orgId: string, crewMemberId: string, crewRoleId: string | undefined): Promise<RateInputs> {
  const m = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", crewMemberId)).first();
  if (!m || m.organizationId !== orgId) throw new ConvexError("Crew member not found");
  let crewRole: RateInputs["crewRole"] = null;
  if (crewRoleId) {
    const r = await ctx.db.query("crewRoles").withIndex("by_cuid", (q) => q.eq("id", crewRoleId)).first();
    if (r && r.organizationId === orgId) crewRole = { defaultRate: r.defaultRate ?? null, rateType: r.rateType ?? null };
  }
  return { crewMember: { firstName: m.firstName, lastName: m.lastName, defaultDayRate: m.defaultDayRate ?? null, defaultHourlyRate: m.defaultHourlyRate ?? null }, crewRole };
}

async function projectNumber(ctx: MutationCtx, orgId: string, projectId: string): Promise<string> {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  return p && p.organizationId === orgId ? p.projectNumber : "";
}

/** Delete an assignment + its shifts + linked time entries (org-filtered) + counter bump. */
async function cascadeDelete(ctx: MutationCtx, doc: { _id: import("./_generated/dataModel").Id<"crewAssignments">; id: string; organizationId: string }, orgId: string) {
  const shifts = await ctx.db.query("crewShifts").withIndex("by_assignmentId", (q) => q.eq("assignmentId", doc.id)).collect();
  for (const s of shifts) await ctx.db.delete(s._id);
  const entries = (await ctx.db.query("crewTimeEntries").withIndex("by_assignmentId", (q) => q.eq("assignmentId", doc.id)).collect())
    .filter((e) => e.organizationId === orgId);
  for (const e of entries) await ctx.db.delete(e._id);
  await ctx.db.delete(doc._id);
  await bumpCountersForTable(ctx, "crewAssignments", doc, null);
}

/** Recalc every service + project touched by a bulk crew delete. Pulled out of
 *  bulkDeleteNative's handler to keep its own complexity down (R-3.6). */
async function recalcAfterBulkDelete(ctx: MutationCtx, orgId: string, serviceIds: Set<string>, projectIds: Set<string>, now: number): Promise<void> {
  for (const serviceId of serviceIds) {
    await recalcServiceCostFromCrew(ctx, serviceId, orgId, now);
    await recalcServiceChargeFromCrew(ctx, serviceId, orgId, now);
  }
  const taxRate = await orgDefaultTaxRate(ctx, orgId);
  for (const projectId of projectIds) await recalcProjectTotals(ctx, projectId, orgId, taxRate, now);
}

async function logAssignment(ctx: MutationCtx, a: { orgId: string; actor: Actor; auditId: string; now: number; action: string; id: string; name: string; summary: string; projectId?: string; metadata?: Record<string, unknown>; details?: unknown }) {
  await writeActivityLog(ctx, {
    id: a.auditId, organizationId: a.orgId, action: a.action, entityType: "crew_assignment", entityId: a.id,
    entityName: a.name, userId: a.actor.userId, userName: a.actor.userName, summary: a.summary, metadata: a.metadata, details: a.details, projectId: a.projectId, createdAt: a.now,
  });
}

export const createNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(), orgId: v.string(), projectId: v.string(), ...assignmentFields,
    generateShifts: v.optional(v.boolean()), now: v.number(), actor: actorValidator, auditId: v.string(),
    // #1230: accepted-but-IGNORED. This mutation is wrapped by a stable/v1
    // curated MCP tool (design §13 decision 12 — additive-only, a field may
    // never be REMOVED from a stable operation's contract), and the JUSTIFY
    // tier this argument used to soften (`assertLifecycleGuard`'s ON_SITE
    // gate) is deleted along with the rest of the 4-tier lock system. A
    // caller may still pass it; it is read, validated by nothing, and never
    // reaches an audit row. See `src/lib/api/privileged-args.ts`'s
    // `justification` policy row.
    justification: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "create");
    const actor = await resolveActor(ctx, a.actor);

    const project = await requireCrewProjectInOrg(ctx, a.projectId, a.orgId);
    const dup = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (dup) throw new ConvexError("Assignment already exists");

    // Adding is structural — never gated. While pricing is locked, a new
    // assignment still defaults its rate/hours to $0 instead of any auto-rate.
    const defaultToZero = defaultsToZeroOnInsert(project);
    if (defaultToZero) {
      a.rateOverride = undefined;
      a.estimatedHours = undefined;
    }

    // Org-validate client-supplied FKs (by_cuid is GLOBAL — cross-org refs leak) + bound
    // the money inputs (a negative/Infinity rate poisons labourCostTotal → project margin)
    // + the crewAssignmentSchema string-length/required bounds (R-8.6.2).
    if (a.crewRoleId) await assertRefInOrg(ctx, "crewRoles", a.crewRoleId, a.orgId);
    if (a.serviceId) await assertRefInOrg(ctx, "projectServices", a.serviceId, a.orgId);
    assertCrewMoney(a.rateOverride, "rateOverride");
    assertCrewMoney(a.estimatedHours, "estimatedHours");
    assertAssignmentFields(a);

    const { crewMember, crewRole } = await rateInputs(ctx, a.orgId, a.crewMemberId, a.crewRoleId);
    const { rate, rateType } = resolveRate(a.rateOverride, a.rateType ?? null, crewMember, crewRole);
    const estimatedCost = calculateEstimatedCost(rate, rateType, a.startDate ?? null, a.endDate ?? null, a.estimatedHours ?? null);

    const doc = {
      id: a.id, organizationId: a.orgId, projectId: a.projectId, crewMemberId: a.crewMemberId,
      ...(a.crewRoleId ? { crewRoleId: a.crewRoleId } : {}), ...(a.serviceId ? { serviceId: a.serviceId } : {}),
      status: a.status ?? "PENDING", ...(a.phase ? { phase: a.phase } : {}), isProjectManager: a.isProjectManager ?? false,
      ...(a.startDate != null ? { startDate: a.startDate } : {}), ...(a.startTime ? { startTime: a.startTime } : {}),
      ...(a.endDate != null ? { endDate: a.endDate } : {}), ...(a.endTime ? { endTime: a.endTime } : {}),
      ...(a.rateOverride != null ? { rateOverride: a.rateOverride } : {}), ...(a.rateType ? { rateType: a.rateType } : {}),
      ...(a.estimatedHours != null ? { estimatedHours: a.estimatedHours } : {}), estimatedCost,
      ...(a.notes ? { notes: a.notes } : {}), ...(a.internalNotes ? { internalNotes: a.internalNotes } : {}),
      createdAt: a.now, updatedAt: a.now,
    };
    await ctx.db.insert("crewAssignments", doc);
    await bumpCountersForTable(ctx, "crewAssignments", null, doc);

    // Auto-generate one SCHEDULED shift per day in [start,end].
    if (a.generateShifts && a.startDate != null && a.endDate != null) {
      for (let d = a.startDate; d <= a.endDate; d += 86400000) {
        await ctx.db.insert("crewShifts", { id: createId(), assignmentId: a.id, date: d, ...(a.startTime ? { callTime: a.startTime } : {}), ...(a.endTime ? { endTime: a.endTime } : {}), status: "SCHEDULED" });
      }
    }

    // Keep the linked service's costTotal (if any) + project financials in sync —
    // this is the ONLY crew-write path outside projectServicesWrites.ts's own crew
    // reconcile (e.g. the crew-panel dialog linking straight to a service), so it
    // must recalc too (single source of truth, issue #796).
    if (a.serviceId) {
      await recalcServiceCostFromCrew(ctx, a.serviceId, a.orgId, a.now);
      await recalcServiceChargeFromCrew(ctx, a.serviceId, a.orgId, a.now);
    }
    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, a.projectId, a.orgId, taxRate, a.now);

    await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "CREATE", id: a.id, name: `${crewMember.firstName} ${crewMember.lastName}`, summary: `Assigned ${crewMember.firstName} ${crewMember.lastName} to ${project.projectNumber}`, metadata: afterLockAuditMetadata(defaultToZero), projectId: a.projectId });
    return { id: a.id };
  },
});

export const updateNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(), orgId: v.string(), ...assignmentFields, now: v.number(), actor: actorValidator, auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);

    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (!doc || doc.organizationId !== a.orgId) throw new ConvexError("Assignment not found");

    // #1230: this mutation resends the whole assignment form, so "touches
    // money" means the incoming rate/hours fields actually DIFFER from the
    // stored row — only that case is gated (structural fields are ungated).
    // Crew assignments have no `versionId` (not one of the four versioned
    // plan tables) — they always follow the live job, so no version param.
    const moneyChanged =
      (a.rateOverride ?? null) !== (doc.rateOverride ?? null) ||
      (a.rateType ?? null) !== (doc.rateType ?? null) ||
      (a.estimatedHours ?? null) !== (doc.estimatedHours ?? null);
    const updProject = await requireCrewProjectInOrg(ctx, doc.projectId, a.orgId);
    if (moneyChanged) assertPricingUnlocked(updProject);

    // Org-validate client-supplied FKs (by_cuid is GLOBAL — cross-org refs leak) + bound
    // the money inputs (a negative/Infinity rate poisons labourCostTotal → project margin)
    // + the crewAssignmentSchema string-length/required bounds (R-8.6.2).
    if (a.crewRoleId) await assertRefInOrg(ctx, "crewRoles", a.crewRoleId, a.orgId);
    if (a.serviceId) await assertRefInOrg(ctx, "projectServices", a.serviceId, a.orgId);
    assertCrewMoney(a.rateOverride, "rateOverride");
    assertCrewMoney(a.estimatedHours, "estimatedHours");
    assertAssignmentFields(a);

    const { crewMember, crewRole } = await rateInputs(ctx, a.orgId, doc.crewMemberId, a.crewRoleId);
    const { rate, rateType } = resolveRate(a.rateOverride, a.rateType ?? null, crewMember, crewRole);
    const estimatedCost = calculateEstimatedCost(rate, rateType, a.startDate ?? null, a.endDate ?? null, a.estimatedHours ?? null);

    const status = a.status ?? "PENDING";
    const stampConfirmed = status === "CONFIRMED" && !doc.confirmedAt;
    const set: Record<string, unknown> = { status, isProjectManager: a.isProjectManager ?? false, estimatedCost, updatedAt: a.now };
    const clearKeys = ["crewRoleId", "serviceId", "phase", "startDate", "startTime", "endDate", "endTime", "rateOverride", "rateType", "estimatedHours", "notes", "internalNotes"];
    const present: Record<string, unknown> = {
      crewRoleId: a.crewRoleId, serviceId: a.serviceId, phase: a.phase, startDate: a.startDate, startTime: a.startTime,
      endDate: a.endDate, endTime: a.endTime, rateOverride: a.rateOverride, rateType: a.rateType, estimatedHours: a.estimatedHours,
      notes: a.notes, internalNotes: a.internalNotes,
    };
    const clear: string[] = [];
    for (const k of clearKeys) { const val = present[k]; if (val == null || val === "") clear.push(k); else set[k] = val; }
    if (stampConfirmed) { set.confirmedAt = a.now; set.confirmedById = actor.userId; }

    const { _id, _creationTime, ...rest } = doc;
    const merged: Record<string, unknown> = { ...rest, ...set };
    for (const k of clear) delete merged[k];
    await ctx.db.replace(doc._id, merged as typeof rest);
    await bumpCountersForTable(ctx, "crewAssignments", doc, merged);

    // Recalc whichever service(s) this assignment is/was linked to (a rate/serviceId
    // change can affect the OLD link's rollup too, e.g. re-linking to a different
    // service) + the project totals. Single source of truth, issue #796.
    const oldServiceId = doc.serviceId ?? null;
    const newServiceId = a.serviceId ?? null;
    if (oldServiceId) {
      await recalcServiceCostFromCrew(ctx, oldServiceId, a.orgId, a.now);
      await recalcServiceChargeFromCrew(ctx, oldServiceId, a.orgId, a.now);
    }
    if (newServiceId && newServiceId !== oldServiceId) {
      await recalcServiceCostFromCrew(ctx, newServiceId, a.orgId, a.now);
      await recalcServiceChargeFromCrew(ctx, newServiceId, a.orgId, a.now);
    }
    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, doc.projectId, a.orgId, taxRate, a.now);

    const pn = await projectNumber(ctx, a.orgId, doc.projectId);
    await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "UPDATE", id: a.id, name: `${crewMember.firstName} ${crewMember.lastName}`, summary: `Updated assignment for ${crewMember.firstName} ${crewMember.lastName} on ${pn}`, projectId: doc.projectId });
    return { id: a.id };
  },
});

export const updateStatusNative = mutation({
  returns: v.object({ id: v.string() }),
  args: { id: v.string(), orgId: v.string(), status: enums.AssignmentStatus, now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);

    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (!doc || doc.organizationId !== a.orgId) throw new ConvexError("Assignment not found");
    const m = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", doc.crewMemberId)).first();
    if (!m || m.organizationId !== a.orgId) throw new ConvexError("Crew member not found");

    const patch: Record<string, unknown> = { status: a.status, updatedAt: a.now };
    if (a.status === "CONFIRMED" && !doc.confirmedAt) { patch.confirmedAt = a.now; patch.confirmedById = actor.userId; }
    await ctx.db.patch(doc._id, patch);
    await bumpCountersForTable(ctx, "crewAssignments", doc, { ...doc, ...patch });

    const pn = await projectNumber(ctx, a.orgId, doc.projectId);
    await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "STATUS_CHANGE", id: a.id, name: `${m.firstName} ${m.lastName}`, summary: `Changed ${m.firstName} ${m.lastName} status to ${a.status} on ${pn}`, projectId: doc.projectId });
    return { id: a.id };
  },
});

export const deleteNative = mutation({
  returns: v.object({ id: v.string() }),
  args: {
    id: v.string(), orgId: v.string(), now: v.number(), actor: actorValidator, auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "delete");
    const actor = await resolveActor(ctx, a.actor);

    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    if (!doc || doc.organizationId !== a.orgId) throw new ConvexError("Assignment not found");
    // Delete is structural — never gated.
    await requireCrewProjectInOrg(ctx, doc.projectId, a.orgId);
    const m = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", doc.crewMemberId)).first();
    const name = m && m.organizationId === a.orgId ? `${m.firstName} ${m.lastName}` : "";
    const pn = await projectNumber(ctx, a.orgId, doc.projectId);
    const serviceId = doc.serviceId ?? null;
    await cascadeDelete(ctx, doc, a.orgId);
    if (serviceId) {
      await recalcServiceCostFromCrew(ctx, serviceId, a.orgId, a.now);
      await recalcServiceChargeFromCrew(ctx, serviceId, a.orgId, a.now);
    }
    const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
    await recalcProjectTotals(ctx, doc.projectId, a.orgId, taxRate, a.now);
    await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "DELETE", id: a.id, name, summary: `Removed ${name} from ${pn}`, projectId: doc.projectId });
    return { id: a.id };
  },
});

export const bulkDeleteNative = mutation({
  returns: v.object({ deleted: v.number(), skipped: v.number() }),
  args: {
    orgId: v.string(),
    ids: v.array(v.string()),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "delete");
    const actor = await resolveActor(ctx, a.actor);
    if (a.ids.length === 0) return { deleted: 0, skipped: 0 };

    let deleted = 0, skipped = 0;
    const projectIds = new Set<string>();
    const serviceIds = new Set<string>();
    // Deleting is structural — never gated.
    for (const id of a.ids) {
      const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (!doc || doc.organizationId !== a.orgId) { skipped++; continue; }
      projectIds.add(doc.projectId);
      if (doc.serviceId) serviceIds.add(doc.serviceId);
      await cascadeDelete(ctx, doc, a.orgId);
      deleted++;
    }
    if (deleted > 0) {
      await recalcAfterBulkDelete(ctx, a.orgId, serviceIds, projectIds, a.now);
      await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "DELETE", id: a.ids[0], name: `${deleted} assignment${deleted === 1 ? "" : "s"}`, summary: `Removed ${deleted} crew assignment${deleted === 1 ? "" : "s"}`, projectId: [...projectIds][0] });
    }
    return { deleted, skipped };
  },
});

export const bulkStatusNative = mutation({
  returns: v.object({ updated: v.number(), skipped: v.number() }),
  args: {
    orgId: v.string(),
    ids: v.array(v.string()),
    status: enums.AssignmentStatus,
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);
    if (a.ids.length === 0) return { updated: 0, skipped: 0 };

    let updated = 0, skipped = 0;
    const projectIds = new Set<string>();
    // A status change is structural — never gated.
    for (const id of a.ids) {
      const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
      if (!doc || doc.organizationId !== a.orgId) { skipped++; continue; }
      const patch: Record<string, unknown> = { status: a.status, updatedAt: a.now };
      if (a.status === "CONFIRMED" && !doc.confirmedAt) { patch.confirmedAt = a.now; patch.confirmedById = actor.userId; }
      await ctx.db.patch(doc._id, patch);
      await bumpCountersForTable(ctx, "crewAssignments", doc, { ...doc, ...patch });
      projectIds.add(doc.projectId);
      updated++;
    }
    if (updated > 0) await logAssignment(ctx, { orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "STATUS_CHANGE", id: a.ids[0], name: `${updated} assignment${updated === 1 ? "" : "s"}`, summary: `Changed ${updated} crew assignment${updated === 1 ? "" : "s"} to ${a.status}`, projectId: [...projectIds][0] });
    return { updated, skipped };
  },
});

// ─── Planner bulk verbs (UX Phase 15, spec §9h.3) ──────────────────────────────
//
// `Confirm n` and `Cancel n` on the crew planner. Each runs its own from-status
// gate per row, writes one activity row per changed assignment, and reports
// what it skipped. Confirm's Undo (`unconfirmManyNative`) takes only the ids
// and the forward write's stamp and reads the prior state back from the
// forward write's own activity rows — never from the caller. Cancel has no
// Undo: the people it was offered to are told (Logistics' rule for sent mail).

/** Marks an activity row as a confirm record `unconfirmManyNative` may read back. */
const CONFIRM_RECORD_KIND = "crew_assignment_confirm";

type AssignmentDoc = import("./_generated/dataModel").Doc<"crewAssignments">;

async function findAssignment(ctx: MutationCtx, id: string): Promise<AssignmentDoc | null> {
  return await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
}

async function assignmentLabel(ctx: MutationCtx, orgId: string, doc: AssignmentDoc): Promise<{ name: string; pn: string }> {
  const m = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", doc.crewMemberId)).first();
  const name = m && m.organizationId === orgId ? `${m.firstName} ${m.lastName}` : "crew member";
  return { name, pn: await projectNumber(ctx, orgId, doc.projectId) };
}

/** Replace the assignment with `patch` applied (absent keys in `clear` removed) + counter bump. */
async function replaceAssignment(ctx: MutationCtx, doc: AssignmentDoc, patch: Record<string, unknown>, clear: readonly string[] = []): Promise<void> {
  const { _id, _creationTime, ...rest } = doc;
  void _creationTime;
  const merged: Record<string, unknown> = { ...rest, ...patch };
  for (const k of clear) delete merged[k];
  await ctx.db.replace(_id, merged as typeof rest);
  await bumpCountersForTable(ctx, "crewAssignments", doc, merged);
}

async function guardAssignmentBulk(ctx: MutationCtx, orgId: string, supplied: Actor, count: number): Promise<Actor> {
  await assertWritesEnabled(ctx, "crew");
  await enforceBrowserWriteLimit(ctx);
  await requireOrgPermission(ctx, orgId, "crew", "update");
  await assertBulkSizeOk(ctx, count);
  return await resolveActor(ctx, supplied);
}

const bulkArgs = { orgId: v.string(), ids: v.array(v.string()), now: v.number(), actor: actorValidator, auditId: v.string() };

/** `Confirm n`: ACCEPTED → CONFIRMED with the confirmer stamp. Anything else is skipped. */
export const confirmManyNative = mutation({
  returns: v.object({ confirmed: v.array(v.string()), skipped: v.array(v.string()) }),
  args: bulkArgs,
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const confirmed: string[] = [], skipped: string[] = [];
    for (const id of new Set(a.ids)) {
      const doc = await findAssignment(ctx, id);
      if (!doc || doc.organizationId !== a.orgId || !canCrewCall(doc.status, "confirm")) { skipped.push(id); continue; }
      await replaceAssignment(ctx, doc, { status: "CONFIRMED", confirmedAt: a.now, confirmedById: actor.userId, updatedAt: a.now });
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc);
      await logAssignment(ctx, {
        orgId: a.orgId, actor, auditId: `${a.auditId}:${id}`, now: a.now, action: "STATUS_CHANGE", id, name, projectId: doc.projectId,
        summary: `Confirmed ${name} on ${pn}`,
        metadata: { kind: CONFIRM_RECORD_KIND, prevStatus: doc.status, prevConfirmedAt: doc.confirmedAt ?? null, prevConfirmedById: doc.confirmedById ?? null },
      });
      confirmed.push(id);
    }
    return { confirmed, skipped };
  },
});

/** The confirm write's own activity row for `id` at `stamp` by `userId`. */
async function confirmRecord(ctx: MutationCtx, orgId: string, id: string, stamp: number, userId: string) {
  const rows = await ctx.db
    .query("activityLogs")
    .withIndex("by_organizationId_entityType_entityId", (q) => q.eq("organizationId", orgId).eq("entityType", "crew_assignment").eq("entityId", id))
    .order("desc")
    .take(50);
  const row = rows.find((r) => r.createdAt === stamp && r.userId === userId && (r.metadata as { kind?: string } | undefined)?.kind === CONFIRM_RECORD_KIND);
  return (row?.metadata ?? null) as { prevStatus?: string; prevConfirmedAt?: number | null; prevConfirmedById?: string | null } | null;
}

function unconfirmRefusal(doc: AssignmentDoc | null, orgId: string, stamp: number): string | null {
  if (!doc || doc.organizationId !== orgId) return "Assignment not found";
  if (doc.status !== "CONFIRMED" || doc.updatedAt !== stamp) return "This call changed after it was confirmed, so it can't be undone";
  return null;
}

/**
 * The exact Undo of `confirmManyNative`: ids + the forward stamp only. Restores
 * each assignment's prior status and confirm stamp from the forward write's own
 * activity row, and refuses the whole Undo if any call changed since.
 */
export const unconfirmManyNative = mutation({
  returns: v.object({ count: v.number() }),
  args: { ...bulkArgs, stamp: v.number() },
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const ids = [...new Set(a.ids)];
    for (const id of ids) {
      const doc = await findAssignment(ctx, id);
      const refusal = unconfirmRefusal(doc, a.orgId, a.stamp);
      if (refusal) throw new ConvexError(refusal);
      const prior = await confirmRecord(ctx, a.orgId, id, a.stamp, actor.userId);
      if (prior?.prevStatus !== "ACCEPTED") throw new ConvexError("Nothing to undo for this call");
      const clear = [prior.prevConfirmedAt == null ? "confirmedAt" : "", prior.prevConfirmedById == null ? "confirmedById" : ""].filter(Boolean);
      await replaceAssignment(ctx, doc!, { status: "ACCEPTED", updatedAt: a.now, confirmedAt: prior.prevConfirmedAt ?? undefined, confirmedById: prior.prevConfirmedById ?? undefined }, clear);
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc!);
      await logAssignment(ctx, { orgId: a.orgId, actor, auditId: `${a.auditId}:${id}`, now: a.now, action: "STATUS_CHANGE", id, name, projectId: doc!.projectId, summary: `Undid confirming ${name} on ${pn}` });
    }
    return { count: ids.length };
  },
});

// ─── Mark unconfirmed (BK-P) ───────────────────────────────────────────────────
//
// `Mark unconfirmed` on a call's ⋯ (people-records mockup, crew Calls tab): a CONFIRMED call goes back to the last
// state the CREW MEMBER put it in: ACCEPTED when they said yes (`respondedAt`), OFFERED when the offer went out
// without an answer, PENDING otherwise. The confirmer stamp is cleared. No mail: nobody is told (the crew member's
// own yes stands), so it has an exact Undo, `undoMarkUnconfirmedManyNative` (ids + the forward stamp; the prior
// state is read back from the forward write's own activity rows, never supplied). The transition lives in the ONE
// table (`canCrewCall(status, "unconfirm")`).

const UNCONFIRM_RECORD_KIND = "crew_assignment_unconfirm";

/** The status a call returns to when its confirmation is withdrawn, from the facts on the row. */
function statusBeforeConfirm(doc: { respondedAt?: number; offeredAt?: number }): "ACCEPTED" | "OFFERED" | "PENDING" {
  if (doc.respondedAt != null) return "ACCEPTED";
  return doc.offeredAt != null ? "OFFERED" : "PENDING";
}

export const markUnconfirmedManyNative = mutation({
  returns: v.object({ unconfirmed: v.array(v.string()), skipped: v.array(v.string()) }),
  args: bulkArgs,
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const unconfirmed: string[] = [], skipped: string[] = [];
    for (const id of new Set(a.ids)) {
      const doc = await findAssignment(ctx, id);
      if (!doc || doc.organizationId !== a.orgId || !canCrewCall(doc.status, "unconfirm")) { skipped.push(id); continue; }
      const to = statusBeforeConfirm(doc);
      await replaceAssignment(ctx, doc, { status: to, updatedAt: a.now }, ["confirmedAt", "confirmedById"]);
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc);
      await logAssignment(ctx, {
        orgId: a.orgId, actor, auditId: `${a.auditId}:${id}`, now: a.now, action: "STATUS_CHANGE", id, name, projectId: doc.projectId,
        summary: `Marked ${name}'s call on ${pn} unconfirmed`,
        metadata: { kind: UNCONFIRM_RECORD_KIND, prevStatus: doc.status, prevConfirmedAt: doc.confirmedAt ?? null, prevConfirmedById: doc.confirmedById ?? null, newStatus: to },
      });
      unconfirmed.push(id);
    }
    return { unconfirmed, skipped };
  },
});

/** The unconfirm write's own activity row for `id` at `stamp` by `userId`. */
async function unconfirmRecord(ctx: MutationCtx, orgId: string, id: string, stamp: number, userId: string) {
  const rows = await ctx.db
    .query("activityLogs")
    .withIndex("by_organizationId_entityType_entityId", (q) => q.eq("organizationId", orgId).eq("entityType", "crew_assignment").eq("entityId", id))
    .order("desc")
    .take(50);
  const row = rows.find((r) => r.createdAt === stamp && r.userId === userId && (r.metadata as { kind?: string } | undefined)?.kind === UNCONFIRM_RECORD_KIND);
  return (row?.metadata ?? null) as { prevStatus?: string; prevConfirmedAt?: number | null; prevConfirmedById?: string | null; newStatus?: string } | null;
}

type UnconfirmPrior = NonNullable<Awaited<ReturnType<typeof unconfirmRecord>>>;

/** One call of an Undo: it must be this org's, marked by this user at this stamp, and still exactly as that write left it. */
async function unconfirmUndoStep(ctx: MutationCtx, orgId: string, id: string, stamp: number, userId: string): Promise<{ doc: AssignmentDoc; prior: UnconfirmPrior }> {
  const doc = await findAssignment(ctx, id);
  if (!doc || doc.organizationId !== orgId) throw new ConvexError("Assignment not found");
  const prior = await unconfirmRecord(ctx, orgId, id, stamp, userId);
  if (!prior || prior.prevStatus !== "CONFIRMED") throw new ConvexError("Nothing to undo for this call");
  if (doc.status !== prior.newStatus || doc.updatedAt !== stamp) throw new ConvexError("This call changed after it was marked unconfirmed, so it can't be undone");
  return { doc, prior };
}

/** The exact Undo of `markUnconfirmedManyNative`: refuses the whole Undo if any call moved on since. */
export const undoMarkUnconfirmedManyNative = mutation({
  returns: v.object({ count: v.number() }),
  args: { ...bulkArgs, stamp: v.number() },
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const ids = [...new Set(a.ids)];
    const plan: { doc: AssignmentDoc; prior: UnconfirmPrior }[] = [];
    for (const id of ids) plan.push(await unconfirmUndoStep(ctx, a.orgId, id, a.stamp, actor.userId));
    for (const { doc, prior } of plan) {
      await replaceAssignment(ctx, doc, { status: "CONFIRMED", updatedAt: a.now, confirmedAt: prior.prevConfirmedAt ?? undefined, confirmedById: prior.prevConfirmedById ?? undefined },
        [prior.prevConfirmedAt == null ? "confirmedAt" : "", prior.prevConfirmedById == null ? "confirmedById" : ""].filter(Boolean));
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc);
      await logAssignment(ctx, { orgId: a.orgId, actor, auditId: `${a.auditId}:${doc.id}`, now: a.now, action: "STATUS_CHANGE", id: doc.id, name, projectId: doc.projectId, summary: `Undid marking ${name}'s call on ${pn} unconfirmed` });
    }
    return { count: ids.length };
  },
});

/**
 * `Cancel n` (spec §9h.3): PENDING/OFFERED/ACCEPTED/CONFIRMED → CANCELLED. The
 * slot reopens (a CANCELLED call no longer fills `crewCountRequired`), time
 * entries stay. A status change is structural — no recalc, as `bulkStatusNative`.
 * Returns `toTell` — the calls whose crew member already had the offer — for
 * the caller to send cancellation mail. No Undo (the mail is sent).
 */
export const cancelManyNative = mutation({
  returns: v.object({ cancelled: v.array(v.string()), toTell: v.array(v.string()), skipped: v.array(v.string()) }),
  args: bulkArgs,
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const cancelled: string[] = [], toTell: string[] = [], skipped: string[] = [];
    for (const id of new Set(a.ids)) {
      const doc = await findAssignment(ctx, id);
      if (!doc || doc.organizationId !== a.orgId || !canCrewCall(doc.status, "cancel")) { skipped.push(id); continue; }
      // The offer's single-use accept/decline token dies with the call: a
      // cancelled call must never be accepted from an old email link.
      await replaceAssignment(ctx, doc, { status: "CANCELLED", updatedAt: a.now }, ["responseToken"]);
      if (TOLD_ON_CANCEL.has(doc.status ?? "PENDING")) toTell.push(id);
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc);
      await logAssignment(ctx, { orgId: a.orgId, actor, auditId: `${a.auditId}:${id}`, now: a.now, action: "STATUS_CHANGE", id, name, projectId: doc.projectId, summary: `Cancelled ${name}'s call on ${pn}`, metadata: { prevStatus: doc.status ?? "PENDING" } });
      cancelled.push(id);
    }
    return { cancelled, toTell, skipped };
  },
});

// ─── Set a call's status by hand (Logistics redesign) ─────────────────────────
//
// The crew status menu on Logistics: a manual override (`canCrewCall(_, "set")`, every status). It
// sends NO mail (the offer link needs no clearing: `/api/crew/respond/[token]` answers only an OFFERED
// call) and no recalc (`recalcServiceCostFromCrew` sums `estimatedCost` whatever the status, exactly as
// `bulkStatusNative` assumes). Each changed call gets its own `recordFieldEdit` row
// (`${auditId}:${id}`), so the Undo is per call through `undoFieldEdit`: ids only, author, server
// window, once, compare-and-set. A call that moved on since is KEPT and named, never clobbered.

const SET_STATUS_FIELDS = ["status", "confirmedAt", "confirmedById"] as const;

/** Why a call is skipped by `setStatusManyNative` (named in the result), or null when it changes. */
function setStatusSkipReason(doc: AssignmentDoc | null, orgId: string, status: string): string | null {
  if (!doc || doc.organizationId !== orgId) return "not found";
  if ((doc.status ?? "PENDING") === status) return `already ${status.toLowerCase()}`;
  if (!canCrewCall(doc.status, "set")) return "can't be changed";
  return null;
}

export const setStatusManyNative = mutation({
  returns: v.object({
    changed: v.array(v.object({ id: v.string(), auditId: v.string() })),
    skipped: v.array(v.object({ id: v.string(), reason: v.string() })),
  }),
  args: { ...bulkArgs, status: enums.AssignmentStatus },
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.ids.length);
    const changed: { id: string; auditId: string }[] = [];
    const skipped: { id: string; reason: string }[] = [];
    for (const id of new Set(a.ids)) {
      const doc = await findAssignment(ctx, id);
      const reason = setStatusSkipReason(doc, a.orgId, a.status);
      if (reason || !doc) { skipped.push({ id, reason: reason ?? "not found" }); continue; }
      const patch: Record<string, unknown> = { status: a.status };
      // The confirmer stamp records the FIRST confirmation; a call that already has one keeps it.
      if (a.status === "CONFIRMED" && doc.confirmedAt == null) { patch.confirmedAt = a.now; patch.confirmedById = actor.userId; }
      const diff = diffFields(doc, { ...doc, ...patch }, SET_STATUS_FIELDS);
      if (!diff) { skipped.push({ id, reason: `already ${a.status.toLowerCase()}` }); continue; }
      await replaceAssignment(ctx, doc, { ...patch, updatedAt: a.now });
      const { name, pn } = await assignmentLabel(ctx, a.orgId, doc);
      const auditId = `${a.auditId}:${id}`;
      await recordFieldEdit(ctx, {
        orgId: a.orgId, entityType: "crew_assignment", entityId: id, entityName: name, auditId, actor, now: a.now, diff,
        summary: `Set ${name}'s call on ${pn} to ${a.status.toLowerCase()}`,
        links: { projectId: doc.projectId },
      });
      changed.push({ id, auditId });
    }
    return { changed, skipped };
  },
});

/**
 * The exact Undo of `setStatusManyNative`, per call (the `peopleBulkWrites.undoManyNative` shape): ids
 * only. A call that cannot be undone (another person's change, outside the window, already undone,
 * changed since) is KEPT and named with the reason; the rest are restored.
 */
export const undoSetStatusManyNative = mutation({
  returns: v.object({ restored: v.array(v.string()), kept: v.array(v.object({ id: v.string(), reason: v.string() })) }),
  args: { orgId: v.string(), items: v.array(v.object({ id: v.string(), auditId: v.string() })), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    const actor = await guardAssignmentBulk(ctx, a.orgId, a.actor, a.items.length);
    const restored: string[] = [];
    const kept: { id: string; reason: string }[] = [];
    for (const it of a.items) {
      const doc = await findAssignment(ctx, it.id);
      if (!doc || doc.organizationId !== a.orgId) { kept.push({ id: it.id, reason: "not found" }); continue; }
      const { name } = await assignmentLabel(ctx, a.orgId, doc);
      try {
        await undoFieldEdit(ctx, {
          orgId: a.orgId, entityType: "crew_assignment", entityId: it.id, entityName: name, auditId: it.auditId, actor, now: a.now,
          load: async () => {
            const cur = await findAssignment(ctx, it.id);
            return cur && cur.organizationId === a.orgId ? cur : null;
          },
          apply: async (cur, plan) => {
            // Only the fields the forward write may change are restorable.
            const fields = [...Object.keys(plan.set), ...plan.clear];
            if (fields.some((f) => !(SET_STATUS_FIELDS as readonly string[]).includes(f))) {
              throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
            }
            await replaceAssignment(ctx, cur, { ...plan.set, updatedAt: a.now }, plan.clear);
          },
        });
        restored.push(it.id);
      } catch (e) {
        const data = (e as { data?: { message?: string } }).data;
        kept.push({ id: it.id, reason: data?.message ?? (e as Error).message });
      }
    }
    return { restored, kept };
  },
});

// generateShifts is no-audit (parity — the old action logged none), so resolveActor omitted.
export const generateShiftsNative = mutation({
  returns: v.object({ count: v.number() }),
  args: {
    assignmentId: v.string(),
    orgId: v.string(),
  },
  handler: async (ctx, { assignmentId, orgId }) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, orgId, "crew", "update");

    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", assignmentId)).first();
    if (!doc || doc.organizationId !== orgId) throw new ConvexError("Assignment not found");
    // Regenerating shifts is structural (creates/removes crewShifts rows, no
    // money touched) — never gated.
    await requireCrewProjectInOrg(ctx, doc.projectId, orgId);
    if (doc.startDate == null || doc.endDate == null) throw new ConvexError("Assignment must have start and end dates to generate shifts");

    // Delete existing SCHEDULED shifts (preserve non-SCHEDULED), then regenerate.
    const existing = await ctx.db.query("crewShifts").withIndex("by_assignmentId", (q) => q.eq("assignmentId", assignmentId)).collect();
    for (const s of existing) if ((s.status ?? "SCHEDULED") === "SCHEDULED") await ctx.db.delete(s._id);

    let count = 0;
    for (let d = doc.startDate; d <= doc.endDate; d += 86400000) {
      await ctx.db.insert("crewShifts", { id: createId(), assignmentId, date: d, ...(doc.startTime ? { callTime: doc.startTime } : {}), ...(doc.endTime ? { endTime: doc.endTime } : {}), status: "SCHEDULED" });
      count++;
    }
    return { count };
  },
});

const LIVE_CALL = new Set(["PENDING", "OFFERED", "ACCEPTED", "CONFIRMED"]);

type ServiceDoc = import("./_generated/dataModel").Doc<"projectServices">;
type NewCallStatus = "PENDING" | "CONFIRMED";

interface NewCallBatch { orgId: string; projectId: string; startDate?: number; endDate?: number; now: number; status: NewCallStatus; actor: Actor; service: ServiceDoc | null }
interface NewCallItem { id: string; crewMemberId: string; crewRoleId?: string }

/** The service crew is being added to: this org's AND this job's, or `Service not found`. */
async function requireServiceOnProject(ctx: MutationCtx, serviceId: string, orgId: string, projectId: string): Promise<ServiceDoc> {
  const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", serviceId)).first();
  if (!s || s.organizationId !== orgId || s.projectId !== projectId) throw new ConvexError("Service not found");
  return s;
}

/**
 * Why this member can't be given a call (named in the result), or null when they can. On a SERVICE the
 * rule is per service (a live call on THAT service), so a person on service A can join service B; on
 * the job it is per job (any live call on it).
 */
async function skipReasonForNewCall(ctx: MutationCtx, a: NewCallBatch, item: NewCallItem): Promise<string | null> {
  const member = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", item.crewMemberId)).first();
  if (!member || member.organizationId !== a.orgId) return "not found";
  if ((member.isActive ?? true) === false || member.status === "INACTIVE" || member.status === "ARCHIVED") return "inactive";
  // One member's own calls, bounded (a person never holds anywhere near this many live calls).
  const { rows } = await collectCapped(ctx.db.query("crewAssignments").withIndex("by_crewMemberId", (q) => q.eq("crewMemberId", item.crewMemberId)), 2000);
  const live = rows.filter((c) => c.organizationId === a.orgId && c.projectId === a.projectId && LIVE_CALL.has(c.status ?? "PENDING"));
  if (a.service) return live.some((c) => c.serviceId === a.service!.id) ? "already on this service" : null;
  return live.length > 0 ? "already on this job" : null;
}

/** The schedule a new call takes: the service's (dates, crew times, phase) or the batch's dates. */
function newCallSchedule(a: NewCallBatch): { startDate?: number; endDate?: number; startTime?: string; endTime?: string; phase?: string } {
  const s = a.service;
  if (!s) return { startDate: a.startDate, endDate: a.endDate };
  const { crewStart, crewEnd } = deriveCrewTimes(s.startTime, s.endTime, s.scheduledTime, s.type);
  return { startDate: s.date, endDate: s.endDate, startTime: crewStart ?? undefined, endTime: crewEnd ?? undefined, phase: serviceTypeToPhase(s.type) };
}

/** The item's role wins, then the service's. */
const newCallRoleId = (a: NewCallBatch, item: NewCallItem): string | undefined => item.crewRoleId ?? a.service?.crewRoleId ?? undefined;

/** The call's service, status and (for CONFIRMED) the confirmer stamp. */
function newCallStatusFields(a: NewCallBatch) {
  return {
    ...(a.service ? { serviceId: a.service.id } : {}),
    status: a.status, isProjectManager: false,
    ...(a.status === "CONFIRMED" ? { confirmedAt: a.now, confirmedById: a.actor.userId } : {}),
  };
}

/** The schedule as document fields: only what is set. */
function newCallScheduleFields(sched: ReturnType<typeof newCallSchedule>) {
  return {
    ...(sched.phase ? { phase: sched.phase as AssignmentDoc["phase"] } : {}),
    ...(sched.startDate != null ? { startDate: sched.startDate } : {}), ...(sched.startTime ? { startTime: sched.startTime } : {}),
    ...(sched.endDate != null ? { endDate: sched.endDate } : {}), ...(sched.endTime ? { endTime: sched.endTime } : {}),
  };
}

/**
 * Insert one unsent call (PENDING, or CONFIRMED with the confirmer stamp), priced like `createNative`
 * (member, then role); a locked job defaults to $0. On a service the item's role wins, then the service's.
 */
async function insertNewCall(ctx: MutationCtx, a: NewCallBatch, item: NewCallItem, defaultToZero: boolean) {
  const crewRoleId = newCallRoleId(a, item);
  if (crewRoleId) await assertRefInOrg(ctx, "crewRoles", crewRoleId, a.orgId);
  const dup = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", item.id)).first();
  if (dup) throw new ConvexError("Assignment already exists");
  const sched = newCallSchedule(a);
  const { crewMember, crewRole } = await rateInputs(ctx, a.orgId, item.crewMemberId, crewRoleId);
  const { rate, rateType } = resolveRate(undefined, null, crewMember, crewRole);
  const estimatedCost = defaultToZero ? undefined : calculateEstimatedCost(rate, rateType, sched.startDate ?? null, sched.endDate ?? null, null);
  const doc = {
    id: item.id, organizationId: a.orgId, projectId: a.projectId, crewMemberId: item.crewMemberId,
    ...(crewRoleId ? { crewRoleId } : {}),
    ...newCallStatusFields(a),
    ...newCallScheduleFields(sched),
    ...(estimatedCost != null ? { estimatedCost } : {}),
    createdAt: a.now, updatedAt: a.now,
  };
  await ctx.db.insert("crewAssignments", doc);
  await bumpCountersForTable(ctx, "crewAssignments", null, doc);
}

// ─── A service's crew roll-up, for an exact Undo ──────────────────────────────
//
// `recalcServiceCostFromCrew` / `recalcServiceChargeFromCrew` leave a service with NO crew alone (its
// cost is then a manual figure). So when an add put the FIRST crew on a service, deleting them again
// can't be recalculated back: the forward write records the roll-up fields before and after in its own
// audit row, and the Undo restores "before" only while the service has no crew left and every field
// still holds exactly what the add left (compare-and-set; a later edit is never clobbered).

const SERVICE_ROLLUP_FIELDS = ["costTotal", "crewChargeTotal", "lineTotal"] as const;
type Rollup = Record<(typeof SERVICE_ROLLUP_FIELDS)[number], number | null>;
interface ServiceRollup { id: string; before: Rollup; after: Rollup }

function rollupOf(s: ServiceDoc): Rollup {
  return { costTotal: s.costTotal ?? null, crewChargeTotal: s.crewChargeTotal ?? null, lineTotal: s.lineTotal ?? null };
}

async function serviceHasCrew(ctx: MutationCtx, serviceId: string): Promise<boolean> {
  return (await ctx.db.query("crewAssignments").withIndex("by_serviceId", (q) => q.eq("serviceId", serviceId)).first()) != null;
}

async function loadService(ctx: MutationCtx, serviceId: string, orgId: string): Promise<ServiceDoc | null> {
  const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", serviceId)).first();
  return s && s.organizationId === orgId ? s : null;
}

/** Recalc each service an Undo touched; one left with no crew goes back to its recorded pre-add roll-up. */
async function recalcServicesAfterUndo(ctx: MutationCtx, orgId: string, serviceIds: Set<string>, rollup: ServiceRollup | undefined, now: number): Promise<void> {
  for (const serviceId of serviceIds) {
    if (rollup && rollup.id === serviceId && !(await serviceHasCrew(ctx, serviceId))) {
      await restoreRollupIfUntouched(ctx, orgId, rollup, now);
      continue;
    }
    await recalcServiceCostFromCrew(ctx, serviceId, orgId, now);
    await recalcServiceChargeFromCrew(ctx, serviceId, orgId, now);
  }
}

/** Put a crew-less service's roll-up back to "before", only while every field still holds what the add left. */
async function restoreRollupIfUntouched(ctx: MutationCtx, orgId: string, rollup: ServiceRollup, now: number): Promise<void> {
  const s = await loadService(ctx, rollup.id, orgId);
  if (!s) return;
  const cur = rollupOf(s);
  if (!SERVICE_ROLLUP_FIELDS.every((f) => cur[f] === rollup.after[f])) return;
  const patch: Record<string, unknown> = { updatedAt: now };
  for (const f of SERVICE_ROLLUP_FIELDS) patch[f] = rollup.before[f] ?? undefined;
  await ctx.db.patch(s._id, patch);
}

/**
 * createManyNative (UX Phase 13, the Crew list's `Assign n to job…`; Logistics' `Add crew`): ONE
 * transaction creating an UNSENT call per member, on the job or on ONE of its services (`serviceId`),
 * as PENDING (default) or CONFIRMED ("already booked": stamped `confirmedAt` / `confirmedById`). No
 * mail goes out here (offers are sent later through `sendCrewOffers`, after its own confirm). Its exact
 * Undo is `undoCreateManyNative` (ids only, reads this write's own audit row).
 * Per-member gates: a member outside the org, inactive, or already holding a live call on the job
 * (or, with a service, on THAT service) is skipped and named in the result (never thrown, never
 * partially hidden). With a service the call takes the service's dates, crew times, phase and role
 * (the item's role wins), and the service's cost / charge roll up the new calls. Pricing is the same
 * resolution as `createNative` (member → role) and a locked job defaults to $0 the same way.
 */
export const createManyNative = mutation({
  returns: v.object({
    created: v.array(v.object({ id: v.string(), crewMemberId: v.string() })),
    skipped: v.array(v.object({ crewMemberId: v.string(), reason: v.string() })),
  }),
  args: {
    orgId: v.string(),
    projectId: v.string(),
    items: v.array(v.object({ id: v.string(), crewMemberId: v.string(), crewRoleId: v.optional(v.string()) })),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    serviceId: v.optional(v.string()),
    status: v.optional(v.union(v.literal("PENDING"), v.literal("CONFIRMED"))),
    now: v.number(),
    actor: actorValidator,
    auditId: v.string(),
  },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "create");
    await assertBulkSizeOk(ctx, a.items.length);
    const actor = await resolveActor(ctx, a.actor);
    const project = await requireCrewProjectInOrg(ctx, a.projectId, a.orgId);
    if (a.startDate != null && a.endDate != null && a.endDate < a.startDate) throw new ConvexError("The end date is before the start date.");
    const service = a.serviceId ? await requireServiceOnProject(ctx, a.serviceId, a.orgId, a.projectId) : null;
    const defaultToZero = defaultsToZeroOnInsert(project);
    const status: NewCallStatus = a.status ?? "PENDING";
    const batch: NewCallBatch = { orgId: a.orgId, projectId: a.projectId, startDate: a.startDate, endDate: a.endDate, now: a.now, status, actor, service };
    const rollupBefore = service && !(await serviceHasCrew(ctx, service.id)) ? rollupOf(service) : null;

    const created: { id: string; crewMemberId: string }[] = [];
    const skipped: { crewMemberId: string; reason: string }[] = [];
    const seen = new Set<string>();
    for (const item of a.items) {
      if (seen.has(item.crewMemberId)) continue; // a repeated member must not get two calls
      seen.add(item.crewMemberId);
      const reason = await skipReasonForNewCall(ctx, batch, item);
      if (reason) {
        skipped.push({ crewMemberId: item.crewMemberId, reason });
        continue;
      }
      await insertNewCall(ctx, batch, item, defaultToZero);
      created.push({ id: item.id, crewMemberId: item.crewMemberId });
    }

    if (created.length > 0) {
      let serviceRollup: ServiceRollup | undefined;
      if (service) {
        await recalcServiceCostFromCrew(ctx, service.id, a.orgId, a.now);
        await recalcServiceChargeFromCrew(ctx, service.id, a.orgId, a.now);
        const after = await loadService(ctx, service.id, a.orgId);
        if (rollupBefore && after) serviceRollup = { id: service.id, before: rollupBefore, after: rollupOf(after) };
      }
      const taxRate = await orgDefaultTaxRate(ctx, a.orgId);
      await recalcProjectTotals(ctx, a.projectId, a.orgId, taxRate, a.now);
      const n = created.length;
      await logAssignment(ctx, {
        orgId: a.orgId, actor, auditId: a.auditId, now: a.now, action: "CREATE", id: created[0].id,
        name: `${n} crew call${n === 1 ? "" : "s"}`,
        summary: `Assigned ${n} crew member${n === 1 ? "" : "s"} to ${service ? `${service.title} on ` : ""}${project.projectNumber}${status === "CONFIRMED" ? " (confirmed)" : ""}`,
        metadata: afterLockAuditMetadata(defaultToZero), projectId: a.projectId,
        // The snapshot `undoCreateManyNative` reads (never the caller): ids, the created status, the
        // service, its pre-add roll-up (only when the add put its first crew on it) + the SERVER clock.
        details: {
          kind: CREATE_MANY_KIND, createdIds: created.map((c) => c.id), createdStatus: status,
          serviceIds: service ? [service.id] : [], ...(serviceRollup ? { serviceRollup } : {}), serverSavedAt: Date.now(),
        },
      });
    }
    return { created, skipped };
  },
});

const CREATE_MANY_KIND = "crewCreateMany";

interface CreateManyDetails { kind?: string; createdIds?: string[]; createdStatus?: string; serviceIds?: string[]; serviceRollup?: ServiceRollup; serverSavedAt?: number }

/**
 * The EXACT Undo of one `createManyNative`, ids only (the forward audit id). Reads the created
 * ids, their created status and service from the forward audit row; refuses unless the caller is the
 * author, it is inside the server undo window and it has not been undone (an `undo:` marker row). It
 * deletes ONLY a call that is still exactly as it was created (the status it was created with, on the
 * service it was created on, never offered / answered / edited, no shifts, no time entries) and NAMES
 * every call it kept. Each touched service is recalculated, then the job. Never `bulkDeleteNative`:
 * that cascades to shifts and time entries and needs `crew:delete`.
 */
export const undoCreateManyNative = mutation({
  returns: v.object({ removed: v.number(), kept: v.array(v.object({ id: v.string(), crewMemberId: v.string(), reason: v.string() })), reasons: v.array(v.string()) }),
  args: { orgId: v.string(), forwardAuditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "create");
    const actor = await resolveActor(ctx, a.actor);
    const { forward, d, markerId } = await loadCreateManyForward(ctx, a.orgId, a.forwardAuditId, actor.userId);
    const created = { status: d.createdStatus ?? "PENDING", serviceIds: d.serviceIds ?? [] };
    const { kept, projectIds, serviceIds, removed } = await deleteCallsStillAsCreated(ctx, a.orgId, d.createdIds ?? [], created);
    const reasons = [...new Set(kept.map((k) => k.reason))];
    // Nothing removed: no marker, so the Undo can be retried once whatever kept the calls is resolved.
    if (removed === 0) return { removed, kept, reasons };
    // A removed call may sit on the service it was created on: that service's roll-up moves back, then the job's totals.
    await recalcServicesAfterUndo(ctx, a.orgId, serviceIds, d.serviceRollup, a.now);
    await recalcAfterBulkDelete(ctx, a.orgId, new Set(), projectIds, a.now);
    await logAssignment(ctx, { orgId: a.orgId, actor, auditId: markerId, now: a.now, action: "UNDO", id: forward.entityId, name: forward.entityName, summary: `Undid assigning ${removed} crew call${removed === 1 ? "" : "s"}`, projectId: forward.projectId ?? undefined, details: { undoOf: a.forwardAuditId, kept } });
    return { removed, kept, reasons };
  },
});

/**
 * The forward `createManyNative` audit row an Undo reverses: this org's, of that kind, by this actor,
 * inside the window and not yet undone. Throws otherwise.
 */
async function loadCreateManyForward(ctx: MutationCtx, orgId: string, forwardAuditId: string, userId: string) {
  const forward = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", forwardAuditId)).first();
  const d = forward?.details as CreateManyDetails | undefined;
  if (!forward || forward.organizationId !== orgId || d?.kind !== CREATE_MANY_KIND || !d.createdIds || d.serverSavedAt == null) throw new ConvexError("That assignment was not found, so it can't be undone.");
  if (forward.userId !== userId) throw new ConvexError("Only the person who assigned can undo it.");
  assertWithinUndoWindow(d.serverSavedAt, Date.now(), "change");
  const markerId = `undo:${forwardAuditId}`;
  const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", markerId)).first();
  if (marker) throw new ConvexError("That assignment was already undone.");
  return { forward, d, markerId };
}

/** Delete each created call still exactly as created; keep (and name) the rest. */
async function deleteCallsStillAsCreated(ctx: MutationCtx, orgId: string, ids: string[], created: { status: string; serviceIds: string[] }) {
  const kept: { id: string; crewMemberId: string; reason: string }[] = [];
  const projectIds = new Set<string>();
  const serviceIds = new Set<string>();
  let removed = 0;
  for (const id of ids) {
    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!doc || doc.organizationId !== orgId) continue; // already gone, or never this org's: nothing to keep or name
    const reason = await whyCallStays(ctx, doc, created);
    if (reason) { kept.push({ id, crewMemberId: doc.crewMemberId, reason }); continue; }
    projectIds.add(doc.projectId);
    if (doc.serviceId) serviceIds.add(doc.serviceId);
    await ctx.db.delete(doc._id);
    await bumpCountersForTable(ctx, "crewAssignments", doc, null);
    removed++;
  }
  return { kept, projectIds, serviceIds, removed };
}

/** The call's own fields say it moved on since it was created (null = untouched). */
function whyCallChanged(
  doc: { status?: string; offeredAt?: number; respondedAt?: number; confirmedAt?: number; serviceId?: string; createdAt?: number; updatedAt?: number },
  created: { status: string; serviceIds: string[] },
): string | null {
  if ((doc.status ?? "PENDING") !== created.status) return "it has moved on";
  if (doc.serviceId && !created.serviceIds.includes(doc.serviceId)) return "it was attached to a service";
  if (doc.updatedAt !== doc.createdAt) return "it was edited since";
  // A CONFIRMED-created call carries the confirmer stamp from birth; only an offer or an answer moves it on.
  const answered = doc.offeredAt != null || doc.respondedAt != null;
  return answered || (created.status === "PENDING" && doc.confirmedAt != null) ? "it was offered" : null;
}

/**
 * Why this created call must NOT be deleted by an Undo (or null when it is still exactly as created):
 * its status must be the one it was created with (absent = PENDING) and it may sit only on the service
 * it was created on.
 */
async function whyCallStays(
  ctx: MutationCtx,
  doc: { id: string; status?: string; offeredAt?: number; respondedAt?: number; confirmedAt?: number; serviceId?: string; createdAt?: number; updatedAt?: number },
  created: { status: string; serviceIds: string[] },
): Promise<string | null> {
  const changed = whyCallChanged(doc, created);
  if (changed) return changed;
  const shift = await ctx.db.query("crewShifts").withIndex("by_assignmentId", (q) => q.eq("assignmentId", doc.id)).first();
  if (shift) return "it has shifts";
  const entry = await ctx.db.query("crewTimeEntries").withIndex("by_assignmentId", (q) => q.eq("assignmentId", doc.id)).first();
  return entry ? "it has time logged" : null;
}

// ─── Preferred crew (Logistics crew rows' `preferred` tag) ───────────────────

const PREFERRED_FIELDS = ["preferred"] as const;

async function loadCallInOrg(ctx: MutationCtx, id: string, orgId: string) {
  const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
  if (!doc || doc.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Assignment not found." });
  return doc;
}

/**
 * Mark (or un-mark) ONE crew call as `preferred` crew for the job. A pure flag: no pay, no status, no
 * mail, no recalc. `false` is stored as ABSENT (one representation). Writes the exact-Undo audit row
 * (`recordFieldEdit`) only when the value actually changed; an unchanged call returns `auditId: null`
 * and the caller toasts "already preferred" with no Undo. `crew:update`, like every call edit.
 */
export const setPreferredNative = mutation({
  returns: v.object({ id: v.string(), auditId: v.union(v.string(), v.null()) }),
  args: { id: v.string(), orgId: v.string(), preferred: v.boolean(), now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);
    const doc = await loadCallInOrg(ctx, a.id, a.orgId);
    const m = await ctx.db.query("crewMembers").withIndex("by_cuid", (q) => q.eq("id", doc.crewMemberId)).first();
    if (!m || m.organizationId !== a.orgId) throw new ConvexError("Crew member not found");

    const next = a.preferred ? true : undefined;
    const diff = diffFields({ preferred: doc.preferred }, { preferred: next }, PREFERRED_FIELDS);
    if (!diff) return { id: a.id, auditId: null };
    await ctx.db.patch(doc._id, { preferred: next, updatedAt: a.now });
    const name = `${m.firstName} ${m.lastName}`;
    await recordFieldEdit(ctx, {
      orgId: a.orgId, entityType: "crew_assignment", entityId: a.id, entityName: name, auditId: a.auditId, actor, now: a.now, diff,
      summary: `${a.preferred ? "Marked" : "Unmarked"} ${name} as preferred crew on ${await projectNumber(ctx, a.orgId, doc.projectId)}`,
      links: { projectId: doc.projectId },
    });
    return { id: a.id, auditId: a.auditId };
  },
});

/** The exact Undo of `setPreferredNative`: ids only (author, server window, once, compare-and-set). */
export const undoSetPreferredNative = mutation({
  returns: v.object({ restored: v.array(v.string()) }),
  args: { id: v.string(), orgId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "crew");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);
    const doc = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", a.id)).first();
    return undoFieldEdit(ctx, {
      orgId: a.orgId, entityType: "crew_assignment", entityId: a.id, entityName: doc?.id ?? a.id, auditId: a.auditId, actor, now: a.now,
      load: async () => (doc && doc.organizationId === a.orgId ? doc : null),
      apply: async (d, plan) => {
        const patch = { ...plan.set, ...Object.fromEntries(plan.clear.map((k) => [k, undefined])), updatedAt: a.now };
        await ctx.db.patch(d._id, patch);
      },
    });
  },
});

export const agentOps: AgentOpsAnnotations = {
  // A flag on a crew call: no pay, no mail, no status; exactly reversible.
  setPreferredNative: { danger: "low" },
  undoSetPreferredNative: { danger: "low" },
  createManyNative: { danger: "medium" },
  // Deletes only still-PENDING, untouched calls this assign created; names what it kept.
  undoCreateManyNative: { danger: "high" },
  bulkDeleteNative: { danger: "high" },
  bulkStatusNative: { danger: "medium" },
  // Withdraws calls (crew are told by the caller); reopens the slot; no Undo.
  cancelManyNative: { danger: "high" },
  // ACCEPTED → CONFIRMED only; exactly reversible by unconfirmManyNative.
  confirmManyNative: { danger: "medium" },
  createNative: { danger: "medium" },
  // The exact Undo of confirmManyNative (same user, same stamp, unchanged since).
  unconfirmManyNative: { danger: "medium" },
  // CONFIRMED → the crew member's own last state; no mail; exactly reversible.
  markUnconfirmedManyNative: { danger: "medium" },
  undoMarkUnconfirmedManyNative: { danger: "medium" },
  // Sets a call's status by hand (any status); no mail, no recalc; exactly reversible per call.
  setStatusManyNative: { danger: "medium" },
  // The exact Undo of setStatusManyNative (author, window, once, compare-and-set; keeps and names the rest).
  undoSetStatusManyNative: { danger: "medium" },
  deleteNative: { danger: "high" },
  // Deletes existing SCHEDULED shifts and regenerates from the assignment's
  // start/end dates — a derived-data regen, not a delete/archive of the
  // assignment itself, and idempotent (re-running fixes any bad state).
  generateShiftsNative: { danger: "medium" },
  updateNative: { danger: "medium" },
  updateStatusNative: { danger: "medium" },
};
