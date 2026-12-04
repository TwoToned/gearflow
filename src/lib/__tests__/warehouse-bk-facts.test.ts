import { describe, it, expect } from "vitest";
import type { LineItem } from "@/components/warehouse/warehouse-types";
import { statusFlagsFor, subLineFor, unitChipsFor } from "@/lib/warehouse-job-row-facts";
import { buildRowFacts, EMPTY_ROW_FACTS, type RowFactsData } from "@/lib/warehouse-row-facts-view";
import { buildJobSections } from "@/lib/warehouse-job-rows";
import { needsYouIds } from "@/lib/warehouse-job-needs";
import { jobFooterText } from "@/lib/warehouse-job-footer";
import { truckLine } from "@/lib/warehouse-job-header";
import { buildSkippedAccessoryActions, buildWarehouseAccessoryActions } from "@/lib/row-actions/warehouse-accessory";
import { buildWarehouseUnitActions } from "@/lib/row-actions/warehouse-unit";
import { buildWarehouseLineActions } from "@/lib/row-actions/warehouse-line";

type U = NonNullable<LineItem["units"]>[number];
const unit = (i: number, over: Partial<U> = {}): U => ({
  id: `u${i}`, ordinal: i, assetId: `a${i}`, bulkAssetId: null, quantity: 1, status: "CONFIRMED", prepStatus: null,
  asset: { id: `a${i}`, assetTag: `SK-000${i}` }, bulkAsset: null, ...over,
});
const li = (over: Partial<LineItem> = {}): LineItem => ({
  id: "l1", type: "EQUIPMENT", status: "CONFIRMED", quantity: 2, checkedOutQuantity: 0, returnedQuantity: 0, description: null,
  modelId: "m", assetId: null, bulkAssetId: null, kitId: null, isKitChild: false, parentLineItemId: null,
  model: { name: "SM58", _count: { modelCheckItems: 1 } }, asset: null, bulkAsset: null, kit: null, prepStatus: null, prepContainer: null,
  isContainerLineItem: false, isCustomItem: false, subHireId: null, supplier: null, ...over,
}) as LineItem;

const DATA: RowFactsData = {
  shelves: { a1: "A3-14", a2: "B1-02" },
  checks: [{ lineItemId: "l1", unitKey: "a1", context: "PREP", failed: 1, passed: 2, failedLabels: ["Lens clean"], at: 1 }, { lineItemId: "l1", unitKey: "a2", context: "PREP", failed: 0, passed: 3, failedLabels: [], at: 1 }],
  purchaseOrders: [{ modelId: "m", number: "PO-118", dueAt: 1_700_000_000_000 }],
  skipped: [{ lineItemId: "l1", accessoryId: "ba1", name: "Battery", tag: "BA-1", reason: "Client has their own" }],
  header: { outbound: null, packerName: "Sam" },
  truncated: false,
};
const facts = buildRowFacts(DATA);
const labels = new Map<string, string>();
const line = li({ units: [unit(1), unit(2)] });

describe("row facts view", () => {
  it("shelf: one name, or the first with a +n for several; absent when unknown", () => {
    expect(facts.shelfOf(li({ units: [unit(1)] }))).toBe("A3-14");
    expect(facts.shelfOf(line)).toBe("A3-14 +1");
    expect(facts.shelfOf(li({ units: [unit(9, { assetId: "zz" })] }))).toBeUndefined();
    expect(EMPTY_ROW_FACTS.shelfOf(line)).toBeUndefined();
  });
  it("counts failed units from the LATEST run only", () => {
    expect(facts.failedUnits(line)).toBe(1);
  });
});

describe("sub-line, chips and flags over the facts", () => {
  it("prints shelf, PO due (only while short) and skipped in the mockup's order", () => {
    const text = subLineFor(line, { pick: true, short: 2, labelById: labels, facts, formatDay: () => "Mon" });
    expect(text).toBe("2 serialised · shelf A3-14 +1 · check on prep · 2 short · PO-118 due Mon · 1 skipped");
    expect(subLineFor(line, { pick: true, labelById: labels, facts, formatDay: () => "Mon" })).not.toContain("PO-118");
  });
  it("adds a failed-check red chip; a unit never checked adds none", () => {
    expect(statusFlagsFor(line, { facts }).map((f) => f.label)).toEqual(["1 failed check"]);
    expect(statusFlagsFor(line, { facts: EMPTY_ROW_FACTS })).toEqual([]);
  });
  it("unit chips carry ✕ / ✓ / … and the unit's own menu", () => {
    const withNever = li({ units: [unit(1), unit(2), unit(3)] });
    const chips = unitChipsFor(withNever, labels, undefined, { facts, menu: (u) => buildWarehouseUnitActions({ tag: u.asset!.assetTag }, { onHistory: () => {} }) })!;
    expect(chips.map((c) => c.glyph)).toEqual(["✕", "✓", "…"]);
    expect(chips[0]!.title).toBe("1 check failed: Lens clean");
    expect(chips[0]!.menu?.items.map((i) => i.key)).toEqual(["history"]);
  });
  it("needs-you counts a failed check", () => {
    expect([...needsYouIds([line], new Map(), facts)]).toEqual(["l1"]);
    expect([...needsYouIds([line], new Map())]).toEqual([]);
  });
});

