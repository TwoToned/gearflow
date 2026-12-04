// @vitest-environment node
import { describe, expect, test } from "vitest";
import { invoiceDatesLine, invoiceKindTag, invoiceStatusWord } from "@/lib/invoice-pill";

const DAY = 86_400_000;
const DUE = Date.UTC(2026, 10, 10);
const ISSUED = Date.UTC(2026, 10, 1);
const fmt = (ms: number) => new Date(ms).toISOString().slice(5, 10);
const inv = { status: "ISSUED", kind: "FULL", paymentStatus: "UNPAID", dueDate: DUE, issuedAt: ISSUED };

describe("invoiceStatusWord", () => {
  test("one word, error intent when overdue even if part paid", () => {
    const w = invoiceStatusWord({ ...inv, paymentStatus: "PARTIALLY_PAID", amountPaid: 50 }, DUE + 3 * DAY);
    expect(w).toMatchObject({ label: "Overdue", intent: "error" });
  });
  test("part paid before due, paid when settled, void is an outline", () => {
    expect(invoiceStatusWord({ ...inv, paymentStatus: "PARTIALLY_PAID", amountPaid: 50 }, DUE - DAY).label).toBe("Part paid");
    expect(invoiceStatusWord({ ...inv, paymentStatus: "PAID" }, DUE + 9 * DAY)).toMatchObject({ label: "Paid", intent: "success" });
    expect(invoiceStatusWord({ ...inv, status: "VOID" }, DUE)).toMatchObject({ label: "Void", outline: true });
  });
});

describe("invoiceDatesLine", () => {
  test("issued / due while on time", () => {
    expect(invoiceDatesLine(inv, DUE - DAY, null, fmt)).toBe("issued 11-01 · due 11-10");
  });
  test("issued, due and n days overdue once the due day is over", () => {
    expect(invoiceDatesLine(inv, DUE + DAY, null, fmt)).toBe("issued 11-01 · due 11-10 · 1 day overdue");
    expect(invoiceDatesLine(inv, DUE + 3 * DAY, null, fmt)).toBe("issued 11-01 · due 11-10 · 3 days overdue");
  });
  test("part paid names what is left", () => {
    const part = { ...inv, paymentStatus: "PARTIALLY_PAID", total: 1000, amountPaid: 250 };
    expect(invoiceDatesLine(part, DUE - DAY, null, fmt)).toBe("issued 11-01 · due 11-10 · $750 to go");
  });
  test("paid date when settled", () => {
    expect(invoiceDatesLine({ ...inv, paymentStatus: "PAID" }, DUE + 5 * DAY, DUE - 2 * DAY, fmt)).toBe("paid 11-08");
  });
  test("a draft says where it came from and that it has no number yet", () => {
    expect(invoiceDatesLine({ ...inv, status: "DRAFT", sourceRevision: 3 }, DUE, null, fmt)).toBe("from quote v3 · not numbered until issued");
    expect(invoiceDatesLine({ ...inv, status: "DRAFT" }, DUE, null, fmt)).toBe("not numbered until issued");
  });
});

describe("invoiceKindTag", () => {
  test("words, never the raw enum", () => {
    expect(invoiceKindTag({ kind: "DEPOSIT", depositPercent: 25 })).toBe("Deposit 25%");
    expect(invoiceKindTag({ kind: "DEPOSIT", depositMode: "$", depositAmount: 500 })).toBe("Deposit $500");
    expect(invoiceKindTag({ kind: "DEPOSIT" })).toBe("Deposit");
    expect(invoiceKindTag({ kind: "BALANCE" })).toBe("Balance");
    expect(invoiceKindTag({ kind: "CREDIT" })).toBe("Credit note");
    expect(invoiceKindTag({ kind: "FULL" })).toBe("Full");
  });
});
