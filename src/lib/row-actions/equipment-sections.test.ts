import { describe, it, expect, vi } from "vitest";

import { buildBulkEquipmentActions, bulkEquipmentDetail } from "./bulk-equipment";
import { buildCategoryActions } from "./category";
import { buildGroupActions } from "./group";
import { buildSubHireActions } from "./subhire";

const fn = () => vi.fn();

describe("section row builders", () => {
  it("group: items absent without a handler, never disabled, delete last and red", () => {
    expect(buildGroupActions({ title: "G" }, {}).items).toEqual([]);
    const spec = buildGroupActions({ title: "G" }, {
      onEdit: fn(), onEditPrice: fn(), onAddEquipment: fn(), onAddKit: fn(), onSaveAsTemplate: fn(), onMoveToCategory: fn(), onRemove: fn(),
    });
    for (const i of spec.items) expect("disabled" in i).toBe(false);
    const last = spec.items[spec.items.length - 1];
    expect(last.key).toBe("delete");
    expect(last.danger).toBe(true);
  });

  it("group: the reveal entry only exists inside a rollup category and flips its label", () => {
    const ctx = { onTogglePriceReveal: fn() };
    const keys = (r: boolean, inRollup: boolean) =>
      buildGroupActions({ title: "G", revealPriceInRollup: r }, { ...ctx, inRollupCategory: inRollup }).items.map((i) => i.label);
    expect(keys(false, false)).toEqual([]);
    expect(keys(false, true)).toEqual(["Show this price"]);
    expect(keys(true, true)).toEqual(["Hide this price"]);
  });

  it("category: pricing display toggles to the OTHER mode; delete opens the surface's dialog (no inline confirm)", () => {
    const set = fn();
    const del = fn();
    const spec = buildCategoryActions({ name: "RF" }, { onSetPricingDisplay: set, onRemove: del });
    spec.items.find((i) => i.key === "pricing-display")!.onSelect();
    expect(set).toHaveBeenCalledWith("ROLLUP");
    const rolled = buildCategoryActions({ name: "RF", pricingDisplay: "ROLLUP" }, { onSetPricingDisplay: set });
    rolled.items[0].onSelect();
    expect(set).toHaveBeenLastCalledWith("ITEMISED");
    const d = spec.items.find((i) => i.key === "delete")!;
    expect(d.confirm).toBeUndefined();
    d.onSelect();
    expect(del).toHaveBeenCalled();
  });

  it("category: the mockup's words; Move up / Move down only when a handler is given (absent at the edge)", () => {
    const spec = buildCategoryActions({ name: "RF" }, { onSetPricingDisplay: fn(), onRemove: fn(), onMoveDown: fn() });
    expect(spec.items.map((i) => i.label)).toEqual(["Move down", "Show combined price", "Delete category"]);
    const rolled = buildCategoryActions({ name: "RF", pricingDisplay: "ROLLUP" }, { onSetPricingDisplay: fn(), onMoveUp: fn() });
    expect(rolled.items.map((i) => i.label)).toEqual(["Move up", "Show individual prices"]);
  });

  it("sub-hire: open the order, price, move", () => {
    const keys = buildSubHireActions({ title: "S" }, { onEditInOrder: fn(), onEditPrice: fn(), onMoveToCategory: fn() }).items.map((i) => i.key);
    expect(keys).toEqual(["edit-order", "edit-price", "move-category"]);
    expect(buildSubHireActions({ title: "S" }, {}).items).toEqual([]);
  });

  it("sub-hire: Confirm the order only on a draft; quote / sub-hired toggles flip; Remove is the red last verb", () => {
    const ctx = {
      onEditInOrder: fn(), onConfirmOrder: fn(), onToggleShowOnQuote: fn(), onToggleShowOnDocs: fn(), onDuplicateOrder: fn(),
      onToggleRoiExclusion: fn(), onRemoveFromOrder: fn(),
    };
    const draft = buildSubHireActions({ title: "S", status: "DRAFT" }, ctx).items;
    expect(draft.map((i) => i.key)).toEqual([
      "edit-order", "confirm-order", "duplicate-order", "show-on-quote", "show-as-subhired", "roi", "remove-from-order",
    ]);
    expect(buildSubHireActions({ title: "S", status: "CONFIRMED" }, ctx).items.map((i) => i.key)).not.toContain("confirm-order");
    const label = (row: { showOnQuote?: boolean }, key: string) =>
      buildSubHireActions({ title: "S", ...row }, ctx).items.find((i) => i.key === key)?.label;
    expect(label({}, "show-on-quote")).toBe("Take off the quote");
    expect(label({ showOnQuote: false }, "show-on-quote")).toBe("Show on quote");
    const last = draft[draft.length - 1];
    expect(last).toMatchObject({ label: "Remove from the order", danger: true, group: "danger" });
    expect(last.confirm?.confirmLabel).toBeTruthy();
  });

  it("group: Ungroup keeps the lines and is the red last verb", () => {
    const items = buildGroupActions({ title: "G" }, { onEdit: fn(), onRemove: fn() }).items;
    expect(items[items.length - 1]).toMatchObject({ label: "Ungroup (keep the lines)", danger: true });
  });
});

