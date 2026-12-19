import { v, ConvexError } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import { deriveGearGrid, deriveModelRow } from "./lib/gearGrid";
import { callerMayRead, requireOrgReadFor } from "./lib/auth";
import { isConfirmedOrLater } from "./lib/availabilityCore";
import type { Doc } from "./_generated/dataModel";
import { liveRows } from "./lib/versionScope";
import { canSeeJobCost } from "./lib/crewPayVisibility";
import { loadSchedule, SCHEDULE_LIMITS } from "./lib/scheduleFetch";
import { loadSubHireRequests } from "./lib/scheduleSubHireRequests";
import type { JobFacts } from "./lib/scheduleBoard";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { query } from "./lib/functions";

/**
 * The Schedule's Jobs read (UX Phase 18, spec §9o.7, FEATUREDOCS/11): the jobs
 * whose RENTAL window overlaps `[startMs, endMs]`, each with the derived
 * `clash` / `would clash` word from the Overbookings board's own claim math
 * (`convex/lib/scheduleBoard.ts`), and its gear summary. ONE-SHOT-sized and
 * bounded: every document comes from one `ReadBudget` (`scheduleFetch.ts`), a
 * cut is reported as `truncated`, and a job whose check could not run says
 * `unknown`, never "no clash". The range is bounded (two months at most) and
 * comes from the URL's week or month, so the args are a stable subscription key.
 */
const MAX_RANGE_DAYS = 62;

/** What a job reads as when no facts exist for it: not checked (never "no clash"). */
const UNCHECKED: JobFacts = { state: "unknown", rows: [], modelCount: null, modelIds: [], lineCount: null, unitCount: null };

function jobRow(p: Doc<"projects">, f: JobFacts, clientNames: Map<string, string>) {
  return {
    id: p.id,
    projectNumber: p.projectNumber,
    name: p.name,
    status: p.status ?? "ENQUIRY",
    // Held = holds its gear (confirmed or later); pencilled holds nothing (availabilityCore).
    holds: isConfirmedOrLater(p.status),
    clientId: p.clientId ?? null,
    clientName: clientNames.get(p.clientId ?? "") ?? null,
    projectManagerId: p.projectManagerId ?? null,
    rentalStart: p.rentalStartDate!,
    rentalEnd: p.rentalEndDate!,
    // The stored job window sides (null = same as rental, R-3.1): a date move carries a SET window by the same offset.
    windowStart: p.projectStartDate ?? null,
    windowEnd: p.projectEndDate ?? null,
    clash: f.state,
    clashes: f.rows,
    modelCount: f.modelCount,
    modelIds: f.modelIds,
    lineCount: f.lineCount,
    unitCount: f.unitCount,
  };
}

const DAY_MS = 86_400_000;

/** The shared guard: org read, the caller's own role, and a bounded range. */
async function authorise(ctx: QueryCtx, orgId: string, startMs: number, endMs: number): Promise<void> {
  await requireOrgReadFor(ctx, orgId, "project");
  if (!(await callerMayRead(ctx, orgId, "project"))) {
    throw new ConvexError({ code: "FORBIDDEN", message: "You do not have access to jobs." });
  }
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs || endMs - startMs > MAX_RANGE_DAYS * DAY_MS) {
    throw new ConvexError({ code: "INVALID_RANGE", message: `The schedule range must be 1 to ${MAX_RANGE_DAYS} days.` });
  }
}

/**
 * The Gear view (D81, spec §9o.4): the free count per model per day over the
 * range, for every model a job holds or pencils in it. Same read, same budget
 * and same claim math as `jobs` (`convex/lib/gearGrid.ts`); a cell the read could
 * not cover in full is `unknown`, never a number.
 */
export const grid = query({
  args: { orgId: v.string(), startMs: v.number(), endMs: v.number() },
  handler: async (ctx, { orgId, startMs, endMs }) => {
    await authorise(ctx, orgId, startMs, endMs);
    const read = await loadSchedule(ctx, orgId, { start: startMs, end: endMs });
    const dayStarts: number[] = [];
    for (let d = Math.floor(startMs / DAY_MS) * DAY_MS; d <= endMs; d += DAY_MS) dayStarts.push(d);
    return { truncated: read.truncated, claimsComplete: read.claimsComplete, dayStarts, rows: deriveGearGrid(read.inputs, dayStarts) };
  },
});

