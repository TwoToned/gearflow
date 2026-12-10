import type { InvoicingState } from "@/lib/project-invoicing-state";
import { daysUntilValidUntil } from "@/lib/quote-validity";
import { invoiceOverdueDays } from "../../convex/lib/invoiceOverdue";

/**
 * The words of the job Finance tab's money line (the "Ledger" layout, 2026-12-10):
 * ONE headline figure, the four steps `Quoted → Accepted → Invoiced → Paid`, and ONE
 * next step with at most one verb. Pure: every figure is DERIVED from what the tab
 * already reads (the live quote, `deriveInvoicingState`, the project total). Nothing
 * is stored, and nothing is a second copy of a rule: a quote's status is the
 * effective one the quote reads return, the money is `InvoicingState`'s.
 *
 * It replaced the four position tiles, which said the total four times and the same
 * "nothing invoiced yet" fact three ways. Margin is not here: it lives in the
 * breakdown under the money line, behind the job-cost line as before.
 */

/** The verbs the next step can offer; the host maps each to the EXISTING dialog or write. */
export type LedgerAction = "send-quote" | "accept-quote" | "new-quote" | "invoice" | "record-payment";

type LedgerStepState = "done" | "current" | "todo";

export interface LedgerStep {
  key: "quoted" | "accepted" | "invoiced" | "paid";
  label: string;
  /** The figure or word on the step's right (`$337.15`, `waiting`, `11 Dec`). */
  value: string;
  state: LedgerStepState;
  /** How full the step's bar is, 0-100 (a part-invoiced or part-paid job). */
  fill: number;
  /** A problem on this step (an overdue invoice, an expired quote). */
  problem?: boolean;
}

export interface FinanceLedger {
  headline: { label: string; figure: string; context: string | null; problem?: boolean };
  steps: LedgerStep[];
  next: {
    sentence: string;
    action: { key: LedgerAction; label: string } | null;
    /** A second, quieter verb (raise the balance while a payment is still due). */
    secondary: { key: LedgerAction; label: string } | null;
    problem?: boolean;
  };
}

export interface LedgerLiveQuote {
  version: number;
  /** The EFFECTIVE status (`EXPIRED` is derived on read, never stored). */
  status: string;
  validUntil: number | null;
  /** The FROZEN total of a sent quote (its snapshot); absent on a draft. */
  frozenTotal?: number | null;
  sentAt?: number | null;
  acceptedAt?: number | null;
}

type Fmt = { money: (n: number) => string; date: (ms: number) => string };

const CENT = 0.005;

/** What is left to raise on the job (never negative per `deriveInvoicingState`). */
const unraised = (inv: InvoicingState) => inv.notYetInvoiced ?? 0;

function plural(n: number, one: string, many = `${one}s`) {
  return n === 1 ? one : many;
}

const isSentLike = (s: string) => s === "SENT" || s === "EXPIRED" || s === "ACCEPTED";

/** `Quote v2 · sent 10 Dec · valid until 9 Jan`, or what the quote is when it is not out. */
function quoteContext(live: LedgerLiveQuote | null, now: number, f: Fmt): string {
  if (!live) return "No quote sent yet";
  if (live.status === "DRAFT") return `Quote v${live.version} not sent yet`;
  const parts = [`Quote v${live.version}`];
  if (live.sentAt != null) parts.push(`sent ${f.date(live.sentAt)}`);
  if (live.status === "ACCEPTED") parts.push(live.acceptedAt != null ? `accepted ${f.date(live.acceptedAt)}` : "accepted");
  else if (live.validUntil != null) {
    const left = daysUntilValidUntil(live.validUntil, now);
    parts.push(left == null || left < 0 ? `expired ${f.date(live.validUntil)}` : `valid until ${f.date(live.validUntil)}`);
  }
  return parts.join(" · ");
}

/** Before anything is invoiced: the frozen quoted figure, or the job total while no quote is out. */
function quoteHeadline(live: LedgerLiveQuote | null, total: number | null, now: number, f: Fmt): FinanceLedger["headline"] {
  const frozen = live && isSentLike(live.status) ? (live.frozenTotal ?? null) : null;
  const figure = frozen ?? total;
  return {
    label: frozen != null ? "Quoted, incl. GST" : "Job total, incl. GST",
    figure: figure != null ? f.money(figure) : "—",
    context: quoteContext(live, now, f),
  };
}

