import { v, ConvexError } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { requireService } from "./lib/auth";
import { effectiveQuoteStatus, quoteLabel, requireQuoteInOrg } from "./lib/quoteState";
import { loadTotalsBundle, computeTotals } from "./lib/recalc";
import { resolveOrgDefaultTaxRate } from "./lib/orgSettings";
import type { AgentOpsAnnotations } from "./lib/agentOps";

/**
 * Immutable finance ARTIFACTS (#987, Phase B) — the storage-id side of
 * "render once, keep the bytes".
 *
 * Before this, `/api/documents/[projectId]?type=quote` re-rendered from LIVE
 * project state on every click: two downloads a week apart produced two
 * different documents under the same name, and the document the client was
 * actually holding existed nowhere in the system. `quotes.pdfFileId` was
 * declared with zero readers and zero writers. Invoices had the same hole — the
 * ROW was immutable once ISSUED, but the artifact was not, so the guarantee
 * stopped at the database boundary.
 *
 * The freeze is now structural rather than disciplinary (the `withValidatedBody`
 * reasoning in CLAUDE.md): the PDF is rendered once by the server action
 * (`src/server/finance-documents.ts` — pdfme runs in Node, not Convex), the
 * bytes are stored in Convex `_storage` via `src/lib/storage.ts`, and the
 * storage id is attached HERE, **once**. There is deliberately no mutation that
 * can replace an artifact:
 *
 * - `attachQuoteArtifact` / `attachInvoiceArtifact` refuse to overwrite a
 *   non-null `pdfFileId`, reporting `attached: false` and handing back the id
 *   that is already there so the caller can bin its orphan upload. That is what
 *   makes the retry path (for a send whose render failed) safe to expose: it
 *   physically cannot rewrite history, so a retry racing a first attempt loses
 *   harmlessly instead of swapping the client's document.
 * - Nothing deletes one. A SUPERSEDED revision (a different row) KEEPS its
 *   artifact untouched — the client may be holding that copy, so destroying
 *   ours makes the record worse, not better. Recalling the SAME revision is the
 *   one case that unlinks `pdfFileId` (`quotesWrites.recallNative` moves it to
 *   `recalledPdfFileIds` rather than dropping it) — on purpose, so a resend is
 *   forced through a fresh render instead of this guard silently keeping the
 *   pre-recall bytes attached (#1027).
 *
 * SERVICE-gated (the Next.js server is the only caller, exactly like
 * `convex/files.ts`): rendering needs Node, and authorisation — `invoice:read`
 * to download, `invoice:publish`/`invoice:issue` to generate — happens in the
 * server action / route handler before we get here. Per CLAUDE.md rule 1, there
 * is NO agent escape hatch; an API key reaches these only through a server
 * action that has already resolved its RBAC.
 *
 * ⚠️ R-8.4.3: `quotes.by_cuid` / `invoices.by_cuid` are GLOBAL indexes and the
 * service token authorises nothing about the ROW. Every function here takes the
 * caller's `orgId` (resolved from the session upstream) and re-checks it against
 * the document, throwing the same `NOT_FOUND` for "missing" and "another org's"
 * so a cross-tenant probe can't distinguish them. The two artifact routes are
 * the highest-risk new surface in this program — see `financeArtifacts.test.ts`.
 */

/** Load an invoice by cuid, org-checked (`by_cuid` is global). */
async function requireInvoiceInOrg(
  ctx: QueryCtx | MutationCtx,
  invoiceId: string,
  orgId: string,
): Promise<Doc<"invoices">> {
  const invoice = await ctx.db.query("invoices").withIndex("by_cuid", (q) => q.eq("id", invoiceId)).first();
  if (!invoice || invoice.organizationId !== orgId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Invoice not found." });
  }
  return invoice;
}

/** The project a finance row hangs off, org-checked. Only its number/name are
 *  used (artifact file naming), never its live money. */
async function requireProjectInOrg(
  ctx: QueryCtx | MutationCtx,
  projectId: string,
  orgId: string,
): Promise<Doc<"projects">> {
  const project = await ctx.db.query("projects").withIndex("by_cuid", (q) => q.eq("id", projectId)).first();
  if (!project || project.organizationId !== orgId) {
    throw new ConvexError({ code: "NOT_FOUND", message: "Project not found." });
  }
  return project;
}

