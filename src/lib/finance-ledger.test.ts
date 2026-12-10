// @vitest-environment node
import { describe, expect, test } from "vitest";
import { financeLedger, type LedgerLiveQuote } from "@/lib/finance-ledger";
import { deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 10);
const money = (n: number) => `$${n.toFixed(2)}`;
const date = (ms: number) => new Date(ms).toISOString().slice(5, 10);
const inv = (over: Partial<InvoiceLike>): InvoiceLike => ({ id: "i", kind: "FULL", status: "ISSUED", total: 337.15, amountPaid: 0, ...over });
const SENT: LedgerLiveQuote = { version: 2, status: "SENT", validUntil: NOW + 30 * DAY, frozenTotal: 337.15, sentAt: NOW };
const ACCEPTED: LedgerLiveQuote = { ...SENT, status: "ACCEPTED", acceptedAt: NOW + DAY };

const ledger = (liveQuote: LedgerLiveQuote | null, invoices: InvoiceLike[] = [], over: { drafts?: number; total?: number } = {}) =>
  financeLedger({
    liveQuote,
    nextQuoteVersion: 3,
    invoicing: deriveInvoicingState(invoices, 50, over.total ?? 337.15, NOW),
    total: over.total ?? 337.15,
    draftInvoiceCount: over.drafts ?? 0,
    now: NOW,
    money,
    date,
  });
const current = (l: ReturnType<typeof ledger>) => l.steps.find((s) => s.state === "current")?.key;

describe("financeLedger", () => {
  test("a sent quote: the quoted figure once, Accepted is current, the next step is Mark accepted", () => {
    const l = ledger(SENT);
    expect(l.headline).toEqual({ label: "Quoted, incl. GST", figure: "$337.15", context: "Quote v2 · sent 12-10 · valid until 01-09" });
    expect(current(l)).toBe("accepted");
    expect(l.steps.map((s) => s.value)).toEqual(["$337.15", "waiting", "$0.00", "$0.00"]);
    expect(l.next).toEqual({
      sentence: "The client has v2. When they say yes, mark it accepted and the job confirms.",
      action: { key: "accept-quote", label: "Mark accepted" },
      secondary: null,
    });
  });

  test("no quote, or a draft: the job total, and Send", () => {
    expect(ledger(null).headline).toMatchObject({ label: "Job total, incl. GST", context: "No quote sent yet" });
    expect(ledger(null).next.action).toEqual({ key: "send-quote", label: "Send quote v3" });
    const draft = ledger({ version: 2, status: "DRAFT", validUntil: null });
    expect(draft.next.action).toEqual({ key: "send-quote", label: "Send quote v2" });
    expect(draft.headline.context).toBe("Quote v2 not sent yet");
    expect(current(draft)).toBe("quoted");
  });

  test("an expired quote is a problem with two ways out", () => {
    const l = ledger({ ...SENT, status: "EXPIRED", validUntil: NOW - DAY });
    expect(l.steps[1]).toMatchObject({ value: "expired", problem: true, state: "current" });
    expect(l.next).toMatchObject({ problem: true, action: { key: "accept-quote" }, secondary: { key: "new-quote", label: "Create quote v3" } });
    expect(l.headline.context).toBe("Quote v2 · sent 12-10 · expired 12-09");
  });

  test("a declined quote offers the next version", () => {
    expect(ledger({ ...SENT, status: "DECLINED" }).next.action).toEqual({ key: "new-quote", label: "Create quote v3" });
  });

  test("accepted with nothing raised: Invoice", () => {
    const l = ledger(ACCEPTED);
    expect(current(l)).toBe("invoiced");
    expect(l.steps[1].value).toBe("12-11");
    expect(l.next).toMatchObject({ sentence: "The quote is accepted. Raise the deposit or the full invoice.", action: { key: "invoice" } });
  });

  test("an outstanding invoice: the outstanding figure, the invoice and its due date, Record payment", () => {
    const l = ledger(ACCEPTED, [inv({ invoiceNumber: "INV-0419", dueDate: NOW + 3 * DAY })]);
    expect(l.headline).toEqual({ label: "Outstanding", figure: "$337.15", context: "of $337.15 invoiced", problem: false });
    expect(current(l)).toBe("paid");
    expect(l.next).toMatchObject({ sentence: "$337.15 is outstanding on INV-0419, due 12-13.", action: { key: "record-payment" }, secondary: null });
  });

  test("deposit paid, balance part paid: fills by share, and what is owed is the headline", () => {
    const l = ledger(ACCEPTED, [
      inv({ kind: "DEPOSIT", total: 168.58, amountPaid: 168.58, paymentStatus: "PAID" }),
      inv({ id: "b", kind: "BALANCE", total: 168.57, amountPaid: 50, paymentStatus: "PARTIALLY_PAID", invoiceNumber: "INV-0419", dueDate: NOW + 17 * DAY }),
    ]);
    expect(l.headline.figure).toBe("$118.57");
    expect(l.steps.find((s) => s.key === "invoiced")).toMatchObject({ state: "done", fill: 100 });
    expect(l.steps.find((s) => s.key === "paid")).toMatchObject({ state: "current", fill: 65, value: "$218.58" });
  });

  test("overdue outranks outstanding, reads as a problem, and the unraised remainder rides as the second verb", () => {
    const l = ledger(ACCEPTED, [inv({ kind: "DEPOSIT", total: 168.58, invoiceNumber: "INV-0412", dueDate: NOW - 3 * DAY })]);
    expect(l.headline).toMatchObject({ label: "Overdue", problem: true, context: "of $168.58 invoiced · $168.57 not raised yet" });
    expect(l.next).toMatchObject({
      sentence: "INV-0412 is 3 days overdue: $168.58 outstanding.",
      problem: true,
      action: { key: "record-payment" },
      secondary: { key: "invoice" },
    });
    expect(l.steps.find((s) => s.key === "paid")).toMatchObject({ problem: true, state: "current" }); // the eye goes to the problem
  });

  test("everything raised is paid but some is not raised: Invoice the rest", () => {
    const l = ledger(ACCEPTED, [inv({ kind: "DEPOSIT", total: 168.58, amountPaid: 168.58, paymentStatus: "PAID" })]);
    expect(l.next).toMatchObject({ sentence: "Everything raised so far is paid. $168.57 is still to invoice.", action: { key: "invoice" } });
  });

  test("a draft invoice waiting: says so, no verb (the row issues it)", () => {
    const l = ledger(ACCEPTED, [], { drafts: 1 });
    expect(l.next).toEqual({ sentence: "1 draft invoice is waiting to be issued.", action: null, secondary: null });
  });

  test("paid in full: nothing to do, every step done", () => {
    const l = ledger(ACCEPTED, [inv({ amountPaid: 337.15, paymentStatus: "PAID" })]);
    expect(l.headline).toEqual({ label: "Paid in full", figure: "$337.15", context: "Nothing owing" });
    expect(l.steps.every((s) => s.state === "done")).toBe(true);
    expect(l.next).toEqual({ sentence: "Paid in full. Nothing to do.", action: null, secondary: null });
  });

  test("money on an invoice outranks the quote's story: an org that never marks accepted is asked for payment", () => {
    const l = ledger(SENT, [inv({ invoiceNumber: "INV-1" })]);
    expect(l.next.action?.key).toBe("record-payment");
  });
});