describe("buildBulkEquipmentActions", () => {
  const ctx = { onEdit: fn(), onMoveToGroup: fn(), onMoveToCategory: fn(), onExcludeFromRoi: fn(), onDelete: fn() };
  const gear = { modelId: "m" };

  it("Edit… · Move to… (group, category) · delete last and red", () => {
    const a = buildBulkEquipmentActions([gear], { ...ctx, onExcludeFromRoi: undefined });
    expect(a.map((x) => x.key)).toEqual(["edit", "move", "delete"]);
    expect(a[0].label(1)).toBe("Edit…");
    const move = a.find((x) => x.key === "move")!;
    expect(move.label(1)).toBe("Move to…");
    expect(move.children!.map((c) => c.key)).toEqual(["move-group", "move-category"]);
    expect(a[a.length - 1].danger).toBe(true);
  });

  it("Exclude from ROI only shows when some row can be excluded, and names the count when only some can", () => {
    const all = buildBulkEquipmentActions([gear, { modelId: "n" }], ctx);
    expect(all.find((x) => x.key === "exclude-roi")!.label(2)).toBe("Exclude from ROI");
    const some = buildBulkEquipmentActions([gear, { modelId: null }], ctx);
    expect(some.find((x) => x.key === "exclude-roi")!.label(2)).toBe("Exclude 1 from ROI");
    expect(buildBulkEquipmentActions([{ modelId: null }], ctx).some((x) => x.key === "exclude-roi")).toBe(false);
    expect(buildBulkEquipmentActions([{ modelId: "m", excludeFromRoi: true }], ctx).some((x) => x.key === "exclude-roi")).toBe(false);
  });

  it("Sub-hire N short is the one primary verb, first, and only with a handler and a short line", () => {
    const rows = [{ modelId: "m", shortUnits: 2 }, { modelId: "n", shortUnits: 3 }, { modelId: "o", shortUnits: 0 }];
    const a = buildBulkEquipmentActions(rows, { ...ctx, onSubHireShort: fn() });
    expect(a[0].key).toBe("sub-hire-short");
    expect(a[0].label(3)).toBe("Sub-hire 5 short");
    expect(a[0].emphasis).toBe("primary");
    expect(buildBulkEquipmentActions(rows, ctx).some((x) => x.key === "sub-hire-short")).toBe(false);
    expect(buildBulkEquipmentActions([{ modelId: "m" }], { ...ctx, onSubHireShort: fn() }).some((x) => x.key === "sub-hire-short")).toBe(false);
  });

  it("the bar's detail counts the lines inside a group", () => {
    expect(bulkEquipmentDetail([{ inGroup: true }, { inGroup: true }, {}])).toBe("2 in groups");
    expect(bulkEquipmentDetail([{}, {}])).toBeUndefined();
  });
});
