import { describe, expect, it } from "vitest";

import { deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { invoicingMoneyWords } from "@/lib/project-invoicing-words";

const money = (n: number) => `$${n}`;
const date = (ms: number) => `d${ms}`;
const inv = (over: Partial<InvoiceLike>): InvoiceLike => ({ id: "i", kind: "DEPOSIT", status: "ISSUED", total: 100, amountPaid: 0, ...over });
const words = (invoices: InvoiceLike[], total: number | null = 400) =>
  invoicingMoneyWords({ state: deriveInvoicingState(invoices, 25, total), clientName: "Hilton", depositPercent: 25, total, money, date });

describe("invoicingMoneyWords", () => {
  it("nothing invoiced: the client's up-front share, and the balance to raise", () => {
    expect(words([])).toEqual({ line: "Nothing invoiced yet", detail: "Hilton pays 25% up front", next: "Balance $400 to raise" });
  });

  it("a draft waits to be issued (and still reads as nothing invoiced)", () => {
    const w = words([inv({ status: "DRAFT", total: 100 })]);
    expect(w.line).toBe("Nothing invoiced yet");
    expect(w.next).toBe("Draft deposit $100 waiting to be issued");
  });

  it("issued and unpaid: the outstanding figure with each invoice and its due day", () => {
    const w = words([inv({ invoiceNumber: "INV-0042", total: 300, dueDate: 5 })]);
    expect(w).toMatchObject({ line: "$300 outstanding", detail: "INV-0042 due d5", next: "Balance $100 to raise" });
  });

  it("an invoice past its due day says overdue, so the line agrees with Home", () => {
    const day = 86_400_000;
    const dueDate = 10 * day;
    const state = deriveInvoicingState([inv({ id: "a", invoiceNumber: "INV-0042", total: 300, dueDate })], 25, 400, dueDate + 3 * day);
    const w = invoicingMoneyWords({ state, clientName: "Hilton", depositPercent: 25, total: 400, money, date });
    expect(w.detail).toBe(`INV-0042 overdue (due d${dueDate})`);
  });

  it("a paid deposit with a balance left reads Deposit paid · paid of the job total", () => {
    const w = words([inv({ total: 100, amountPaid: 100, paymentStatus: "PAID" })]);
    expect(w).toMatchObject({ line: "Deposit paid", detail: "$100 of $400", next: "Balance $300 to raise" });
  });

  it("fully invoiced and paid says so", () => {
    const w = words([inv({ kind: "FULL", total: 400, amountPaid: 400, paymentStatus: "PAID" })]);
    expect(w).toMatchObject({ line: "Paid in full", detail: "$400 of $400", next: "Fully invoiced" });
  });

  it("a $0 job with no invoice is not fully invoiced: nothing invoiced yet, and no next line", () => {
    expect(words([], 0)).toEqual({ line: "Nothing invoiced yet", detail: "Hilton pays 25% up front", next: null });
  });

  it("an unknown job total prints no next line and falls back to the invoiced total", () => {
    const w = words([inv({ kind: "FULL", total: 400, amountPaid: 400 })], null);
    expect(w.detail).toBe("$400 of $400");
    expect(w.next).toBeNull();
  });
});
