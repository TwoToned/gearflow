import { describe, expect, it } from "vitest";
import { confirmFacts, operationTitle } from "@/lib/mira/confirm-card";

describe("operationTitle", () => {
  it("humanises snake, camel and dotted operation names", () => {
    expect(operationTitle("add_line_items")).toBe("Add line items");
    expect(operationTitle("projects.updateStatus")).toBe("Update status");
  });
});

describe("confirmFacts", () => {
  it("prints primitives and array counts, ids last, skipping blanks and objects", () => {
    const facts = confirmFacts({ projectId: "p1", status: "CONFIRMED", lines: [1, 2], note: "", nested: { a: 1 }, qty: 3 });
    expect(facts.map((f) => f.label)).toEqual(["Status", "Lines", "Qty", "Project id"]);
    expect(facts.find((f) => f.label === "Lines")?.value).toBe("2 items");
  });
  it("caps the list and truncates a long value", () => {
    const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, "v"]));
    expect(confirmFacts(many)).toHaveLength(6);
    expect(confirmFacts({ text: "x".repeat(200) })[0].value.length).toBeLessThanOrEqual(80);
  });
});
