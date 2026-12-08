import { describe, it, expect, vi } from "vitest";

import { ACTION_GROUPS } from "@/lib/primitives/types";
import { buildGearLineActions, type GearLineActionCtx, type GearLineActionRow } from "./gear-line";

const row: GearLineActionRow = { title: "Moving head", modelId: "m1", status: "CONFIRMED" };
const all: GearLineActionCtx = {
  onEdit: vi.fn(), onMoveToCategory: vi.fn(), onMoveToGroup: vi.fn(), onEditAccessories: vi.fn(),
  onMarker: vi.fn(), onReportIssue: vi.fn(), onToggleRoiExclusion: vi.fn(), onRemove: vi.fn(),
};
const keys = (r: GearLineActionRow, c: GearLineActionCtx) => buildGearLineActions(r, c).items.map((i) => i.key);

describe("buildGearLineActions", () => {
  it("has no `disabled` field on any item: inapplicable actions are absent", () => {
    for (const item of buildGearLineActions(row, all).items) expect("disabled" in item).toBe(false);
  });

  it("omits an action whose handler the caller cannot provide", () => {
    expect(keys(row, { onEdit: all.onEdit })).toEqual(["edit"]);
    expect(keys(row, {})).toEqual([]);
  });

  it("offers Attach to a task… only when the caller can link tasks", () => {
    expect(keys(row, all)).not.toContain("attach-task");
    expect(keys(row, { ...all, onAttachToTask: vi.fn() })).toContain("attach-task");
  });

  it("offers Duplicate only on a copyable gear line and Sync members only on a kit line", () => {
    const dup = { ...all, onDuplicate: vi.fn(), onSyncKit: vi.fn() };
    expect(keys(row, all)).not.toContain("duplicate");
    expect(keys(row, dup)).toContain("duplicate");
    expect(keys(row, dup)).not.toContain("sync-kit");
    for (const r of [{ ...row, assetId: "a" }, { ...row, type: "SALE" }, { ...row, isCustomItem: true }, { ...row, subHireId: "s" }, { ...row, modelId: null }]) {
      expect(keys(r, dup)).not.toContain("duplicate");
    }
    const kit = { ...row, kitId: "k1" };
    expect(keys(kit, dup)).toContain("sync-kit");
    expect(keys(kit, dup)).not.toContain("duplicate");
    expect(keys({ ...kit, isKitChild: true }, dup)).not.toContain("sync-kit");
  });

  it("offers the kit pricing switch only on a kit line, naming the other mode", () => {
    const wired = { ...all, onSetKitPricing: vi.fn() };
    expect(keys(row, wired)).not.toContain("kit-pricing");
    const kit = { ...row, kitId: "k1" };
    expect(keys(kit, all)).not.toContain("kit-pricing");
    const label = (r: GearLineActionRow) => buildGearLineActions(r, wired).items.find((i) => i.key === "kit-pricing")?.label;
    expect(label(kit)).toBe("Price by members");
    expect(label({ ...kit, pricingMode: "ITEMIZED" })).toBe("Price as one kit price");
    expect(keys({ ...kit, isKitChild: true }, wired)).not.toContain("kit-pricing");
    buildGearLineActions(kit, wired).items.find((i) => i.key === "kit-pricing")!.onSelect();
    expect(wired.onSetKitPricing).toHaveBeenCalledWith("ITEMIZED");
  });

  it("offers Rename and Comment only when the caller wires them; Rename sits with the edits, Comment with the reporting verbs", () => {
    expect(keys(row, all)).not.toContain("rename");
    expect(keys(row, all)).not.toContain("comment");
    const items = buildGearLineActions(row, { ...all, onRename: vi.fn(), onComment: vi.fn() }).items;
    expect(items.find((i) => i.key === "rename")?.group).toBe("edit");
    expect(items.find((i) => i.key === "comment")?.group).toBe("reporting");
  });

  it("offers Report issue only while the line is CHECKED_OUT", () => {
    expect(keys(row, all)).not.toContain("report-issue");
    expect(keys({ ...row, status: "CHECKED_OUT" }, all)).toContain("report-issue");
  });

  it("offers Resolve marker only with an open marker", () => {
    expect(keys(row, all)).not.toContain("resolve-marker");
    expect(keys({ ...row, hasOpenMarker: true }, all)).toContain("resolve-marker");
  });

  it("applies the shared rollup / disclosure / ROI rules", () => {
    const doc = { ...all, onTogglePriceReveal: vi.fn(), onToggleGroupDisclosure: vi.fn() };
    expect(keys(row, doc)).not.toContain("price-reveal");
    expect(keys(row, { ...doc, inRollupCategory: true })).toContain("price-reveal");
    expect(keys(row, { ...doc, inRollupCategory: true, inProjectGroup: true })).not.toContain("price-reveal");
    expect(keys(row, { ...doc, inProjectGroup: true })).toContain("group-disclosure");
    expect(keys({ ...row, kitId: "k" }, { ...doc, inProjectGroup: true })).not.toContain("group-disclosure");
    expect(keys({ ...row, modelId: null }, all)).not.toContain("roi");
    expect(keys(row, all)).toContain("roi");
  });

  it("offers Charge as extra / Include in bundle only for a group member the server would accept", () => {
    const doc = { ...all, onToggleChargeAsExtra: vi.fn() };
    const label = (r: GearLineActionRow, c: GearLineActionCtx) => buildGearLineActions(r, c).items.find((i) => i.key === "charge-as-extra")?.label;
    expect(keys(row, doc)).not.toContain("charge-as-extra"); // not in a group
    expect(label(row, { ...doc, inProjectGroup: true })).toBe("Charge as extra");
    expect(label({ ...row, chargeAsExtra: true }, { ...doc, inProjectGroup: true })).toBe("Include in bundle");
    expect(keys(row, { ...all, inProjectGroup: true })).not.toContain("charge-as-extra"); // no handler (locked job / no permission)
    for (const r of [{ ...row, kitId: "k" }, { ...row, isKitChild: true }, { ...row, subHireId: "s" }, { ...row, isContainerLineItem: true }]) {
      expect(keys(r, { ...doc, inProjectGroup: true })).not.toContain("charge-as-extra");
    }
  });

  it("flips labels from the row's current state", () => {
    const ctx = { ...all, inRollupCategory: true, onTogglePriceReveal: vi.fn() };
    const label = (r: GearLineActionRow) => buildGearLineActions(r, ctx).items.find((i) => i.key === "price-reveal")!.label;
    expect(label(row)).toBe("Show this price");
    expect(label({ ...row, revealPriceInRollup: true })).toBe("Hide this price");
  });

  it("puts Delete last, red, with a confirm, and keeps E / M / D", () => {
    const { items } = buildGearLineActions(row, all);
    const del = items[items.length - 1];
    expect(del).toMatchObject({ key: "delete", danger: true, kbd: "D", group: "danger" });
    expect(del.confirm?.confirmLabel).toBeTruthy();
    expect(items.find((i) => i.key === "edit")?.kbd).toBe("E");
    expect(items.find((i) => i.key === "move")?.kbd).toBe("M");
  });

  it("Move to… is ONE item: a parent for two targets, the single target otherwise", () => {
    const both = buildGearLineActions(row, all).items.filter((i) => i.key.startsWith("move"));
    expect(both).toHaveLength(1);
    expect(both[0].children?.map((c) => c.label)).toEqual(["Category…", "Group…"]);
    expect(keys(row, { onMoveToCategory: vi.fn() })).toEqual(["move-category"]);
    expect(keys(row, { onMoveToGroup: vi.fn() })).toEqual(["move-group"]);
  });

  it("orders the menu per §7.1: edit, kind-specific, shortfall · n, move, documents, reporting, delete", () => {
    const ctx: GearLineActionCtx = {
      ...all,
      onSubHireShortfall: vi.fn(), shortBy: 3, onToggleOptional: vi.fn(), onUnsell: vi.fn(),
      onToggleRoiExclusion: vi.fn(), extraItems: [{ key: "x", label: "X", group: "edit", onSelect: vi.fn() }],
    };
    const sale = { ...row, type: "SALE", saleMode: "FROM_RENTAL_STOCK" };
    const order = keys(sale, ctx);
    expect(order).toEqual([
      "edit", "edit-accessories", "x", "unsell", "sub-hire-shortfall", "move", "optional",
      "needs-review", "follow-up", "delete",
    ]);
    expect(buildGearLineActions(sale, ctx).items.find((i) => i.key === "sub-hire-shortfall")?.label).toBe("Sub-hire the shortfall · 3");
  });

  it("Mark optional flips to Make it count, and is absent on a kit child or container", () => {
    const ctx = { ...all, onToggleOptional: vi.fn() };
    const label = (r: GearLineActionRow) => buildGearLineActions(r, ctx).items.find((i) => i.key === "optional")?.label;
    expect(label(row)).toBe("Mark optional");
    expect(label({ ...row, isOptional: true })).toBe("Make it count");
    expect(label({ ...row, isKitChild: true })).toBeUndefined();
    expect(label({ ...row, isContainerLineItem: true })).toBeUndefined();
  });

  it("Sell from the rental fleet only on a new-stock sale that is not yet prepped", () => {
    const sale = { ...row, type: "SALE", saleMode: "NEW_STOCK" };
    const ctx = { ...all, onSellFromFleet: vi.fn() };
    expect(keys(sale, ctx)).toContain("sell-from-fleet");
    expect(keys(sale, all)).not.toContain("sell-from-fleet");
    expect(keys({ ...sale, saleMode: "FROM_RENTAL_STOCK" }, ctx)).not.toContain("sell-from-fleet");
    expect(keys(row, ctx)).not.toContain("sell-from-fleet");
    expect(keys({ ...sale, modelId: null }, ctx)).not.toContain("sell-from-fleet");
    for (const started of [{ salePickedAt: 1 }, { status: "PREPPED" }, { status: "CHECKED_OUT" }, { prepStatus: "PACKED" }, { checkedOutQuantity: 1 }]) {
      expect(keys({ ...sale, ...started }, ctx)).not.toContain("sell-from-fleet");
    }
  });

  it("Un-sell only on a from-fleet sale", () => {
    const ctx = { ...all, onUnsell: vi.fn() };
    expect(keys({ ...row, type: "SALE", saleMode: "NEW_STOCK" }, ctx)).not.toContain("unsell");
    expect(keys({ ...row, type: "SALE", saleMode: "FROM_RENTAL_STOCK" }, ctx)).toContain("unsell");
    expect(keys(row, ctx)).not.toContain("unsell");
  });

  it("emits only known groups and places caller extraItems in order", () => {
    const extra = { key: "custom-unit", label: "Prep as custom item", group: "organise" as const, onSelect: vi.fn() };
    const { items } = buildGearLineActions(row, { ...all, extraItems: [extra] });
    for (const i of items) expect(ACTION_GROUPS).toContain(i.group);
    expect(items.map((i) => i.key)).toContain("custom-unit");
  });

  describe("Internal", () => {
    const wired = { ...all, onToggleInternal: vi.fn(), onToggleOptional: vi.fn(), onToggleChargeAsExtra: vi.fn(), inProjectGroup: true };
    const label = (r: GearLineActionRow, c: GearLineActionCtx = wired) => buildGearLineActions(r, c).items.find((i) => i.key === "internal")?.label;

    it("offers `Mark internal` on a billable gear row and `Make it billable` on an own-flag row", () => {
      expect(label(row)).toBe("Mark internal");
      expect(label({ ...row, internal: true, internalSource: "line" })).toBe("Make it billable");
    });

    it("is absent on an inherited row, a kit child, a SALE row, an Optional row and without the handler", () => {
      expect(label({ ...row, internal: true, internalSource: "category" })).toBeUndefined();
      expect(label({ ...row, internal: true, internalSource: "group" })).toBeUndefined();
      expect(label({ ...row, internal: true, internalSource: "parent", isKitChild: true })).toBeUndefined();
      expect(label({ ...row, isKitChild: true })).toBeUndefined();
      expect(label({ ...row, type: "SALE" })).toBeUndefined();
      expect(label({ ...row, isOptional: true })).toBeUndefined();
      expect(label(row, all)).toBeUndefined();
    });

    it("an Internal row offers no `Make optional` and no `Charge as extra` (the carried finding)", () => {
      const internal = { ...row, internal: true, internalSource: "line" as const };
      expect(keys(row, wired)).toEqual(expect.arrayContaining(["optional", "charge-as-extra"]));
      expect(keys(internal, wired)).not.toContain("optional");
      expect(keys(internal, wired)).not.toContain("charge-as-extra");
      // an inherited verdict closes them too
      expect(keys({ ...row, internal: true, internalSource: "category" }, wired)).not.toContain("charge-as-extra");
    });
  });
});
