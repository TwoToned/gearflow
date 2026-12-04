import { describe, it, expect } from "vitest";
import { buildJobSections, buildJobRow, type JobRowsCtx } from "./warehouse-job-rows";
import type { LineItem } from "@/components/warehouse/warehouse-types";

const li = (over: Partial<LineItem>): LineItem => ({
  id: "l1", type: "EQUIPMENT", status: "CONFIRMED", quantity: 1, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: null, bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "SM58" }, asset: null, bulkAsset: null, kit: null, prepStatus: null, prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null, ...over,
}) as LineItem;

const ctx = (over: Partial<JobRowsCtx> = {}): JobRowsCtx => ({
  stage: "pick", containerLabelById: new Map([["c1", "LX-04"]]), categoryOf: (l) => (l.id === "l2" ? "Video" : "Audio"), ...over,
});

describe("warehouse job rows", () => {
  it("To pick groups by category, sorted", () => {
    const s = buildJobSections([li({ id: "l1" }), li({ id: "l2" })], ctx());
    expect(s.map((x) => x.section.title)).toEqual(["Audio", "Video"]);
    expect(s[0].section.count).toBe(1);
  });
  it("Planned → glyph only while not packed (2c plan, shown here)", () => {
    expect(buildJobRow(li({ plannedContainerId: "c1" }), ctx()).glyphs).toEqual([{ key: "plannedCase", tooltip: "Planned → LX-04" }]);
    expect(buildJobRow(li({ plannedContainerId: "c1", prepStatus: "PACKED" }), ctx({ stage: "prepped" })).glyphs).toEqual([]);
  });
  it("Prepped groups by case with Loose last", () => {
    const packed = { prepStatus: "PACKED" as const };
    const s = buildJobSections(
      [li({ id: "a", ...packed }), li({ id: "b", ...packed, units: [{ id: "u", ordinal: 0, assetId: null, bulkAssetId: null, quantity: 1, status: "CONFIRMED", prepStatus: "PACKED", containerId: "c1", asset: null, bulkAsset: null }] })],
      ctx({ stage: "prepped" }),
    );
    expect(s.map((x) => x.section.title)).toEqual(["LX-04", "Loose"]);
  });
  it("a returned line reads Returned, never Prepped (§1.1)", () => {
    const row = buildJobSections([li({ status: "RETURNED", prepStatus: "PACKED" })], ctx({ stage: "returned" }))[0].rows[0];
    expect(row.status?.label).toBe("Returned");
  });
  it("short flag and Find filter", () => {
    const row = buildJobRow(li({}), ctx({ shortById: new Map([["l1", 2]]) }));
    expect(row.statusFlags).toEqual([{ label: "Short 2", tone: "error" }]);
    expect(row.subtitle).toBe("1 bulk · 2 short");
    expect(buildJobSections([li({})], ctx({ query: "zzz" }))).toEqual([]);
  });

  it("only a sub-hire group child is its own row; kit children never are", () => {
    const rows = buildJobSections(
      [li({ id: "g", isKitChild: true, subHireId: "sh" }), li({ id: "k", isKitChild: true, kitId: "kit", subHireId: "sh" }), li({ id: "r", isKitChild: true })],
      ctx(),
    ).flatMap((s) => s.rows.map((r) => r.id));
    expect(rows).toEqual(["g"]);
  });
  it("a bulk line in Pick AND Prepped shows each stage's own count, not quantity", () => {
    const unit = { id: "u", ordinal: 0, assetId: null, bulkAssetId: "b", quantity: 4, status: "CONFIRMED", prepStatus: "PACKED", containerId: null, asset: null, bulkAsset: null };
    const bulk = li({ quantity: 10, bulkAssetId: "b", units: [unit] });
    expect(buildJobRow(bulk, ctx()).facts.qty).toEqual({ kind: "qty", value: 6 });
    expect(buildJobRow(bulk, ctx({ stage: "prepped" })).facts.qty).toEqual({ kind: "qty", value: 4 });
  });
  it("To pick lists kit members with Verify circles (kitVerify) while accessories stay non-selectable (J8)", () => {
    const toggled: string[] = [];
    const kitVerify = { verified: new Set(["m1"]), toggle: (id: string) => void toggled.push(id) };
    const member = (id: string) => li({ id, isKitChild: true, model: { name: `Mic ${id}` } });
    const acc = li({ id: "acc", childKind: "ACCESSORY", isKitChild: true, quantity: 2, model: { name: "Clip" } });
    const kit = li({ id: "k", kitId: "kit", childLineItems: [member("m1"), member("m2"), acc] });
    const row = buildJobRow(kit, ctx({ kitVerify }));
    const [m1, m2] = row.children!.filter((c) => c.id.startsWith("m"));
    expect(m1.primary).toMatchObject({ label: "Verified" });
    expect(m2.primary).toMatchObject({ label: "Verify" });
    m2.primary!.onSelect();
    expect(toggled).toEqual(["m2"]);
    // The accessory is untouched by kitVerify: no Verify button, not selectable (it rides its parent on To pick).
    const accRow = row.children!.find((c) => c.id === "acc")!;
    expect(accRow.selectable).toBe(false);
    expect(accRow.primary?.label ?? "").not.toMatch(/Verif/);
    // Without kitVerify, To pick shows no member rows (the pre-J8 shape).
    expect(buildJobRow(kit, ctx()).children?.some((c) => c.id.startsWith("m"))).toBe(false);
  });
  it("an unpacked accessory of a packed parent offers Pack n with parent", () => {
    const acc = li({ id: "acc", childKind: "ACCESSORY", isKitChild: true, quantity: 4, model: { name: "AA battery" }, accessoryInclusion: "DEFAULT" });
    const row = buildJobRow(li({ prepStatus: "PACKED", childLineItems: [acc] }), ctx({ stage: "prepped" }));
    expect(row.children?.[0]).toMatchObject({ kind: "accessory", primary: { label: "Pack 4 with parent" } });
    expect(buildJobRow(li({ childLineItems: [acc] }), ctx()).children?.[0].primary).toBeUndefined();
  });
});