function headline(live: LedgerLiveQuote | null, inv: InvoicingState, total: number | null, now: number, f: Fmt): FinanceLedger["headline"] {
  if (inv.issuedInvoices.length === 0) return quoteHeadline(live, total, now, f);
  if (inv.outstanding <= CENT && unraised(inv) <= CENT) {
    return { label: "Paid in full", figure: f.money(inv.paidTotal), context: "Nothing owing" };
  }
  const overdue = inv.overdueInvoices.length > 0;
  const raised = `of ${f.money(inv.invoicedTotal)} invoiced`;
  const left = unraised(inv) > CENT ? ` · ${f.money(unraised(inv))} not raised yet` : "";
  return { label: overdue ? "Overdue" : "Outstanding", figure: f.money(inv.outstanding), context: `${raised}${left}`, problem: overdue };
}

function pct(part: number, whole: number | null): number {
  if (whole == null || whole <= 0) return part > CENT ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((part / whole) * 100)));
}

function quotedStep(live: LedgerLiveQuote | null, f: Fmt): LedgerStep {
  const out = live && isSentLike(live.status);
  const value = out && live.frozenTotal != null ? f.money(live.frozenTotal) : "not sent";
  return { key: "quoted", label: "Quoted", value, state: out ? "done" : "todo", fill: out ? 100 : 0 };
}

function acceptedStep(live: LedgerLiveQuote | null, f: Fmt): LedgerStep {
  const base = { key: "accepted" as const, label: "Accepted", fill: 0 };
  if (live?.status === "ACCEPTED") {
    return { ...base, value: live.acceptedAt != null ? f.date(live.acceptedAt) : "yes", state: "done", fill: 100 };
  }
  if (live?.status === "SENT") return { ...base, value: "waiting", state: "todo" };
  if (live?.status === "EXPIRED") return { ...base, value: "expired", state: "todo", problem: true };
  if (live?.status === "DECLINED") return { ...base, value: "declined", state: "todo", problem: true };
  return { ...base, value: "—", state: "todo" };
}

function invoicedStep(inv: InvoicingState, total: number | null, f: Fmt): LedgerStep {
  const all = inv.issuedInvoices.length > 0 && unraised(inv) <= CENT;
  return { key: "invoiced", label: "Invoiced", value: f.money(inv.invoicedTotal), state: all ? "done" : "todo", fill: pct(inv.invoicedTotal, total) };
}

function paidStep(inv: InvoicingState, total: number | null, f: Fmt): LedgerStep {
  const settled = inv.issuedInvoices.length > 0 && inv.outstanding <= CENT && unraised(inv) <= CENT;
  return {
    key: "paid",
    label: "Paid",
    value: f.money(inv.paidTotal),
    state: settled ? "done" : "todo",
    fill: pct(inv.paidTotal, total),
    problem: inv.overdueInvoices.length > 0,
  };
}

/** The current step is where the eye goes: a step with a problem (an overdue payment, an expired quote), else the first not done. */
function markCurrent(steps: LedgerStep[]): LedgerStep[] {
  const problem = steps.findIndex((s) => s.problem && s.state !== "done");
  const at = problem >= 0 ? problem : steps.findIndex((s) => s.state !== "done");
  return steps.map((s, i) => (i === at ? { ...s, state: "current" } : s));
}

const INVOICE = { key: "invoice" as const, label: "Invoice" };
const PAYMENT = { key: "record-payment" as const, label: "Record payment" };

/** What is owed on the oldest unpaid invoice, in words. */
function paymentSentence(inv: InvoicingState, now: number, f: Fmt): { sentence: string; problem?: boolean } {
  const first = inv.overdueInvoices[0];
  if (first) {
    const days = first.dueDate != null ? invoiceOverdueDays(first.dueDate, now) : null;
    const when = days != null ? ` is ${days} ${plural(days, "day")} overdue` : " is overdue";
    return { sentence: `${first.invoiceNumber ?? "An invoice"}${when}: ${f.money(inv.outstanding)} outstanding.`, problem: true };
  }
  const next = inv.firstUnpaidIssued;
  const due = next?.dueDate != null ? `, due ${f.date(next.dueDate)}` : "";
  return { sentence: `${f.money(inv.outstanding)} is outstanding on ${next?.invoiceNumber ?? "the issued invoices"}${due}.` };
}

