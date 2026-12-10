import { INVOICING_HEADLINE_LABEL, type InvoicingState } from "@/lib/project-invoicing-state";
import { quoteStatusLabel } from "@/lib/quote-status-label";
import { daysUntilValidUntil } from "@/lib/quote-validity";
import { invoiceOverdueDays } from "../../convex/lib/invoiceOverdue";
import { quoteStatusIntent, type ColorIntent } from "@/lib/status-colors";

/**
 * The words in the Finance tab's four position tiles (UX Phase 10, spec §8b):
 * Quote · Invoiced · Paid · Margin ex GST. Pure: every figure is DERIVED from
 * what the strips already read (the live quote, `deriveInvoicingState`, the
 * project total) — nothing here is stored, and nothing is a second copy of a
 * rule. The Margin tile exists only when the server sent a margin (`null` or
 * `undefined` = absent, never `$0`).
 *
 * Each tile carries a big figure, a status pill, a detail line and — when
 * something is waiting on the operator — the NEXT ACTION as a key the tile
 * host maps to the existing dialog (never a second write path).
 */

export type PositionTileAction = "send-quote" | "accept-quote" | "new-quote" | "invoice" | "record-payment";

export interface PositionTile {
  key: "quote" | "invoiced" | "paid" | "margin";
  label: string;
  /** The big figure. */
  headline: string;
  pill?: { label: string; intent: ColorIntent } | null;
  detail: string | null;
  /** Problems read in error red (an overdue invoice). */
  tone?: "error";
  /** The margin tile's progress bar (0-100) and its threshold colour. */
  bar?: { pct: number; intent: ColorIntent } | null;
  action?: { key: PositionTileAction; label: string } | null;
}

interface LiveQuote {
  version: number;
  status: string;
  validUntil: number | null;
  /** The FROZEN total of a sent quote (its snapshot); absent on a draft. */
  frozenTotal?: number | null;
  acceptedAt?: number | null;
  acceptanceRef?: string | null;
}


function plural(n: number, one: string, many = `${one}s`) {
  return n === 1 ? one : many;
}

type Fmt = { money: (n: number) => string; date: (ms: number) => string };

/** Margin colour thresholds (spec §8b): red under 20%, amber under 40%. */
export function marginIntent(pct: number): ColorIntent {
  return pct < 20 ? "error" : pct < 40 ? "warning" : "success";
}

/** `6 Nov · PO 77812` once accepted (the date, then the client's reference when one was given). */
function acceptedDetail(live: LiveQuote, f: Fmt): string {
  const parts = [live.acceptedAt != null ? f.date(live.acceptedAt) : null, live.acceptanceRef || null].filter(Boolean);
  return parts.length ? parts.join(" · ") : "accepted";
}

/** `valid until 29 Nov · 5 days`, `valid until 8 Dec · expires today` (never `0 days`), or `expired 12 Nov`; nothing without a validity. */
function validityDetail(live: LiveQuote, now: number, f: Fmt): string | null {
  if (live.validUntil == null) return null;
  const left = daysUntilValidUntil(live.validUntil, now);
  if (left == null || left < 0) return `expired ${f.date(live.validUntil)}`;
  return `valid until ${f.date(live.validUntil)} · ${left === 0 ? "expires today" : `${left} ${plural(left, "day")}`}`;
}

function liveQuoteTile(live: LiveQuote, total: number | null, now: number, f: Fmt): PositionTile {
  const base = {
    key: "quote" as const,
    label: `Quote · v${live.version}`,
    pill: { label: quoteStatusLabel(live.status), intent: quoteStatusIntent(live.status) },
  };
  // A draft carries no frozen money: the figure is the job's live total.
  if (live.status === "DRAFT") {
    const action = { key: "send-quote" as const, label: `Send quote v${live.version}` };
    return { ...base, headline: total != null ? f.money(total) : "—", detail: "not sent · live pricing", action };
  }
  const headline = live.frozenTotal != null ? f.money(live.frozenTotal) : "—";
  if (live.status === "ACCEPTED") {
    const action = { key: "new-quote" as const, label: `Create quote v${live.version + 1}` };
    return { ...base, headline, detail: acceptedDetail(live, f), action };
  }
  const held = live.status === "SENT" || live.status === "EXPIRED";
  return {
    ...base,
    headline,
    detail: held ? validityDetail(live, now, f) : null,
    action: held ? { key: "accept-quote" as const, label: "Mark accepted" } : null,
  };
}

function quoteTile(live: LiveQuote | null, total: number | null, now: number, f: Fmt): PositionTile {
  if (live) return liveQuoteTile(live, total, now, f);
  return {
    key: "quote",
    label: "Quote",
    headline: total != null ? f.money(total) : "No quote yet",
    detail: "Sending creates the first version",
    action: { key: "send-quote", label: "Send quote v1" },
  };
}

