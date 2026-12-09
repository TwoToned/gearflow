import { describe, it, expect } from "vitest";

import type { RowSelection } from "@/lib/primitives/types";
import { accessoriesFooterLabel, buildEquipmentSections, canRenameLine, equipmentColumns, withSectionSelection, type EquipmentHandlers, type EquipmentSectionsInput } from "./equipment-sections";
import type { CategoryData, GroupData, LineItemData, SubHireGroupData } from "./equipment-row-types";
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
      // A group closes with its `+ Add to <group>` link row (an action, not a record).
      ["grp-g1", false, ["m1", "add-to-g1"]],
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

  it("columns are Availability, Qty, Unit, Total (no Stage, no Disc.); the discount sits in the Unit cell", () => {
    const { sections } = buildEquipmentSections(input());
    const row = sections[0].rows[0];
    expect(Object.keys(row.cells ?? {})).toEqual(["qty", "unit"]);
    expect(row.titleExtras).toBeTruthy();
    expect(sections[1].section.cells).toHaveProperty("unit");
    expect(equipmentColumns(false).map((c) => c.id)).toEqual(["availability", "qty", "unit", "total"]);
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
    // the subtotal counts the FILTERED lines (the prototype computes it from what shows)
    expect(short.sections[0].section.amount).toBe(10);
  });

  it("cannot drag without permission; the Cost column is opt-in", () => {
    const { rowMeta } = buildEquipmentSections(input({ canDrag: false }));
    expect(rowMeta.get("a")?.disabled).toBe(true);
    expect(equipmentColumns(false).some((c) => c.id === "cost")).toBe(false);
    expect(equipmentColumns(true).map((c) => c.id)).toEqual(["availability", "qty", "unit", "cost", "margin", "total"]);
  });
});

