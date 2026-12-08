// @vitest-environment node
import { describe, expect, test } from "vitest";
import { dueDayStart, invoiceOutstanding, invoiceOverdueDays, isInvoiceOverdue } from "./invoiceOverdue";

const DAY = 24 * 60 * 60 * 1000;
const DUE = Date.UTC(2026, 10, 10); // start of the due day
const issued = { status: "ISSUED" as const, kind: "FULL" as const, paymentStatus: "UNPAID" as const, dueDate: DUE };

describe("isInvoiceOverdue", () => {
  test("on time for the whole due day, overdue once it is over", () => {
    expect(isInvoiceOverdue(issued, DUE + DAY - 1)).toBe(false);
    expect(isInvoiceOverdue(issued, DUE + DAY)).toBe(true);
  });

  test("never for a settled invoice, a credit note, a draft or no due date", () => {
    const late = DUE + 5 * DAY;
    expect(isInvoiceOverdue({ ...issued, paymentStatus: "PAID" }, late)).toBe(false);
    expect(isInvoiceOverdue({ ...issued, kind: "CREDIT" }, late)).toBe(false);
    expect(isInvoiceOverdue({ ...issued, status: "DRAFT" }, late)).toBe(false);
    expect(isInvoiceOverdue({ ...issued, dueDate: undefined }, late)).toBe(false);
    expect(isInvoiceOverdue({ ...issued, paymentStatus: "PARTIALLY_PAID" }, late)).toBe(true);
  });
});

describe("the due day reads either stamp (start of day, or its last millisecond)", () => {
  // Sydney (AEDT, +11): 25 Nov starts at 24 Nov 13:00Z and ends at 25 Nov 12:59:59.999Z.
  const start = Date.UTC(2026, 10, 24, 13);
  const end = start + DAY - 1;
  const now = Date.UTC(2026, 11, 8, 4, 13); // 8 Dec 15:13 in Sydney

  test("both stamps of 25 Nov start the same day", () => {
    expect(dueDayStart(start)).toBe(start);
    expect(dueDayStart(end)).toBe(start);
  });

  test("8 Dec is 13 days past a 25 Nov due day, whichever stamp it carries", () => {
    expect(invoiceOverdueDays(start, now)).toBe(13);
    expect(invoiceOverdueDays(end, now)).toBe(13);
  });

  test("an end-of-day stamp is overdue the moment its day ends, not a day later", () => {
    const due = { ...issued, dueDate: end };
    expect(isInvoiceOverdue(due, end)).toBe(false);
    expect(isInvoiceOverdue(due, end + 1)).toBe(true);
    expect(invoiceOverdueDays(end, end + 1)).toBe(1);
  });

  test("0 while the due day is not over", () => {
    expect(invoiceOverdueDays(start, start + DAY - 1)).toBe(0);
    expect(invoiceOverdueDays(start, start - DAY)).toBe(0);
  });
});

describe("invoiceOutstanding", () => {
  test("total less payments and credits, in cents, never negative", () => {
    expect(invoiceOutstanding({ total: 1000 })).toBe(1000);
    expect(invoiceOutstanding({ total: 1000, amountPaid: 333.333, xeroAmountCredited: 0.1 })).toBe(666.57);
    expect(invoiceOutstanding({ total: 1000, amountPaid: 1200 })).toBe(0);
  });
});

import { invoicePillState } from "./invoiceOverdue";

describe("invoicePillState (D56 precedence)", () => {
  const late = DUE + 5 * DAY;
  const early = DUE - DAY;
  test("Overdue outranks Part paid once past due; Part paid before", () => {
    const part = { ...issued, paymentStatus: "PARTIALLY_PAID" as const, amountPaid: 100 };
    expect(invoicePillState(part, late)).toBe("OVERDUE");
    expect(invoicePillState(part, early)).toBe("PART_PAID");
  });
  test("Paid outranks Overdue; Void, Credit and Draft outrank everything", () => {
    expect(invoicePillState({ ...issued, paymentStatus: "PAID" }, late)).toBe("PAID");
    expect(invoicePillState({ ...issued, status: "VOID" as never }, late)).toBe("VOID");
    expect(invoicePillState({ ...issued, kind: "CREDIT" }, late)).toBe("CREDIT");
    expect(invoicePillState({ ...issued, status: "DRAFT" }, late)).toBe("DRAFT");
  });
  test("a fresh issued invoice is Issued", () => {
    expect(invoicePillState(issued, early)).toBe("ISSUED");
  });
});
