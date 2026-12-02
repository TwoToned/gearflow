import { v } from "convex/values";
import { createId } from "@paralleldrive/cuid2";
import { internalMutation } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { kitChildrenOf } from "./lib/kits";
import { itemizedKitTotal } from "./lib/kitMemberPricing";
import { isItemizedKitParent, syncItemizedKitTotal } from "./lib/kitItemized";
import { isLiveVersionRow } from "./lib/projectLocks";
import { effectiveQuoteStatus, listProjectQuotes } from "./lib/quoteState";
import { writeActivityLog } from "./lib/audit";
import { recalcProjectTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import { roundCurrency } from "./lib/lineTotal";

/**
 * One-off, owner-run backfill for the ITEMIZED kit billing bug: kit add used to insert an ITEMIZED kit's parent
 * line with no `lineTotal`, and `recalcProjectTotals` never counts an `isKitChild` row, so every ITEMIZED kit
 * added before the fix adds $0 to its job even though its members are priced. The rule that fixes new and edited
 * kits (`lib/kitItemized.ts`) is applied here to the rows already on disk, for UNQUOTED jobs only.
 *
 * - INTERNAL: not callable by a browser, a service token or an agent, and in neither the API registry nor
 *   `agentOps`. THE OWNER RUNS IT on the deployment after deploy (see FEATUREDOCS/09 "ITEMIZED kit money").
 *   Nothing runs it automatically.
 * - DRY RUN BY DEFAULT: `dryRun` defaults to true and then changes nothing; it returns both lists. Run the dry
 *   run first, read the REVIEW list, then re-run page by page with `dryRun: false`.
 * - ONLY UNQUOTED JOBS ARE FIXED. A job whose client has been shown a number is never silently repriced:
 *     UNQUOTED = no SENT / ACCEPTED / EXPIRED quote (`effectiveQuoteStatus`) AND no ISSUED invoice AND not a
 *                template AND not pricing-locked.
 *     REVIEW   = everything else; returned untouched, with the reasons, for the owner to decide per job.
 *   A pricing-locked LIVE version is never touched (the helper holds that rule itself).
 * - PAGED, one org at a time: pages over the org's line items (`numItems` defaults to 200, clamped to 1..500).
 *   A project's kit lines can straddle pages, so a project can appear in more than one page's lists: sum nothing
 *   across pages, the fix is per kit line and idempotent (a fixed line no longer matches: its `lineTotal` is set).
 * - Applying writes through the ONE helper (`syncItemizedKitTotal`) then `recalcProjectTotals`, plus one audit row
 *   per fixed project; it never edits a member.
 */

type Entry = {
  projectId: string;
  projectNumber: string;
  name: string;
  status: string;
  kitLineIds: string[];
  /** What the job total grows by: the sum of the kit lines' members' priced totals (ex tax / discount). */
  delta: number;
  /** Why a job is REVIEW (empty on UNQUOTED). */
  reasons: string[];
};

type Candidate = { line: Doc<"projectLineItems">; total: number };

/** An ITEMIZED kit parent that never carried its members' total, with at least one priced member. */
async function candidateOf(ctx: MutationCtx, line: Doc<"projectLineItems">): Promise<Candidate | null> {
  if (!isItemizedKitParent(line) || line.lineTotal != null || line.status === "CANCELLED") return null;
  const total = itemizedKitTotal(await kitChildrenOf(ctx, line.organizationId, line.id));
  return total === undefined ? null : { line, total };
}

/** Why this job must not be repriced by the backfill (empty = UNQUOTED). */
async function reviewReasons(ctx: MutationCtx, project: Doc<"projects">, lines: Doc<"projectLineItems">[], now: number): Promise<string[]> {
  const reasons: string[] = [];
  if (project.isTemplate) reasons.push("TEMPLATE");
  const quotes = await listProjectQuotes(ctx, project.organizationId, project.id);
  if (quotes.some((q) => ["SENT", "ACCEPTED", "EXPIRED"].includes(effectiveQuoteStatus(q, now)))) reasons.push("QUOTE_SENT");
  // An EXISTENCE query over the whole index range (never a bounded page): an issued invoice past any page limit must
  // still send the job to REVIEW. Every classification read fails closed.
  const issued = await ctx.db
    .query("invoices")
    .withIndex("by_projectId", (q) => q.eq("projectId", project.id))
    .filter((q) => q.and(q.eq(q.field("organizationId"), project.organizationId), q.eq(q.field("status"), "ISSUED")))
    .first();
  if (issued) reasons.push("INVOICE_ISSUED");
  if (project.pricingLocked === true && lines.some((l) => isLiveVersionRow(project, l.versionId))) reasons.push("PRICING_LOCKED");
  return reasons;
}

async function candidatesByProject(ctx: MutationCtx, page: Doc<"projectLineItems">[]): Promise<Map<string, Candidate[]>> {
  const byProject = new Map<string, Candidate[]>();
  for (const line of page) {
    const c = await candidateOf(ctx, line);
    if (c) byProject.set(line.projectId, [...(byProject.get(line.projectId) ?? []), c]);
  }
  return byProject;
}

async function classify(ctx: MutationCtx, project: Doc<"projects">, candidates: Candidate[], now: number): Promise<Entry> {
  const lines = candidates.map((c) => c.line);
  return {
    projectId: project.id, projectNumber: project.projectNumber ?? "", name: project.name ?? "", status: project.status ?? "",
    kitLineIds: lines.map((l) => l.id), delta: roundCurrency(candidates.reduce((s, c) => s + c.total, 0)),
    reasons: await reviewReasons(ctx, project, lines, now),
  };
}

async function fixProject(ctx: MutationCtx, project: Doc<"projects">, lines: Doc<"projectLineItems">[], now: number): Promise<string[]> {
  const fixed: string[] = [];
  for (const line of lines) if (await syncItemizedKitTotal(ctx, line, now)) fixed.push(line.id);
  if (fixed.length === 0) return fixed;
  await writeActivityLog(ctx, {
    id: createId(),
    organizationId: project.organizationId,
    action: "UPDATE",
    entityType: "project",
    entityId: project.id,
    entityName: project.name || "Project",
    userName: "ITEMIZED kit backfill",
    summary: `Carried the members' total on ${fixed.length} ITEMIZED kit line${fixed.length === 1 ? "" : "s"} (they billed $0)`,
    projectId: project.id,
    createdAt: now,
  });
  const orgDefaultTaxRate = await resolveOrgDefaultTaxRate(ctx, project.organizationId);
  await recalcProjectTotals(ctx, project.id, project.organizationId, orgDefaultTaxRate, now);
  return fixed;
}

const entryValidator = v.object({
  projectId: v.string(),
  projectNumber: v.string(),
  name: v.string(),
  status: v.string(),
  kitLineIds: v.array(v.string()),
  delta: v.number(),
  reasons: v.array(v.string()),
});

export const backfillItemizedKitTotalsPage = internalMutation({
  args: {
    orgId: v.string(),
    cursor: v.union(v.string(), v.null()),
    numItems: v.optional(v.number()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    dryRun: v.boolean(),
    scanned: v.number(),
    fixedKitLines: v.number(),
    unquoted: v.array(entryValidator),
    review: v.array(entryValidator),
    cursor: v.string(),
    isDone: v.boolean(),
  }),
  handler: async (ctx, { orgId, cursor, numItems, dryRun }) => {
    const apply = dryRun === false;
    const now = Date.now();
    // Clamped: a mistyped page size must not read an unbounded page.
    const res = await ctx.db
      .query("projectLineItems")
      .withIndex("by_organizationId", (q) => q.eq("organizationId", orgId))
      .paginate({ cursor, numItems: Math.min(Math.max(Math.floor(numItems ?? 200), 1), 500) });

    const unquoted: Entry[] = [];
    const review: Entry[] = [];
    let fixedKitLines = 0;
    for (const [projectId, candidates] of await candidatesByProject(ctx, res.page)) {
      const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
      if (!project || project.organizationId !== orgId) continue;
      const lines = candidates.map((c) => c.line);
      const entry = await classify(ctx, project, candidates, now);
      if (entry.reasons.length > 0) review.push(entry);
      else unquoted.push(entry);
      if (apply && entry.reasons.length === 0) fixedKitLines += (await fixProject(ctx, project, lines, now)).length;
    }
    return { dryRun: !apply, scanned: res.page.length, fixedKitLines, unquoted, review, cursor: res.continueCursor, isDone: res.isDone };
  },
});
