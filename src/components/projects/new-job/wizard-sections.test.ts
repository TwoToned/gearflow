import { describe, it, expect } from "vitest";
import { buildBulkEquipmentActions } from "@/lib/row-actions/bulk-equipment";
import type { CategoryData, GroupData, LineItemData } from "@/components/projects/equipment-row-types";
import { categoryCount, sectionLines, shortModels, unpricedCount, wizardSections } from "./wizard-sections";

const line = (id: string, over: Partial<LineItemData> = {}): LineItemData =>
  ({ id, description: id, quantity: 2, unitPrice: 100, lineTotal: 200, modelId: `m-${id}`, ...over }) as LineItemData;
const cat = (id: string, name: string, lineItems: LineItemData[], groups: GroupData[] = []): CategoryData =>
  ({ id, name, sortOrder: 0, groups, lineItems }) as CategoryData;
const group = (id: string, lineItems: LineItemData[]): GroupData => ({ id, title: id, lineItems }) as unknown as GroupData;

describe("wizardSections", () => {
  it("heads each category with its lines and groups, drops empty heads, and puts the rest under Uncategorised", () => {
    const sections = wizardSections(
      [cat("a", "Audio", [line("l1")]), cat("b", "Lighting", [])],
      [line("l2")],
      [group("g1", [line("l3")])],
    );
    expect(sections.map((s) => s.title)).toEqual(["Audio", "Uncategorised"]);
    expect(sections[1].groups).toHaveLength(1);
    expect(categoryCount(sections)).toBe(2);
  });

  it("never lists a kit member as a line of its own", () => {
    const sections = wizardSections([cat("a", "Audio", [line("l1"), line("kid", { isKitChild: true })])], [], []);
    expect(sectionLines(sections).map((l) => l.id)).toEqual(["l1"]);
  });

  it("counts the members of a group as lines", () => {
    const sections = wizardSections([cat("a", "Audio", [line("l1")], [group("g1", [line("l2"), line("l3")])])], [], []);
    expect(sectionLines(sections)).toHaveLength(3);
  });

  it("counts a blank price as unpriced, never a $0 one", () => {
    expect(unpricedCount([line("a", { unitPrice: null }), line("b", { unitPrice: 0 }), line("c", { unitPrice: "" })])).toBe(2);
  });
});

describe("shortModels", () => {
  const draft = { id: "d1", name: "Gala", number: "#2360" };
  it("lists one entry per model, the draft as its one job, adding two short lines of the same model", () => {
    const lines = [line("l1", { modelId: "m1", quantity: 4 }), line("l2", { modelId: "m1", quantity: 1 }), line("l3", { modelId: "m2" })];
    const out = shortModels(lines, { l1: { overBy: 2 }, l2: { overBy: 3 }, l3: { overBy: 0 } }, draft);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ modelId: "m1", qty: 3, jobs: [{ id: "d1", projectNumber: "#2360", qty: 3 }] });
  });

  it("skips a line with no model (custom, sub-hire) and never asks for more than the line carries", () => {
    const out = shortModels([line("l1", { modelId: null }), line("l2", { quantity: 1 })], { l1: { overBy: 5 }, l2: { overBy: 5 } }, draft);
    expect(out.map((m) => m.qty)).toEqual([1]);
  });
});

describe("buildBulkEquipmentActions: Sub-hire n short", () => {
  it("is present only with a handler and at least one short line, and counts the short units", () => {
    const onSelect = () => {};
    expect(buildBulkEquipmentActions([], { onSubHireShort: onSelect, subHireShortCount: 3 }).map((a) => a.label(1))).toEqual(["Sub-hire 3 short"]);
    expect(buildBulkEquipmentActions([], { onSubHireShort: onSelect, subHireShortCount: 0 })).toEqual([]);
    expect(buildBulkEquipmentActions([], {})).toEqual([]);
  });
});
