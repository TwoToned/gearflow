import { INVOICING_HEADLINE_LABEL, type InvoicingState } from "@/lib/project-invoicing-state";
import { quoteStatusLabel } from "@/lib/quote-status-label";
import { daysUntilValidUntil } from "@/lib/quote-validity";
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

const DAY_MS = 24 * 60 * 60 * 1000;

function plural(n: number, one: string, many = `${one}s`) {
  return n === 1 ? one : many;
}

type Fmt = { money: (n: number) => string; date: (ms: number) => string };

/** Margin colour thresholds (spec §8b): red under 20%, amber under 40%. */
export function marginIntent(pct: number): ColorIntent {
  return pct < 20 ? "error" : pct < 40 ? "warning" : "success";
}

function quoteTile(live: LiveQuote | null, total: number | null, now: number, f: Fmt): PositionTile {
  if (!live) {
    return {
      key: "quote",
      label: "Quote",
      headline: total != null ? f.money(total) : "No quote yet",
      detail: "Sending creates the first version",
      action: { key: "send-quote", label: "Send quote v1" },
    };
  }
  const base = {
    key: "quote" as const,
    label: `Quote · v${live.version}`,
    pill: { label: quoteStatusLabel(live.status), intent: quoteStatusIntent(live.status) },
  };
  // A draft carries no frozen money: the figure is the job's live total.
  if (live.status === "DRAFT") {
    return {
      ...base,
      headline: total != null ? f.money(total) : "—",
      detail: "not sent · live pricing",
      action: { key: "send-quote", label: `Send quote v${live.version}` },
    };
  }
  const headline = live.frozenTotal != null ? f.money(live.frozenTotal) : "—";
  if (live.status === "ACCEPTED") {
    const parts = [live.acceptedAt != null ? f.date(live.acceptedAt) : null, live.acceptanceRef || null].filter(Boolean);
    return { ...base, headline, detail: parts.length ? parts.join(" · ") : "accepted", action: { key: "new-quote", label: `Create quote v${live.version + 1}` } };
  }
  if (live.status === "SENT" || live.status === "EXPIRED") {
    const left = live.validUntil != null ? daysUntilValidUntil(live.validUntil, now) : null;
    const detail =
      live.validUntil == null
        ? null
        : left != null && left >= 0
          ? `valid until ${f.date(live.validUntil)} · ${left} ${plural(left, "day")}`
          : `expired ${f.date(live.validUntil)}`;
    return { ...base, headline, detail, action: { key: "accept-quote", label: "Mark accepted" } };
  }
  return { ...base, headline, detail: null };
}

function invoicedTile(inv: InvoicingState, total: number | null, draftCount: number, f: Fmt): PositionTile {
  const parts: string[] = [];
  if (inv.notYetInvoiced != null && inv.notYetInvoiced > 0.005) parts.push(`${f.money(inv.notYetInvoiced)} not yet raised`);
  if (draftCount > 0) parts.push(`${draftCount} ${plural(draftCount, "draft")}`);
  const canRaise = inv.partialStep.kind !== "NONE" || inv.remainingStep.kind !== "NONE";
  const headline = inv.headline;
  return {
    key: "invoiced",
    label: "Invoiced",
    headline: total != null ? `${f.money(inv.invoicedTotal)} of ${f.money(total)}` : f.money(inv.invoicedTotal),
    pill: { label: INVOICING_HEADLINE_LABEL[headline], intent: headline === "OVERDUE" ? "error" : headline === "PAID_IN_FULL" ? "success" : headline === "NOT_STARTED" || headline === "DRAFT" ? "neutral" : "info" },
    detail: parts.length ? parts.join(" · ") : "fully invoiced",
    tone: headline === "OVERDUE" ? "error" : undefined,
    action: canRaise ? { key: "invoice", label: "Invoice" } : null,
  };
}

function paidTile(inv: InvoicingState, now: number, f: Fmt): PositionTile {
  const base = { key: "paid" as const, label: "Paid", headline: `${f.money(inv.paidTotal)} of ${f.money(inv.invoicedTotal)} issued` };
  if (inv.issuedInvoices.length === 0) return { ...base, headline: f.money(0), detail: "nothing issued yet", pill: null };
  const next = inv.firstUnpaidIssued;
  const ref = next?.invoiceNumber ?? "next invoice";
  const action = next ? { key: "record-payment" as const, label: "Record payment" } : null;
  if (inv.overdueInvoices.length > 0) {
    const first = inv.overdueInvoices[0];
    const days = first.dueDate != null ? Math.max(1, Math.floor((now - (first.dueDate + DAY_MS)) / DAY_MS) + 1) : null;
    const n = inv.overdueInvoices.length;
    return {
      ...base,
      pill: { label: "Overdue", intent: "error" },
      detail: days != null ? `${first.invoiceNumber ?? ref} · ${days} ${plural(days, "day")} overdue${n > 1 ? ` · +${n - 1} more` : ""} · ${f.money(inv.outstanding)} outstanding` : `${n} ${plural(n, "invoice")} overdue · ${f.money(inv.outstanding)} outstanding`,
      tone: "error",
      action,
    };
  }
  if (inv.outstanding > 0.005) {
    return {
      ...base,
      pill: { label: "Outstanding", intent: "warning" },
      detail: next?.dueDate != null ? `${ref} due ${f.date(next.dueDate)} · ${f.money(inv.outstanding)} outstanding` : `${f.money(inv.outstanding)} outstanding`,
      action,
    };
  }
  return { ...base, pill: { label: "Paid", intent: "success" }, detail: "nothing owing", action: null };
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
