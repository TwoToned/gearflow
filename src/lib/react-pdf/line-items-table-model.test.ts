/**
 * `buildLineItemsTableModel` — the decisions `LineItemsTable` used to make
 * inline while drawing, now data the PDF and the Equipment tab's Client view
 * both read. The per-function rules (filtering, row display, cell text) keep
 * their own coverage in `components/__tests__/line-items-table.test.ts`.
 */
import { describe, it, expect } from "vitest";
import type { DocumentLineItem } from "@/lib/pdfme/types";
import { buildLineItemsTableModel, filterAndGroupItems, deriveRowDisplay, priceGatedCellText, QUOTE_TABLE_CONFIG, type TableModelConfig } from "./line-items-table-model";

function makeItem(overrides: Partial<DocumentLineItem>): DocumentLineItem {
  return {
    id: overrides.id ?? "li-1",
    description: null,
    quantity: 1,
    checkedOutQuantity: 0,
    unitPrice: null,
    pricingType: "PER_DAY",
    duration: 1,
    discount: null,
    lineTotal: null,
    groupName: null,
    categoryName: null,
    groupTitle: null,
    isOptional: false,
    notes: null,
    status: "CONFIRMED",
    model: null,
    asset: null,
    bulkAsset: null,
    ...overrides,
  };
}

const WAREHOUSE: TableModelConfig = {
  ...QUOTE_TABLE_CONFIG,
  documentType: "packing-list",
  showKitChildren: true,
  showPricing: false,
  filterByStatus: null,
};

describe("buildLineItemsTableModel", () => {
  it("prints a plain header per named section and none for the ungrouped bucket", () => {
    const model = buildLineItemsTableModel(
      [makeItem({ id: "a", groupName: "Audio" }), makeItem({ id: "b" })],
      QUOTE_TABLE_CONFIG,
    );
    expect(model.sections.map((s) => [s.key, s.header])).toEqual([
      ["Audio", { name: "Audio", subtitle: null, rollupAmount: null }],
      ["_ungrouped", null],
    ]);
  });

  it("suppresses the plain header when a depth-0 container row carries the title", () => {
    const model = buildLineItemsTableModel(
      [
        makeItem({ id: "case", groupName: "LX-02", isContainerRow: true, containerDepth: 0 }),
        makeItem({ id: "a", groupName: "LX-02" }),
      ],
      WAREHOUSE,
    );
    expect(model.sections[0].header).toBeNull();
    expect(model.sections[0].rows.map((r) => r.kind)).toEqual(["container", "item"]);
  });

  it("puts a rolled-up category's one price on its header, revealed rows included", () => {
    const model = buildLineItemsTableModel(
      [
        makeItem({ id: "a", groupName: "Lighting", rollupCategory: true, priceHidden: true, lineTotal: 300 }),
        makeItem({ id: "b", groupName: "Lighting", rollupCategory: true, lineTotal: 120 }),
      ],
      QUOTE_TABLE_CONFIG,
    );
    expect(model.sections[0].header).toEqual({ name: "Lighting", subtitle: null, rollupAmount: 420 });
  });

  it("numbers item rows across sections, skipping container rows", () => {
    const model = buildLineItemsTableModel(
      [
        makeItem({ id: "case", groupName: "A", isContainerRow: true, containerDepth: 0 }),
        makeItem({ id: "a", groupName: "A" }),
        makeItem({ id: "b", groupName: "B" }),
      ],
      WAREHOUSE,
    );
    const nums = model.sections.flatMap((s) => s.rows.flatMap((r) => (r.kind === "item" ? [r.rowNum] : [])));
    expect(nums).toEqual([1, 2]);
  });

  it("renders a group's disclosed members on a client doc, but never kit or accessory children", () => {
    const member = makeItem({ id: "m1", isKitChild: true });
    const group = makeItem({ id: "g", groupName: "Audio", isGroupRow: true, childLineItems: [member] });
    const kit = makeItem({ id: "k", groupName: "Audio", kitId: "kit-1", childLineItems: [makeItem({ id: "kc", isKitChild: true })] });
    const accParent = makeItem({
      id: "p",
      groupName: "Audio",
      childLineItems: [makeItem({ id: "acc", isKitChild: true, childKind: "ACCESSORY" })],
    });
    const rows = buildLineItemsTableModel([group, kit, accParent], QUOTE_TABLE_CONFIG).sections[0].rows;
    const children = rows.map((r) => (r.kind === "item" ? r.children?.map((c) => c.item.id) ?? null : null));
    expect(children).toEqual([["m1"], null, null]);
  });

  it("status-filters the children a warehouse doc renders", () => {
    const kit = makeItem({
      id: "k",
      groupName: "Audio",
      kitId: "kit-1",
      status: "CHECKED_OUT",
      childLineItems: [
        makeItem({ id: "out", isKitChild: true, status: "CHECKED_OUT" }),
        makeItem({ id: "home", isKitChild: true, status: "CONFIRMED" }),
      ],
    });
    const row = buildLineItemsTableModel([kit], { ...WAREHOUSE, filterByStatus: ["CHECKED_OUT"] }).sections[0].rows[0];
    expect(row.kind === "item" && row.children?.map((c) => c.item.id)).toEqual(["out"]);
  });

  it("lists a disclosed member's own accessories as its grandchildren", () => {
    const acc = makeItem({ id: "acc", isKitChild: true, childKind: "ACCESSORY" });
    const member = makeItem({ id: "m1", isKitChild: true, childLineItems: [acc] });
    const group = makeItem({ id: "g", groupName: "Audio", isGroupRow: true, childLineItems: [member] });
    const row = buildLineItemsTableModel([group], QUOTE_TABLE_CONFIG).sections[0].rows[0];
    expect(row.kind === "item" && row.children?.[0].grandchildren.map((c) => c.id)).toEqual(["acc"]);
  });
});