/**
 * Everything the render path and the download route need about a quote
 * revision, in one org-checked round trip.
 *
 * `quoteDate`/`validUntil` are the STAMPED values from the row — the whole point
 * of Phase B on the validity side. `build-document-data.ts` used to compute
 * `quoteValidUntil` from `now` at render time, so simply re-opening an old quote
 * silently extended how long it was valid.
 */
/** #1233 (Phase 6) — a pre-#1233 row has no `versionId` stamped; it targeted
 *  the live version by definition of the OLDER system, so this falls back to
 *  the project's CURRENT live version for rendering. A stale fallback (if
 *  the live pointer has since moved) is the SAME "unknown, assume live"
 *  posture `quoteTargetsLiveVersion` documents. Split out of the handler
 *  purely to keep its own complexity manageable (R-3.6) — same reasoning
 *  `resolveModelAndKitNames`/`resolveRollupCategoryNames` document in
 *  `financeSnapshot.ts`. */
function resolveQuoteArtifactVersionId(quote: Pick<Doc<"quotes">, "versionId">, project: Pick<Doc<"projects">, "liveVersionId">): string | null {
  return quote.versionId ?? project.liveVersionId ?? null;
}

/**
 * The quote's OWN frozen money snapshot (built once, at send, by
 * `buildQuoteSnapshot`), NOT the live project's current totals: this is what
 * makes it safe to render a NON-live version's document (whose discount/tax
 * may differ from whatever's live right now) and what makes even a
 * LIVE-version render immune to any drift between send and this render
 * (#987's "stored bytes" guarantee, extended to the MONEY the bytes are
 * computed from, not just the bytes themselves). Split out for the same
 * R-3.6 reason as `resolveQuoteArtifactVersionId` above.
 */
function resolveQuoteArtifactMoney(quoteSnapshot: unknown): {
  subtotal: number;
  discountPercent: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
} {
  const s = (quoteSnapshot ?? {}) as Record<string, unknown>;
  const num = (key: string): number => Number(s[key]) || 0;
  return {
    subtotal: num("subtotal"),
    discountPercent: num("discountPercent"),
    discountAmount: num("discountAmount"),
    taxAmount: num("taxAmount"),
    total: num("total"),
  };
}

export const quoteArtifactContext = query({
  args: { quoteId: v.string(), orgId: v.string(), now: v.optional(v.number()) },
  handler: async (ctx, { quoteId, orgId, now }) => {
    await requireService(ctx);
    const quote = await requireQuoteInOrg(ctx, quoteId, orgId);
    const project = await requireProjectInOrg(ctx, quote.projectId, orgId);
    const versionId = resolveQuoteArtifactVersionId(quote, project);
    const money = resolveQuoteArtifactMoney(quote.snapshot);
    return {
      quoteId: quote.id,
      projectId: quote.projectId,
      projectNumber: project.projectNumber,
      version: quote.version,
      versionId,
      effectiveStatus: effectiveQuoteStatus(quote, now ?? 0),
      label: quoteLabel(project.projectNumber, quote.version),
      // #1080/#1097 — the INTERNAL custom name (distinct from `label` above,
      // which is the derived "<projectNumber> vN" display string) and whether
      // it should be printed on the document header. `generateQuoteArtifact`
      // reads these to build the header's version suffix.
      customLabel: quote.label ?? null,
      labelOnDocument: quote.labelOnDocument ?? false,
      combineServices: quote.combineServices ?? false,
      pdfFileId: quote.pdfFileId ?? null,
      // `sentAt || publishedAt` — a pre-#986 row the backfill hasn't reached
      // still counts as sent (convex/lib/quoteState.ts normalises the same way).
      sentAt: quote.sentAt ?? quote.publishedAt ?? null,
      // A recalled revision is a draft again: it takes no stored document until it is re-sent.
      recalled: quote.recalledAt != null,
      quoteDate: quote.quoteDate ?? null,
      validUntil: quote.validUntil ?? null,
      ...money,
    };
  },
});

