import { describe, expect, it } from "vitest";
import { testTagLabelSpec } from "./test-tag-label";
import { renderZpl } from "./zpl";

describe("testTagLabelSpec", () => {
  const spec = testTagLabelSpec({ testTagId: "TT-0042", result: "FAIL", testDate: Date.UTC(2026, 11, 1, 2), nextDueDate: Date.UTC(2027, 5, 1, 2), testerName: "Sam" });

  it("is the 89 × 36 mm tag with the id, result, dates and tester", () => {
    expect(spec).toMatchObject({ widthMm: 89, heightMm: 36 });
    const texts = spec.elements.flatMap((e) => (e.kind === "text" ? [e.text] : []));
    expect(texts).toContain("FAIL");
    expect(texts).toContain("By: Sam");
    expect(texts.some((t) => t.startsWith("Tested: ") && t.includes("2026"))).toBe(true);
    expect(texts.some((t) => t.startsWith("Next due: ") && t.includes("2027"))).toBe(true);
    expect(spec.elements.find((e) => e.kind === "qr")).toMatchObject({ value: "TT-0042" });
  });

  it("fits inside the label at 300 dpi", () => {
    for (const e of spec.elements) {
      expect(e.xMm).toBeLessThan(89);
      expect(e.yMm).toBeLessThan(36);
    }
    expect(renderZpl(spec, 300)).toContain("^PW1051^LL425");
  });
});