/**
 * The model-day sheet's `Sub-hire requested` rows: sub-hire items asked of a supplier (order still
 * DRAFT or CONFIRMED) whose hire window overlaps the range. Its own guard: it reads `subHire`, so
 * a role that cannot read sub-hires gets none (never an error: the sheet just has no such section).
 * No money leaves it (`convex/lib/scheduleSubHireRequests.ts`).
 */
export const subHireRequests = query({
  args: { orgId: v.string(), startMs: v.number(), endMs: v.number() },
  handler: async (ctx, { orgId, startMs, endMs }) => {
    await requireOrgReadFor(ctx, orgId, "subHire");
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs || endMs - startMs > MAX_RANGE_DAYS * DAY_MS) {
      throw new ConvexError({ code: "INVALID_RANGE", message: `The schedule range must be 1 to ${MAX_RANGE_DAYS} days.` });
    }
    if (!(await callerMayRead(ctx, orgId, "subHire"))) return { truncated: false, rows: [] };
    return loadSubHireRequests(ctx, orgId, { startMs, endMs });
  },
});

/** The vehicle on the job's Delivery / Pickup service (first one that names one), or null. */
async function truckOf(ctx: QueryCtx, p: Doc<"projects">): Promise<string | null> {
  const services = p.liveVersionId ? await liveRows(ctx, p, "projectServices") : [];
  return services.find((s) => (s.type === "DELIVERY" || s.type === "PICKUP") && s.vehicleDescription)?.vehicleDescription ?? null;
}

/** The contact the job names, else the client's primary one (org-checked), or null. */
async function contactOf(ctx: QueryCtx, orgId: string, p: Doc<"projects">): Promise<string | null> {
  const clientId = p.clientId;
  if (!clientId) return null;
  const rows = await ctx.db.query("clientContacts").withIndex("by_clientId", (q) => q.eq("clientId", clientId)).take(50);
  const mine = rows.filter((c) => c.organizationId === orgId);
  const picked = (p.clientContactId ? mine.find((c) => c.id === p.clientContactId) : undefined) ?? mine.find((c) => c.isPrimary);
  return picked?.name ?? null;
}

/**
 * The facts the Schedule's JOB SHEET adds to the board row (spec §9o.5 `jobSheet()`): the truck
 * (the vehicle on a DELIVERY / PICKUP service, if one is booked), the client contact the job names (else the
 * client's primary contact) and the job's value. A point read for ONE opened job, not a per-row
 * field on the bounded `jobs` sweep (that would fan out services and contacts across every job in
 * the window). Value is the quoted total: ABSENT (never zero) for a caller who fails the job-cost
 * line (`canSeeJobCost`); an unquoted job has no value either.
 */
export const jobSheetFacts = query({
  args: { orgId: v.string(), projectId: v.string() },
  handler: async (ctx, { orgId, projectId }) => {
    await requireOrgReadFor(ctx, orgId, "project");
    if (!(await callerMayRead(ctx, orgId, "project"))) {
      throw new ConvexError({ code: "FORBIDDEN", message: "You do not have access to jobs." });
    }
    const p = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
    if (!p || p.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });

    const truck = await truckOf(ctx, p);
    const contact = await contactOf(ctx, orgId, p);
    const value = (await canSeeJobCost(ctx, orgId)) && p.total != null ? { total: p.total } : null;
    return { truck, contact, ...(value ? { value } : {}) };
  },
});

const STRIP_MAX_DAYS = 31;

/**
 * One model's free count per day (the Model page's `Free units · next 14 days` strip) and who holds it
 * today (`n held for #job`). It is NOT a second availability formula: it is the Gear grid's own row
 * (`deriveModelRow`, the same `loadSchedule` read, budget and `stockBackedQty` claim math), asked for a
 * model whether or not a job claims it. A cell the read could not cover in full is `unknown`, never a
 * number. No money field. The model is org-checked (`by_cuid` is global).
 */