describe("sections", () => {
  const base = { stage: "pick" as const, containerLabelById: labels, categoryOf: () => "Mics", facts };
  it("To pick sorts lines by shelf inside a category", () => {
    const a = li({ id: "A", description: "A", units: [unit(2)] });
    const b = li({ id: "B", description: "B", units: [unit(1)] });
    const none = li({ id: "C", description: "C", units: [unit(7, { assetId: "zz" })] });
    const [sec] = buildJobSections([none, a, b], base);
    expect(sec!.rows.map((r) => r.id)).toEqual(["B", "A", "C"]);
  });
  it("a skipped accessory is a derived `Skipped · reason` row with its Pack anyway menu", () => {
    const [sec] = buildJobSections([li({ quantity: 1, assetId: "a1", asset: { assetTag: "SK-0001" }, units: [unit(1)] })], { ...base, menus: { skipped: (_p, s) => buildSkippedAccessoryActions({ title: s.name }, { onPackAnyway: () => {} }) } });
    const child = sec!.rows[0]!.children!.find((c) => c.id.startsWith("skipped:"))!;
    expect(child.status?.label).toBe("Skipped · Client has their own");
    expect(child.menu?.items.map((i) => i.label)).toEqual(["Pack anyway"]);
  });
  it("a Prepped case head names the case kind", () => {
    const packed = li({ units: [unit(1, { containerId: "c1", prepStatus: "PACKED" })], prepStatus: "PACKED" });
    const [sec] = buildJobSections([packed], { stage: "prepped", containerLabelById: new Map([["c1", "LX-04"]]), categoryOf: () => "", containerPacked: new Map([["c1", 12]]), containerKind: new Map([["c1", "Road case"]]) });
    expect(sec!.section.note).toBe("Road case · 12 packed");
  });
});

describe("footer, header and builders", () => {
  it("the footer adds the skipped count", () => {
    const counts = { pick: 1, prepped: 1, out: 0, returned: 0, deprepped: 0 };
    expect(jobFooterText(counts, [], 2)).toBe("1 of 2 prepped · 2 skipped");
  });
  it("truck line", () => {
    const f = () => "11 Nov";
    expect(truckLine({ kind: "truck", date: 1, time: "06:30", vehicle: "Van 2" }, f)).toBe("Truck 11 Nov 06:30 · Van 2");
    expect(truckLine({ kind: "client", date: 1, time: null, vehicle: null }, f)).toBe("Client collects 11 Nov");
    expect(truckLine(null, f)).toBeUndefined();
  });
  it("Skip is absent without a handler, present on To pick with one; skipped rows offer only Pack anyway", () => {
    const row = { title: "Battery", state: "pick" as const };
    expect(buildWarehouseAccessoryActions(row, {}).items.map((i) => i.key)).not.toContain("skip");
    expect(buildWarehouseAccessoryActions(row, { onSkip: () => {} }).items.map((i) => i.key)).toContain("skip");
    expect(buildSkippedAccessoryActions({ title: "x" }, {}).items).toEqual([]);
  });
  it("the row menu offers Run the check only and Where it has been only when wired", () => {
    const row = { title: "SM58", status: "CONFIRMED" } as Parameters<typeof buildWarehouseLineActions>[0];
    const keys = (c: Parameters<typeof buildWarehouseLineActions>[1]) => buildWarehouseLineActions(row, c).items.map((i) => i.key);
    expect(keys({ stage: "pick" })).not.toContain("check-only");
    expect(keys({ stage: "pick", onCheckOnly: () => {}, onHistory: () => {} })).toEqual(expect.arrayContaining(["check-only", "history"]));
  });
  it("the unit menu is ordered Move · check · history · fault, each absent without a handler", () => {
    const all = buildWarehouseUnitActions({ tag: "SK-1" }, { onMoveToCase: () => {}, onCheckOnly: () => {}, onHistory: () => {}, onReportFault: () => {} });
    expect(all.items.map((i) => i.label)).toEqual(["Move to case…", "Run the check only", "Where it has been", "Report a fault"]);
    expect(buildWarehouseUnitActions({ tag: "SK-1" }, {}).items).toEqual([]);
  });
});