describe("accessory, group and sub-hire rows", () => {
  const acc = (id: string, over: Record<string, unknown> = {}) =>
    ({ id, description: `Acc ${id}`, quantity: 8, unitPrice: null, lineTotal: null, isKitChild: true, childKind: "ACCESSORY", bulkAssetId: id, accessoryInclusion: "DEFAULT", ...over }) as unknown as LineItemData;
  const parent = {
    ...line("p"),
    modelId: "m1",
    quantity: 4,
    accessoryPlan: { excluded: ["gone"], added: [], excludedReasons: [{ bulkAssetId: "gone", reason: "client has one" }] },
    removedAccessories: [{ key: "gone", name: "Old cable", reason: "client has one" }],
    childLineItems: [acc("c1"), acc("c2", { accessoryInclusion: "OPTIONAL" })],
  } as unknown as LineItemData;
  const withParent = (h: Partial<EquipmentHandlers>) =>
    buildEquipmentSections(
      input({ categories: [{ ...cat, lineItems: [parent], groups: [], mixedGroups: [{ kind: "lineItem", sortOrder: 0, lineItemId: "p" }] } as unknown as CategoryData], handlers: { editLine: () => {}, ...h } as EquipmentHandlers }),
    ).sections[0].rows[0];

  it("each accessory is a child row: tier tag, x n per unit, state word, no charge, menu through the one plan write", () => {
    const row = withParent({ takeOffAccessory: () => {}, editAccessories: () => {} });
    const [def, opt, removed, footer] = row.children ?? [];
    // Three accessory rows, then the `Edit accessories` link row (no optional left to add: just the words).
    expect(row.children).toHaveLength(4);
    expect(footer.link?.label).toBe("Edit accessories");
    expect([def.kind, def.tags, def.subtitle, def.flags?.[0].label]).toEqual(["accessory", ["DEFAULT"], "×2 per unit", "Included"]);
    expect([opt.tags, opt.flags?.[0].label]).toEqual([["OPTIONAL"], "Added"]);
    expect(def.menu?.items.map((i) => i.label)).toEqual(["Remove with a reason…", "Edit accessories…"]);
    expect(opt.menu?.items.map((i) => i.label)).toContain("Take off");
    expect(removed).toMatchObject({ struck: true, title: "Old cable" });
    expect(removed.flags?.[0].label).toBe("Removed · client has one");
    expect(Object.keys(def.cells ?? {})).toEqual(["total"]);
  });

  it("without the plan write there is no take-off item", () => {
    const row = withParent({});
    expect(row.children?.[0].menu?.items.map((i) => i.key)).toEqual([]);
  });

  it("a group says Group · n (its own tag, not a kit's) once, its bundle less its discount on a phone, and has an availability cell", () => {
    const g = { ...group("g1", [line("m1"), line("m2")]), price: 100, quantity: 2, discount: 20 } as unknown as GroupData;
    const sec = buildEquipmentSections(input({ categories: [{ ...cat, groups: [g], mixedGroups: undefined, lineItems: [] } as unknown as CategoryData] })).sections[1];
    expect(sec.section.kindTag).toEqual({ label: "Group · 2", tone: "blue" });
    expect(sec.section.depth).toBe(1);
    // The bundle less its discount is the desktop's Unit cell, so only the phone (no columns) prints it.
    expect(sec.section.subtitle).toBeUndefined();
    expect(sec.section.phoneSubtitle).toBe("$200 less $20");
    const unpriced = { ...g, price: null } as unknown as GroupData;
    const bare = buildEquipmentSections(input({ categories: [{ ...cat, groups: [unpriced], mixedGroups: undefined, lineItems: [] } as unknown as CategoryData] })).sections[1];
    expect(bare.section.subtitle).toBeUndefined();
    expect(sec.section.cells).toHaveProperty("availability");
  });

  it("a sub-hire group names its order, supplier, count, margin and what prints", () => {
    const sh = {
      id: "sh1", title: "Moving heads", quantity: 2, cost: 100, charge: 130, sortOrder: 0, targetCategoryId: "c1",
      showOnQuote: false, showOnDocs: true,
      subHire: { id: "o1", orderNumber: "SH-0012", status: "CONFIRMED", supplier: { id: "s", name: "Scene Change" } },
      lineItems: [{ ...line("p1"), childLineItems: [line("k1")] }],
    } as unknown as SubHireGroupData;
    const sections = buildEquipmentSections(
      input({ categories: [{ ...cat, groups: [], lineItems: [], subHireGroupTargets: [sh], mixedGroups: [{ kind: "subHire", sortOrder: 0, subHireGroupId: "sh1" }] } as unknown as CategoryData], showCost: true }),
    ).sections;
    const sec = sections.find((s) => s.section.id === "shg-sh1")!.section;
    expect(sec.subtitle).toBe("SH-0012 · via Scene Change · 1 item · 23% margin · shown as sub-hired · not on quote");
    expect(sec.kindTag).toEqual({ label: "Sub-hire", tone: "purple" });
    expect(sec.flags?.map((f) => f.label)).toEqual(["Confirmed"]);
  });

  it("the footer link names the optional accessories not yet added", () => {
    expect(accessoriesFooterLabel(undefined)).toBe("Edit accessories");
    expect(accessoriesFooterLabel(0)).toBe("Edit accessories");
    expect(accessoriesFooterLabel(2)).toBe("Edit accessories · 2 optional not added");
  });

  it("a custom line or group member can be renamed; a catalogue line cannot", () => {
    expect(canRenameLine({ ...line("x"), isCustomItem: true } as LineItemData, false)).toBe(true);
    expect(canRenameLine(line("x") as LineItemData, true)).toBe(true);
    expect(canRenameLine(line("x") as LineItemData, false)).toBe(false);
    expect(canRenameLine({ ...line("x"), isKitChild: true } as LineItemData, true)).toBe(false);
  });

  it("stock free prints on the Availability fact", () => {
    const row = buildEquipmentSections(input({ stockMap: { a: { free: 2, total: 10 } } })).sections[0].rows[0];
    expect(row.facts.availability).toMatchObject({ state: "ok", free: 2, of: 10 });
  });
});
