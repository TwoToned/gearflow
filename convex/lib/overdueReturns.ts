import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

/**
 * Overdue returns: ONE definition (UX Phase 11, D85/D86, R-3.1; one gear rule, 2026-12-08).
 *
 * A job is an overdue return when ALL of the following hold:
 * - it is not a template;
 * - its end date, `rentalEndDate ?? projectEndDate`, has passed;
 * - at least one line on its LIVE version is still CHECKED_OUT.
 *
 * Its STATUS does not matter. Gear on a job marked Completed, Invoiced, Returned
 * or Cancelled is still physically out, and the warehouse floor's Returning mode
 * already lists it, so every surface counts it too. (It used to exclude those
 * statuses, so Home said `all back` while the floor showed jobs 180 days
 * overdue.) A job whose status says it is finished is counted separately as
 * `closedJobCount`, so Home can name them.
 *
 * Four surfaces read it:
 * - Home's Overdue returns tile (`dashboardStats.bundle`): jobs, with the line count as its sub-line;
 * - the phone More sheet's Returns count (`navCounts`);
 * - the Jobs list's `overdue=1` filter (`projects.listPage`);
 * - the Jobs "Needs you" set (`needsYouProjectIds`).
 * So the number a tile shows is the list it opens.
 *
 * Gear is checked, not status: a part-deployed PREPPING job with gear out past
 * its end is overdue. An `Out` job whose gear is all back is not.
 *
 * Bounded:
 * - the org-wide read (`overdueReturnsForOrg`) discovers jobs from at most
 *   `OVERDUE_OUT_LINE_CAP` CHECKED_OUT lines, then loads at most
 *   `OVERDUE_JOB_CAP` of those jobs (the same discovery the floor's Returning
 *   mode uses);
 * - at most `OVERDUE_PROBE_CAP` past-end candidates are probed for out lines,
 *   most recently ended first;
 * - each probe reads at most `OVERDUE_LINE_CAP` lines.
 * Any cap being hit sets `truncated`, so a caller can print `n+`, never a
 * wrong exact number.
 */

/** Statuses that say a job is finished. Gear out on one is still overdue; Home names these jobs. */
export const CLOSED_JOB_STATUSES: ReadonlySet<string> = new Set(["RETURNED", "COMPLETED", "INVOICED", "CANCELLED"]);

/** Bound on CHECKED_OUT lines read org-wide to discover jobs with gear out. */
export const OVERDUE_OUT_LINE_CAP = 2000;
/** Bound on jobs loaded from those lines. */
export const OVERDUE_JOB_CAP = 1000;
/** Bound on past-end candidates probed for CHECKED_OUT lines. */
export const OVERDUE_PROBE_CAP = 500;
/** Bound on CHECKED_OUT lines counted per job. */
export const OVERDUE_LINE_CAP = 1000;

type Project = Doc<"projects">;

export interface OverdueReturns {
  /** Overdue-return job ids. */
  projectIds: Set<string>;
  /** CHECKED_OUT live lines across those jobs (the tile's sub-line). Only counted with `countLines`; else the job count. */
  lineCount: number;
  /** How many of those jobs have a finished status (`CLOSED_JOB_STATUSES`). */
  closedJobCount: number;
  /** A cap was hit: the counts are a lower bound. */
  truncated: boolean;
}

/** The end date the gear is due back by. */
export function returnDueAt(p: Pick<Project, "rentalEndDate" | "projectEndDate">): number | undefined {
  return p.rentalEndDate ?? p.projectEndDate ?? undefined;
}

/** Pure: could `p` be an overdue return at `now` (everything but the line check)? Status is not asked. */
export function isOverdueCandidate(
  p: Pick<Project, "isTemplate" | "rentalEndDate" | "projectEndDate" | "liveVersionId">,
  now: number,
): boolean {
  if (p.isTemplate === true) return false;
  const due = returnDueAt(p);
  // A job with no live version has no version-scoped lines to be out (pre-#1228 backfill).
  return due != null && due < now && !!p.liveVersionId;
}

