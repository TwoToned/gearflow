import { describe, it, expect } from "vitest";

import type { RowSelection } from "@/lib/primitives/types";
import { buildEquipmentSections, equipmentColumns, withSectionSelection, type EquipmentHandlers, type EquipmentSectionsInput } from "./equipment-sections";
import type { CategoryData, GroupData, LineItemData } from "./equipment-row-types";
import { visibleRowIds } from "@/components/ui/line-row";

const line = (id: string) =>
  ({ id, description: `Line ${id}`, quantity: 1, unitPrice: 10, lineTotal: 10, type: "EQUIPMENT", model: { name: "M" } }) as unknown as LineItemData;
const group = (id: string, items: LineItemData[]) =>
  ({ id, title: `Group ${id}`, quantity: 1, price: 100, sortOrder: 0, lineItems: items }) as unknown as GroupData;

const cat = {
  id: "c1",
  name: "Audio",
  sortOrder: 0,
  groups: [group("g1", [line("m1")])],
  lineItems: [line("a"), line("b"), line("c")],
  // stored order: a, group g1, b, c  (loose lines interleave with the group)
  mixedGroups: [
    { kind: "lineItem", sortOrder: 0, lineItemId: "a" },
    { kind: "project", sortOrder: 1, projectGroupId: "g1" },
    { kind: "lineItem", sortOrder: 2, lineItemId: "b" },
    { kind: "lineItem", sortOrder: 3, lineItemId: "c" },
  ],
} as unknown as CategoryData;

function input(over: Partial<EquipmentSectionsInput> = {}): EquipmentSectionsInput {
  return {
    categories: [cat],
    uncategorizedItems: [],
    orphanProjectGroups: [],
    orphanSubHireGroups: [],
    collapsedCategories: new Set(),
    expandedGroups: new Set(["g1"]),
    pendingRemovalIds: new Set(),
    overbookedMap: {},
    draftSubHireIds: new Set(),
    moneyLocked: false,
    canDrag: true,
    showCost: false,
    handlers: {} as EquipmentHandlers,
    ...over,
  };
}

