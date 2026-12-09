import { describe, it, expect } from "vitest";

import type { LineItemData } from "@/components/projects/equipment-row-types";
import { factText } from "@/lib/primitives/facts";
import { equipmentRowModel, isUnpricedLine, rowKind, stageOf } from "./equipment-row-model";

const line = (over: Partial<LineItemData> = {}): LineItemData => ({
  id: "l1",
  description: "Source Four",
  quantity: 4,
  unitPrice: 25,
  lineTotal: 100,
  ...over,
});

describe("equipmentRowModel", () => {
  it("maps a plain gear line to qty / unit / total facts with no tag", () => {
    const m = equipmentRowModel(line());
    expect(m.kind).toBe("gear");
    expect(m.title).toBe("Source Four");
    expect(m.kindTag).toBeUndefined();
    expect(m.facts.qty).toEqual({ kind: "qty", value: 4 });
    expect(m.facts.unit).toEqual({ kind: "money", amount: 25, exact: true });
    expect(m.facts.total).toEqual({ kind: "money", amount: 100, exact: true });
    expect(m.facts.availability).toEqual({ kind: "availability", state: "ok" });
  });

  it("$0 is a price, a missing price is BLANK and flagged Unpriced", () => {
    const free = equipmentRowModel(line({ unitPrice: 0, lineTotal: 0 }));
    expect(free.facts.unit).toEqual({ kind: "money", amount: 0, exact: true });
    expect(free.flags).toEqual([]);
    const blank = equipmentRowModel(line({ unitPrice: null, lineTotal: null }));
    expect(blank.facts.unit).toEqual({ kind: "money", amount: null, exact: true });
    expect(blank.facts.total).toEqual({ kind: "money", amount: null, exact: true });
    expect(blank.flags).toContainEqual({ label: "Unpriced", tone: "warning" });
  });

  it("an overbooked line reads Short n in error; pencilled-only is a warning, in the column and the flag alike", () => {
    const base = { overBy: 2, totalStock: 4, effectiveStock: 4, totalBooked: 6 };
    const hard = equipmentRowModel(line(), { overbooked: { ...base, hardOverBy: 2 } });
    expect(hard.flags).toContainEqual({ label: "Short 2", tone: "error", phoneOnly: true });
    expect(hard.facts.availability).toEqual({ kind: "availability", state: "short", short: 2 });
    const pencil = equipmentRowModel(line(), { overbooked: { ...base, hardOverBy: 0 } });
    expect(pencil.flags).toContainEqual({ label: "Short 2", tone: "warning", phoneOnly: true });
    expect(pencil.facts.availability).toEqual({ kind: "availability", state: "short", short: 2, soft: true });
  });

  it("Short n is said once: the desktop column, or the phone flag (its folded availability is hidden)", () => {
    const short = equipmentRowModel(line(), { overbooked: { overBy: 1, totalStock: 4, effectiveStock: 4, totalBooked: 5, hardOverBy: 1 } });
    expect(short.phone.hide).toContain("availability");
    expect(equipmentRowModel(line()).phone.hide).not.toContain("availability");
  });

  it("kinds and kind tags: kit, sub-hire, custom, sale", () => {
    expect(rowKind(line({ kitId: "k1" }))).toBe("kit");
    expect(rowKind(line({ subHireId: "s1" }))).toBe("subhire");
    expect(rowKind(line({ isCustomItem: true }))).toBe("custom");
    expect(rowKind(line({ type: "SALE" }))).toBe("sale");
    expect(equipmentRowModel(line({ kitId: "k1" })).kindTag).toEqual({ label: "Kit", tone: "amber" });
    expect(equipmentRowModel(line({ subHireId: "s1" })).kindTag).toEqual({ label: "Sub-hire", tone: "purple" });
    const sub = equipmentRowModel(line({ subHireId: "s1", supplier: { name: "Scene Change" } }));
    expect(sub.facts.availability).toEqual({ kind: "text", label: "External · Scene Change" });
  });

  it("state words: rollup price hidden/shown, optional, ROI, review kind, after lock", () => {
    const labels = (item: Partial<LineItemData>, ctx = {}) => equipmentRowModel(line(item), ctx).flags.map((f) => f.label);
    expect(labels({}, { inRollupCategory: true })).toContain("Price hidden");
    expect(labels({ revealPriceInRollup: true }, { inRollupCategory: true })).toContain("Price shown");
    // The reveal flag is only consulted inside a rollup: a stale `true` outside changes nothing.
    expect(labels({ revealPriceInRollup: true })).toEqual([]);
    expect(labels({ isOptional: true, excludeFromRoi: true })).toEqual(["Optional", "ROI excluded"]);
    expect(labels({ chargeAsExtra: true }, { inProjectGroup: true })).toEqual(["Charged as extra"]);
    expect(labels({ chargeAsExtra: true })).toEqual([]); // a stale flag outside a group says nothing
    expect(labels({}, { marker: "follow_up" })).toEqual(["Follow up"]);
    expect(labels({}, { marker: "needs_review" })).toEqual(["Needs review"]);
    expect(labels({ pricedUnderLock: true, unitPrice: 0, lineTotal: 0 })).toEqual(["Added after lock"]);
  });

  it("a sub-hire line says its order status (a draft is a warning word)", () => {
    const f = (orderStatus: string) => equipmentRowModel(line({ subHireId: "s" }), { orderStatus, draftOrder: orderStatus === "DRAFT" }).flags;
    expect(f("DRAFT")).toContainEqual({ label: "Draft order", tone: "warning" });
    expect(f("ON_HIRE")).toContainEqual({ label: "On hire", tone: "info" });
  });

  it("Availability words: n of m free, Short n, External, to sell, Free (container)", () => {
    expect(equipmentRowModel(line(), { stockFree: { free: 2, total: 10 } }).facts.availability).toEqual({
      kind: "availability", state: "ok", free: 2, of: 10,
    });
    expect(equipmentRowModel(line({ type: "SALE", quantity: 30 })).facts.availability).toEqual({ kind: "text", label: "30 to sell" });
    expect(equipmentRowModel(line({ isContainerLineItem: true })).facts.availability).toEqual({ kind: "text", label: "Free" });
  });

  it("kind tags carry the sale source", () => {
    expect(equipmentRowModel(line({ type: "SALE", saleMode: "NEW_STOCK" })).kindTag).toEqual({ label: "Sale · new stock", tone: "neutral" });
    expect(equipmentRowModel(line({ type: "SALE", saleMode: "FROM_RENTAL_STOCK" })).kindTag).toEqual({ label: "Sale · from fleet", tone: "amber" });
  });

  it("the phone card puts the total on the right with ×qty under it", () => {
    const m = equipmentRowModel(line());
    expect(m.phone.right).toEqual({ kind: "money", amount: 100, exact: true });
    expect(m.phone.under).toBe("×4");
  });

  it("stage words come from the line's own state", () => {
    expect(stageOf(line())).toBeUndefined();
    expect(stageOf(line({ status: "CHECKED_OUT", prepStatus: "PACKED" }))).toBe("deployed");
    expect(stageOf(line({ prepStatus: "PACKED" }))).toBe("prepped");
    expect(stageOf(line({ status: "RETURNED" }))).toBe("returned");
  });

  it("sub-line: kit pricing, sub-hire lead, serials collapse past two, case, accessories, note, price by hand", () => {
    const kid = (id: string, childKind?: string) => line({ id, childKind, isKitChild: true });
    const kit = equipmentRowModel(line({ kitId: "k", pricingMode: "KIT_PRICE", childLineItems: [kid("a"), kid("b")] }));
    expect(kit.subtitle).toBe("2 items · kit price");
    expect(equipmentRowModel(line({ kitId: "k", childLineItems: [kid("a")] })).subtitle).toBe("1 item · itemised");
    const sub = equipmentRowModel(line({ subHireId: "s", subhireOrderNumber: "SH-0012", supplier: { name: "Scene Change" } }));
    expect(sub.subtitle).toBe("SH-0012 · via Scene Change");
    const unit = (n: number) => ({ id: `u${n}`, ordinal: n, asset: { id: `a${n}`, assetTag: `LX-0${n}` } });
    expect(equipmentRowModel(line({ units: [unit(1), unit(2)] })).subtitle).toBe("LX-01, LX-02");
    expect(equipmentRowModel(line({ units: [unit(1), unit(2), unit(3)] })).subtitle).toBe("3 serials assigned");
    const m = equipmentRowModel(
      line({ units: [unit(1)], notes: "gel in bag", priceOverridden: true, childLineItems: [kid("x", "ACCESSORY")] }),
      { plannedCaseLabel: "LX-04" },
    );
    expect(m.subtitle).toBe("LX-01 · → LX-04 · accessories 1 · gel in bag · price set by hand");
  });

  it("an Internal line says `Internal` where a price would be, instead of Unpriced / Added after lock", () => {
    const m = equipmentRowModel(line({ internal: true, internalSource: "line", pricedUnderLock: true, unitPrice: 0, lineTotal: 0 }));
    expect(m.facts.unit).toEqual({ kind: "text", label: "Internal" });
    expect(m.facts.total).toEqual({ kind: "text", label: "Internal" });
    expect(m.flags.map((f) => f.label)).toEqual(["Internal"]);
    expect(isUnpricedLine(line({ internal: true, unitPrice: null, lineTotal: null }))).toBe(false);
    expect(isUnpricedLine(line({ unitPrice: null, lineTotal: null }))).toBe(true);
  });

  it("an inherited verdict names its source in the flag", () => {
    expect(equipmentRowModel(line({ internal: true, internalSource: "category" })).flags.map((f) => f.label)).toEqual(["Internal (from category)"]);
    expect(equipmentRowModel(line({ internal: true, internalSource: "parent" })).flags.map((f) => f.label)).toEqual(["Internal (from kit)"]);
  });

  it("a line total prints its cents beside the to-the-cent unit price (`$37.50`, never a rounded `$38`)", () => {
    const m = equipmentRowModel(line({ unitPrice: 50, discount: 12.5, lineTotal: 37.5 }));
    expect(factText(m.facts.total)).toBe("$37.50");
    expect(factText(equipmentRowModel(line({ lineTotal: 1800 })).facts.total)).toBe("$1,800");
  });
});
