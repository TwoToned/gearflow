import { INVOICING_HEADLINE_LABEL, type InvoicingState } from "@/lib/project-invoicing-state";

/**
 * The Overview's Invoicing line, in the prototype's words (spec §6b `renderMoney`):
 * `Deposit paid · $5,970 of $23,880`, `$17,910 outstanding · INV-0042 due Thu 20 Nov`,
 * `Nothing invoiced yet · Hilton pays 25% up front`, then one quiet next line
 * (`Draft deposit $5,970 waiting to be issued` / `Balance $17,910 to raise`).
 *
 * PURE and read-only over `deriveInvoicingState` (R-3.1, CLAUDE.md "AWAITING_PAYMENT is
 * ONE status"): nothing is stored, `Deposit paid` is `state.headline === "DEPOSIT_PAID"`.
 * An invoice past its due day reads `INV-0042 overdue (due 20 Nov)`, from the state's own
 * `overdueInvoices`, so this line agrees with Home's `invoices overdue`.
 * The formatters are injected so this stays free of the locale stack.
 */
export interface InvoicingWordsInput {
  state: InvoicingState;
  clientName: string | undefined;
  depositPercent: number;
  /** The job total (what the invoices are against); `null` when unknown. */
  total: number | null;
  money: (n: number) => string;
  date: (ms: number) => string;
}

export interface InvoicingWords {
  line: string;
  detail: string | null;
  next: string | null;
}

function outstandingDetail(state: InvoicingState, date: (ms: number) => string): string | null {
  const unpaid = state.issuedInvoices.filter((i) => i.total - (i.amountPaid ?? 0) > 0.005);
  const overdue = new Set(state.overdueInvoices.map((i) => i.id));
  const due = (i: (typeof unpaid)[number]) => {
    if (!i.dueDate) return "";
    return overdue.has(i.id) ? ` overdue (due ${date(i.dueDate)})` : ` due ${date(i.dueDate)}`;
  };
  const parts = unpaid.map((i) => `${i.invoiceNumber ?? "Invoice"}${due(i)}`);
  return parts.length > 0 ? parts.join(", ") : null;
}

function nextLine(state: InvoicingState, money: (n: number) => string): string | null {
  const drafts = state.liveInvoices.filter((i) => i.status === "DRAFT");
  if (drafts.length > 0) return `Draft ${drafts.map((d) => `${d.kind.toLowerCase()} ${money(d.total)}`).join(", ")} waiting to be issued`;
  const toRaise = state.notYetInvoiced;
  if (toRaise != null && toRaise > 0.005) return `Balance ${money(toRaise)} to raise`;
  // "Fully invoiced" needs an issued invoice: a $0 job with none has nothing left to raise, but it was never invoiced
  // (it once printed "Nothing invoiced yet" over "Fully invoiced").
  if (state.outstanding > 0.005 || toRaise == null || state.issuedInvoices.length === 0) return null;
  return "Fully invoiced";
}

export function invoicingMoneyWords(input: InvoicingWordsInput): InvoicingWords {
  const { state, clientName, depositPercent, total, money, date } = input;
  const next = nextLine(state, money);
  if (state.outstanding > 0.005) {
    return { line: `${money(state.outstanding)} outstanding`, detail: outstandingDetail(state, date), next };
  }
  if (state.issuedInvoices.length > 0) {
    return { line: INVOICING_HEADLINE_LABEL[state.headline], detail: `${money(state.paidTotal)} of ${money(total ?? state.invoicedTotal)}`, next };
  }
  return { line: "Nothing invoiced yet", detail: `${clientName ?? "This client"} pays ${depositPercent}% up front`, next };
}
