import { describe, it, expect, vi } from "vitest";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import { casesText, statusFlagsFor, subLineFor, tagsText, unitChipsFor, unitStage } from "./warehouse-job-row-facts";
import { buildWarehouseAccessoryActions } from "@/lib/row-actions/warehouse-accessory";

type U = NonNullable<LineItem["units"]>[number];
const unit = (i: number, over: Partial<U> = {}): U => ({
  id: `u${i}`, ordinal: i, assetId: `a${i}`, bulkAssetId: null, quantity: 1, status: "CONFIRMED", prepStatus: null,
  asset: { id: `a${i}`, assetTag: `SK-000${i}` }, bulkAsset: null, ...over,
});
const li = (over: Partial<LineItem> = {}): LineItem => ({
  id: "l1", type: "EQUIPMENT", status: "CONFIRMED", quantity: 3, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: null, bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "SM58" }, asset: null, bulkAsset: null, kit: null, prepStatus: null, prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null, ...over,
}) as LineItem;
const labels = new Map([["c1", "LX-04"]]);

describe("warehouse job row facts", () => {
  it("tag cell: a range for three or more, a · b for two, a dash for none", () => {
    expect(tagsText(li({ units: [unit(1), unit(2), unit(3)] }))).toBe("SK-0001 … SK-0003");
    expect(tagsText(li({ units: [unit(1), unit(2)] }))).toBe("SK-0001 · SK-0002");
    expect(tagsText(li())).toBe("—");
  });
  it("names the case only for packed units", () => {
    const u = [unit(1, { containerId: "c1", prepStatus: "PACKED" }), unit(2, { containerId: "c1" })];
    expect(casesText(li({ units: u }), labels)).toBe("LX-04");
    expect(casesText(li({ units: [unit(2, { containerId: "c1" })] }), labels)).toBeUndefined();
  });
  it("unit stage is derived per unit", () => {
    expect(unitStage({ status: "CHECKED_OUT", prepStatus: "PACKED" })).toBe("deployed");
    expect(unitStage({ status: "RETURNED", prepStatus: "PACKED" })).toBe("returned");
    expect(unitStage({ status: "CONFIRMED", prepStatus: "PACKED" })).toBe("prepped");
  });
  it("red chips: Short on To pick only, damaged and missing from return conditions", () => {
    const acc = li({ id: "a", childKind: "ACCESSORY", units: [unit(1, { returnCondition: "MISSING" })] });
    const parent = li({ units: [unit(2, { returnCondition: "DAMAGED" })], childLineItems: [acc] });
    expect(statusFlagsFor(parent, { short: 2, pick: true }).map((f) => f.label)).toEqual(["Short 2", "1 missing", "1 damaged"]);
    expect(statusFlagsFor(parent, { short: 2, pick: false }).map((f) => f.label)).toEqual(["1 missing", "1 damaged"]);
  });
  it("sub-line parts appear only with data", () => {
    const acc = (id: string, packed: boolean) => li({ id, childKind: "ACCESSORY", prepStatus: packed ? "PACKED" : null, model: { name: "Clip" } });
    const parent = li({ units: [unit(1), unit(2), unit(3)], childLineItems: [acc("a", true), acc("b", false)], model: { name: "SM58", _count: { modelCheckItems: 1 } } });
    expect(subLineFor(parent, { pick: true, short: 1, labelById: labels })).toBe("3 serialised · check on prep · 1 short · accessories 1 of 2 packed");
    expect(subLineFor(li({ quantity: 1, kitId: "k" }), { pick: false, labelById: labels })).toBe("kit");
  });
  it("unit chips scan their tag and skip bulk and kits", () => {
    const scan = vi.fn();
    const chips = unitChipsFor(li({ units: [unit(1, { containerId: "c1", prepStatus: "PACKED" })], quantity: 1, assetId: "a1" }), labels, scan)!;
    expect(chips[0]).toMatchObject({ label: "SK-0001", note: "LX-04" });
    chips[0].onSelect!();
    expect(scan).toHaveBeenCalledWith("SK-0001");
    expect(unitChipsFor(li({ kitId: "k", units: [unit(1)] }), labels)).toBeUndefined();
  });
});

describe("accessory ⋯ menu", () => {
  const keys = (s: { items: Array<{ key: string }> }) => s.items.map((i) => i.key);
  const all = { onPackWithParent: vi.fn(), onPackIntoActive: vi.fn(), activeCaseLabel: "LX-04", onMoveToCase: vi.fn(), onUnpack: vi.fn(), onToggleVerify: vi.fn(), onReportFault: vi.fn() };
  it("to pick offers packing, packed offers move / unpack / verify", () => {
    const pick = buildWarehouseAccessoryActions({ title: "Clip", state: "pick" }, all);
    expect(keys(pick)).toEqual(["pack-with-parent", "pack-into-active", "report-fault"]);
    expect(pick.items[1].label).toBe("Pack into LX-04");
    expect(keys(buildWarehouseAccessoryActions({ title: "Clip", state: "prepped" }, all))).toEqual(["move-to-case", "unpack", "verify", "report-fault"]);
  });
  it("omits what has no handler", () => {
    expect(keys(buildWarehouseAccessoryActions({ title: "Clip", state: "pick" }, {}))).toEqual([]);
  });
});