/** A version's money, computed fresh from its own rows (no snapshot exists for a draft). */
async function computeVersionMoney(ctx: QueryCtx, projectId: string, orgId: string, versionId: string) {
  const bundle = await loadTotalsBundle(ctx, projectId, orgId, await resolveOrgDefaultTaxRate(ctx, orgId), versionId);
  if (!bundle) return resolveQuoteArtifactMoney(null);
  const totals = computeTotals(bundle);
  return {
    subtotal: totals.subtotal,
    discountPercent: Number(bundle.project.discountPercent) || 0,
    discountAmount: totals.discountAmount,
    taxAmount: totals.taxAmount,
    total: totals.total,
  };
}

/**
 * DRAFT PREVIEW context for a specific (possibly non-live) project version —
 * the same money shape `quoteArtifactContext` returns, but computed FRESH from
 * that version's own rows (`loadTotalsBundle`/`computeTotals`, the path
 * `quotesWrites.buildQuoteSnapshot` freezes at send, R-3.1) because a draft has
 * no snapshot yet. Lets `/api/documents/[projectId]?preview=1&versionId=` show
 * v2's figures rather than the live version's under a "preview" label.
 */
export const versionPreviewContext = query({
  args: { projectId: v.string(), versionId: v.string(), orgId: v.string() },
  handler: async (ctx, { projectId, versionId, orgId }) => {
    await requireService(ctx);
    const project = await requireProjectInOrg(ctx, projectId, orgId);
    const version = await ctx.db.query("projectVersions").withIndex("by_cuid", (q) => q.eq("id", versionId)).first();
    if (version?.organizationId !== orgId || version.projectId !== project.id) {
      throw new ConvexError("projectVersions not found: " + versionId);
    }
    return { versionId, ...(await computeVersionMoney(ctx, project.id, orgId, versionId)) };
  },
});

/** The invoice equivalent. `issuedAt` is the document date an issued invoice
 *  freezes at — the same "don't recompute from now" rule as a quote's dates.
 *
 *  Also carries the invoice's own money snapshot (`subtotal`/`taxAmount`/
 *  `total`) and its `invoiceLines` — the PDF pipeline used to have no
 *  awareness of a specific invoice row at all (every "invoice" render just
 *  used the LIVE project total/breakdown), so a DEPOSIT/BALANCE/CREDIT
 *  invoice's PDF always showed the full project amount instead of its own.
 *  `build-document-data.ts` reads these to render the actual invoice being
 *  requested instead of guessing from live project state. */
export const invoiceArtifactContext = query({
  args: { invoiceId: v.string(), orgId: v.string() },
  handler: async (ctx, { invoiceId, orgId }) => {
    await requireService(ctx);
    const invoice = await requireInvoiceInOrg(ctx, invoiceId, orgId);
    const project = await requireProjectInOrg(ctx, invoice.projectId, orgId);
    // Bounded by invoiceId (R-9.8) — an invoice's own line count is small and
    // fixed (one summary line for DEPOSIT/BALANCE/CREDIT, the equipment/
    // service breakdown for FULL), same bound deleteVoidNative already uses.
    const lines = await ctx.db
      .query("invoiceLines")
      .withIndex("by_invoiceId", (q) => q.eq("invoiceId", invoiceId))
      .take(500);
    lines.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    return {
      invoiceId: invoice.id,
      projectId: invoice.projectId,
      projectNumber: project.projectNumber,
      invoiceNumber: invoice.invoiceNumber ?? null,
      kind: invoice.kind,
      status: invoice.status,
      pdfFileId: invoice.pdfFileId ?? null,
      issuedAt: invoice.issuedAt ?? null,
      invoiceDate: invoice.invoiceDate ?? null,
      dueDate: invoice.dueDate ?? null,
      subtotal: invoice.subtotal,
      taxAmount: invoice.taxAmount,
      total: invoice.total,
      notes: invoice.notes ?? null,
      lines: lines.map((l) => ({
        id: l.id,
        description: l.description,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineTotal: l.lineTotal,
      })),
    };
  },
});

