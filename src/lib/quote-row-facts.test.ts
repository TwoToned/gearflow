// @vitest-environment node
import { describe, expect, test } from "vitest";
import { quoteFactsLine } from "@/lib/quote-row-facts";

const fmt = (ms: number) => `d${ms}`;

describe("quoteFactsLine", () => {
  test("a never-sent draft says so", () => {
    expect(quoteFactsLine({ effectiveStatus: "DRAFT" }, undefined, fmt)).toBe("never sent");
  });
  test("sent names the recipient; accepted adds the date and reference", () => {
    expect(quoteFactsLine({ effectiveStatus: "SENT", sentAt: 1 }, "Priya Shah", fmt)).toBe("sent d1 to Priya Shah");
    expect(quoteFactsLine({ effectiveStatus: "ACCEPTED", sentAt: 1, acceptedAt: 2, acceptanceRef: "PO 77812" }, "Priya Shah", fmt)).toBe(
      "sent d1 to Priya Shah · accepted d2 · ref PO 77812",
    );
  });
  test("a recalled draft keeps its sent date, and a sent quote with no known recipient omits `to`", () => {
    expect(quoteFactsLine({ effectiveStatus: "DRAFT", sentAt: 1 }, undefined, fmt)).toBe("sent d1");
  });
  test("a recalled draft says when it was recalled, so `Draft` beside a sent date reads as one story", () => {
    expect(quoteFactsLine({ effectiveStatus: "DRAFT", sentAt: 1, recalledAt: 2 }, "Priya Shah", fmt)).toBe("sent d1 to Priya Shah · recalled d2");
  });
});