describe("buildEquipmentSections", () => {
  it("keeps the stored order: loose lines after a group become a headless continuation", () => {
    const { sections, rowMeta, sectionMeta } = buildEquipmentSections(input());
    expect(sections.map((s) => [s.section.id, !!s.headless, s.rows.map((r) => r.id)])).toEqual([
      ["cat-c1", false, ["a"]],
      ["grp-g1", false, ["m1"]],
      ["mix-c1-2", true, ["b", "c"]],
      ["uncat-zone", false, []],
    ]);
    expect(sections[1].section.depth).toBe(1);
    expect(rowMeta.get("b")).toMatchObject({ sortableId: "li-b", containerId: "mixed:c1", items: ["li-a", "grp-g1", "li-b", "li-c"] });
    expect(rowMeta.get("m1")).toMatchObject({ containerId: "items:g1" });
    expect(sectionMeta.get("grp-g1")).toMatchObject({ containerId: "mixed:c1", disabled: false });
    expect(sectionMeta.get("cat-c1")).toMatchObject({ containerId: "categories" });
  });

  it("a collapsed category and a collapsed group hide their rows from the visible ids", () => {
    const closedGroup = buildEquipmentSections(input({ expandedGroups: new Set() }));
    expect(visibleRowIds(closedGroup.sections)).toEqual(["a", "b", "c"]);
    const closedCat = buildEquipmentSections(input({ collapsedCategories: new Set(["c1"]) }));
    expect(visibleRowIds(closedCat.sections)).toEqual([]);
  });

  it("rows carry an inline discount cell, a stage cell, and the Disc. column follows Unit", () => {
    const { sections } = buildEquipmentSections(input());
    const row = sections[0].rows[0];
    expect(Object.keys(row.cells ?? {})).toEqual(expect.arrayContaining(["status", "discount", "qty", "unit"]));
    expect(sections[1].section.cells).toHaveProperty("discount");
    const ids = equipmentColumns(false).map((c) => c.id);
    expect(ids.indexOf("discount")).toBe(ids.indexOf("unit") + 1);
  });

  it("section tick-all: a category covers its rows and nested groups; toggling selects, then clears", () => {
    const { sections } = buildEquipmentSections(input());
    const picked = new Set<string>(["a"]);
    const toggle = (id: string) => (picked.has(id) ? picked.delete(id) : picked.add(id));
    const sel = { isSelected: (id: string) => picked.has(id), toggle } as unknown as RowSelection;
    const out = withSectionSelection(sections, sel);
    expect(out.map((s) => s.section.selectState)).toEqual(["some", "none", undefined, undefined]);
    out[0].section.onToggleSelect?.();
    expect([...picked].sort()).toEqual(["a", "b", "c", "m1"]);
    const again = withSectionSelection(sections, sel);
    expect(again[0].section.selectState).toBe("all");
    again[0].section.onToggleSelect?.();
    expect(picked.size).toBe(0);
  });

  it("the shortfall action exists only for a short line AND a member who can create sub-hires", () => {
    const modelLine = { ...line("a"), modelId: "m1" } as LineItemData;
    const shortCat = { ...cat, lineItems: [modelLine, line("b"), line("c")] } as unknown as CategoryData;
    const over = { a: { overBy: 2, inherited: false } } as unknown as EquipmentSectionsInput["overbookedMap"];
    const keys = (h: Partial<EquipmentHandlers>) =>
      buildEquipmentSections(input({ categories: [shortCat], overbookedMap: over, handlers: h as EquipmentHandlers })).sections[0].rows[0].menu?.items.map((i) => i.key) ?? [];
    expect(keys({ editLine: () => {}, subHireShortfall: () => {} })).toContain("sub-hire-shortfall");
    // no subHire:create: the tab leaves the handler undefined, so the row has no action at all
    expect(keys({ editLine: () => {} })).not.toContain("sub-hire-shortfall");
  });

  it("the category head carries the derived subtotal, its count, and the short / unpriced / Combined price words", () => {
    const head = buildEquipmentSections(input()).sections[0].section;
    // three priced loose lines (3 x 10) + the group's bundle (100): derived, not stored
    expect(head.amount).toBe(130);
    expect(head.count).toBe(4);
    expect(head.flags).toEqual([]);

    const unpricedLine = { ...line("u"), unitPrice: null, lineTotal: null, modelId: "m9" } as unknown as LineItemData;
    const rolled = {
      ...cat,
      pricingDisplay: "ROLLUP",
      lineItems: [line("a"), unpricedLine],
      groups: [],
      mixedGroups: undefined,
    } as unknown as CategoryData;
    const over = { a: { overBy: 2, inherited: false } } as unknown as EquipmentSectionsInput["overbookedMap"];
    const h = buildEquipmentSections(input({ categories: [rolled], overbookedMap: over })).sections[0].section;
    expect(h.flags).toEqual([
      { label: "2 short", tone: "error" },
      { label: "1 unpriced", tone: "warning" },
      { label: "Combined price", tone: "info" },
    ]);
    expect(h.amount).toBe(10);
  });

  it("a category with nothing priced has a BLANK subtotal, never $0", () => {
    const blank = { ...cat, lineItems: [{ ...line("u"), unitPrice: null, lineTotal: null }], groups: [], mixedGroups: undefined } as unknown as CategoryData;
    expect(buildEquipmentSections(input({ categories: [blank] })).sections[0].section.amount).toBeNull();
  });

  it("category Move up / Move down are absent at the edges and without a handler", () => {
    const second = { ...cat, id: "c2", name: "Video" } as unknown as CategoryData;
    const items = (idx: number, handlers: Partial<EquipmentHandlers>) =>
      buildEquipmentSections(input({ categories: [cat, second], handlers: handlers as EquipmentHandlers })).sections.filter((s) => s.section.id.startsWith("cat-"))[idx].section.menu?.items.map((i) => i.key) ?? [];
    const moveCategory = () => {};
    expect(items(0, { moveCategory })).toContain("move-down");
    expect(items(0, { moveCategory })).not.toContain("move-up");
    expect(items(1, { moveCategory })).toContain("move-up");
    expect(items(1, { moveCategory })).not.toContain("move-down");
    expect(items(0, {})).not.toContain("move-down");
  });

  it("Find and Filter drop non-matching lines and groups; the head count follows what shows", () => {
    const rows = (filter: EquipmentSectionsInput["filter"]) =>
      buildEquipmentSections(input({ filter })).sections.map((s) => [s.section.id, s.rows.map((r) => r.id)]);
    expect(rows({ q: "line b", filter: "all" })).toEqual([["cat-c1", ["b"]], ["uncat-zone", []]]);
    // a group stays when one of its members matches
    expect(rows({ q: "line m1", filter: "all" }).map(([id]) => id)).toContain("grp-g1");
    const over = { b: { overBy: 1, inherited: false } } as unknown as EquipmentSectionsInput["overbookedMap"];
    const short = buildEquipmentSections(input({ filter: { q: "", filter: "short" }, overbookedMap: over }));
    expect(visibleRowIds(short.sections)).toEqual(["b"]);
    expect(short.sections[0].section.count).toBe(1);
    // unfiltered subtotal: the head is the category's, not the filter's
    expect(short.sections[0].section.amount).toBe(130);
  });

  it("cannot drag without permission; the Cost column is opt-in", () => {
    const { rowMeta } = buildEquipmentSections(input({ canDrag: false }));
    expect(rowMeta.get("a")?.disabled).toBe(true);
    expect(equipmentColumns(false).some((c) => c.id === "cost")).toBe(false);
    const ids = equipmentColumns(true).map((c) => c.id);
    expect(ids.indexOf("cost")).toBe(ids.indexOf("total") - 1);
  });
});
