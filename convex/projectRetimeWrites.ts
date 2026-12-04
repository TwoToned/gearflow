import { v, ConvexError } from "convex/values";
import { readAllOrRefuse, MAX_CREW_CALLS_PER_JOB, MAX_SHIFTS_PER_CALL } from "./lib/boundedRead";
import { mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgPermission, resolveActor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { assertWritesEnabled } from "./lib/writeGuard";
import { assertBulkSizeOk, enforceBrowserWriteLimit } from "./lib/rateLimiter";
import { assertAuditIdFree, writeActivityLog } from "./lib/audit";
import { undoMarkerId } from "./lib/fieldEditUndo";
import { assertWithinUndoWindow } from "./lib/undoWindow";
import { liveRows } from "./lib/versionScope";

/**
 * Move a job's services and crew calls by whole calendar days (Overview › Edit dates,
 * `Move the services and crew calls with the window`).
 *
 * ONE write shifts BOTH the live version's service dates and every crew call (and its
 * per-day shifts) by the same signed number of days, the same offset the date sheet
 * applies to the rental / project window (`shiftWindowWithRental`). Dates are shifted as
 * UTC-day arithmetic, the convention the crew planner reads (`crewPlanner.ts`). Crew mail
 * is NEVER sent by a retime: a call keeps its status (an accepted call stays accepted),
 * and logged time entries, which are what actually happened, are not moved. The
 * planner's own conflict read shows any double booking the move creates.
 *
 * The exact Undo takes ids only. The forward write stores, in its own audit row, the
 * author, the SERVER clock, the offset and every moved row's dates AFTER the move; the
 * Undo refuses (changing nothing) unless it is the author, inside the window, the first
 * Undo, and every row is still exactly where the move left it.
 */

const DAY_MS = 86_400_000;
const MAX_OFFSET_DAYS = 3650;
const ENTITY = "ProjectRetime";

const actorValidator = v.object({ userId: v.string(), userName: v.string() });

type DatePair = [string, number | null, number | null];
type ShiftRow = [string, number];
interface Moved {
  services: DatePair[];
  assignments: DatePair[];
  shifts: ShiftRow[];
}

interface RetimeDetails {
  authorId: string;
  serverSavedAt: number;
  dayOffset: number;
  moved: Moved;
}

const shiftBy = (ms: number | undefined, days: number): number | undefined => (ms == null ? undefined : ms + days * DAY_MS);

async function projectInOrg(ctx: MutationCtx, orgId: string, projectId: string): Promise<Doc<"projects">> {
  const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!p || p.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
  return p;
}

async function assignmentsOf(ctx: MutationCtx, orgId: string, projectId: string): Promise<Doc<"crewAssignments">[]> {
  const rows = await readAllOrRefuse(ctx.db.query("crewAssignments").withIndex("by_projectId", (q) => q.eq("projectId", projectId)), MAX_CREW_CALLS_PER_JOB, "This job's crew calls");
  return rows.filter((r) => r.organizationId === orgId);
}

const hasDates = (a: number | undefined, b: number | undefined): boolean => a != null || b != null;

async function shiftServices(ctx: MutationCtx, services: Doc<"projectServices">[], days: number): Promise<DatePair[]> {
  const moved: DatePair[] = [];
  for (const s of services.filter((x) => hasDates(x.date, x.endDate))) {
    const date = shiftBy(s.date, days);
    const endDate = shiftBy(s.endDate, days);
    await ctx.db.patch(s._id, { date, endDate });
    moved.push([s.id, date ?? null, endDate ?? null]);
  }
  return moved;
}

async function shiftCalls(ctx: MutationCtx, calls: Doc<"crewAssignments">[], days: number, now: number): Promise<{ assignments: DatePair[]; shifts: ShiftRow[] }> {
  const out = { assignments: [] as DatePair[], shifts: [] as ShiftRow[] };
  for (const a of calls) {
    if (hasDates(a.startDate, a.endDate)) {
      const startDate = shiftBy(a.startDate, days);
      const endDate = shiftBy(a.endDate, days);
      await ctx.db.patch(a._id, { startDate, endDate, updatedAt: now });
      out.assignments.push([a.id, startDate ?? null, endDate ?? null]);
    }
    const shifts = await readAllOrRefuse(ctx.db.query("crewShifts").withIndex("by_assignmentId", (q) => q.eq("assignmentId", a.id)), MAX_SHIFTS_PER_CALL, "This crew call's shifts");
    for (const sh of shifts) {
      const date = sh.date + days * DAY_MS;
      await ctx.db.patch(sh._id, { date });
      out.shifts.push([sh.id, date]);
    }
  }
  return out;
}

async function applyShift(ctx: MutationCtx, orgId: string, project: Doc<"projects">, days: number, now: number): Promise<Moved> {
  const services = (await liveRows(ctx, project, "projectServices")).filter((s) => s.organizationId === orgId && s.projectId === project.id);
  const assignments = await assignmentsOf(ctx, orgId, project.id);
  await assertBulkSizeOk(ctx, Math.max(services.length, assignments.length));
  const calls = await shiftCalls(ctx, assignments, days, now);
  return { services: await shiftServices(ctx, services, days), ...calls };
}

/** Shift the live version's services and every crew call by `dayOffset` whole days. */
export const retimeNative = mutation({
  returns: v.object({ services: v.number(), calls: v.number(), shifts: v.number() }),
  args: { orgId: v.string(), projectId: v.string(), dayOffset: v.number(), now: v.number(), actor: actorValidator, auditId: v.string() },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectService");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "update");
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);

    if (!Number.isInteger(a.dayOffset) || a.dayOffset === 0 || Math.abs(a.dayOffset) > MAX_OFFSET_DAYS) {
      throw new ConvexError({ code: "INVALID_OFFSET", message: `Move by a whole number of days, up to ${MAX_OFFSET_DAYS}.` });
    }
    const project = await projectInOrg(ctx, a.orgId, a.projectId);
    await assertAuditIdFree(ctx, a.auditId);
    const moved = await applyShift(ctx, a.orgId, project, a.dayOffset, a.now);
    const counts = { services: moved.services.length, calls: moved.assignments.length, shifts: moved.shifts.length };
    const details: RetimeDetails = { authorId: actor.userId, serverSavedAt: Date.now(), dayOffset: a.dayOffset, moved };
    await writeActivityLog(ctx, {
      id: a.auditId,
      organizationId: a.orgId,
      action: "UPDATE",
      entityType: ENTITY,
      entityId: project.id,
      entityName: project.name,
      projectId: project.id,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Moved ${counts.services} service${counts.services === 1 ? "" : "s"} and ${counts.calls} crew call${counts.calls === 1 ? "" : "s"} by ${a.dayOffset > 0 ? "+" : "−"}${Math.abs(a.dayOffset)} day${Math.abs(a.dayOffset) === 1 ? "" : "s"}`,
      details: { retime: details },
      createdAt: a.now,
    });
    return counts;
  },
});

function parseDetails(details: unknown): RetimeDetails {
  const d = (details as { retime?: Partial<RetimeDetails> } | undefined)?.retime;
  if (!d || typeof d.authorId !== "string" || typeof d.serverSavedAt !== "number" || typeof d.dayOffset !== "number" || !d.moved) {
    throw new ConvexError({ code: "NOT_UNDOABLE", message: "That change can't be undone." });
  }
  return d as RetimeDetails;
}

const sameMs = (a: number | undefined, b: number | null): boolean => (a ?? null) === b;

const changedSince = () => new ConvexError({ code: "CHANGED_SINCE", message: "Can't undo: a service or crew call was edited after the move." });
const undef = (n: number | null): number | undefined => n ?? undefined;

/** The recorded service rows, each org-checked and still exactly where the move left it. */
async function servicesStillThere(ctx: MutationCtx, orgId: string, rows: DatePair[]): Promise<Doc<"projectServices">[]> {
  const docs: Doc<"projectServices">[] = [];
  for (const [id, date, endDate] of rows) {
    const s = await ctx.db.query("projectServices").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!s || s.organizationId !== orgId || !sameMs(s.date, date) || !sameMs(s.endDate, endDate)) throw changedSince();
    docs.push(s);
  }
  return docs;
}

async function callsStillThere(ctx: MutationCtx, orgId: string, rows: DatePair[]): Promise<Doc<"crewAssignments">[]> {
  const docs: Doc<"crewAssignments">[] = [];
  for (const [id, startDate, endDate] of rows) {
    const c = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!c || c.organizationId !== orgId || !sameMs(c.startDate, startDate) || !sameMs(c.endDate, endDate)) throw changedSince();
    docs.push(c);
  }
  return docs;
}

async function shiftsStillThere(ctx: MutationCtx, orgId: string, rows: ShiftRow[]): Promise<Doc<"crewShifts">[]> {
  const docs: Doc<"crewShifts">[] = [];
  for (const [id, date] of rows) {
    const sh = await ctx.db.query("crewShifts").withIndex("by_cuid", (q) => q.eq("id", id)).first();
    if (!sh || sh.date !== date) throw changedSince();
    // A shift has no org column: it is org-checked through the call that owns it.
    const owner = await ctx.db.query("crewAssignments").withIndex("by_cuid", (q) => q.eq("id", sh.assignmentId)).first();
    if (!owner || owner.organizationId !== orgId) throw changedSince();
    docs.push(sh);
  }
  return docs;
}

/** Moves exactly the recorded rows back; throws, having changed nothing, if any is not where the move left it. */
async function revertMove(ctx: MutationCtx, orgId: string, moved: Moved, days: number, now: number): Promise<void> {
  const services = await servicesStillThere(ctx, orgId, moved.services);
  const calls = await callsStillThere(ctx, orgId, moved.assignments);
  const shifts = await shiftsStillThere(ctx, orgId, moved.shifts);
  for (const [i, s] of services.entries()) {
    await ctx.db.patch(s._id, { date: shiftBy(undef(moved.services[i][1]), -days), endDate: shiftBy(undef(moved.services[i][2]), -days) });
  }
  for (const [i, c] of calls.entries()) {
    await ctx.db.patch(c._id, { startDate: shiftBy(undef(moved.assignments[i][1]), -days), endDate: shiftBy(undef(moved.assignments[i][2]), -days), updatedAt: now });
  }
  for (const sh of shifts) await ctx.db.patch(sh._id, { date: sh.date - days * DAY_MS });
}

/** Undo a retime by its audit id: moves exactly the recorded rows back. Once, by its author, inside the window. */
export const undoRetimeNative = mutation({
  returns: v.object({ restored: v.number() }),
  args: { orgId: v.string(), projectId: v.string(), auditId: v.string(), now: v.number(), actor: actorValidator },
  handler: async (ctx, a) => {
    await assertWritesEnabled(ctx, "projectService");
    await enforceBrowserWriteLimit(ctx);
    await requireOrgPermission(ctx, a.orgId, "project", "update");
    await requireOrgPermission(ctx, a.orgId, "crew", "update");
    const actor = await resolveActor(ctx, a.actor);

    const project = await projectInOrg(ctx, a.orgId, a.projectId);
    const row = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", a.auditId)).first();
    // `by_cuid` is global: the row must be this org's retime of this job.
    if (!row || row.organizationId !== a.orgId || row.entityType !== ENTITY || row.entityId !== project.id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "That change was not found, so it can't be undone." });
    }
    const d = parseDetails(row.details);
    const marker = await ctx.db.query("activityLogs").withIndex("by_cuid", (q) => q.eq("id", undoMarkerId(a.auditId))).first();
    if (marker && marker.organizationId === a.orgId) throw new ConvexError({ code: "ALREADY_UNDONE", message: "That change was already undone." });
    if (d.authorId !== actor.userId) throw new ConvexError({ code: "NOT_AUTHOR", message: "Only the person who made a change can undo it." });
    assertWithinUndoWindow(d.serverSavedAt, Date.now(), "change");

    await revertMove(ctx, a.orgId, d.moved, d.dayOffset, a.now);
    await writeActivityLog(ctx, {
      id: undoMarkerId(a.auditId),
      organizationId: a.orgId,
      action: "UPDATE",
      entityType: ENTITY,
      entityId: project.id,
      entityName: project.name,
      projectId: project.id,
      userId: actor.userId,
      userName: actor.userName,
      summary: `Undid: ${row.summary}`,
      details: { undoOf: a.auditId },
      createdAt: a.now,
    });
    return { restored: d.moved.services.length + d.moved.assignments.length };
  },
});

export const agentOps: AgentOpsAnnotations = {
  retimeNative: {
    summary: "Move a job's services and crew calls by a signed number of whole days (the date sheet's `move with the window`). Sends no crew mail; calls keep their status.",
    danger: "high",
    mcpTier: 3,
  },
  undoRetimeNative: { summary: "Undo a retime by its audit id: moves exactly the recorded rows back. Once, by its author, inside the window.", danger: "medium", mcpTier: 3 },
};
