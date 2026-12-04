import { describe, it, expect } from "vitest";

import { canSubHireShortfall, indexSelectableLines, selectedBulk } from "./equipment-bulk";
import type { CategoryData, GroupData, LineItemData } from "./equipment-row-types";

const line = (id: string, over: Record<string, unknown> = {}) =>
  ({ id, description: id, quantity: 1, modelId: "m", type: "EQUIPMENT", ...over }) as unknown as LineItemData;

const cat = {
  id: "c1",
  name: "A",
  groups: [{ id: "g1", title: "G", lineItems: [line("m1")] } as unknown as GroupData],
  lineItems: [line("a"), line("kid", { isKitChild: true }), line("c", { subHireId: "s1" })],
} as unknown as CategoryData;
const input = { categories: [cat], uncategorizedItems: [line("u")], orphanProjectGroups: [], orphanSubHireGroups: [] };

describe("equipment bulk selection", () => {
  it("indexes top-level lines and group members, never a kit child", () => {
    const idx = indexSelectableLines(input);
    expect([...idx.keys()].sort()).toEqual(["a", "c", "m1", "u"]);
    expect(idx.get("m1")!.inGroup).toBe(true);
    expect(idx.get("a")!.inGroup).toBe(false);
  });

  it("builds rows with the units short only for lines a member may sub-hire, and counts group members", () => {
    const idx = indexSelectableLines(input);
    const over = { a: { overBy: 2 }, m1: { overBy: 1 }, c: { overBy: 4 } } as never;
    const out = selectedBulk(["a", "m1", "c"], idx, over, true);
    // `c` is already a sub-hire line, so its overage is never offered for sub-hire
    expect(out.rows.map((r) => [r.shortUnits, r.inGroup])).toEqual([[2, false], [1, true], [0, false]]);
    expect(out.shortfalls.map((s) => [s.item.id, s.short])).toEqual([["a", 2], ["m1", 1]]);
  });

  it("without subHire:create no line is eligible", () => {
    const out = selectedBulk(["a"], indexSelectableLines(input), { a: { overBy: 2 } } as never, false);
    expect(out.rows[0].shortUnits).toBe(0);
    expect(out.shortfalls).toEqual([]);
  });

  it("canSubHireShortfall refuses an inherited overage and a kit child", () => {
    expect(canSubHireShortfall(line("a"), { overBy: 1 })).toBe(true);
    expect(canSubHireShortfall(line("a"), { overBy: 1, inherited: true })).toBe(false);
    expect(canSubHireShortfall(line("a", { isKitChild: true }), { overBy: 1 })).toBe(false);
    expect(canSubHireShortfall(line("a"), { overBy: 0 })).toBe(false);
  });
});
