import { describe, expect, it } from "vitest";

import { nextOrderStep, onQuoteWords, orderMargin, orderSubLine, orderTrail, paymentTag } from "./sub-hire-order-facts";

describe("sub-hire order facts", () => {
  it("margin is whole percent on the charge, blank without both figures", () => {
    expect(orderMargin(500, 300)).toBe(40);
    expect(orderMargin(0, 10)).toBeNull();
    expect(orderMargin(100, null)).toBeNull();
  });

  it("payment tag words: nothing for unpaid", () => {
    expect(paymentTag("PAID")).toBe("paid");
    expect(paymentTag("PARTIALLY_PAID")).toBe("part paid");
    expect(paymentTag("UNPAID")).toBeNull();
  });

  it("the sub-line prints only the parts that exist", () => {
    expect(orderSubLine({ itemCount: 1 })).toBe("1 item");
    expect(orderSubLine({ hireStart: "2026-06-12T00:00:00Z", hireEnd: "2026-06-14T00:00:00Z", itemCount: 3, supplierReference: "X", fileCount: 2 }))
      .toBe("12 June 2026 → 14 June 2026 · 3 items · ref X · 2 files");
  });

  it("lines on the quote is singular/plural", () => {
    expect(onQuoteWords(1)).toBe("1 line on the quote");
    expect(onQuoteWords(0)).toBe("0 lines on the quote");
  });

  it("the trail marks done, current and todo; cancelled has none", () => {
    expect(orderTrail("ON_HIRE")!.map((s) => s.state)).toEqual(["done", "done", "current", "todo"]);
    expect(orderTrail("CANCELLED")).toBeNull();
  });

  it("the next step is the shared transition table's", () => {
    expect(nextOrderStep("DRAFT")).toEqual({ status: "CONFIRMED", label: "Confirm" });
    expect(nextOrderStep("RETURNED")).toBeNull();
  });
});