export const modelFree = query({
  args: { orgId: v.string(), modelId: v.string(), startMs: v.number(), days: v.number() },
  handler: async (ctx, { orgId, modelId, startMs, days }) => {
    const span = Math.floor(days);
    if (!Number.isFinite(span) || span < 1 || span > STRIP_MAX_DAYS) {
      throw new ConvexError({ code: "INVALID_RANGE", message: `The strip must cover 1 to ${STRIP_MAX_DAYS} days.` });
    }
    const first = Math.floor(startMs / DAY_MS) * DAY_MS;
    const endMs = first + span * DAY_MS - 1;
    await authorise(ctx, orgId, first, endMs);
    const model = await ctx.db.query("models").withIndex("by_cuid", (q) => q.eq("id", modelId)).unique();
    if (!model || model.organizationId !== orgId) throw new ConvexError({ code: "NOT_FOUND", message: "Model not found." });

    const read = await loadSchedule(ctx, orgId, { start: first, end: endMs });
    const input = { ...read.inputs, unknownModelIds: new Set(read.inputs.unknownModelIds) };
    if (!input.models.some((m) => m.id === modelId)) {
      // No job in the window references this model, so the schedule read did not load it: read its units here (capped, else unknown).
      const cap = SCHEDULE_LIMITS.perModelUnits;
      const assets = await ctx.db.query("assets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(cap + 1);
      const bulks = await ctx.db.query("bulkAssets").withIndex("by_modelId", (q) => q.eq("modelId", modelId)).take(cap + 1);
      input.models = [...input.models, model];
      if (assets.length > cap || bulks.length > cap) input.unknownModelIds.add(modelId);
      else {
        input.assets = [...input.assets, ...assets.filter((a) => a.organizationId === orgId)];
        input.bulkAssets = [...input.bulkAssets, ...bulks.filter((b) => b.organizationId === orgId)];
      }
    }
    const dayStarts = Array.from({ length: span }, (_, i) => first + i * DAY_MS);
    const row = deriveModelRow(input, modelId, dayStarts);
    // Held for a job today = a held claim whose job has not gone out yet (an out job's units are `Out`, not held).
    const today = dayStarts[0];
    const heldFor = row.claims
      .filter((c) => c.layer === "hard" && c.status !== "CHECKED_OUT" && c.startMs <= today + DAY_MS - 1 && c.endMs >= today)
      .map((c) => ({ projectId: c.projectId, projectNumber: c.projectNumber, name: c.name, qty: c.qty }));
    return {
      truncated: read.truncated,
      dayStarts,
      owned: row.owned,
      inService: row.inService,
      unknown: row.unknown,
      cells: row.cells.map((c) => (c.unknown ? { unknown: true as const } : { unknown: false as const, free: c.free, held: c.held })),
      heldFor,
    };
  },
});

export const jobs = query({
  args: { orgId: v.string(), startMs: v.number(), endMs: v.number() },
  handler: async (ctx, { orgId, startMs, endMs }) => {
    await authorise(ctx, orgId, startMs, endMs);
    const { visible, facts, models, clientNames, truncated } = await loadSchedule(ctx, orgId, { start: startMs, end: endMs });
    return {
      truncated,
      models: models.map((m) => ({ id: m.id, name: m.name, categoryId: m.categoryId ?? null })),
      jobs: visible.map((p) => jobRow(p, facts.get(p.id) ?? UNCHECKED, clientNames)),
    };
  },
});

export const agentOps: AgentOpsAnnotations = {
  grid: {
    summary: "The free gear count per model per day over a date range (held and pencilled demand, from the overbooking engine claims).",
    danger: "low",
    mcpTier: 3,
  },
  subHireRequests: {
    summary: "Sub-hire items asked of a supplier (order still draft or confirmed) over a date range: model, supplier, quantity, hire window. No money.",
    danger: "low",
    mcpTier: 3,
  },
  jobSheetFacts: {
    summary: "One job's truck (transport vehicle), client contact and quoted value (value only with the job-cost line).",
    danger: "low",
    mcpTier: 3,
  },
  modelFree: {
    summary: "One model's free unit count per day over the next days, plus which jobs hold it today (the same claim math as the Gear grid).",
    danger: "low",
    mcpTier: 3,
  },
  jobs: {
    summary: "The jobs whose rental window overlaps a date range, each with a clash / would-clash flag derived from the overbooking engine.",
    danger: "low",
    mcpTier: 3,
  },
};