const attachResult = v.object({
  attached: v.boolean(),
  pdfFileId: v.string(),
});

/**
 * Attach the rendered artifact to a SENT revision — the write that makes the
 * document immutable.
 *
 * Refuses (without throwing) when one is already attached: the caller gets
 * `attached: false` plus the existing id, deletes the bytes it just uploaded,
 * and serves the original. "Never overwrite" is enforced here rather than by the
 * caller remembering to check first, so the retry path can be exposed to the UI
 * without a second render path opening up for a quote that already has one.
 */
export const attachQuoteArtifact = mutation({
  returns: attachResult,
  args: { quoteId: v.string(), orgId: v.string(), storageId: v.string(), now: v.number() },
  handler: async (ctx, { quoteId, orgId, storageId, now }) => {
    await requireService(ctx);
    const quote = await requireQuoteInOrg(ctx, quoteId, orgId);

    if (quote.pdfFileId) return { attached: false, pdfFileId: quote.pdfFileId };

    // A never-sent draft has no frozen document to stand behind — its figures
    // are still the project's live totals. The watermarked DRAFT PREVIEW
    // (`/api/documents/[projectId]?type=quote&preview=1`) is the only document a
    // draft ever produces, and it is deliberately never stored.
    if (quote.sentAt == null && quote.publishedAt == null) {
      throw new ConvexError({
        code: "QUOTE_NOT_SENT",
        message: "Only a sent quote revision has a stored document.",
      });
    }
    // A recall unlinked this revision's document on purpose (#1027) so the re-send is rendered fresh. Attaching one
    // now would freeze a draft's figures, and the re-send's own render would then lose to it ("already attached").
    if (quote.recalledAt != null) {
      throw new ConvexError({
        code: "QUOTE_RECALLED",
        message: "This revision was recalled. It gets its document again when it is re-sent.",
      });
    }

    await ctx.db.patch(quote._id, { pdfFileId: storageId, updatedAt: now });
    return { attached: true, pdfFileId: storageId };
  },
});

/** Invoice counterpart — same never-overwrite guarantee, gated on ISSUED
 *  rather than sent (a DRAFT invoice's amounts are still mutable). A VOID
 *  invoice keeps the artifact it was issued with. */
export const attachInvoiceArtifact = mutation({
  returns: attachResult,
  args: { invoiceId: v.string(), orgId: v.string(), storageId: v.string(), now: v.number() },
  handler: async (ctx, { invoiceId, orgId, storageId, now }) => {
    await requireService(ctx);
    const invoice = await requireInvoiceInOrg(ctx, invoiceId, orgId);

    if (invoice.pdfFileId) return { attached: false, pdfFileId: invoice.pdfFileId };

    if (invoice.issuedAt == null) {
      throw new ConvexError({
        code: "INVOICE_NOT_ISSUED",
        message: "Only an issued invoice has a stored document.",
      });
    }

    await ctx.db.patch(invoice._id, { pdfFileId: storageId, updatedAt: now });
    return { attached: true, pdfFileId: storageId };
  },
});

export const agentOps: AgentOpsAnnotations = {
  quoteArtifactContext: {
    agentAccess: "denied",
    reason:
      "Module docstring is explicit: SERVICE-gated with NO agent escape hatch for any function here, mirroring convex/files.ts. Exposes pdfFileId (a _storage pointer into the render-once/stored-bytes subsystem); the non-sensitive fields (status/dates) are already agent-reachable via quotes.ts, so widening only adds a new pointer surface into the deliberately-closed finance-document pipeline for no net capability gain.",
  },
  versionPreviewContext: {
    agentAccess: "denied",
    reason: "SERVICE-gated like every function in this module (no agent escape hatch); feeds only the session-gated draft-preview render.",
  },
  invoiceArtifactContext: {
    agentAccess: "denied",
    reason:
      "Same as quoteArtifactContext: SERVICE-gated by design (module docstring), exposes pdfFileId into the deliberately-closed finance-document subsystem; non-sensitive fields are already agent-reachable via invoices.ts.",
  },
};