/** Up to `take` CHECKED_OUT lines on the job's LIVE version (none without one). The row must be org-checked. */
export async function liveLinesStillOut(ctx: QueryCtx, p: Pick<Project, "liveVersionId">, take: number) {
  if (!p.liveVersionId) return [];
  const versionId = p.liveVersionId;
  return ctx.db
    .query("projectLineItems")
    .withIndex("by_versionId_status", (q) => q.eq("versionId", versionId).eq("status", "CHECKED_OUT"))
    .take(take);
}

/**
 * The heads-up before a job is closed (Completed / Invoiced) while gear is still
 * out: how many lines on its live version are CHECKED_OUT. Closing a job never
 * returns its gear, so those lines stay overdue; the status gate says so first.
 */
export async function gearStillOutCount(ctx: QueryCtx, p: Pick<Project, "liveVersionId">): Promise<{ lines: number; truncated: boolean }> {
  const lines = await liveLinesStillOut(ctx, p, OVERDUE_LINE_CAP + 1);
  return { lines: Math.min(lines.length, OVERDUE_LINE_CAP), truncated: lines.length > OVERDUE_LINE_CAP };
}

/**
 * From an org's already-loaded, org-checked project rows (the Jobs list loads them
 * anyway): probe the candidates' live versions for CHECKED_OUT lines.
 */
export async function overdueReturnsFromRows(
  ctx: QueryCtx,
  rows: readonly Project[],
  now: number,
  opts: { countLines?: boolean } = {},
): Promise<OverdueReturns> {
  const candidates = rows
    .filter((p) => isOverdueCandidate(p, now))
    .sort((a, b) => (returnDueAt(b) ?? 0) - (returnDueAt(a) ?? 0) || (a.id < b.id ? -1 : 1));
  const probed = candidates.slice(0, OVERDUE_PROBE_CAP);
  let truncated = candidates.length > OVERDUE_PROBE_CAP;

  // Presence only needs ONE out line per job; only the Home tile's sub-line counts
  // them. Reading up to 1,001 lines for each of 500 jobs could hit the Convex read
  // limit on a large org, so every other caller takes one.
  const take = opts.countLines ? OVERDUE_LINE_CAP + 1 : 1;
  const outLines = await Promise.all(probed.map((p) => liveLinesStillOut(ctx, p, take)));

  const projectIds = new Set<string>();
  let lineCount = 0;
  let closedJobCount = 0;
  probed.forEach((p, i) => {
    const lines = outLines[i];
    if (lines.length === 0) return;
    if (lines.length > OVERDUE_LINE_CAP) truncated = true;
    projectIds.add(p.id);
    if (CLOSED_JOB_STATUSES.has(p.status ?? "")) closedJobCount += 1;
    lineCount += Math.min(lines.length, OVERDUE_LINE_CAP);
  });
  return { projectIds, lineCount, closedJobCount, truncated };
}

/**
 * The org's overdue returns. Jobs are DISCOVERED from the org's CHECKED_OUT lines
 * (`by_organizationId_status`, capped), whatever the job's status, exactly as the
 * floor's Returning mode finds them; each is loaded by `by_cuid` (global, so
 * org-checked) and then judged by `overdueReturnsFromRows`. Never the org's whole
 * project history.
 */
export async function overdueReturnsForOrg(
  ctx: QueryCtx,
  orgId: string,
  now: number,
  opts: { countLines?: boolean } = {},
): Promise<OverdueReturns> {
  const outLines = await ctx.db
    .query("projectLineItems")
    .withIndex("by_organizationId_status", (q) => q.eq("organizationId", orgId).eq("status", "CHECKED_OUT"))
    .take(OVERDUE_OUT_LINE_CAP + 1);
  const ids = [...new Set(outLines.slice(0, OVERDUE_OUT_LINE_CAP).map((l) => l.projectId))];
  const discoveryTruncated = outLines.length > OVERDUE_OUT_LINE_CAP || ids.length > OVERDUE_JOB_CAP;
  const loaded = await Promise.all(
    ids.slice(0, OVERDUE_JOB_CAP).map((id) => ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", id)).first()),
  );
  // by_cuid is GLOBAL: keep only this org's jobs (R-8.4.3).
  const rows = loaded.filter((p): p is Project => p != null && p.organizationId === orgId);
  const result = await overdueReturnsFromRows(ctx, rows, now, opts);
  return { ...result, truncated: result.truncated || discoveryTruncated };
}
