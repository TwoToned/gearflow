// @vitest-environment node
import { describe, expect, test } from "vitest";
import { deriveInvoicingState, type InvoiceLike } from "@/lib/project-invoicing-state";
import { invoiceMenuItems } from "../invoice-menu";

const state = (invoices: InvoiceLike[], total = 1000) => deriveInvoicingState(invoices, 25, total, 0);

describe("invoiceMenuItems", () => {
  test("nothing invoiced: a partial (with the client's default) and the remaining balance (with the amount)", () => {
    expect(invoiceMenuItems(state([]), 25)).toEqual([
      { key: "partial", label: "Partial balance…", hint: "defaults to 25%" },
      { key: "remaining", label: "Remaining balance", hint: "$1,000.00" },
    ]);
  });

  test("fully invoiced: no menu at all (absent, not disabled)", () => {
    const full: InvoiceLike = { id: "i", kind: "FULL", status: "ISSUED", total: 1000, amountPaid: 0 };
    expect(invoiceMenuItems(state([full]), 25)).toEqual([]);
  });
});