describe("text lines and category subtitles", () => {
  const text = (over: Partial<DocumentLineItem>) => makeItem({ type: "TEXT", quantity: 0, status: "", description: "Stage left", ...over });

  it("puts the category subtitle stamped on the bucket's rows on the section header", () => {
    const model = buildLineItemsTableModel(
      [makeItem({ id: "a", groupName: "Audio", sectionSubtitle: "Front of house" }), makeItem({ id: "b", groupName: "Audio", sectionSubtitle: "Front of house" })],
      QUOTE_TABLE_CONFIG,
    );
    expect(model.sections[0].header).toEqual({ name: "Audio", subtitle: "Front of house", rollupAmount: null });
  });

  it("makes a loose text line its own row kind, in place, taking no row number", () => {
    const model = buildLineItemsTableModel(
      [makeItem({ id: "a", groupName: "Audio" }), text({ id: "t", groupName: "Audio" }), makeItem({ id: "b", groupName: "Audio" })],
      { ...QUOTE_TABLE_CONFIG, showRowNumbers: true },
    );
    const rows = model.sections[0].rows.map((r) => (r.kind === "text" ? `text:${r.text}` : r.kind === "item" ? `${r.item.id}#${r.rowNum}` : r.kind));
    expect(rows).toEqual(["a#1", "text:Stage left", "b#2"]);
  });

  it("a text line adds nothing to a rolled-up section's one price", () => {
    const model = buildLineItemsTableModel(
      [
        makeItem({ id: "a", groupName: "Lighting", rollupCategory: true, priceHidden: true, lineTotal: 300 }),
        text({ id: "t", groupName: "Lighting", rollupCategory: true, priceHidden: true }),
      ],
      QUOTE_TABLE_CONFIG,
    );
    expect(model.sections[0].header?.rollupAmount).toBe(300);
  });

  it("marks a text line under a group's row as a text child, with no grandchildren", () => {
    const group = makeItem({ id: "g", groupName: "Audio", isGroupRow: true, childLineItems: [text({ id: "t", priceHidden: true }), makeItem({ id: "m", priceHidden: true })] });
    const row = buildLineItemsTableModel([group], QUOTE_TABLE_CONFIG).sections[0].rows[0];
    expect(row.kind === "item" && row.children?.map((c) => [c.item.id, c.isText, c.grandchildren.length])).toEqual([
      ["t", true, 0],
      ["m", false, 0],
    ]);
  });

  it("never passes a status filter (it has no status), loose or under a group", () => {
    const config = { ...WAREHOUSE, filterByStatus: ["CHECKED_OUT", ""] as string[] };
    const { groups } = filterAndGroupItems([text({ id: "t", groupName: "Audio" }), makeItem({ id: "a", groupName: "Audio", status: "CHECKED_OUT" })], config);
    expect(groups.get("Audio")?.map((i) => i.id)).toEqual(["a"]);
    const onlyText = makeItem({ id: "g", groupName: "Audio", isGroupRow: true, childLineItems: [text({ id: "t2" })] });
    expect(filterAndGroupItems([onlyText], config).groups.size).toBe(0);
  });
});

describe("an ITEMIZED kit's own money cell", () => {
  const itemized = makeItem({
    id: "k", kitId: "kit-1", pricingMode: "ITEMIZED", lineTotal: 55,
    childLineItems: [makeItem({ id: "m1", isKitChild: true, unitPrice: 40, lineTotal: 40 })],
  });
  const total = (config: TableModelConfig) => {
    const display = deriveRowDisplay(itemized, config);
    return priceGatedCellText({ key: "total" }, itemized, config, display);
  };

  it("prints the carried total on a client doc, where the members are hidden and this row is the only place the money can print", () => {
    expect(total(QUOTE_TABLE_CONFIG)).toBe("$55.00");
  });

  it("stays a dash when the members are listed beneath it with their own prices", () => {
    expect(total({ ...QUOTE_TABLE_CONFIG, showKitChildren: true })).toBe("-");
  });

  it("a warehouse doc prints no money at all, carried total or not", () => {
    expect(total(WAREHOUSE)).toBeNull();
  });
});
