import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireOrgReadFor } from "./lib/auth";
import type { AgentOpsAnnotations } from "./lib/agentOps";
import { canSeeJobCost } from "./lib/crewPayVisibility";
import { collectCapped } from "./lib/pagination";
import { effectiveQuoteStatus } from "./lib/quoteState";
import { resolveNow } from "./lib/projectSegments";
import { clientFacts } from "./lib/clientListFacts";
import { query } from "./lib/functions";

/**
 * The client record's account view (UX Phase 13, spec §9m, `Quotes & invoices` tab): the
 * client's invoices and the quotes on its jobs. Finance owns the documents; this is the
 * account view that links into them. Invoice figures are the invoice-read line
 * (`canSeeJobCost`): without it the whole read is `null` (the tab is absent), never zeros.
 * Every row is reached through an index and org-checked per row (`by_clientId` and
 * `by_projectId` are global); bounded with `collectCapped`.
 */
export const agentOps: AgentOpsAnnotations = {
  clientAccount: { summary: "A client's invoices and the quotes on its jobs (null without invoice access).", danger: "low", mcpTier: 3 },
};

const CAP = 200;

/** `snapshot.total` of a quote revision when it is a finite number, else `null`. */
function snapshotTotal(snapshot: unknown): number | null {
  const t = (snapshot as { total?: unknown } | null | undefined)?.total;
  return typeof t === "number" && Number.isFinite(t) ? t : null;
}

/** The quotes on a client's jobs, org-checked per row (`by_projectId` is global), bounded per job. */
async function loadQuotes(ctx: QueryCtx, orgId: string, jobs: Doc<"projects">[], now: number) {
  const quotes = [];
  for (const p of jobs) {
    const rows = await collectCapped(ctx.db.query("quotes").withIndex("by_projectId", (q) => q.eq("projectId", p.id)), 50);
    for (const q of rows.rows.filter((r) => r.organizationId === orgId)) {
      quotes.push({
        id: q.id, projectId: p.id, projectNumber: p.projectNumber, version: q.version, label: q.label ?? null, status: effectiveQuoteStatus(q, now), validUntil: q.validUntil ?? null, sentAt: q.sentAt ?? null, hasPdf: !!q.pdfFileId,
        // The total frozen onto this revision at send (never recomputed); a pre-snapshot or malformed row has none.
        total: snapshotTotal(q.snapshot),
      });
    }
  }
  return quotes;
}

export const clientAccount = query({
  args: { orgId: v.string(), clientId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { orgId, clientId, now: nowArg }) => {
    await requireOrgReadFor(ctx, orgId, "client");
    if (!(await canSeeJobCost(ctx, orgId))) return null;
    const client = await ctx.db.query("clients").withIndex("by_cuid", (q) => q.eq("id", clientId)).first();
    if (!client || client.organizationId !== orgId) return null;
    const now = resolveNow(nowArg);
    const [invoices, projects] = await Promise.all([
      collectCapped(ctx.db.query("invoices").withIndex("by_clientId", (q) => q.eq("clientId", clientId)), CAP),
      collectCapped(ctx.db.query("projects").withIndex("by_clientId", (q) => q.eq("clientId", clientId)), CAP),
    ]);
    const jobs = projects.rows.filter((p) => p.organizationId === orgId && !p.isTemplate);
    const numberOf = new Map(jobs.map((p) => [p.id, p.projectNumber]));
    const quotes = await loadQuotes(ctx, orgId, jobs, now);
    return {
      invoices: invoices.rows
        .filter((i) => i.organizationId === orgId && i.status !== "DRAFT")
        .map((i) => ({
          id: i.id, invoiceNumber: i.invoiceNumber ?? null, projectId: i.projectId, projectNumber: numberOf.get(i.projectId) ?? null, status: i.status,
          paymentStatus: i.paymentStatus ?? null, total: i.total, amountPaid: i.amountPaid ?? 0, dueDate: i.dueDate ?? null,
          // The stored copy exists (never a regenerate): the row's `Open PDF` is offered only then.
          hasPdf: !!i.pdfFileId,
        })),
      quotes: quotes.sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0)),
      // The Jobs tab's per-job figure: the job's stored `total` (the same number the client's Quoted / Lifetime read),
      // behind the job-cost line like everything else here. Absent total = no entry (a dash), never 0.
      // The headline figures, from the ONE derivation the Clients list uses (quoted = jobs still quoting, lifetime = every job but cancelled).
      facts: (({ quoted, lifetime }) => ({ quoted: quoted ?? 0, lifetime: lifetime ?? 0 }))(clientFacts(jobs, invoices.rows.filter((i) => i.organizationId === orgId), now, true)),
      jobTotals: jobs.filter((p) => typeof p.total === "number").map((p) => ({ projectId: p.id, total: p.total as number })),
      truncated: invoices.truncated || projects.truncated,
    };
  },
});