const INVOICING_INTENT: Record<InvoicingState["headline"], ColorIntent> = {
  NOT_STARTED: "neutral",
  DRAFT: "neutral",
  AWAITING_PAYMENT: "info",
  OVERDUE: "error",
  PARTIALLY_PAID: "info",
  DEPOSIT_PAID: "info",
  PAID_IN_FULL: "success",
};

function invoicedTile(inv: InvoicingState, total: number | null, draftCount: number, f: Fmt): PositionTile {
  const parts: string[] = [];
  if (inv.notYetInvoiced != null && inv.notYetInvoiced > 0.005) parts.push(`${f.money(inv.notYetInvoiced)} not yet raised`);
  if (draftCount > 0) parts.push(`${draftCount} ${plural(draftCount, "draft")}`);
  const canRaise = inv.partialStep.kind !== "NONE" || inv.remainingStep.kind !== "NONE";
  return {
    key: "invoiced",
    label: "Invoiced",
    headline: total != null ? `${f.money(inv.invoicedTotal)} of ${f.money(total)}` : f.money(inv.invoicedTotal),
    pill: { label: INVOICING_HEADLINE_LABEL[inv.headline], intent: INVOICING_INTENT[inv.headline] },
    // "fully invoiced" needs an issued invoice; a $0 job with none simply has nothing to raise.
    detail: parts.length ? parts.join(" · ") : inv.issuedInvoices.length > 0 ? "fully invoiced" : "nothing to raise",
    tone: inv.headline === "OVERDUE" ? "error" : undefined,
    action: canRaise ? { key: "invoice", label: "Invoice" } : null,
  };
}

/** `INV-0041 · 3 days overdue · $x outstanding` for the first overdue invoice. */
function overdueDetail(inv: InvoicingState, now: number, f: Fmt): string {
  const first = inv.overdueInvoices[0];
  const n = inv.overdueInvoices.length;
  const out = `${f.money(inv.outstanding)} outstanding`;
  if (first.dueDate == null) return `${n} ${plural(n, "invoice")} overdue · ${out}`;
  const days = invoiceOverdueDays(first.dueDate, now);
  return `${first.invoiceNumber ?? "next invoice"} · ${days} ${plural(days, "day")} overdue${n > 1 ? ` · +${n - 1} more` : ""} · ${out}`;
}

function paidTile(inv: InvoicingState, now: number, f: Fmt): PositionTile {
  const base = { key: "paid" as const, label: "Paid", headline: `${f.money(inv.paidTotal)} of ${f.money(inv.invoicedTotal)} issued` };
  if (inv.issuedInvoices.length === 0) return { ...base, headline: f.money(0), detail: "nothing issued yet", pill: null };
  const next = inv.firstUnpaidIssued;
  const action = next ? { key: "record-payment" as const, label: "Record payment" } : null;
  if (inv.overdueInvoices.length > 0) {
    return { ...base, pill: { label: "Overdue", intent: "error" }, detail: overdueDetail(inv, now, f), tone: "error", action };
  }
  if (inv.outstanding <= 0.005) return { ...base, pill: { label: "Paid", intent: "success" }, detail: "nothing owing", action: null };
  const due = next?.dueDate != null ? `${next.invoiceNumber ?? "next invoice"} due ${f.date(next.dueDate)} · ` : "";
  return { ...base, pill: { label: "Outstanding", intent: "warning" }, detail: `${due}${f.money(inv.outstanding)} outstanding`, action };
}

export function financePositionTiles(input: {
  liveQuote: LiveQuote | null;
  invoicing: InvoicingState;
  total: number | null;
  margin: number | null | undefined;
  /** Revenue ex GST (total less tax): the base the margin percentage is of. */
  revenueExGst: number | null;
  /** DRAFT invoices (not in `InvoicingState`, which counts only what is owed). */
  draftInvoiceCount?: number;
  now: number;
  money: (n: number) => string;
  /** Short date, e.g. `6 Nov`. */
  date?: (ms: number) => string;
}): PositionTile[] {
  const { liveQuote, invoicing, total, margin, revenueExGst, now } = input;
  const f: Fmt = { money: input.money, date: input.date ?? ((ms) => new Date(ms).toISOString().slice(0, 10)) };
  const tiles = [quoteTile(liveQuote, total, now, f), invoicedTile(invoicing, total, input.draftInvoiceCount ?? 0, f), paidTile(invoicing, now, f)];
  if (margin != null && revenueExGst != null && revenueExGst > 0) {
    const pct = Math.round((margin / revenueExGst) * 100);
    tiles.push({
      key: "margin",
      label: "Margin ex GST",
      headline: `${pct}%`,
      detail: `${f.money(revenueExGst)} revenue · ${f.money(revenueExGst - margin)} costs`,
      bar: { pct: Math.max(0, Math.min(100, pct)), intent: marginIntent(pct) },
    });
  }
  return tiles;
}
