import { ConvexError } from "convex/values";
import type { MutationCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import type { FinanceSnapshotLine } from "./financeSnapshot";
import { findQuoteAtRevision } from "./quoteState";

/**
 * "Raise an invoice from vN" (Finance tab, quote row ⋯): the money an invoice is raised from when the
 * caller names a REVISION instead of the job as it stands now.
 *
 * It is the revision's own FROZEN snapshot (`quotes.snapshot`, written once by `sendNative` from the
 * server's own totals, R-9.3), read here and nowhere else, never a figure the caller supplies. So an
 * invoice raised from v2 while the job has moved on to v3 bills exactly the document the client
 * accepted (lines, subtotal, tax, total), not today's pricing.
 *
 * Only an ACCEPTED revision qualifies: it is the one the client agreed to. A draft has no snapshot, a
 * declined / expired / superseded one is not what they are holding to, and a recalled one was taken back.
 */
export interface RevisionBasis {
  revision: number;
  subtotal: number;
  taxAmount: number;
  total: number;
  lines: FinanceSnapshotLine[];
}

const REFUSE = (message: string) => new ConvexError({ code: "REVISION_NOT_INVOICEABLE", message });

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

const SOURCE_TYPES = new Set(["EQUIPMENT", "SERVICE", "GROUP", "CATEGORY", "CUSTOM"]);

function readNumbers(r: Record<string, unknown>): { quantity: number; unitPrice: number; lineTotal: number } | null {
  const quantity = num(r.quantity);
  const unitPrice = num(r.unitPrice);
  const lineTotal = num(r.lineTotal);
  return quantity == null || unitPrice == null || lineTotal == null ? null : { quantity, unitPrice, lineTotal };
}

function readLine(r: Record<string, unknown> | undefined): FinanceSnapshotLine | null {
  if (!r || typeof r.description !== "string") return null;
  const numbers = readNumbers(r);
  if (!numbers || typeof r.sourceType !== "string" || !SOURCE_TYPES.has(r.sourceType)) return null;
  return {
    ...numbers,
    sourceType: r.sourceType as FinanceSnapshotLine["sourceType"],
    description: r.description,
    ...(typeof r.sourceLineItemId === "string" ? { sourceLineItemId: r.sourceLineItemId } : {}),
  };
}

function readLines(raw: unknown): FinanceSnapshotLine[] | null {
  if (!Array.isArray(raw)) return null;
  const lines = (raw as Record<string, unknown>[]).map(readLine);
  return lines.every((l): l is FinanceSnapshotLine => l !== null) ? lines : null;
}

/** The frozen figures of a snapshot, or null when it carries none (a draft's is null). */
function readFigures(snap: Record<string, unknown> | null | undefined): Omit<RevisionBasis, "revision"> | null {
  const subtotal = num(snap?.subtotal);
  const taxAmount = num(snap?.taxAmount);
  const total = num(snap?.total);
  const lines = readLines(snap?.lines);
  return subtotal == null || taxAmount == null || total == null || !lines ? null : { subtotal, taxAmount, total, lines };
}

export async function loadRevisionBasis(
  ctx: MutationCtx,
  project: Pick<Doc<"projects">, "id">,
  orgId: string,
  revision: number,
): Promise<RevisionBasis> {
  // Org- and project-checked point lookup (`by_projectId_version`): a revision of another job is "not found".
  const quote = await findQuoteAtRevision(ctx, orgId, project.id, revision);
  if (!quote) throw REFUSE(`This job has no revision ${revision}.`);
  if (quote.status !== "ACCEPTED") {
    throw REFUSE(`Revision ${revision} was not accepted, so an invoice can't be raised from it.`);
  }
  const figures = readFigures(quote.snapshot as Record<string, unknown> | null | undefined);
  if (!figures) throw REFUSE(`Revision ${revision} has no frozen figures to invoice from.`);
  return { revision, ...figures };
}