function quoteNext(live: LedgerLiveQuote | null, nextVersion: number, f: Fmt): FinanceLedger["next"] | null {
  if (!live || live.status === "DRAFT") {
    const v = live?.version ?? nextVersion;
    return { sentence: `Send quote v${v} to the client. Sending freezes its prices.`, action: { key: "send-quote", label: `Send quote v${v}` }, secondary: null };
  }
  if (live.status === "SENT") {
    return {
      sentence: `The client has v${live.version}. When they say yes, mark it accepted and the job confirms.`,
      action: { key: "accept-quote", label: "Mark accepted" },
      secondary: null,
    };
  }
  if (live.status === "EXPIRED") {
    const on = live.validUntil != null ? ` on ${f.date(live.validUntil)}` : "";
    return {
      sentence: `v${live.version} expired${on}. Mark it accepted if the client agreed, or start a new version.`,
      action: { key: "accept-quote", label: "Mark accepted" },
      secondary: { key: "new-quote", label: `Create quote v${nextVersion}` },
      problem: true,
    };
  }
  if (live.status !== "ACCEPTED") {
    return { sentence: `v${live.version} is no longer with the client. Start a new version to quote again.`, action: { key: "new-quote", label: `Create quote v${nextVersion}` }, secondary: null };
  }
  return null;
}

/** Whether `Invoice ▾` has anything to raise (the same steps the menu offers). */
const canRaiseMore = (inv: InvoicingState) =>
  (inv.partialStep.kind !== "NONE" || inv.remainingStep.kind !== "NONE") && unraised(inv) > CENT;

function invoiceNext(inv: InvoicingState, draftCount: number, now: number, f: Fmt): FinanceLedger["next"] {
  if (inv.outstanding > CENT) {
    const pay = paymentSentence(inv, now, f);
    return { sentence: pay.sentence, action: PAYMENT, secondary: canRaiseMore(inv) ? INVOICE : null, problem: pay.problem };
  }
  if (draftCount > 0) {
    return { sentence: `${draftCount} draft ${plural(draftCount, "invoice")} ${draftCount === 1 ? "is" : "are"} waiting to be issued.`, action: null, secondary: null };
  }
  if (canRaiseMore(inv)) {
    const sentence =
      inv.issuedInvoices.length === 0
        ? "The quote is accepted. Raise the deposit or the full invoice."
        : `Everything raised so far is paid. ${f.money(unraised(inv))} is still to invoice.`;
    return { sentence, action: INVOICE, secondary: null };
  }
  if (inv.issuedInvoices.length === 0) return { sentence: "Nothing to invoice on this job.", action: null, secondary: null };
  return { sentence: "Paid in full. Nothing to do.", action: null, secondary: null };
}

export function financeLedger(input: {
  liveQuote: LedgerLiveQuote | null;
  /** The version the next `Create quote vN` would make (the allocator + 1). */
  nextQuoteVersion: number;
  invoicing: InvoicingState;
  total: number | null;
  /** DRAFT invoices (not in `InvoicingState`, which counts only what is owed). */
  draftInvoiceCount?: number;
  now: number;
  money: (n: number) => string;
  /** Short date, e.g. `6 Nov`. */
  date: (ms: number) => string;
}): FinanceLedger {
  const { liveQuote: live, invoicing: inv, total, now } = input;
  const f: Fmt = { money: input.money, date: input.date };
  const steps = markCurrent([quotedStep(live, f), acceptedStep(live, f), invoicedStep(inv, total, f), paidStep(inv, total, f)]);
  // Money already on an invoice outranks the quote's story: an org that invoices without
  // marking the quote accepted still gets the payment step, never "mark it accepted".
  const invoicingStarted = inv.issuedInvoices.length > 0 || (input.draftInvoiceCount ?? 0) > 0;
  const next = (!invoicingStarted && quoteNext(live, input.nextQuoteVersion, f)) || invoiceNext(inv, input.draftInvoiceCount ?? 0, now, f);
  return { headline: headline(live, inv, total, now, f), steps, next };
}
